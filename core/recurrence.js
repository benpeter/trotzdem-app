// Repeating tasks without Obsidian: the next occurrence the way the Tasks plugin computes it
// (src/Task/Recurrence.ts, Occurrence.ts and Task.ts in obsidian-tasks), with the same rrule
// library and the same settings. Dates are YYYY-MM-DD; rrule counts them in UTC.
import rrule from 'rrule';
import { addDays, dayDiff } from './dates.js';
import { clearField, complete, parseTaskLine, setBlockLink, setDate, setStatus } from './task.js';

const { RRule } = rrule;
const RULE_RE = /^([a-zA-Z0-9, !]+?)( when done)?$/i;

const startOf = (date) => new Date(`${date}T00:00:00Z`);
const endOf = (date) => new Date(`${date}T23:59:59.999Z`);
const dateOf = (d) => d.toISOString().slice(0, 10);
const monthsBetween = (a, b) => (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();

// The rule's options for rrule and whether it counts from the day it is done, or null.
export function parseRule(text) {
  const m = String(text ?? '').match(RULE_RE);
  if (!m) return null;
  try {
    const options = RRule.parseText(m[1].trim());
    return options ? { options, whenDone: m[2] !== undefined } : null;
  } catch {
    return null;
  }
}

// The next date after `after`. A month or year without the day (31 Jan, 29 Feb) would skip to the
// next one that has it; like Tasks, step back a day at a time until it doesn't skip, unless the
// rule names the day ('every month on the 31st').
function nextAfter(after, rule) {
  let next = rule.after(endOf(after));
  if (!next) return null;
  const text = rule.toText();
  const months = text.match(/every( \d+)? month(s)?(.*)?/);
  const years = text.match(/every( \d+)? year(s)?(.*)?/);
  const skips = (from, to) => (months && !text.includes(' on ') && monthsBetween(from, to) > Number(months[1] ?? 1))
    || (years && to.getUTCFullYear() - from.getUTCFullYear() > Number(years[1] ?? 1));
  let day = after;
  while (next && skips(startOf(day), next)) {
    day = addDays(day, -1);
    next = new RRule({ ...rule.origOptions, dtstart: startOf(day) }).after(startOf(day));
  }
  return next && dateOf(next);
}

// The start, scheduled and due dates of the next occurrence, or null when the rule isn't one.
export function nextOccurrence({ recurrence, due, scheduled, start }, today, { removeScheduledDateOnRecurrence = false } = {}) {
  const rule = parseRule(recurrence);
  if (!rule) return null;
  const reference = (removeScheduledDateOnRecurrence ? [due, start, scheduled] : [due, scheduled, start]).find(Boolean) ?? null;
  const from = rule.whenDone || !reference ? today : reference;
  const next = nextAfter(from, new RRule({ ...rule.options, dtstart: startOf(from) }));
  if (!next) return null;
  if (!reference) return { start: null, scheduled: null, due: null };
  const move = (date) => date && addDays(next, dayDiff(date, reference));
  const dropScheduled = removeScheduledDateOnRecurrence && Boolean(start || due);
  return { start: move(start), scheduled: dropScheduled ? null : move(scheduled), due: move(due) };
}

// Done on a task with a repeat rule or 🏁: the lines that take its place, in the order the Tasks
// settings ask for. The next one is open again, with the new dates and (if set) a created date of
// today, and without the done date, block link and dependency ids; 🏁 delete drops the done one.
export function completeRepeating(line, today, { setCreatedDate = true, recurrenceOnNextLine = false, removeScheduledDateOnRecurrence = false } = {}) {
  const t = parseTaskLine(line);
  const done = complete(line, today);
  const lines = [];
  if (t.recurrence) {
    const dates = nextOccurrence(t, today, { removeScheduledDateOnRecurrence });
    if (!dates) throw new RangeError(`can't read the repeat rule "${t.recurrence}"`);
    let next = setDate(setDate(setStatus(line, ' '), 'done', null), 'cancelled', null);
    for (const name of ['start', 'scheduled', 'due']) next = setDate(next, name, dates[name]);
    next = setDate(next, 'created', setCreatedDate ? today : null);
    next = setBlockLink(clearField(clearField(next, 'id'), 'dependsOn'), null);
    lines.push(next);
  }
  if (t.onCompletion?.toLowerCase() !== 'delete') lines.push(done);
  return recurrenceOnNextLine ? lines.reverse() : lines;
}
