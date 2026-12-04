// /api/v1/depot — dépôt public de fichiers (sans compte), comme au siège.
//   GET                               réglages publics du formulaire (ouvert ?, limites, catégories)
//   GET ?cron=purge                   tâche quotidienne (Vercel Cron, secret) : conservation des fichiers
//   POST {action: 'start'}            session d'envoi (anti-abus)
//   POST {action: 'file', token, …}   autorisation d'envoi d'un fichier vers le bucket EMANANNEXE
//   POST {action: 'remove', token, id}  retrait d'un fichier avant l'envoi
//   POST {action: 'submit', token, …} création de la commande (référence renvoyée)
// La référence renvoyée ne donne accès à rien ; un fichier non soumis n'est visible de personne.
import { z } from 'zod';
import { handler, send, readJson, readQuery, HttpError } from '../_lib/http.js';
import { ipHash, assertCron, rateLimit } from '../_lib/security.js';
import { audit } from '../_lib/audit.js';
import * as depot from '../_lib/depot.js';

const Token = z.string().max(60);
const File = z.object({ filename: z.string().min(1).max(260), mime_type: z.string().max(120).optional().default(''), size: z.number().int().positive().max(1024 * 1024 * 1024) });
const Submit = z.object({
  token: Token,
  file_ids: z.array(z.string().uuid('Fichier invalide.')).min(1, 'Ajoutez au moins un fichier.').max(20),
  mode: z.enum(['rapide', 'detaille']).default('rapide'),
  category: z.string().max(60).nullable().optional(),
  options: z.record(z.string().max(60), z.union([z.string().max(200), z.number()])).optional().default({}),
  message: z.string().max(2000).optional().default(''),
  name: z.string().max(80).optional().default(''),
  phone: z.string().max(25).regex(/^[+0-9 ().-]*$/, 'Numéro de téléphone invalide.').optional().default(''),
});
const parse = (schema, v) => {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message || 'Données invalides.');
  return r.data;
};

export default handler({
  async GET(req, res) {
    const q = readQuery(req, { cron: z.enum(['purge']).optional() });
    if (q.cron) {
      assertCron(req);
      return send(res, 200, await depot.purgeExpired());
    }
    send(res, 200, { depot: await depot.publicConfig() });
  },
  async POST(req, res) {
    const b = await readJson(req);
    const ip = ipHash(req);
    if (b.action === 'start') return send(res, 201, await depot.start(ip, { website: String(b.website || '').slice(0, 200), elapsed_ms: Number(b.elapsed_ms) || 0 }));
    if (b.action === 'file') return send(res, 201, await depot.signFile(ip, b.token, parse(File, b)));
    if (b.action === 'remove') return send(res, 200, await depot.removeFile(ip, b.token, parse(z.string().uuid('Fichier invalide.'), b.id)));
    // Échec d'envoi vu par le navigateur du client (réseau ou stockage) : noté au journal pour
    // l'équipe, sans aucune donnée personnelle, et freiné (un robot ne remplit pas le journal).
    if (b.action === 'report') {
      const r = parse(z.object({ status: z.number().int().min(0).max(599), online: z.boolean() }), { status: Number(b.status) || 0, online: b.online === true });
      const logged = await rateLimit(`depot:report:${ip}`, 5, 60).then(() => true, () => false);
      if (logged) await audit({ kind: 'visiteur', label: 'Dépôt public' }, 'depot.upload_failed', { type: 'depot', id: 'envoi' }, { result: 'echec', data: r, ipHash: ip });
      return send(res, 200, { ok: true });
    }
    if (b.action === 'submit') return send(res, 200, await depot.submit(ip, b.token, parse(Submit, b)));
    throw new HttpError(400, 'Action inconnue.');
  },
});
