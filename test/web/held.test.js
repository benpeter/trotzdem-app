import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHeld, keepPlace, withSubtasks } from '../../web/held.js';
import { BY_KEY } from '../../web/commands.js';
import { movedId } from '../../core/views.js';

const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
const t = (n, x = {}) => ({ id: `a.md:${n}`, path: 'a.md', raw: `- [ ] Task ${n}`, text: `Task ${n}`, ...x });
const s = (id, ...tasks) => ({ id, title: id, tasks });
const list = (sections) => sections.map((x) => `${x.id}: ${x.tasks.map((y) => y.text.slice(5)).join(' ')}`);
const held = (...pairs) => pairs.map(([was, now]) => ({ was: `a.md:${was}`, now }));

test('a changed task stays between the rows it stood between, with its new values', () => {
  const was = [s('now', t(1), t(2), t(3)), s('later', t(4))];
  const snoozed = t(2, { raw: 'new', deferred: true });
  const next = [s('now', t(1), t(3)), s('later', t(4), snoozed)];
  const out = keepPlace(was, next, held([2, snoozed]));
  assert.deepEqual(list(out), ['now: 1 2 3', 'later: 4']);
  assert.equal(out[0].tasks[1].deferred, true);
  assert.deepEqual(list(next), ['now: 1 3', 'later: 4 2'], 'the view itself is as it was');
});

test('one that left the view altogether stays too, and so does a section that has only it', () => {
  assert.deepEqual(list(keepPlace([s('now', t(1), t(2))], [s('now', t(1))], held([2, t(2, { raw: 'new' })]))), ['now: 1 2']);
  const was = [s('pinned', t(9)), s('today', t(2)), s('now', t(3))];
  assert.deepEqual(list(keepPlace(was, [s('pinned', t(9)), s('now', t(3))], held([2, t(2)]))), ['pinned: 9', 'today: 2', 'now: 3']);
  assert.deepEqual(list(keepPlace(was, [], held([2, t(2)]))), ['today: 2']);
  assert.deepEqual(list(keepPlace([s('today', t(2)), s('now', t(3))], [s('now', t(3))], held([2, t(2)]))), ['today: 2', 'now: 3']);
});

test('a section that only the changed task would open is not shown yet', () => {
  assert.deepEqual(list(keepPlace([s('now', t(1), t(2))], [s('now', t(1)), s('later', t(2))], held([2, t(2)]))), ['now: 1 2']);
});

test('rows that come, go or move meanwhile do not take it along', () => {
  const was = [s('now', t(1), t(2), t(3), t(4))];
  assert.deepEqual(list(keepPlace(was, [s('now', t(7), t(1), t(3), t(4))], held([2, t(2)]))), ['now: 7 1 2 3 4']);
  assert.deepEqual(list(keepPlace(was, [s('now', t(3), t(4))], held([2, t(2)]))), ['now: 2 3 4'], 'the one above is gone');
  assert.deepEqual(list(keepPlace(was, [s('now', t(8), t(9))], held([2, t(2)]))), ['now: 8 2 9'], 'all others are gone');
  // A line that came in the note moves the ids below it.
  const shifted = (n) => ({ ...t(n), id: `a.md:${n + 1}` });
  assert.deepEqual(list(keepPlace(was, [s('now', shifted(1), shifted(3), shifted(4))], [{ was: 'a.md:2', now: { ...shifted(2), raw: 'new' } }])), ['now: 1 2 3 4']);
});

test('several stay in their order, and a task listed twice stays in both places', () => {
  const was = [s('now', t(1), t(2), t(3), t(4))];
  assert.deepEqual(list(keepPlace(was, [s('now', t(4))], held([1, t(1)], [2, t(2)], [3, t(3)]))), ['now: 1 2 3 4']);
  const tags = [s('#x', t(1), t(2)), s('#y', t(2), t(3))];
  assert.deepEqual(list(keepPlace(tags, [s('#x', t(1)), s('#y', t(3)), s('#z', t(2))], held([2, t(2)]))), ['#x: 1 2', '#y: 2 3']);
});

test('how old an old task is stays with it', () => {
  const [{ tasks: [x] }] = keepPlace([s('letgo', t(1, { age: 95 }))], [s('area:', t(1, { raw: 'new' }))], held([1, t(1, { raw: 'new' })]));
  assert.equal(x.age, 95);
});

const view = (...sections) => ({ sections, counts: {} });
test('held until the cursor leaves; what comes in meanwhile keeps it in place', () => {
  const h = createHeld();
  const first = h.show('list', view(s('now', t(1), t(2), t(3))));
  assert.deepEqual(h.asks('list'), []);
  h.hold('list', [t(2)]);
  assert.deepEqual(h.asks('list'), [{ id: 'a.md:2', raw: '- [ ] Task 2' }]);
  const now = t(2, { raw: 'later' });
  const second = h.show('list', { ...view(s('now', t(1), t(3)), s('later', now)), held: [{ was: 'a.md:2', now }] }, first);
  assert.deepEqual(list(second.sections), ['now: 1 2 3']);
  assert.ok(h.has('a.md:2') && !h.has('a.md:1'));
  // Another change, then someone else's.
  h.hold('list', [now]);
  assert.deepEqual(h.asks('list'), [{ id: 'a.md:2', raw: 'later' }]);
  const down = { ...t(2, { raw: 'later' }), id: 'a.md:3' };
  const third = h.show('list', { ...view(s('now', t(1), { ...t(3), id: 'a.md:4' }), s('later', down)), held: [{ was: 'a.md:2', now: down }] }, second);
  assert.deepEqual(list(third.sections), ['now: 1 2 3']);
  assert.ok(h.has('a.md:3') && !h.has('a.md:2'));
  assert.deepEqual(list(h.letGo().sections), ['now: 1 3', 'later: 2']);
  assert.ok(!h.any());
  assert.deepEqual(h.asks('list'), []);
});

test('an answer that was on its way already does not let the row jump', () => {
  const h = createHeld();
  const first = h.show('list', view(s('now', t(1), t(2), t(3))));
  h.hold('list', [t(2)]);
  const late = h.show('list', view(s('now', t(1), t(2), t(3))), first);
  assert.ok(h.has('a.md:2'));
  // One about a task that was held before.
  const other = h.show('list', { ...view(s('now', t(1), t(3)), s('later', t(2))), held: [{ was: 'a.md:9', now: null }] }, late);
  assert.deepEqual(list(other.sections), ['now: 1 2 3']);
});

test('it ends with the task, and with the list', () => {
  const h = createHeld();
  const first = h.show('list', view(s('now', t(1), t(2))));
  h.hold('list', [t(2)]);
  // Finished or deleted in the note.
  assert.deepEqual(list(h.show('list', { ...view(s('now', t(1))), held: [{ was: 'a.md:2', now: null }] }, first).sections), ['now: 1']);
  assert.ok(!h.any());
  h.hold('list', [t(1)]);
  assert.deepEqual(h.asks('other'), []);
  assert.deepEqual(list(h.show('other', view(s('x', t(5))), first).sections), ['x: 5']);
  assert.ok(!h.any());
});

test('done, cancel, delete, work on and the order of pins act at once; tab is ↓ in the list', () => {
  assert.match(js, /const AT_ONCE = \['done', 'cancel', 'delete', 'activate', 'pause', 'reopen', 'stay', 'pinUp', 'pinDown', 'move'\]/);
  assert.deepEqual([BY_KEY.get('Tab'), BY_KEY.get('⇧Tab')], ['down', 'up']);
  assert.equal(BY_KEY.get('⌘ArrowLeft'), 'before');
});

test('a subtask stays indented where it is, also when it gets a place of its own meanwhile', () => {
  const was = [s('now', t(1), t(2, { depth: 1, of: null }), t(3))];
  const due = t(2, { raw: 'new', depth: 0, of: null });
  const next = [s('today', { ...due, of: 'Task 1' }), s('now', t(1), { ...due, depth: 1 }, t(3))];
  const out = keepPlace(was, next, held([2, due]));
  assert.deepEqual(list(out), ['now: 1 2 3']);
  assert.equal(out[0].tasks[1].depth, 1);
  // Where it stood by itself it still names its parent.
  assert.equal(keepPlace([s('today', { ...t(2), depth: 0, of: 'Task 1' })], next, held([2, due]))[0].tasks[0].of, 'Task 1');
});

test('a parent that is held keeps the subtasks shown under it', () => {
  const rows = [t(1), t(2, { depth: 1 }), t(3, { depth: 2 }), t(4), t(5, { depth: 1 })];
  assert.deepEqual(withSubtasks([rows[0]], [s('now', ...rows)]).map((x) => x.id), ['a.md:1', 'a.md:2', 'a.md:3']);
  assert.deepEqual(withSubtasks([rows[1], rows[2]], [s('now', ...rows)]).map((x) => x.id), ['a.md:2', 'a.md:3']);
});

test('a copy stands below its original with its subtasks, until the cursor leaves it', () => {
  const h = createHeld();
  const sub = (n, x) => t(n, { depth: 1, ...x });
  const shown = h.show('list', view(s('top3', t(1), sub(2)), s('now', t(5))));
  // In the note 3 and 4 are the copy; the view has it where it belongs.
  const next = view(s('top3', t(1), sub(2)), s('now', t(5), t(3), sub(4)), s('today', t(4, { of: 'Task 3' })));
  const now = h.place('list', h.show('list', next, shown), [{ of: 'a.md:1', item: t(3) }]);
  assert.deepEqual(list(now.sections), ['top3: 1 2 3 4', 'now: 5']);
  assert.deepEqual(now.sections[0].tasks.map((x) => x.depth ?? 0), [0, 1, 0, 1]);
  assert.deepEqual(['a.md:3', 'a.md:4', 'a.md:1'].map(h.has), [true, true, false]);
  // It stays there when something else changes meanwhile.
  assert.deepEqual(list(h.show('list', { ...next, held: [{ was: 'a.md:3', now: t(3) }, { was: 'a.md:4', now: t(4) }] }, now).sections), ['top3: 1 2 3 4', 'now: 5']);
  assert.equal(now.sections[0].tasks[2].copied, null, 'its tier is shown once it is another');
  assert.equal(h.letGo().sections.length, 3);
});

test('a copy the list has no place for shows all the same, below the original or over the list', () => {
  const h = createHeld();
  const done = view(s('Mon', t(1), t(9)));
  assert.deepEqual(list(h.place('list', done, [{ of: 'a.md:1', item: t(2) }]).sections), ['Mon: 1 2 9']);
  // The original is the task one works on, which is in no section.
  const card = h.place('list', view(s('now', t(5), t(2))), [{ of: 'a.md:1', item: t(2) }]);
  assert.deepEqual([list(card.sections), card.sections[0].title], [['copy: 2', 'now: 5'], 'Copy']);
  // Listed twice: where the cursor is. Under a parent it stays indented there.
  const twice = view(s('today', t(1, { of: 'Plan' })), s('now', t(8), t(1, { depth: 1 })));
  const at = h.place('list', twice, [{ of: 'a.md:1', item: t(2) }], 'now');
  assert.deepEqual([list(at.sections), at.sections[1].tasks[2].depth], [['today: 1', 'now: 8 1 2'], 1]);
  assert.deepEqual(list(h.place('list', view(s('now', t(1), t(3), t(2), t(4))), [{ of: 'a.md:1', item: t(2) }, { of: 'a.md:3', item: t(4) }]).sections), ['now: 1 2 3 4']);
});

test('of two tasks with the same line each stays itself when lines come above them', () => {
  const same = (n) => t(n, { raw: '- [ ] Same' });
  assert.equal(movedId('a.md:2', [same(1), same(2)], [t(1), same(2), same(3)]), 'a.md:3');
  assert.equal(movedId('a.md:1', [same(1), same(2)], [t(1), same(2), same(3)]), 'a.md:2');
  assert.equal(movedId('a.md:1', [same(1)], [same(1), same(2)]), 'a.md:1', 'the copy that was just made');
});
