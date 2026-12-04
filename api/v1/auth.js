// /api/v1/auth — connexion des membres de l'annexe.
//   GET                        membre connecté (ou null)
//   GET ?invitation=<jeton>    invitation valable ? (nom et e-mail du membre invité)
//   GET ?reset=<jeton>         lien de nouveau mot de passe valable ?
//   POST { action, ... }       login, code, recovery, enrol_start, enrol_confirm, logout, step_up,
//                              invitation_accept, reset_accept, password_change,
//                              mfa_start, mfa_confirm, mfa_disable
// Messages de connexion volontairement identiques (compte inconnu, désactivé, mauvais mot de
// passe) : on ne révèle jamais si une adresse a un compte.
import { z } from 'zod';
import { handler, send, readJson, readQuery, HttpError, isHttps } from '../_lib/http.js';
import { query, one } from '../_lib/db.js';
import { audit } from '../_lib/audit.js';
import { ipHash, rateLimit, sha256, newToken } from '../_lib/security.js';
import {
  hashPassword, checkPassword, passwordProblem, encrypt, decrypt, newTotpSecret, checkTotp, otpauthUri,
  newRecoveryCodes, openSession, closeSession, currentMember, readCookie, memberActor, requireMember,
} from '../_lib/auth.js';

const Email = z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(254);
const Password = z.string().min(1, 'Mot de passe requis.').max(200);
const Code = z.string().trim().regex(/^[0-9 ]{6,7}$/, 'Code à 6 chiffres attendu.');
const Token = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Lien invalide ou incomplet.');
const parse = (schema, v) => {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message || 'Données invalides.');
  return r.data;
};
const GENERIC = 'E-mail ou mot de passe incorrect.';
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

// --- Défi de connexion (entre le mot de passe et le code 2FA) ------------------------------
const challengeCookie = (req) => (isHttps(req) ? '__Host-ax_defi' : 'ax_defi');
function setChallenge(req, res, value, maxAge) {
  res.setHeader('Set-Cookie', `${challengeCookie(req)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`);
}
async function newChallenge(req, res, memberId, purpose) {
  const { token, hash } = newToken();
  await query(`update login_challenges set used_at = now() where member_id = $1 and used_at is null returning id`, [memberId]);
  await query(`insert into login_challenges (token_hash, member_id, purpose, expires_at) values ($1, $2, $3, now() + interval '5 minutes') returning id`, [hash, memberId, purpose]);
  setChallenge(req, res, token, 300);
}
async function readChallenge(req, purpose) {
  const token = readCookie(req, challengeCookie(req));
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(401, 'Session de connexion expirée : recommencez.');
  const c = await one(
    `select c.id, c.attempts, m.id as member_id, m.email, m.full_name, m.status, m.mfa_secret_enc, m.mfa_enabled_at, m.mfa_recovery_hashes
       from login_challenges c join members m on m.id = c.member_id
      where c.token_hash = $1 and c.purpose = $2 and c.used_at is null and c.expires_at > now()`, [sha256(token), purpose]);
  if (!c || c.status !== 'actif') throw new HttpError(401, 'Session de connexion expirée : recommencez.');
  if (c.attempts >= 5) throw new HttpError(429, 'Trop de codes incorrects : recommencez la connexion.');
  return c;
}
const useChallenge = (id) => query('update login_challenges set used_at = now() where id = $1 returning id', [id]);

function meView(m) {
  if (!m) return null;
  return {
    id: m.id, email: m.email, full_name: m.full_name, role: { key: m.role_key, name: m.role_name, mfa_required: m.mfa_required },
    permissions: [...m.permissions].sort(), mfa_enabled: Boolean(m.mfa_enabled_at),
    mfa_recent: Boolean(m.mfa_at && Date.now() - new Date(m.mfa_at).getTime() < 10 * 60000),
  };
}

async function tokenRow(table, token) {
  const r = await one(
    `select t.id, t.member_id, m.email, m.full_name, m.status from ${table} t join members m on m.id = t.member_id
      where t.token_hash = $1 and t.used_at is null and t.expires_at > now() and m.status in ('invite', 'actif')`, [sha256(token)]);
  if (!r) throw new HttpError(410, 'Ce lien n’est plus valable (déjà utilisé ou expiré). Demandez-en un nouveau à un administrateur.');
  return r;
}

const ACTIONS = {
  async login(req, res, b, ip) {
    const email = parse(Email, b.email);
    const password = parse(Password, b.password);
    await rateLimit(`login:ip:${ip}`, 20, 15, 'Trop de tentatives de connexion. Réessayez dans 15 minutes.');
    await rateLimit(`login:email:${sha256(email)}`, 10, 15, 'Trop de tentatives de connexion. Réessayez dans 15 minutes.');
    const m = await one(
      `select m.id, m.full_name, m.status, m.password_hash, m.failed_logins, m.locked_until, m.mfa_enabled_at, r.mfa_required
         from members m join roles r on r.id = m.role_id where m.email = $1 and m.status <> 'supprime'`, [email]);
    const good = await checkPassword(password, m?.password_hash);
    if (m?.locked_until && new Date(m.locked_until) > new Date()) {
      await audit({ kind: 'visiteur', label: 'Connexion' }, 'auth.login', { type: 'member', id: m.id }, { result: 'refuse', data: { reason: 'verrouille' }, ipHash: ip });
      throw new HttpError(429, `Compte bloqué après plusieurs essais. Réessayez dans ${LOCK_MINUTES} minutes.`);
    }
    if (!m || !good || m.status !== 'actif') {
      if (m && !good) {
        await query(`update members set failed_logins = failed_logins + 1,
                       locked_until = case when failed_logins + 1 >= $2 then now() + make_interval(mins => $3) else locked_until end
                     where id = $1 returning id`, [m.id, LOCK_AFTER, LOCK_MINUTES]);
      }
      await audit({ kind: 'visiteur', label: 'Connexion' }, 'auth.login', m ? { type: 'member', id: m.id } : {}, { result: 'refuse', data: { reason: !m ? 'inconnu' : !good ? 'mot_de_passe' : m.status }, ipHash: ip });
      throw new HttpError(401, GENERIC);
    }
    await query('update members set failed_logins = 0 where id = $1 returning id', [m.id]);
    if (m.mfa_enabled_at) {
      await newChallenge(req, res, m.id, 'code');
      return { next: 'code' };
    }
    if (m.mfa_required) {
      await newChallenge(req, res, m.id, 'enrolement');
      return { next: 'enrolement' };
    }
    await openSession(req, res, m.id);
    await audit({ kind: 'membre', id: m.id, label: m.full_name }, 'auth.login', { type: 'member', id: m.id }, { ipHash: ip });
    return { next: 'espace' };
  },

  async code(req, res, b, ip) {
    const code = parse(Code, b.code);
    const c = await readChallenge(req, 'code');
    if (!checkTotp(decrypt(c.mfa_secret_enc), code)) {
      await query('update login_challenges set attempts = attempts + 1 where id = $1 returning id', [c.id]);
      await audit({ kind: 'visiteur', label: 'Connexion' }, 'auth.mfa', { type: 'member', id: c.member_id }, { result: 'refuse', ipHash: ip });
      throw new HttpError(401, 'Code incorrect. Vérifiez l’heure de votre téléphone et réessayez.');
    }
    await useChallenge(c.id);
    setChallenge(req, res, '', 0);
    await openSession(req, res, c.member_id, { mfa: true });
    await audit({ kind: 'membre', id: c.member_id, label: c.full_name }, 'auth.login', { type: 'member', id: c.member_id }, { data: { mfa: true }, ipHash: ip });
    return { next: 'espace' };
  },

  async recovery(req, res, b, ip) {
    const code = parse(z.string().trim().toUpperCase().regex(/^[0-9A-F]{5}-?[0-9A-F]{5}$/, 'Code de secours invalide.'), b.code).replace(/^(.{5})-?(.{5})$/, '$1-$2');
    const c = await readChallenge(req, 'code');
    const h = sha256('recup:' + code);
    if (!c.mfa_recovery_hashes.includes(h)) {
      await query('update login_challenges set attempts = attempts + 1 where id = $1 returning id', [c.id]);
      throw new HttpError(401, 'Code de secours incorrect ou déjà utilisé.');
    }
    await query('update members set mfa_recovery_hashes = array_remove(mfa_recovery_hashes, $2) where id = $1 returning id', [c.member_id, h]);
    await useChallenge(c.id);
    setChallenge(req, res, '', 0);
    await openSession(req, res, c.member_id, { mfa: true });
    await audit({ kind: 'membre', id: c.member_id, label: c.full_name }, 'auth.login', { type: 'member', id: c.member_id }, { data: { code_de_secours: true, restants: c.mfa_recovery_hashes.length - 1 }, ipHash: ip });
    return { next: 'espace', remaining: c.mfa_recovery_hashes.length - 1 };
  },

  // Première connexion d'un rôle qui exige la 2FA : le membre l'active avant d'entrer.
  async enrol_start(req) {
    const c = await readChallenge(req, 'enrolement');
    const secret = newTotpSecret();
    await query('update members set mfa_secret_enc = $2 where id = $1 and mfa_enabled_at is null returning id', [c.member_id, encrypt(secret)]);
    return { secret, uri: otpauthUri(secret, c.email) };
  },
  async enrol_confirm(req, res, b, ip) {
    const code = parse(Code, b.code);
    const c = await readChallenge(req, 'enrolement');
    if (!c.mfa_secret_enc || !checkTotp(decrypt(c.mfa_secret_enc), code)) {
      await query('update login_challenges set attempts = attempts + 1 where id = $1 returning id', [c.id]);
      throw new HttpError(401, 'Code incorrect. Scannez à nouveau le QR code et saisissez le code affiché.');
    }
    const { codes, hashes } = newRecoveryCodes();
    await query('update members set mfa_enabled_at = now(), mfa_recovery_hashes = $2 where id = $1 returning id', [c.member_id, hashes]);
    await useChallenge(c.id);
    setChallenge(req, res, '', 0);
    await openSession(req, res, c.member_id, { mfa: true });
    await audit({ kind: 'membre', id: c.member_id, label: c.full_name }, 'auth.mfa_enabled', { type: 'member', id: c.member_id }, { ipHash: ip });
    return { next: 'espace', recovery_codes: codes };
  },

  async logout(req, res, b, ip) {
    const m = await currentMember(req);
    await closeSession(req, res);
    if (m) await audit(memberActor(m), 'auth.logout', { type: 'member', id: m.id }, { ipHash: ip });
    return { ok: true };
  },

  async step_up(req, res, b, ip) {
    const m = await requireMember(req);
    const code = parse(Code, b.code);
    await rateLimit(`stepup:${m.id}`, 10, 10, 'Trop de codes. Patientez quelques minutes.');
    const row = await one('select mfa_secret_enc from members where id = $1 and mfa_enabled_at is not null', [m.id]);
    if (!row || !checkTotp(decrypt(row.mfa_secret_enc), code)) {
      await audit(memberActor(m), 'auth.step_up', { type: 'member', id: m.id }, { result: 'refuse', ipHash: ip });
      throw new HttpError(401, 'Code incorrect.');
    }
    await query('update sessions set mfa_at = now() where id = $1 returning id', [m.session_id]);
    return { ok: true };
  },

  async invitation_accept(req, res, b, ip) {
    const token = parse(Token, b.token);
    await rateLimit(`invite:${ip}`, 20, 15);
    const inv = await tokenRow('invitations', token);
    const problem = passwordProblem(b.password, inv.email);
    if (problem) throw new HttpError(400, problem);
    await query(`update members set password_hash = $2, status = 'actif', failed_logins = 0, locked_until = null where id = $1 and status = 'invite' returning id`,
      [inv.member_id, await hashPassword(b.password)]);
    await query('update invitations set used_at = now() where id = $1 returning id', [inv.id]);
    await audit({ kind: 'membre', id: inv.member_id, label: inv.full_name }, 'member.activated', { type: 'member', id: inv.member_id }, { ipHash: ip });
    return { ok: true, email: inv.email };
  },

  async reset_accept(req, res, b, ip) {
    const token = parse(Token, b.token);
    await rateLimit(`reset:${ip}`, 20, 15);
    const r = await tokenRow('password_resets', token);
    if (r.status !== 'actif') throw new HttpError(410, 'Ce lien n’est plus valable.');
    const problem = passwordProblem(b.password, r.email);
    if (problem) throw new HttpError(400, problem);
    await query('update members set password_hash = $2, failed_logins = 0, locked_until = null where id = $1 returning id', [r.member_id, await hashPassword(b.password)]);
    await query('update password_resets set used_at = now() where id = $1 returning id', [r.id]);
    // Toutes les sessions ouvertes sont fermées : l'ancien mot de passe ne sert plus à rien.
    await query(`update sessions set revoked_at = now(), revoked_reason = 'nouveau_mot_de_passe' where member_id = $1 and revoked_at is null returning id`, [r.member_id]);
    await audit({ kind: 'membre', id: r.member_id, label: r.full_name }, 'member.password_reset', { type: 'member', id: r.member_id }, { ipHash: ip });
    return { ok: true, email: r.email };
  },

  async password_change(req, res, b, ip) {
    const m = await requireMember(req);
    await rateLimit(`pwchange:${m.id}`, 10, 15);
    const row = await one('select password_hash from members where id = $1', [m.id]);
    if (!(await checkPassword(String(b.current || ''), row.password_hash))) throw new HttpError(400, 'Mot de passe actuel incorrect.');
    const problem = passwordProblem(b.password, m.email);
    if (problem) throw new HttpError(400, problem);
    await query('update members set password_hash = $2 where id = $1 returning id', [m.id, await hashPassword(b.password)]);
    await query(`update sessions set revoked_at = now(), revoked_reason = 'nouveau_mot_de_passe' where member_id = $1 and id <> $2 and revoked_at is null returning id`, [m.id, m.session_id]);
    await audit(memberActor(m), 'member.password_changed', { type: 'member', id: m.id }, { ipHash: ip });
    return { ok: true };
  },

  // Activer Google Authenticator depuis « Mon compte ».
  async mfa_start(req) {
    const m = await requireMember(req);
    if (m.mfa_enabled_at) throw new HttpError(409, 'Google Authenticator est déjà activé.');
    const secret = newTotpSecret();
    await query('update members set mfa_secret_enc = $2 where id = $1 returning id', [m.id, encrypt(secret)]);
    return { secret, uri: otpauthUri(secret, m.email) };
  },
  async mfa_confirm(req, res, b, ip) {
    const m = await requireMember(req);
    const code = parse(Code, b.code);
    const row = await one('select mfa_secret_enc, mfa_enabled_at from members where id = $1', [m.id]);
    if (row.mfa_enabled_at) throw new HttpError(409, 'Google Authenticator est déjà activé.');
    if (!row.mfa_secret_enc || !checkTotp(decrypt(row.mfa_secret_enc), code)) throw new HttpError(401, 'Code incorrect.');
    const { codes, hashes } = newRecoveryCodes();
    await query('update members set mfa_enabled_at = now(), mfa_recovery_hashes = $2 where id = $1 returning id', [m.id, hashes]);
    await query('update sessions set mfa_at = now() where id = $1 returning id', [m.session_id]);
    await audit(memberActor(m), 'auth.mfa_enabled', { type: 'member', id: m.id }, { ipHash: ip });
    return { ok: true, recovery_codes: codes };
  },
  async mfa_disable(req, res, b, ip) {
    const m = await requireMember(req);
    if (m.mfa_required) throw new HttpError(403, 'Votre rôle exige Google Authenticator : il ne peut pas être désactivé.');
    const code = parse(Code, b.code);
    const row = await one('select mfa_secret_enc from members where id = $1 and mfa_enabled_at is not null', [m.id]);
    if (!row || !checkTotp(decrypt(row.mfa_secret_enc), code)) throw new HttpError(401, 'Code incorrect.');
    await query(`update members set mfa_enabled_at = null, mfa_secret_enc = null, mfa_recovery_hashes = '{}' where id = $1 returning id`, [m.id]);
    await audit(memberActor(m), 'auth.mfa_disabled', { type: 'member', id: m.id }, { ipHash: ip });
    return { ok: true };
  },
};

export default handler({
  async GET(req, res) {
    const q = readQuery(req, { invitation: z.string().max(60).optional(), reset: z.string().max(60).optional() });
    if (q.invitation || q.reset) {
      const token = parse(Token, q.invitation || q.reset);
      await rateLimit(`token:${ipHash(req)}`, 30, 15);
      const r = await tokenRow(q.invitation ? 'invitations' : 'password_resets', token);
      if (q.invitation && r.status !== 'invite') throw new HttpError(410, 'Ce compte est déjà activé : connectez-vous.');
      return send(res, 200, { email: r.email, full_name: r.full_name });
    }
    send(res, 200, { member: meView(await currentMember(req)) });
  },
  async POST(req, res) {
    const b = await readJson(req);
    const fn = ACTIONS[b.action];
    if (!fn || !Object.hasOwn(ACTIONS, b.action)) throw new HttpError(400, 'Action inconnue.');
    send(res, 200, await fn(req, res, b, ipHash(req)));
  },
});
