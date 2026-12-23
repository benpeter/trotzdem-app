// The macOS Focus filter (POST /api/focus): the areas a Focus shows, until esc lifts it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, texts } from './night.js';

const FILES = { 'a.md': ['- [ ] Send the offer #now #a/work', '- [ ] Water the plants #now #a/home', '- [ ] Read the contract #next #a/work', '- [ ] Buy a lamp #next #a/home', '- [ ] Call Leo #now', '- [x] Old thing #now #a/home ✅ 2026-12-15'].join('\n') };
const all = (v) => texts(v).sort();

test('only the areas of the Focus, and what has no area', async () => {
  const s = await setup(FILES);
  assert.equal((await s.post('/api/focus', { areas: ['work'] })).status, 200);
  const v = await s.view();
  assert.deepEqual(all(v), ['Call Leo', 'Send the offer']);
  assert.deepEqual(v.focus, { areas: ['work'], except: false, lifted: false });
  assert.equal(v.counts.next, 1);
});

test('all but these', async () => {
  const s = await setup(FILES);
  await s.post('/api/focus', { areas: ['work'], except: true });
  assert.deepEqual(all(await s.view()), ['Call Leo', 'Water the plants']);
  assert.deepEqual(all(await s.view({ view: 'all' })), ['Buy a lamp', 'Call Leo', 'Water the plants']);
});

test('lifted until the Focus changes, not by the same one said again', async () => {
  const s = await setup(FILES);
  await s.post('/api/focus', { areas: ['work'] });
  await s.post('/api/focus', { lift: true });
  let v = await s.view();
  assert.equal(all(v).length, 3);
  assert.equal(v.focus.lifted, true);
  await s.post('/api/focus', { areas: ['work'], except: false });
  assert.equal((await s.view()).focus.lifted, true);
  await s.post('/api/focus', { lift: false });
  assert.equal(all(await s.view()).length, 2);
  await s.post('/api/focus', { lift: true });
  await s.post('/api/focus', { areas: ['home'] });
  v = await s.view();
  assert.deepEqual(all(v), ['Call Leo', 'Water the plants']);
  await s.post('/api/focus', { areas: [] });
  v = await s.view();
  assert.equal(v.focus, null);
  assert.equal(all(v).length, 3);
});

test('a review and what got done stay whole, and so does the task under way', async () => {
  const s = await setup(FILES);
  await s.act('Water the plants', 'activate');
  await s.post('/api/focus', { areas: ['work'] });
  assert.equal((await s.view()).active.text, 'Water the plants');
  assert.ok(all(await s.view({ view: 'weekly' })).includes('Buy a lamp'));
  assert.deepEqual(all(await s.view({ view: 'done', period: 'today' })), ['Old thing']);
});

test('what it says has to make sense; the areas to choose from', async () => {
  const s = await setup(FILES);
  for (const body of [{}, { areas: 'work' }, { areas: ['a b'] }, { areas: ['work'], except: 'yes' }]) assert.equal((await s.post('/api/focus', body)).status, 400, JSON.stringify(body));
  assert.deepEqual((await s.get('/api/focus')).areas, ['home', 'work']);
});
