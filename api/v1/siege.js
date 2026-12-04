// /api/v1/siege — seule porte d'entrée du siège (emanprod.com) dans l'annexe.
//   POST { payload: "<texte JSON signé>" } + en-têtes X-Siege-* (voir api/_lib/siege.js)
// Aucune session, aucun cookie : chaque appel est authentifié par la signature Ed25519 du siège.
// Opérations : status, orders.list, order.get, members.list, audit.list, member.set_status.
// Chaque appel (accepté ou refusé) est inscrit au journal d'audit de l'annexe, au nom du siège.
import { z } from 'zod';
import { handler, send, readJson, HttpError } from '../_lib/http.js';
import { query, one } from '../_lib/db.js';
import { audit } from '../_lib/audit.js';
import { ipHash, rateLimit } from '../_lib/security.js';
import { verifySiegeCall, siegeActor, SiegeRefused } from '../_lib/siege.js';
import { checkConfig } from '../_lib/config.js';
import { VERSION } from '../_lib/version.js';

const Body = z.object({ payload: z.string().min(2).max(32 * 1024) }).strict();
const params = (schema, p) => {
  const r = schema.safeParse(p || {});
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message || 'Paramètres invalides.');
  return r.data;
};

const OrderFilter = z.object({
  status: z.enum(['recue', 'prise_en_charge', 'en_traitement', 'traitee', 'cloturee', 'annulee']).optional(),
  kind: z.enum(['classique', 'qr']).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  before: z.string().datetime({ offset: true }).optional(),
}).strict();
const Ref = z.object({ reference: z.string().regex(/^AX-[0-9]{4}-[0-9]{5,}$/, 'Référence invalide.') }).strict();
const AuditFilter = z.object({ limit: z.number().int().min(1).max(200).default(100), before_id: z.number().int().positive().optional() }).strict();
const MemberStatus = z.object({
  id: z.string().uuid('Membre invalide.'),
  status: z.enum(['actif', 'desactive']),
  reason: z.string().trim().min(3).max(300),
}).strict();

const ORDER_COLS = `o.reference, o.kind, o.channel, o.title, o.status, o.received_at, o.first_opened_at, o.closed_at, o.cancelled_at,
  o.files_state, o.retention_until, d.full_name as depositor, m.full_name as assigned_to,
  (select count(*)::int from files f where f.order_id = o.id) as files`;

const OPS = {
  async status() {
    const orders = await query(`select status, count(*)::int as n from orders where deleted_at is null group by status`);
    const members = await query(`select status, count(*)::int as n from members where status <> 'supprime' group by status`);
    const oldest = await one(`select min(received_at) as at from orders where deleted_at is null and status = 'recue'`);
    const cfg = checkConfig();
    return {
      version: VERSION,
      orders: Object.fromEntries(orders.map((r) => [r.status, r.n])),
      members: Object.fromEntries(members.map((r) => [r.status, r.n])),
      oldest_waiting_at: oldest?.at || null,
      storage: cfg.storage,
      checked_at: new Date().toISOString(),
    };
  },
  async 'orders.list'(p) {
    const f = params(OrderFilter, p);
    const rows = await query(
      `select ${ORDER_COLS} from orders o left join depositors d on d.id = o.depositor_id left join members m on m.id = o.assigned_to
        where o.deleted_at is null and ($1::text is null or o.status = $1) and ($2::text is null or o.kind = $2)
          and ($3::timestamptz is null or o.received_at < $3)
        order by o.received_at desc limit $4`,
      [f.status || null, f.kind || null, f.before || null, f.limit],
    );
    return { orders: rows, more: rows.length === f.limit };
  },
  async 'order.get'(p) {
    const { reference } = params(Ref, p);
    const o = await one(`select o.id, ${ORDER_COLS} from orders o left join depositors d on d.id = o.depositor_id left join members m on m.id = o.assigned_to
                          where o.reference = $1 and o.deleted_at is null`, [reference]);
    if (!o) throw new HttpError(404, 'Commande introuvable.');
    const history = await query(`select from_status, to_status, actor_kind, actor_label, note, at from order_status_history where order_id = $1 order by at`, [o.id]);
    // Fichiers : nom, type, taille et état seulement. Jamais d'adresse de téléchargement.
    const files = await query(`select original_name, mime_type, size_bytes::float8 as size_bytes, uploaded_at, upload_state, retention_state, expires_at, (deleted_at is not null) as expired
                                  from files where order_id = $1 and upload_state = 'valide' order by uploaded_at`, [o.id]);
    const { id, ...order } = o;
    return { order, history, files };
  },
  async 'members.list'() {
    const rows = await query(
      `select m.id, m.full_name, m.email, r.name as role, m.status, (m.mfa_enabled_at is not null) as mfa, m.last_login_at, m.created_by_kind, m.created_at
         from members m join roles r on r.id = m.role_id where m.status <> 'supprime' order by m.full_name`);
    return { members: rows };
  },
  async 'audit.list'(p) {
    const f = params(AuditFilter, p);
    const rows = await query(
      `select id, at, actor_kind, actor_label, app, action, entity_type, entity_id, result from audit_log
        where ($1::bigint is null or id < $1) order by id desc limit $2`, [f.before_id || null, f.limit]);
    return { entries: rows, more: rows.length === f.limit };
  },
  async 'member.set_status'(p, actor, ctx) {
    const f = params(MemberStatus, p);
    const m = await one(`select id, full_name, status, password_hash is not null as has_password from members where id = $1 and status <> 'supprime'`, [f.id]);
    if (!m) throw new HttpError(404, 'Membre introuvable.');
    if (m.status === f.status) return { id: m.id, status: m.status, changed: false };
    if (f.status === 'actif' && !m.has_password) throw new HttpError(409, 'Ce membre n’a pas encore créé son mot de passe : il doit d’abord accepter son invitation.');
    await query(`update members set status = $2, disabled_at = case when $2 = 'desactive' then now() else null end, updated_at = now() where id = $1 returning id`, [m.id, f.status]);
    let revoked = 0;
    if (f.status === 'desactive') {
      revoked = (await query(`update sessions set revoked_at = now(), revoked_reason = 'desactive_par_siege' where member_id = $1 and revoked_at is null returning id`, [m.id])).length;
    }
    await audit(siegeActor(actor), f.status === 'actif' ? 'member.reactivated' : 'member.disabled', { type: 'member', id: m.id },
      { data: { reason: f.reason, from: m.status, to: f.status, sessions_revoked: revoked }, ipHash: ctx.ip, requestId: ctx.nonce });
    return { id: m.id, status: f.status, changed: true, sessions_revoked: revoked };
  },
};

export default handler({
  async POST(req, res) {
    const ip = ipHash(req);
    // Freine les essais à l'aveugle : 120 appels par minute et par adresse.
    await rateLimit(`siege:${ip}`, 120, 1, 'Trop d’appels du siège. Patientez une minute.');
    const body = Body.safeParse(await readJson(req));
    let call;
    try {
      if (!body.success) throw new SiegeRefused(400, 'Contenu de l’appel du siège invalide.', 'enveloppe');
      call = await verifySiegeCall(req, body.data.payload);
    } catch (err) {
      if (!(err instanceof SiegeRefused)) throw err;
      // L'auteur n'est pas prouvé : il est inscrit comme visiteur, avec le seul motif du refus.
      await audit({ kind: 'visiteur', label: 'Appel se présentant comme le siège' }, 'siege.refused', {}, { result: 'refuse', data: { reason: err.reason }, ipHash: ip });
      throw err;
    }
    const { op, params: p, actor, nonce } = call;
    try {
      const result = await OPS[op](p, actor, { ip, nonce });
      // Lectures : journalisées aussi (qui, au siège, a consulté quoi). Modifications : déjà détaillées.
      if (op !== 'member.set_status') {
        await audit(siegeActor(actor), `siege.${op}`, p?.reference ? { type: 'order', id: p.reference } : {}, { ipHash: ip, requestId: nonce });
      }
      send(res, 200, { result });
    } catch (err) {
      await audit(siegeActor(actor), `siege.${op}`, {}, { result: err instanceof HttpError && err.status < 500 ? 'refuse' : 'echec', data: { error: err instanceof HttpError ? err.message : 'erreur interne' }, ipHash: ip, requestId: nonce }).catch(() => {});
      throw err;
    }
  },
});
