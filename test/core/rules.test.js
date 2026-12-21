import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile } from '../../core/file.js';
import { isTroTask, statusTypesFromSettings, areaFromPath } from '../../core/rules.js';

const types = statusTypesFromSettings({
  coreStatuses: [{ symbol: ' ', type: 'TODO' }, { symbol: 'x', type: 'DONE' }],
  customStatuses: [{ symbol: '/', type: 'IN_PROGRESS' }, { symbol: '-', type: 'CANCELLED' }, { symbol: 'x', type: 'TODO' }, { symbol: 'i', type: 'TODO' }],
});

const tracked = (path, text) => parseFile(path, text).tasks.filter((t) => isTroTask(t, types)).map((t) => t.description);

test('status types: first registration wins, unknown symbols are TODO', () => {
  assert.equal(types.get('x'), 'DONE');
  assert.equal(types.get('i'), 'TODO');
  assert.equal(types.get('?') ?? 'TODO', 'TODO');
});

test('only open TODO-type tasks are tracked', () => {
  assert.deepEqual(tracked('a.md', '- [ ] a\n- [x] b\n- [/] c\n- [-] d\n- [?] e\n- [i] f\n- [S] g'), ['a', 'e']);
});

test('#ignore and #l exclude, #later does not', () => {
  assert.deepEqual(tracked('a.md', '- [ ] a #ignore\n- [ ] b #l\n- [ ] c #later'), ['c #later']);
});

test('excluded paths, day plan headings and doNotTrackTasks files', () => {
  assert.deepEqual(tracked('_org/Templates/t.md', '- [ ] a'), []);
  assert.deepEqual(tracked('copilot/copilot-conversations/x.md', '- [ ] a'), []);
  assert.deepEqual(tracked('a.md', '## Day plan\n- [ ] a\n## Notes\n- [ ] b'), ['b']);
  assert.deepEqual(tracked('a.md', '---\ndoNotTrackTasks: true\n---\n- [ ] a'), []);
});

test('files under Areas/ name their area, as in the TRO process ceremony', () => {
  assert.equal(areaFromPath('Areas/Home/Tasks.md'), 'home');
  assert.equal(areaFromPath('Areas/Music/Ideas.md'), 'music');
  assert.equal(areaFromPath('Areas/Volunteering/Group/Tasks.md'), 'club');
  assert.equal(areaFromPath('Areas/Work/Bakery/Todos.md'), 'bakery');
  assert.equal(areaFromPath('Areas/Work/Acme/_Todos.md'), 'acme');
  assert.equal(areaFromPath('Areas/Books/List.md'), 'books');
  assert.equal(areaFromPath('Areas/Work/Notes.md'), null);
  assert.equal(areaFromPath('_org/Inbox/_Tasks.md'), null);
});
