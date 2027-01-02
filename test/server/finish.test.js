// The gateway is told to end while it changes notes: what has begun is finished, the whole of it, and nothing new begins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const NOTES = { 'a.md': '# A\n\n- [ ] Call Priya #now\n\t- [ ] Find the number\n- [ ] Book the train #now\n', 'b.md': '- [ ] Plan the trip #now\n' };
const DATA = 'Library/Application Support/TRO';

async function start(t, { env = {}, args = [], files = {}, settings = {} } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'tro-finish-'));
  const notes = join(home, 'notes');
  await mkdir(notes);
  await mkdir(join(home, DATA), { recursive: true });
  await writeFile(join(home, DATA, 'settings.json'), JSON.stringify({ waiting: { since: '2026-01-01' }, ...settings }));
  for (const [path, text] of Object.entries({ ...NOTES, ...files })) await writeFile(join(notes, path), text);
  const pipe = join(home, 'pipe');
  execFileSync('mkfifo', [pipe]);
  const p = spawn(process.execPath, ['--import', here('slow-disk.mjs'), here('../../server/main.js'), '--vault', notes, '--port', '0', '--no-suggest', '--with-parent', ...args], { env: { ...process.env, HOME: home, SLOW_WRITE: '120', NO_ANSWER: pipe, ...env } });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  const gone = new Promise((ok) => { p.on('exit', (code, signal) => ok({ code, signal })); });
  t.after(async () => { p.kill('SIGKILL'); await gone; await rm(home, { recursive: true, force: true }); });
  const said = async (re) => {
    for (let i = 0; i < 800; i += 1) {
      const m = out.match(re);
      if (m) return m;
      if (p.exitCode !== null) break;
      await new Promise((ok) => { setTimeout(ok, 5); });
    }
    return assert.fail(`${re} not in: ${out}`);
  };
  const [, port] = await said(/http:\/\/127\.0\.0\.1:(\d+)/);
  const call = async (path, body) => {
    try {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, body && { method: 'POST', headers: { 'x-tro': '1' }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    } catch {
      return { status: 'no answer' };
    }
  };
  const { body: { tasks } } = await call('/api/tasks');
  const task = (text) => { const { id, raw } = tasks.find((x) => x.text === text); return { id, raw }; };
  const read = async () => Object.fromEntries(await Promise.all(Object.keys(NOTES).map(async (f) => [f, await readFile(join(notes, f), 'utf8')])));
  return { p, home, notes, port, call, task, read, said, gone, forget: () => { out = ''; } };
}
const ends = { SIGTERM: (p) => p.kill('SIGTERM'), SIGINT: (p) => p.kill('SIGINT'), 'the end of stdin': (p) => p.stdin.end() };
const MOVED = { 'a.md': '# A\n\n- [ ] Book the train #now\n', 'b.md': '- [ ] Plan the trip #now\n\t- [ ] Call Priya #now\n\t\t- [ ] Find the number\n' };

for (const [how, end] of Object.entries(ends)) test(`${how} in the middle of a move over two notes: both are written, and the page hears it`, async (t) => {
  const g = await start(t);
  const answer = g.call('/api/act', { ...g.task('Call Priya'), action: 'move', value: g.task('Plan the trip') });
  await g.said(/writing b\.md/);
  end(g.p);
  assert.deepEqual(await g.gone, { code: 0, signal: null });
  assert.deepEqual(await g.read(), MOVED);
  assert.equal((await answer).status, 200);
});

test('several tasks at once are all done, and so is what belongs to them', async (t) => {
  const g = await start(t);
  const answer = g.call('/api/act', { action: 'start', value: '2099-01-01', items: ['Call Priya', 'Book the train', 'Plan the trip'].map(g.task) });
  await g.said(/writing a\.md/);
  g.p.stdin.end();
  // Asked twice, it ends once.
  g.p.kill('SIGTERM');
  assert.equal((await g.gone).code, 0);
  assert.equal(Object.values(await g.read()).join('').match(/🛫 2099-01-01/g)?.length, 3);
  assert.equal((await answer).status, 200);
  assert.equal(Object.values(JSON.parse(await readFile(join(g.home, DATA, 'memory.json'), 'utf8')).tasks).filter((x) => x.snoozes === 1).length, 3);
});

test('an undo over two notes is finished', async (t) => {
  const g = await start(t);
  assert.equal((await g.call('/api/act', { ...g.task('Call Priya'), action: 'move', value: g.task('Plan the trip') })).status, 200);
  assert.deepEqual(await g.read(), MOVED);
  g.forget();
  const answer = g.call('/api/undo', {});
  await g.said(/writing [ab]\.md/);
  g.p.kill('SIGTERM');
  assert.equal((await g.gone).code, 0);
  assert.deepEqual(await g.read(), NOTES);
  assert.equal((await answer).status, 200);
});

test('a note that can\'t be read holds it up for a moment only, and what was done before goes back', async (t) => {
  const g = await start(t, { env: { HANG_READ: 'a.md', SLOW_WRITE: '20' } });
  const answer = g.call('/api/act', { ...g.task('Call Priya'), action: 'move', value: g.task('Plan the trip') });
  await g.said(/writing b\.md/);
  const at = Date.now();
  g.p.kill('SIGTERM');
  const { status, body } = await answer;
  assert.deepEqual([status, body.error], [503, 'Trotzdem was closed before it could read “a”. Nothing was changed.']);
  await g.gone;
  assert.ok(Date.now() - at < 950, `${Date.now() - at} ms: whoever kills it a second later comes too late`);
  assert.deepEqual(await g.read(), NOTES);
});

test('a change that is written counts, also when the note can\'t be read again after it', async (t) => {
  const g = await start(t, { env: { HANG_READ: 'b.md', SLOW_WRITE: '20' } });
  const answer = g.call('/api/act', { ...g.task('Plan the trip'), action: 'done' });
  await g.said(/writing b\.md/);
  g.p.kill('SIGTERM');
  await g.gone;
  assert.match((await g.read())['b.md'], /^- \[x\] Plan the trip/);
  assert.equal((await answer).status, 200);
});

test('a disk that never answers doesn\'t keep it running', async (t) => {
  const g = await start(t, { env: { HANG_WRITE: '1' } });
  g.call('/api/act', { ...g.task('Plan the trip'), action: 'done' });
  await g.said(/writing b\.md/);
  const at = Date.now();
  g.p.kill('SIGTERM');
  await g.gone;
  assert.ok(Date.now() - at < 6000, `${Date.now() - at} ms`);
});

test('a change that comes when it is ending already is not begun, and the page hears that', async (t) => {
  const g = await start(t, { env: { SLOW_WRITE: '300' } });
  const late = JSON.stringify({ ...g.task('Book the train'), action: 'done' });
  const socket = connect(g.port, '127.0.0.1');
  let got = '';
  socket.on('data', (d) => { got += d; }).on('error', () => {});
  socket.write(`POST /api/act HTTP/1.1\r\nhost: 127.0.0.1:${g.port}\r\nx-tro: 1\r\ncontent-length: ${Buffer.byteLength(late)}\r\n\r\n${late.slice(0, 5)}`);
  await new Promise((ok) => { setTimeout(ok, 50); });
  const first = g.call('/api/act', { ...g.task('Plan the trip'), action: 'done' });
  await g.said(/writing b\.md/);
  g.p.kill('SIGTERM');
  await new Promise((ok) => { setTimeout(ok, 50); });
  socket.write(late.slice(5));
  assert.equal((await first).status, 200);
  assert.equal((await g.gone).code, 0);
  assert.match(got, /^HTTP\/1\.1 503 /);
  assert.match(got, /Trotzdem is closing\. Nothing was changed\./);
  const now = await g.read();
  assert.equal(now['a.md'], NOTES['a.md']);
  assert.match(now['b.md'], /^- \[x\] Plan the trip/);
});

test('the settings are written to the end', async (t) => {
  const g = await start(t);
  const answer = g.call('/api/settings', { areas: { Garden: 'home' } });
  await g.said(/writing settings\.json/);
  g.p.kill('SIGTERM');
  assert.equal((await answer).status, 200);
  await g.gone;
  assert.deepEqual(JSON.parse(await readFile(join(g.home, DATA, 'settings.json'), 'utf8')).areas, { Garden: 'home' });
});

test('killed hard in the middle of writing the settings, they are as before', async (t) => {
  const g = await start(t);
  const before = await readFile(join(g.home, DATA, 'settings.json'), 'utf8');
  g.call('/api/settings', { areas: { Garden: 'home' } });
  await g.said(/writing settings\.json/);
  g.p.kill('SIGKILL');
  await g.gone;
  assert.equal(await readFile(join(g.home, DATA, 'settings.json'), 'utf8'), before);
});

test('reminders that are in the inbox by now are completed too, also when the app that read along is gone', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tro-helper-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const helper = join(dir, 'helper');
  await writeFile(helper, `#!/bin/sh\ncase "$1" in items) echo '[{"id":"r1","title":"Water the plants","recurring":false}]';; *) echo "$@" >> '${dir}/asked'; echo '{}';; esac\n`);
  await chmod(helper, 0o755);
  const g = await start(t, { args: ['--reminders', helper, '--inbox', 'b.md'], settings: { reminders: { enabled: true, list: 'l1', after: 'complete' } }, env: { SLOW_WRITE: '400' } });
  await g.said(/writing b\.md/);
  g.p.stdout.destroy();
  g.p.stdin.end();
  assert.deepEqual(await g.gone, { code: 0, signal: null });
  assert.match((await g.read())['b.md'], /^- \[ \] Plan the trip #now\n- \[ \] Water the plants/);
  assert.equal((await readFile(join(dir, 'asked'), 'utf8')).trim(), 'complete r1');
});
