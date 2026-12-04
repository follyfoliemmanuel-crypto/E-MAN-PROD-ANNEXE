// Dépôt de fichiers par QR code (repris du siège) : formulaire public, envoi direct et signé vers
// le bucket EMANANNEXE (simulé, chaque signature vérifiée), contrôles, commande créée dans la base
// de l'annexe, gestion par l'équipe, conservation. Vraie API, vraie base.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHmac } from 'node:crypto';
import pg from 'pg';
import { migrate } from '../scripts/lib/migrate.mjs';

const PORT = 8797;
const MOCK = 8798;
const B = `http://127.0.0.1:${PORT}`;
const M = `http://127.0.0.1:${MOCK}`;
const ENV = {
  DATABASE_URL: process.env.TEST_DATABASE_URL, CRON_SECRET: 'cron-de-test-ZyXwVuTsRqPoNmLkJiHgFeDcBa0987654321',
  ENCRYPTION_KEY: 'chiffrement-de-test-AbCdEfGhIjKlMnOpQrSt12345', IP_HASH_SALT: 'sel-de-test-0123456789-abcdefghijklmnopq', SITE_URL: B,
  B2_ENDPOINT: M, B2_REGION: 'us-east-005', B2_BUCKET: 'EMANANNEXE',
  B2_SIGNER_KEY_ID: 'annexe-signer-id', B2_SIGNER_KEY: 'annexe-signer-secret-test', B2_MANAGER_KEY_ID: 'annexe-manager-id', B2_MANAGER_KEY: 'annexe-manager-secret-test',
};
const fx = (n) => readFileSync(fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url)));
const PDF = fx('menu-restaurant.pdf');
const JPG = fx('small.jpg');
const DOCX = fx('lettre.docx');
const tag = randomBytes(3).toString('hex');
const ADMIN = { email: `depot-admin-${tag}@annexe.test`, pw: 'Un atelier bien rangé 2026' };
const OP = { email: `depot-op-${tag}@annexe.test`, pw: 'Papier glacé et encre 44' };
let srv; let mock; let c;
const S = {};

function client() {
  const jar = {};
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(B + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers }, body: body ? JSON.stringify(body) : undefined });
    for (const sc of r.headers.getSetCookie()) { const [k, v] = sc.split(';')[0].split('='); if (v) jar[k] = v; else delete jar[k]; }
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  return {
    get: (p) => call('GET', p), post: (p, b, h) => call('POST', p, b, h),
    auth: (a, b = {}) => call('POST', '/api/v1/auth', { action: a, ...b }),
    act: (a, b = {}) => call('POST', '/api/v1/espace', { action: a, ...b }),
    view: (v, q = '') => call('GET', `/api/v1/espace?view=${v}${q}`),
    depot: (a, b = {}) => call('POST', '/api/v1/depot', { action: a, ...b }),
  };
}
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totp(secret) {
  let bits = ''; for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)))).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const mockState = async (body = {}) => (await fetch(`${M}/__control`, { method: 'POST', body: JSON.stringify(body) })).json();
/** Envoi d'un fichier comme le navigateur : autorisation, puis PUT direct au bucket. */
async function upload(v, token, name, buf, type) {
  const a = await v.depot('file', { token, filename: name, mime_type: type, size: buf.length });
  if (a.status !== 201) return a;
  const put = await fetch(a.data.upload.url, { method: a.data.upload.method, headers: a.data.upload.headers, body: buf });
  return { status: put.status, id: a.data.file_id, upload: a.data.upload };
}
async function member(email, pw, role, { mfa }) {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/invite.mjs', import.meta.url)), email, role === 'admin_annexe' ? 'Afi Admin' : 'Yawo Opérateur', role], { env: { ...process.env, ...ENV } }).toString();
  const token = out.match(/invitation\/([A-Za-z0-9_-]{43})/)[1];
  const v = client();
  await v.auth('invitation_accept', { token, password: pw });
  const r = await v.auth('login', { email, password: pw });
  if (mfa) { const s = await v.auth('enrol_start'); await v.auth('enrol_confirm', { code: totp(s.data.secret) }); v.secret = s.data.secret; }
  assert.ok((await v.get('/api/v1/auth')).data.member, `${email} connecté (${r.data.next})`);
  return v;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  await migrate({ exec: (x) => c.query(x), rows: (x, p) => c.query(x, p).then((r) => r.rows) }, fileURLToPath(new URL('../db/migrations', import.meta.url)));
  await c.query('delete from rate_events');
  await c.query(`update depot_settings set value = '{}'::jsonb where id = 1`);
  mock = spawn(process.execPath, [fileURLToPath(new URL('./b2mock.mjs', import.meta.url)), String(MOCK)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => mock.stdout.on('data', (d) => String(d).includes('listening') && resolve()));
  srv = spawn(process.execPath, [fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url)), String(PORT)], { env: { ...process.env, ...ENV, DIST: process.env.DIST }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => srv.stdout.on('data', (d) => String(d).includes('listening') && resolve()));
  await mockState({ reset: true });
  S.admin = await member(ADMIN.email, ADMIN.pw, 'admin_annexe', { mfa: true });
  S.op = await member(OP.email, OP.pw, 'operateur', { mfa: false });
});
after(async () => { srv?.kill(); mock?.kill(); await c?.end(); });

test('formulaire public : réglages du siège (catégories, limites), sans aucune donnée interne', async () => {
  const r = await client().get('/api/v1/depot');
  assert.equal(r.status, 200);
  const d = r.data.depot;
  assert.deepEqual([d.enabled, d.max_files, d.max_file_mb], [true, 10, 25]);
  assert.deepEqual(d.categories.map((x) => x.name), ['Impression', 'Photocopie', 'Bâche', 'Flyers', 'Affiches', 'Cartes de visite', 'Autres']);
  assert.ok(!JSON.stringify(d).match(/B2_|signer|manager|EMANANNEXE|retention/i));
});

test('anti-robots : champ piège et formulaire envoyé trop vite refusés', async () => {
  const v = client();
  assert.equal((await v.depot('start', { elapsed_ms: 5000, website: 'http://spam' })).status, 400);
  assert.equal((await v.depot('start', { elapsed_ms: 100 })).status, 400);
  const ok = await v.depot('start', { elapsed_ms: 4000 });
  assert.equal(ok.status, 201);
  assert.match(ok.data.token, /^[A-Za-z0-9_-]{43}$/);
});

test('contrôles avant envoi : extension, type annoncé, taille', async () => {
  const v = client();
  const { token } = (await v.depot('start', { elapsed_ms: 4000 })).data;
  assert.equal((await v.depot('file', { token, filename: 'virus.exe', mime_type: 'application/x-msdownload', size: 100 })).status, 415);
  assert.equal((await v.depot('file', { token, filename: 'photo.jpg', mime_type: 'application/pdf', size: 100 })).status, 415);
  assert.equal((await v.depot('file', { token, filename: 'enorme.pdf', mime_type: 'application/pdf', size: 26 * 1024 * 1024 })).status, 413);
  assert.equal((await v.depot('file', { token: 'faux-jeton', filename: 'a.pdf', mime_type: 'application/pdf', size: 10 })).status, 401);
});

test('dépôt de plusieurs fichiers : envoi direct et signé vers EMANANNEXE, commande créée', async () => {
  const v = client();
  const { token } = (await v.depot('start', { elapsed_ms: 4000 })).data;
  const files = [];
  for (const [n, b, t] of [['affiche A3.pdf', PDF, 'application/pdf'], ['photo.jpg', JPG, 'image/jpeg'], ['lettre.docx', DOCX, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']]) {
    const u = await upload(v, token, n, b, t);
    assert.equal(u.status, 200, `${n} reçu par le bucket`);
    assert.ok(u.upload.url.startsWith(`${M}/EMANANNEXE/depots/`), 'bucket de l’annexe, jamais EMANPROD');
    assert.ok(!JSON.stringify(u.upload).match(/secret/i), 'aucune clé dans l’adresse d’envoi');
    files.push(u.id);
  }
  const st = await mockState();
  assert.equal(Object.keys(st.objects).filter((k) => k.startsWith('depots/')).length >= 3, true);
  assert.ok(st.log.filter((l) => l.method === 'PUT').every((l) => l.key_id === 'annexe-signer-id' && l.result === 'ok'));
  // Fichier qui se fait passer pour un PDF : refusé au moment de l'envoi, effacé du bucket.
  const fake = await upload(v, token, 'facture.pdf', Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(400, 7)]), 'application/pdf');
  assert.equal(fake.status, 200, 'le bucket l’a reçu');
  let sub = await v.depot('submit', { token, file_ids: [...files, fake.id], message: 'test' });
  assert.equal(sub.status, 422);
  assert.match(sub.data.error, /facture\.pdf/);
  const fakeKey = (await c.query('select object_key, upload_state from files where id = $1', [fake.id])).rows[0];
  assert.equal(fakeKey.upload_state, 'rejete');
  assert.ok(!(await mockState()).objects[fakeKey.object_key], 'faux fichier effacé du bucket (toutes versions)');
  assert.equal((await v.depot('remove', { token, id: fake.id })).status, 200);
  sub = await v.depot('submit', {
    token, file_ids: files, mode: 'detaille', category: 'impression', options: { format: 'A3', couleur: 'Couleur', quantite: '50', papier: 'Inventé' },
    message: 'Affiche pour la fête du quartier', name: 'Mme Akpene', phone: '+228 90 11 22 33',
  });
  assert.equal(sub.status, 200, sub.data.error);
  assert.match(sub.data.reference, /^AX-\d{4}-\d{5,}$/);
  assert.equal(sub.data.files, 3);
  const again = await v.depot('submit', { token, file_ids: files });
  assert.deepEqual([again.data.reference, again.data.already], [sub.data.reference, true], 'renvoi : même référence, aucun doublon');
  assert.equal((await v.depot('file', { token, filename: 'b.pdf', mime_type: 'application/pdf', size: 10 })).status, 409);
  const o = (await c.query(`select id, kind, channel, status, qr_code_id, request_details from orders where reference = $1`, [sub.data.reference])).rows[0];
  assert.deepEqual([o.kind, o.channel, o.status, o.qr_code_id], ['qr', 'qr', 'recue', null]);
  assert.equal(o.request_details.category.name, 'Impression');
  assert.deepEqual(o.request_details.options, { format: 'A3', couleur: 'Couleur', quantite: '50' }, 'choix inventé ignoré');
  const f = (await c.query(`select upload_state, version_id, sha256 from files where order_id = $1`, [o.id])).rows;
  assert.equal(f.length, 3);
  assert.ok(f.every((x) => x.upload_state === 'valide' && x.version_id && /^[0-9a-f]{64}$/.test(x.sha256)));
  S.ref = sub.data.reference;
  S.orderId = o.id;
});

test('PDF contenant du JavaScript : bloqué comme fichier dangereux', async () => {
  const v = client();
  const { token } = (await v.depot('start', { elapsed_ms: 4000 })).data;
  const evil = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/OpenAction<</S/JavaScript/JS(app.alert(1))>>>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  const u = await upload(v, token, 'menu.pdf', evil, 'application/pdf');
  const r = await v.depot('submit', { token, file_ids: [u.id] });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /JavaScript/);
  const a = (await c.query(`select actor_kind, result from audit_log where action = 'security.upload_blocked' order by id desc limit 1`)).rows[0];
  assert.deepEqual([a.actor_kind, a.result], ['visiteur', 'refuse']);
});

test('équipe : liste des commandes QR, fiche, fichiers par lien temporaire', async () => {
  const list = await S.op.view('orders', '&kind=qr');
  const row = list.data.orders.find((x) => x.reference === S.ref);
  assert.deepEqual([row.files, row.depositor, row.first_opened_at], [3, 'Mme Akpene', null]);
  const d = await S.op.view('order', `&ref=${S.ref}`);
  assert.equal(d.data.order.request_details.message, 'Affiche pour la fête du quartier');
  assert.equal(d.data.files.length, 3);
  const pdf = d.data.files.find((x) => x.mime_type === 'application/pdf');
  const link = await S.op.view('file', `&id=${pdf.id}&inline=1`);
  assert.equal(link.status, 200);
  assert.ok(link.data.url.startsWith(`${M}/EMANANNEXE/depots/`) && /X-Amz-Expires=300/.test(link.data.url));
  const got = await fetch(link.data.url);
  assert.equal(got.status, 200);
  assert.equal(Buffer.compare(Buffer.from(await got.arrayBuffer()), PDF), 0, 'fichier identique à l’original');
  assert.equal((await fetch(link.data.url.replace('X-Amz-Expires=300', 'X-Amz-Expires=9999'))).status, 403, 'lien modifié refusé');
  const objKey = (await c.query('select object_key from files where id = $1', [pdf.id])).rows[0].object_key;
  assert.equal((await fetch(`${M}/EMANANNEXE/${objKey}`)).status, 403, 'bucket privé : lecture sans signature refusée');
  assert.equal((await client().view('file', `&id=${pdf.id}`)).status, 401, 'sans connexion : refusé');
  assert.equal((await c.query(`select count(*)::int as n from audit_log where action = 'file.opened' and entity_id = $1`, [pdf.id])).rows[0].n, 1, 'ouverture journalisée');
  S.pdfId = pdf.id;
});

test('droits : l’opérateur ne modifie ni les caractéristiques, ni les réglages du dépôt', async () => {
  assert.equal((await S.op.act('order.specs', { ref: S.ref, work_specs: { Quantité: '10' } })).status, 403);
  assert.equal((await S.op.act('order.note', { ref: S.ref, body: 'Test' })).status, 403);
  assert.equal((await S.op.view('depot')).status, 403);
  assert.equal((await S.op.act('depot.settings', { enabled: false })).status, 403);
  assert.equal((await S.op.act('order.status', { ref: S.ref, to: 'prise_en_charge' })).status, 403);
});

test('fiche : caractéristiques de l’équipe historisées, commentaires internes, statut « en attente »', async () => {
  assert.equal((await S.admin.act('order.specs', { ref: S.ref, work_specs: { Quantité: '50 exemplaires', Format: 'A3' } })).status, 200);
  assert.equal((await S.admin.act('order.note', { ref: S.ref, body: 'Client rappelé, il passe demain.' })).status, 200);
  assert.equal((await S.admin.act('order.status', { ref: S.ref, to: 'en_attente_precisions' })).status, 200);
  assert.equal((await S.admin.act('order.status', { ref: S.ref, to: 'en_traitement' })).status, 200);
  const d = (await S.admin.view('order', `&ref=${S.ref}`)).data;
  assert.deepEqual(d.order.work_specs, { Quantité: '50 exemplaires', Format: 'A3' });
  assert.equal(d.order.request_details.options.quantite, '50', 'demande du client inchangée');
  assert.equal(d.notes[0].body, 'Client rappelé, il passe demain.');
  assert.equal(d.specs_history[0].actor_label, 'Afi Admin');
  assert.deepEqual(d.history.map((h) => h.to_status), ['recue', 'en_attente_precisions', 'en_traitement']);
  assert.equal(d.history[0].actor_kind, 'visiteur');
  await assert.rejects(c.query('update order_notes set body = $1', ['modifié']), /ajout seulement/);
});

test('réglages : fermeture du dépôt, limite du nombre de fichiers, bornes du siège', async () => {
  const cfg = await S.admin.view('depot');
  assert.equal(cfg.data.depot.url, 'https://annexe.emanprod.com/depot');
  assert.equal(cfg.data.depot.storage_ready, true);
  assert.equal((await S.admin.act('depot.settings', { max_files: 50 })).status, 400);
  assert.equal((await S.admin.act('depot.settings', { retention_days: 500 })).status, 400);
  assert.equal((await S.admin.act('depot.settings', { max_files: 2, retention_days: 3 })).status, 200);
  const v = client();
  const { token } = (await v.depot('start', { elapsed_ms: 4000 })).data;
  assert.equal((await upload(v, token, 'a.pdf', PDF, 'application/pdf')).status, 200);
  assert.equal((await upload(v, token, 'b.pdf', PDF, 'application/pdf')).status, 200);
  assert.equal((await v.depot('file', { token, filename: 'c.pdf', mime_type: 'application/pdf', size: PDF.length })).status, 409);
  assert.equal((await S.admin.act('depot.settings', { enabled: false })).status, 200);
  assert.equal((await client().get('/api/v1/depot')).data.depot.enabled, false);
  assert.equal((await client().depot('start', { elapsed_ms: 4000 })).status, 503);
  assert.equal((await S.admin.act('depot.settings', { enabled: true, max_files: 10, retention_days: 7 })).status, 200);
  const a = (await c.query(`select actor_kind, actor_label from audit_log where action = 'depot.settings_updated' order by id desc limit 1`)).rows[0];
  assert.deepEqual([a.actor_kind, a.actor_label], ['membre', 'Afi Admin']);
});

test('conservation : fichiers effacés du bucket après la clôture et le délai, commande gardée', async () => {
  await S.admin.act('order.status', { ref: S.ref, to: 'traitee' });
  assert.equal((await S.admin.act('order.status', { ref: S.ref, to: 'cloturee' })).status, 200);
  const keys = (await c.query('select object_key from files where order_id = $1', [S.orderId])).rows.map((r) => r.object_key);
  assert.equal((await fetch(`${B}/api/v1/depot?cron=purge`)).status, 404, 'tâche sans secret : refusée');
  // Délai non écoulé : rien n'est effacé.
  await fetch(`${B}/api/v1/depot?cron=purge`, { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } });
  let st = await mockState();
  assert.ok(keys.every((k) => st.objects[k]), 'avant le délai : fichiers conservés');
  await c.query(`update orders set retention_until = now() - interval '1 minute' where id = $1`, [S.orderId]);
  const r = await (await fetch(`${B}/api/v1/depot?cron=purge`, { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } })).json();
  assert.ok(r.orders >= 1 && r.files >= 3 && r.failed === 0);
  st = await mockState();
  assert.ok(keys.every((k) => !st.objects[k]), 'toutes les versions effacées du bucket');
  const o = (await c.query('select status, files_purged_at, files_state from orders where id = $1', [S.orderId])).rows[0];
  assert.deepEqual([o.status, Boolean(o.files_purged_at), o.files_state], ['cloturee', true, 'expires']);
  assert.equal((await S.admin.view('file', `&id=${S.pdfId}`)).status, 410);
  assert.ok((await S.admin.view('order', `&ref=${S.ref}`)).data.history.length >= 5, 'historique conservé');
});

test('envois abandonnés : effacés après 24 h', async () => {
  const v = client();
  const { token } = (await v.depot('start', { elapsed_ms: 4000 })).data;
  const u = await upload(v, token, 'oubli.pdf', PDF, 'application/pdf');
  const key = (await c.query('select object_key from files where id = $1', [u.id])).rows[0].object_key;
  await c.query(`update files set uploaded_at = now() - interval '25 hours' where id = $1`, [u.id]);
  await fetch(`${B}/api/v1/depot?cron=purge`, { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } });
  assert.equal((await c.query('select count(*)::int as n from files where id = $1', [u.id])).rows[0].n, 0);
  assert.ok(!(await mockState()).objects[key]);
});

test('anti-abus : 12 envois par heure et par connexion', async () => {
  await c.query('delete from rate_events');
  const v = client();
  let last;
  for (let i = 0; i < 13; i += 1) last = await v.depot('start', { elapsed_ms: 4000 });
  assert.equal(last.status, 429);
  await c.query('delete from rate_events');
  await wait(10);
});

test('diagnostic : test d’envoi depuis le navigateur, échecs des clients signalés à l’équipe', async () => {
  const t = await S.admin.act('depot.test_upload');
  assert.equal(t.status, 200);
  assert.match(t.data.key, /^verification\//);
  const put = await fetch(t.data.upload.url, { method: 'PUT', headers: t.data.upload.headers, body: t.data.body });
  const ok = await S.admin.act('depot.test_check', { key: t.data.key, browser_status: put.status });
  assert.deepEqual([ok.data.ok, ok.data.received], [true, true]);
  assert.ok(!(await mockState()).objects[t.data.key], 'fichier de test effacé');
  const t2 = await S.admin.act('depot.test_upload');
  const ko = await S.admin.act('depot.test_check', { key: t2.data.key, browser_status: 0 });
  assert.deepEqual([ko.data.ok, ko.data.received], [false, false]);
  assert.equal((await S.admin.act('depot.test_check', { key: 'depots/2026/12/autre', browser_status: 200 })).status, 400, 'seules les clés de test peuvent être effacées');
  assert.equal((await S.op.act('depot.test_upload')).status, 403);
  await c.query('delete from rate_events');
  for (let i = 0; i < 7; i += 1) assert.equal((await client().depot('report', { status: 0, online: true })).status, 200);
  const n = (await c.query(`select count(*)::int as n from audit_log where action = 'depot.upload_failed' and at > now() - interval '1 minute'`)).rows[0].n;
  assert.equal(n, 5, 'journal freiné : 5 signalements par heure et par connexion');
  assert.ok((await S.admin.view('depot')).data.depot.upload_failures_24h >= 5);
});
