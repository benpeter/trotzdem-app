// The labels at the right of a row give way to its title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { away, gitLabel, keeps, readable } from '../../web/fit.js';

const read = (path) => readFileSync(new URL(`../../web/${path}`, import.meta.url), 'utf8');
const label = (cls, width, text = '') => ({ width, keep: keeps(cls, text) });

test('a title keeps all it needs, or a readable part of a long one', () => {
  assert.equal(readable(80, 300), 80);
  assert.equal(readable(500, 300), 165);
  // In a wide window the labels have their place as before.
  assert.equal(readable(900, 680), 300);
});

test('labels go whole, the least telling first, until the title fits', () => {
  // The row of the report: 390 points wide, news, GitHub, person, the same as a label, area.
  const labels = [label('back changes-requested', 113), label('hub', 12), label('tag', 36, '@priya'), label('tag git', 127, '#git/changes-requested'), label('', 27, 'work')];
  assert.deepEqual(away({ room: 336, title: 200, labels }), [2, 3, 4]);
  assert.deepEqual(away({ room: 900, title: 200, labels }), []);
  assert.deepEqual(away({ room: 420, title: 200, labels }), [3, 4]);
});

test('news and the due date stay longest, and the news stays in any window', () => {
  const labels = [label('back', 113), label('tag', 90, '+a-long-project'), label('tag subs', 20, '1/3'), label('when late', 50)];
  assert.deepEqual(away({ room: 300, title: 400, labels }), [1, 2, 3]);
  assert.deepEqual(away({ room: 180, title: 400, labels }), [1, 2, 3]);
  assert.deepEqual(away({ room: 300, title: 400, labels: labels.slice(1) }), [0]);
  assert.deepEqual(away({ room: 100, title: 400, labels: [] }), []);
});

test('the label from GitHub is left out where the news says the same', () => {
  for (const [back, git] of [['changes requested', 'changes-requested'], ['checks failed', 'checks-failed'], ['conflicts', 'has-conflicts'], ['ready to merge', 'ready-to-merge']]) {
    assert.equal(gitLabel({ back, git: `#git/${git}` }), null, back);
    assert.equal(gitLabel({ back: null, git: `#git/${git}` }), `#git/${git}`);
  }
  assert.equal(gitLabel({ back: '3 comments', git: '#git/checks-failed' }), '#git/checks-failed');
  assert.equal(gitLabel({ back: null, git: null }), null);
});

test('WebKit knows user-select only with its prefix, so the list can’t be selected in the Mac app either', () => {
  for (const file of ['app.css', '../mac/welcome.html']) {
    const css = read(file);
    const plain = [...css.matchAll(/(?<!-)user-select: (\w+)/g)].map((m) => m[1]);
    assert.ok(plain.length);
    assert.deepEqual([...css.matchAll(/-webkit-user-select: (\w+)/g)].map((m) => m[1]), plain, file);
  }
});
