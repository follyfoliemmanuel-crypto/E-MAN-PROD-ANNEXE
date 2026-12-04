// Liaison siège → annexe : appels signés Ed25519 acceptés, et TOUT le reste refusé (signature
// fausse ou d'une autre clé, contenu modifié, horodatage périmé, rejeu, droits, 2FA), avec journal.
// La signature est recalculée ici indépendamment du code du siège (même protocole documenté).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign, createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate } from '../scripts/lib/migrate.mjs';

const PORT = 8794;
const B = `http://127.0.0.1:${PORT}`;
const KEY_ID = 'siege-test';
const keys = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const PUB = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const ADMIN = { id: randomUUID(), label: 'Ama Dossou', role: 'admin', mfa_at: null };
const tag = randomBytes(4).toString('hex');
let srv;
let c;
let member;
let reference;

function headersFor(payload, { key = keys.privateKey, keyId = KEY_ID, ts = Math.floor(Date.now() / 1000), nonce = randomBytes(24).toString('base64url') } = {}) {
  const msg = ['EMANPROD-SIEGE-V1', 'POST', '/api/v1/siege', keyId, String(ts), nonce, createHash('sha256').update(payload).digest('hex')].join('\n');
  return { 'X-Siege-Key-Id': keyId, 'X-Siege-Timestamp': String(ts), 'X-Siege-Nonce': nonce, 'X-Siege-Signature': sign(null, Buffer.from(msg), key).toString('base64url') };
}
const payloadOf = (op, params = {}, actor = ADMIN) => JSON.stringify({ op, params, actor, requested_at: new Date().toISOString() });
async function call(payload, headers = headersFor(payload), body = { payload }) {
  const r = await fetch(`${B}/api/v1/siege`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const lastAudit = async () => (await c.query('select actor_kind, actor_id, actor_label, app, action, result, data from audit_log order by id desc limit 1')).rows[0];

before(async () => {
  c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  await migrate({ exec: (x) => c.query(x), rows: (x, p) => c.query(x, p).then((r) => r.rows) }, fileURLToPath(new URL('../db/migrations', import.meta.url)));
  await c.query('delete from rate_events');
  const role = (await c.query(`select id from roles where key = 'agent'`)).rows[0].id;
  member = (await c.query(`insert into members (email, full_name, role_id, status, password_hash) values ($1, 'Kossi Agent', $2, 'actif', 'scrypt$test$hash') returning id`, [`kossi-${tag}@annexe.test`, role])).rows[0].id;
  await c.query(`insert into sessions (token_hash, member_id, expires_at) values ($1, $2, now() + interval '1 day')`, [createHash('sha256').update(tag).digest('hex'), member]);
  reference = (await c.query(`insert into orders (kind, channel, title, message) values ('classique', 'comptoir', 'Bâche 3 × 2 m', 'test ${tag}') returning reference`)).rows[0].reference;
  srv = spawn(process.execPath, [fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url)), String(PORT)], {
    env: {
      ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, CRON_SECRET: 'cron-de-test-ZyXwVuTsRqPoNmLkJiHgFeDcBa0987654321',
      ENCRYPTION_KEY: 'chiffrement-de-test-AbCdEfGhIjKlMnOpQrSt12345', IP_HASH_SALT: 'sel-de-test-0123456789-abcdefghijklmnopq',
      SIEGE_PUBLIC_KEY: PUB, SIEGE_KEY_ID: KEY_ID, SIEGE_SCOPES: 'status:read,orders:read,members:read,audit:read,members:write', DIST: process.env.DIST,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => srv.stdout.on('data', (d) => String(d).includes('listening') && resolve()));
});
after(async () => { srv?.kill(); await c?.end(); });

test('appel signé valide : accepté, journalisé au nom du siège (jamais d’un membre)', async () => {
  const r = await call(payloadOf('status'));
  assert.equal(r.status, 200);
  assert.equal(r.data.result.version, '0.3.0');
  assert.ok(r.data.result.orders.recue >= 1);
  const a = await lastAudit();
  assert.deepEqual([a.actor_kind, a.app, a.action, a.result, a.actor_id], ['siege', 'siege', 'siege.status', 'ok', ADMIN.id]);
  assert.equal(a.actor_label, 'Siège — Ama Dossou');
});

test('rejeu du même appel : refusé', async () => {
  const p = payloadOf('status');
  const h = headersFor(p);
  assert.equal((await call(p, h)).status, 200);
  const again = await call(p, h);
  assert.equal(again.status, 401);
  assert.match(again.data.error, /rejeu/);
  const a = await lastAudit();
  assert.deepEqual([a.actor_kind, a.action, a.result, a.data.reason], ['visiteur', 'siege.refused', 'refuse', 'rejeu']);
});

test('signature fausse, autre clé, contenu modifié, clé inconnue, sans en-têtes : refusés', async () => {
  const p = payloadOf('status');
  assert.equal((await call(p, { ...headersFor(p), 'X-Siege-Signature': 'A'.repeat(86) })).status, 401);
  assert.equal((await call(p, headersFor(p, { key: other.privateKey }))).status, 401);
  // Signé pour une lecture, envoyé avec une autre opération : la signature ne couvre plus le contenu.
  assert.equal((await call(payloadOf('members.list'), headersFor(p))).status, 401);
  assert.equal((await call(p, headersFor(p, { keyId: 'siege-autre' }))).status, 401);
  assert.equal((await call(p, {})).status, 401);
  assert.equal((await lastAudit()).data.reason, 'entetes');
});

test('horodatage trop ancien ou dans le futur : refusé', async () => {
  const p = payloadOf('status');
  const old = await call(p, headersFor(p, { ts: Math.floor(Date.now() / 1000) - 600 }));
  assert.equal(old.status, 401);
  assert.match(old.data.error, /expiré/);
  assert.equal((await call(p, headersFor(p, { ts: Math.floor(Date.now() / 1000) + 600 }))).status, 401);
});

test('contenu signé mais non conforme (opération inconnue, acteur non administrateur) : refusé', async () => {
  const bad = JSON.stringify({ op: 'members.delete_all', params: {}, actor: ADMIN, requested_at: new Date().toISOString() });
  assert.equal((await call(bad)).status, 400);
  const notAdmin = payloadOf('status', {}, { ...ADMIN, role: 'staff' });
  assert.equal((await call(notAdmin)).status, 400);
  assert.equal((await call('x', headersFor('x'), { payload: 'x', extra: 1 })).status, 400);
});

test('lectures : commandes, détail, membres (sans mot de passe ni secret), journal', async () => {
  const list = await call(payloadOf('orders.list', { status: 'recue', limit: 100 }));
  assert.equal(list.status, 200);
  assert.ok(list.data.result.orders.some((o) => o.reference === reference));
  const detail = await call(payloadOf('order.get', { reference }));
  assert.equal(detail.status, 200);
  assert.equal(detail.data.result.order.title, 'Bâche 3 × 2 m');
  assert.equal(detail.data.result.order.id, undefined);
  assert.equal((await lastAudit()).action, 'siege.order.get');
  assert.equal((await call(payloadOf('order.get', { reference: 'AX-2026-99999' }))).status, 404);
  assert.equal((await call(payloadOf('orders.list', { status: 'nimporte' }))).status, 400);
  const members = await call(payloadOf('members.list'));
  const k = members.data.result.members.find((m) => m.id === member);
  assert.equal(k.full_name, 'Kossi Agent');
  assert.ok(!JSON.stringify(members.data).match(/password|mfa_secret|recovery|token/));
  const audit = await call(payloadOf('audit.list', { limit: 5 }));
  assert.equal(audit.data.result.entries.length, 5);
});

test('désactivation d’un membre : 2FA récente exigée, sessions fermées, journal au nom du siège', async () => {
  const params = { id: member, status: 'desactive', reason: 'Départ de l’entreprise' };
  const stale = await call(payloadOf('member.set_status', params, { ...ADMIN, mfa_at: new Date(Date.now() - 30 * 60000).toISOString() }));
  assert.equal(stale.status, 403);
  assert.equal(stale.data.code, 'mfa_step_up');
  assert.equal((await c.query('select status from members where id = $1', [member])).rows[0].status, 'actif');
  const ok = await call(payloadOf('member.set_status', params, { ...ADMIN, mfa_at: new Date().toISOString() }));
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.data.result.status, ok.data.result.sessions_revoked], ['desactive', 1]);
  const m = (await c.query('select status, disabled_at from members where id = $1', [member])).rows[0];
  assert.equal(m.status, 'desactive');
  assert.ok(m.disabled_at);
  assert.equal((await c.query('select count(*)::int as n from sessions where member_id = $1 and revoked_at is null', [member])).rows[0].n, 0);
  const a = await lastAudit();
  assert.deepEqual([a.actor_kind, a.action, a.actor_label, a.data.reason], ['siege', 'member.disabled', 'Siège — Ama Dossou', 'Départ de l’entreprise']);
  const back = await call(payloadOf('member.set_status', { ...params, status: 'actif' }, { ...ADMIN, mfa_at: new Date().toISOString() }));
  assert.equal(back.data.result.status, 'actif');
});

test('configuration : droits par défaut en lecture seule, clé privée refusée', async () => {
  const { siegeConfig } = await import('../api/_lib/siege.js');
  assert.deepEqual(siegeConfig({ SIEGE_PUBLIC_KEY: PUB }).scopes, ['status:read', 'orders:read', 'members:read', 'audit:read']);
  assert.ok(!siegeConfig({ SIEGE_PUBLIC_KEY: PUB }).scopes.includes('members:write'));
  const priv = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n');
  assert.match(siegeConfig({ SIEGE_PUBLIC_KEY: priv }).error, /privée/);
  assert.match(siegeConfig({ SIEGE_PUBLIC_KEY: 'pas une clé' }).error, /illisible/);
  assert.equal(siegeConfig({}), null);
  // Écriture demandée alors que le siège n'a que les droits par défaut : refusée.
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const { verifySiegeCall } = await import('../api/_lib/siege.js');
  const p = payloadOf('member.set_status', { id: member, status: 'desactive', reason: 'test' }, { ...ADMIN, mfa_at: new Date().toISOString() });
  const h = Object.fromEntries(Object.entries(headersFor(p)).map(([k, v]) => [k.toLowerCase(), v]));
  await assert.rejects(verifySiegeCall({ headers: h }, p, { env: { SIEGE_PUBLIC_KEY: PUB, SIEGE_KEY_ID: KEY_ID } }), (e) => e.reason === 'hors_droits' && e.status === 403);
  const { checkConfig } = await import('../api/_lib/config.js');
  assert.ok(checkConfig({ SIEGE_PUBLIC_KEY: priv }).problems.some((p) => /privée/.test(p)));
});
