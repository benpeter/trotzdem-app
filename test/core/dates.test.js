import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayKeyLabels, dueProximity, resolveDate, relativeLabel, ymd } from '../../core/dates.js';

const today = '2026-12-15'; // a Tuesday

test('ymd and addDays use local calendar dates', () => {
  assert.equal(ymd(new Date(2026, 11, 15, 23, 59)), '2026-12-15');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('resolveDate understands short words, offsets, weekdays and dates', () => {
  assert.equal(resolveDate('t', today), '2026-12-15');
  assert.equal(resolveDate('today', today), '2026-12-15');
  assert.equal(resolveDate('m', today), '2026-12-16');
  assert.equal(resolveDate('tomorrow', today), '2026-12-16');
  assert.equal(resolveDate('w', today), '2026-12-21');
  assert.equal(resolveDate('3', today), '2026-12-18');
  assert.equal(resolveDate('+10', today), '2026-12-25');
  assert.equal(resolveDate('2w', today), '2026-12-29');
  assert.equal(resolveDate('fri', today), '2026-12-18');
  assert.equal(resolveDate('tue', today), '2026-12-22');
  assert.equal(resolveDate('2027-01-05', today), '2027-01-05');
  assert.equal(resolveDate('24.12.', today), '2026-12-24');
  assert.equal(resolveDate('5.1.', today), '2027-01-05');
  assert.equal(resolveDate('5.1.2028', today), '2028-01-05');
  assert.equal(resolveDate('nonsense', today), null);
});

test('relativeLabel is short and human', () => {
  assert.equal(relativeLabel('2026-12-15', today), 'today');
  assert.equal(relativeLabel('2026-12-16', today), 'tomorrow');
  assert.equal(relativeLabel('2026-12-14', today), 'yesterday');
  assert.equal(relativeLabel('2026-12-10', today), '5d late');
  assert.equal(relativeLabel('2026-12-18', today), 'Fri');
  assert.equal(relativeLabel('2026-12-24', today), 'Dec 24');
  assert.equal(relativeLabel('2027-02-01', today), 'Feb 1');
});

test('the date keys 1-4 read as tomorrow and the weekdays after it', () => {
  assert.deepEqual(dayKeyLabels(today), ['tmrw', 'thu', 'fri', 'sat']);
  assert.deepEqual(dayKeyLabels('2026-12-17'), ['tmrw', 'sat', 'sun', 'mon']);
  assert.deepEqual(dayKeyLabels('2026-12-31'), ['tmrw', 'sat', 'sun', 'mon']);
});

test('due proximity: overdue, today, soon (1-2 days), this week (3-7), later', () => {
  assert.equal(dueProximity('2026-12-14', today), 'overdue');
  assert.equal(dueProximity('2026-12-15', today), 'today');
  assert.equal(dueProximity('2026-12-16', today), 'soon');
  assert.equal(dueProximity('2026-12-17', today), 'soon');
  assert.equal(dueProximity('2026-12-18', today), 'week');
  assert.equal(dueProximity('2026-12-22', today), 'week');
  assert.equal(dueProximity('2026-12-23', today), 'later');
  assert.equal(dueProximity(null, today), null);
});
