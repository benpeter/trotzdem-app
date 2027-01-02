import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { scanVault, Vault } from '../../server/vault.js';
import { halfSaved } from './half-saved.js';

async function fixture(files) {
  const root = await mkdtemp(join(tmpdir(), 'tro-vault-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

const settings = JSON.stringify({ statusSettings: {
  coreStatuses: [{ symbol: ' ', type: 'TODO' }, { symbol: 'x', type: 'DONE' }],
  customStatuses: [{ symbol: '-', type: 'CANCELLED' }],
} });

test('scanVault reads markdown files and skips dot folders', async () => {
  const root = await fixture({
    'a.md': '- [ ] a',
    'Areas/b.md': '- [ ] b',
    '.trash/c.md': '- [ ] c',
    'notes.txt': '- [ ] d',
  });
  const files = await scanVault(root);
  assert.deepEqual(files.map((f) => f.path).sort(), ['Areas/b.md', 'a.md']);
});

test('Vault tracks TRO tasks using the vault status settings', async () => {
  const root = await fixture({
    '.obsidian/plugins/obsidian-tasks-plugin/data.json': settings,
    'a.md': '- [ ] open #now\n- [x] done\n- [-] cancelled\n- [?] question',
  });
  const v = new Vault(root);
  await v.load();
  assert.deepEqual(v.tasks().map((t) => t.description), ['open #now', 'question']);
});

test('edit rewrites one line and keeps the rest of the file byte for byte', async () => {
  const root = await fixture({ 'a.md': 'x\r\n- [ ] one\r\n- [ ] two\r\n' });
  const v = new Vault(root);
  await v.load();
  const t = v.tasks()[1];
  const patch = await v.edit(t.id, t.raw, (line) => `${line} #now`);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'x\r\n- [ ] one\r\n- [ ] two #now\r\n');
  assert.deepEqual(patch, { path: 'a.md', line: 2, before: ['- [ ] two'], after: ['- [ ] two #now'] });
  assert.equal(v.tasks()[1].raw, '- [ ] two #now');
});

test('edit finds a task that moved, and refuses one that changed', async () => {
  const root = await fixture({ 'a.md': '- [ ] one\n- [ ] two\n' });
  const v = new Vault(root);
  await v.load();
  const two = v.tasks()[1];
  await writeFile(join(root, 'a.md'), 'new line\n- [ ] one\n- [ ] two\n');
  const patch = await v.edit(two.id, two.raw, (l) => `${l} #now`);
  assert.equal(patch.line, 2);
  await assert.rejects(v.edit(two.id, '- [ ] gone', (l) => l), { code: 'CONFLICT' });
});

test('edit may turn one line into several, and undo restores it', async () => {
  const root = await fixture({ 'a.md': 'head\n- [ ] r 🔁 every week\ntail\n' });
  const v = new Vault(root);
  await v.load();
  const t = v.tasks()[0];
  const patch = await v.edit(t.id, t.raw, () => ['- [ ] r next', '- [x] r done']);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'head\n- [ ] r next\n- [x] r done\ntail\n');
  await v.undo([patch]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'head\n- [ ] r 🔁 every week\ntail\n');
});

test('append adds a line to the end of a file, creating it if needed', async () => {
  const root = await fixture({ 'in.md': '# Inbox\n- [ ] a' });
  const v = new Vault(root);
  await v.load();
  await v.append('in.md', '- [ ] b');
  assert.equal(await readFile(join(root, 'in.md'), 'utf8'), '# Inbox\n- [ ] a\n- [ ] b\n');
  const patch = await v.append('new/x.md', '- [ ] c');
  assert.equal(await readFile(join(root, 'new/x.md'), 'utf8'), '- [ ] c\n');
  assert.deepEqual(patch, { path: 'new/x.md', line: 0, before: [], after: ['- [ ] c'] });
  assert.equal(v.tasks().length, 3);
});

test('changes made outside are picked up and announced, even right after watch starts', async (t) => {
  const root = await fixture({ 'a.md': '- [ ] a' });
  const v = new Vault(root, { rescanMs: 300 });
  await v.load();
  v.watch();
  t.after(() => v.close());
  for (let i = 0; i < 5; i += 1) {
    // Writing empties the file first. A look in between announces that too, so one change may not be the last.
    const changed = new Promise((resolve) => {
      v.on('change', function look() {
        if (v.tasks()[1]?.description !== `b${i}`) return;
        v.off('change', look);
        resolve();
      });
    });
    await writeFile(join(root, 'a.md'), `- [ ] a\n- [ ] b${i}`);
    await changed;
  }
});

test('a note that another app has only emptied or half written yet keeps its tasks until all of it is there', async () => {
  const text = '- [ ] Call Priya\n- [ ] Book the car\n- [ ] Ask Leo\n';
  for (const first of [0, 1, 25, 40]) {
    const v = new Vault(await fixture({ 'a.md': text }));
    await v.load();
    const seen = [];
    v.on('change', () => seen.push(v.tasks().length));
    await halfSaved(v, 'a.md', async () => assert.equal(v.tasks().length, 3), { first, text: `${text}- [ ] Pay Oskar\n` });
    assert.deepEqual([first, seen], [first, [4]]);
  }
});

test('a note that is gone and there again keeps its tasks', async () => {
  const root = await fixture({ 'a.md': '- [ ] a\n' });
  const v = new Vault(root, { pauses: { shorter: 60_000, gone: 60_000 } });
  await v.load();
  const seen = [];
  v.on('change', () => seen.push(v.tasks().length));
  await rename(join(root, 'a.md'), join(root, 'a.tmp'));
  const looking = v.rescan();
  await sleep(60);
  assert.equal(v.tasks().length, 1);
  await rename(join(root, 'a.tmp'), join(root, 'a.md'));
  await looking;
  assert.deepEqual([v.tasks().length, seen], [1, []]);
});

test('what stays shorter, empty or gone counts after a moment, and a note that moved at once', async () => {
  const root = await fixture({ 'a.md': '- [ ] a\n- [ ] b\n', 'b.md': '- [ ] c\n', 'c.md': '- [ ] d\n', 'd.md': '- [ ] e\n' });
  const v = new Vault(root, { pauses: { shorter: 100, gone: 200 } });
  await v.load();
  await writeFile(join(root, 'a.md'), '- [ ] a\n');
  await writeFile(join(root, 'b.md'), '');
  await rm(join(root, 'c.md'));
  await v.rescan();
  assert.deepEqual(v.tasks().map((x) => x.description), ['a', 'e']);
  const slow = new Vault(root, { pauses: { shorter: 100, gone: 60_000 } });
  await slow.load();
  await rename(join(root, 'd.md'), join(root, 'e.md'));
  await slow.rescan();
  assert.deepEqual(slow.tasks().map((x) => x.id), ['a.md:0', 'e.md:0']);
});

test('a write waits for a note another app is saving, and loses neither', async () => {
  const text = '- [ ] Call Priya\n- [ ] Book the car\n- [ ] Ask Leo\n';
  const added = new Vault(await fixture({ 'a.md': text }));
  await added.load();
  let writing;
  await halfSaved(added, 'a.md', async () => { writing = added.append('a.md', '- [ ] Pay Oskar'); await sleep(60); });
  await writing;
  assert.equal(await readFile(join(added.root, 'a.md'), 'utf8'), `${text}- [ ] Pay Oskar\n`);
  const edited = new Vault(await fixture({ 'a.md': text }));
  await edited.load();
  await halfSaved(edited, 'a.md', async () => { writing = edited.edit('a.md:0', '- [ ] Call Priya', (l) => `${l} #now`); await sleep(60); }, { first: 25 });
  await writing;
  assert.equal(await readFile(join(edited.root, 'a.md'), 'utf8'), text.replace('Priya', 'Priya #now'));
});

test('what Trotzdem writes itself counts at once, shorter or not', async () => {
  const root = await fixture({ 'a.md': '- [ ] a\n- [ ] b\n' });
  const v = new Vault(root, { pauses: { shorter: 60_000, gone: 60_000 } });
  await v.load();
  await v.replace('a.md', 1, ['- [ ] b'], []);
  assert.equal(v.tasks().length, 1);
});

test('rescan finds new, changed and deleted files without a watcher', async () => {
  const root = await fixture({ 'a.md': '- [ ] a', 'b.md': '- [ ] b' });
  const v = new Vault(root);
  await v.load();
  await writeFile(join(root, 'c.md'), '- [ ] c');
  await rm(join(root, 'b.md'));
  await writeFile(join(root, 'a.md'), '- [ ] a2');
  await v.rescan();
  assert.deepEqual(v.tasks().map((x) => x.description), ['a2', 'c']);
});

test('replace swaps a block of lines, append takes several lines, undo restores both', async () => {
  const root = await fixture({ 'a.md': 'a\nb\nc\n' });
  const v = new Vault(root);
  await v.load();
  const patch = await v.replace('a.md', 0, ['a', 'b'], ['b', 'a']);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'b\na\nc\n');
  assert.deepEqual(patch, { path: 'a.md', line: 0, before: ['a', 'b'], after: ['b', 'a'] });
  await assert.rejects(v.replace('a.md', 0, ['x'], []), { code: 'CONFLICT' });
  const added = await v.append('p.md', ['---', 'x: 1', '---', '- [[a#^b]]']);
  assert.equal(await readFile(join(root, 'p.md'), 'utf8'), '---\nx: 1\n---\n- [[a#^b]]\n');
  assert.deepEqual(added.after, ['---', 'x: 1', '---', '- [[a#^b]]']);
  assert.equal(v.text('p.md'), '---\nx: 1\n---\n- [[a#^b]]\n');
  assert.equal(v.text('missing.md'), null);
  await v.undo([patch]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'a\nb\nc\n');
});

test('the folders that name areas can change while the vault is open', async () => {
  const root = await fixture({ 'Home/a.md': '- [ ] a' });
  const v = new Vault(root, { folders: { Home: 'home' } });
  await v.load();
  assert.equal(v.tasks()[0].folderArea, 'home');
  const changed = new Promise((resolve) => { v.once('change', resolve); });
  v.setFolders({ Home: 'house' });
  await changed;
  assert.equal(v.tasks()[0].folderArea, 'house');
});

test('whether the folder is an Obsidian vault, and one with the Advanced URI plugin', async () => {
  for (const [files, want] of [
    [{}, null],
    [{ '.obsidian/app.json': '{}' }, 'note'],
    [{ '.obsidian/plugins/obsidian-advanced-uri/manifest.json': '{}' }, 'line'],
  ]) {
    const root = await fixture({ 'a.md': '- [ ] A #now', ...files });
    assert.equal(new Vault(root).obsidian(), want);
  }
});

test('undo takes back all of it or nothing: a note that changed since leaves the others as they are', async () => {
  const root = await fixture({ 'a.md': '- [ ] a\n', 'b.md': '- [ ] b\n' });
  const v = new Vault(root);
  await v.load();
  const patches = [await v.edit('a.md:0', '- [ ] a', (l) => `${l} #now`), await v.edit('b.md:0', '- [ ] b', (l) => `${l} #now`)];
  await writeFile(join(root, 'a.md'), '- [ ] a #now, and more\n');
  await assert.rejects(v.undo(patches), { code: 'CONFLICT' });
  assert.equal(await readFile(join(root, 'b.md'), 'utf8'), '- [ ] b #now\n');
  await writeFile(join(root, 'a.md'), '- [ ] a #now\n');
  await v.undo(patches);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), '- [ ] a\n');
  assert.equal(await readFile(join(root, 'b.md'), 'utf8'), '- [ ] b\n');
});

test('undo takes back all of it or nothing: a note that can\'t be written puts the others back', async () => {
  const root = await fixture({ 'a.md': '- [ ] a\n', 'b.md': '- [ ] b\n' });
  const v = new Vault(root);
  await v.load();
  const patches = [await v.edit('a.md:0', '- [ ] a', (l) => `${l} #now`), await v.edit('b.md:0', '- [ ] b', (l) => `${l} #now`)];
  await chmod(join(root, 'a.md'), 0o444);
  await assert.rejects(v.undo(patches), { code: 'EACCES' });
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), '- [ ] a #now\n');
  assert.equal(await readFile(join(root, 'b.md'), 'utf8'), '- [ ] b #now\n');
});

test('in a note with both kinds of line ends every line keeps its own, after undo too', async () => {
  const note = 'one\r\ntwo\nthree\r\nfour\nfive';
  const root = await fixture({ 'a.md': note });
  const v = new Vault(root);
  await v.load();
  const swapped = await v.replace('a.md', 0, ['one', 'two', 'three'], ['three', 'one', 'two'], [2, 0, 1]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'three\r\none\r\ntwo\nfour\nfive');
  await v.undo([swapped]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), note);
  const gone = await v.replace('a.md', 1, ['two', 'three', 'four'], ['four'], [2]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'one\r\nfour\nfive');
  await v.undo([gone]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), note);
  const all = await v.replace('a.md', 1, ['two', 'three'], []);
  await v.undo([all]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), note);
});

test('the last line, without a line end, can go up: it gets one, and the line that is last then has none', async () => {
  const root = await fixture({ 'a.md': 'one\r\ntwo\r\nthree' });
  const v = new Vault(root);
  await v.load();
  const patch = await v.replace('a.md', 0, ['one', 'two', 'three'], ['three', 'one', 'two'], [2, 0, 1]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'three\r\none\r\ntwo');
  await v.undo([patch]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'one\r\ntwo\r\nthree');
});

test('undo in a note whose line ends another app changed since gives the lines the new ones', async () => {
  const root = await fixture({ 'a.md': 'one\r\ntwo\r\nthree\nfour\r\n' });
  const v = new Vault(root);
  await v.load();
  const patch = await v.replace('a.md', 1, ['two', 'three'], []);
  await writeFile(join(root, 'a.md'), 'one\nfour\n');
  await v.undo([patch]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'one\ntwo\nthree\nfour\n');
  await writeFile(join(root, 'a.md'), 'one\r\ntwo\r\n');
  const edited = await v.edit('a.md:1', 'two', () => 'zwei');
  await writeFile(join(root, 'a.md'), 'new\none\r\nzwei\r\n');
  await v.undo([edited]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'new\none\r\ntwo\r\n');
});

test('a note that ends in a lone carriage return: its last task can be changed, and lines go below it', async () => {
  const root = await fixture({ 'a.md': 'x\r\n- [ ] a\r' });
  const v = new Vault(root);
  await v.load();
  const [t] = v.tasks();
  const edited = await v.edit(t.id, t.raw, (l) => `${l} #now`);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'x\r\n- [ ] a #now\r');
  const added = await v.append('a.md', '- [ ] b');
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'x\r\n- [ ] a #now\r\n- [ ] b\r\n');
  await v.undo([edited, added]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), 'x\r\n- [ ] a\r');
});

test('undo of an added line takes the line end before it back too, unless something follows by now', async () => {
  const root = await fixture({ 'a.md': '# Inbox\n- [ ] a' });
  const v = new Vault(root);
  await v.load();
  await v.undo([await v.append('a.md', '- [ ] b')]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), '# Inbox\n- [ ] a');
  const patch = await v.append('a.md', '- [ ] b');
  await writeFile(join(root, 'a.md'), '# Inbox\n- [ ] a\n- [ ] b\nmore\n');
  await v.undo([patch]);
  assert.equal(await readFile(join(root, 'a.md'), 'utf8'), '# Inbox\n- [ ] a\nmore\n');
});
