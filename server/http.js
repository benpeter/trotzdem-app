// Local HTTP surface for the API: JSON routes, server-sent change events, static web UI.
// Bound to loopback; writes need the x-tro header, which browsers can't send cross-origin
// without a CORS preflight this server never grants. With a secret (the Mac app makes one per launch),
// every request has to bring it in the tro cookie, so other programs and users on the Mac stay out.
import { createServer as createHttpServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { ending, whole } from './finish.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
};

// Resolves once it is on its way.
function json(res, status, body) {
  return new Promise((sent) => {
    if (res.destroyed) return sent();
    res.once('close', sent);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body), sent);
  });
}

// What only looks, or asks someone who may take long: nothing is lost when that ends half way.
const LOOKS = ['/api/view', '/api/suggest', '/api/github/check', '/api/reminders/harvest', '/api/update'];

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 256 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    throw Object.assign(new Error('invalid JSON'), { status: 400 });
  }
}

// Static files: / and the web UI from web/, shared modules from core/.
function staticPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const [base, rel] = decoded.startsWith('/core/') ? ['core', decoded.slice(6)] : ['web', decoded === '/' ? 'index.html' : decoded.slice(1)];
  const dir = join(ROOT, base);
  const file = normalize(join(dir, rel));
  return file.startsWith(dir + sep) ? file : null;
}

function hasSecret(req, secret) {
  const given = Buffer.from((req.headers.cookie ?? '').match(/(?:^|;\s*)tro=([^;]*)/)?.[1] ?? '');
  const wanted = Buffer.from(secret);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

export function createServer({ api, vault, secret = null }) {
  const clients = new Set();
  let pending = null;
  vault.on('change', () => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      for (const res of clients) res.write('event: change\ndata: {}\n\n');
    }, 30);
  });
  const keepalive = setInterval(() => {
    for (const res of clients) res.write(': keepalive\n\n');
  }, 25_000);
  keepalive.unref();

  const server = createHttpServer(async (req, res) => {
    const port = server.address().port;
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) {
      json(res, 403, { error: 'forbidden host' });
      return;
    }
    if (secret && !hasSecret(req, secret)) {
      json(res, 401, { error: 'this gateway belongs to the Trotzdem app' });
      return;
    }
    const url = new URL(req.url, `http://${req.headers.host}`);
    try {
      if (url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write('event: hello\ndata: {}\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.headers['x-tro'] !== '1') {
          json(res, 403, { error: 'missing x-tro header' });
          return;
        }
        const body = req.method === 'GET' ? null : await readBody(req);
        const answer = async () => {
          const out = await api.handle({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body })
            .catch((e) => ({ status: e.status ?? 500, body: { error: e.message } }));
          await json(res, out.status, out.body);
        };
        if (req.method === 'GET' || LOOKS.includes(url.pathname)) await answer();
        else if (ending()) json(res, 503, { error: 'Trotzdem is closing. Nothing was changed.' });
        else await whole(answer);
        return;
      }
      const file = req.method === 'GET' && staticPath(url.pathname);
      if (!file) {
        json(res, 404, { error: 'not found' });
        return;
      }
      const data = await readFile(file).catch(() => null);
      if (!data) {
        json(res, 404, { error: 'not found' });
        return;
      }
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    } catch (e) {
      json(res, e.status ?? 500, { error: e.message });
    }
  });
  server.on('close', () => clearInterval(keepalive));
  return server;
}
