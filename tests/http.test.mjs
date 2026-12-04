// Serveur : santé publique minimale, détail réservé, en-têtes de sécurité, routes inconnues,
// protection CSRF, pages privées non indexées. Lance scripts/serve.mjs sur la base de test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrate } from '../scripts/lib/migrate.mjs';

const PORT = 8793;
const B = `http://127.0.0.1:${PORT}`;
const CRON = 'cron-de-test-ZyXwVuTsRqPoNmLkJiHgFeDcBa0987654321';
let srv;

before(async () => {
  // Base de test à jour (les migrations ne font rien si c'est déjà le cas).
  const c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  await migrate({ exec: (x) => c.query(x), rows: (x, p) => c.query(x, p).then((r) => r.rows) }, fileURLToPath(new URL('../db/migrations', import.meta.url)));
  await c.end();
  srv = spawn(process.execPath, [fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url)), String(PORT)], {
    env: {
      ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, CRON_SECRET: CRON,
      ENCRYPTION_KEY: 'chiffrement-de-test-AbCdEfGhIjKlMnOpQrSt12345', IP_HASH_SALT: 'sel-de-test-0123456789-abcdefghijklmnopq',
      DIST: process.env.DIST,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => srv.stdout.on('data', (d) => String(d).includes('listening') && resolve()));
});
after(() => srv?.kill());

test('santé publique : statut et version seulement', async () => {
  const r = await fetch(`${B}/api/v1/health`);
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(d).sort(), ['status', 'version']);
  assert.equal(d.status, 'ok');
});

test('santé détaillée : réservée au secret de la tâche planifiée, sans aucune valeur secrète', async () => {
  const bad = await (await fetch(`${B}/api/v1/health`, { headers: { authorization: 'Bearer faux' } })).json();
  assert.ok(!('config' in bad));
  const r = await fetch(`${B}/api/v1/health`, { headers: { authorization: `Bearer ${CRON}` } });
  const d = await r.json();
  assert.equal(d.config.storage, 'non_configure');
  assert.equal(d.database.reachable, true);
  assert.equal(d.database.schema, '002');
  const text = JSON.stringify(d);
  assert.ok(!text.includes(CRON) && !text.includes('postgres') && !text.includes('sel-de-test'));
});

test('méthode non prévue : 405 ; route inconnue : 404', async () => {
  const r = await fetch(`${B}/api/v1/health`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 405);
  assert.equal((await fetch(`${B}/api/v1/inconnue`)).status, 404);
  assert.equal((await fetch(`${B}/api/_lib/config`)).status, 404, 'modules internes jamais servis');
});

test('CSRF : une requête d’un autre site est refusée avant toute action', async () => {
  const r = await fetch(`${B}/api/v1/health`, { method: 'POST', headers: { origin: 'https://pirate.example', 'content-type': 'application/json' }, body: '{}' });
  assert.ok([403, 405].includes(r.status));
});

test('en-têtes de sécurité sur les pages et l’API', async () => {
  const page = await fetch(`${B}/`);
  for (const h of ['content-security-policy', 'strict-transport-security', 'x-frame-options', 'x-content-type-options', 'referrer-policy']) assert.ok(page.headers.get(h), h);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const api = await fetch(`${B}/api/v1/health`);
  assert.equal(api.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(api.headers.get('cache-control'), 'no-store');
});

test('pages publiques et lien d’un QR code : servies (page de l’application)', async () => {
  for (const p of ['/', '/depot', '/services', '/qr-code', '/nous-trouver', '/d/K7P2QX']) {
    const r = await fetch(B + p);
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /<div id="root">/, p);
  }
});

test('pages privées : jamais indexées ni mises en cache', async () => {
  for (const p of ['/espace', '/espace/commandes', '/connexion']) {
    const r = await fetch(B + p);
    assert.match(r.headers.get('x-robots-tag') || '', /noindex/, p);
    assert.equal(r.headers.get('cache-control'), 'no-store', p);
  }
});
