// Journal d'audit : qui, quoi, sur quoi, quand, depuis quelle application, avec quel résultat.
// Table en ajout seulement (la base refuse toute modification ou suppression).
import { query } from './db.js';
import { redact } from './http.js';

const KINDS = ['membre', 'siege', 'systeme', 'visiteur'];
const RESULTS = ['ok', 'refuse', 'echec'];

/**
 * @param {{kind: 'membre'|'siege'|'systeme'|'visiteur', id?: string|null, label?: string|null}} actor
 * @param {string} action  ex. « member.invited », « order.status_changed »
 * @param {{type?: string, id?: string}} entity
 * @param {{result?: 'ok'|'refuse'|'echec', data?: object, ipHash?: string, requestId?: string}} options
 */
export async function audit(actor, action, entity = {}, { result = 'ok', data = {}, ipHash = null, requestId = null } = {}) {
  if (!KINDS.includes(actor?.kind)) throw new Error('Auteur d’audit invalide.');
  if (!RESULTS.includes(result)) throw new Error('Résultat d’audit invalide.');
  if (!/^[a-z_]+\.[a-z_.]+$/.test(action)) throw new Error('Action d’audit invalide.');
  await query(
    `insert into audit_log (actor_kind, actor_id, actor_label, app, action, entity_type, entity_id, result, ip_hash, request_id, data)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)`,
    [actor.kind, actor.id || null, actor.label ? String(actor.label).slice(0, 120) : null, actor.kind === 'siege' ? 'siege' : 'annexe',
      action, entity.type || null, entity.id ? String(entity.id) : null, result, ipHash, requestId, JSON.stringify(clean(data))],
  );
}

/** Aucun secret dans le journal : les champs sensibles sont retirés, les textes longs masqués. */
function clean(data) {
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (/password|secret|token|key|hash|otp|code_2fa/i.test(k)) continue;
    out[k] = typeof v === 'string' ? redact(v) : v;
  }
  return out;
}

export const SYSTEM = Object.freeze({ kind: 'systeme', id: null, label: 'Système' });
