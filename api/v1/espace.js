// /api/v1/espace — espace des membres (connexion obligatoire, droits relus en base à chaque appel).
//   GET ?view=dashboard | orders | order&ref= | file&id= | members | roles | depot | banners | audit
//   POST { action, ... }   voir ACTIONS (commandes, présence, QR codes, membres, bannières)
// Les permissions sensibles (annuler, gérer les membres…) exigent un code 2FA récent.
import { z } from 'zod';
import { handler, send, readJson, readQuery, HttpError, siteUrl } from '../_lib/http.js';
import { query, one } from '../_lib/db.js';
import { audit } from '../_lib/audit.js';
import { ipHash, newToken } from '../_lib/security.js';
import { requireMember, memberActor } from '../_lib/auth.js';
import { adminConfig as depotAdmin, saveConfig as saveDepot, fileLink } from '../_lib/depot.js';
import { storage } from '../_lib/storage.js';
import { randomUUID } from 'node:crypto';

const parse = (schema, v) => {
  const r = schema.safeParse(v ?? {});
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message || 'Données invalides.');
  return r.data;
};
const Uuid = z.string().uuid('Identifiant invalide.');
const Ref = z.string().regex(/^AX-[0-9]{4}-[0-9]{5,}$/, 'Référence invalide.');
const Tab = z.string().regex(/^[A-Za-z0-9_-]{8,40}$/, 'Onglet invalide.');
const txt = (label, min, max) => z.string({ required_error: `${label} requis.` }).trim().min(min, `${label} : ${min} caractères au moins.`).max(max, `${label} : ${max} caractères au plus.`);
const optTxt = (max) => z.string().trim().max(max).optional().transform((v) => v || null);
const Phone = z.string().trim().regex(/^\+?[0-9 ().-]{6,25}$/, 'Téléphone invalide.').optional().or(z.literal('')).transform((v) => v || null);
const has = (m, p) => m.permissions.includes(p);
const need = (m, p) => { if (!has(m, p)) throw new HttpError(403, 'Vous n’avez pas la permission pour cette action.'); };

export const STATUS_LABELS = { recue: 'Reçue', prise_en_charge: 'Prise en charge', en_traitement: 'En traitement', en_attente_precisions: 'En attente (précisions du client)', traitee: 'Traitée', cloturee: 'Clôturée', annulee: 'Annulée' };
const NEXT = {
  recue: ['prise_en_charge', 'en_attente_precisions', 'annulee'], prise_en_charge: ['en_traitement', 'en_attente_precisions', 'annulee'],
  en_traitement: ['traitee', 'en_attente_precisions', 'annulee'], en_attente_precisions: ['en_traitement', 'annulee'],
  traitee: ['cloturee', 'annulee'], cloturee: [], annulee: [],
};
const PERM_FOR = { prise_en_charge: 'orders.process', en_traitement: 'orders.process', en_attente_precisions: 'orders.process', traitee: 'orders.process', cloturee: 'orders.close', annulee: 'orders.cancel' };
const PRESENCE_TTL = 90;
const IMAGES = ['/images/banniere-bache.jpg', '/images/banniere-autocollants.jpg', '/images/banniere-decoupe.jpg'];
const LINKS = ['/', '/depot', '/services', '/qr-code', '/nous-trouver'];

const viewers = (orderIds) => (orderIds.length ? query(
  `select p.order_id, m.id, m.full_name, min(p.opened_at) as since from order_presence p join members m on m.id = p.member_id
    where p.order_id = any($1::uuid[]) and p.seen_at > now() - make_interval(secs => $2) group by p.order_id, m.id, m.full_name order by since`,
  [orderIds, PRESENCE_TTL]) : []);

// --------------------------------------------------------------------------------- lectures
const VIEWS = {
  async dashboard(m) {
    const counts = has(m, 'orders.read') ? await query(`select kind, status, count(*)::int as n from orders where deleted_at is null group by kind, status`) : [];
    const recent = has(m, 'orders.read') ? await query(
      `select reference, kind, title, status, received_at from orders where deleted_at is null and status not in ('cloturee', 'annulee') order by received_at desc limit 8`) : [];
    return { counts, recent };
  },
  async orders(m, q) {
    need(m, 'orders.read');
    const f = parse(z.object({ kind: z.enum(['classique', 'qr']).optional(), status: z.enum(Object.keys(NEXT)).optional(), open: z.enum(['1']).optional(), q: z.string().trim().max(80).optional() }), q);
    const rows = await query(
      `select o.id, o.reference, o.kind, o.channel, o.title, o.status, o.received_at, o.first_opened_at, o.closed_at,
              d.full_name as depositor, a.full_name as assigned_to, qr.label as qr_label, (select count(*)::int from files f where f.order_id = o.id and f.upload_state = 'valide' and f.deleted_at is null) as files
         from orders o left join depositors d on d.id = o.depositor_id left join members a on a.id = o.assigned_to left join qr_codes qr on qr.id = o.qr_code_id
        where o.deleted_at is null and ($1::text is null or o.kind = $1) and ($2::text is null or o.status = $2)
          and ($3::boolean is not true or o.status not in ('cloturee', 'annulee'))
          and ($4::text is null or o.reference ilike '%' || $4 || '%' or o.title ilike '%' || $4 || '%' or d.full_name ilike '%' || $4 || '%')
        order by o.received_at desc limit 200`,
      [f.kind || null, f.status || null, f.open === '1', f.q ? f.q.replace(/[%_\\]/g, '') : null]);
    const v = await viewers(rows.map((r) => r.id));
    return { orders: rows.map((r) => ({ ...r, viewers: v.filter((x) => x.order_id === r.id).map(({ id, full_name }) => ({ id, full_name })) })) };
  },
  async order(m, q) {
    need(m, 'orders.read');
    const ref = parse(Ref, q.ref);
    const o = await one(
      `select o.*, d.full_name as depositor_name, d.phone as depositor_phone, d.email as depositor_email, a.full_name as assigned_name, qr.label as qr_label, qr.code as qr_code
         from orders o left join depositors d on d.id = o.depositor_id left join members a on a.id = o.assigned_to left join qr_codes qr on qr.id = o.qr_code_id
        where o.reference = $1 and o.deleted_at is null`, [ref]);
    if (!o) throw new HttpError(404, 'Commande introuvable.');
    if (!has(m, 'depositors.read')) { o.depositor_phone = null; o.depositor_email = null; }
    const history = await query('select from_status, to_status, actor_kind, actor_label, note, at from order_status_history where order_id = $1 order by at', [o.id]);
    const files = await query(`select id, original_name, mime_type, size_bytes::float8 as size_bytes, uploaded_at, retention_state, deleted_at is not null as expired
                                 from files where order_id = $1 and upload_state = 'valide' order by uploaded_at`, [o.id]);
    const notes = await query('select id, author_label, body, created_at from order_notes where order_id = $1 order by created_at', [o.id]);
    const specs_history = await query(`select at, actor_label, data from audit_log where entity_type = 'order' and entity_id = $1 and action = 'order.specs_updated' order by id desc limit 30`, [o.reference]);
    const next = NEXT[o.status].filter((s) => has(m, PERM_FOR[s]));
    return { order: o, history, files, notes, specs_history, viewers: (await viewers([o.id])).map(({ id, full_name, since }) => ({ id, full_name, since })), next };
  },
  // Lien de lecture temporaire (5 min) d'un fichier de commande, après contrôle du droit.
  async file(m, q) {
    need(m, 'files.download');
    const id = parse(Uuid, q.id);
    const link = await fileLink(id, { inline: q.inline === '1' });
    await audit(memberActor(m), 'file.opened', { type: 'file', id }, { data: { inline: q.inline === '1' } });
    return link;
  },
  async members(m) {
    need(m, 'members.manage');
    const members = await query(
      `select m.id, m.email, m.full_name, m.phone, m.status, r.key as role_key, r.name as role_name, m.mfa_enabled_at is not null as mfa,
              m.last_login_at, m.created_by_kind, m.created_by_label, m.created_at, m.locked_until > now() as locked
         from members m join roles r on r.id = m.role_id where m.status <> 'supprime' order by m.status = 'actif' desc, m.full_name`);
    return { members, me: m.id };
  },
  async roles(m) {
    need(m, 'members.manage');
    const roles = await query(`select r.key, r.name, r.description, r.mfa_required, array(select permission_key from role_permissions where role_id = r.id order by 1) as permissions from roles r order by r.is_system desc, r.name`);
    const permissions = await query('select key, label, category, sensitive from permissions order by category, label');
    return { roles, permissions };
  },
  async depot(m) {
    need(m, 'qr.manage');
    return { depot: await depotAdmin() };
  },
  async banners(m) {
    need(m, 'content.manage');
    return { banners: await query('select * from banners order by position, created_at'), images: IMAGES, links: LINKS };
  },
  async audit(m, q) {
    need(m, 'audit.read');
    const f = parse(z.object({ before: z.coerce.number().int().positive().optional() }), q);
    const entries = await query(
      `select id, at, actor_kind, actor_label, app, action, entity_type, entity_id, result, data from audit_log
        where ($1::bigint is null or id < $1) order by id desc limit 100`, [f.before || null]);
    return { entries };
  },
};

// ----------------------------------------------------------------------------- modifications
async function changeStatus(m, b, ip) {
  const f = parse(z.object({ ref: Ref, to: z.enum(Object.keys(NEXT)), note: optTxt(1000) }), b);
  const o = await one('select id, status, kind from orders where reference = $1 and deleted_at is null', [f.ref]);
  if (!o) throw new HttpError(404, 'Commande introuvable.');
  if (!NEXT[o.status].includes(f.to)) throw new HttpError(409, `Impossible de passer de « ${STATUS_LABELS[o.status]} » à « ${STATUS_LABELS[f.to]} ».`);
  await requireMember(m.req, PERM_FOR[f.to]);
  if (f.to === 'annulee' && !f.note) throw new HttpError(400, 'Indiquez le motif de l’annulation.');
  const days = f.to === 'cloturee' || f.to === 'annulee'
    ? (await one('select coalesce(case when $1 = \'qr\' then qr_days else classique_days end, default_days) as d from retention_settings where id = 1', [o.kind])).d
    : null;
  // Mise à jour conditionnelle : deux membres qui cliquent en même temps ne passent pas tous les deux.
  const done = await query(
    `update orders set status = $2,
        assigned_to = case when $2 = 'prise_en_charge' then $3 else assigned_to end,
        closed_at = case when $2 = 'cloturee' then now() else closed_at end,
        cancelled_at = case when $2 = 'annulee' then now() else cancelled_at end,
        retention_until = case when $4::int is not null then now() + make_interval(days => $4::int) else retention_until end
      where id = $1 and status = $5 returning id`, [o.id, f.to, m.id, days, o.status]);
  if (!done.length) throw new HttpError(409, 'La commande vient d’être modifiée par quelqu’un d’autre : rechargez-la.');
  await query(`insert into order_status_history (order_id, from_status, to_status, actor_kind, actor_id, actor_label, note) values ($1, $2, $3, 'membre', $4, $5, $6)`,
    [o.id, o.status, f.to, m.id, m.full_name, f.note]);
  await audit(memberActor(m), 'order.status_changed', { type: 'order', id: f.ref }, { data: { from: o.status, to: f.to, note: f.note }, ipHash: ip });
  return { ok: true, status: f.to };
}

async function memberTarget(id) {
  const t = await one(`select m.id, m.email, m.full_name, m.status, r.key as role_key from members m join roles r on r.id = m.role_id where m.id = $1 and m.status <> 'supprime'`, [id]);
  if (!t) throw new HttpError(404, 'Membre introuvable.');
  return t;
}
/** Il doit toujours rester au moins un administrateur annexe actif. */
async function assertNotLastAdmin(target) {
  if (target.role_key !== 'admin_annexe' || target.status !== 'actif') return;
  const n = (await one(`select count(*)::int as n from members m join roles r on r.id = m.role_id where r.key = 'admin_annexe' and m.status = 'actif'`)).n;
  if (n <= 1) throw new HttpError(409, 'C’est le dernier administrateur actif de l’annexe : nommez-en un autre d’abord.');
}
async function linkFor(req, table, memberId, hours) {
  await query(`update ${table} set used_at = now() where member_id = $1 and used_at is null returning id`, [memberId]);
  const { token, hash } = newToken();
  await query(`insert into ${table} (member_id, token_hash, expires_at) values ($1, $2, now() + make_interval(hours => $3)) returning id`, [memberId, hash, hours]);
  return `${siteUrl(req)}/${table === 'invitations' ? 'invitation' : 'mot-de-passe'}/${token}`;
}

const ACTIONS = {
  // Présence sur une commande : « ouverte par … », visible des autres membres.
  async 'presence.open'(m, b, ip) {
    need(m, 'orders.open');
    const f = parse(z.object({ ref: Ref, tab: Tab }), b);
    const o = await one('select id, first_opened_at from orders where reference = $1 and deleted_at is null', [f.ref]);
    if (!o) throw new HttpError(404, 'Commande introuvable.');
    await query(`insert into order_presence (order_id, member_id, tab_id) values ($1, $2, $3)
                 on conflict (order_id, member_id, tab_id) do update set seen_at = now() returning order_id`, [o.id, m.id, f.tab]);
    await query('update orders set first_opened_at = coalesce(first_opened_at, now()), last_opened_at = now(), last_opened_by = $2 where id = $1 returning id', [o.id, m.id]);
    if (!o.first_opened_at) await audit(memberActor(m), 'order.first_opened', { type: 'order', id: f.ref }, { ipHash: ip });
    return { ok: true };
  },
  async 'presence.beat'(m, b) {
    const f = parse(z.object({ ref: Ref, tab: Tab }), b);
    await query(`update order_presence set seen_at = now() where member_id = $1 and tab_id = $2 and order_id = (select id from orders where reference = $3) returning order_id`, [m.id, f.tab, f.ref]);
    return { ok: true };
  },
  async 'presence.close'(m, b) {
    const f = parse(z.object({ tab: Tab }), b);
    await query('delete from order_presence where member_id = $1 and tab_id = $2 returning order_id', [m.id, f.tab]);
    return { ok: true };
  },

  'order.status': changeStatus,

  // Commande prise au comptoir (client présent, sans fichier en ligne).
  async 'order.create'(m, b, ip) {
    need(m, 'orders.process');
    const f = parse(z.object({ title: txt('Objet', 2, 160), message: optTxt(4000), depositor_name: txt('Nom du client', 2, 120), depositor_phone: Phone }), b);
    const d = await one('insert into depositors (full_name, phone) values ($1, $2) returning id', [f.depositor_name, f.depositor_phone]);
    const o = await one(`insert into orders (kind, channel, title, message, depositor_id, status, assigned_to) values ('classique', 'comptoir', $1, $2, $3, 'prise_en_charge', $4) returning id, reference`,
      [f.title, f.message, d.id, m.id]);
    await query(`insert into order_status_history (order_id, from_status, to_status, actor_kind, actor_id, actor_label, note) values ($1, null, 'prise_en_charge', 'membre', $2, $3, 'Commande prise au comptoir')`, [o.id, m.id, m.full_name]);
    await audit(memberActor(m), 'order.created', { type: 'order', id: o.reference }, { data: { channel: 'comptoir' }, ipHash: ip });
    return { reference: o.reference };
  },

  // --- Dépôt par QR code (réglages) ---
  async 'depot.settings'(m, b, ip) {
    need(m, 'qr.manage');
    const input = parse(z.object({
      enabled: z.boolean().optional(), max_files: z.coerce.number().int().optional(), max_file_mb: z.coerce.number().int().optional(),
      retention_days: z.coerce.number().int().optional(), regenerate_qr: z.boolean().optional(), categories: z.array(z.unknown()).max(20).optional(),
    }).strict(), Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'action')));
    return { depot: await saveDepot(memberActor(m), input, ip) };
  },

  // Diagnostic : envoi réel d'un petit fichier de test DEPUIS LE NAVIGATEUR vers le bucket
  // (même chemin que le client), puis vérification et effacement par le serveur.
  async 'depot.test_upload'(m) {
    need(m, 'qr.manage');
    const key = `verification/${randomUUID()}`;
    const body = 'Test d’envoi E-MAN PROD Annexe';
    const size = Buffer.byteLength(body);
    const prepared = storage().prepareUpload({ key, contentType: 'text/plain', size });
    return { key, body, upload: prepared.upload };
  },
  async 'depot.test_check'(m, b, ip) {
    need(m, 'qr.manage');
    const f = parse(z.object({ key: z.string().regex(/^verification\/[0-9a-f-]{36}$/, 'Clé de test invalide.'), browser_status: z.number().int().min(0).max(599) }), b);
    const store = storage();
    const stat = await store.inspect({ storage_key: f.key }, 0).catch(() => null);
    if (stat) await store.remove({ storage_key: f.key }).catch(() => {});
    const ok = Boolean(stat) && f.browser_status >= 200 && f.browser_status < 300;
    await audit(memberActor(m), 'depot.upload_tested', { type: 'depot', id: 'test' }, { result: ok ? 'ok' : 'echec', data: { browser_status: f.browser_status, received: Boolean(stat) }, ipHash: ip });
    return { ok, received: Boolean(stat), browser_status: f.browser_status };
  },

  // --- Fiche commande : caractéristiques complétées par l'équipe, commentaires internes ---
  async 'order.specs'(m, b, ip) {
    need(m, 'orders.process');
    const f = parse(z.object({ ref: Ref, work_specs: z.record(z.string().trim().min(1).max(40), z.string().trim().max(300)) }), b);
    if (Object.keys(f.work_specs).length > 30) throw new HttpError(400, '30 caractéristiques au maximum.');
    const o = await one('select id, work_specs, status from orders where reference = $1 and deleted_at is null', [f.ref]);
    if (!o) throw new HttpError(404, 'Commande introuvable.');
    if (['cloturee', 'annulee'].includes(o.status)) throw new HttpError(409, 'Commande terminée : ses caractéristiques ne se modifient plus.');
    await query('update orders set work_specs = $2::jsonb where id = $1 returning id', [o.id, JSON.stringify(f.work_specs)]);
    await audit(memberActor(m), 'order.specs_updated', { type: 'order', id: f.ref }, { data: { before: o.work_specs || {}, after: f.work_specs }, ipHash: ip });
    return { ok: true };
  },
  async 'order.note'(m, b, ip) {
    need(m, 'orders.process');
    const f = parse(z.object({ ref: Ref, body: txt('Commentaire', 1, 2000) }), b);
    const o = await one('select id from orders where reference = $1 and deleted_at is null', [f.ref]);
    if (!o) throw new HttpError(404, 'Commande introuvable.');
    await query('insert into order_notes (order_id, member_id, author_label, body) values ($1, $2, $3, $4) returning id', [o.id, m.id, m.full_name, f.body]);
    await audit(memberActor(m), 'order.note_added', { type: 'order', id: f.ref }, { ipHash: ip });
    return { ok: true };
  },

  // --- Membres (permission sensible : code 2FA récent) ---
  async 'member.invite'(m, b, ip) {
    await requireMember(m.req, 'members.manage');
    const f = parse(z.object({ email: z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(254), full_name: txt('Nom complet', 2, 120), phone: Phone, role: z.string().regex(/^[a-z_]{3,30}$/) }), b);
    const role = await one('select id, name from roles where key = $1', [f.role]);
    if (!role) throw new HttpError(400, 'Rôle inconnu.');
    const exists = await one(`select id from members where email = $1 and status <> 'supprime'`, [f.email]);
    if (exists) throw new HttpError(409, 'Un membre utilise déjà cette adresse e-mail.');
    const nm = await one(`insert into members (email, full_name, phone, role_id, created_by_kind, created_by_member, created_by_label) values ($1, $2, $3, $4, 'membre', $5, $6) returning id`,
      [f.email, f.full_name, f.phone, role.id, m.id, m.full_name]);
    const link = await linkFor(m.req, 'invitations', nm.id, 72);
    await audit(memberActor(m), 'member.invited', { type: 'member', id: nm.id }, { data: { role: f.role }, ipHash: ip });
    return { id: nm.id, link, expires_hours: 72 };
  },
  async 'member.invitation_link'(m, b, ip) {
    await requireMember(m.req, 'members.manage');
    const t = await memberTarget(parse(Uuid, b.id));
    if (t.status !== 'invite') throw new HttpError(409, 'Ce membre a déjà activé son compte : utilisez « Nouveau mot de passe ».');
    const link = await linkFor(m.req, 'invitations', t.id, 72);
    await audit(memberActor(m), 'member.invitation_renewed', { type: 'member', id: t.id }, { ipHash: ip });
    return { link, expires_hours: 72 };
  },
  async 'member.reset_link'(m, b, ip) {
    await requireMember(m.req, 'members.manage');
    const t = await memberTarget(parse(Uuid, b.id));
    if (t.status !== 'actif') throw new HttpError(409, 'Seul un membre actif peut recevoir un lien de nouveau mot de passe.');
    const link = await linkFor(m.req, 'password_resets', t.id, 24);
    await audit(memberActor(m), 'member.reset_link_created', { type: 'member', id: t.id }, { ipHash: ip });
    return { link, expires_hours: 24 };
  },
  async 'member.role'(m, b, ip) {
    await requireMember(m.req, 'members.manage');
    const f = parse(z.object({ id: Uuid, role: z.string().regex(/^[a-z_]{3,30}$/) }), b);
    if (f.id === m.id) throw new HttpError(409, 'Vous ne pouvez pas changer votre propre rôle.');
    const t = await memberTarget(f.id);
    const role = await one('select id, key from roles where key = $1', [f.role]);
    if (!role) throw new HttpError(400, 'Rôle inconnu.');
    if (role.key !== 'admin_annexe') await assertNotLastAdmin(t);
    await query('update members set role_id = $2 where id = $1 returning id', [t.id, role.id]);
    // Nouveau rôle : les sessions ouvertes sont fermées (les droits repartent de zéro).
    await query(`update sessions set revoked_at = now(), revoked_reason = 'role_change' where member_id = $1 and revoked_at is null returning id`, [t.id]);
    await audit(memberActor(m), 'member.role_changed', { type: 'member', id: t.id }, { data: { from: t.role_key, to: role.key }, ipHash: ip });
    return { ok: true };
  },
  async 'member.status'(m, b, ip) {
    await requireMember(m.req, 'members.manage');
    const f = parse(z.object({ id: Uuid, status: z.enum(['actif', 'desactive']) }), b);
    if (f.id === m.id) throw new HttpError(409, 'Vous ne pouvez pas désactiver votre propre compte.');
    const t = await memberTarget(f.id);
    if (t.status === 'invite') throw new HttpError(409, 'Ce membre n’a pas encore activé son compte.');
    if (f.status === 'desactive') await assertNotLastAdmin(t);
    await query(`update members set status = $2, disabled_at = case when $2 = 'desactive' then now() else null end, failed_logins = 0, locked_until = null where id = $1 returning id`, [t.id, f.status]);
    if (f.status === 'desactive') await query(`update sessions set revoked_at = now(), revoked_reason = 'desactive' where member_id = $1 and revoked_at is null returning id`, [t.id]);
    await audit(memberActor(m), f.status === 'actif' ? 'member.reactivated' : 'member.disabled', { type: 'member', id: t.id }, { ipHash: ip });
    return { ok: true };
  },

  // --- Bannières de l'accueil ---
  async 'banner.save'(m, b, ip) {
    need(m, 'content.manage');
    const f = parse(z.object({
      id: Uuid.optional(),
      image: z.enum(IMAGES, { errorMap: () => ({ message: 'Image non disponible.' }) }),
      alt: txt('Description de l’image', 3, 160), tag: optTxt(40), title: txt('Titre', 3, 90), text: optTxt(220), cta: optTxt(30),
      href: z.enum(LINKS).optional().nullable(), active: z.boolean().default(true),
    }), b);
    if (f.cta && !f.href) throw new HttpError(400, 'Choisissez la page vers laquelle mène le bouton.');
    const vals = [f.image, f.alt, f.tag, f.title, f.text, f.cta, f.cta ? f.href : null, f.active, m.full_name];
    let id = f.id;
    if (id) {
      const r = await query('update banners set image=$1, alt=$2, tag=$3, title=$4, text=$5, cta=$6, href=$7, active=$8, updated_by_label=$9 where id = $10 returning id', [...vals, id]);
      if (!r.length) throw new HttpError(404, 'Bannière introuvable.');
    } else {
      id = (await one(`insert into banners (image, alt, tag, title, text, cta, href, active, updated_by_label, position)
                       values ($1,$2,$3,$4,$5,$6,$7,$8,$9, (select coalesce(max(position), 0) + 1 from banners)) returning id`, vals)).id;
    }
    await audit(memberActor(m), f.id ? 'banner.updated' : 'banner.created', { type: 'banner', id }, { data: { title: f.title, active: f.active }, ipHash: ip });
    return { id };
  },
  async 'banner.delete'(m, b, ip) {
    need(m, 'content.manage');
    const id = parse(Uuid, b.id);
    const r = await query('delete from banners where id = $1 returning title', [id]);
    if (!r.length) throw new HttpError(404, 'Bannière introuvable.');
    await audit(memberActor(m), 'banner.deleted', { type: 'banner', id }, { data: { title: r[0].title }, ipHash: ip });
    return { ok: true };
  },
  async 'banner.move'(m, b, ip) {
    need(m, 'content.manage');
    const f = parse(z.object({ id: Uuid, dir: z.enum(['up', 'down']) }), b);
    const list = await query('select id from banners order by position, created_at');
    const i = list.findIndex((x) => x.id === f.id);
    const j = f.dir === 'up' ? i - 1 : i + 1;
    if (i < 0) throw new HttpError(404, 'Bannière introuvable.');
    if (j < 0 || j >= list.length) return { ok: true };
    [list[i], list[j]] = [list[j], list[i]];
    for (const [k, x] of list.entries()) await query('update banners set position = $2 where id = $1 returning id', [x.id, k + 1]);
    await audit(memberActor(m), 'banner.moved', { type: 'banner', id: f.id }, { ipHash: ip });
    return { ok: true };
  },
};

export default handler({
  async GET(req, res) {
    const m = await requireMember(req);
    const q = readQuery(req, { view: z.enum(Object.keys(VIEWS)).optional(), ref: z.string().max(30).optional(), id: z.string().max(40).optional(), inline: z.string().max(1).optional(), kind: z.string().max(20).optional(), status: z.string().max(20).optional(), open: z.string().max(1).optional(), q: z.string().max(80).optional(), before: z.string().max(20).optional() });
    const { view = 'dashboard', ...rest } = q;
    send(res, 200, await VIEWS[view](m, rest));
  },
  async POST(req, res) {
    const m = await requireMember(req);
    m.req = req;
    const b = await readJson(req);
    if (!Object.hasOwn(ACTIONS, String(b.action))) throw new HttpError(400, 'Action inconnue.');
    send(res, 200, await ACTIONS[b.action](m, b, ipHash(req)));
  },
});
