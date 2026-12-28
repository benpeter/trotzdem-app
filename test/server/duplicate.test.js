// ⌘D: a copy of a task below it, with everything that belongs to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../../server/api.js';
import { createMemory } from '../../server/memory.js';
import { createSources, openOffers } from '../../server/sources.js';
import { Vault } from '../../server/vault.js';

const today = '2026-12-15';
async function setup(files) {
  const root = await mkdtemp(join(tmpdir(), 'tro-copy-'));
  for (const [path, text] of Object.entries({ 'Inbox.md': '', ...files })) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), [text].flat().join('\n'));
  }
  const vault = new Vault(root);
  await vault.load();
  let n = 0;
  const memory = createMemory(() => today);
  const sources = createSources({ notes: () => api.notes, tasks: () => vault.tasks(), state: await openOffers(join(root, '.s/sources.json')), today: () => today });
  sources.add('desk', (t) => [...t.raw.matchAll(/https:\/\/desk\.acme\.example\/\d+/g)].map((m) => m[0]));
  const api = createApi({ vault, memory, sources, today: () => today, inbox: 'Inbox.md', pinsFile: 'pins.md', newId: () => `tro-id${++n}` });
  const s = {
    root, vault, memory, sources,
    call: (method, path, body, query = {}) => api.handle({ method, path, query, body }),
    file: async (p) => (await readFile(join(root, p), 'utf8')).split('\n'),
    ref: (text, nth = 0) => { const { id, raw } = vault.allTasks().filter((t) => t.description.startsWith(text))[nth]; return { id, raw }; },
    act: (text, action, value, nth) => s.call('POST', '/api/act', { ...s.ref(text, nth), action, value }),
    copy: async (...texts) => { const r = await s.call('POST', '/api/act', { items: texts.map((x) => (typeof x === 'string' ? s.ref(x) : x)), action: 'duplicate' }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; },
    undo: async () => (await s.call('POST', '/api/undo', {})).body,
  };
  return s;
}

test('the copy stands right below, with what one set on the task and without what is of this one only', async () => {
  const line = '- [ ] Call [Mira](https://acme.example) #now #a/work #p/launch #agenda/mira #wf #top3 #doing 🆔 abc123 ⏫ 🔁 every week 🛫 2026-12-10 📅 2026-12-20 ➕ 2026-12-01 ^tro-1';
  const s = await setup({ 'a.md': ['# Plan', line, '    - ⏸️ page 4', '', '- [ ] Bread #now'], 'pins.md': '- [[a#^tro-1]]' });
  const r = await s.copy('Call');
  const copy = `- [ ] Call [Mira](https://acme.example) #now #a/work #p/launch #agenda/mira #wf ⏫ 🔁 every week 🛫 2026-12-10 📅 2026-12-20 ➕ ${today}`;
  assert.deepEqual(await s.file('a.md'), ['# Plan', line, '    - ⏸️ page 4', copy, '', '- [ ] Bread #now']);
  assert.deepEqual([r.copies, r.touched.map((t) => [t.id, t.active, t.top3, t.pinned, t.where])], [[{ of: 'a.md:1', id: 'a.md:3' }], [['a.md:3', false, false, false, null]]]);
  const back = await s.undo();
  assert.deepEqual(await s.file('a.md'), ['# Plan', line, '    - ⏸️ page 4', '', '- [ ] Bread #now']);
  assert.deepEqual(back.back, ['a.md:1']);
});

test('subtasks come along and are open again, cancelled ones and where one stopped stay out, other lines come', async () => {
  const note = [
    '- [ ] Trip #now', '  - ⏸️ the train', '  - [x] Passport ✅ 2026-12-01 ^p1', '    - in the drawer ^p2', '    - 👣 look for it', '  - [-] Tent ❌ 2026-12-02', '    - [ ] Pegs', '    - blue one',
    '  - [/] Shoes #top3 🆔 s1 ➕ 2026-12-01', '  - [ ] Laces ⛔ s1', '  ```', '  - [x] no task ^c1', '  ```', '', '  - a note', '- [ ] Bread',
  ];
  const s = await setup({ 'a.md': note });
  await s.copy('Trip');
  assert.deepEqual((await s.file('a.md')).slice(15), [
    `- [ ] Trip #now ➕ ${today}`, `  - [ ] Passport ➕ ${today}`, '    - in the drawer', `  - [ ] Shoes ➕ ${today}`, `  - [ ] Laces ➕ ${today}`, '  ```', '  - [x] no task ^c1', '  ```', '', '  - a note', '- [ ] Bread',
  ]);
  await s.undo();
  assert.deepEqual(await s.file('a.md'), note);
});

test('a copy the page holds is gone after undo, and stays when only its change is undone', async () => {
  const s = await setup({ 'a.md': ['- [ ] A #now', '- [ ] B #now', '- [ ] C #now'] });
  const { touched } = await s.copy('A', 'B', 'C');
  const held = touched.map(({ id, raw }) => ({ id, raw }));
  const undo = async () => (await s.call('POST', '/api/undo', { filter: { held } })).body.held.map((h) => h.now?.id ?? null);
  await s.call('POST', '/api/act', { ...held[1], action: 'title', value: 'B too' });
  assert.deepEqual(await undo(), ['a.md:1', 'a.md:3', 'a.md:5']);
  assert.deepEqual(await undo(), [null, null, null]);
});

test('a finished or cancelled task gives an open copy, and undo names the finished one to go back to', async () => {
  const s = await setup({ 'a.md': ['- [x] Pay the rent #a/home ➕ 2026-11-01 ✅ 2026-12-01', '- [ ] Bread'] });
  await s.copy('Pay');
  assert.equal((await s.file('a.md'))[1], `- [ ] Pay the rent #a/home ➕ ${today}`);
  assert.deepEqual((await s.undo()).back, ['a.md:0']);
});

test('a copied subtask stays under its parent, in the note’s own way, also at the end of a file without a new line', async () => {
  const s = await setup({ 'a.md': ['> 1. [ ] Plan #now', '>\t- [ ] Room', '>\t\t- for forty', '>\t- [ ] Cake'] });
  await s.copy('Room');
  assert.deepEqual(await s.file('a.md'), ['> 1. [ ] Plan #now', '>\t- [ ] Room', '>\t\t- for forty', `>\t- [ ] Room ➕ ${today}`, '>\t\t- for forty', '>\t- [ ] Cake']);
  const { touched: [copy] } = await s.copy('Cake');
  assert.equal(copy.parent.text, 'Plan');
  assert.equal((await s.file('a.md')).at(-1), `>\t- [ ] Cake ➕ ${today}`);
});

test('several are copied in one step, a subtask only with its parent, and each copy is named where it is', async () => {
  const note = ['- [ ] A #now', '  - [ ] A1', '- [ ] B #now', '- [ ] C #now'];
  const s = await setup({ 'a.md': note, 'b.md': '- [ ] D #now' });
  const r = await s.copy('A #now', 'A1', 'B', 'D');
  assert.deepEqual(await s.file('a.md'), ['- [ ] A #now', '  - [ ] A1', `- [ ] A #now ➕ ${today}`, `  - [ ] A1 ➕ ${today}`, '- [ ] B #now', `- [ ] B #now ➕ ${today}`, '- [ ] C #now']);
  assert.deepEqual([r.count, r.copies], [3, [{ of: 'a.md:0', id: 'a.md:2' }, { of: 'a.md:4', id: 'a.md:5' }, { of: 'b.md:0', id: 'b.md:1' }]]);
  assert.deepEqual(r.touched.map((t) => t.id), ['a.md:2', 'a.md:5', 'b.md:1']);
  const back = await s.undo();
  assert.deepEqual([await s.file('a.md'), await s.file('b.md')], [note, ['- [ ] D #now']]);
  assert.deepEqual(back.back.toSorted(), ['a.md:0', 'a.md:2', 'b.md:0']);
  // One that changed meanwhile takes the others back.
  const bad = await s.call('POST', '/api/act', { items: [s.ref('A #now'), { id: 'a.md:3', raw: '- [ ] Other' }], action: 'duplicate' });
  assert.equal(bad.status, 409);
  assert.deepEqual(await s.file('a.md'), note);
});

const item = (id, n = 1) => ({ id, key: `https://desk.acme.example/${n}`, url: `https://desk.acme.example/${n}`, name: `desk ${n}`, title: 'Answer the bakery' });
test('the copy of a task a source made is an ordinary one: it stays when the request is over, and says nothing of it', async () => {
  const s = await setup({});
  await s.sources.take('desk', { items: [item('r1')] });
  const { touched: [copy] } = await s.copy('Answer');
  assert.match(copy.raw, / \^tro-id1$/, 'the same line on the same day, so it has an id of its own');
  await s.sources.take('desk', { gone: [{ id: 'r1', word: 'answered' }] });
  const [left, ...more] = s.vault.tasks();
  assert.deepEqual([left.raw, more], [copy.raw, []]);
  assert.equal((await s.call('GET', '/api/inbox', null)).body.sections[0].tasks[0].gone, null);
});

test('with the original finished, the copy isn’t taken for it; and two open tasks with a link lead to no third', async () => {
  const s = await setup({});
  await s.sources.take('desk', { items: [item('r1')] });
  await s.copy('Answer');
  const { met } = await s.sources.take('desk', { items: [item('r2')] });
  assert.deepEqual([s.vault.tasks().length, met.length], [2, 2], 'the source hears of both');
  await s.act('Answer', 'done');
  await s.sources.take('desk', { items: [item('r3')], gone: [{ id: 'r1', word: 'answered' }, { id: 'r2', word: 'answered' }] });
  assert.equal(s.vault.tasks().length, 1);
  await s.sources.take('desk', { gone: [{ id: 'r3', word: 'answered' }] });
  assert.equal(s.vault.tasks().length, 1);
  assert.equal(await s.sources.release('desk', 'removed'), 0);
});

test('how often a task was snoozed, and that the review asks about it, is of the original only', async () => {
  const s = await setup({ 'a.md': '- [ ] Sort the photos #later ➕ 2026-01-01' });
  const [t] = s.vault.tasks();
  await s.memory.set(t, { snoozes: 2 });
  await s.memory.pick([t]);
  await s.copy('Sort');
  const [one, two] = s.vault.tasks();
  assert.deepEqual([s.memory.get(one).snoozes, s.memory.picked(one)], [2, true]);
  assert.deepEqual([s.memory.get(two)?.snoozes, s.memory.picked(two)], [undefined, false]);
  await s.act('Sort', 'title', 'Sort the letters', 1);
  await s.act('Sort the letters', 'done');
  assert.equal(s.memory.get(s.vault.tasks()[0]).snoozes, 2);
  // Nothing known, no id.
  await writeFile(join(s.root, 'b.md'), '- [ ] Bread #now');
  await s.vault.load();
  assert.equal((await s.copy('Bread')).touched[0].blockId, null);
});

test('copies in any note go again without a trace', async () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const pieces = ['- [ ] Task', '- [x] Done ✅ 2026-12-01', '- [-] Off', '* [ ] Star 🆔 x1 ^b1', '1. [ ] One', '- a note ^n1', 'plain', '', '- ⏸️ here', '```'];
  for (let round = 0; round < 40; round += 1) {
    const lines = Array.from({ length: 12 }, () => ['', '  ', '    ', '\t', '> '][random(5)] + pieces[random(pieces.length)]);
    const text = lines.join(round % 2 ? '\r\n' : '\n') + (round % 3 ? '\n' : '');
    const s = await setup({ 'a.md': text });
    const all = s.vault.allTasks();
    if (!all.length) continue;
    const t = all[random(all.length)];
    const before = all.length;
    await s.copy({ id: t.id, raw: t.raw });
    assert.ok(s.vault.allTasks().length > before, text);
    const ids = s.vault.allTasks().map((x) => x.blockId).filter(Boolean);
    assert.ok(ids.length <= lines.filter((l) => /\[ \].*\^b1/.test(l)).length, text);
    await s.undo();
    assert.equal(await readFile(join(s.root, 'a.md'), 'utf8'), text);
  }
});
