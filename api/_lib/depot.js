// Dépôt public de fichiers de l'ANNEXE (QR code ou lien /depot), repris du siège :
// le client envoie ses documents SANS compte ; une commande « QR » est créée dans les commandes
// de l'annexe. Base, stockage (bucket EMANANNEXE) et API : ceux de l'annexe uniquement.
//
// Parcours (trois appels, tous contrôlés côté serveur) :
//   1. start  : session d'envoi (jeton secret), limites anti-abus par connexion ;
//   2. file   : autorisation d'envoi signée pour UN fichier (format, taille, nombre) ;
//      le navigateur envoie le fichier directement au bucket privé ;
//   3. submit : vérification complète de chaque fichier (taille, format réel, contenu), création
//      de la commande, rattachement des fichiers. Rejouable sans doublon.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { query, one } from './db.js';
import { HttpError, logError } from './http.js';
import { audit, SYSTEM } from './audit.js';
import { rateLimit } from './security.js';
import { storage } from './storage.js';
import { integrity, scanContent } from './scan.js';
import { normalizeDepot, cleanDepotOptions, describeOptions, DEPOT_FORMATS, PUBLIC_SITE, DEPOT_PATH } from '../../src/content/depot.js';

const MB = 1024 * 1024;
const HARD_MAX = 25 * MB;
const SESSION_HOURS = 3;
const sha = (v) => createHash('sha256').update(v).digest('hex');
export const GUEST = Object.freeze({ kind: 'visiteur', id: null, label: 'Dépôt public' });

// --- Formats (mêmes règles que le siège) ----------------------------------------------------
const startsWith = (buf, bytes) => bytes.every((b, i) => buf[i] === b);
const ascii = (buf, offset, text) => buf.subarray(offset, offset + text.length).toString('latin1') === text;
const ZIP = [0x50, 0x4b, 0x03, 0x04];
export const FORMATS = {
  jpg: { mime: 'image/jpeg', ext: ['jpg', 'jpeg'], aliases: ['image/jpeg', 'image/pjpeg'], check: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  png: { mime: 'image/png', ext: ['png'], aliases: ['image/png'], check: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  webp: { mime: 'image/webp', ext: ['webp'], aliases: ['image/webp'], check: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
  pdf: { mime: 'application/pdf', ext: ['pdf'], aliases: ['application/pdf'], check: (b) => ascii(b, 0, '%PDF-') },
  ai: { mime: 'application/postscript', ext: ['ai'], aliases: ['application/postscript', 'application/illustrator', 'application/pdf'], check: (b) => ascii(b, 0, '%PDF-') || ascii(b, 0, '%!PS') },
  eps: { mime: 'application/postscript', ext: ['eps'], aliases: ['application/postscript', 'application/eps', 'image/x-eps'], check: (b) => ascii(b, 0, '%!PS') || startsWith(b, [0xc5, 0xd0, 0xd3, 0xc6]) },
  psd: { mime: 'image/vnd.adobe.photoshop', ext: ['psd'], aliases: ['image/vnd.adobe.photoshop', 'application/x-photoshop', 'image/x-photoshop', 'application/photoshop'], check: (b) => ascii(b, 0, '8BPS') },
  cdr: { mime: 'application/vnd.corel-draw', ext: ['cdr'], aliases: ['application/vnd.corel-draw', 'application/x-cdr', 'application/cdr', 'image/x-cdr', 'application/coreldraw'], check: (b) => (ascii(b, 0, 'RIFF') && ascii(b, 8, 'CDR')) || startsWith(b, ZIP) },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: ['docx'], aliases: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], check: (b) => startsWith(b, ZIP) },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: ['xlsx'], aliases: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], check: (b) => startsWith(b, ZIP) },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: ['pptx'], aliases: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'], check: (b) => startsWith(b, ZIP) },
};
const keyOfMime = (name, mime) => Object.keys(FORMATS).find((k) => FORMATS[k].mime === mime && FORMATS[k].ext.includes((name.match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase()));

/** Nom affiché : sans chemin ni caractère de contrôle. Jamais utilisé dans le stockage. */
export function cleanName(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!base) throw new HttpError(400, 'Nom de fichier manquant.');
  return base.slice(-200);
}
/** Format reconnu par l'extension, puis type annoncé par le navigateur vérifié. */
export function formatOf(filename, declaredMime) {
  const ext = (filename.match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase();
  const key = DEPOT_FORMATS.find((f) => FORMATS[f].ext.includes(ext));
  if (!key) throw new HttpError(415, `Format non accepté (.${ext || '?'}). Formats acceptés : ${DEPOT_FORMATS.flatMap((f) => FORMATS[f].ext).join(', ')}.`);
  const mime = String(declaredMime || '').toLowerCase().split(';')[0].trim();
  if (mime && mime !== 'application/octet-stream' && !FORMATS[key].aliases.includes(mime)) throw new HttpError(415, `Le type annoncé (${mime}) ne correspond pas à un fichier .${ext}.`);
  return { key, ext, mime: FORMATS[key].mime };
}
/** Ligne de la table files → objet du fournisseur de stockage. */
export const storeRow = (f) => ({ storage_key: f.object_key, storage_version: f.version_id, mime_type: f.mime_type });

// --- Réglages ----------------------------------------------------------------------------------
export async function depotConfig() {
  const row = await one('select value from depot_settings where id = 1');
  const r = await one('select coalesce(qr_days, default_days) as days from retention_settings where id = 1');
  return { ...normalizeDepot(row?.value || {}), retention_days: Math.min(Math.max(r?.days || 7, 1), 90) };
}
/** Ce que voit le formulaire public : jamais d'information interne. */
export async function publicConfig() {
  const c = await depotConfig();
  return { enabled: c.enabled, max_files: c.max_files, max_file_mb: c.max_file_mb, formats: DEPOT_FORMATS, categories: c.categories.filter((x) => x.active).map(({ active: _a, ...x }) => x) };
}
export async function adminConfig() {
  const c = await depotConfig();
  const [{ n }] = await query(`select count(*)::int as n from orders where kind = 'qr' and status = 'recue' and deleted_at is null`);
  const [{ f }] = await query(`select count(*)::int as f from audit_log where action = 'depot.upload_failed' and at > now() - interval '24 hours'`);
  return { ...c, url: `${PUBLIC_SITE}${DEPOT_PATH}`, new_count: n, storage_ready: await storageReady(), upload_failures_24h: f };
}
async function storageReady() { try { storage(); return true; } catch { return false; } }
export async function saveConfig(actor, input, ip) {
  const before = await depotConfig();
  let next;
  try {
    next = normalizeDepot({ ...before, ...input, qr_version: input.regenerate_qr ? before.qr_version + 1 : before.qr_version }, { strict: true });
  } catch (err) {
    throw new HttpError(err.status || 400, err.message);
  }
  const days = Number.isInteger(Number(input.retention_days)) && Number(input.retention_days) >= 1 && Number(input.retention_days) <= 90 ? Number(input.retention_days) : null;
  if (input.retention_days !== undefined && days === null) throw new HttpError(400, 'Réglages du dépôt à corriger : retention_days : valeur entre 1 et 90.');
  const { retention_days: _r, ...value } = next;
  await query('update depot_settings set value = $1::jsonb, updated_at = now(), updated_by_label = $2 where id = 1 returning id', [JSON.stringify(value), actor.label]);
  if (days) await query('update retention_settings set qr_days = $1, updated_at = now(), updated_by_label = $2 where id = 1 returning id', [days, actor.label]);
  const changed = ['enabled', 'max_files', 'max_file_mb', 'qr_version'].filter((k) => before[k] !== next[k]);
  if (days && days !== before.retention_days) changed.push('retention_days');
  if (JSON.stringify(before.categories) !== JSON.stringify(next.categories)) changed.push('categories');
  await audit(actor, 'depot.settings_updated', { type: 'depot', id: 'reglages' }, { data: { changed, enabled: next.enabled }, ipHash: ip });
  return adminConfig();
}

// --- Parcours du client ------------------------------------------------------------------------
async function sessionOf(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(401, 'Session d’envoi expirée. Rechargez la page et réessayez.');
  const s = await one(`select id, claimed_at, order_id, submitted_at from deposit_sessions where token_hash = $1 and created_at > now() - make_interval(hours => $2)`, [sha(token), SESSION_HOURS]);
  if (!s) throw new HttpError(401, 'Session d’envoi expirée. Rechargez la page et réessayez : vos fichiers sont à sélectionner de nouveau.');
  return s;
}

/** 1. Ouverture d'une session d'envoi : champ piège, délai minimal, limites par connexion. */
export async function start(ip, { website = '', elapsed_ms: elapsed = 0 } = {}) {
  const c = await depotConfig();
  if (!c.enabled) throw new HttpError(503, 'Le dépôt de fichiers est momentanément fermé. Présentez-vous à l’annexe ou écrivez-nous sur WhatsApp.');
  storage();
  if (String(website).trim() || !(Number(elapsed) >= 800)) {
    await rateLimit(`depot:bot:${ip}`, 20, 60, 'Envoi refusé. Réessayez plus tard.');
    const logged = await rateLimit(`depot:botlog:${ip}`, 3, 60).then(() => true, () => false);
    if (logged) await audit(GUEST, 'security.depot_blocked', { type: 'depot', id: 'start' }, { result: 'refuse', data: { reason: String(website).trim() ? 'champ piège' : 'trop rapide' }, ipHash: ip });
    throw new HttpError(400, 'Envoi refusé. Rechargez la page et réessayez.');
  }
  await rateLimit(`depot:start:${ip}`, 12, 60, 'Trop d’envois depuis cette connexion. Réessayez dans une heure ou présentez-vous à l’annexe.');
  await rateLimit(`depot:day:${ip}`, 40, 24 * 60, 'Limite d’envois atteinte pour aujourd’hui. Présentez-vous à l’annexe.');
  await rateLimit('depot:global', 1500, 24 * 60, 'Le service de dépôt est très sollicité. Réessayez plus tard ou présentez-vous à l’annexe.');
  const token = randomBytes(32).toString('base64url');
  await query('insert into deposit_sessions (token_hash, ip_hash) values ($1, $2) returning id', [sha(token), ip]);
  return { token, max_files: c.max_files, max_file_mb: c.max_file_mb, expires_in_hours: SESSION_HOURS };
}

/** 2. Autorisation d'envoi d'UN fichier, directement vers le bucket (adresse signée 5 min). */
export async function signFile(ip, token, { filename, mime_type: declared, size }) {
  const s = await sessionOf(token);
  if (s.order_id) throw new HttpError(409, 'Cette demande est déjà envoyée. Rechargez la page pour un nouvel envoi.');
  const c = await depotConfig();
  if (!c.enabled) throw new HttpError(503, 'Le dépôt de fichiers est momentanément fermé.');
  const [{ n }] = await query(`select count(*)::int as n from files where deposit_session_id = $1 and upload_state <> 'rejete'`, [s.id]);
  if (n >= c.max_files) throw new HttpError(409, `${c.max_files} fichier(s) au maximum par envoi. Retirez-en un ou faites un deuxième envoi.`);
  await rateLimit(`depot:file:${ip}`, 120, 60, 'Trop de fichiers envoyés depuis cette connexion. Réessayez dans une heure.');
  const name = cleanName(filename);
  const format = formatOf(name, declared);
  if (!Number.isInteger(size) || size <= 0) throw new HttpError(400, 'Taille du fichier invalide.');
  const max = Math.min(c.max_file_mb * MB, HARD_MAX);
  if (size > max) throw new HttpError(413, `« ${name} » est trop volumineux : ${Math.round((max / MB) * 10) / 10} Mo maximum par fichier. Pour un fichier plus lourd, apportez-le sur clé USB ou envoyez-le sur WhatsApp.`);
  const store = storage();
  const id = randomUUID();
  const now = new Date();
  const key = `depots/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}`;
  const prepared = store.prepareUpload({ key, contentType: format.mime, size });
  await query(`insert into files (id, deposit_session_id, object_key, original_name, mime_type, size_bytes) values ($1, $2, $3, $4, $5, $6) returning id`,
    [id, s.id, key, name, format.mime, size]);
  return { file_id: id, max_bytes: max, upload: prepared.upload };
}

export async function removeFile(ip, token, fileId) {
  await rateLimit(`depot:remove:${ip}`, 120, 60, 'Trop de demandes depuis cette connexion. Réessayez dans une heure.');
  const s = await sessionOf(token);
  if (s.order_id) throw new HttpError(409, 'Cette demande est déjà envoyée.');
  const f = await one('select * from files where id = $1 and deposit_session_id = $2 and order_id is null', [fileId, s.id]);
  if (!f) throw new HttpError(404, 'Fichier introuvable.');
  await storage().remove(storeRow(f));
  await query('delete from files where id = $1 returning id', [f.id]);
  return { ok: true };
}

/** Contrôle du fichier réellement reçu ; refus = fichier effacé du bucket. */
async function verify(f) {
  if (f.upload_state === 'valide') return;
  if (f.upload_state === 'rejete') throw new HttpError(409, 'Ce fichier a été refusé.');
  const store = storage();
  const row = storeRow(f);
  const stat = await store.inspect(row, 64);
  if (!stat) throw new HttpError(409, 'Le fichier n’a pas encore été reçu. Réessayez l’envoi.');
  const key = keyOfMime(f.original_name, f.mime_type);
  const ext = f.original_name.split('.').pop().toLowerCase();
  let problem = Number(stat.size) !== Number(f.size_bytes) ? 'la taille reçue ne correspond pas' : null;
  if (!problem && String(stat.contentType || '').split(';')[0] !== f.mime_type) problem = 'il n’a pas été enregistré comme prévu';
  if (!problem && !FORMATS[key]?.check(stat.head)) problem = `son contenu n’est pas un vrai fichier .${ext}`;
  let threat = null;
  if (!problem) {
    const data = await store.read({ ...row, storage_version: stat.version });
    if (!data) problem = 'il n’a pas pu être relu pour vérification';
    else if (data.length < 16 || integrity(data, key)) problem = `${data.length < 16 ? 'fichier trop court pour être valide' : integrity(data, key)} — renvoyez le fichier d’origine`;
    else if ((threat = scanContent(data, key))) problem = threat;
    else f.sha256 = createHash('sha256').update(data).digest('hex');
  }
  if (problem) {
    await store.remove(row).catch((err) => logError('depot.reject_remove', err));
    await query(`update files set upload_state = 'rejete' where id = $1 returning id`, [f.id]);
    await audit(GUEST, threat ? 'security.upload_blocked' : 'file.rejected', { type: 'file', id: f.id }, { result: 'refuse', data: { reason: problem, name: f.original_name } });
    if (threat) throw new HttpError(422, `Fichier refusé : ${threat}. Pour votre sécurité et la nôtre, envoyez plutôt un PDF ou une image simple, ou contactez-nous sur WhatsApp.`);
    throw new HttpError(422, `Fichier refusé : ${problem}.`);
  }
  await query(`update files set upload_state = 'valide', validated_at = now(), version_id = $2, sha256 = $3 where id = $1 returning id`, [f.id, stat.version, f.sha256 || null]);
}

/**
 * 3. Envoi de la demande. Rien n'est confirmé tant que la commande n'est pas créée et que TOUS
 * ses fichiers ne sont pas vérifiés et rattachés. Rejouable : même référence, aucun doublon.
 */
export async function submit(ip, token, input) {
  const s = await sessionOf(token);
  if (s.order_id) return referenceOf(s.order_id);
  const c = await depotConfig();
  if (!c.enabled) throw new HttpError(503, 'Le dépôt de fichiers est momentanément fermé.');
  const ids = [...new Set(input.file_ids)];
  if (!ids.length) throw new HttpError(400, 'Ajoutez au moins un fichier.');
  if (ids.length > c.max_files) throw new HttpError(400, `${c.max_files} fichier(s) au maximum par envoi.`);
  const rows = await query('select * from files where deposit_session_id = $1 and id = any($2::uuid[]) and order_id is null', [s.id, ids]);
  if (rows.length !== ids.length) throw new HttpError(409, 'Un fichier de la liste n’a pas été reçu. Retirez-le et ajoutez-le de nouveau.');
  if (rows.some((r) => r.upload_state === 'rejete')) throw new HttpError(422, 'Un fichier de la liste a été refusé. Retirez-le de la liste avant d’envoyer.');
  const detailed = input.mode === 'detaille';
  const picked = detailed ? cleanDepotOptions(c, input.category, input.options) : { category: null, options: {}, missing: [] };
  if (detailed && input.category && picked.unknown) throw new HttpError(400, 'Cette catégorie n’est plus proposée. Choisissez-en une autre ou utilisez l’envoi rapide.');
  if (picked.missing.length) throw new HttpError(400, `À renseigner : ${picked.missing.join(', ')}.`);
  // Un seul envoi à la fois pour cette session (double clic, deux onglets).
  const claim = await one(`update deposit_sessions set claimed_at = now() where id = $1 and order_id is null and (claimed_at is null or claimed_at < now() - interval '3 minutes') returning id`, [s.id]);
  if (!claim) {
    const again = await one('select order_id from deposit_sessions where id = $1', [s.id]);
    if (again?.order_id) return referenceOf(again.order_id);
    throw new HttpError(409, 'Envoi déjà en cours : patientez quelques secondes.');
  }
  try {
    for (const r of rows) {
      try { await verify(r); } catch (err) {
        throw new HttpError(err.status || 422, `« ${r.original_name} » : ${err.message}`.slice(0, 400));
      }
    }
    const name = (input.name || '').trim();
    const phone = (input.phone || '').trim();
    const message = (input.message || '').trim();
    const details = {
      mode: detailed ? 'detaille' : 'rapide', message: message || null, category: picked.category, options: picked.options,
      options_labels: picked.category ? describeOptions(c, picked.category.id, picked.options) : [],
      contact: { name: name || null, phone: phone || null }, received_at: new Date().toISOString(), files: ids.length,
    };
    const dep = name || phone ? await one('insert into depositors (full_name, phone) values ($1, $2) returning id', [name || 'Client (dépôt)', phone || null]) : null;
    const title = (picked.category ? `${picked.category.name} — ` : '') + (message ? message.replace(/\s+/g, ' ').slice(0, 100) : `${ids.length} fichier${ids.length > 1 ? 's' : ''} déposé${ids.length > 1 ? 's' : ''}`);
    const o = await one(`insert into orders (kind, channel, title, message, depositor_id, request_details) values ('qr', 'qr', $1, $2, $3, $4::jsonb) returning id, reference`,
      [title.slice(0, 160).padEnd(2, '.'), message || null, dep?.id || null, JSON.stringify(details)]);
    const attached = await query(`update files set order_id = $1 where deposit_session_id = $2 and id = any($3::uuid[]) and upload_state = 'valide' and order_id is null returning id`, [o.id, s.id, ids]);
    if (attached.length !== ids.length) {
      await query('update files set order_id = null where order_id = $1 returning id', [o.id]);
      await query('delete from orders where id = $1 returning id', [o.id]);
      throw new HttpError(500, 'Vos fichiers n’ont pas pu être enregistrés. Réessayez l’envoi.');
    }
    await query('update deposit_sessions set order_id = $2, submitted_at = now() where id = $1 returning id', [s.id, o.id]);
    await query(`insert into order_status_history (order_id, from_status, to_status, actor_kind, actor_label, note) values ($1, null, 'recue', 'visiteur', 'Dépôt public', $2)`,
      [o.id, `Dépôt par QR code / lien : ${ids.length} fichier(s)`]);
    await audit(GUEST, 'order.created', { type: 'order', id: o.reference }, { data: { channel: 'qr', files: ids.length, mode: details.mode, category: picked.category?.name || null }, ipHash: ip });
    return { reference: o.reference, files: ids.length };
  } catch (err) {
    await query('update deposit_sessions set claimed_at = null where id = $1 and order_id is null returning id', [s.id]);
    throw err;
  }
}
async function referenceOf(orderId) {
  const o = await one('select reference, (select count(*)::int from files where order_id = o.id) as files from orders o where id = $1', [orderId]);
  return { reference: o.reference, files: o.files, already: true };
}

// --- Équipe : lien de lecture temporaire ------------------------------------------------------
export async function fileLink(fileId, { inline = false } = {}) {
  const f = await one(`select f.*, o.deleted_at as order_deleted from files f join orders o on o.id = f.order_id where f.id = $1`, [fileId]);
  if (!f || f.order_deleted || f.upload_state !== 'valide') throw new HttpError(404, 'Fichier introuvable.');
  if (f.deleted_at) throw new HttpError(410, 'Ce fichier a été effacé (fin de la durée de conservation).');
  return { url: storage().downloadUrl(storeRow(f), { filename: f.original_name, inline }), name: f.original_name, mime_type: f.mime_type, size_bytes: Number(f.size_bytes) };
}

// --- Conservation (tâche quotidienne) -------------------------------------------------------
/**
 * Fichiers des commandes clôturées ou annulées effacés du bucket (toutes versions) après la durée
 * de conservation. Jamais une commande en cours. La commande et son historique sont gardés.
 * Panne du stockage : la commande est rendue et retentée au passage suivant.
 */
export async function purgeExpired() {
  const due = await query(`select id, reference from orders where retention_until is not null and retention_until <= now() and files_purged_at is null
                             and not retention_hold and status in ('cloturee', 'annulee') order by retention_until limit 100`);
  let orders = 0; let files = 0; let failed = 0;
  const store = due.length ? storage() : null;
  for (const o of due) {
    const taken = await one(`update orders set files_purged_at = now() where id = $1 and files_purged_at is null and status in ('cloturee', 'annulee') returning id`, [o.id]);
    if (!taken) continue;
    const list = await query(`select * from files where order_id = $1 and deleted_at is null`, [o.id]);
    const removed = []; const errors = [];
    for (const f of list) {
      try {
        if (f.upload_state !== 'rejete') await store.remove(storeRow(f));
        await query(`update files set deleted_at = now(), deletion_state = 'purge', retention_state = 'expire' where id = $1 returning id`, [f.id]);
        removed.push(f.original_name);
      } catch (err) {
        logError('depot.purge', err, { order: o.reference });
        await query(`update files set deletion_state = 'echec' where id = $1 returning id`, [f.id]);
        errors.push(f.original_name);
      }
    }
    if (errors.length) await query('update orders set files_purged_at = null, files_state = $2 where id = $1 returning id', [o.id, removed.length ? 'partiels' : 'disponibles']);
    else await query(`update orders set files_state = 'expires' where id = $1 returning id`, [o.id]);
    if (list.length) await audit(SYSTEM, 'order.files_purged', { type: 'order', id: o.reference }, { result: errors.length ? 'echec' : 'ok', data: { removed: removed.length, failed: errors.length } });
    orders += 1; files += removed.length; failed += errors.length;
  }
  // Envois abandonnés (jamais rattachés à une commande) : effacés après 24 h.
  const stale = await query(`select * from files where order_id is null and uploaded_at < now() - interval '24 hours' limit 200`);
  let abandoned = 0;
  for (const f of stale) {
    try {
      if (f.upload_state !== 'rejete') await storage().remove(storeRow(f));
      await query('delete from files where id = $1 and order_id is null returning id', [f.id]);
      abandoned += 1;
    } catch (err) { logError('depot.abandoned', err); }
  }
  await query(`delete from deposit_sessions where order_id is null and created_at < now() - interval '7 days'
                 and not exists (select 1 from files f where f.deposit_session_id = deposit_sessions.id) returning id`);
  return { orders, files, failed, abandoned };
}
