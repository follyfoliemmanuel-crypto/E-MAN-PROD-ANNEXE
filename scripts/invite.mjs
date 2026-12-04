// Invite un membre de l'annexe DEPUIS LE SERVEUR (votre ordinateur, avec le .env de production).
// C'est ainsi qu'on crée le tout premier administrateur : il n'y a aucune inscription publique.
//   npm run membre:inviter -- prenom.nom@exemple.com "Prénom Nom" [rôle]
// Rôles : admin_annexe (par défaut), responsable, agent, operateur.
// Affiche un lien d'invitation valable 72 h, à ouvrir par la personne invitée (et à ne transmettre
// qu'à elle) : elle y choisit son mot de passe, puis active Google Authenticator si son rôle l'exige.
// N'écrase jamais un compte existant.
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import pg from 'pg';
import { loadEnv } from './lib/env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
loadEnv(root);
const fail = (m) => { console.error('✖ ' + m); process.exit(1); };
const [emailRaw, fullName, roleKey = 'admin_annexe'] = process.argv.slice(2);
const email = String(emailRaw || '').trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !fullName || fullName.trim().length < 2) {
  fail('Usage : npm run membre:inviter -- adresse@exemple.com "Prénom Nom" [admin_annexe|responsable|agent|operateur]');
}
const url = process.env.DATABASE_URL_OWNER || process.env.DATABASE_URL;
if (!url) fail('DATABASE_URL est vide (.env).');
const site = (process.env.SITE_URL || 'https://annexe.emanprod.com').replace(/\/$/, '');
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url) || /host=\/tmp/.test(url);
const c = new pg.Client({ connectionString: url, ssl: local ? false : { rejectUnauthorized: true } });
await c.connect();
try {
  const role = (await c.query('select id, name from roles where key = $1', [roleKey])).rows[0];
  if (!role) fail(`Rôle inconnu : ${roleKey}.`);
  if ((await c.query(`select 1 from members where email = $1 and status <> 'supprime'`, [email])).rows.length) fail('Un membre utilise déjà cette adresse : rien n’a été modifié.');
  await c.query('begin');
  const m = (await c.query(`insert into members (email, full_name, role_id, created_by_kind, created_by_label) values ($1, $2, $3, 'systeme', 'Commande serveur') returning id`, [email, fullName.trim(), role.id])).rows[0];
  const token = randomBytes(32).toString('base64url');
  await c.query(`insert into invitations (member_id, token_hash, expires_at) values ($1, $2, now() + interval '72 hours')`, [m.id, createHash('sha256').update(token).digest('hex')]);
  await c.query(`insert into audit_log (actor_kind, actor_label, action, entity_type, entity_id, data) values ('systeme', 'Commande serveur', 'member.invited', 'member', $1, $2::jsonb)`, [m.id, JSON.stringify({ role: roleKey })]);
  await c.query('commit');
  console.log(`✔ ${fullName.trim()} invité(e) comme « ${role.name} ».\n\nLien d'invitation (72 h, à usage unique) :\n  ${site}/invitation/${token}\n`);
} catch (e) {
  await c.query('rollback').catch(() => {});
  fail(e.message);
} finally {
  await c.end();
}
