// Whom you are meeting now, and the open tasks you have for them. A meeting is the same whatever says it (source): the
// calendar (server/calendar.js) or a huddle in Slack:
//   { source, id, title, start, end (null: not known), size: how many were asked, me?: one's own name in it,
//     people: [{ name, address?, slack? }] }
// Times are in milliseconds.
import { fits, personName, tagName } from './people.js';

const LONGEST = 12 * 3600e3;
// Above this many invited, only people the note knows count.
const CROWD = 15;
const QUESTIONS = 2;

const plain = (s) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const bare = (title) => plain(title).replace(/^(?:(?:fwd?|wg|re|aw)\s*:\s*)+/, '');
const keyOf = (p) => p.slack ?? (p.address || plain(p.name));

function samePeople(a, b) {
  const keys = (m) => m.people.map(keyOf).sort().join('\n');
  return a.people.length > 0 && keys(a) === keys(b);
}
const isCopy = (a, b) => a.start === b.start && a.end === b.end && (bare(a.title) === bare(b.title) || samePeople(a, b));

function withPeople(m, people) {
  const all = [...m.people];
  for (const p of people) {
    const was = all.find((x) => keyOf(x) === keyOf(p));
    if (!was) all.push(p);
    else if (!was.name) was.name = p.name;
  }
  return { ...m, people: all };
}

// events: [{ id, title, start, end, allDay, cancelled, declined, people: [{ name, address, me, room }] }], as the Mac's
// calendar has them (mac/calendar.swift).
export function fromCalendar(events) {
  const out = [];
  for (const e of [...events].sort((a, b) => a.start - b.start)) {
    if (e.allDay || e.cancelled || e.declined || e.end - e.start > LONGEST) continue;
    const people = e.people.filter((p) => !p.me && !p.room && (p.address || p.name))
      .map((p) => ({ name: personName(p.name, p.address), ...(p.address ? { address: p.address.toLowerCase() } : {}) }));
    const own = e.people.find((p) => p.me);
    const m = withPeople({
      source: 'calendar', id: `calendar:${e.id}:${e.start}`, title: (e.title ?? '').trim(), start: e.start, end: e.end, size: e.people.filter((p) => !p.room).length,
      ...(own ? { me: personName(own.name, own.address) } : {}), people: [],
    }, people);
    // A copy that was forwarded, next to the original: once, by the original's title.
    const i = out.findIndex((x) => isCopy(x, m));
    if (i < 0) {
      out.push(m);
      continue;
    }
    const title = plain(out[i].title) === bare(out[i].title) ? out[i].title : m.title;
    out[i] = { ...withPeople(out[i], m.people), title, size: Math.max(out[i].size, m.size) };
  }
  return out;
}

const leadOf = (m, before) => (m.source === 'calendar' ? before * 60e3 : 0);

// The meetings to show, each with its phase: 'soon' in the lead time (minutes), 'now' from its start on.
export const inWindow = (meetings, { now, before }) => meetings
  .filter((m) => now >= m.start - leadOf(m, before) && (m.end === null || now < m.end)).map((m) => ({ ...m, phase: now >= m.start ? 'now' : 'soon' }));

// The next moment that shows or hides one.
export function nextChange(meetings, { now, before }) {
  const times = meetings.flatMap((m) => [m.start - leadOf(m, before), m.start, m.end]).filter((t) => t !== null && t > now);
  return times.length ? Math.min(...times) : null;
}

const agenda = (t) => t.tags.filter((x) => x.startsWith('#agenda/')).map((x) => x.slice(8).toLowerCase());
const known = (entry, p) => (p.address && entry.addresses.includes(p.address)) || (p.slack && entry.slack.includes(p.slack));
const named = (entry, title) => entry.meetings.some((x) => bare(x) === bare(title));

// A huddle of people the calendar has a meeting with at the time is that meeting: { …meeting, with: the huddle's id }.
function joined(meetings, people) {
  const huddles = meetings.filter((m) => m.source !== 'calendar' && m.people.length);
  const taken = new Set();
  const same = (a, b) => {
    const [x, y] = [a, b].map((p) => people.find((e) => known(e, p)));
    return x && y ? x === y : Boolean(a.name) && plain(a.name) === plain(b.name);
  };
  const within = (a, b) => a.people.length > 0 && a.people.every((p) => b.people.some((q) => same(p, q)));
  const out = meetings.map((m) => {
    const h = m.source === 'calendar' && huddles.find((x) => !taken.has(x) && (within(x, m) || within(m, x)));
    if (!h) return m;
    taken.add(h);
    return { ...m, phase: 'now', with: h.id, people: [...m.people, ...h.people.filter((p) => !m.people.some((q) => same(p, q)))] };
  });
  return out.filter((m) => !taken.has(m));
}

// What each meeting has: { …meeting, groups: [{ tag, name, tasks }], count, questions: [{ name, address?, also?: more addresses, slack?, tag } or
// { meeting, tag }] }; those without anything are left out. meetings: from inWindow; people: the note (core/people.js); own: one's own
// names, whose tags are offered for nobody.
export function meetingViews(current, { tasks, people, today, own = [] }) {
  const meetings = joined(current, people);
  const open = tasks.filter((t) => !t.tags.includes('#doing') && (!t.start || t.start <= today || t.tags.includes('#wf')));
  const tags = [...new Set(open.flatMap(agenda))];
  const entryOf = (p) => people.find((e) => known(e, p));
  const settled = (tag) => people.find((e) => e.tag === tag);

  const openFor = (tag) => open.filter((t) => agenda(t).includes(tag)).length;
  // Someone invited with two addresses is one person: by the full name, never by the first alone.
  function onePerPerson(unknown) {
    const out = [];
    for (const p of unknown) {
      const was = /\S\s+\S/.test(p.name ?? '') && p.address && out.find((x) => x.address && plain(x.name) === plain(p.name));
      if (was) was.also = [...(was.also ?? []), p.address];
      else out.push({ ...p });
    }
    return out;
  }
  function fitOf(p, tag) {
    const entry = settled(tag);
    if (p.name && entry?.names.some((n) => plain(n) === plain(p.name))) return 9;
    return !entry || (!entry.names.length && !entry.meetings.length) ? fits(p.name, tag) : 0;
  }

  function questionsOf(m) {
    if (m.size > CROWD) return [];
    const out = [];
    const mine = [m.me, ...own].filter(Boolean);
    const rest = new Set(tags.filter((tag) => !mine.some((name) => fits(name, tag))));
    const unknown = onePerPerson(m.people.filter((x) => !entryOf(x)));
    const pairs = unknown.flatMap((p) => [...rest].map((tag) => ({ p, tag, fit: fitOf(p, tag) }))).filter(({ fit }) => fit);
    // The best fit first, and of those the tag with more: each person and each tag once.
    pairs.sort((a, b) => b.fit - a.fit || openFor(b.tag) - openFor(a.tag));
    const having = new Set();
    for (const { p, tag } of pairs) {
      if (having.has(p) || !rest.has(tag)) continue;
      having.add(p);
      rest.delete(tag);
      out.push({ ...p, tag });
    }
    // A tag can be the meeting itself, a team: its title says so.
    if (m.people.length && !people.some((e) => named(e, m.title))) {
      const said = plain(m.title).split(/[^\p{L}\p{N}-]+/u);
      const tag = [...rest].find((x) => said.includes(x) && !settled(x) && !m.people.some((p) => fits(p.name, x)));
      if (tag) out.push({ meeting: m.title, tag });
    }
    // Who one has most for is asked about first: the calendar gives the people in any order.
    return out.sort((a, b) => openFor(b.tag) - openFor(a.tag) || a.tag.localeCompare(b.tag)).slice(0, QUESTIONS);
  }

  const all = meetings.map((m) => {
    const who = [...people.filter((e) => e.tag && named(e, m.title)), ...m.people.map(entryOf).filter((e) => e?.tag)].map((e) => e.tag);
    return { m, who: [...new Set(who)], count: open.filter((t) => agenda(t).some((x) => who.includes(x))).length };
  });
  // The running ones first, of those the one that started last; at the same time the one with more for its people.
  all.sort((a, b) => (a.m.phase === 'soon') - (b.m.phase === 'soon') || (a.m.phase === 'soon' ? a.m.start - b.m.start : b.m.start - a.m.start) || b.count - a.count);
  const shown = new Set();
  return all.map(({ m, who }) => {
    const groups = who.map((tag) => {
      const mine = open.filter((t) => !shown.has(t) && agenda(t).includes(tag));
      mine.forEach((t) => shown.add(t));
      const waits = (t) => t.tags.includes('#wf');
      return { tag, name: tagName(tag), tasks: mine.sort((a, b) => waits(a) - waits(b)) };
    }).filter((g) => g.tasks.length);
    return { ...m, groups, count: groups.reduce((n, g) => n + g.tasks.length, 0), questions: questionsOf(m) };
  }).filter((m) => m.count || m.questions.length);
}
