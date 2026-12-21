import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile } from '../../core/file.js';
import {
  areaFromPath, foldersText, isTroTask, parseFolders, statusTypesFromSettings,
} from '../../core/rules.js';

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

const FOLDERS = { 'Areas/Home': 'home', 'Areas/Volunteering': 'club', 'Areas/Work': 'work', 'Areas/Work/Bakery': 'bakery' };

test('a folder names the area of the files in it, as the settings map them; the deepest one counts', () => {
  assert.equal(areaFromPath('Areas/Home/Tasks.md', FOLDERS), 'home');
  assert.equal(areaFromPath('Areas/Volunteering/Group/Tasks.md', FOLDERS), 'club');
  assert.equal(areaFromPath('Areas/Work/Notes.md', FOLDERS), 'work');
  assert.equal(areaFromPath('Areas/Work/Bakery/Todos.md', FOLDERS), 'bakery');
  assert.equal(areaFromPath('Areas/Homework/Todos.md', FOLDERS), null);
  assert.equal(areaFromPath('_org/Inbox/_Tasks.md', FOLDERS), null);
  assert.equal(areaFromPath('Areas/Home/Tasks.md'), null);
});

test('tasks carry the area of their folder', () => {
  assert.equal(parseFile('Areas/Home/a.md', '- [ ] a', FOLDERS).tasks[0].folderArea, 'home');
  assert.equal(parseFile('a.md', '- [ ] a', FOLDERS).tasks[0].folderArea, null);
});

test('the folder map as one line of text and back', () => {
  assert.equal(foldersText({ 'Areas/Home': 'home', 'Areas/Work': 'work' }), 'Areas/Home = home, Areas/Work = work');
  assert.deepEqual(parseFolders(' Areas/Home/ = home,Areas/My work = #a/work, '), { 'Areas/Home': 'home', 'Areas/My work': 'work' });
  assert.deepEqual(parseFolders(''), {});
  for (const s of ['Areas/Home', 'Areas/Home = two words', '= home', 'Areas/Home =']) assert.equal(parseFolders(s), null, s);
});
