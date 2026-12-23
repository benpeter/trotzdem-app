import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headline, inShort, notice } from '../../web/meetings.js';

const at = (min) => 1_800_000_000_000 + min * 60e3;
const m = (x) => ({ id: 'a', source: 'calendar', title: 'Weekly with Mira', start: at(10), end: at(40), phase: 'soon', count: 3, names: ['Mira'], ...x });
const time = (t) => (t === at(10) ? '14:00' : '?');

test('the headline of a meeting: how long until then, now, and next while another runs', () => {
  assert.equal(headline(m(), { now: at(0), time }), 'In 10 min: Weekly with Mira');
  assert.equal(headline(m(), { now: at(9.2), time }), 'In 1 min: Weekly with Mira');
  assert.equal(headline(m(), { now: at(10), time }), 'Now: Weekly with Mira', 'before the page heard of it');
  assert.equal(headline(m({ phase: 'now' }), { now: at(12), time }), 'Now: Weekly with Mira');
  assert.equal(headline(m(), { now: at(0), running: true, time }), 'Next, 14:00: Weekly with Mira');
  assert.equal(headline(m({ title: '' }), { now: at(0), time }), 'In 10 min: Mira');
  assert.equal(headline(m({ title: '', names: [] }), { now: at(0), time }), 'In 10 min: a meeting');
});

test('the small window and the menu bar: who and how much, for the first with anything', () => {
  assert.equal(inShort([m()]), 'Mira: 3 things');
  assert.equal(inShort([m({ count: 1 })]), 'Mira: 1 thing');
  assert.equal(inShort([m({ names: ['Mira', 'Leo'] })]), 'Mira, Leo: 3 things');
  assert.equal(inShort([m({ names: ['Mira', 'Leo', 'Oskar'] })]), 'Mira +2: 3 things');
  assert.equal(inShort([m({ count: 0, names: [] }), m({ names: ['Leo'] })]), 'Leo: 3 things');
  assert.equal(inShort([m({ count: 0, names: [] })]), null);
  assert.equal(inShort([]), null);
  const ask = m({ title: 'Weekly', count: 0, names: [], ask: true });
  assert.equal(inShort([ask]), 'Weekly: who is who?');
  assert.equal(inShort([ask, m({ names: ['Leo'] })]), 'Leo: 3 things', 'what there is comes first');
  assert.equal(inShort([{ ...ask, ask: false }]), null);
  assert.equal(inShort([{ ...ask, title: '', source: 'slack' }]), 'Huddle: who is who?');
  assert.equal(inShort([{ ...ask, title: '' }]), 'Meeting: who is who?');
});

test('the notification', () => {
  assert.deepEqual(notice(m(), at(0)), { title: 'Weekly with Mira: 3 things', text: 'In 10 min · Mira', unnamed: '3 things for your next meeting' });
  const ask = m({ title: 'Weekly', count: 0, names: [], ask: true });
  assert.deepEqual(notice(ask, at(0)), { title: 'Weekly in 10 min', text: 'Do you have tasks for these people?', unnamed: 'Your next meeting', unnamedText: 'Do you have tasks for the people in it?' });
  assert.deepEqual(notice({ ...ask, phase: 'now' }, at(10)), { title: 'Now: Weekly', text: 'Do you have tasks for these people?', unnamed: 'This meeting', unnamedText: 'Do you have tasks for the people in it?' });
  assert.deepEqual(notice(m({ phase: 'now', names: ['Mira', 'Leo'] }), at(10)), { title: 'Weekly with Mira: 3 things', text: 'Now · Mira, Leo', unnamed: '3 things for this meeting' });
});

test('a huddle has no title: whom it is with says it', () => {
  const h = m({ source: 'slack', title: '', phase: 'now', start: at(0), end: null });
  assert.equal(headline(h, { now: at(1), time }), 'Now: Huddle with Mira');
  assert.equal(headline({ ...h, names: [] }, { now: at(1), time }), 'Now: a huddle');
  assert.equal(notice(h, at(0)).title, 'Huddle with Mira: 3 things');
});

test('for privacy mode, the notification comes with a text that has the number only', () => {
  const mute = (x, now = at(0)) => notice(m(x), now).unnamed;
  assert.equal(mute({}), '3 things for your next meeting');
  assert.equal(mute({ count: 1 }), '1 thing for your next meeting');
  assert.equal(mute({ phase: 'now' }, at(12)), '3 things for this meeting');
  assert.equal(mute({}, at(10)), '3 things for this meeting', 'it starts right now');
  assert.equal(mute({ source: 'slack', title: '', phase: 'now', start: at(0), end: null }), '3 things for this meeting');
});
