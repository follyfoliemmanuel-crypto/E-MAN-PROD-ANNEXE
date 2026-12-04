// Stockage Backblaze B2 de l'ANNEXE (bucket privé EMANANNEXE, API compatible S3).
// Repris du site du siège, mais avec SES PROPRES variables (projet Vercel de l'annexe) :
// aucun bucket, aucune clé du siège ici.
//   clé « signature » (B2_SIGNER_*)  lecture + écriture : adresses temporaires d'envoi et de lecture ;
//   clé « gestion »   (B2_MANAGER_*) liste + lecture + suppression : vérification, suppression.
// Le bucket garde toutes les versions : la suppression efface CHAQUE version puis vérifie.
import { presignUrl, enc, contentDisposition } from './sigv4.js';
import { config } from './config.js';
import { HttpError } from './http.js';

/** Fournisseur B2 de l'annexe ; 503 clair tant que le stockage n'est pas configuré. */
export function storage(env = process.env) {
  const c = config().storage;
  if (!c) throw new HttpError(503, 'Le dépôt de fichiers n’est pas encore en service (stockage non configuré).');
  return b2Provider({
    endpoint: c.endpoint, region: c.region, bucket: c.bucket,
    signer: { accessKeyId: env.B2_SIGNER_KEY_ID.trim(), secretAccessKey: env.B2_SIGNER_KEY.trim() },
    manager: { accessKeyId: env.B2_MANAGER_KEY_ID.trim(), secretAccessKey: env.B2_MANAGER_KEY.trim() },
    signLength: env.B2_SIGN_CONTENT_LENGTH !== '0',
  });
}

const xmlBlocks = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1]);
const xmlValue = (block, tag) => (block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1]
  ?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function b2Provider(cfg, { fetchImpl = (...a) => fetch(...a) } = {}) {
  const objectUrl = (key) => `${cfg.endpoint}/${enc(cfg.bucket)}/${key.split('/').map(enc).join('/')}`;
  const bucketUrl = `${cfg.endpoint}/${enc(cfg.bucket)}`;
  const base = { region: cfg.region };
  const asSigner = (method, key, opts = {}) => presignUrl({ ...base, ...cfg.signer, method, url: objectUrl(key), ...opts });
  const asManager = (method, url, opts = {}) => presignUrl({ ...base, ...cfg.manager, method, url, ...opts });
  const call = async (url, init, what, ok = (r) => r.ok) => {
    const r = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(init?.timeout || 20000) });
    if (!ok(r)) throw new Error(`b2 : réponse ${r.status} (${what}).`);
    return r;
  };

  /** Toutes les versions et marqueurs d'UN objet (clé exacte). */
  async function versionsOf(key) {
    const out = [];
    let marker = null;
    do {
      const query = { versions: '', prefix: key, ...(marker ? { 'key-marker': marker.key, 'version-id-marker': marker.version } : {}) };
      const xml = await (await call(asManager('GET', bucketUrl, { query, expires: 60 }), {}, 'liste des versions')).text();
      for (const tag of ['Version', 'DeleteMarker']) {
        for (const b of xmlBlocks(xml, tag)) {
          if (xmlValue(b, 'Key') === key) out.push({ versionId: xmlValue(b, 'VersionId'), marker: tag === 'DeleteMarker' });
        }
      }
      marker = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? { key: xmlValue(xml, 'NextKeyMarker'), version: xmlValue(xml, 'NextVersionIdMarker') } : null;
    } while (marker);
    return out;
  }

  return {
    name: 'b2',
    kind: 'b2',
    /** Envoi direct du navigateur vers B2 : adresse signée pour CET objet, ce type et cette taille, 5 min. */
    prepareUpload({ key, contentType, size }) {
      const headers = { 'content-type': contentType, ...(cfg.signLength ? { 'content-length': size } : {}) };
      return { storage_key: key, upload: { method: 'PUT', url: asSigner('PUT', key, { expires: 300, headers }), headers: { 'Content-Type': contentType } } };
    },
    /** Ce que B2 a réellement reçu : taille, type, version, premiers octets. null s'il n'y a rien. */
    async inspect(row, n = 64) {
      const h = await call(asManager('HEAD', objectUrl(row.storage_key), { expires: 60 }), { method: 'HEAD' }, 'vérification', (r) => r.ok || r.status === 404);
      if (h.status === 404) return null;
      const info = { size: Number(h.headers.get('content-length')), contentType: h.headers.get('content-type'), version: h.headers.get('x-amz-version-id') || null };
      if (n <= 0) return { ...info, head: Buffer.alloc(0) };
      const r = await call(asManager('GET', objectUrl(row.storage_key), { expires: 60 }), { headers: { Range: `bytes=0-${n - 1}` } }, 'lecture');
      return { ...info, head: Buffer.from(await r.arrayBuffer()).subarray(0, n) };
    },
    /** Adresse de lecture temporaire (5 min) de la version enregistrée, nom et type imposés. */
    downloadUrl(row, { filename, inline = false }) {
      return asSigner('GET', row.storage_key, {
        expires: 300,
        query: {
          'response-content-disposition': contentDisposition(filename, inline),
          'response-content-type': row.mime_type,
          ...(row.storage_version ? { versionId: row.storage_version } : {}),
        },
      });
    },
    /** Contenu complet (vérification après envoi, impression, sauvegarde). */
    async read(row) {
      const query = row.storage_version ? { versionId: row.storage_version } : {};
      const r = await call(asManager('GET', objectUrl(row.storage_key), { expires: 300, query }), { timeout: 120000 }, 'lecture', (x) => x.ok || x.status === 404);
      if (r.status === 404) return null;
      return Buffer.from(await r.arrayBuffer());
    },
    /**
     * Suppression RÉELLE : chaque version et chaque marqueur de l'objet, puis contrôle qu'il n'en reste
     * aucune. Idempotente (un objet déjà absent n'est pas une erreur). Échec partiel = exception : la
     * ligne en base est alors conservée par l'appelant et la suppression sera retentée.
     */
    async remove(row) {
      const versions = await versionsOf(row.storage_key);
      for (const v of versions) {
        await call(asManager('DELETE', objectUrl(row.storage_key), { expires: 60, query: { versionId: v.versionId } }), { method: 'DELETE' }, 'suppression', (r) => r.ok || r.status === 404);
      }
      const left = await versionsOf(row.storage_key);
      if (left.length) throw new Error(`b2 : ${left.length} version(s) encore présente(s) après suppression.`);
      return { versions_removed: versions.length };
    },
    /** Écriture serveur (outils, test de connexion). Clé « signature » (droit d'écriture). */
    async write(key, buffer, { contentType = 'application/octet-stream' } = {}) {
      const r = await call(asSigner('PUT', key, { expires: 300, headers: { 'content-type': contentType, 'content-length': buffer.length } }),
        { method: 'PUT', headers: { 'Content-Type': contentType }, body: buffer, timeout: 120000 }, 'écriture');
      return { storage_key: key, version: r.headers.get('x-amz-version-id') || null };
    },
    /** Liste des objets (dernières versions), pour repérer les fichiers orphelins. */
    async list(prefix = '') {
      const out = [];
      let token = null;
      do {
        const query = { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) };
        const xml = await (await call(asManager('GET', bucketUrl, { query, expires: 60 }), {}, 'liste')).text();
        for (const b of xmlBlocks(xml, 'Contents')) out.push({ key: xmlValue(b, 'Key'), size: Number(xmlValue(b, 'Size')), modified: xmlValue(b, 'LastModified') });
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? xmlValue(xml, 'NextContinuationToken') : null;
      } while (token);
      return out;
    },
    versionsOf,
  };
}
