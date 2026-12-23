import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, texts } from './night.js';

const start = (s) => s.post('/api/review', { kind: 'weekly', step: 'start', view: 'weekly' }).then((r) => r.body);
const OLD = '- [ ] C #next ➕ 2026-08-03\n- [ ] A #later ➕ 2026-08-01\n- [ ] D ➕ 2026-08-04\n- [ ] B #now ➕ 2026-08-02';

test('the weekly review starts with the three oldest tasks, and lists them only there', async () => {
  const s = await setup({ 'a.md': OLD });
  const v = await start(s);
  assert.equal(v.sections[0].id, 'letgo');
  assert.deepEqual(texts(v, 'letgo'), ['A', 'B', 'C']);
  assert.equal(v.sections[0].tasks[0].age, 136);
  assert.deepEqual(texts(v), ['A', 'B', 'C']);
});

test('not the ones younger than 90 days, with a date to come, active, pinned, in the top 3 or repeating', async () => {
  const s = await setup({
    'a.md': ['- [ ] young #next ➕ 2026-09-17', '- [ ] no age #next', '- [ ] due #next ➕ 2026-01-01 📅 2026-12-15', '- [ ] later #next ➕ 2026-01-01 🛫 2026-12-20', '- [ ] on it #now #doing ➕ 2026-01-01',
      '- [ ] top #now #top3 ➕ 2026-01-01', '- [ ] often #now ➕ 2026-01-01 🔁 every week', '- [ ] pin #now ➕ 2026-01-01 ^p', '- [ ] late #next ➕ 2026-01-02 📅 2026-02-01', '- [ ] old #next ➕ 2026-09-15'].join('\n'),
    'pins.md': '- [[a#^p]]',
  });
  assert.deepEqual(texts(await start(s), 'letgo'), ['late', 'old']);
});

test('keep takes one off the list without writing into the note, no other moves up, and undo brings it back', async () => {
  const s = await setup({ 'a.md': OLD });
  await start(s);
  const r = await s.act('A', 'stay', undefined, { view: 'weekly' });
  assert.deepEqual(texts(r.body, 'letgo'), ['B', 'C']);
  assert.equal(await s.file('a.md'), OLD);
  const back = (await s.post('/api/undo', { view: 'weekly' })).body;
  assert.deepEqual(texts(back, 'letgo'), ['A', 'B', 'C']);
  assert.equal(back.touched[0].text, 'A');
});

test('a tier, a date or giving it up is an answer too', async () => {
  const s = await setup({ 'a.md': OLD });
  await start(s);
  await s.act('A', 'tier', 'now', { view: 'weekly' });
  await s.act('B', 'cancel', undefined, { view: 'weekly' });
  const r = await s.act('C', 'due', '2026-12-20', { view: 'weekly' });
  assert.deepEqual(texts(r.body, 'letgo'), []);
});

test('the same three all week, also after a restart; after the review the next ones, and a kept one only after 90 days', async () => {
  const s = await setup({ 'a.md': OLD });
  await start(s);
  await s.act('A', 'stay');
  await s.restart();
  s.clock.day = '2026-12-17';
  assert.deepEqual(texts(await start(s), 'letgo'), ['B', 'C']);
  await s.act('B', 'stay');
  await s.act('C', 'stay');
  await s.post('/api/review', { kind: 'weekly', step: 'done' });
  s.clock.day = '2026-12-22';
  assert.deepEqual(texts(await start(s), 'letgo'), ['D']);
  await s.act('D', 'cancel');
  await s.post('/api/review', { kind: 'weekly', step: 'done' });
  s.clock.day = '2027-03-10';
  assert.deepEqual(texts(await start(s), 'letgo'), []);
  await s.post('/api/review', { kind: 'weekly', step: 'done' });
  s.clock.day = '2027-03-24';
  assert.deepEqual(texts(await start(s), 'letgo'), ['A', 'B', 'C']);
});
