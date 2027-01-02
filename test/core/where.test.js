import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile } from '../../core/file.js';
import { parseWhere, whereLine } from '../../core/where.js';

const where = (text) => parseFile('a.md', text).tasks.map((t) => t.where?.text ?? null);

test('where you stopped is a bullet with a pause sign, with or without the emoji selector', () => {
  assert.equal(parseWhere('\t- ⏸️ page 4, the table').text, 'page 4, the table');
  assert.equal(parseWhere('  * ⏸ page 4').text, 'page 4');
  assert.equal(parseWhere('- page 4 ⏸️'), null);
  assert.equal(parseWhere('- [ ] ⏸️ a task'), null);
});

test('it is no task, not even with a checkbox in its text', () => {
  const f = parseFile('a.md', '- [ ] A\n\t- ⏸️ [ ] ask Priya');
  assert.deepEqual(f.tasks.map((t) => t.description), ['A']);
  assert.equal(f.tasks[0].where.text, '[ ] ask Priya');
});

test('a task has the one under it, among its other bullets too; a subtask keeps its own', () => {
  assert.deepEqual(where('- [ ] A\n\t- a note\n\t- ⏸️ here\n- [ ] B'), ['here', null]);
  assert.deepEqual(where('- [ ] A\n  - [ ] sub\n    - ⏸️ in the subtask\n- [ ] B'), [null, 'in the subtask', null]);
  assert.deepEqual(where('- [ ] A\n  - a note\n    - ⏸️ under the note'), [null]);
  assert.deepEqual(where('- [ ] A\n\t- ⏸️ first\n\t- ⏸️ second'), ['first']);
  assert.deepEqual(where('- [ ] A\n\n# Next\n\t- ⏸️ loose'), [null]);
  assert.deepEqual(where('- [ ] A\n- ⏸️ not under it'), [null]);
  assert.deepEqual(where('> - [ ] A\n> \t- ⏸️ quoted'), ['quoted']);
  assert.deepEqual(parseFile('a.md', '- [ ] A\r\n\t- ⏸️ here\r\n').tasks[0].where, { line: 1, raw: '\t- ⏸️ here', text: 'here' });
});

test('a new one takes the indentation of the bullets under the task, else of the file, else a tab', () => {
  assert.equal(whereLine(['- [ ] A'], 0, 'x'), '\t- ⏸️ x');
  assert.equal(whereLine(['- [ ] A', '    - note'], 0, 'x'), '    - ⏸️ x');
  assert.equal(whereLine(['- [ ] A', '- [ ] B', '  - note'], 0, 'x'), '  - ⏸️ x');
  assert.equal(whereLine(['- top', '  - [ ] A'], 1, 'x'), '    - ⏸️ x');
  assert.equal(whereLine(['* [ ] A'], 0, 'x'), '\t* ⏸️ x');
  assert.equal(whereLine(['> - [ ] A'], 0, 'x'), '> \t- ⏸️ x');
  // Under a numbered item two spaces are not enough to be inside it.
  assert.equal(whereLine(['1. [ ] A', '- B', '  - note'], 0, 'x'), '   - ⏸️ x');
});

test('a line separator in where you stopped belongs to it', () => {
  assert.equal(parseWhere('\t- ⏸️ page 4\u2028the table').text, 'page 4\u2028the table');
});
