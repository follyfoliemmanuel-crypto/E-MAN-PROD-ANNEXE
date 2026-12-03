// Outils base de données de l'annexe (chaîne lue dans .env : DATABASE_URL_OWNER ou DATABASE_URL).
//   npm run db:migrate   applique les migrations en attente (chacune dans sa transaction)
//   npm run db:status    migrations appliquées, en attente, ou modifiées après coup
//   npm run db:check     vérifie la connexion
// Pour une base en production, créez d'abord une branche Neon (copie instantanée) : c'est le
// retour arrière le plus sûr.
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { typeParsers } from '../api/_lib/db.js';
import { migrate, migrationStatus } from './lib/migrate.mjs';
import { loadEnv } from './lib/env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const MIGRATIONS = root + 'db/migrations';
const fail = (m) => { console.error('\n✖ ' + m + '\n'); process.exit(1); };

loadEnv(root);
const url = process.env.DATABASE_URL_OWNER || process.env.DATABASE_URL;
if (!url) fail('DATABASE_URL est vide. Copiez .env.example vers .env et renseignez-la.');
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url) || /host=\/tmp/.test(url);
const client = new pg.Client({ connectionString: url, ssl: local ? false : { rejectUnauthorized: true }, types: typeParsers(pg.types) });
const db = { exec: (sql) => client.query(sql), rows: (sql, params) => client.query(sql, params).then((r) => r.rows) };

const [command] = process.argv.slice(2);
try { await client.connect(); } catch (err) { fail(`Connexion impossible à la base (${err.code || 'erreur'}). Vérifiez DATABASE_URL.`); }
try {
  if (command === 'migrate') {
    const applied = await migrate(db, MIGRATIONS, { before: async (p) => console.log(`Migrations à appliquer : ${p.map((m) => m.file).join(', ')}`), log: (m) => console.log('  ' + m) });
    console.log(applied.length ? `✔ ${applied.length} migration(s) appliquée(s).` : '✔ Base à jour : aucune migration en attente.');
  } else if (command === 'status') {
    const { applied, pending, altered } = await migrationStatus(db, MIGRATIONS);
    for (const m of applied) console.log(`  ✔ ${m.version} ${m.name}`);
    for (const m of pending) console.log(`  … ${m.file}  en attente`);
    for (const m of altered) console.log(`  ⚠ ${m.file}  modifiée après application`);
    if (!pending.length && !altered.length) console.log('✔ Base à jour.');
  } else if (command === 'check') {
    const { rows } = await client.query('select version()');
    console.log('✔ Connexion réussie : ' + rows[0].version.split(',')[0]);
  } else fail('Commande inconnue : migrate, status ou check.');
} catch (err) {
  fail(err.message);
} finally {
  await client.end();
}
