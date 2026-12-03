// Routage local des fonctions /api, identique à Vercel : un fichier = une route, dossiers compris
// (api/v1/health.js → /api/v1/health). Les dossiers et fichiers commençant par « _ » ne sont pas servis.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_DIR = fileURLToPath(new URL('../api/', import.meta.url));
function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    if (f.startsWith('_')) return [];
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : f.endsWith('.js') ? [p] : [];
  });
}
export const ROUTES = walk(API_DIR).map((p) => {
  const rel = relative(API_DIR, p).replace(/\\/g, '/').replace(/\.js$/, '');
  return [new RegExp(`^/api/${rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?$`), p];
});

/** @param {(file: string) => Promise<any>} load  chargement d'un module de route */
export function createApiMiddleware(load = (f) => import(f)) {
  return async (req, res, next) => {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return next();
    const route = ROUTES.find(([re]) => re.test(url.pathname));
    if (!route) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: 'Route API inconnue.' }));
    }
    req.query = Object.fromEntries(url.searchParams);
    const mod = await load(route[1]);
    return mod.default(req, res);
  };
}
