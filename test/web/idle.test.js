import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createIdle } from '../../web/idle.js';

// A clock that only goes when it is told to.
function setup(options = {}) {
  let time = 0;
  let timers = [];
  const closed = [];
  const idle = createIdle({
    after: 15_000, done: () => closed.push(time / 1000), now: () => time,
    set: (fn, ms) => { const t = { fn, at: time + ms }; timers.push(t); return t; }, clear: (t) => { timers = timers.filter((x) => x !== t); }, ...options,
  });
  const go = (s) => {
    const end = time + s * 1000;
    for (let t; (t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]);) { timers = timers.filter((x) => x !== t); time = t.at; t.fn(); }
    time = end;
  };
  return { idle, go, closed, timers: () => timers.length, asleep: (s) => { time += s * 1000; } };
}

test('15 seconds without typing end it, once', () => {
  const { idle, go, closed, timers } = setup();
  idle.start('');
  go(14.9);
  assert.deepEqual(closed, []);
  go(60);
  assert.deepEqual([closed, timers()], [[15], 0]);
});

test('typing stops the clock; empty again, it starts anew; with text it never ends', () => {
  const { idle, go, closed } = setup();
  idle.start('');
  go(14);
  idle.typed('p');
  go(3600);
  assert.deepEqual(closed, []);
  idle.typed('');
  go(14);
  assert.deepEqual(closed, []);
  go(1);
  assert.deepEqual(closed, [3629]);
});

test('a line that is offered for editing is text', () => {
  const { idle, go, closed } = setup();
  idle.start('page 4, the table');
  go(3600);
  assert.deepEqual(closed, []);
});

test('an input method that is composing counts as typing, also before there is a letter', () => {
  const { idle, go, closed } = setup();
  idle.start('');
  go(10);
  idle.composing(true, '');
  go(60);
  assert.deepEqual(closed, []);
  idle.composing(false, '');
  go(15);
  assert.deepEqual(closed, [85]);
});

test('with VoiceOver it does not end by itself; turned off, the time starts then', () => {
  const { idle, go, closed } = setup();
  idle.hold(true);
  idle.start('');
  go(3600);
  assert.deepEqual(closed, []);
  idle.hold(false);
  go(14);
  assert.deepEqual(closed, []);
  go(1);
  assert.deepEqual(closed, [3615]);
});

test('closed another way, nothing comes later; a timer the window held back is made up for', () => {
  const { idle, go, closed, asleep } = setup();
  idle.start('');
  idle.stop();
  go(60);
  assert.deepEqual(closed, []);
  idle.hold(true);
  idle.hold(false);
  go(60);
  assert.deepEqual(closed, [], 'nothing to start again');
  idle.start('');
  asleep(20);
  idle.look();
  assert.equal(closed.length, 1);
  idle.look();
  assert.equal(closed.length, 1);
});

test('only the questions where you stopped and for the first step have the clock, and the Mac app says whether VoiceOver is on', async () => {
  const [app, main] = await Promise.all(['web/app.js', 'mac/main.swift'].map((f) => readFile(new URL(`../../${f}`, import.meta.url), 'utf8')));
  assert.equal(app.match(/whereClock\.start\(/g)?.length, 2);
  assert.match(app, /function askWhere[\s\S]{0,400}whereClock\.start\(/);
  assert.match(app, /function askStep[\s\S]{0,400}whereClock\.start\(/);
  assert.match(app, /function closePrompt\(\) \{\n  whereClock\.stop\(\)/);
  assert.match(main, /tro\.voiceOver\(/);
});
