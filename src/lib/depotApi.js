// Dépôt de fichiers de l'annexe : appels au backend DE L'ANNEXE seulement (/api/v1/depot,
// /api/v1/espace). Le fichier part directement vers le bucket EMANANNEXE par une adresse signée
// par le serveur : aucune clé dans le navigateur.
import { api, espace, view, ApiError } from './api.js';

export const formatMb = (bytes) => `${Math.round((bytes / 1048576) * 10) / 10} Mo`.replace('.', ',');
export const formatDate = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

function sendWithProgress(url, { method, headers = {}, body }, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => resolve({ ok: x.status >= 200 && x.status < 300, status: x.status });
    x.onerror = () => reject(new Error('network'));
    x.onabort = () => reject(new Error('abort'));
    x.send(body);
  });
}

const post = (action, body = {}) => api('/api/v1/depot', { method: 'POST', body: { action, ...body } });

export const depotApi = {
  config: () => api('/api/v1/depot').then((r) => r.depot),
  start: (elapsedMs, website = '') => post('start', { elapsed_ms: elapsedMs, website }),
  remove: (token, id) => post('remove', { token, id }),
  submit: (body) => post('submit', body),
  /** Envoie un fichier ; onProgress(0..1). Renvoie l'identifiant du fichier reçu. */
  async send(token, file, onProgress) {
    const { file_id: id, upload } = await post('file', { token, filename: file.name, mime_type: file.type || '', size: file.size });
    let res;
    try {
      res = await sendWithProgress(upload.url, { method: upload.method, headers: upload.headers, body: file }, onProgress);
    } catch {
      // Le navigateur ne dit pas pourquoi : hors ligne, ou stockage qui refuse ce site (CORS).
      const online = navigator.onLine !== false;
      post('report', { status: 0, online }).catch(() => {});
      throw new Error(online
        ? 'Le fichier n’a pas pu être transmis au stockage. Réessayez dans un instant ; si cela continue, envoyez-le sur WhatsApp ou apportez-le à l’annexe.'
        : 'Vous semblez hors connexion. Vérifiez votre connexion, puis réessayez.');
    }
    if (!res.ok) {
      post('report', { status: res.status, online: true }).catch(() => {});
      throw new ApiError(res.status, res.status === 413 ? 'Fichier trop volumineux pour le stockage.' : 'Le stockage a refusé ce fichier. Réessayez.');
    }
    return id;
  },
  admin: () => view('depot').then((r) => r.depot),
  /** Diagnostic : envoi réel depuis CE navigateur vers le bucket, puis contrôle par le serveur. */
  async testUpload() {
    const t = await espace('depot.test_upload');
    let status = 0;
    try { status = (await sendWithProgress(t.upload.url, { method: t.upload.method, headers: t.upload.headers, body: new Blob([t.body], { type: 'text/plain' }) }, () => {})).status; } catch { status = 0; }
    return espace('depot.test_check', { key: t.key, browser_status: status });
  },
  save: (settings) => espace('depot.settings', settings).then((r) => r.depot),
};

export const updateSpecs = (ref, workSpecs) => espace('order.specs', { ref, work_specs: workSpecs });
export const addNote = (ref, body) => espace('order.note', { ref, body });

/** Ouvre / télécharge un fichier de commande par un lien temporaire (5 min) du bucket. */
export async function openFile(id, inline = false) {
  const { url } = await view('file', { id, inline: inline ? '1' : '' });
  if (inline) window.open(url, '_blank', 'noopener');
  else window.location.assign(url);
}
