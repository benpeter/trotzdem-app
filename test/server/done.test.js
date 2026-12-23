import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, texts } from './night.js';

const shape = (v) => v.sections.map((s) => [s.title, s.tasks.map((t) => (t.done ? `x ${t.text}` : t.text))]);

test('what is done today shows where it was, struck through; other days and cancelled ones do not', async () => {
  const s = await setup({
    'a.md': ['- [x] Top #now #top3 📅 2026-12-15 ✅ 2026-12-15', '- [ ] Top too #now #top3 📅 2026-12-15', '- [ ] B #now', '- [x] A #now ⏫ ✅ 2026-12-15', '- [x] old #now ✅ 2026-12-14', '- [-] no #now ❌ 2026-12-15'].join('\n'),
  });
  assert.deepEqual(shape(await s.view()), [['Top 3', ['Top too']], ['Now', ['B']]]);
  const v = await s.view({ done: '1' });
  assert.deepEqual(shape(v), [['Top 3', ['x Top', 'Top too']], ['Now', ['x A', 'B']]]);
  assert.equal(v.counts.now, 2);
});

test('one that has no place in the home view goes to the end; the inbox and all tasks have their own', async () => {
  const s = await setup({ 'Inbox.md': '- [x] Quick one ✅ 2026-12-15\n- [ ] Open one', 'a.md': '- [x] Someday #later ✅ 2026-12-15\n- [ ] B #now' });
  assert.deepEqual(shape(await s.view({ done: '1' })), [['Now', ['B']], ['Done today', ['x Quick one', 'x Someday']]]);
  const inbox = await s.view({ done: '1', view: 'inbox' });
  assert.deepEqual(shape(inbox), [['New', ['x Quick one', 'Open one']]]);
  assert.equal(inbox.counts.inbox, 1);
  assert.deepEqual(shape(await s.view({ done: '1', view: 'all' })), [['Now', ['B']], ['Later', ['x Someday']], ['Inbox', ['x Quick one', 'Open one']]]);
});

test('filters and grouping work on them', async () => {
  const s = await setup({ 'a.md': '- [x] A #now #p/web ✅ 2026-12-15\n- [x] B #now ✅ 2026-12-15' });
  assert.deepEqual(texts(await s.view({ done: '1', project: 'web' })), ['A']);
  assert.deepEqual(shape(await s.view({ done: '1', group: 'project' })), [['web', ['x A']], ['No project', ['x B']]]);
});

test('reopen opens one again, with undo; not one that repeats, as the next one is there', async () => {
  const s = await setup({ 'a.md': '- [x] A #now ✅ 2026-12-15\n- [x] R #now 🔁 every day 📅 2026-12-15 ✅ 2026-12-15' });
  const r = await s.act('A', 'reopen');
  assert.equal(r.body.touched.text, 'A');
  assert.equal((await s.file('a.md')).split('\n')[0], '- [ ] A #now');
  await s.post('/api/undo');
  assert.equal((await s.file('a.md')).split('\n')[0], '- [x] A #now ✅ 2026-12-15');
  const no = await s.act('R', 'reopen');
  assert.equal(no.status, 400);
  assert.match(no.body.error, /repeats/);
});

const DAYS = ['- [x] Mon #p/web #agenda/mira ✅ 2026-12-14', '- [x] Tue #a/work ✅ 2026-12-15', '- [x] Sun ✅ 2026-12-13', '- [x] Last Mon ✅ 2026-12-07', '- [x] Sun before ✅ 2026-12-06', '- [x] 30 days ✅ 2026-11-16', '- [x] 31 days ✅ 2026-11-15', '- [-] gone ❌ 2026-12-15', '- [x] no date'].join('\n');

test('what did I get done: today, this week, last week, 30 days, the newest day first', async () => {
  const s = await setup({ 'a.md': DAYS });
  const done = async (period) => shape(await s.view({ view: 'done', period }));
  assert.deepEqual(await done('today'), [['Today, Tue 15 Dec', ['x Tue']]]);
  assert.deepEqual(await done('week'), [['Today, Tue 15 Dec', ['x Tue']], ['Yesterday, Mon 14 Dec', ['x Mon']]]);
  assert.deepEqual(await done('lastWeek'), [['Sun 13 Dec', ['x Sun']], ['Mon 7 Dec', ['x Last Mon']]]);
  assert.deepEqual((await done('month')).flatMap(([, x]) => x), ['x Tue', 'x Mon', 'x Sun', 'x Last Mon', 'x Sun before', 'x 30 days']);
  assert.equal((await s.view({ view: 'done' })).done.period, 'week');
});

test('by project or person, and with filters and words', async () => {
  const s = await setup({ 'a.md': DAYS });
  assert.deepEqual(shape(await s.view({ view: 'done', group: 'project' })), [['web', ['x Mon']], ['No project', ['x Tue']]]);
  assert.deepEqual(shape(await s.view({ view: 'done', group: 'person' })), [['@mira', ['x Mon']], ['No one', ['x Tue']]]);
  assert.deepEqual(shape(await s.view({ view: 'done', group: 'due' })).length, 2);
  assert.deepEqual(texts(await s.view({ view: 'done', area: 'work' })), ['Tue']);
  assert.deepEqual(texts(await s.view({ view: 'done', q: 'mon', period: 'month' })), ['Mon', 'Last Mon']);
});

test('ten thousand finished tasks take less than a quarter of a second', async () => {
  const lines = Array.from({ length: 10_000 }, (_, i) => `- [x] Task ${i} with [a page](https://example.com/${i}) #now #p/p${i % 9} #agenda/mira ➕ 2026-01-01 ✅ 2026-${i % 10 ? '05' : '12'}-${String((i % 14) + 1).padStart(2, '0')}`);
  const s = await setup({ 'a.md': lines.join('\n') });
  await s.view();
  const at = performance.now();
  const v = await s.view({ view: 'done', period: 'month' });
  const took = performance.now() - at;
  assert.equal(texts(v).length, 1000);
  assert.ok(took < 250, `${took} ms`);
});
