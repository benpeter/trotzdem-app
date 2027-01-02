// Subtasks: adding, moving, and finishing them with their parent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { createMemory } from '../../server/memory.js';

const today = '2026-12-15';
async function setup(files) {
  const root = await mkdtemp(join(tmpdir(), 'tro-sub-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), [text].flat().join('\n'));
  }
  const vault = new Vault(root);
  await vault.load();
  let n = 0;
  const memory = createMemory(() => today);
  const api = createApi({ vault, memory, today: () => today, inbox: 'Inbox.md', pinsFile: 'pins.md', newId: () => `tro-id${++n}` });
  const s = {
    root, vault, memory,
    call: (method, path, body, query = {}) => api.handle({ method, path, query, body }),
    file: async (p) => (await readFile(join(root, p), 'utf8')).split('\n'),
    find: (text) => vault.allTasks().find((t) => t.description.startsWith(text)),
    ref: (text) => { const { id, raw } = s.find(text); return { id, raw }; },
    act: (text, action, value, more = {}) => s.call('POST', '/api/act', { ...s.ref(text), action, value, ...more }),
    move: (text, to) => s.act(text, 'move', to && s.ref(to)),
    undo: () => s.call('POST', '/api/undo', {}),
  };
  return s;
}

test('b adds subtasks one after the other below what is there, in the note\'s indentation, and ⌘Z takes one back', async () => {
  const s = await setup({ 'a.md': ['- [ ] Plan #now', '    - ⏸️ page 4', '    - [ ] Room', '        - for forty', '', '- [ ] Bread #now'] });
  const r = await s.act('Plan', 'sub', 'Cake', { set: [{ kind: 'due', value: '2026-12-16' }] });
  assert.deepEqual([r.status, r.body.touched.text, r.body.touched.subs.all], [200, 'Plan', 2]);
  await s.act('Plan', 'sub', 'Songs');
  const all = ['- [ ] Plan #now', '    - ⏸️ page 4', '    - [ ] Room', '        - for forty', `    - [ ] Cake ➕ ${today} 📅 2026-12-16`, `    - [ ] Songs ➕ ${today}`, '', '- [ ] Bread #now'];
  assert.deepEqual(await s.file('a.md'), all);
  await s.undo();
  assert.deepEqual(await s.file('a.md'), all.filter((x) => !x.includes('Songs')));
  assert.equal((await s.act('Plan', 'sub', '  ')).status, 400);
});

test('m within a note: up, down and out again, with everything nested, and back in one step', async () => {
  const note = ['- [ ] Plan #now #p/launch', '  - [ ] Room ^r1', '    - ⏸️ page 4', '    - [ ] Chairs', '  - [ ] Cake', '', '- [ ] Party #next', '  - [ ] Songs', '', 'The end'];
  const s = await setup({ 'a.md': note });
  assert.equal((await s.move('Room', 'Party')).body.touched.id, 'a.md:5');
  assert.deepEqual(await s.file('a.md'), ['- [ ] Plan #now #p/launch', '  - [ ] Cake', '', '- [ ] Party #next', '  - [ ] Songs', '  - [ ] Room ^r1', '    - ⏸️ page 4', '    - [ ] Chairs', '', 'The end']);
  await s.move('Room', 'Cake');
  assert.deepEqual((await s.file('a.md')).slice(0, 5), ['- [ ] Plan #now #p/launch', '  - [ ] Cake', '    - [ ] Room ^r1', '      - ⏸️ page 4', '      - [ ] Chairs']);
  await s.undo();
  await s.undo();
  assert.deepEqual(await s.file('a.md'), note);
});

test('to the top level: after the block it was in, with the tier, area and project it had from there', async () => {
  const s = await setup({ 'a.md': ['- [ ] Plan #now #p/launch #a/work', '  - [ ] Room', '    - [ ] Chairs #next', '      - [ ] Cushions', '  - [ ] Cake', '- [ ] Bread #now'] });
  await s.move('Chairs', null);
  assert.deepEqual(await s.file('a.md'), ['- [ ] Plan #now #p/launch #a/work', '  - [ ] Room', '  - [ ] Cake', '- [ ] Chairs #next #a/work #p/launch', '  - [ ] Cushions', '- [ ] Bread #now']);
  assert.equal((await s.move('Bread', null)).status, 400);
});

test('m into another note: block ids, pins and links to them follow, what is remembered too; one ⌘Z', async () => {
  const files = {
    'Inbox.md': ['- [ ] Room ^r1', '\t- 👣 call Mira', '\t- [ ] Chairs ^c1', '- [ ] Bread'],
    'Work/Plan.md': ['# Plan', '- [ ] Launch #now', '  - [ ] Cake', 'See [[Inbox#^c1|the chairs]] and [[Other#^c1]].'],
    'pins.md': ['---', 'doNotTrackTasks: true', '---', '- [[Inbox#^r1]]'],
  };
  const s = await setup(files);
  await s.memory.set(s.find('Room'), { snoozes: 2 });
  const r = await s.move('Room', 'Launch');
  assert.deepEqual([r.status, r.body.touched.id, r.body.touched.pinned, r.body.touched.where], [200, 'Work/Plan.md:3', true, 'call Mira']);
  assert.deepEqual(await s.file('Inbox.md'), ['- [ ] Bread']);
  assert.deepEqual(await s.file('Work/Plan.md'), ['# Plan', '- [ ] Launch #now', '  - [ ] Cake', '  - [ ] Room ^r1', '      - 👣 call Mira', '      - [ ] Chairs ^c1', 'See [[Work/Plan#^c1|the chairs]] and [[Other#^c1]].']);
  assert.equal((await s.file('pins.md')).at(-1), '- [[Work/Plan#^r1]]');
  assert.equal(s.memory.get(s.find('Room')).snoozes, 2);
  assert.equal((await s.undo()).body.touched[0].text, 'Room');
  for (const [path, text] of Object.entries(files)) assert.deepEqual(await s.file(path), text, path);
});

test('when the second write fails nothing is lost and nothing is there twice', async () => {
  const files = { 'a.md': ['- [ ] Room', '  - [ ] Chairs'], 'b.md': ['- [ ] Launch #now'] };
  const s = await setup(files);
  await chmod(join(s.root, 'a.md'), 0o444);
  await assert.rejects(s.move('Room', 'Launch'), /EACCES/);
  for (const [path, text] of Object.entries(files)) assert.deepEqual(await s.file(path), text, path);
  assert.equal((await s.undo()).status, 409);
});

test('not under itself, what is under it, or a task that is over; a block id that is taken there is refused', async () => {
  const note = ['- [ ] Plan #now', '  - [ ] Room ^r1', '- [x] Old', '- [-] Gone'];
  const s = await setup({ 'a.md': note, 'b.md': ['- [ ] Launch', '- [ ] Other ^r1'] });
  for (const to of ['Plan', 'Room', 'Old', 'Gone']) assert.equal((await s.move('Plan', to)).status, 400, to);
  assert.equal((await s.move('Room', 'Launch')).status, 409);
  // Where it is already: nothing to write.
  assert.equal((await s.move('Room', 'Plan')).status, 200);
  assert.deepEqual(await s.file('a.md'), note);
});

test('several move together, those under another of them with it', async () => {
  const s = await setup({ 'a.md': ['- [ ] One', '  - [ ] Two', '- [ ] Three', '- [ ] Target #now'] });
  const r = await s.call('POST', '/api/act', { items: ['One', 'Two', 'Three'].map(s.ref), action: 'move', value: s.ref('Target') });
  assert.equal(r.status, 200);
  assert.deepEqual(await s.file('a.md'), ['- [ ] Target #now', '  - [ ] One', '    - [ ] Two', '  - [ ] Three']);
  await s.undo();
  assert.equal((await s.file('a.md'))[0], '- [ ] One');
});

test('what one can move to: open tasks with their note, none that is over', async () => {
  const s = await setup({ 'a.md': ['- [ ] Plan the launch #now', '  - [ ] Room', '- [x] Old'], 'Areas/Home/Tasks.md': '- [ ] Garden' });
  const { tasks } = (await s.call('GET', '/api/tasks')).body;
  assert.deepEqual(tasks.map((t) => [t.text, t.note, t.of, t.parents.length]), [['Garden', 'Tasks', null, 0], ['Plan the launch', 'a', null, 0], ['Room', 'a', 'Plan the launch', 1]]);
});

test('finishing, cancelling and deleting with all open subtasks is one step; without, only the task itself', async () => {
  const note = ['- [ ] Plan #now', '  - [ ] Room', '    - [ ] Chairs 🔁 every week 📅 2026-12-15', '  - [x] Cake ✅ 2026-12-01', '    - a note', '- [ ] Bread #now'];
  const s = await setup({ 'a.md': note });
  const all = (action) => s.call('POST', '/api/act', { items: [s.ref('Plan')], action, subs: true });
  assert.equal((await all('done')).body.count, 3);
  const text = await s.file('a.md');
  assert.deepEqual(text.filter((x) => /\[ \]/.test(x)), [`    - [ ] Chairs 🔁 every week 📅 2026-12-22 ➕ ${today}`, '- [ ] Bread #now']);
  assert.equal(text.find((x) => x.includes('Cake')), note[3]);
  await s.undo();
  assert.deepEqual(await s.file('a.md'), note);
  await all('cancel');
  assert.equal((await s.file('a.md')).filter((x) => x.includes('[-]')).length, 3);
  await s.undo();
  await all('delete');
  assert.deepEqual(await s.file('a.md'), ['- [x] Cake ✅ 2026-12-01', '  - a note', '- [ ] Bread #now']);
  await s.undo();
  assert.deepEqual(await s.file('a.md'), note);
  await s.act('Plan', 'done');
  assert.equal((await s.file('a.md')).filter((x) => x.includes('[x]')).length, 2);
});

test('a subtask that gets a tier is no inbox item that was processed: it keeps what it takes from its parent', async () => {
  const s = await setup({ 'Areas/Home/a.md': ['- [ ] Plan #now', '  - [ ] Room'] });
  s.vault.setFolders({ 'Areas/Home': 'home' });
  await s.act('Room', 'tier', 'next');
  assert.equal((await s.file('Areas/Home/a.md'))[1], '  - [ ] Room #next');
});

test('a repeating task leaves its subtasks with the finished one, also when the next is written below', async () => {
  const note = ['- [ ] Clean #now 🔁 every week 📅 2026-12-16', '  - 👣 the bath', '  - [ ] Hall', '    a note', '- [ ] Bread'];
  const next = `- [ ] Clean #now 🔁 every week 📅 2026-12-23 ➕ ${today}`;
  const over = [`- [x] Clean #now 🔁 every week 📅 2026-12-16 ✅ ${today}`, '  - 👣 the bath', `  - [x] Hall ✅ ${today}`, '    a note'];
  for (const below of [false, true]) {
    const s = await setup({ 'a.md': note });
    s.vault.recurrence = { recurrenceOnNextLine: below };
    await s.call('POST', '/api/act', { items: [s.ref('Clean')], action: 'done', subs: true });
    assert.deepEqual(await s.file('a.md'), [...(below ? [...over, next] : [next, ...over]), '- [ ] Bread']);
    await s.undo();
    assert.deepEqual(await s.file('a.md'), note);
  }
});

test('a task that goes when it is done (🏁) leaves its open subtasks one level up, not under the task above it', async () => {
  const note = ['- [ ] Bread', '- [ ] Clean 🏁 delete', '  - 👣 the bath', '  - [ ] Hall', '    - [ ] Mirror'];
  const s = await setup({ 'a.md': note });
  await s.act('Clean', 'done');
  assert.deepEqual(await s.file('a.md'), ['- [ ] Bread', '- [ ] Hall', '  - [ ] Mirror']);
  await s.undo();
  assert.deepEqual(await s.file('a.md'), note);
});

test('undo of a move whose task was changed in the new note since: it stays there, and only there', async () => {
  const s = await setup({ 'a.md': ['- [ ] Room #now', '\t- detail', ''], 'b.md': ['- [ ] Plan #now', ''] });
  await s.move('Room', 'Plan');
  const moved = (await s.file('b.md')).join('\n');
  await writeFile(join(s.root, 'b.md'), moved.replace('detail', 'detail, more'));
  assert.equal((await s.undo()).status, 409);
  assert.deepEqual(await s.file('a.md'), ['']);
  await writeFile(join(s.root, 'b.md'), moved);
  assert.equal((await s.undo()).status, 200);
  assert.deepEqual([await s.file('a.md'), await s.file('b.md')], [['- [ ] Room #now', '\t- detail', ''], ['- [ ] Plan #now', '']]);
});

test('moving, deleting and finishing leave the line ends of the other lines alone, and undo does too', async () => {
  const note = '- [ ] Plan #now\r\none\r\ntwo\n\nthree\r\n- [ ] Room #now\n\n\t- [ ] Chairs\r\n\t- ⏸️ page 4\n\t- a note\r\n\nend\r\n';
  const s = await setup({ 'a.md': note });
  const text = () => readFile(join(s.root, 'a.md'), 'utf8');
  await s.move('Room', 'Plan');
  assert.equal(await text(), '- [ ] Plan #now\r\n\t- [ ] Room #now\n\n\t\t- [ ] Chairs\r\n\t\t- ⏸️ page 4\n\t\t- a note\r\none\r\ntwo\n\nthree\r\n\nend\r\n');
  await s.undo();
  assert.equal(await text(), note);
  await s.act('Room', 'delete');
  assert.equal(await text(), '- [ ] Plan #now\r\none\r\ntwo\n\nthree\r\n\n- [ ] Chairs\r\n- a note\r\n\nend\r\n');
  await s.undo();
  assert.equal(await text(), note);
  await s.act('Room', 'repeat', 'every week');
  const repeats = await text();
  await s.act('Room', 'done');
  const left = (await text()).split(/(?<=\n)/).filter((l) => !l.includes('Room'));
  assert.deepEqual(left, note.split(/(?<=\n)/).filter((l) => !l.includes('Room')));
  await s.undo();
  assert.equal(await text(), repeats);
});
