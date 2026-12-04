// Espace des membres : invitation, connexion (mot de passe + Google Authenticator), droits par rôle,
// commandes, présence, membres, bannières, QR codes, journal. Contre la vraie API et une vraie base.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHmac } from 'node:crypto';
import pg from 'pg';
import { migrate } from '../scripts/lib/migrate.mjs';

const PORT = 8796;
const B = `http://127.0.0.1:${PORT}`;
const ENV = {
  DATABASE_URL: process.env.TEST_DATABASE_URL, CRON_SECRET: 'cron-de-test-ZyXwVuTsRqPoNmLkJiHgFeDcBa0987654321',
  ENCRYPTION_KEY: 'chiffrement-de-test-AbCdEfGhIjKlMnOpQrSt12345', IP_HASH_SALT: 'sel-de-test-0123456789-abcdefghijklmnopq', SITE_URL: B,
};
const tag = randomBytes(3).toString('hex');
const ADMIN = { email: `ama-${tag}@annexe.test`, name: 'Ama Admin', pw: 'Un atelier bien rangé 2026' };
const AGENT = { email: `kossi-${tag}@annexe.test`, name: 'Kossi Agent', pw: 'Bâche rouge et bleue 77' };
let srv; let c;
const S = {};

// --- petit client avec cookies ---
function client() {
  const jar = {};
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(B + path, {
      method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const sc of r.headers.getSetCookie()) {
      const [kv] = sc.split(';');
      const [k, v] = kv.split('=');
      if (v) jar[k] = v; else delete jar[k];
      call.lastCookie = sc;
    }
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  return {
    jar, get: (p) => call('GET', p), post: (p, b, h) => call('POST', p, b, h),
    auth: (action, b = {}) => call('POST', '/api/v1/auth', { action, ...b }),
    act: (action, b = {}) => call('POST', '/api/v1/espace', { action, ...b }),
    view: (v, q = '') => call('GET', `/api/v1/espace?view=${v}${q}`),
    call,
  };
}
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totp(secret, offset = 0) {
  let bits = '';
  for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const h = createHmac('sha1', key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const tokenOf = (link) => link.split('/').pop();
const lastAudit = async (action) => (await c.query('select * from audit_log where action = $1 order by id desc limit 1', [action])).rows[0];

before(async () => {
  c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  await migrate({ exec: (x) => c.query(x), rows: (x, p) => c.query(x, p).then((r) => r.rows) }, fileURLToPath(new URL('../db/migrations', import.meta.url)));
  await c.query('delete from rate_events');
  srv = spawn(process.execPath, [fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url)), String(PORT)], { env: { ...process.env, ...ENV, DIST: process.env.DIST }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => srv.stdout.on('data', (d) => String(d).includes('listening') && resolve()));
});
after(async () => { srv?.kill(); await c?.end(); });

test('premier administrateur : commande serveur → lien d’invitation → mot de passe', async () => {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/invite.mjs', import.meta.url)), ADMIN.email, ADMIN.name, 'admin_annexe'], { env: { ...process.env, ...ENV } }).toString();
  const link = out.match(/https?:\/\/\S+\/invitation\/[A-Za-z0-9_-]{43}/)[0];
  assert.ok(link.startsWith(B + '/invitation/'));
  const again = (() => { try { execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/invite.mjs', import.meta.url)), ADMIN.email, 'Autre'], { env: { ...process.env, ...ENV }, stdio: 'pipe' }); return 0; } catch (e) { return e.status; } })();
  assert.equal(again, 1, 'un compte existant n’est jamais écrasé');
  const v = client();
  const info = await v.get(`/api/v1/auth?invitation=${tokenOf(link)}`);
  assert.deepEqual([info.status, info.data.email, info.data.full_name], [200, ADMIN.email, ADMIN.name]);
  assert.equal((await v.auth('invitation_accept', { token: tokenOf(link), password: 'court' })).status, 400);
  assert.equal((await v.auth('invitation_accept', { token: tokenOf(link), password: 'azerty123456789' })).status, 400);
  assert.equal((await v.auth('invitation_accept', { token: tokenOf(link), password: ADMIN.pw })).status, 200);
  assert.equal((await v.auth('invitation_accept', { token: tokenOf(link), password: ADMIN.pw })).status, 410, 'lien à usage unique');
  const row = (await c.query('select status, password_hash from members where email = $1', [ADMIN.email])).rows[0];
  assert.equal(row.status, 'actif');
  assert.match(row.password_hash, /^scrypt\$/);
  assert.ok(!row.password_hash.includes(ADMIN.pw));
});

test('connexion : message identique pour un compte inconnu ou un mauvais mot de passe', async () => {
  const v = client();
  const a = await v.auth('login', { email: ADMIN.email, password: 'mauvais mot de passe' });
  const b = await v.auth('login', { email: `personne-${tag}@annexe.test`, password: 'mauvais mot de passe' });
  assert.deepEqual([a.status, b.status], [401, 401]);
  assert.equal(a.data.error, b.data.error);
  assert.equal((await v.get('/api/v1/auth')).data.member, null);
});

test('administrateur : Google Authenticator obligatoire dès la première connexion', async () => {
  const v = client();
  const r = await v.auth('login', { email: ADMIN.email, password: ADMIN.pw });
  assert.deepEqual([r.status, r.data.next], [200, 'enrolement']);
  assert.equal((await v.view('dashboard')).status, 401, 'pas encore de session');
  const s = await v.auth('enrol_start');
  assert.match(s.data.secret, /^[A-Z2-7]{32}$/);
  assert.match(s.data.uri, /^otpauth:\/\/totp\//);
  assert.equal((await v.auth('enrol_confirm', { code: '000000' })).status, 401);
  const ok = await v.auth('enrol_confirm', { code: totp(s.data.secret) });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.recovery_codes.length, 8);
  assert.match(v.call.lastCookie, /HttpOnly; SameSite=Strict/);
  const me = (await v.get('/api/v1/auth')).data.member;
  assert.equal(me.role.key, 'admin_annexe');
  assert.ok(me.permissions.includes('members.manage') && me.permissions.includes('content.manage'));
  assert.ok(me.mfa_enabled && me.mfa_recent);
  const enc = (await c.query('select mfa_secret_enc from members where email = $1', [ADMIN.email])).rows[0].mfa_secret_enc;
  assert.ok(!enc.includes(s.data.secret), 'secret 2FA chiffré en base');
  Object.assign(S, { admin: v, secret: s.data.secret, recovery: ok.data.recovery_codes });
});

test('invitation d’un agent depuis l’espace, puis connexion sans 2FA (rôle qui ne l’exige pas)', async () => {
  const inv = await S.admin.act('member.invite', { email: AGENT.email, full_name: AGENT.name, role: 'agent' });
  assert.equal(inv.status, 200);
  assert.equal((await S.admin.act('member.invite', { email: AGENT.email, full_name: 'Doublon', role: 'agent' })).status, 409);
  assert.equal((await S.admin.act('member.invite', { email: `x-${tag}@a.test`, full_name: 'X', role: 'super_admin' })).status, 400, 'rôle inventé refusé');
  const v = client();
  assert.equal((await v.auth('invitation_accept', { token: tokenOf(inv.data.link), password: AGENT.pw })).status, 200);
  const r = await v.auth('login', { email: AGENT.email, password: AGENT.pw });
  assert.equal(r.data.next, 'espace');
  const me = (await v.get('/api/v1/auth')).data.member;
  assert.deepEqual([me.role.key, me.permissions.includes('members.manage')], ['agent', false]);
  S.agent = v;
  S.agentId = (await c.query('select id from members where email = $1', [AGENT.email])).rows[0].id;
});

test('droits : l’agent ne voit ni les membres, ni le journal, ni les réglages du dépôt, ni les bannières', async () => {
  for (const v of ['members', 'roles', 'audit', 'depot', 'banners']) assert.equal((await S.agent.view(v)).status, 403, v);
  for (const [a, b] of [['member.invite', { email: 'y@a.test', full_name: 'Y Y', role: 'admin_annexe' }], ['depot.settings', { enabled: false }], ['banner.delete', { id: '00000000-0000-4000-8000-000000000000' }], ['member.role', { id: S.agentId, role: 'admin_annexe' }]]) {
    assert.equal((await S.agent.act(a, b)).status, 403, a);
  }
  // Rôle envoyé par le navigateur : ignoré, toujours relu en base.
  assert.equal((await S.agent.post('/api/v1/espace', { action: 'depot.settings', enabled: false, role: 'admin_annexe', permissions: ['qr.manage'] })).status, 403);
  assert.equal((await client().view('dashboard')).status, 401);
});

test('commande au comptoir : statuts dans l’ordre, droits de clôture, historique', async () => {
  const cr = await S.agent.act('order.create', { title: 'Cartes de visite x200', depositor_name: 'Mme Akpene', depositor_phone: '+228 90 00 00 00' });
  assert.equal(cr.status, 200);
  const ref = cr.data.reference;
  assert.match(ref, /^AX-\d{4}-\d{5}$/);
  assert.equal((await S.agent.act('order.status', { ref, to: 'cloturee' })).status, 409, 'pas de saut d’étape');
  assert.equal((await S.agent.act('order.status', { ref, to: 'en_traitement' })).status, 200);
  assert.equal((await S.agent.act('order.status', { ref, to: 'traitee' })).status, 200);
  assert.equal((await S.agent.act('order.status', { ref, to: 'cloturee' })).status, 403, 'l’agent ne clôture pas');
  const d = await S.admin.view('order', `&ref=${ref}`);
  assert.deepEqual(d.data.next, ['cloturee', 'annulee']);
  assert.equal((await S.admin.act('order.status', { ref, to: 'cloturee' })).status, 200);
  const o = (await c.query('select status, closed_at, retention_until from orders where reference = $1', [ref])).rows[0];
  assert.ok(o.closed_at && o.retention_until && o.status === 'cloturee');
  const h = (await S.admin.view('order', `&ref=${ref}`)).data.history;
  assert.deepEqual(h.map((x) => x.to_status), ['prise_en_charge', 'en_traitement', 'traitee', 'cloturee']);
  assert.deepEqual(h.map((x) => x.actor_label), [AGENT.name, AGENT.name, AGENT.name, ADMIN.name]);
  const list = await S.agent.view('orders', '&kind=classique');
  assert.ok(list.data.orders.some((x) => x.reference === ref));
  S.ref = ref;
});

test('présence : « ouverte par … » visible des collègues, libérée à la fermeture', async () => {
  const cr = await S.agent.act('order.create', { title: 'Bâche 2 × 1 m', depositor_name: 'M. Koffi' });
  const ref = cr.data.reference;
  assert.equal((await S.agent.act('presence.open', { ref, tab: 'onglet-agent-1' })).status, 200);
  let row = (await S.admin.view('orders', '&kind=classique')).data.orders.find((x) => x.reference === ref);
  assert.deepEqual(row.viewers.map((x) => x.full_name), [AGENT.name]);
  assert.ok(row.first_opened_at);
  assert.equal((await S.agent.act('presence.close', { tab: 'onglet-agent-1' })).status, 200);
  row = (await S.admin.view('orders', '&kind=classique')).data.orders.find((x) => x.reference === ref);
  assert.equal(row.viewers.length, 0);
  S.ref2 = ref;
});

test('annulation : motif et code 2FA récent exigés (permission sensible)', async () => {
  assert.equal((await S.agent.act('order.status', { ref: S.ref2, to: 'annulee', note: 'Client absent' })).status, 403, 'agent sans le droit');
  await c.query(`update sessions set mfa_at = now() - interval '30 minutes' where member_id = (select id from members where email = $1)`, [ADMIN.email]);
  const stale = await S.admin.act('order.status', { ref: S.ref2, to: 'annulee', note: 'Client absent' });
  assert.deepEqual([stale.status, stale.data.code], [403, 'mfa_step_up']);
  assert.equal((await S.admin.auth('step_up', { code: '123456' })).status, 401);
  assert.equal((await S.admin.auth('step_up', { code: totp(S.secret) })).status, 200);
  assert.equal((await S.admin.act('order.status', { ref: S.ref2, to: 'annulee' })).status, 400, 'motif obligatoire');
  assert.equal((await S.admin.act('order.status', { ref: S.ref2, to: 'annulee', note: 'Client absent' })).status, 200);
  const a = await lastAudit('order.status_changed');
  assert.deepEqual([a.actor_kind, a.actor_label, a.data.to], ['membre', ADMIN.name, 'annulee']);
});

test('membres : pas de changement de son propre rôle, dernier administrateur protégé, sessions fermées', async () => {
  const adminId = (await c.query('select id from members where email = $1', [ADMIN.email])).rows[0].id;
  assert.equal((await S.admin.act('member.role', { id: adminId, role: 'agent' })).status, 409);
  assert.equal((await S.admin.act('member.status', { id: adminId, status: 'desactive' })).status, 409);
  assert.equal((await S.admin.act('member.role', { id: S.agentId, role: 'operateur' })).status, 200);
  assert.equal((await S.agent.get('/api/v1/auth')).data.member, null, 'session de l’agent fermée au changement de rôle');
  const relog = await S.agent.auth('login', { email: AGENT.email, password: AGENT.pw });
  assert.equal(relog.data.next, 'espace');
  assert.equal((await S.agent.act('order.create', { title: 'Test', depositor_name: 'Test' })).status, 403, 'opérateur : pas de création');
  assert.equal((await S.admin.act('member.status', { id: S.agentId, status: 'desactive' })).status, 200);
  assert.equal((await S.agent.get('/api/v1/auth')).data.member, null);
  assert.equal((await S.agent.auth('login', { email: AGENT.email, password: AGENT.pw })).status, 401);
  assert.equal((await S.admin.act('member.status', { id: S.agentId, status: 'actif' })).status, 200);
});

test('nouveau mot de passe par lien : anciennes sessions fermées', async () => {
  const v = client();
  await v.auth('login', { email: AGENT.email, password: AGENT.pw });
  assert.ok((await v.get('/api/v1/auth')).data.member);
  const l = await S.admin.act('member.reset_link', { id: S.agentId });
  assert.equal(l.status, 200);
  const NEW = 'Encre fraîche sur papier 88';
  assert.equal((await client().auth('reset_accept', { token: tokenOf(l.data.link), password: NEW })).status, 200);
  assert.equal((await v.get('/api/v1/auth')).data.member, null);
  assert.equal((await v.auth('login', { email: AGENT.email, password: AGENT.pw })).status, 401);
  assert.equal((await v.auth('login', { email: AGENT.email, password: NEW })).data.next, 'espace');
  AGENT.pw = NEW;
});

test('blocage après 5 mots de passe faux, même avec le bon ensuite', async () => {
  await c.query('delete from rate_events');
  const v = client();
  for (let i = 0; i < 5; i += 1) assert.equal((await v.auth('login', { email: AGENT.email, password: 'faux faux faux' })).status, 401);
  const r = await v.auth('login', { email: AGENT.email, password: AGENT.pw });
  assert.equal(r.status, 429);
  await c.query('update members set locked_until = null, failed_logins = 0 where email = $1', [AGENT.email]);
  await c.query('delete from rate_events');
});

test('connexion avec code : code faux refusé, code juste accepté, code de secours à usage unique', async () => {
  const v = client();
  assert.equal((await v.auth('login', { email: ADMIN.email, password: ADMIN.pw })).data.next, 'code');
  assert.equal((await v.view('dashboard')).status, 401);
  assert.equal((await v.auth('code', { code: '000000' })).status, 401);
  assert.equal((await v.auth('code', { code: totp(S.secret) })).status, 200);
  assert.ok((await v.get('/api/v1/auth')).data.member);
  const w = client();
  await w.auth('login', { email: ADMIN.email, password: ADMIN.pw });
  assert.equal((await w.auth('recovery', { code: S.recovery[0] })).status, 200);
  const x = client();
  await x.auth('login', { email: ADMIN.email, password: ADMIN.pw });
  assert.equal((await x.auth('recovery', { code: S.recovery[0] })).status, 401, 'déjà utilisé');
  // Sans passer par le mot de passe : aucun défi, donc refusé.
  assert.equal((await client().auth('code', { code: totp(S.secret) })).status, 401);
});

test('bannières : gérées par l’administrateur, publiques, images et liens limités', async () => {
  const pub = async () => (await fetch(`${B}/api/v1/public?banners=1`).then((r) => r.json())).banners;
  const start = (await pub()).length;
  assert.ok(start >= 3);
  assert.equal((await S.admin.act('banner.save', { image: 'https://pirate.example/x.jpg', alt: 'Image', title: 'Promo' })).status, 400);
  assert.equal((await S.admin.act('banner.save', { image: '/images/banniere-bache.jpg', alt: 'Image', title: 'Promo', cta: 'Voir', href: 'javascript:alert(1)' })).status, 400);
  const s = await S.admin.act('banner.save', { image: '/images/banniere-bache.jpg', alt: 'Bâche de fin d’année', title: 'Promo de fin d’année', text: '-10 % sur les bâches', cta: 'Voir', href: '/services' });
  assert.equal(s.status, 200);
  assert.equal((await pub()).at(-1).title, 'Promo de fin d’année');
  assert.equal((await S.admin.act('banner.move', { id: s.data.id, dir: 'up' })).status, 200);
  assert.equal((await pub()).at(-2).title, 'Promo de fin d’année');
  await S.admin.act('banner.save', { id: s.data.id, image: '/images/banniere-bache.jpg', alt: 'Bâche', title: 'Promo de fin d’année', active: false });
  assert.equal((await pub()).length, start);
  assert.equal((await S.admin.act('banner.delete', { id: s.data.id })).status, 200);
  assert.equal((await lastAudit('banner.deleted')).actor_label, ADMIN.name);
});

test('QR codes nommés retirés : un seul lien permanent /depot, comme au siège', async () => {
  assert.equal((await S.admin.act('qr.create', { label: 'Comptoir' })).status, 400);
  assert.equal((await S.admin.view('qr')).status, 400);
  const d = await S.admin.view('depot');
  assert.equal(d.data.depot.url, 'https://annexe.emanprod.com/depot');
});

test('sécurité : requête d’un autre site refusée, journal sans secret, déconnexion', async () => {
  assert.equal((await S.admin.post('/api/v1/espace', { action: 'depot.settings', enabled: false }, { origin: 'https://pirate.example' })).status, 403);
  const leaked = await c.query(`select count(*)::int as n from audit_log where data::text ilike any($1)`, [[`%${ADMIN.pw}%`, `%${S.secret}%`, '%scrypt$%']]);
  assert.equal(leaked.rows[0].n, 0);
  const j = await S.admin.view('audit');
  assert.ok(j.data.entries.some((e) => e.action === 'auth.login' && e.actor_label === ADMIN.name));
  assert.equal((await S.admin.auth('logout')).status, 200);
  assert.equal((await S.admin.get('/api/v1/auth')).data.member, null);
  assert.equal((await S.admin.view('dashboard')).status, 401);
});
