import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../../server/main.js', import.meta.url));

// The gateway as the Mac app starts it, with a home of its own; resolves with the port it says it is on.
async function start(t, args, env = {}) {
  const home = await mkdtemp(join(tmpdir(), 'tro-main-'));
  await writeFile(join(home, 'a.md'), '- [ ] A #now\n');
  const p = spawn(process.execPath, [MAIN, '--vault', home, '--no-suggest', ...args], { env: { ...process.env, HOME: home, ...env } });
  t.after(() => p.kill());
  let out = '';
  const port = await new Promise((resolve, reject) => {
    p.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) resolve(Number(m[1]));
    });
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => reject(new Error(`exit ${code}: ${out}`)));
  });
  return { p, port, home };
}

test('a port that is taken makes the gateway take a free one and say which', async (t) => {
  const other = createServer();
  await new Promise((resolve) => { other.listen(0, '127.0.0.1', resolve); });
  t.after(() => other.close());
  const taken = other.address().port;
  const { port } = await start(t, ['--port', String(taken)]);
  assert.notEqual(port, taken);
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/health`)).json()).ok, true);
});

test('TRO_SECRET is what requests must bring', async (t) => {
  const { port } = await start(t, ['--port', '0'], { TRO_SECRET: 'abc' });
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 401);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { cookie: 'tro=abc' } })).status, 200);
});

test('the gateway ends when the app that started it is gone (its stdin closes)', async (t) => {
  const { p } = await start(t, ['--port', '0', '--with-parent']);
  const ended = new Promise((resolve) => { p.on('exit', resolve); });
  p.stdin.end();
  assert.equal(await ended, 0);
});

test('--data names the folder for settings and caches', async (t) => {
  const { home, port } = await start(t, ['--port', '0', '--data', 'Other']);
  const res = await fetch(`http://127.0.0.1:${port}/api/settings`, {
    method: 'POST', headers: { 'x-tro': '1', 'content-type': 'application/json' }, body: JSON.stringify({ reminders: { after: 'delete' } }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await readdir(join(home, 'Library/Application Support')), ['Other']);
});
