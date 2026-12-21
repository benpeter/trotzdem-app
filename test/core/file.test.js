import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile } from '../../core/file.js';

test('tasks carry 0-based line numbers and the raw line', () => {
  const f = parseFile('a.md', 'intro\n- [ ] one\n\n- [x] two\n');
  assert.deepEqual(f.tasks.map((t) => [t.line, t.raw]), [[1, '- [ ] one'], [3, '- [x] two']]);
  assert.equal(f.tasks[0].path, 'a.md');
  assert.equal(f.tasks[0].id, 'a.md:1');
});

test('frontmatter doNotTrackTasks is read as boolean or string', () => {
  assert.equal(parseFile('a.md', '---\ndoNotTrackTasks: true\n---\n- [ ] a').doNotTrackTasks, true);
  assert.equal(parseFile('a.md', "---\ndoNotTrackTasks: 'true'\n---\n- [ ] a").doNotTrackTasks, true);
  assert.equal(parseFile('a.md', '---\ndoNotTrackTasks: false\n---\n- [ ] a').doNotTrackTasks, false);
  assert.equal(parseFile('a.md', '- [ ] a').doNotTrackTasks, false);
});

test('tasks inside fenced code blocks and frontmatter are ignored', () => {
  const f = parseFile('a.md', '---\nx: - [ ] fm\n---\n```\n- [ ] nope\n```\n~~~js\n- [ ] nope\n~~~\n- [ ] yes');
  assert.deepEqual(f.tasks.map((t) => t.description), ['yes']);
  assert.equal(f.tasks[0].line, 9);
});

test('each task knows its preceding heading', () => {
  const f = parseFile('a.md', '- [ ] top\n# Day Plan\n- [ ] a\n## Other ##\n- [ ] b');
  assert.deepEqual(f.tasks.map((t) => t.header), [null, 'Day Plan', 'Other']);
});

test('CRLF files parse like LF files', () => {
  const f = parseFile('a.md', '# H\r\n- [ ] one\r\n');
  assert.equal(f.tasks[0].raw, '- [ ] one');
  assert.equal(f.tasks[0].header, 'H');
});

test('link list items and empty checkboxes are not tasks, as in Obsidian', () => {
  const f = parseFile('a.md', '- [z](https://x.y/#/z)\n\t- [ ]\n- [ ]   \n- [ ] real');
  assert.deepEqual(f.tasks.map((t) => t.description), ['real']);
});
