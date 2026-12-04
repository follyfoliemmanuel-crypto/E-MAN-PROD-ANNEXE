// Faux Backblaze B2 (API S3) pour les tests : VÉRIFIE chaque signature SigV4 (implémentation
// indépendante de celle du site), l'expiration, les en-têtes signés, les droits de chaque clé,
// garde toutes les versions, et répond comme S3 (XML). Port en argument.
import http from 'node:http';
import { createHmac, createHash, randomBytes } from 'node:crypto';
const PORT = Number(process.argv[2] || 8799);
const BUCKET = process.env.MOCK_BUCKET || 'EMANANNEXE';
const KEYS = {
  'annexe-signer-id': { secret: 'annexe-signer-secret-test', caps: ['read', 'write'] },
  'annexe-manager-id': { secret: 'annexe-manager-secret-test', caps: ['list', 'read', 'delete'] },
};
const ORIGINS = process.env.MOCK_ORIGINS !== undefined ? process.env.MOCK_ORIGINS.split(',').filter(Boolean) : ['http://127.0.0.1:8797', 'https://annexe.emanprod.com'];
const store = new Map(); // key -> [{versionId, body, type, marker}]
const log = [];
let fail = null; // 'delete' : les suppressions échouent (panne simulée)
const h = (k, d) => createHmac('sha256', k).update(d).digest();
const hex = (d) => createHash('sha256').update(d).digest('hex');
const rfc3986 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

function verify(req, url) {
  const q = url.searchParams;
  if (q.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256') return ['AccessDenied', 'no signature'];
  const [id, day, region, service, term] = (q.get('X-Amz-Credential') || '').split('/');
  const k = KEYS[id];
  if (!k) return ['InvalidAccessKeyId', 'unknown key'];
  if (region !== 'us-east-005' || service !== 's3' || term !== 'aws4_request') return ['AccessDenied', 'bad scope'];
  const date = q.get('X-Amz-Date');
  const t = Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8), +date.slice(9, 11), +date.slice(11, 13), +date.slice(13, 15));
  const exp = Number(q.get('X-Amz-Expires'));
  if (!(exp > 0 && exp <= 604800) || Date.now() > t + exp * 1000 || t > Date.now() + 300000) return ['AccessDenied', 'expired'];
  const signed = (q.get('X-Amz-SignedHeaders') || '').split(';');
  if (!signed.includes('host')) return ['AccessDenied', 'host not signed'];
  const params = [...q.entries()].filter(([n]) => n !== 'X-Amz-Signature').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const cq = params.map(([n, v]) => `${rfc3986(n)}=${rfc3986(v)}`).join('&');
  const ch = signed.map((n) => `${n}:${String(req.headers[n] ?? '').trim()}\n`).join('');
  const creq = [req.method, url.pathname, cq, ch, signed.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const sts = ['AWS4-HMAC-SHA256', date, `${day}/${region}/${service}/aws4_request`, hex(creq)].join('\n');
  const key = h(h(h(h('AWS4' + k.secret, day), region), service), 'aws4_request');
  if (h(key, sts).toString('hex') !== q.get('X-Amz-Signature')) return ['SignatureDoesNotMatch', 'bad signature'];
  return [null, k, id];
}
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const err = (res, code, status, origin) => { res.writeHead(status, { 'content-type': 'application/xml', ...(origin ? { 'access-control-allow-origin': origin } : {}) }); res.end(`<?xml version="1.0"?><Error><Code>${code}</Code></Error>`); };

http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/__control') {
    const cmd = body.length ? JSON.parse(body) : {};
    if (cmd.reset) { store.clear(); log.length = 0; }
    if ('fail' in cmd) fail = cmd.fail;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ objects: Object.fromEntries([...store].map(([k, v]) => [k, v.map((x) => ({ versionId: x.versionId, marker: Boolean(x.marker), size: x.body?.length, type: x.type }))])), log }));
  }
  const origin = ORIGINS.includes(req.headers.origin) ? req.headers.origin : null;
  if (req.method === 'OPTIONS') {
    if (!origin) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, PUT, HEAD', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '3600' });
    return res.end();
  }
  const parts = url.pathname.split('/').slice(1);
  if (parts[0] !== BUCKET) return err(res, 'NoSuchBucket', 404, origin);
  const key = parts.slice(1).map(decodeURIComponent).join('/');
  const [code, k, id] = verify(req, url);
  log.push({ method: req.method, key, key_id: id || null, result: code || 'ok' });
  if (code) return err(res, code, 403, origin);
  const need = (cap) => k.caps.includes(cap);
  const q = url.searchParams;
  if (!key) {
    if (!need('list')) return err(res, 'AccessDenied', 403, origin);
    const prefix = q.get('prefix') || '';
    const keys = [...store.keys()].filter((x) => x.startsWith(prefix)).sort();
    if (q.has('versions')) {
      let out = '';
      for (const kk of keys) for (const v of [...store.get(kk)].reverse()) out += v.marker ? `<DeleteMarker><Key>${xmlEsc(kk)}</Key><VersionId>${v.versionId}</VersionId></DeleteMarker>` : `<Version><Key>${xmlEsc(kk)}</Key><VersionId>${v.versionId}</VersionId><Size>${v.body.length}</Size></Version>`;
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end(`<?xml version="1.0"?><ListVersionsResult><IsTruncated>false</IsTruncated>${out}</ListVersionsResult>`);
    }
    const live = keys.filter((kk) => !store.get(kk).at(-1).marker);
    res.writeHead(200, { 'content-type': 'application/xml' });
    return res.end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${live.map((kk) => `<Contents><Key>${xmlEsc(kk)}</Key><Size>${store.get(kk).at(-1).body.length}</Size><LastModified>2026-01-01T00:00:00Z</LastModified></Contents>`).join('')}</ListBucketResult>`);
  }
  const versions = store.get(key) || [];
  if (req.method === 'PUT') {
    if (!need('write')) return err(res, 'AccessDenied', 403, origin);
    const signed = (q.get('X-Amz-SignedHeaders') || '').split(';');
    if (signed.includes('content-length') && Number(req.headers['content-length']) !== body.length) return err(res, 'BadDigest', 400, origin);
    const v = { versionId: '4_z' + randomBytes(10).toString('hex'), body, type: req.headers['content-type'] || 'application/octet-stream' };
    store.set(key, [...versions, v]);
    res.writeHead(200, { 'x-amz-version-id': v.versionId, ...(origin ? { 'access-control-allow-origin': origin } : {}) });
    return res.end();
  }
  if (req.method === 'DELETE') {
    if (fail === 'delete') return err(res, 'InternalError', 500, origin);
    if (!need('delete')) return err(res, 'AccessDenied', 403, origin);
    const vid = q.get('versionId');
    if (vid) store.set(key, versions.filter((v) => v.versionId !== vid));
    else if (versions.length) store.set(key, [...versions, { versionId: '4_m' + randomBytes(10).toString('hex'), marker: true }]);
    if (store.get(key)?.length === 0) store.delete(key);
    res.writeHead(204); return res.end();
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (!need('read')) return err(res, 'AccessDenied', 403, origin);
    const vid = q.get('versionId');
    const v = vid ? versions.find((x) => x.versionId === vid) : versions.at(-1);
    if (!v || v.marker) return err(res, 'NoSuchKey', 404, origin);
    let data = v.body; let status = 200;
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    if (m) { data = data.subarray(+m[1], +m[2] + 1); status = 206; }
    res.writeHead(status, {
      'content-type': q.get('response-content-type') || v.type, 'content-length': req.method === 'HEAD' ? v.body.length : data.length, 'x-amz-version-id': v.versionId,
      ...(q.get('response-content-disposition') ? { 'content-disposition': q.get('response-content-disposition') } : {}),
      ...(origin ? { 'access-control-allow-origin': origin } : {}),
    });
    return res.end(req.method === 'HEAD' ? undefined : data);
  }
  err(res, 'MethodNotAllowed', 405, origin);
}).listen(PORT, '127.0.0.1', () => console.log('b2mock listening', PORT));
