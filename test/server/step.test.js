import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './night.js';

const snooze = (s, text, day) => s.act(text, 'start', day, { steps: true });

test('the third snooze asks for the first small step, once per task, also after a restart', async () => {
  const s = await setup({ 'a.md': '- [ ] Tidy the cellar #now' });
  assert.equal((await snooze(s, 'Tidy', '2026-12-16')).body.step, null);
  assert.equal((await snooze(s, 'Tidy', '2026-12-17')).body.step, null);
  await s.restart();
  assert.equal((await snooze(s, 'Tidy', '2026-12-18')).body.step.text, 'Tidy the cellar');
  assert.equal((await snooze(s, 'Tidy', '2026-12-19')).body.step, null);
});

test('today, no date and the same day again are no snooze, and neither is a day for a waiting task', async () => {
  const s = await setup({ 'a.md': '- [ ] Tidy #now\n- [ ] Oskar answers #wf' });
  for (const day of ['2026-12-15', null, '2026-12-16', '2026-12-16', '2026-12-17']) assert.equal((await snooze(s, 'Tidy', day)).body.step, null);
  for (const day of ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']) assert.equal((await snooze(s, 'Oskar', day)).body.step, null);
});

test('the count goes with the task when its title is edited here, and from the second snooze when it is edited or moved elsewhere', async () => {
  const s = await setup({ 'a.md': '- [ ] Tidy #now' });
  await snooze(s, 'Tidy', '2026-12-16');
  assert.equal(await s.file('a.md'), '- [ ] Tidy #now 🛫 2026-12-16');
  await s.act('Tidy', 'title', 'Clean up');
  await snooze(s, 'Clean up', '2026-12-17');
  assert.equal(await s.file('a.md'), '- [ ] Clean up #now 🛫 2026-12-17 ^tro-id1');
  await s.write('a.md', '');
  await s.write('b.md', '- [ ] Sort the shelves #now ^tro-id1');
  assert.equal((await snooze(s, 'Sort', '2026-12-18')).body.step.text, 'Sort the shelves');
});

test('undo takes a snooze out of the count, and a task that is done starts anew', async () => {
  const s = await setup({ 'a.md': '- [ ] Tidy #now\n- [ ] Water the plants #now 🔁 every week 📅 2026-12-15' });
  await snooze(s, 'Tidy', '2026-12-16');
  await snooze(s, 'Tidy', '2026-12-17');
  await s.post('/api/undo');
  assert.equal(await s.file('a.md').then((x) => x.split('\n')[0]), '- [ ] Tidy #now 🛫 2026-12-16');
  assert.equal((await snooze(s, 'Tidy', '2026-12-18')).body.step, null);
  await snooze(s, 'Water', '2026-12-16');
  await snooze(s, 'Water', '2026-12-17');
  await s.act('Water', 'done');
  const next = s.vault.tasks().find((t) => t.description.startsWith('Water'));
  assert.equal((await s.post('/api/act', { id: next.id, raw: next.raw, action: 'start', value: '2026-12-30', steps: true })).body.step, null);
});

test('several at once are counted and not asked about; a page that does not ask leaves the question for later', async () => {
  const s = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now' });
  for (const day of ['2026-12-16', '2026-12-17', '2026-12-18']) {
    const items = ['A', 'B'].map((x) => ({ id: s.task(x).id, raw: s.task(x).raw }));
    assert.equal((await s.post('/api/act', { items, action: 'start', value: day, steps: true })).body.step, null);
  }
  assert.equal((await s.act('A', 'start', '2026-12-19')).body.step, null);
  assert.equal((await snooze(s, 'A', '2026-12-20')).body.step.text, 'A');
});

test('the step is one line under the task, shows with it, and where you stopped takes its place', async () => {
  const s = await setup({ 'a.md': '- [ ] Tidy #now #doing\n- [ ] B #now' });
  const r = await s.act('Tidy', 'step', ' find the  key ');
  assert.equal(await s.file('a.md'), '- [ ] Tidy #now #doing\n\t- 👣 find the key\n- [ ] B #now');
  assert.deepEqual([r.body.active.where, r.body.active.step], ['find the key', true]);
  await s.act('Tidy', 'where', 'find the key');
  assert.match(await s.file('a.md'), /👣 find the key/);
  await s.act('Tidy', 'where', 'half of the boxes');
  assert.equal(await s.file('a.md'), '- [ ] Tidy #now #doing\n\t- ⏸️ half of the boxes\n- [ ] B #now');
  assert.equal((await s.view()).active.step, false);
});

test('a step that is done goes: an empty one takes the line out, with undo', async () => {
  const s = await setup({ 'a.md': '- [ ] Tidy #now\n\t- 👣 find the key\n\t- a note' });
  await s.act('Tidy', 'step', '');
  assert.equal(await s.file('a.md'), '- [ ] Tidy #now\n\t- a note');
  await s.post('/api/undo');
  assert.equal(await s.file('a.md'), '- [ ] Tidy #now\n\t- 👣 find the key\n\t- a note');
});
