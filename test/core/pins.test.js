import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PINS_HEADER, parsePins, pinLine, resolvePins } from '../../core/pins.js';
import { parseFile } from '../../core/file.js';

test('pin lines are Obsidian block links, one per pinned task', () => {
  assert.equal(pinLine('Areas/Home/Tasks.md', 'tro-k3f9'), '- [[Areas/Home/Tasks#^tro-k3f9]]');
});

test('parsePins reads pin lines in order and skips everything else', () => {
  const text = [...PINS_HEADER, '- [[Areas/Home/Tasks#^tro-k3f9]]', 'a note', '* [[Tasks#^mine|the plan]]', '- [[NoBlock]]'].join('\n');
  const n = PINS_HEADER.length;
  assert.deepEqual(parsePins(text), [
    { path: 'Areas/Home/Tasks.md', id: 'tro-k3f9', line: n, raw: '- [[Areas/Home/Tasks#^tro-k3f9]]' },
    { path: 'Tasks.md', id: 'mine', line: n + 2, raw: '* [[Tasks#^mine|the plan]]' },
  ]);
  assert.deepEqual(parsePins(''), []);
});

test('resolvePins finds tasks by block id, by full or short path, and drops the rest', () => {
  const tasks = [
    ...parseFile('Areas/X/Tasks.md', '- [ ] one ^b1\n- [ ] two ^b2').tasks,
    ...parseFile('Other.md', '- [ ] three ^b1').tasks,
  ];
  const pins = [{ path: 'Tasks.md', id: 'b2' }, { path: 'Other.md', id: 'b1' }, { path: 'Areas/X/Tasks.md', id: 'b1' }, { path: 'Gone.md', id: 'x' }];
  assert.deepEqual(resolvePins(pins, tasks).map((t) => t.description), ['two', 'three', 'one']);
});
