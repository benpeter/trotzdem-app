// Subtasks in the page: the keys, the question before a parent is finished, and the search for a new parent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BY_KEY, command, deleteQuestion, endQuestion } from '../../web/commands.js';
import { TOP, moveOffers } from '../../web/move.js';

const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
const task = (id, text, x = {}) => ({ id, raw: `- [ ] ${text}`, text, note: 'Tasks', of: null, parents: [], ...x });

test('b breaks a task down, m moves it, one or several', () => {
  assert.deepEqual([BY_KEY.get('b'), BY_KEY.get('m')], ['breakDown', 'move']);
  assert.deepEqual([Boolean(command('breakDown').one), Boolean(command('move').one)], [true, false]);
});

test('m offers the tasks that have all the words, best first, but not the task, what is under it or its parent', () => {
  const tasks = [task('a:0', 'Plan the launch'), task('a:1', 'Room', { parents: ['a:0'], of: 'Plan the launch' }), task('a:2', 'Chairs', { parents: ['a:1', 'a:0'] }), task('b:0', 'Relaunch the site', { note: 'Web' }), task('b:1', 'Launch party')];
  const offered = (typed, ...items) => moveOffers(typed, items, tasks).map((x) => x.name);
  assert.deepEqual(offered('', tasks[1]), [TOP, 'Relaunch the site', 'Launch party']);
  assert.deepEqual(offered('', tasks[0]), ['Relaunch the site', 'Launch party']);
  assert.deepEqual(offered('launch', tasks[2]), ['Launch party', 'Plan the launch', 'Relaunch the site']);
  assert.deepEqual(offered('the lau', tasks[2]), ['Plan the launch', 'Relaunch the site']);
  assert.deepEqual(offered('top', tasks[1]), [TOP]);
  assert.deepEqual(offered('', tasks[1], tasks[3]), ['Launch party'], 'the top level only when all are subtasks');
  const [x] = moveOffers('party', [tasks[0]], tasks);
  assert.deepEqual([x.to, x.at, x.label], [{ id: 'b:1', raw: '- [ ] Launch party' }, [7, 8, 9, 10, 11], 'Tasks']);
  assert.equal(moveOffers('room', [tasks[3]], tasks)[0].label, 'Plan the launch · Tasks');
});

test('a parent with open subtasks asks first, and says how many', () => {
  const t = (open, x = {}) => ({ id: `a:${open}`, parents: [], subs: open ? { open, lines: open } : null, under: open, ...x });
  assert.equal(endQuestion('done', [t(1)]), 'finishes its open subtask too');
  assert.equal(endQuestion('done', [t(3)]), 'finishes its 3 open subtasks too');
  assert.equal(endQuestion('cancel', [t(2), t(0)]), 'cancels their 2 open subtasks too');
  assert.equal(endQuestion('done', [t(0)]), null);
  assert.equal(deleteQuestion([t(2, { under: 3 })]), 'deletes this task and its 2 open subtasks; the line under it stays, one level up');
  // Those that are selected themselves are no news.
  const parent = t(1, { id: 'a:0' });
  assert.equal(endQuestion('done', [parent, { id: 'a:1', parents: ['a:0'], subs: null }]), null);
  assert.match(js, /subs: true/);
});
