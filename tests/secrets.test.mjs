// Aucun secret dans le dépôt ni dans le code envoyé au navigateur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tracked = () => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT }).toString().split('\n').filter(Boolean);

test('.env et sauvegardes ignorés par git ; seul .env.example est suivi', () => {
  const files = tracked();
  assert.ok(!files.some((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith('.env.example')), files.join(','));
  const ignore = readFileSync(join(ROOT, '.gitignore'), 'utf8');
  for (const e of ['.env', 'backups/', 'node_modules']) assert.ok(ignore.includes(e), e);
});

test('.env.example ne contient aucune valeur', () => {
  for (const line of readFileSync(join(ROOT, '.env.example'), 'utf8').split('\n')) {
    if (/^[A-Z0-9_]+=/.test(line)) assert.match(line, /^[A-Z0-9_]+=$/, line);
  }
});

test('le code du navigateur (src/) ne lit aucune variable d’environnement serveur', () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  for (const f of walk(join(ROOT, 'src'))) {
    const t = readFileSync(f, 'utf8');
    assert.ok(!/process\.env|B2_|DATABASE_URL|CRON_SECRET|ENCRYPTION_KEY/.test(t), f);
  }
});

test('aucune chaîne ressemblant à une clé dans les fichiers suivis', () => {
  const pattern = /(postgres(ql)?:\/\/[^\s'"`]*:[^\s'"`@]+@)|(K00[0-9][A-Za-z0-9+/]{25,})|(-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
  for (const f of tracked().filter((x) => !x.startsWith('tests/') && !/\.(png|woff|jpg)$/.test(x))) {
    assert.ok(!pattern.test(readFileSync(join(ROOT, f), 'utf8')), f);
  }
});
