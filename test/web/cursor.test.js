import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCursor } from '../../web/cursor.js';

const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');

test('⌘← goes back to the row before the last jump, again to the first row', () => {
  const c = createCursor();
  c.settle('focus', 0);
  for (const i of [1, 2, 3, 4]) { c.step(); c.settle('focus', i); }
  // ⏎ on row 4 takes the task to the top, and the cursor with it.
  c.settle('focus', 0);
  assert.equal(c.left('focus', 0, 9), 4);
  c.settle('focus', 4);
  // ⌘ may be let go and pressed again in between.
  c.key('Meta');
  c.key('before');
  assert.equal(c.left('focus', 4, 9), 0, 'twice in a row');
  c.settle('focus', 0);
  // Another key in between: the place is still known.
  c.key('down');
  c.step();
  c.settle('focus', 1);
  assert.equal(c.left('focus', 1, 9), 4);
});

test('steps do not overwrite the place, jumps do; a row that is gone is the last one', () => {
  const c = createCursor();
  c.settle('focus', 2);
  c.settle('focus', 8);
  for (const i of [7, 6]) { c.step(); c.settle('focus', i); }
  assert.equal(c.left('focus', 6, 9), 2);
  c.settle('focus', 2);
  c.key('last');
  c.settle('focus', 8);
  c.key('done');
  assert.equal(c.left('focus', 8, 9), 2);
  c.settle('focus', 2);
  c.key('last');
  c.settle('focus', 8);
  c.settle('focus', 1);
  assert.equal(c.left('focus', 1, 5), 4, 'the list is shorter now');
});

test('without an earlier place, or already on it, ⌘← goes to the first row', () => {
  const c = createCursor();
  c.settle('focus', 0);
  for (const i of [1, 2]) { c.step(); c.settle('focus', i); }
  assert.equal(c.left('focus', 2, 9), 0);
  c.settle('focus', 0);
  c.key('last');
  c.settle('focus', 8);
  c.key('done');
  c.settle('focus', 0);
  c.key('done');
  assert.equal(c.left('focus', 8, 9), 0);
});

test('each view has its own place; a search ends at the row before it', () => {
  const c = createCursor();
  c.settle('focus', 5);
  c.settle('inbox', 0);
  c.settle('inbox', 3);
  assert.equal(c.left('inbox', 3, 9), 0);
  c.key('done');
  // Back home, on the task found by the search.
  c.settle('focus leo', 0);
  c.settle('focus', 7);
  assert.equal(c.left('focus', 7, 9), 5);
});

test('a list that changed by itself is no jump', () => {
  const c = createCursor();
  c.settle('focus', 2);
  c.settle('focus', 6);
  c.changed();
  c.settle('focus', 7);
  assert.equal(c.left('focus', 7, 9), 2);
});

test('⏎ on the active task pauses it as . does, and a held key does nothing', () => {
  assert.match(js, /activate: \(e\) => \{\n {4}if \(e\.repeat\) return null;\n {4}if \(offered\(\)\) return tour\('start'\);\n {4}if \(onUpdate\(\)\) return updateYes\(\);\n {4}if \(e\.key === 'Enter' && linkAt\(\)\) return openAt\(e\);\n {4}return selected\(\)\?\.active \? RUN\.pause\(\) : act\(selected\(\), 'activate'\);/);
  assert.doesNotMatch(js, /Already working on it/);
  assert.match(js, /if \(item && !item\.active && !item\.done\) await act\(item, 'activate'\);/);
});

test('after ! the digit counts by its key, with Shift still held, and ! held down is no 1', () => {
  assert.match(js, /if \(state\.chord === 'priority' && e\.repeat\) return;/);
  assert.match(js, /const digit = state\.chord === 'priority' && \/\^\(\?:Digit\|Numpad\)\(\\d\)\$\/\.exec\(e\.code\)\?\.\[1\];/);
});

test('the page tells the cursor which command ran, so ⌘← twice is known with ⌘ let go in between', () => {
  assert.match(js, /cursor\.key\(id \?\? e\.key\);/);
  assert.match(js, /before: \(e\) => \(e\.repeat \? null : back\(\)\),/);
});
