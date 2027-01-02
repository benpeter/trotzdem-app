import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTaskLine, setTag, setTier, setArea, setDate, setPriority,
  complete, cancel, setText, displayText, newTaskLine, setBlockLink, setProject, setRecurrence,
} from '../../core/task.js';

test('non-task lines parse to null', () => {
  assert.equal(parseTaskLine('- foo'), null);
  assert.equal(parseTaskLine('plain text'), null);
  assert.equal(parseTaskLine('-[ ] no space after marker'), null);
});

test('basic task with tags and dates', () => {
  const t = parseTaskLine('- [ ] Buy milk #now #a/home ➕ 2026-12-01 📅 2026-12-15');
  assert.equal(t.status, ' ');
  assert.equal(t.description, 'Buy milk #now #a/home');
  assert.deepEqual(t.tags, ['#now', '#a/home']);
  assert.equal(t.created, '2026-12-01');
  assert.equal(t.due, '2026-12-15');
  assert.equal(t.priority, '3');
});

test('trailing tags after fields belong to the description', () => {
  const t = parseTaskLine('- [ ] foo 📅 2026-12-15 #now');
  assert.equal(t.description, 'foo #now');
  assert.equal(t.due, '2026-12-15');
  assert.deepEqual(t.tags, ['#now']);
});

test('fields in the middle of the description are not parsed', () => {
  const t = parseTaskLine('- [ ] call 📅 2026-12-15 about x');
  assert.equal(t.due, null);
  assert.equal(t.description, 'call 📅 2026-12-15 about x');
});

test('priority with variation selector, recurrence, alternate date emojis', () => {
  const t = parseTaskLine('- [ ] Weekly review ⏫️ 🔁 every week when done 📆 2026-12-19 ⌛ 2026-12-18');
  assert.equal(t.priority, '1');
  assert.equal(t.recurrence, 'every week when done');
  assert.equal(t.due, '2026-12-19');
  assert.equal(t.scheduled, '2026-12-18');
  assert.equal(t.description, 'Weekly review');
});

test('block link, callout indentation, numbered lists', () => {
  const a = parseTaskLine('- [ ] foo 📅 2026-12-15 ^abc-1');
  assert.equal(a.blockLink, ' ^abc-1');
  assert.equal(a.due, '2026-12-15');
  const b = parseTaskLine('> - [x] done thing ✅ 2026-12-01');
  assert.equal(b.status, 'x');
  assert.equal(b.done, '2026-12-01');
  assert.equal(parseTaskLine('1. [ ] numbered').description, 'numbered');
});

test('duplicate fields: the leftmost one wins, as in obsidian-tasks', () => {
  assert.equal(parseTaskLine('- [ ] foo 📅 2026-01-01 📅 2026-02-02').due, '2026-01-01');
});

test('a # inside a URL is not a tag', () => {
  assert.deepEqual(parseTaskLine('- [ ] see http://x/y#frag #now').tags, ['#now']);
});

test('setTag adds next to existing tags, before fields', () => {
  assert.equal(setTag('- [ ] foo #now 📅 2026-12-15', '#top3', true), '- [ ] foo #now #top3 📅 2026-12-15');
  assert.equal(setTag('- [ ] foo', '#top3', true), '- [ ] foo #top3');
  assert.equal(setTag('- [ ] foo ^b1', '#top3', true), '- [ ] foo #top3 ^b1');
  assert.equal(setTag('- [ ] foo #top3', '#top3', true), '- [ ] foo #top3');
});

test('setTag removes every occurrence of the exact tag only', () => {
  assert.equal(setTag('- [ ] foo #top3 bar #top3x 📅 2026-12-15 #top3', '#top3', false), '- [ ] foo bar #top3x 📅 2026-12-15');
});

test('setTier swaps tier tags', () => {
  assert.equal(setTier('- [ ] foo #next #a/home', 'now'), '- [ ] foo #a/home #now');
  assert.equal(setTier('- [ ] foo #now', null), '- [ ] foo');
});

test('setArea replaces the area tag', () => {
  assert.equal(setArea('- [ ] foo #now #a/home', 'acme'), '- [ ] foo #now #a/acme');
  assert.equal(setArea('- [ ] foo #a/home #now', null), '- [ ] foo #now');
});

test('setDate replaces, adds and removes date fields', () => {
  assert.equal(setDate('- [ ] foo 📅 2026-12-15 ➕ 2026-12-01', 'due', '2026-12-20'), '- [ ] foo 📅 2026-12-20 ➕ 2026-12-01');
  assert.equal(setDate('- [ ] foo #now ➕ 2026-12-01', 'due', '2026-12-20'), '- [ ] foo #now ➕ 2026-12-01 📅 2026-12-20');
  assert.equal(setDate('- [ ] foo ^b1', 'start', '2026-12-20'), '- [ ] foo 🛫 2026-12-20 ^b1');
  assert.equal(setDate('- [ ] foo 📅 2026-12-15 #now', 'due', null), '- [ ] foo #now');
  assert.equal(setDate('- [ ] foo 📅 2026-01-01 📅 2026-02-02', 'due', null), '- [ ] foo');
});

test('setPriority inserts before fields and removes', () => {
  assert.equal(setPriority('- [ ] foo #now 📅 2026-12-15', '1'), '- [ ] foo #now ⏫ 📅 2026-12-15');
  assert.equal(setPriority('- [ ] foo ⏫ 📅 2026-12-15', '0'), '- [ ] foo 🔺 📅 2026-12-15');
  assert.equal(setPriority('- [ ] foo ⏫ 📅 2026-12-15', '3'), '- [ ] foo 📅 2026-12-15');
});

test('complete and cancel set status and date', () => {
  assert.equal(complete('- [ ] foo #now', '2026-12-15'), '- [x] foo #now ✅ 2026-12-15');
  // Like Tasks: a done task has no cancelled date.
  assert.equal(complete('- [ ] foo ❌ 2026-12-10', '2026-12-15'), '- [x] foo ✅ 2026-12-15');
  assert.equal(cancel('  - [ ] foo ^b', '2026-12-15'), '  - [-] foo ❌ 2026-12-15 ^b');
});

test('setText replaces the text before trailing tags and fields', () => {
  assert.equal(setText('- [ ] old text #now 📅 2026-12-15', 'new text'), '- [ ] new text #now 📅 2026-12-15');
});

test('displayText drops tags and renders links as their label', () => {
  const t = parseTaskLine('- [ ] Read [[Notes/Plan|the plan]] and [docs](https://x.y) #now #a/home');
  assert.equal(displayText(t), 'Read the plan and docs');
  assert.equal(displayText(parseTaskLine('- [ ] See [[Kitchen plan#Colours]] #now')), 'See Kitchen plan#Colours');
});

test('displayText shows a link label with escaped brackets and #numbers as they were written', () => {
  const t = parseTaskLine('- [ ] [Re: \\[acme/web-app\\] pace (PR \\#1154)](message://%3Cx@y%3E) #now');
  assert.equal(displayText(t), 'Re: [acme/web-app] pace (PR #1154)');
  assert.deepEqual(t.tags, ['#now']);
});

test('newTaskLine stamps the created date', () => {
  assert.equal(newTaskLine('Call Anna #now', '2026-12-15'), '- [ ] Call Anna #now ➕ 2026-12-15');
});

test('setBlockLink adds, replaces and removes the block id', () => {
  assert.equal(setBlockLink('- [ ] foo #now 📅 2026-12-15', 'tro-a1b2'), '- [ ] foo #now 📅 2026-12-15 ^tro-a1b2');
  assert.equal(setBlockLink('- [ ] foo ^old', 'new'), '- [ ] foo ^new');
  assert.equal(setBlockLink('- [ ] foo ^tro-a1b2', null), '- [ ] foo');
  assert.equal(parseTaskLine('- [ ] foo ^tro-a1b2').blockId, 'tro-a1b2');
  assert.equal(parseTaskLine('- [ ] foo').blockId, null);
});

test('setProject replaces or clears the #p/ tag', () => {
  assert.equal(setProject('- [ ] A #now #p/old 📅 2026-12-15', 'new'), '- [ ] A #now #p/new 📅 2026-12-15');
  assert.equal(setProject('- [ ] A #now', 'talk'), '- [ ] A #now #p/talk');
  assert.equal(setProject('- [ ] A #now #p/talk', null), '- [ ] A #now');
});

test('setRecurrence adds, replaces or clears the 🔁 rule', () => {
  assert.equal(setRecurrence('- [ ] A #now 📅 2026-12-15', 'every week'), '- [ ] A #now 📅 2026-12-15 🔁 every week');
  assert.equal(setRecurrence('- [ ] A 🔁 every day 📅 2026-12-15', 'every month when done'), '- [ ] A 🔁 every month when done 📅 2026-12-15');
  assert.equal(setRecurrence('- [ ] A #now 🔁 every day ^b1', null), '- [ ] A #now ^b1');
  assert.equal(parseTaskLine(setRecurrence('- [ ] A #now', 'every weekday')).recurrence, 'every weekday');
});

test('a line separator or a lone carriage return in the text belongs to it: what comes after it stays as it is', () => {
  for (const sep of ['\u2028', '\u2029', '\r']) {
    const line = `- [ ] Aaa b${sep}c #now 📅 2027-01-09`;
    const t = parseTaskLine(line);
    assert.deepEqual([t.core, t.tags, t.due], [`Aaa b${sep}c`, ['#now'], '2027-01-09']);
    assert.equal(setTier(line, 'next'), `- [ ] Aaa b${sep}c #next 📅 2027-01-09`);
    assert.equal(setDate(line, 'due', '2027-02-02'), `- [ ] Aaa b${sep}c #now 📅 2027-02-02`);
    assert.equal(complete(line, '2027-01-02'), `- [x] Aaa b${sep}c #now 📅 2027-01-09 ✅ 2027-01-02`);
    assert.equal(setTag(line, '#x', true), `- [ ] Aaa b${sep}c #now #x 📅 2027-01-09`);
    assert.equal(setBlockLink(line, 'tro-1'), `${line} ^tro-1`);
    assert.equal(setText(line, 'Ddd'), '- [ ] Ddd #now 📅 2027-01-09');
  }
});

test('a tag ends at a line separator, and one at the end of the line stays there', () => {
  assert.deepEqual(parseTaskLine('- [ ] Aaa #now\u2028more #a/home').tags, ['#now', '#a/home']);
  assert.equal(setTier('- [ ] Aaa #now\u2028more', 'next'), '- [ ] Aaa\u2028more #next');
  assert.equal(setTier('- [ ] Aaa #now\r', 'next'), '- [ ] Aaa #next\r');
});
