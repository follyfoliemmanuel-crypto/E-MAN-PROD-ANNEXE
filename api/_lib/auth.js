// Authentification des membres de l'annexe.
//   - Pas d'inscription publique : un compte naît d'une invitation (administrateur, siège ou
//     commande « npm run membre:inviter » sur le serveur).
//   - Mots de passe : scrypt (sel aléatoire), jamais stockés ni journalisés en clair.
//   - Session : jeton aléatoire de 256 bits dans un cookie HttpOnly, Secure, SameSite=Strict ;
//     seule son empreinte est en base. Expiration absolue 7 jours, inactivité 12 h.
//   - Google Authenticator (TOTP) : obligatoire pour les rôles qui l'exigent ; code récent
//     (10 min) exigé pour les permissions sensibles. Secret chiffré (AES-256-GCM).
//   - Les rôles et permissions ne viennent JAMAIS du navigateur : toujours relus en base.
import { scrypt, randomBytes, createCipheriv, createDecipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { query, one } from './db.js';
import { HttpError, isHttps } from './http.js';
import { config } from './config.js';
import { sha256, newToken, ipHash } from './security.js';

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const SESSION_DAYS = 7;
export const STEP_UP_MINUTES = 10;

// --- Mots de passe -----------------------------------------------------------------------
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function checkPassword(password, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  // Pas de compte / pas de mot de passe : calcul fait quand même (même durée de réponse).
  const expected = kind === 'scrypt' && hash ? Buffer.from(hash, 'base64') : randomBytes(64);
  const got = await scryptAsync(String(password).normalize('NFKC'), salt ? Buffer.from(salt, 'base64') : randomBytes(16), 64, SCRYPT);
  return kind === 'scrypt' && expected.length === got.length && timingSafeEqual(expected, got);
}
/** Règles : 12 caractères au moins, pas l'e-mail, pas une suite triviale. */
export function passwordProblem(password, email = '') {
  const p = String(password || '');
  if (p.length < 12) return 'Le mot de passe doit faire 12 caractères au moins.';
  if (p.length > 200) return 'Mot de passe trop long.';
  if (new Set(p).size < 5) return 'Mot de passe trop simple : variez les caractères.';
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 4 && p.toLowerCase().includes(local)) return 'Le mot de passe ne doit pas contenir votre adresse e-mail.';
  if (/^(.)\1+$|123456|azerty|qwerty|password|motdepasse|emanprod/i.test(p)) return 'Mot de passe trop courant.';
  return null;
}

// --- Chiffrement du secret 2FA ----------------------------------------------------------------
const encKey = () => createHash('sha256').update('annexe-mfa:' + config().encryptionKey).digest();
export function encrypt(text) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}
export function decrypt(blob) {
  const [v, iv, tag, data] = String(blob || '').split('.');
  if (v !== 'v1') throw new Error('secret illisible');
  const d = createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

// --- TOTP (RFC 6238 : SHA-1, 6 chiffres, 30 s) -----------------------------------------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  const bytes = randomBytes(20);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g).map((x) => B32[parseInt(x, 2)]).join('');
}
function base32Decode(s) {
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)));
}
export function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
/** Code accepté dans une fenêtre de ±30 s. */
export function checkTotp(secret, code) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^[0-9]{6}$/.test(c)) return false;
  const now = Math.floor(Date.now() / 30000);
  return [-1, 0, 1].some((d) => timingSafeEqual(Buffer.from(totp(secret, now + d)), Buffer.from(c)));
}
export const otpauthUri = (secret, email) =>
  `otpauth://totp/${encodeURIComponent('E-MAN PROD Annexe:' + email)}?secret=${secret}&issuer=${encodeURIComponent('E-MAN PROD Annexe')}&digits=6&period=30`;

/** Codes de secours : 8 codes à usage unique, seules leurs empreintes sont gardées. */
export function newRecoveryCodes() {
  const codes = Array.from({ length: 8 }, () => randomBytes(5).toString('hex').toUpperCase().replace(/(.{5})(.{5})/, '$1-$2'));
  return { codes, hashes: codes.map((c) => sha256('recup:' + c)) };
}

// --- Cookies ------------------------------------------------------------------------------
const cookieName = (req) => (isHttps(req) ? '__Host-ax_session' : 'ax_session');
export function readCookie(req, name) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function setCookie(req, res, value, maxAge) {
  const secure = isHttps(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${cookieName(req)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
}

// --- Sessions -----------------------------------------------------------------------------
export async function openSession(req, res, memberId, { mfa = false } = {}) {
  const { token, hash } = newToken();
  await query(
    `insert into sessions (token_hash, member_id, expires_at, mfa_at, ip_hash, user_agent)
     values ($1, $2, now() + make_interval(days => $3), $4, $5, $6) returning id`,
    [hash, memberId, SESSION_DAYS, mfa ? new Date() : null, ipHash(req), String(req.headers['user-agent'] || '').slice(0, 300)],
  );
  await query('update members set last_login_at = now(), failed_logins = 0, locked_until = null where id = $1 returning id', [memberId]);
  setCookie(req, res, token, SESSION_DAYS * 86400);
}
export async function closeSession(req, res) {
  const token = readCookie(req, cookieName(req));
  if (token) await query(`update sessions set revoked_at = now(), revoked_reason = 'deconnexion' where token_hash = $1 and revoked_at is null returning id`, [sha256(token)]);
  setCookie(req, res, '', 0);
}

/** Membre connecté (ou null). Rôle, permissions et état relus en base à chaque requête. */
export async function currentMember(req) {
  const token = readCookie(req, cookieName(req));
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const m = await one(
    `select s.id as session_id, s.mfa_at, s.last_seen_at, m.id, m.email, m.full_name, m.status, m.mfa_enabled_at,
            r.id as role_id, r.key as role_key, r.name as role_name, r.mfa_required,
            array(select permission_key from role_permissions where role_id = r.id
                  union select permission_key from member_permissions where member_id = m.id) as permissions
       from sessions s join members m on m.id = s.member_id join roles r on r.id = m.role_id
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now()
        and s.last_seen_at > now() - make_interval(mins => s.idle_minutes)`,
    [sha256(token)],
  );
  if (!m || m.status !== 'actif') return null;
  // Rôle qui exige la 2FA, mais 2FA désactivée depuis : la session ne vaut plus rien.
  if (m.mfa_required && !m.mfa_enabled_at) return null;
  if (Date.now() - new Date(m.last_seen_at).getTime() > 60000) {
    await query('update sessions set last_seen_at = now() where id = $1 returning id', [m.session_id]);
  }
  return m;
}

export const memberActor = (m) => ({ kind: 'membre', id: m.id, label: m.full_name });

/**
 * Exige un membre connecté, avec la permission demandée. Permission sensible : code 2FA
 * saisi depuis moins de 10 minutes (sinon code « mfa_step_up » pour l'interface).
 */
export async function requireMember(req, permission = null) {
  const m = await currentMember(req);
  if (!m) throw new HttpError(401, 'Connectez-vous pour continuer.');
  if (permission) {
    if (!m.permissions.includes(permission)) throw new HttpError(403, 'Vous n’avez pas la permission pour cette action.');
    const p = await one('select sensitive from permissions where key = $1', [permission]);
    if (p?.sensitive) assertStepUp(m);
  }
  return m;
}
export function assertStepUp(m) {
  const fresh = m.mfa_at && Date.now() - new Date(m.mfa_at).getTime() < STEP_UP_MINUTES * 60000;
  if (fresh) return;
  const err = new HttpError(403, m.mfa_enabled_at ? 'Action sensible : confirmez avec le code de Google Authenticator.' : 'Action sensible : activez d’abord Google Authenticator (Mon compte).');
  err.code = m.mfa_enabled_at ? 'mfa_step_up' : 'mfa_required';
  throw err;
}
