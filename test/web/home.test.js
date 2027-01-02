// The counters of the main view: they say what its list shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile } from '../../core/file.js';
import { finished, focusView, groupView } from '../../core/views.js';
import { setup } from '../server/night.js';
import { emptyHome, homeCounts, homeLine, unreadLine } from '../../web/home.js';

const today = '2026-12-15';
const parse = (lines, path = 'a.md') => parseFile(path, lines.join('\n'), { 'Areas/Home': 'home' }).tasks;
const open = (lines) => parse(lines).filter((t) => t.status === ' ');
// The rows as web/app.js has them.
const rowsOf = (v) => [...(v.active ? [{ item: v.active, section: 'active' }] : []), ...v.sections.flatMap((s) => s.tasks.map((item) => ({ item, section: s.id })))];
const count = (v) => { const { now, waiting, snoozed } = homeCounts(rowsOf(v), v); return [now, waiting, snoozed]; };
const home = (lines, more) => count(focusView(open(lines), today, more));

test('now is what the list shows, whatever its tier; snoozed is what is #now and starts later, waiting ones too', () => {
  assert.deepEqual(home([
    '- [ ] Write #now', '- [ ] Return the books #next 📅 2026-12-10', '- [ ] Call Leo 📅 2026-12-15', '- [ ] Read #next', '- [ ] Inbox item',
    '- [ ] Tax #now 🛫 2026-12-20', '- [ ] Offer #now #wf 🛫 2026-12-20', '- [ ] Trip #next 🛫 2026-12-20', '- [ ] Parcel #wf 🛫 2026-12-20', '- [ ] Later inbox 🛫 2026-12-20',
  ]), [3, 0, 2]);
});

test('a waiting task counts as waiting under Waiting for, and as now where it stands higher up; never as both', () => {
  const lines = ['- [ ] Write #now', '- [ ] Offer #now #wf', '- [ ] Parcel #wf', '- [ ] Invoice #wf 📅 2026-12-10', '- [ ] Key #wf 📅 2026-12-15', '- [ ] Quote #wf #top3', '- [ ] Visa #wf 🛫 2026-12-14'];
  assert.deepEqual(home(lines, { asks: '2026-12-01' }), [5, 2, 0]);
  // Before it asked again it only waits.
  assert.deepEqual(home(lines), [4, 3, 0]);
});

test('the active task counts, also one that starts later or that the filter leaves out', () => {
  assert.deepEqual(home(['- [ ] Write #now #doing', '- [ ] Call #now']), [2, 0, 0]);
  assert.deepEqual(home(['- [ ] Write #now #doing 🛫 2026-12-20']), [1, 0, 0]);
  assert.deepEqual(home(['- [ ] Write #now #doing #a/work', '- [ ] Lamp #now #a/home', '- [ ] Plants #now #a/home 🛫 2026-12-20', '- [ ] Contract #now #a/work 🛫 2026-12-20'], { filter: { area: 'home' } }), [2, 0, 1]);
  assert.deepEqual(home(['- [ ] Lamp #now #a/home', '- [ ] Offer #now #a/work', '- [ ] Call #now', '- [ ] Report #now #a/work 🛫 2026-12-20'], { filter: { focus: { areas: ['home'], except: false } } }), [2, 0, 0]);
});

test('what starts later and shows all the same is now, not snoozed: pinned, back from GitHub, under a meeting', () => {
  const tasks = open(['- [ ] Pinned #now 🛫 2026-12-20 ^tro-a', '- [ ] Back #now #wf 🛫 2026-12-20', '- [ ] Mira #now #wf #agenda/mira 🛫 2026-12-20', '- [ ] Away #now 🛫 2026-12-20']);
  const github = { back: (t) => (t.description.startsWith('Back') ? { done: true } : null), refs: () => [], news: () => null };
  const both = [{ tag: 'mira', name: 'Mira', tasks: [tasks[2]] }, { tag: 'leo', name: 'Leo', tasks: [tasks[2]] }];
  const v = focusView(tasks, today, { pins: [{ path: 'a.md', id: 'tro-a' }], github, meetings: [{ id: 'm', groups: both }] });
  assert.ok(v.sections.some((s) => s.meeting));
  // One under two people is one task.
  assert.deepEqual(count(v), [3, 0, 1]);
});

test('a subtask listed under its parent counts with it; one that stands by itself is a row of its own', () => {
  assert.deepEqual(home(['- [ ] Plan #now', '  - [ ] Room', '    - [ ] Chairs', '  - [ ] Songs #now', '- [ ] Garden #next', '  - [ ] Seeds 📅 2026-12-10', '  - [ ] Soil #now']), [3, 0, 0]);
  // In the top 3 and under its parent too.
  assert.deepEqual(home(['- [ ] Plan #now', '  - [ ] Room #top3']), [2, 0, 0]);
  // Right below the active task, and once more where it is due.
  assert.deepEqual(home(['- [ ] Plan #now #doing', '  - [ ] Room', '  - [ ] Cake 📅 2026-12-15']), [2, 0, 0]);
  assert.deepEqual(home(['- [ ] Plan #now', '  - [ ] Room #doing']), [2, 0, 0]);
});

test('a snoozed subtask counts only where its parent does not say it already', () => {
  assert.deepEqual(home(['- [ ] Plan #now 🛫 2026-12-20', '  - [ ] Room', '  - [ ] Cake #now', '  - [ ] Songs 🛫 2026-12-22']), [0, 0, 1]);
  assert.deepEqual(home(['- [ ] Plan #now', '  - [ ] Room 🛫 2026-12-20', '- [ ] Garden #next', '  - [ ] Soil #now 🛫 2026-12-20']), [1, 0, 1]);
});

test('finished tasks in the list do not count; an open subtask under one does', () => {
  const lines = ['- [x] Plan #now ✅ 2026-12-15', '  - [ ] Room #now', '    - [ ] Chairs', '- [x] Call #now ✅ 2026-12-15', '- [ ] Write #now'];
  const all = parse(lines);
  const done = all.filter((t) => t.done).map(finished);
  const tasks = all.filter((t) => t.status === ' ');
  assert.deepEqual(count(focusView(tasks, today)), [2, 0, 0]);
  const v = focusView(tasks, today, { done });
  assert.ok(v.sections[0].tasks.some((t) => t.done));
  assert.deepEqual(count(v), [2, 0, 0]);
});

test('grouped, a task under two people is one task, and what waits still waits', () => {
  const v = focusView(open(['- [ ] Trip #now #agenda/mira #agenda/leo', '- [ ] Offer #now #wf #agenda/mira', '- [ ] Tax #now 🛫 2026-12-20']), today);
  for (const by of [null, 'person', 'area', 'due']) assert.deepEqual(count(groupView(v, by, today)), [1, 1, 1], by);
});

test('a row the page keeps or picked counts as it shows: a task just snoozed is not in both numbers', () => {
  const v = focusView(open(['- [ ] Write #now', '- [ ] Tax #now 🛫 2026-12-20', '- [ ] Trip #now 🛫 2026-12-20', '- [ ] Old idea #later']), today);
  const row = (n, tier) => ({ item: { id: `a.md:${n}`, tier, depth: 0 }, section: 'now' });
  assert.deepEqual(homeCounts([...rowsOf(v), row(1, 'now')], v), { now: 2, waiting: 0, snoozed: 1 });
  assert.deepEqual(homeCounts([...rowsOf(v), { ...row(3, 'later'), section: 'picked' }], v), { now: 2, waiting: 0, snoozed: 2 });
});

test('until the main view is there, the answer of another screen is counted without an error', () => {
  assert.deepEqual(homeCounts([{ item: { id: 'a.md:0', depth: 0 }, section: 'Inbox.md' }], {}), { now: 1, waiting: 0, snoozed: 0 });
});

test('notes that can\'t be read are named over the list', () => {
  const says = (paths, complete = true) => unreadLine({ paths, complete });
  assert.equal(says(['Areas/Trip.md']), 'Trotzdem can’t read “Trip” right now. It tries again every minute, and until then its tasks can’t be changed.');
  assert.equal(says(['a.md', 'b.md'], false), 'Trotzdem can’t read “a” and “b” right now. It tries again every minute, and until then their tasks are missing, and GitHub, Reminders and plugins wait.');
  assert.equal(says(['Work', 'a.md', 'b.md', 'c.md', 'd.md']), 'Trotzdem can’t read the folder “Work”, “a”, “b” and 2 more right now. It tries again every minute, and until then their tasks can’t be changed.');
  assert.equal(says([''], false), 'Trotzdem can’t get to the folder with your notes right now. It tries again every few seconds, and until then nothing can be changed.');
});

test('the line: waiting, snoozed and inbox only when there are any', () => {
  assert.deepEqual(homeLine({ now: 6, waiting: 0, snoozed: 16 }, 0), ['6 now', '16 snoozed']);
  assert.deepEqual(homeLine({ now: 0, waiting: 0, snoozed: 0 }, 0), ['0 now']);
  assert.deepEqual(homeLine({ now: 6, waiting: 2, snoozed: 16 }, 3), ['6 now', '2 waiting', '16 snoozed', '3 inbox']);
});

test('an empty main view says what is snoozed, and never that there are no tasks when there are', () => {
  const says = (lines) => { const v = focusView(open(lines), today); return emptyHome(v.counts, homeCounts(rowsOf(v), v)).replace(/<\/?b>/g, ''); };
  assert.equal(says([]), 'No tasks yet. n adds one.');
  assert.equal(says(['- [ ] Read #next']), 'All clear. ⌘/ shows all tasks.');
  assert.equal(says(['- [ ] Tax #now 🛫 2026-12-20', '- [ ] Trip #now 🛫 2026-12-20']), 'All clear, 2 tasks are snoozed. ⌘/ shows all tasks.');
  assert.equal(says(['- [ ] Tax #now 🛫 2026-12-20']), 'All clear, 1 task is snoozed. ⌘/ shows all tasks.');
  assert.equal(says(['- [ ] Later inbox 🛫 2026-12-20']), 'All clear. ⌘/ shows all tasks.');
  assert.equal(says(['- [ ] Inbox item', '- [ ] Tax #now 🛫 2026-12-20']), '1 task in the inbox. i shows it.');
});

test('the gateway says it with the main view only, and the other counts stay as they were', async () => {
  const s = await setup({ 'a.md': '- [ ] Write #now\n- [ ] Offer #wf\n- [ ] Tax #now 🛫 2026-12-20\n- [ ] Room #now #a/home' });
  const v = await s.view({ group: 'area' });
  assert.deepEqual(v.home, { waiting: ['a.md:1'], snoozed: ['a.md:2'] });
  assert.deepEqual(v.counts, { now: 3, next: 0, later: 0, inbox: 0, snoozed: 0, wf: 1 });
  assert.deepEqual(count(v), [2, 1, 1]);
  for (const view of ['inbox', 'all', 'daily', 'done']) assert.equal((await s.view({ view })).home, undefined, view);
  const daily = await s.view({ view: 'daily' });
  assert.equal(daily.sections.flatMap((x) => x.tasks).length, 3);
});
