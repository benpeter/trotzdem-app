import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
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

test('with --reminders the top 3 go to their list, when they change too', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tro-helper-'));
  const log = join(dir, 'log');
  const helper = join(dir, 'tro-reminders');
  await writeFile(helper, [
    '#!/bin/sh', `echo "$*" >> '${log}'`,
    'case "$1" in',
    '  create-list) echo \'{"id":"T1"}\';;', '  add) echo "{\\"id\\":\\"r$$\\"}";;', '  lists|all) echo "[]";;', '  *) echo \'{"done":1}\';;',
    'esac',
  ].join('\n'), { mode: 0o755 });
  const { home, port } = await start(t, ['--port', '0', '--reminders', helper]);
  const res = await fetch(`http://127.0.0.1:${port}/api/settings`, {
    method: 'POST', headers: { 'x-tro': '1', 'content-type': 'application/json' }, body: JSON.stringify({ reminders: { top3: { enabled: true } } }),
  });
  assert.equal(res.status, 200);
  assert.match(await readFile(log, 'utf8'), /^create-list Trotzdem Top 3\nall T1/);
  const view = await (await fetch(`http://127.0.0.1:${port}/api/view`)).json();
  const item = view.sections.flatMap((s) => s.tasks)[0];
  await fetch(`http://127.0.0.1:${port}/api/act`, {
    method: 'POST', headers: { 'x-tro': '1', 'content-type': 'application/json' }, body: JSON.stringify({ id: item.id, raw: item.raw, action: 'top3' }),
  });
  for (let i = 0; i < 40 && !/^add T1 A tro:\/\/task\//m.test(await readFile(log, 'utf8')); i += 1) await new Promise((r) => { setTimeout(r, 50); });
  assert.match(await readFile(log, 'utf8'), /^add T1 A tro:\/\/task\/tro-/m);
  assert.match(await readFile(join(home, 'a.md'), 'utf8'), /#top3/);
});

test('with GitHub on, its links are read with GitHub CLI\'s accounts and the page hears of it; the App Store edition has no GitHub CLI', async (t) => {
  const { fakeGithub, merged } = await import('./fake-github.js');
  const gh = await fakeGithub(t, { nodes: { 'acme/web#1': merged() }, tokens: { gho_priya00000000000000000: { login: 'priya', repos: ['acme/web'] } } });
  const bin = await mkdtemp(join(tmpdir(), 'tro-bin-'));
  await writeFile(join(bin, 'gh'), '#!/bin/sh\nif [ "$2" = status ]; then echo \'{"hosts":{"github.com":[{"login":"priya"}]}}\'; else echo gho_priya00000000000000000; fi\n', { mode: 0o755 });
  const env = { PATH: `${bin}:/usr/bin:/bin`, TRO_GITHUB_API: gh.api };
  const { home, port } = await start(t, ['--port', '0'], env);
  await writeFile(join(home, 'a.md'), '- [ ] Header https://github.com/acme/web/pull/1 #wf\n');
  const at = `http://127.0.0.1:${port}`;
  const events = (await fetch(`${at}/api/events`)).body.getReader();
  const post = async (path, body) => (await fetch(at + path, { method: 'POST', headers: { 'x-tro': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const view = async () => (await fetch(`${at}/api/view`)).json();
  while (!JSON.stringify(await view()).includes('Header')) await new Promise((resolve) => { setTimeout(resolve, 20); });
  const { github } = await post('/api/settings', { github: { enabled: true, cli: true } });
  assert.deepEqual([github.cli, github.tokens], [true, false]);
  const { github: after } = await post('/api/github/check', {});
  assert.deepEqual(after.accounts.map((a) => [a.login, a.state, a.owners]), [['priya', 'works', ['acme']]]);
  let heard = '';
  while (!heard.includes('event: change')) heard += Buffer.from((await events.read()).value).toString();
  assert.deepEqual((await view()).sections.map((s) => [s.id, s.tasks[0].back]), [['today', 'merged']]);
  const store = await start(t, ['--port', '0', '--store'], env);
  assert.equal((await (await fetch(`http://127.0.0.1:${store.port}/api/settings`)).json()).github.cli, false);
});

test('waiting tasks ask again from the day this version first ran; later starts keep that day', async (t) => {
  const { home } = await start(t, ['--port', '0', '--data', 'Other']);
  const file = join(home, 'Library/Application Support/Other/settings.json');
  const since = async () => JSON.parse(await readFile(file, 'utf8')).waiting.since;
  assert.equal(await since(), new Date().toLocaleDateString('sv'));
  await writeFile(file, JSON.stringify({ waiting: { since: '2026-01-02' } }));
  await start(t, ['--port', '0', '--settings', file]);
  assert.equal(await since(), '2026-01-02');
});
