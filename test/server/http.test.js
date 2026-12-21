import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { createServer } from '../../server/http.js';

async function start(t, opts = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tro-http-'));
  await writeFile(join(root, 'a.md'), '- [ ] A #now\n');
  const vault = new Vault(root);
  await vault.load();
  const api = createApi({ vault, today: () => '2026-12-15' });
  const server = createServer({ api, vault, ...opts });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const { port } = server.address();
  const send = (method, path, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], data }));
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  return { port, send, vault };
}

test('API routes answer JSON', async (t) => {
  const { send } = await start(t);
  const r = await send('GET', '/api/view');
  assert.equal(r.status, 200);
  assert.match(r.type, /application\/json/);
  assert.equal(JSON.parse(r.data).sections[0].tasks[0].text, 'A');
  const s = await send('GET', '/api/view?view=all&q=a');
  assert.equal(JSON.parse(s.data).sections[0].tasks.length, 1);
});

test('writes need the x-tro header and a JSON body', async (t) => {
  const { send, vault } = await start(t);
  const task = vault.tasks()[0];
  const body = { id: task.id, raw: task.raw, action: 'top3' };
  assert.equal((await send('POST', '/api/act', { body })).status, 403);
  const ok = await send('POST', '/api/act', { body, headers: { 'x-tro': '1', 'content-type': 'application/json' } });
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.data).sections[0].id, 'top3');
});

test('requests for other hosts are refused (DNS rebinding)', async (t) => {
  const { send } = await start(t);
  assert.equal((await send('GET', '/api/view', { headers: { host: 'evil.example:80' } })).status, 403);
});

test('serves the web UI and the shared core modules, nothing outside', async (t) => {
  const { send } = await start(t);
  const index = await send('GET', '/');
  assert.equal(index.status, 200);
  assert.match(index.type, /text\/html/);
  const core = await send('GET', '/core/views.js');
  assert.match(core.type, /javascript/);
  assert.equal((await send('GET', '/core/../package.json')).status, 404);
  assert.equal((await send('GET', '/%2e%2e/package.json')).status, 404);
});

test('server-sent events announce vault changes', async (t) => {
  const { port, send, vault } = await start(t);
  const got = new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/events', headers: { host: `127.0.0.1:${port}` } }, (res) => {
      assert.match(res.headers['content-type'], /text\/event-stream/);
      let buf = '';
      res.on('data', (c) => {
        buf += c;
        if (buf.includes('event: change')) {
          req.destroy();
          resolve(true);
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
  await new Promise((r) => setTimeout(r, 50));
  const task = vault.tasks()[0];
  await send('POST', '/api/act', { body: { id: task.id, raw: task.raw, action: 'wf' }, headers: { 'x-tro': '1' } });
  assert.equal(await got, true);
});

test('with a secret, only requests that bring it in the cookie are answered: page, API and events', async (t) => {
  const { send } = await start(t, { secret: 's3cret' });
  for (const path of ['/', '/app.js', '/api/view', '/api/events']) {
    assert.equal((await send('GET', path)).status, 401, path);
    assert.equal((await send('GET', path, { headers: { cookie: 'tro=wrong!' } })).status, 401, path);
  }
  assert.equal((await send('GET', '/api/view', { headers: { cookie: 'a=b; tro=s3cret' } })).status, 200);
  assert.equal((await send('GET', '/', { headers: { cookie: 'tro=s3cret' } })).status, 200);
});
