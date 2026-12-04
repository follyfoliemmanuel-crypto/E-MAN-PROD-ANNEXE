// Schéma PostgreSQL : migrations, contraintes d'intégrité, rôles de départ, tables en ajout seul.
// Base de test VIDE et dédiée (TEST_DATABASE_URL), recréée à chaque lancement. Jamais une base réelle.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { migrate, migrationStatus } from '../scripts/lib/migrate.mjs';

const URL_ = process.env.TEST_DATABASE_URL;
const DIR = fileURLToPath(new URL('../db/migrations', import.meta.url));
let c;
const db = { exec: (s) => c.query(s), rows: (s, p) => c.query(s, p).then((r) => r.rows) };
const fails = async (sql, params, code) => {
  // Hors transaction : une instruction refusée n'a aucun effet (autocommit).
  try { await c.query(sql, params); assert.fail('aurait dû être refusé : ' + sql.slice(0, 60)); } catch (e) {
    if (e.code === 'ERR_ASSERTION') throw e;
    if (code) assert.equal(e.code, code, e.message);
  }
};

before(async () => {
  if (!URL_) throw new Error('TEST_DATABASE_URL manquante (base de test vide et dédiée).');
  c = new pg.Client({ connectionString: URL_ });
  await c.connect();
  await c.query('drop schema public cascade; create schema public;');
});
after(async () => { await c?.end(); });

test('les migrations s’appliquent sur une base vide, puis ne font plus rien', async () => {
  const applied = await migrate(db, DIR);
  assert.deepEqual(applied.map((m) => m.version), ['001', '002', '003']);
  assert.deepEqual(await migrate(db, DIR), []);
});

test('une migration modifiée après application est détectée et bloque', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'mig-'));
  cpSync(DIR, tmp, { recursive: true });
  writeFileSync(join(tmp, '001_schema.sql'), '-- modifiée\n', { flag: 'a' });
  const s = await migrationStatus(db, tmp);
  assert.equal(s.altered.length, 1);
  await assert.rejects(() => migrate(db, tmp), /modifiée/);
});

test('toutes les tables de la conception existent', async () => {
  const want = ['members', 'roles', 'permissions', 'role_permissions', 'member_permissions', 'sessions', 'invitations', 'password_resets',
    'depositors', 'qr_codes', 'deposit_sessions', 'orders', 'order_status_history', 'order_presence', 'files', 'retention_settings',
    'retention_extensions', 'deletion_queue', 'job_runs', 'siege_keys', 'siege_nonces', 'audit_log', 'rate_events'];
  const got = (await db.rows(`select tablename from pg_tables where schemaname = 'public'`)).map((r) => r.tablename);
  assert.deepEqual(want.filter((t) => !got.includes(t)), []);
});

test('rôles de départ : administrateur annexe a tout ; les autres n’ont aucun droit d’administration', async () => {
  const rows = await db.rows(`select r.key, array_agg(rp.permission_key order by rp.permission_key) as p from roles r join role_permissions rp on rp.role_id = r.id group by r.key`);
  const by = Object.fromEntries(rows.map((r) => [r.key, r.p]));
  const all = (await db.rows('select key from permissions')).length;
  assert.equal(by.admin_annexe.length, all);
  for (const k of ['responsable', 'agent', 'operateur']) {
    assert.ok(!by[k].includes('members.manage') && !by[k].includes('retention.manage') && !by[k].includes('orders.delete'), k);
  }
  assert.ok(!by.agent.includes('orders.close') && !by.operateur.includes('orders.process'));
  const mfa = await db.rows(`select key from roles where mfa_required order by key`);
  assert.deepEqual(mfa.map((r) => r.key), ['admin_annexe', 'responsable']);
});

test('membres : e-mail en minuscules et unique ; un compte actif a un mot de passe', async () => {
  const role = (await db.rows(`select id from roles where key = 'agent'`))[0].id;
  await c.query(`insert into members (email, full_name, role_id) values ('sena@annexe.test', 'Sena', $1)`, [role]);
  await fails(`insert into members (email, full_name, role_id) values ('Sena@Annexe.test', 'X', $1)`, [role], '23514');
  await fails(`insert into members (email, full_name, role_id) values ('sena@annexe.test', 'Double', $1)`, [role], '23505');
  await fails(`update members set status = 'actif' where email = 'sena@annexe.test'`, [], '23514');
  // Un membre supprimé libère son adresse (historique gardé), un nouveau compte peut la reprendre.
  await c.query(`update members set status = 'supprime', deleted_at = now() where email = 'sena@annexe.test'`);
  await c.query(`insert into members (email, full_name, role_id) values ('sena@annexe.test', 'Sena 2', $1)`, [role]);
  await fails(`delete from roles where key = 'agent'`, [], '23503');
});

test('commandes : référence AX-AAAA-NNNNN, cohérence QR / classique, conservation seulement après clôture', async () => {
  const qr = (await db.rows(`insert into qr_codes (code, label) values ('K7P2QX', 'Comptoir') returning id`))[0].id;
  await fails(`insert into qr_codes (code, label) values ('K0O1IX', 'Ambigu')`, [], '23514');
  const o = (await db.rows(`insert into orders (kind, channel, title) values ('classique', 'site', 'Affiche A3') returning reference, status`))[0];
  assert.match(o.reference, /^AX-\d{4}-\d{5}$/);
  assert.equal(o.status, 'recue');
  await c.query(`insert into orders (kind, channel, qr_code_id, title) values ('qr', 'qr', $1, 'Photocopies')`, [qr]);
  // Depuis la migration 003 (un seul lien /depot, comme au siège) : commande QR sans QR code nommé.
  await c.query(`insert into orders (kind, channel, title) values ('qr', 'qr', 'Dépôt par le lien /depot')`);
  await c.query(`insert into orders (kind, channel, title, status) values ('qr', 'qr', 'En attente', 'en_attente_precisions')`);
  await fails(`insert into orders (kind, channel, qr_code_id, title) values ('classique', 'site', $1, 'Classique avec QR')`, [qr], '23514');
  await fails(`insert into orders (kind, channel, title, status) values ('classique', 'site', 'Statut inventé', 'ouverte')`, [], '23514');
  await fails(`insert into orders (kind, channel, title, retention_until) values ('classique', 'site', 'Active', now())`, [], '23514');
  await fails(`insert into orders (kind, channel, title, retention_hold) values ('classique', 'site', 'Bloquée sans motif', true)`, [], '23514');
  await fails(`delete from qr_codes where id = $1`, [qr], '23503');
});

test('fichiers : clé d’objet générée par le serveur uniquement, validation datée, purge datée', async () => {
  const ok = `depots/2026/12/${crypto.randomUUID()}`;
  await c.query(`insert into files (object_key, original_name, mime_type, size_bytes) values ($1, 'a.pdf', 'application/pdf', 10)`, [ok]);
  await fails(`insert into files (object_key, original_name, mime_type, size_bytes) values ('../../etc/passwd', 'a', 'x', 1)`, [], '23514');
  await fails(`insert into files (object_key, original_name, mime_type, size_bytes) values ($1, 'a', 'x', 0)`, [`depots/2026/12/${crypto.randomUUID()}`], '23514');
  await fails(`update files set upload_state = 'valide' where object_key = $1`, [ok], '23514');
  await fails(`update files set deletion_state = 'purge' where object_key = $1`, [ok], '23514');
  const f = (await db.rows(`select id from files where object_key = $1`, [ok]))[0].id;
  await c.query(`insert into deletion_queue (file_id) values ($1)`, [f]);
  await fails(`insert into deletion_queue (file_id) values ($1)`, [f], '23505');
});

test('journal d’audit et historique des statuts : ajout seulement', async () => {
  await c.query(`insert into audit_log (actor_kind, action) values ('systeme', 'test.ok')`);
  await fails(`update audit_log set action = 'test.change'`, [], 'P0001');
  await fails(`delete from audit_log`, [], 'P0001');
  const o = (await db.rows(`select id from orders limit 1`))[0].id;
  await c.query(`insert into order_status_history (order_id, to_status, actor_kind) values ($1, 'recue', 'visiteur')`, [o]);
  await fails(`delete from order_status_history`, [], 'P0001');
  await fails(`insert into audit_log (actor_kind, action) values ('pirate', 'x.y')`, [], '23514');
});

test('paramètres de conservation : une seule ligne, valeurs par défaut 30 j + 7 j de grâce', async () => {
  const r = await db.rows('select default_days, grace_days, notice_days from retention_settings');
  assert.deepEqual(r, [{ default_days: 30, grace_days: 7, notice_days: 7 }]);
  await fails(`insert into retention_settings (id) values (2)`, [], '23514');
  await fails(`update retention_settings set default_days = 0`, [], '23514');
});
