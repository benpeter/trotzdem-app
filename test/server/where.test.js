import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';

const today = '2026-12-15';

async function setup(files) {
  const root = await mkdtemp(join(tmpdir(), 'tro-where-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const vault = new Vault(root);
  await vault.load();
  let n = 0;
  const api = createApi({ vault, today: () => today, inbox: 'Inbox.md', pinsFile: 'pins.md', newId: () => `tro-id${++n}` });
  const post = (path, body = {}) => api.handle({ method: 'POST', path, query: {}, body });
  const act = (text, action, value) => {
    const t = vault.tasks().find((x) => x.description.startsWith(text));
    return post('/api/act', { id: t.id, raw: t.raw, action, value });
  };
  return { root, post, act, view: () => api.handle({ method: 'GET', path: '/api/view', query: {} }), file: (p) => readFile(join(root, p), 'utf8') };
}

test('pause and a switch name the task you left, with where you stopped before; other actions name none', async () => {
  const { act, post } = await setup({ 'a.md': '- [ ] A #now #doing\n\t- ⏸️ page 4\n- [ ] B #now\n- [ ] C #now' });
  const r = await act('B', 'activate');
  assert.equal(r.body.left.text, 'A');
  assert.equal(r.body.left.where, 'page 4');
  assert.equal(r.body.left.raw, '- [ ] A #now');
  assert.equal((await act('B', 'pause')).body.left.text, 'B');
  assert.equal((await act('C', 'activate')).body.left, null);
  assert.equal((await act('C', 'done')).body.left, null);
  await act('B', 'activate');
  assert.equal((await act('B', 'cancel')).body.left, null);
  await act('A', 'activate');
  assert.equal((await post('/api/capture', { text: 'D', activate: true })).body.left.text, 'A');
  assert.equal((await post('/api/capture', { text: 'E' })).body.left, null);
});

test('where writes one bullet right under the task, above what is there already; the tasks below move', async () => {
  const { act, file } = await setup({ 'a.md': 'intro\n- [ ] A #now\n  - a note\n  - [ ] sub #now\n- [ ] B #now\n' });
  const r = await act('A', 'where', ' page 4,\n the table ');
  assert.equal(await file('a.md'), 'intro\n- [ ] A #now\n  - ⏸️ page 4, the table\n  - a note\n  - [ ] sub #now\n- [ ] B #now\n');
  assert.equal(r.body.touched.id, 'a.md:1');
  assert.equal(r.body.touched.where, 'page 4, the table');
  await act('B', 'priority', '1');
  assert.equal((await file('a.md')).split('\n')[5], '- [ ] B #now ⏫');
});

test('where again replaces it, wherever it is under the task; the same text writes nothing', async () => {
  const { act, file, post } = await setup({ 'a.md': '- [ ] A #now\n\t- a note\n\t- ⏸ old\n- [ ] B #now' });
  await act('A', 'where', 'new');
  assert.equal(await file('a.md'), '- [ ] A #now\n\t- a note\n\t- ⏸️ new\n- [ ] B #now');
  assert.equal((await act('A', 'where', 'new')).status, 200);
  await post('/api/undo');
  assert.equal(await file('a.md'), '- [ ] A #now\n\t- a note\n\t- ⏸ old\n- [ ] B #now');
});

test('line endings stay, also on a last line without one', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now\r\n- [ ] B #now', 'b.md': '- [ ] C #now' });
  await act('A', 'where', 'x');
  await act('B', 'where', 'y');
  await act('C', 'where', 'z');
  assert.equal(await file('a.md'), '- [ ] A #now\r\n\t- ⏸️ x\r\n- [ ] B #now\r\n\t- ⏸️ y');
  assert.equal(await file('b.md'), '- [ ] C #now\n\t- ⏸️ z');
});

test('it needs text, and a task that is still there', async () => {
  const { act, post, file } = await setup({ 'a.md': '- [ ] A #now' });
  assert.equal((await act('A', 'where', '  ')).status, 400);
  assert.equal((await post('/api/act', { id: 'a.md:0', raw: '- [ ] Z #now', action: 'where', value: 'x' })).status, 409);
  assert.equal(await file('a.md'), '- [ ] A #now');
});

test('a task that moved while you typed is found by its line', async () => {
  const { act, post, file } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now\n- [ ] C #now' });
  await act('A', 'where', 'x');
  assert.equal((await post('/api/act', { id: 'a.md:1', raw: '- [ ] B #now', action: 'where', value: 'y' })).body.touched.text, 'B');
  assert.equal(await file('a.md'), '- [ ] A #now\n\t- ⏸️ x\n- [ ] B #now\n\t- ⏸️ y\n- [ ] C #now');
});

test('it is an undo step of its own: the first undo takes the line out, the second goes back to the task', async () => {
  const start = '- [ ] A #now #doing\n- [ ] B #now\n';
  const { act, post, file } = await setup({ 'a.md': start });
  await act('B', 'activate');
  await act('A', 'where', 'page 4');
  await post('/api/undo');
  assert.equal(await file('a.md'), '- [ ] A #now\n- [ ] B #now #doing\n');
  await post('/api/undo');
  assert.equal(await file('a.md'), start);
});

test('undo still finds the lines after others came in above, and undoes steps made before the shift', async () => {
  const { act, post, file, root } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now\n' });
  await act('B', 'priority', '1');
  await act('A', 'where', 'page 4');
  await act('B', 'tier', 'next');
  await writeFile(join(root, 'a.md'), `# Tasks\n${await file('a.md')}`);
  for (let i = 0; i < 3; i += 1) assert.equal((await post('/api/undo')).status, 200);
  assert.equal(await file('a.md'), '# Tasks\n- [ ] A #now\n- [ ] B #now\n');
});

test('a pin below the line still points at its task', async () => {
  const { act, view } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now\n' });
  await act('B', 'pin');
  await act('A', 'pin');
  await act('A', 'where', 'page 4');
  assert.deepEqual((await view()).body.sections[0].tasks.map((t) => t.text), ['B', 'A']);
  await act('B', 'pin');
  assert.deepEqual((await view()).body.sections[0].tasks.map((t) => t.text), ['A']);
});

test('the next occurrence of a repeating task does not take the line along, whatever order Tasks writes them in', async () => {
  const data = (o) => ({ '.obsidian/plugins/obsidian-tasks-plugin/data.json': JSON.stringify({ setCreatedDate: false, ...o }) });
  const task = '- [ ] R #now 🔁 every week 📅 2026-12-15\n\t- a note\n\t- ⏸️ page 4\n- [ ] B #now';
  const next = '- [ ] R #now 🔁 every week 📅 2026-12-22';
  const done = `- [x] R #now 🔁 every week 📅 2026-12-15 ✅ ${today}`;
  const above = await setup({ ...data({}), 'a.md': task });
  await above.act('R', 'done');
  assert.equal(await above.file('a.md'), `${next}\n${done}\n\t- a note\n\t- ⏸️ page 4\n- [ ] B #now`);
  const below = await setup({ ...data({ recurrenceOnNextLine: true }), 'a.md': task });
  await below.act('R', 'done');
  assert.equal(await below.file('a.md'), `${done}\n\t- ⏸️ page 4\n${next}\n\t- a note\n- [ ] B #now`);
  await below.post('/api/undo');
  assert.equal(await below.file('a.md'), task);
});

test('a task that 🏁 deletes takes its line with it', async () => {
  const { act, post, file } = await setup({ 'a.md': '- [ ] A #now 🏁 delete\n\t- ⏸️ page 4\n- [ ] B #now' });
  await act('A', 'done');
  assert.equal(await file('a.md'), '- [ ] B #now');
  await post('/api/undo');
  assert.equal(await file('a.md'), '- [ ] A #now 🏁 delete\n\t- ⏸️ page 4\n- [ ] B #now');
});
