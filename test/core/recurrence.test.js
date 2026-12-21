import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeRepeating, nextOccurrence, parseRule } from '../../core/recurrence.js';

// A Wednesday.
const today = '2026-12-16';
const next = (recurrence, dates, opts) => nextOccurrence({ recurrence, due: null, scheduled: null, start: null, ...dates }, today, opts);

test('rules are the ones the Tasks plugin reads, with or without when done', () => {
  assert.equal(parseRule('every week on Tuesday, Friday').whenDone, false);
  assert.equal(parseRule('every Friday when done').whenDone, true);
  assert.ok(parseRule('every month on the 2nd last'));
  assert.equal(parseRule('every blue moon'), null);
  assert.equal(parseRule(''), null);
  assert.equal(parseRule(null), null);
});

test('the next dates count from the due date, then scheduled, then start; the other dates move with it', () => {
  assert.deepEqual(next('every week', { due: '2026-12-15', start: '2026-12-13' }), { start: '2026-12-20', scheduled: null, due: '2026-12-22' });
  assert.equal(next('every week on Tuesday, Friday', { due: '2026-12-15' }).due, '2026-12-18');
  assert.equal(next('every month on the 2nd last', { due: '2026-12-30' }).due, '2027-01-30');
  assert.deepEqual(next('every day', { scheduled: '2026-12-10', start: '2026-12-09' }), { start: '2026-12-10', scheduled: '2026-12-11', due: null });
});

test('months and years without the day end on its last day instead of skipping one, unless the rule names the day', () => {
  assert.equal(next('every month', { due: '2027-01-31' }).due, '2027-02-28');
  assert.equal(next('every 3 months', { due: '2026-11-30' }).due, '2027-02-28');
  assert.equal(next('every year', { due: '2028-02-29' }).due, '2029-02-28');
  assert.equal(next('every month on the 31st', { due: '2027-01-31' }).due, '2027-03-31');
});

test('when done counts from the day it is done; no dates stay no dates; an unknown rule has no next', () => {
  assert.deepEqual(next('every Friday when done', { due: '2026-12-01', start: '2026-11-30' }), { start: '2026-12-17', scheduled: null, due: '2026-12-18' });
  assert.deepEqual(next('every week', {}), { start: null, scheduled: null, due: null });
  assert.equal(next('every blue moon', { due: '2026-12-15' }), null);
});

test('removeScheduledDateOnRecurrence: the start date counts before the scheduled one, which goes when there is another', () => {
  const opts = { removeScheduledDateOnRecurrence: true };
  assert.deepEqual(next('every week', { scheduled: '2026-12-14', start: '2026-12-15' }, opts), { start: '2026-12-22', scheduled: null, due: null });
  assert.deepEqual(next('every week', { scheduled: '2026-12-14' }, opts), { start: null, scheduled: '2026-12-21', due: null });
});

test('done on a repeating task: the next one first, with new dates and a created date, without done, block id or dependency ids', () => {
  const line = '- [ ] Water plants #now 🆔 w1 ⛔ s2 🔁 every week 🛫 2026-12-13 📅 2026-12-15 ➕ 2026-12-01 ^tro-ab12';
  assert.deepEqual(completeRepeating(line, today), [
    '- [ ] Water plants #now 🔁 every week 🛫 2026-12-20 📅 2026-12-22 ➕ 2026-12-16',
    '- [x] Water plants #now 🆔 w1 ⛔ s2 🔁 every week 🛫 2026-12-13 📅 2026-12-15 ➕ 2026-12-01 ✅ 2026-12-16 ^tro-ab12',
  ]);
  assert.deepEqual(completeRepeating('- [ ] Stretch 🔁 every day', today), ['- [ ] Stretch 🔁 every day ➕ 2026-12-16', '- [x] Stretch 🔁 every day ✅ 2026-12-16']);
  assert.deepEqual(completeRepeating('- [ ] Reopened 🔁 every week 📅 2026-12-15 ❌ 2026-12-10', today), [
    '- [ ] Reopened 🔁 every week 📅 2026-12-22 ➕ 2026-12-16', '- [x] Reopened 🔁 every week 📅 2026-12-15 ✅ 2026-12-16',
  ]);
});

test('the Tasks settings: next one below, no created date; 🏁 delete drops the done one; an unknown rule is refused', () => {
  const opts = { recurrenceOnNextLine: true, setCreatedDate: false };
  assert.deepEqual(completeRepeating('- [ ] Pay rent 🔁 every month 📅 2026-12-01 ➕ 2026-11-01', today, opts), [
    '- [x] Pay rent 🔁 every month 📅 2026-12-01 ➕ 2026-11-01 ✅ 2026-12-16',
    '- [ ] Pay rent 🔁 every month 📅 2027-01-01',
  ]);
  assert.deepEqual(completeRepeating('- [ ] Bins out 🔁 every week 📅 2026-12-15 🏁 delete', today), ['- [ ] Bins out 🔁 every week 📅 2026-12-22 🏁 delete ➕ 2026-12-16']);
  assert.deepEqual(completeRepeating('- [ ] One-off 🏁 delete', today), []);
  assert.deepEqual(completeRepeating('- [ ] Kept 🏁 keep', today), ['- [x] Kept 🏁 keep ✅ 2026-12-16']);
  assert.throws(() => completeRepeating('- [ ] Odd 🔁 every blue moon', today), /every blue moon/);
});
