// Notes, folders and the whole folder that can't be read: the rest goes on, none of their tasks counts as deleted, and they are
// back once they can be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createApi } from '../../server/api.js';
import { createSources } from '../../server/sources.js';
import { Vault } from '../../server/vault.js';

async function folder(t, files) {
  const dir = await mkdtemp(join(tmpdir(), 'tro-unread-'));
  const root = join(dir, 'notes');
  await mkdir(root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const shut = async (path) => { await chmod(join(root, path), 0); return () => chmod(join(root, path), 0o755); };
  t.after(async () => { for (const p of [root, ...Object.keys(files).flatMap((f) => [join(root, f, '..'), join(root, f)])]) await chmod(p, 0o755).catch(() => {}); await rm(dir, { recursive: true, force: true }); });
  return { root, shut };
}
async function open(t, files, before = async () => {}) {
  const f = await folder(t, files);
  const back = await before(f);
  const vault = new Vault(f.root, { rescanMs: 120, pauses: { shorter: 20, gone: 40 } });
  const log = [];
  vault.on('unread', (path, why) => log.push([path, why]));
  vault.on('error', (e) => log.push(['error', e.message]));
  t.after(() => vault.close());
  await vault.load();
  return { ...f, vault, log, back, texts: () => vault.tasks().map((x) => x.description) };
}
const until = async (ok) => { for (let i = 0; i < 300; i += 1) { if (await ok()) return; await sleep(10); } assert.fail(`not seen: ${ok}`); };
const NOTES = { 'a.md': '- [ ] One #now\n', 'b.md': '- [ ] Two #now\n', 'sub/c.md': '- [ ] Three #now\n' };

test('a note that can\'t be read doesn\'t keep the others from opening, and comes once it can', async (t) => {
  const { vault, log, back, texts } = await open(t, NOTES, ({ shut }) => shut('a.md'));
  assert.deepEqual([texts(), vault.complete()], [['Two', 'Three'].map((x) => `${x} #now`), false]);
  await vault.rescan();
  assert.deepEqual(log, [['a.md', 'EACCES']], 'said once');
  await back();
  await vault.rescan();
  assert.deepEqual([texts().length, vault.complete(), vault.unread.size], [3, true, 0]);
  assert.deepEqual(log[1], ['a.md', null]);
});

test('a note that can\'t be read any more keeps its tasks, and they can\'t be changed', async (t) => {
  const { root, shut, vault, texts } = await open(t, NOTES);
  const [one, two] = vault.tasks();
  const back = await shut('a.md');
  await vault.refresh('a.md');
  assert.deepEqual([texts().length, vault.complete(), [...vault.unread.keys()]], [3, true, ['a.md']]);
  await assert.rejects(vault.edit(one.id, one.raw, (l) => `${l} x`), { status: 409, message: '“a” can’t be read right now. Nothing was changed.' });
  await assert.rejects(vault.append('a.md', '- [ ] New'), { status: 409 });
  await vault.edit(two.id, two.raw, (l) => `${l} x`);
  await back();
  await vault.rescan();
  assert.equal(vault.unread.size, 0, 'asked again although its date is the same');
  await vault.edit(one.id, one.raw, (l) => `${l} x`);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), '- [ ] One #now x\n');
});

test('a folder that can\'t be listed: the same for all that is in it', async (t) => {
  const first = await open(t, NOTES, ({ shut }) => shut('sub'));
  assert.deepEqual([first.texts().length, first.vault.complete(), first.log], [2, false, [['sub', 'EACCES']]]);
  await first.back();
  await first.vault.rescan();
  assert.deepEqual([first.texts().length, first.vault.complete()], [3, true]);

  const later = await open(t, NOTES);
  const back = await later.shut('sub');
  await later.vault.rescan();
  await later.vault.refresh('sub/c.md');
  assert.deepEqual([later.texts().length, later.vault.complete(), later.log], [3, true, [['sub', 'EACCES']]]);
  await back();
  await rm(join(later.root, 'sub'), { recursive: true });
  await later.vault.rescan();
  assert.deepEqual([later.texts().length, later.vault.unread.size], [2, 0]);
});

test('one that is deleted while it can\'t be read is no longer waited for; a folder with the name of a note is none', async (t) => {
  const { root, vault } = await open(t, NOTES, ({ shut }) => shut('a.md'));
  await rm(join(root, 'a.md'));
  await vault.rescan();
  assert.deepEqual([vault.unread.size, vault.complete()], [0, true]);
  await rm(join(root, 'b.md'));
  await mkdir(join(root, 'b.md'));
  await vault.refresh('b.md');
  assert.deepEqual([vault.unread.size, vault.tasks().length], [0, 1]);
});

for (const [what, go] of [['is renamed', async (root) => { await rename(root, `${root}-away`); return () => rename(`${root}-away`, root); }], ['can\'t be listed', async (root) => { await chmod(root, 0); return () => chmod(root, 0o755); }]]) {
  test(`the whole folder ${what}: its tasks stay, nothing is written, no folder is made, and it goes on once it is back`, async (t) => {
    const { root, vault, log, texts } = await open(t, NOTES);
    vault.watch();
    const [one] = vault.tasks();
    const back = await go(root);
    await sleep(400);
    assert.deepEqual([texts().length, vault.complete(), [...vault.unread.keys()]], [3, false, ['']]);
    await assert.rejects(vault.edit(one.id, one.raw, (l) => `${l} x`), { status: 409 });
    await assert.rejects(vault.append('New.md', '- [ ] New'), { status: 409 });
    if (what === 'is renamed') await assert.rejects(stat(root), { code: 'ENOENT' });
    await back();
    await until(() => vault.unread.size === 0);
    await writeFile(join(root, 'a.md'), '- [ ] One #now\n- [ ] Four #now\n');
    await until(() => texts().length === 4);
    assert.deepEqual(log.map(([path, why]) => [path, Boolean(why)]), [['', true], ['', false]]);
  });
}

test('a folder that isn\'t there at the start is waited for', async (t) => {
  const { root, vault, back, texts } = await open(t, NOTES, async (f) => { await rename(f.root, `${f.root}-away`); return () => rename(`${f.root}-away`, f.root); });
  vault.watch();
  assert.deepEqual([texts(), vault.complete()], [[], false]);
  await back();
  await until(() => texts().length === 3);
  await writeFile(join(root, 'b.md'), '- [ ] Two #now\n- [ ] Four #now\n');
  await until(() => texts().length === 4);
});

test('the watcher fails: that is said, and it watches anew', async (t) => {
  const { root, vault, log, texts } = await open(t, NOTES);
  vault.watch();
  const first = vault.watcher;
  first.emit('error', Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' }));
  assert.match(JSON.stringify(log), /EMFILE/);
  await until(() => vault.watcher && vault.watcher !== first);
  vault.rescanMs = 60_000;
  await sleep(300);
  await writeFile(join(root, 'a.md'), '- [ ] One #now\n- [ ] Four #now\n');
  await until(() => texts().length === 4);
});

// Reads of these notes wait until they are let go. early: what was said while tasks were missing, though all were said to be known.
function held(vault, paths, count) {
  const waits = new Map();
  const see = vault.see.bind(vault);
  const early = [];
  vault.see = async (path) => {
    if (paths.includes(path)) await new Promise((ok) => { waits.set(path, [...(waits.get(path) ?? []), ok]); });
    return see(path);
  };
  const check = (what) => { if (vault.complete() && vault.tasks().length < count) early.push(what); };
  vault.on('change', (path) => check(`change ${path}`));
  vault.on('unread', (path) => check(`unread ${path}`));
  return { early, reading: (path) => until(() => waits.has(path)), go(path) { paths.splice(paths.indexOf(path), 1); for (const ok of waits.get(path) ?? []) ok(); waits.delete(path); } };
}

test('a folder that can be listed again counts as known once its notes are read, and is said then', async (t) => {
  const { vault, log, back } = await open(t, NOTES, ({ shut }) => shut('sub'));
  const h = held(vault, ['sub/c.md'], 3);
  await back();
  const scan = vault.rescan();
  await h.reading('sub/c.md');
  assert.deepEqual([vault.complete(), [...vault.unread.keys()], log.length], [false, ['sub'], 1]);
  h.go('sub/c.md');
  await scan;
  assert.deepEqual([vault.complete(), vault.unread.size, vault.tasks().length, h.early], [true, 0, 3, []]);
});

test('the whole folder that comes back counts as known once all its notes are read', async (t) => {
  const { vault, back } = await open(t, NOTES, async (f) => { await rename(f.root, `${f.root}-away`); return () => rename(`${f.root}-away`, f.root); });
  const h = held(vault, ['b.md', 'sub/c.md'], 3);
  await back();
  const scan = vault.rescan();
  for (const path of ['b.md', 'sub/c.md']) {
    await h.reading(path);
    assert.deepEqual([vault.complete(), vault.unread.has('')], [false, true]);
    h.go(path);
  }
  await scan;
  assert.deepEqual([vault.complete(), vault.unread.size, vault.tasks().length, h.early], [true, 0, 3, []]);
});

test('folders in a folder: the outer one is said once all in it is read, or is itself one that can\'t be', async (t) => {
  const files = { 'a.md': '- [ ] One', 'out/b.md': '- [ ] Two', 'out/in/c.md': '- [ ] Three', 'out/no/d.md': '- [ ] Four' };
  const { root, vault, log, back } = await open(t, files, async ({ shut }) => { const no = await shut('out/no'); const out = await shut('out'); return { no, out }; });
  const h = held(vault, ['out/in/c.md'], 4);
  await back.out();
  const scan = vault.rescan();
  await h.reading('out/in/c.md');
  assert.deepEqual([vault.complete(), vault.unread.has('out')], [false, true]);
  h.go('out/in/c.md');
  await scan;
  assert.deepEqual([vault.complete(), [...vault.unread.keys()], vault.tasks().length], [false, ['out/no'], 3]);
  assert.deepEqual(log, [['out', 'EACCES'], ['out/no', 'EACCES'], ['out', null]]);
  await chmod(join(root, 'out/no'), 0o755);
  await vault.rescan();
  assert.deepEqual([vault.complete(), vault.tasks().length, h.early], [true, 4, []]);
});

test('a second look while the first still reads: neither says too early that all is known', async (t) => {
  const { root, shut, vault, back } = await open(t, NOTES, ({ shut: s }) => s('sub'));
  const h = held(vault, ['sub/c.md'], 3);
  await back();
  const first = vault.rescan();
  await h.reading('sub/c.md');
  const second = vault.rescan();
  const third = vault.rescan();
  await sleep(30);
  assert.deepEqual([vault.complete(), [...vault.unread.keys()]], [false, ['sub']]);
  h.go('sub/c.md');
  await Promise.all([first, second, third]);
  assert.deepEqual([vault.complete(), vault.unread.size, h.early], [true, 0, []]);

  // It can't be listed again before the first look is through with it.
  await shut('sub');
  await vault.rescan();
  await chmod(join(root, 'sub'), 0o755);
  await writeFile(join(root, 'sub/d.md'), '- [ ] Four #now\n');
  const g = held(vault, ['sub/d.md'], 4);
  const one = vault.rescan();
  await g.reading('sub/d.md');
  await shut('sub');
  await vault.rescan();
  g.go('sub/d.md');
  await one;
  assert.deepEqual([...vault.unread.keys()], ['sub']);
});

test('nothing is known before the notes are loaded, nor while they are', async (t) => {
  const { root } = await open(t, NOTES, () => () => {});
  const vault = new Vault(root);
  const h = held(vault, ['sub/c.md'], 3);
  assert.equal(vault.complete(), false);
  const loading = vault.load();
  await h.reading('sub/c.md');
  assert.equal(vault.complete(), false);
  h.go('sub/c.md');
  await loading;
  assert.deepEqual([vault.complete(), vault.tasks().length], [true, 3]);
});

test('a note is known only once its tasks are there', async (t) => {
  const { vault, back } = await open(t, NOTES, ({ shut }) => shut('a.md'));
  const h = held(vault, [], 3);
  await back();
  await vault.refresh('a.md');
  assert.deepEqual([vault.complete(), vault.tasks().length, h.early], [true, 3, []]);
});

test('a note that was never read stays one of them when its folder can\'t be listed either', async (t) => {
  const { root, shut, vault, log } = await open(t, { ...NOTES, 'sub/d.md': '- [ ] Four #now\n' }, ({ shut: s }) => s('sub/d.md'));
  assert.equal(vault.complete(), false);
  await shut('sub');
  await vault.rescan();
  assert.equal(vault.complete(), false);
  const api = createApi({ vault, inbox: 'Inbox.md', pinsFile: 'pins.md' });
  assert.deepEqual((await api.handle({ method: 'GET', path: '/api/view', query: {} })).body.unread, { paths: ['sub'], complete: false });
  await chmod(join(root, 'sub'), 0o755);
  await vault.rescan();
  assert.deepEqual([vault.complete(), [...vault.unread.keys()]], [false, ['sub/d.md']]);
  await chmod(join(root, 'sub/d.md'), 0o644);
  await vault.rescan();
  assert.deepEqual([vault.complete(), vault.tasks().length], [true, 4]);
  assert.deepEqual(log, [['sub/d.md', 'EACCES'], ['sub', 'EACCES'], ['sub/d.md', 'EACCES'], ['sub', null], ['sub/d.md', null]]);
});

test('a change that is refused says so on the page at once, and a folder that is away is looked for soon', async (t) => {
  const { root, vault, log } = await open(t, NOTES);
  vault.rescanMs = 1200;
  vault.follow = () => {};
  vault.watch();
  await sleep(1100);
  const [one] = vault.tasks();
  await rename(root, `${root}-away`);
  await assert.rejects(vault.edit(one.id, one.raw, (l) => `${l} x`), { status: 409 });
  assert.deepEqual(log, [['', 'ENOENT']]);
  await rename(`${root}-away`, root);
  await sleep(350);
  assert.equal(vault.unread.size, 0);
});

test('what is written counts, also when the note can\'t be read right after it', async (t) => {
  const { root, vault, texts } = await open(t, NOTES);
  const [one] = vault.tasks();
  const look = vault.look.bind(vault);
  let looks = 0;
  vault.look = async (path) => {
    looks += 1;
    if (looks === 2) throw Object.assign(new Error('no'), { code: 'UNREAD', status: 409, at: path, cause: { code: 'EIO' } });
    return look(path);
  };
  const patch = await vault.edit(one.id, one.raw, (l) => `${l} x`);
  assert.equal(patch.after[0], '- [ ] One #now x');
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), '- [ ] One #now x\n');
  assert.ok(texts().includes('One #now x'));
});

test('a look at all notes that never ends doesn\'t stop the next ones', async (t) => {
  const { vault } = await open(t, NOTES);
  let rounds = 0;
  vault.rescan = () => { rounds += 1; return new Promise(() => {}); };
  vault.watch();
  await until(() => rounds > 2);
});

test('the page is told which, is offered no first tasks, and hears why a change is refused', async (t) => {
  const { root, shut, vault, back } = await open(t, { 'a.md': '- [ ] One #now\n' }, ({ shut: s }) => s('a.md'));
  const api = createApi({ vault, today: () => '2027-01-02', inbox: 'Inbox.md', pinsFile: 'pins.md' });
  const get = async () => (await api.handle({ method: 'GET', path: '/api/view', query: {} })).body;
  const v = await get();
  assert.deepEqual([v.unread, v.tour], [{ paths: ['a.md'], complete: false }, null]);
  assert.equal((await api.handle({ method: 'POST', path: '/api/tour', query: {}, body: { step: 'start' } })).status, 409);
  await back();
  await vault.rescan();
  assert.equal((await get()).unread, null);
  await shut('a.md');
  const { id, raw } = vault.tasks()[0];
  const r = await api.handle({ method: 'POST', path: '/api/act', query: {}, body: { id, raw, action: 'done' } });
  assert.deepEqual([r.status, r.body.error], [409, '“a” can’t be read right now. Nothing was changed.']);
  // A note it adds to, which it can't read yet, is not taken for an empty one.
  await chmod(join(root, 'a.md'), 0o644);
  await writeFile(join(root, 'pins.md'), '# Pins\n');
  await shut('pins.md');
  const pin = await api.handle({ method: 'POST', path: '/api/act', query: {}, body: { id, raw, action: 'pin' } });
  assert.equal(pin.status, 409);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), raw + '\n');
});

test('what a source finds while the inbox can\'t be written keeps its turn', async () => {
  let full = true;
  const lines = [];
  const state = { sources: {}, save: async () => {} };
  const sources = createSources({ notes: () => ({ add: async (line) => { if (full) throw new Error('no room'); lines.push(line); } }), tasks: () => [], state, today: () => '2027-01-02' });
  sources.add('x', () => []);
  const item = { id: 'r1', key: 'k1', url: 'https://example.com/1', name: 'acme/web#1', title: 'Review it' };
  await assert.rejects(sources.take('x', { items: [item], gone: [] }), /no room/);
  full = false;
  await sources.take('x', { items: [item], gone: [] });
  assert.equal(lines.length, 1);
});

const MAIN = fileURLToPath(new URL('../../server/main.js', import.meta.url));
// How macOS refuses one note or folder, where a mode can't show it.
const refuses = (code) => `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs/promises'; import { syncBuiltinESMExports } from 'node:module';
  const no = (p) => { if (/\\/(secret\\.md|locked)$/.test(String(p))) throw Object.assign(new Error('${code}'), { code: '${code}', syscall: 'read' }); };
  for (const f of ['readFile', 'readdir']) { const real = fs[f]; fs[f] = async (p, ...x) => { no(p); return real(p, ...x); }; }
  syncBuiltinESMExports();`)}`;
for (const code of ['EACCES', 'EPERM', 'EIO']) test(`${code} of one note and one folder: the gateway starts, logs them, and the top 3 in Reminders stay as they are`, async (t) => {
  const { root } = await folder(t, { ...NOTES, 'secret.md': '- [ ] Hidden #top3 #now ^tro-h\n', 'locked/d.md': '- [ ] Four #now\n' });
  const home = join(root, '..');
  const helper = join(home, 'tro-reminders');
  await writeFile(helper, `#!/bin/sh\necho "$*" >> '${home}/asked'\necho "[]"\n`, { mode: 0o755 });
  await mkdir(join(home, 'Library/Application Support/TRO'), { recursive: true });
  await writeFile(join(home, 'Library/Application Support/TRO/settings.json'), JSON.stringify({ reminders: { top3: { enabled: true, list: 'T1' } } }));
  const p = spawn(process.execPath, ['--import', refuses(code), MAIN, '--vault', root, '--port', '0', '--no-suggest', '--reminders', helper], { env: { ...process.env, HOME: home } });
  t.after(() => p.kill('SIGKILL'));
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  await until(() => /127\.0\.0\.1:\d+/.test(out) || p.exitCode !== null);
  assert.equal(p.exitCode, null, out);
  const v = await (await fetch(`http://127.0.0.1:${out.match(/127\.0\.0\.1:(\d+)/)[1]}/api/view`)).json();
  assert.deepEqual(v.unread, { paths: ['locked', 'secret.md'], complete: false });
  assert.equal(v.sections.flatMap((s) => s.tasks).length, 3);
  assert.match(out, new RegExp(`secret\\.md.*${code}`));
  assert.match(out, new RegExp(`locked.*${code}`));
  await sleep(500);
  assert.equal(await readFile(join(home, 'asked'), 'utf8').catch(() => ''), '');
});
