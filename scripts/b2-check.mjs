// Vérification RÉELLE du bucket Backblaze B2 de l'ANNEXE (EMANANNEXE), avec le .env de l'annexe :
//   npm run b2:check
// Reproduit le parcours du site avec deux petits fichiers de test, dans verification/, puis les efface
// (toutes versions comprises) :
//   1. accès anonyme refusé (bucket privé) ;
//   2. CORS : le navigateur de emanprod.com peut envoyer (PUT) directement au bucket ;
//   3. envoi par adresse signée (clé « signature »), comme le navigateur ;
//   4. une adresse signée pour une autre taille est refusée ;
//   5. vérification (clé « gestion ») : taille, type, version, premiers octets ;
//   6. lien de téléchargement temporaire ; lien modifié refusé ;
//   7. la clé « signature » ne peut ni lister ni supprimer (droits séparés) ;
//   8. suppression de TOUTES les versions, puis contrôle qu'il n'en reste aucune.
// Aucune donnée de la base n'est lue ni modifiée. Aucun secret n'est affiché.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib/env.mjs';

loadEnv(fileURLToPath(new URL('..', import.meta.url)));
const { checkConfig } = await import('../api/_lib/config.js');
const st = checkConfig();
if (st.storage !== 'configure') {
  console.error(`✖ Stockage de l'annexe non configuré (${st.storage}) : ${st.problems.filter((p) => /B2|Stockage/.test(p)).join(' ') || 'variables B2_* manquantes'}`);
  process.exit(1);
}
const { b2Provider } = await import('../api/_lib/storage.js');
const { presignUrl } = await import('../api/_lib/sigv4.js');
const env = process.env;
const cfg = {
  endpoint: env.B2_ENDPOINT.trim().replace(/\/$/, ''), region: env.B2_REGION.trim(), bucket: env.B2_BUCKET.trim(), signLength: env.B2_SIGN_CONTENT_LENGTH !== '0',
  signer: { accessKeyId: env.B2_SIGNER_KEY_ID.trim(), secretAccessKey: env.B2_SIGNER_KEY.trim() },
  manager: { accessKeyId: env.B2_MANAGER_KEY_ID.trim(), secretAccessKey: env.B2_MANAGER_KEY.trim() },
};
if (cfg.bucket === 'EMANPROD') { console.error('✖ B2_BUCKET vaut EMANPROD (bucket du SIÈGE) : l’annexe doit utiliser EMANANNEXE.'); process.exit(1); }
const store = b2Provider(cfg);
const origin = (env.SITE_URL || 'https://annexe.emanprod.com').replace(/\/$/, '');
let ok = 0;
let ko = 0;
const step = (cond, label, hint = '') => { if (cond) { ok += 1; console.log('  ✔ ' + label); } else { ko += 1; console.log('  ✖ ' + label + (hint ? `\n      → ${hint}` : '')); } };
const safe = async (fn) => { try { return await fn(); } catch (e) { return { error: String(e.message || e).slice(0, 200) }; } };

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const objUrl = (key) => `${cfg.endpoint}/${cfg.bucket}/${key}`;

console.log(`Bucket ${cfg.bucket} (${cfg.region}) — dépôt de fichiers de l'annexe`);
const key = `verification/${randomUUID()}`;
const keys = [key];

console.log('\n1. Bucket privé');
const anon = await safe(async () => (await fetch(objUrl(key))).status);
step([401, 403].includes(anon), `lecture anonyme refusée (${anon?.error || anon})`, 'le bucket doit être « Private »');

console.log('\n2. CORS (envoi direct depuis le site)');
const pre = await safe(() => fetch(objUrl(key), { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' } }));
const allow = pre.headers?.get?.('access-control-allow-origin');
step(pre.ok && (allow === origin || allow === '*'), `PUT autorisé depuis ${origin} (${pre.status || pre.error})`,
  `règle CORS du bucket : origine ${origin}, opérations s3_put + s3_get + s3_head, en-têtes content-type`);

console.log('\n3. Envoi signé (comme le navigateur)');
const prepared = store.prepareUpload({ key, contentType: 'application/pdf', size: pdf.length });
const put = await safe(() => fetch(prepared.upload.url, { method: 'PUT', headers: prepared.upload.headers, body: pdf }));
step(put.ok, `envoi accepté (${put.status || put.error})`, 'vérifiez B2_SIGNER_* (lecture + écriture sur EMANPROD) et l’heure de la machine');

console.log('\n4. Adresse signée détournée');
const wrong = store.prepareUpload({ key: `verification/${randomUUID()}`, contentType: 'application/pdf', size: 10 });
keys.push(wrong.storage_key);
const bad = await safe(() => fetch(wrong.upload.url, { method: 'PUT', headers: wrong.upload.headers, body: pdf }));
step(bad.status >= 400, `fichier d’une autre taille refusé (${bad.status || bad.error})`, cfg.signLength ? '' : 'B2_SIGN_CONTENT_LENGTH=0 : la taille est seulement contrôlée après envoi');

console.log('\n5. Vérification après envoi (clé « gestion »)');
const stat = await safe(() => store.inspect({ storage_key: key }, 8));
step(stat && stat.size === pdf.length, `taille reçue ${stat?.size ?? stat?.error}`);
step(stat?.contentType?.startsWith('application/pdf'), `type ${stat?.contentType}`);
step(Boolean(stat?.version), 'version enregistrée', 'le bucket doit garder les versions');
step(stat?.head?.toString() === '%PDF-1.4', 'premiers octets relus');

console.log('\n6. Lien de téléchargement temporaire');
const row = { storage_key: key, storage_version: stat?.version, mime_type: 'application/pdf' };
const dl = await safe(async () => { const r = await fetch(store.downloadUrl(row, { filename: 'test.pdf' })); return { status: r.status, body: Buffer.from(await r.arrayBuffer()), cd: r.headers.get('content-disposition') }; });
step(dl.status === 200 && Buffer.compare(dl.body, pdf) === 0, `fichier identique (${dl.status || dl.error})`);
step(/attachment/.test(dl.cd || ''), 'téléchargé en pièce jointe');
const tampered = store.downloadUrl(row, { filename: 'test.pdf' }).replace(/X-Amz-Expires=\d+/, 'X-Amz-Expires=604800');
step((await safe(async () => (await fetch(tampered)).status)) === 403, 'lien modifié refusé');

console.log('\n7. Séparation des clés');
const listAsSigner = presignUrl({ method: 'GET', url: `${cfg.endpoint}/${cfg.bucket}`, region: cfg.region, ...cfg.signer, query: { 'list-type': '2', prefix: 'verification/' }, expires: 60 });
const ls = await safe(async () => (await fetch(listAsSigner)).status);
step(ls === 403 || ls === 401, `la clé « signature » ne peut pas lister (${ls?.error || ls})`, 'retirez listFiles de B2_SIGNER : elle ne doit avoir que lecture + écriture');
const delAsSigner = presignUrl({ method: 'DELETE', url: objUrl(key), region: cfg.region, ...cfg.signer, query: { versionId: stat?.version || 'x' }, expires: 60 });
const del = await safe(async () => (await fetch(delAsSigner, { method: 'DELETE' })).status);
step(del === 403 || del === 401, `la clé « signature » ne peut pas supprimer (${del?.error || del})`, 'retirez deleteFiles de B2_SIGNER');
const listed = await safe(() => store.list('verification/'));
step(Array.isArray(listed) && listed.some((o) => o.key === key), 'la clé « gestion » liste le dossier', 'B2_MANAGER doit avoir listFiles');

console.log('\n8. Suppression réelle (toutes versions)');
for (const k of keys) {
  const r = await safe(() => store.remove({ storage_key: k }));
  if (k === key) step(!r.error && r.versions_removed >= 1, `${r.versions_removed ?? 0} version(s) effacée(s)${r.error ? ' — ' + r.error : ''}`, 'B2_MANAGER doit avoir deleteFiles');
}
const left = await safe(() => store.versionsOf(key));
step(Array.isArray(left) && left.length === 0, 'aucune version restante');
const after = await safe(() => store.inspect({ storage_key: key }, 0));
step(after === null, 'fichier introuvable après suppression');

console.log(`\n${ok} contrôle(s) réussi(s), ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
