// Vérification des appels du siège (emanprod.com) vers /api/v1/siege.
//
// L'annexe ne connaît que la clé PUBLIQUE Ed25519 du siège (SIEGE_PUBLIC_KEY) : elle ne peut pas
// fabriquer un appel du siège, et rien de secret du siège n'est stocké ici.
//
// Un appel est accepté seulement si, dans cet ordre :
//   1. l'identifiant de clé est celui attendu (SIEGE_KEY_ID) ;
//   2. l'horodatage est à moins de 5 minutes de l'heure du serveur ;
//   3. la signature Ed25519 couvre méthode, chemin, clé, horodatage, nonce et empreinte du contenu ;
//   4. le nonce n'a jamais servi (enregistré en base : un appel intercepté ne peut pas être rejoué) ;
//   5. le contenu est conforme (opération connue, paramètres valides, administrateur du siège) ;
//   6. l'opération fait partie des droits accordés au siège (SIEGE_SCOPES) ;
//   7. pour une modification, l'administrateur a validé Google Authenticator il y a moins de 10 min.
// Tout refus est inscrit au journal d'audit, sans le contenu ni la signature.
import { createPublicKey, verify, createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError } from './http.js';

export const SIEGE_PATH = '/api/v1/siege';
const SKEW_SECONDS = 300;
const sha256hex = (s) => createHash('sha256').update(s).digest('hex');

/** Opération → droit nécessaire. */
export const OPS = {
  status: 'status:read',
  'orders.list': 'orders:read',
  'order.get': 'orders:read',
  'members.list': 'members:read',
  'audit.list': 'audit:read',
  'member.set_status': 'members:write',
};
const WRITES = ['member.set_status'];
export const DEFAULT_SCOPES = ['status:read', 'orders:read', 'members:read', 'audit:read'];
const ALL_SCOPES = [...new Set(Object.values(OPS))];

/** Clé publique : PEM (\n échappés acceptés) ou DER SPKI en base64. */
function parsePublicKey(raw) {
  const text = String(raw || '').trim().replace(/\\n/g, '\n');
  const key = text.includes('BEGIN') ? createPublicKey(text) : createPublicKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('type');
  return key;
}

/** Configuration de la liaison (sans secret : la clé publique n'en est pas un). */
export function siegeConfig(env = process.env) {
  if (!String(env.SIEGE_PUBLIC_KEY || '').trim()) return null;
  // Une clé PRIVÉE n'a rien à faire ici (elle permettrait de se faire passer pour le siège).
  if (/PRIVATE/i.test(env.SIEGE_PUBLIC_KEY)) return { error: 'SIEGE_PUBLIC_KEY contient une clé privée : seule la clé PUBLIQUE du siège doit être ici.' };
  let key;
  try { key = parsePublicKey(env.SIEGE_PUBLIC_KEY); } catch { return { error: 'SIEGE_PUBLIC_KEY illisible (clé publique Ed25519 attendue).' }; }
  const keyId = String(env.SIEGE_KEY_ID || 'siege-1').trim();
  const asked = String(env.SIEGE_SCOPES || '').split(',').map((x) => x.trim()).filter(Boolean);
  const scopes = asked.length ? asked.filter((x) => ALL_SCOPES.includes(x)) : DEFAULT_SCOPES;
  return { key, keyId, scopes };
}

const Headers = z.object({
  'x-siege-key-id': z.string().regex(/^[a-z0-9-]{3,40}$/),
  'x-siege-timestamp': z.string().regex(/^[0-9]{9,11}$/),
  'x-siege-nonce': z.string().regex(/^[A-Za-z0-9_-]{24,64}$/),
  'x-siege-signature': z.string().regex(/^[A-Za-z0-9_-]{80,90}$/),
});

const Actor = z.object({
  id: z.string().uuid(),
  label: z.string().trim().min(1).max(80),
  role: z.literal('admin'),
  mfa_at: z.string().datetime({ offset: true }).nullable(),
}).strict();
const Payload = z.object({
  op: z.enum(Object.keys(OPS)),
  params: z.record(z.string().max(40), z.unknown()).default({}),
  actor: Actor,
  requested_at: z.string().datetime({ offset: true }),
}).strict();

/** Erreur de refus, avec un motif court pour le journal (jamais renvoyé en détail). */
export class SiegeRefused extends HttpError {
  constructor(status, message, reason) {
    super(status, message);
    this.reason = reason;
  }
}

/**
 * Vérifie un appel du siège et renvoie { op, params, actor } ou lève SiegeRefused.
 * @param {object} req      requête (en-têtes en minuscules)
 * @param {string} payload  texte signé tel que reçu
 */
export async function verifySiegeCall(req, payload, { env = process.env, now = Date.now() } = {}) {
  const cfg = siegeConfig(env);
  if (!cfg) throw new SiegeRefused(503, 'Liaison avec le siège non configurée.', 'non_configure');
  if (cfg.error) throw new SiegeRefused(503, 'Liaison avec le siège mal configurée.', 'cle_illisible');
  const h = Headers.safeParse(req.headers || {});
  if (!h.success) throw new SiegeRefused(401, 'Signature du siège absente ou invalide.', 'entetes');
  const { 'x-siege-key-id': keyId, 'x-siege-timestamp': ts, 'x-siege-nonce': nonce, 'x-siege-signature': sig } = h.data;
  if (keyId !== cfg.keyId) throw new SiegeRefused(401, 'Signature du siège invalide.', 'cle_inconnue');
  if (Math.abs(now / 1000 - Number(ts)) > SKEW_SECONDS) throw new SiegeRefused(401, 'Appel du siège expiré : vérifiez l’heure des serveurs.', 'expire');
  if (typeof payload !== 'string' || payload.length > 32 * 1024) throw new SiegeRefused(401, 'Signature du siège invalide.', 'contenu');
  const message = ['EMANPROD-SIEGE-V1', 'POST', SIEGE_PATH, keyId, ts, nonce, sha256hex(payload)].join('\n');
  let good = false;
  try { good = verify(null, Buffer.from(message), cfg.key, Buffer.from(sig, 'base64url')); } catch { good = false; }
  if (!good) throw new SiegeRefused(401, 'Signature du siège invalide.', 'signature');
  // Nonce à usage unique : l'insertion échoue s'il a déjà servi (contrainte de clé primaire).
  const fresh = await query('insert into siege_nonces (nonce) values ($1) on conflict do nothing returning nonce', [nonce]);
  if (!fresh.length) throw new SiegeRefused(401, 'Appel du siège déjà utilisé (rejeu refusé).', 'rejeu');
  // Ménage : un nonce plus vieux que la fenêtre d'horodatage ne peut plus être rejoué.
  if (Math.random() < 0.05) await query(`delete from siege_nonces where seen_at < now() - interval '15 minutes'`).catch(() => {});
  let parsed;
  try { parsed = Payload.safeParse(JSON.parse(payload)); } catch { parsed = { success: false }; }
  if (!parsed.success) throw new SiegeRefused(400, 'Contenu de l’appel du siège invalide.', 'format');
  const { op, params, actor } = parsed.data;
  if (!cfg.scopes.includes(OPS[op])) throw new SiegeRefused(403, 'Cette opération n’est pas autorisée pour le siège.', 'hors_droits');
  if (WRITES.includes(op)) {
    const at = actor.mfa_at ? Date.parse(actor.mfa_at) : 0;
    if (now - at > 10 * 60000) {
      const err = new SiegeRefused(403, 'Action sensible : l’administrateur du siège doit confirmer avec Google Authenticator.', 'mfa');
      err.code = 'mfa_step_up';
      throw err;
    }
  }
  return { op, params, actor, nonce };
}

/** Auteur pour le journal d'audit : toujours « siège », jamais un membre de l'annexe. */
export const siegeActor = (actor) => ({ kind: 'siege', id: actor.id, label: `Siège — ${actor.label}` });
