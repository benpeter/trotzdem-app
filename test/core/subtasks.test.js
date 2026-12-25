// Subtasks: indented task lines under a task, in the lists and in what they take from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile } from '../../core/file.js';
import { allView, doneView, facets, finished, focusView, groupView, inboxView, oldTasks, reviewView } from '../../core/views.js';
import { childIndent, reindent } from '../../core/where.js';

const today = '2026-12-15';
const parse = (lines, path = 'a.md') => parseFile(path, [lines].flat().join('\n'), { 'Areas/Home': 'home' }).tasks;
const open = (tasks) => tasks.filter((t) => t.status === ' ');
// Each section with its rows: the first word, indented, with the parent's first word where it is named.
const look = (v) => v.sections.map((s) => [s.id, s.tasks.map((t) => `${'>'.repeat(t.depth)}${t.text.split(' ')[0]}${t.of ? ` (${t.of.split(' ')[0]})` : ''}`)]);
const home = (lines, more) => focusView(open(parse(lines)), today, more);

test('a task knows what it is under, in any indentation, and how many of its subtasks are done', () => {
  const [a, b, c, d, e, f] = parse(['- [ ] A', '\t- a note', '\t\t- [ ] B', '\t- [x] C', '\t- [-] D', '\t- [ ] E', '- [ ] F']);
  assert.deepEqual([a, b, c, d, e, f].map((t) => t.parents), [[], ['a.md:0'], ['a.md:0'], ['a.md:0'], ['a.md:0'], []]);
  assert.deepEqual([a.subs.done, a.subs.all, a.subs.open], [1, 3, ['a.md:2', 'a.md:5']]);
  assert.deepEqual([b.subs, f.subs], [null, null]);
  assert.equal(b.parent.text, 'A');
  const deep = parse(['1. [ ] A', '   - [ ] B', '     - [ ] C']);
  assert.deepEqual(deep.map((t) => t.parents), [[], ['a.md:0'], ['a.md:1', 'a.md:0']]);
  assert.deepEqual([deep[0].subs.all, deep[0].subs.open.length], [1, 2]);
  // After a paragraph of its own a list begins anew.
  assert.deepEqual(parse(['- [ ] A', '', 'Text', '', '  - [ ] B'])[1].parents, []);
});

test('subtasks stand indented under their parent, which says how many are done, and not in the inbox', () => {
  const v = home(['- [ ] Plan the launch #now #p/launch #a/work', '  - [ ] Book a room', '    - [ ] Ask Mira', '  - [x] Pick a day ✅ 2026-12-14', '- [ ] Bread #now']);
  assert.deepEqual(look(v), [['now', ['Plan', '>Book', '>>Ask', 'Bread']]]);
  const [plan, book] = v.sections[0].tasks;
  assert.deepEqual([plan.subs, book.subs], [{ done: 1, all: 2, open: 2, lines: 2 }, { done: 0, all: 1, open: 1, lines: 1 }]);
  assert.deepEqual([book.tier, book.project, book.area], ['now', 'launch', 'work']);
  assert.deepEqual(book.inherited, { tier: 'now', area: 'work', project: 'launch', wf: false });
  assert.deepEqual([v.counts.now, v.counts.inbox], [2, 0]);
});

test('one that is due, pinned or in the top 3 stands there too, with its parent; in one section nobody is twice', () => {
  const v = home([
    '- [ ] Plan the launch #now', '  - [ ] Room #top3', '  - [ ] Cake 📅 2026-12-15', '  - [ ] Songs 📅 2026-12-20',
    '- [ ] Tax #top3 #now', '  - [ ] Receipts #top3', '- [ ] Garden #next', '  - [ ] Seeds 📅 2026-12-10', '  - [ ] Soil',
  ]);
  assert.deepEqual(look(v), [
    ['top3', ['Room (Plan)', 'Tax', '>Receipts']], ['overdue', ['Seeds (Garden)']], ['today', ['Cake (Plan)']], ['now', ['Plan', '>Room', '>Cake', '>Songs']],
  ]);
});

test('the task under way: its open subtasks stand right below it; an active subtask names its parent', () => {
  const v = home(['- [ ] Plan the launch #now #doing', '  - [ ] Room', '    - [ ] Chairs', '  - [ ] Cake 📅 2026-12-15']);
  assert.deepEqual(look(v), [['subtasks', ['Room', '>Chairs', 'Cake']], ['today', ['Cake (Plan)']]]);
  const sub = home(['- [ ] Plan the launch #now', '  - [ ] Room #doing']);
  assert.equal(sub.active.of, 'Plan the launch');
  assert.deepEqual(look(sub), [['now', ['Plan', '>Room']]]);
});

test('a tier or waiting of its own that is another than the parent\'s gives a subtask a place of its own', () => {
  assert.deepEqual(look(home(['- [ ] Hear from Oskar #wf', '  - [ ] Remind #now', '  - [ ] Read'])), [['now', ['Remind (Hear)']], ['waiting', ['Hear', '>Remind', '>Read']]]);
  assert.deepEqual(look(home(['- [ ] Plan #now', '  - [ ] Offer #wf', '  - [ ] Poster #later'])), [['now', ['Plan', '>Offer', '>Poster']], ['waiting', ['Offer (Plan)']]]);
});

test('a snoozed parent takes its subtasks along, but for one that is due; a snoozed subtask is away on its own', () => {
  assert.deepEqual(look(home(['- [ ] Plan #now 🛫 2027-01-05', '  - [ ] Room', '  - [ ] Cake 📅 2026-12-15'])), [['today', ['Cake (Plan)']]]);
  const v = home(['- [ ] Plan #now', '  - [ ] Room 🛫 2027-01-05', '  - [ ] Cake']);
  assert.deepEqual(look(v), [['now', ['Plan', '>Cake']]]);
  assert.equal(v.sections[0].tasks[0].subs.all, 2);
});

test('an open subtask of a finished task stands on its own and keeps what it took from it', () => {
  assert.deepEqual(look(home(['- [x] Plan #now #a/work ✅ 2026-12-14', '  - [ ] Room'])), [['now', ['Room (Plan)']]]);
});

test('a filter and a search find a subtask by what it takes from its parent, or alone with its parent\'s name', () => {
  const tasks = open(parse(['- [ ] Plan the launch #now #p/launch #a/work', '  - [ ] Room for forty', '  - [ ] Cake #ctx/shop', '- [ ] Room at home #now']));
  const at = (filter) => look(allView(tasks, today, { filter }));
  assert.deepEqual(at({ project: 'launch' }), [['now', ['Plan', '>Room', '>Cake']]]);
  assert.deepEqual(at({ area: 'work', q: 'room' }), [['now', ['Room (Plan)']]]);
  assert.deepEqual(at({ q: 'room' }), [['now', ['Room (Plan)', 'Room']]]);
  assert.deepEqual(at({ tag: '#ctx/shop' }), [['now', ['Cake (Plan)']]]);
  assert.deepEqual(at({ q: 'launch' }), [['now', ['Plan']]]);
  assert.deepEqual(facets(tasks).projects, [['launch', 3]]);
});

test('all tasks and the inbox: each once in a section, an inbox task with its subtasks', () => {
  const tasks = open(parse(['- [ ] Trip', '  - [ ] Tent', '  - [ ] Train #next', '- [ ] Hear from Oskar #wf', '  - [ ] Read']));
  assert.deepEqual(look(allView(tasks, today)), [['next', ['Train (Trip)']], ['inbox', ['Trip', '>Tent', '>Train']], ['waiting', ['Hear', '>Read']]]);
  const inbox = inboxView(tasks, today);
  assert.deepEqual([look(inbox), inbox.counts.inbox], [[['a.md', ['Trip', '>Tent', '>Train']]], 1]);
});

test('reviews: a subtask comes with its parent, a dated one also on its day, an old one is not asked about by itself', () => {
  const tasks = open(parse(['- [ ] Plan #now 📅 2026-12-30', '  - [ ] Room', '  - [ ] Cake 📅 2026-12-16', '- [ ] Garden #later ➕ 2026-01-01', '  - [ ] Seeds ➕ 2026-01-01']));
  assert.deepEqual(look(reviewView('daily', tasks, today)), [['week', ['Cake (Plan)']], ['later', ['Plan', '>Room', '>Cake']]]);
  assert.deepEqual(look(reviewView('monthly', tasks, today)), [['area:', ['Garden', '>Seeds']]]);
  assert.deepEqual(oldTasks(tasks, today).map((t) => t.description), ['Garden #later']);
  assert.deepEqual(look(reviewView('weekly', tasks, today, { old: () => true })), [['letgo', ['Garden', '>Seeds']]]);
});

test('grouped, a subtask stands in the group it has itself, else with its parent', () => {
  const tasks = open(parse(['- [ ] Plan #now #ctx/desk', '  - [ ] Room #agenda/mira', '  - [ ] Cake 📅 2026-12-16', '    - [ ] Candles', '- [ ] Bread #now']));
  const by = (g) => look(groupView(allView(tasks, today), g, today)).map(([id, x]) => [id.split(':').at(-1), x]);
  assert.deepEqual(by('due'), [['tomorrow', ['Cake (Plan)', '>Candles']], ['none', ['Plan', '>Room', '>Cake', '>>Candles', 'Bread']]]);
  assert.deepEqual(by('person'), [['@mira', ['Room (Plan)']], ['', ['Plan', '>Room', '>Cake', '>>Candles', 'Bread']]]);
});

test('what is done today shows under its parent, and what got done names it once', () => {
  const all = parse(['- [ ] Plan #now', '  - [x] Room ✅ 2026-12-15', '  - [ ] Cake']);
  const done = all.filter((t) => t.status === 'x').map(finished);
  assert.deepEqual(look(focusView(open(all), today, { done })), [['now', ['Plan', '>Room', '>Cake']]]);
  const v = doneView(done, open(all), today, { period: 'today' });
  assert.deepEqual([look(v)[0][1], v.done.count], [['Room (Plan)'], 1]);
});

test('a new one is indented as the note does it, and moved lines keep their steps', () => {
  assert.equal(childIndent(['- [ ] A', '    - x', '- [ ] B'], 2), '    ');
  assert.equal(childIndent(['- [ ] A'], 0), '\t');
  assert.equal(childIndent(['1. [ ] A', '- [ ] B', '  - x'], 0), '   ');
  assert.equal(childIndent(['> - [ ] A', '>   - x'], 0), '>   ');
  assert.deepEqual(reindent(['  - [ ] A', '    - ⏸️ here', '', '      - [ ] B'], '  ', '\t'), ['\t- [ ] A', '\t  - ⏸️ here', '', '\t\t- [ ] B']);
  assert.deepEqual(reindent(['\t- [ ] A', '\t\t- [ ] B'], '\t', ''), ['- [ ] A', '\t- [ ] B']);
  assert.deepEqual(reindent(['- [ ] A', '\t- [ ] B'], '', '  '), ['  - [ ] A', '      - [ ] B']);
});
