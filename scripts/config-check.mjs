// npm run config:check — vérifie les variables d'environnement SANS jamais afficher leur valeur.
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib/env.mjs';
import { checkConfig } from '../api/_lib/config.js';

loadEnv(fileURLToPath(new URL('..', import.meta.url)));
const r = checkConfig();
console.log(`Stockage Backblaze : ${{ configure: 'configuré', non_configure: 'non configuré (dépôt fermé)', incomplet: 'INCOMPLET', invalide: 'INVALIDE' }[r.storage]}`);
console.log(`Liaison siège : ${r.siege === 'configure' ? 'configurée' : 'non configurée'}`);
if (r.ok) console.log('✔ Configuration valide.');
else { for (const p of r.problems) console.log('✖ ' + p); process.exit(1); }
