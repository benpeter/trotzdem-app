import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanVault, Vault } from '../../server/vault.js';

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
