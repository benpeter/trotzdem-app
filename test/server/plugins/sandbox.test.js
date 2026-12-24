// What a plugin can do to this Mac: nothing (server/plugins/run.js), and where it can ask (broker.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { runPlugin } from '../../../server/plugins/run.js';
import { createBroker } from '../../../server/plugins/broker.js';

const mac = { skip: process.platform !== 'darwin' };
const go = (code, more = {}) => runPlugin({ code, call: 'news', request: async () => ({ status: 200, headers: {}, body: '{"a":1}' }), ...more });

test('it answers, and asks through Trotzdem', mac, async () => {
  assert.deepEqual(await go('export const news = async ({ request, settings }) => ({ got: (await request("https://x.example")).json(), settings })', { context: { settings: { a: true } } }), { got: { a: 1 }, settings: { a: true } });
  assert.equal(await go('export const other = 1'), undefined);
  await assert.rejects(go('export const news = async () => { throw new Error("no luck") }'), /no luck/);
  await assert.rejects(go('export const news = (', {}), /./);
});

test('no files, network, programs, other processes or environment', mac, async (t) => {
  const listener = createServer((q, r) => r.end('in'));
  await new Promise((done) => listener.listen(0, '127.0.0.1', done));
  t.after(() => listener.close());
  const file = join(await mkdtemp(join(tmpdir(), 'tro-out-')), 'x');
  const tries = {
    'read a file': "(await import('node:fs')).readFileSync('/etc/hosts')",
    'read the home folder': `(await import('node:fs')).readdirSync(${JSON.stringify(homedir())})`,
    'write a file': `(await import('node:fs')).writeFileSync(${JSON.stringify(file)}, 'x')`,
    'start a program': "(await import('node:child_process')).execFileSync('/bin/echo')",
    'start a thread': "new (await import('node:worker_threads')).Worker('1', { eval: true })",
    fetch: `await fetch('http://127.0.0.1:${listener.address().port}')`,
    connect: `await new Promise(async (r, j) => { const c = (await import('node:net')).connect(${listener.address().port}, '127.0.0.1'); c.on('connect', r); c.on('error', j); })`,
    listen: "await new Promise(async (r, j) => { setTimeout(j, 300); const s = (await import('node:net')).createServer(); s.on('error', j); s.listen(0, '127.0.0.1', r); })",
    'look up a name': "await (await import('node:dns')).promises.lookup('example.com')",
    'send a datagram': "await new Promise(async (r, j) => { const s = (await import('node:dgram')).createSocket('udp4'); s.on('error', j); s.send('x', 9, '127.0.0.1', (e) => (e ? j(e) : r())); })",
    'signal the gateway': 'process.kill(process.ppid, 0)',
    'load native code': "process.dlopen({ exports: {} }, '/usr/lib/libz.dylib')",
    'see the environment': "if (!Object.keys(process.env).some((k) => k !== '__CF_USER_TEXT_ENCODING')) throw 1",
  };
  // Node 26 refuses to listen with an error of its own, outside the call.
  const code = `process.on('uncaughtException', () => {}); export async function news() { const did = []; ${Object.entries(tries).map(([k, v]) => `try { ${v}; did.push(${JSON.stringify(k)}); } catch {}`).join('\n')} return did; }`;
  assert.deepEqual(await go(code), []);
  assert.equal(existsSync(file), false);
});

test('one that hangs, eats memory, floods or falls over is ended', mac, async () => {
  await assert.rejects(go('export const news = () => { for (;;); }', { time: 700 }), /too long/);
  await assert.rejects(go('export const news = () => new Promise(() => setInterval(() => {}, 1000))', { time: 700 }), /too long/);
  await assert.rejects(go('export const news = async () => { const a = []; for (;;) { a.push(Buffer.alloc(2e7, 1)); await new Promise((r) => setTimeout(r, 20)); } }'), /too much memory/);
  await assert.rejects(go('export const news = async () => { for (;;) await new Promise((r) => process.stdout.write("x".repeat(1e6), r)); }'), /too much/);
  await assert.rejects(go('export const news = () => process.exit(3)'), /couldn’t read what the plugin sent/);
  await assert.rejects(go('export const news = () => { process.stdout.write("nonsense\\n"); return 1; }'), /couldn’t read what the plugin sent/);
});

test('without the sandbox of macOS nothing runs', async () => {
  await assert.rejects(go('export const news = () => 1', { sandbox: '/usr/bin/there-is-none' }), /so Trotzdem didn’t start it/);
});

test('requests go only to the servers it named, over https, and the sign-in only to its own', async (t) => {
  const heard = [];
  const serve = async (answer) => {
    const s = createServer((q, r) => { heard.push([q.headers.host, q.url, q.headers.authorization ?? null]); answer(q, r); });
    await new Promise((done) => s.listen(0, '127.0.0.1', done));
    t.after(() => { s.closeAllConnections(); s.close(); });
    return `127.0.0.1:${s.address().port}`;
  };
  const other = await serve((q, r) => r.end('stolen'));
  const cdn = await serve((q, r) => r.end('file'));
  const own = await serve((q, r) => {
    const to = { '/away': `http://${other}/`, '/cdn': `http://${cdn}/f`, '/loop': '/loop' }[q.url];
    if (to) r.writeHead(302, { location: to }).end();
    else if (q.url === '/big') r.end('x'.repeat(3e6));
    else r.writeHead(200, { 'set-cookie': 'a=b', etag: '1' }).end('ok');
  });
  const ask = createBroker({ hosts: [own, cdn], insecure: true, auth: async (u) => (u.host === own ? { authorization: 'Bearer s' } : null) });
  assert.deepEqual(await ask({ url: `http://${own}/` }), { status: 200, headers: { etag: '1' }, body: 'ok' });
  assert.equal((await ask({ url: `http://${own}/cdn` })).body, 'file');
  await assert.rejects(ask({ url: `http://${own}/away` }), /isn’t among/);
  await assert.rejects(ask({ url: `http://${other}/` }), /isn’t among/);
  await assert.rejects(ask({ url: `http://${own}/loop` }), /Too many redirects/);
  await assert.rejects(ask({ url: `http://${own}/big` }), /too large/);
  await assert.rejects(ask({ url: `http://a:b@${own}/` }), /password/);
  for (const h of ['Authorization', 'cookie', 'Host']) await assert.rejects(ask({ url: `http://${own}/`, headers: { [h]: 'x' } }), /sets the header/);
  assert.ok(heard.every(([host, , auth]) => host !== other && (auth === null) === (host !== own)));
  await assert.rejects(createBroker({ hosts: [own] })({ url: `http://${own}/` }), /Only https/);
  const few = createBroker({ hosts: [own], insecure: true, most: 2 });
  await few({ url: `http://${own}/` }); await few({ url: `http://${own}/` });
  await assert.rejects(few({ url: `http://${own}/` }), /Too many requests/);
});
