// Serveur local de test : site construit (dist/) + API, avec les en-têtes de sécurité de vercel.json.
//   node scripts/serve.mjs [port]
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiMiddleware } from './local-api.mjs';
import { loadEnv } from './lib/env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
loadEnv(root);
const DIST = process.env.DIST || join(root, 'dist');
const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const api = createApiMiddleware();

function applyHeaders(pathname, res) {
  for (const rule of vercel.headers) {
    const re = new RegExp('^' + rule.source.replace(/\(\.\*\)/g, '.*').replace(/:path\*/g, '.*') + '$');
    // Test local avec un faux stockage (http://127.0.0.1:…) : autorisé comme le vrai bucket.
    const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.B2_ENDPOINT || '') ? process.env.B2_ENDPOINT : null;
    if (re.test(pathname)) for (const h of rule.headers) res.setHeader(h.key, local && h.key === 'Content-Security-Policy' ? h.value.replaceAll('https://*.backblazeb2.com', `https://*.backblazeb2.com ${local}`) : h.value);
  }
}

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  applyHeaders(pathname, res);
  try {
    if (pathname.startsWith('/api/')) return await api(req, res, () => {});
    const file = normalize(join(DIST, pathname));
    const target = file.startsWith(DIST) && existsSync(file) && statSync(file).isFile() ? file : join(DIST, 'index.html');
    res.setHeader('Content-Type', TYPES[extname(target)] || 'application/octet-stream');
    res.end(readFileSync(target));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) { res.statusCode = 500; res.end('{}'); }
  }
}).listen(Number(process.argv[2]) || 8790, () => console.log('listening'));
