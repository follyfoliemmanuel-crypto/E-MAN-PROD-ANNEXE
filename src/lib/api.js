// Appels à l'API de l'annexe : JSON, cookies du site seulement, erreurs lisibles.
export class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
export async function api(path, { method = 'GET', body, keepalive = false } = {}) {
  let r;
  try {
    r = await fetch(path, {
      method, credentials: 'same-origin', keepalive,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Connexion impossible. Vérifiez votre réseau et réessayez.');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error || `Erreur ${r.status}.`, data.code);
  return data;
}
export const auth = (action, body = {}) => api('/api/v1/auth', { method: 'POST', body: { action, ...body } });
export const espace = (action, body = {}) => api('/api/v1/espace', { method: 'POST', body: { action, ...body } });
export const view = (name, params = {}) => api('/api/v1/espace?' + new URLSearchParams({ view: name, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)) }));

export const fmtDate = (d) => (d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
