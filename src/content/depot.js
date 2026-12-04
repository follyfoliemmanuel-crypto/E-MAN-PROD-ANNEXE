// Dépôt public de fichiers de l'ANNEXE (QR code ou lien direct /depot) : réglages par défaut et règles de
// validation, partagés par le serveur et le navigateur. L'administration les modifie depuis
// l'espace des membres (Dépôt par QR code) ; ils sont enregistrés dans depot_settings.
//
// Principe : toutes les options proposées au client sont FACULTATIVES. Un champ ne devient
// obligatoire que si un administrateur le coche explicitement (et le serveur le vérifie).

export const DEPOT_PATH = '/depot';
// Adresse publique officielle : le QR code ne pointe jamais vers une adresse de test.
export const PUBLIC_SITE = 'https://annexe.emanprod.com';

/** Formats acceptés : documents à imprimer, photos, bureautique, fichiers de graphiste. */
export const DEPOT_FORMATS = ['pdf', 'jpg', 'png', 'webp', 'docx', 'xlsx', 'pptx', 'ai', 'eps', 'psd', 'cdr'];
export const DEPOT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx,.ai,.eps,.psd,.cdr';
export const DEPOT_FORMATS_LABEL = 'PDF, JPG, PNG, Word, Excel, PowerPoint, AI, EPS, PSD, CDR';

/** Bornes que l'administration ne peut pas dépasser (protection du stockage). */
export const DEPOT_BOUNDS = {
  max_files: [1, 20],
  max_file_mb: [1, 25],
  retention_days: [1, 90],
  categories: 20,
  fields: 15,
  options: 30,
};

const sel = (id, label, options) => ({ id, label, type: 'select', options, required: false });
const num = (id, label, unit = '') => ({ id, label, type: 'number', unit, required: false });
const FORMAT_DOC = sel('format', 'Format', ['A4', 'A3', 'A5', 'Autre']);
const COULEUR = sel('couleur', 'Couleur', ['Couleur', 'Noir et blanc']);
const RECTO = sel('recto', 'Impression', ['Recto', 'Recto verso']);
const QTE = num('quantite', 'Quantité (exemplaires)');
const PAPIER = sel('papier', 'Papier', ['Ordinaire 80 g', 'Couché brillant', 'Couché mat', 'Cartonné']);

export const DEPOT_DEFAULTS = {
  enabled: true,
  max_files: 10,
  max_file_mb: 25,
  retention_days: 7,
  categories: [
    { id: 'impression', name: 'Impression', active: true, fields: [FORMAT_DOC, COULEUR, RECTO, QTE, PAPIER] },
    { id: 'photocopie', name: 'Photocopie', active: true, fields: [FORMAT_DOC, COULEUR, RECTO, QTE] },
    { id: 'bache', name: 'Bâche', active: true, fields: [num('largeur', 'Largeur', 'cm'), num('hauteur', 'Hauteur', 'cm'), sel('finition', 'Finition', ['Œillets', 'Ourlets', 'Sans finition']), QTE] },
    { id: 'flyers', name: 'Flyers', active: true, fields: [sel('format', 'Format', ['A6', 'A5', 'A4', 'DL (10 × 21 cm)']), PAPIER, sel('grammage', 'Grammage', ['135 g', '170 g', '250 g', '350 g']), RECTO, QTE] },
    { id: 'affiches', name: 'Affiches', active: true, fields: [sel('format', 'Format', ['A3', 'A2', 'A1', 'A0', 'Autre']), PAPIER, QTE] },
    { id: 'cartes-visite', name: 'Cartes de visite', active: true, fields: [sel('dimensions', 'Dimensions', ['8,5 × 5,5 cm (standard)', 'Autre']), sel('papier', 'Papier', ['350 g mat', '350 g brillant', 'Texturé']), sel('finition', 'Finition', ['Pelliculage mat', 'Pelliculage brillant', 'Sans pelliculage']), QTE] },
    { id: 'autres', name: 'Autres', active: true, fields: [] },
  ],
};

const FIELD_TYPES = ['select', 'number', 'text'];
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (v) => clean(v, 40).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const intIn = (v, [lo, hi], dflt) => (Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : dflt);

/**
 * Réglages complets et sûrs à partir de ce qui est enregistré (valeurs manquantes = défauts,
 * valeurs hors bornes ramenées aux défauts). Utilisé à la lecture ET avant l'enregistrement.
 * `strict` : lève une erreur lisible au lieu de corriger (enregistrement depuis l'administration).
 */
export function normalizeDepot(stored = {}, { strict = false } = {}) {
  const s = stored && typeof stored === 'object' ? stored : {};
  const problems = [];
  const bound = (key) => {
    const v = s[key];
    if (v === undefined || v === null || v === '') return DEPOT_DEFAULTS[key];
    const out = intIn(v, DEPOT_BOUNDS[key], null);
    if (out === null) { problems.push(`${key} : valeur entre ${DEPOT_BOUNDS[key][0]} et ${DEPOT_BOUNDS[key][1]}`); return DEPOT_DEFAULTS[key]; }
    return out;
  };
  const cats = Array.isArray(s.categories) ? s.categories : DEPOT_DEFAULTS.categories;
  if (cats.length > DEPOT_BOUNDS.categories) problems.push(`${DEPOT_BOUNDS.categories} catégories au maximum`);
  const seen = new Set();
  const categories = cats.slice(0, DEPOT_BOUNDS.categories).map((c, i) => {
    const name = clean(c?.name, 60);
    if (!name) problems.push(`Catégorie ${i + 1} : nom manquant`);
    let id = slug(c?.id || name) || `categorie-${i + 1}`;
    while (seen.has(id)) id = `${id}-${i + 1}`;
    seen.add(id);
    const fieldsIn = Array.isArray(c?.fields) ? c.fields : [];
    if (fieldsIn.length > DEPOT_BOUNDS.fields) problems.push(`${name || id} : ${DEPOT_BOUNDS.fields} options au maximum`);
    const fseen = new Set();
    const fields = fieldsIn.slice(0, DEPOT_BOUNDS.fields).map((f, j) => {
      const label = clean(f?.label, 60);
      if (!label) problems.push(`${name || id}, option ${j + 1} : nom manquant`);
      let fid = slug(f?.id || label) || `option-${j + 1}`;
      while (fseen.has(fid)) fid = `${fid}-${j + 1}`;
      fseen.add(fid);
      const type = FIELD_TYPES.includes(f?.type) ? f.type : 'text';
      const options = type === 'select' ? [...new Set((Array.isArray(f?.options) ? f.options : []).map((o) => clean(o, 60)).filter(Boolean))].slice(0, DEPOT_BOUNDS.options) : undefined;
      if (type === 'select' && !options.length) problems.push(`${name || id}, « ${label} » : ajoutez au moins un choix`);
      return { id: fid, label: label || fid, type, ...(options ? { options } : {}), ...(type === 'number' && clean(f?.unit, 12) ? { unit: clean(f.unit, 12) } : {}), required: f?.required === true };
    });
    return { id, name: name || id, active: c?.active !== false, fields };
  });
  // Bornes lues AVANT le contrôle strict : une valeur hors limites est refusée, jamais remplacée en silence.
  const limits = { max_files: bound('max_files'), max_file_mb: bound('max_file_mb'), retention_days: bound('retention_days') };
  if (strict && problems.length) {
    const err = new Error(`Réglages du dépôt à corriger : ${problems.slice(0, 4).join(' ; ')}.`);
    err.status = 400;
    throw err;
  }
  return {
    enabled: s.enabled === undefined ? DEPOT_DEFAULTS.enabled : s.enabled === true,
    ...limits,
    categories,
    qr_version: intIn(s.qr_version, [1, 1e6], 1),
  };
}

/**
 * Ce que le client a renseigné, réduit aux options CONNUES de la catégorie choisie (le reste
 * est ignoré). Les champs vides sont simplement absents : jamais d'erreur, sauf un champ que
 * l'administration a explicitement rendu obligatoire.
 */
export function cleanDepotOptions(config, categoryId, options = {}) {
  if (!categoryId) return { category: null, options: {}, missing: [] };
  const cat = config.categories.find((c) => c.id === categoryId && c.active);
  if (!cat) return { category: null, options: {}, missing: [], unknown: true };
  const out = {};
  const missing = [];
  for (const f of cat.fields) {
    const raw = options?.[f.id];
    let v = raw === undefined || raw === null ? '' : clean(raw, 200);
    if (f.type === 'select' && v && !f.options.includes(v)) v = '';
    if (f.type === 'number' && v) {
      const n = Number(String(v).replace(',', '.'));
      v = Number.isFinite(n) && n > 0 && n <= 1e6 ? String(Math.round(n * 100) / 100) : '';
    }
    if (v) out[f.id] = v;
    else if (f.required) missing.push(f.label);
  }
  return { category: { id: cat.id, name: cat.name }, options: out, missing };
}

/** Libellés lisibles des options (pour l'équipe), dans l'ordre de la catégorie. */
export function describeOptions(config, categoryId, options = {}) {
  const cat = config.categories.find((c) => c.id === categoryId);
  const fields = cat?.fields || [];
  const known = fields.filter((f) => options[f.id]).map((f) => [f.label, `${options[f.id]}${f.unit ? ` ${f.unit}` : ''}`]);
  const extra = Object.entries(options).filter(([k]) => !fields.some((f) => f.id === k)).map(([k, v]) => [k, v]);
  return [...known, ...extra];
}
