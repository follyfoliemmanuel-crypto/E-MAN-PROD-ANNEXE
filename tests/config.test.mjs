// Configuration : variables obligatoires, secrets, stockage ajouté progressivement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkConfig } from '../api/_lib/config.js';

const S = (c) => c.repeat(4) + 'abcdefghijklmnopqrstuvwxyz0123456789';
const BASE = { DATABASE_URL: 'postgres://u:p@localhost:5432/annexe', ENCRYPTION_KEY: S('A'), IP_HASH_SALT: S('B'), CRON_SECRET: S('C') };
const STORAGE = { B2_ENDPOINT: 'https://s3.eu-central-003.backblazeb2.com', B2_REGION: 'eu-central-003', B2_BUCKET: 'EMANANNEXE', B2_SIGNER_KEY_ID: '003abcdef0123456', B2_SIGNER_KEY: 'K003signersignersignersigner', B2_MANAGER_KEY_ID: '003fedcba6543210', B2_MANAGER_KEY: 'K003managermanagermanagerxx' };

test('configuration minimale valide : stockage et siège « non configurés », sans erreur', () => {
  const r = checkConfig(BASE);
  assert.equal(r.ok, true, r.problems.join(' '));
  assert.equal(r.storage, 'non_configure');
  assert.equal(r.siege, 'non_configure');
});

test('variable obligatoire absente : refus avec un message, sans valeur', () => {
  const r = checkConfig({ ...BASE, DATABASE_URL: undefined });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes('DATABASE_URL')));
});

test('secret trop court ou trop peu varié : refusé', () => {
  assert.equal(checkConfig({ ...BASE, CRON_SECRET: 'court' }).ok, false);
  assert.equal(checkConfig({ ...BASE, CRON_SECRET: 'a'.repeat(40) }).ok, false);
});

test('deux secrets identiques : refusé', () => {
  assert.equal(checkConfig({ ...BASE, CRON_SECRET: BASE.IP_HASH_SALT }).ok, false);
});

test('secret exposé au navigateur (VITE_…) : refusé', () => {
  const r = checkConfig({ ...BASE, VITE_B2_KEY: 'x' });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.startsWith('VITE_B2_KEY')));
});

test('stockage complet et valide : « configuré »', () => {
  const r = checkConfig({ ...BASE, ...STORAGE });
  assert.equal(r.ok, true, r.problems.join(' '));
  assert.equal(r.storage, 'configure');
});

test('stockage incomplet : signalé, avec la liste des variables manquantes', () => {
  const r = checkConfig({ ...BASE, B2_BUCKET: 'EMANANNEXE' });
  assert.equal(r.storage, 'incomplet');
  assert.ok(r.problems[0].includes('B2_ENDPOINT'));
});

test('même clé pour signature et gestion : refusé (deux clés distinctes exigées)', () => {
  const r = checkConfig({ ...BASE, ...STORAGE, B2_MANAGER_KEY_ID: STORAGE.B2_SIGNER_KEY_ID });
  assert.equal(r.ok, false);
});

test('aucune valeur de variable dans les messages d’erreur', () => {
  const env = { ...BASE, CRON_SECRET: 'secret-tres-visible', ...STORAGE, B2_ENDPOINT: 'pas-une-url-zzz' };
  const text = checkConfig(env).problems.join(' ');
  assert.ok(!text.includes('secret-tres-visible') && !text.includes('pas-une-url-zzz') && !text.includes(STORAGE.B2_SIGNER_KEY));
});
