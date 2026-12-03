// /api/v1/health — état du service.
//   GET                         public : { status, version } (aucun détail interne)
//   GET + Authorization: Bearer <CRON_SECRET>
//                               détail pour l'exploitation : configuration (sans aucune valeur),
//                               base joignable, schéma à jour, stockage et siège configurés ou non.
import { handler, send } from '../_lib/http.js';
import { checkConfig } from '../_lib/config.js';
import { one } from '../_lib/db.js';
import { safeEqual } from '../_lib/security.js';
import { VERSION, SCHEMA_VERSION } from '../_lib/version.js';

async function database() {
  try {
    const r = await one(`select max(version) as v from schema_migrations`);
    return { reachable: true, schema: r?.v || null, up_to_date: (r?.v || '') >= SCHEMA_VERSION };
  } catch {
    return { reachable: false, schema: null, up_to_date: false };
  }
}

export default handler({
  async GET(req, res) {
    const cfg = checkConfig();
    const db = await database();
    const healthy = cfg.ok && db.reachable && db.up_to_date;
    const headers = { 'Cache-Control': 'no-store' };
    const cron = process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 32 && safeEqual(req.headers.authorization || '', `Bearer ${process.env.CRON_SECRET}`);
    if (!cron) return send(res, healthy ? 200 : 503, { status: healthy ? 'ok' : 'indisponible', version: VERSION }, headers);
    send(res, healthy ? 200 : 503, {
      status: healthy ? 'ok' : 'indisponible',
      version: VERSION,
      config: { ok: cfg.ok, problems: cfg.problems, storage: cfg.storage, siege: cfg.siege },
      database: db,
    }, headers);
  },
});
