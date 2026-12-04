// Configuration de l'annexe, lue UNE fois et validée par Zod.
// - Une variable obligatoire absente ou mal formée arrête la requête avec un message clair
//   (jamais la valeur elle-même dans le message ou les journaux).
// - Le stockage et la liaison avec le siège peuvent être ajoutés plus tard : tant qu'ils ne sont
//   pas configurés, les fonctions correspondantes restent fermées (jamais de repli sur un autre compte).
import { z } from 'zod';
import { siegeConfig } from './siege.js';

const secret = (name) => z.string({ required_error: `${name} manquante.` })
  .min(32, `${name} : 32 caractères au moins.`)
  .refine((v) => new Set(v).size >= 10, `${name} : valeur trop peu variée.`);

const optional = z.string().trim().optional().transform((v) => (v ? v : undefined));

const CoreSchema = z.object({
  DATABASE_URL: z.string({ required_error: 'DATABASE_URL manquante.' })
    .regex(/^postgres(ql)?:\/\//, 'DATABASE_URL : chaîne PostgreSQL attendue.'),
  SITE_URL: z.string().url('SITE_URL : adresse complète attendue (https://…).').optional(),
  ENCRYPTION_KEY: secret('ENCRYPTION_KEY'),
  IP_HASH_SALT: secret('IP_HASH_SALT'),
  CRON_SECRET: secret('CRON_SECRET'),
});

const StorageSchema = z.object({
  B2_ENDPOINT: z.string().url('B2_ENDPOINT : adresse attendue (https://s3.<région>.backblazeb2.com).')
    .refine((v) => /^https:\/\//.test(v) || !process.env.VERCEL, 'B2_ENDPOINT : https obligatoire en ligne.'),
  B2_REGION: z.string().regex(/^[a-z0-9-]{3,30}$/, 'B2_REGION invalide.'),
  B2_BUCKET: z.string().regex(/^[A-Za-z0-9-]{6,63}$/, 'B2_BUCKET invalide.'),
  B2_SIGNER_KEY_ID: z.string().min(10),
  B2_SIGNER_KEY: z.string().min(20),
  B2_MANAGER_KEY_ID: z.string().min(10),
  B2_MANAGER_KEY: z.string().min(20),
});

const STORAGE_KEYS = Object.keys(StorageSchema.shape);

/** Liste des problèmes de configuration, sans aucune valeur secrète. */
export function checkConfig(env = process.env) {
  const problems = [];
  const core = CoreSchema.safeParse(env);
  if (!core.success) problems.push(...core.error.issues.map((i) => i.message));
  for (const [a, b] of [['ENCRYPTION_KEY', 'IP_HASH_SALT'], ['ENCRYPTION_KEY', 'CRON_SECRET'], ['IP_HASH_SALT', 'CRON_SECRET']]) {
    if (env[a] && env[a] === env[b]) problems.push(`${a} et ${b} doivent être différentes.`);
  }
  if (env.SITE_URL && env.VERCEL_ENV === 'production' && !/^https:\/\//.test(env.SITE_URL)) problems.push('SITE_URL : https obligatoire en production.');
  for (const k of Object.keys(env)) {
    if (/^VITE_/.test(k) && /(KEY|SECRET|PASSWORD|TOKEN|DATABASE)/.test(k)) problems.push(`${k} : un secret ne doit jamais commencer par VITE_ (il serait visible dans le navigateur).`);
  }
  const present = STORAGE_KEYS.filter((k) => optional.parse(env[k]));
  let storage = 'non_configure';
  if (present.length === STORAGE_KEYS.length) {
    const s = StorageSchema.safeParse(env);
    if (s.success) {
      storage = 'configure';
      if (env.B2_SIGNER_KEY_ID === env.B2_MANAGER_KEY_ID) problems.push('Stockage : la clé « signature » et la clé « gestion » doivent être deux clés distinctes.');
    } else {
      storage = 'invalide';
      problems.push(...s.error.issues.map((i) => i.message));
    }
  } else if (present.length) {
    storage = 'incomplet';
    problems.push(`Stockage incomplet : manque ${STORAGE_KEYS.filter((k) => !present.includes(k)).join(', ')}.`);
  }
  let siege = 'non_configure';
  const sc = siegeConfig(env);
  if (sc?.error) { siege = 'invalide'; problems.push(`Liaison siège : ${sc.error}`); }
  else if (sc) {
    siege = 'configure';
    if (!/^[a-z0-9-]{3,40}$/.test(sc.keyId)) { siege = 'invalide'; problems.push('SIEGE_KEY_ID : lettres minuscules, chiffres et tirets.'); }
    if (/PRIVATE/.test(String(env.SIEGE_PUBLIC_KEY))) { siege = 'invalide'; problems.push('SIEGE_PUBLIC_KEY contient une clé PRIVÉE : retirez-la immédiatement et générez une nouvelle paire au siège.'); }
  }
  return { ok: problems.length === 0, problems, storage, siege };
}

let cached = null;
/** Configuration validée (exception claire si une variable obligatoire manque). */
export function config() {
  if (cached) return cached;
  const r = checkConfig();
  if (!r.ok) {
    const err = new Error(`Configuration incomplète : ${r.problems.join(' ')}`);
    err.config = r;
    throw err;
  }
  cached = Object.freeze({
    siteUrl: process.env.SITE_URL?.replace(/\/$/, ''),
    encryptionKey: process.env.ENCRYPTION_KEY,
    ipSalt: process.env.IP_HASH_SALT,
    cronSecret: process.env.CRON_SECRET,
    storage: r.storage === 'configure' ? Object.freeze({
      endpoint: process.env.B2_ENDPOINT.replace(/\/$/, ''),
      region: process.env.B2_REGION,
      bucket: process.env.B2_BUCKET,
    }) : null,
    siegeConfigured: r.siege === 'configure',
  });
  return cached;
}

/** Tests uniquement : oublie la configuration lue. */
export function __resetConfigForTests() { cached = null; }
