// Briques de sécurité communes : empreintes, jetons, comparaison à temps constant,
// limites de fréquence en base (communes à toutes les instances de fonction).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { query } from './db.js';
import { HttpError, clientIp } from './http.js';
import { config } from './config.js';

export const sha256 = (text) => createHash('sha256').update(String(text)).digest('hex');

/** Jeton aléatoire de 256 bits (lien d'invitation, session, session de dépôt). Seule son empreinte est stockée. */
export function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256(token) };
}

/** Empreinte d'une adresse IP : jamais l'adresse en clair dans la base ni dans le journal. */
export function ipHash(req) {
  return createHmac('sha256', config().ipSalt).update(clientIp(req)).digest('hex').slice(0, 32);
}

/** Comparaison de secrets sans fuite par le temps de réponse (longueurs différentes comprises). */
export function safeEqual(a, b) {
  const x = createHash('sha256').update(String(a ?? '')).digest();
  const y = createHash('sha256').update(String(b ?? '')).digest();
  return timingSafeEqual(x, y) && String(a ?? '').length === String(b ?? '').length;
}

/**
 * Limite de fréquence : au plus `max` évènements par `minutes` pour ce compartiment.
 * L'évènement est compté même s'il est refusé (un robot ne gagne rien à insister).
 */
export async function rateLimit(bucket, max, minutes, message = 'Trop de tentatives. Réessayez dans quelques minutes.') {
  const [{ n }] = await query(
    `with ins as (insert into rate_events (bucket) values ($1) returning 1)
     select count(*)::int as n from rate_events where bucket = $1 and created_at > now() - make_interval(mins => $2)`,
    [bucket, minutes],
  );
  if (Math.random() < 0.02) await query(`delete from rate_events where created_at < now() - interval '2 days'`);
  if (n >= max) throw new HttpError(429, message);
}

/** Tâche planifiée : secret attendu en « Bearer », comparé à temps constant. */
export function assertCron(req) {
  if (!safeEqual(req.headers.authorization || '', `Bearer ${config().cronSecret}`)) throw new HttpError(404, 'Introuvable.');
}
