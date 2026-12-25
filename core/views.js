// What the surfaces show, computed from tracked tasks (see core/rules.js).
import { addDays, dayDiff, dayLabel, relativeLabel, weekStart } from './dates.js';
import { resolvePins } from './pins.js';
import { githubText } from './mentions.js';
import { firstLink, mailLink, slackLink } from './links.js';

export const ACTIVE_TAG = '#doing';
export const TOP3_TAG = '#top3';
export const WF_TAG = '#wf';
export const TIERS = ['now', 'next', 'later'];

const HUB_RE = /^https?:\/\/(?:[\w-]+\.)?github\.com\//i;
const tierOf = (t) => TIERS.find((x) => t.tags.includes(`#${x}`)) ?? null;
// Unprocessed in TRO terms: no tier and not waiting for.
export const isInbox = (t) => !tierOf(t) && !t.tags.includes(WF_TAG);
// Tags that keys of their own manage; the rest are free tags.
const RESERVED = new Set([...TIERS.map((x) => `#${x}`), TOP3_TAG, ACTIVE_TAG, WF_TAG]);
export const isFreeTag = (tag) => !RESERVED.has(tag) && !tag.startsWith('#a/') && !tag.startsWith('#p/');
export const areaOf = (t) => t.tags.find((x) => x.startsWith('#a/'))?.slice(3) ?? t.folderArea ?? null;

// What a macOS Focus shows: the tasks of its areas, or of all but them. One without an area shows in each, so none is lost.
export function inFocus(t, focus) {
  const area = areaOf(t);
  return !focus || !area || focus.areas.includes(area) !== focus.except;
}

// A filter narrows a view to one area (tag or folder), project (#p/…) or tag, nested ones
// included, and to the tasks with every search word in their text or path.
const under = (tag, prefix) => tag === prefix || tag.startsWith(`${prefix}/`);
// gitTag: the label a task has from its pull requests (server/github.js), which counts like a tag.
export function matchesFilter(t, { area, project, tag, q, focus, gitTag } = {}) {
  if (!inFocus(t, focus)) return false;
  if (area && areaOf(t) !== area) return false;
  if (project && !t.tags.some((x) => under(x, `#p/${project}`))) return false;
  const git = gitTag?.(t) ?? '';
  if (tag && ![...t.tags, git].some((x) => under(x, tag))) return false;
  const hay = `${t.description} ${git} ${t.path}`.toLowerCase();
  return (q ?? '').toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

// The areas, projects and free tags the tasks use, with counts, most used first.
// gitTag: as for matchesFilter. Those are to filter by, not to give.
export function facets(tasks, gitTag = null) {
  const count = (values) => {
    const m = new Map();
    for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
    return [...m.entries()].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  };
  const each = (pick) => tasks.flatMap((t) => [...new Set(pick(t))]);
  return {
    areas: count(each((t) => [areaOf(t)].filter(Boolean))),
    projects: count(each((t) => t.tags.filter((x) => x.startsWith('#p/')).map((x) => x.slice(3)))),
    tags: count(each((t) => t.tags.filter(isFreeTag))),
    ...(gitTag && { git: count(each((t) => [gitTag(t)].filter(Boolean))) }),
  };
}

// A key per name for a chord: the first letter of the name that is still free, else a digit.
export function letterKeys(names) {
  const taken = new Set();
  return names.map((name) => {
    const key = [...name.toLowerCase()].find((c) => /[a-z]/.test(c) && !taken.has(c))
      ?? [...'123456789'].find((d) => !taken.has(d));
    taken.add(key);
    return [key, name];
  });
}

// A waiting task with a start date asks again when it comes, until that date goes or it waits no longer. since: only dates
// from that day on, so tasks snoozed before Trotzdem asked stay where they are. One that repeats by its start date alone
// needs it for the next one, so it does not ask.
export const asksAgain = (t, today, since) => Boolean(since && t.tags.includes(WF_TAG) && t.start && t.start >= since && t.start <= today
  && (!t.recurrence || t.due || t.scheduled));

const started = (t, today) => !t.start || t.start <= today;
const byPriority = (a, b) => a.priority.localeCompare(b.priority);
const byDue = (a, b) => {
  if (a.due && b.due) return a.due.localeCompare(b.due);
  if (a.due) return -1;
  return b.due ? 1 : 0;
};

// repos: the repositories the notes name (core/mentions.js).
// github: the states of a task's GitHub links and whether it is back from waiting (server/github.js), when that is on.
export function toItem(t, today, { pinned = false, github = null, sources = null, repos, asks = null } = {}) {
  const { text, links, web } = githubText(t, repos);
  const area = t.tags.find((x) => x.startsWith('#a/'))?.slice(3) ?? null;
  return {
    id: t.id,
    path: t.path,
    line: t.line,
    raw: t.raw,
    text,
    links,
    web,
    core: t.core,
    tags: t.tags,
    tier: tierOf(t),
    area,
    areaGuess: area ? null : t.folderArea ?? null,
    project: t.tags.find((x) => x.startsWith('#p/'))?.slice(3) ?? null,
    labels: t.tags.filter(isFreeTag),
    agenda: t.tags.filter((x) => x.startsWith('#agenda/')).map((x) => x.slice(8)),
    active: t.tags.includes(ACTIVE_TAG),
    top3: t.tags.includes(TOP3_TAG),
    wf: t.tags.includes(WF_TAG),
    priority: t.priority,
    due: t.due,
    dueLabel: t.due ? relativeLabel(t.due, today) : null,
    overdue: Boolean(t.due && t.due < today),
    start: t.start,
    deferred: !started(t, today),
    scheduled: t.scheduled,
    recurring: Boolean(t.recurrence),
    recurrence: t.recurrence,
    pinned,
    where: t.where?.text || null,
    step: t.where?.step ?? false,
    done: Boolean(t.finished),
    doneOn: t.finished ? t.done : null,
    under: t.under ?? 0,
    blockId: t.blockId,
    mail: mailLink(t.description),
    slack: slackLink(t.description),
    link: firstLink(t.description),
    // A page of GitHub's it links to, for the logo.
    hub: links[0]?.url ?? web.find((w) => HUB_RE.test(w.url))?.url ?? null,
    // The state of its pull requests as a label.
    git: github?.tag?.(t) ?? null,
    refs: github?.refs(t) ?? [],
    back: github?.back(t) ?? null,
    news: github?.news(t) ?? null,
    ask: asksAgain(t, today, asks),
    // Why nobody waits for it any more, when a source made it (server/sources.js).
    gone: sources?.gone(t) ?? null,
  };
}

// Tasks finished today that a view shows too, among the open ones as if they were still open. done: them, as finished() gives them.
export const finished = (t) => ({ ...t, finished: true, tags: t.tags.filter((x) => x !== ACTIVE_TAG) });
const inOrder = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line);
const withDone = (tasks, done, filter) => (done.length ? [...tasks, ...done.filter((t) => matchesFilter(t, filter))].sort(inOrder) : tasks);

// Ids are lines, so a line that comes or goes moves the tasks below it: the id a row has now, found by
// its line text. before, after: the rows of the last view and of this one.
export function movedId(id, before, after) {
  const was = before.find((t) => t.id === id);
  if (!was || after.some((t) => t.id === id && t.raw === was.raw)) return id;
  return after.find((t) => t.path === was.path && t.raw === was.raw)?.id ?? id;
}

// meetings: whom one meets now or in a moment, with their tasks (core/meetings.js); those show there, not in their place.
export function focusView(all, today, { pins = [], filter = {}, github = null, sources = null, repos, asks = null, meetings = [], done = [] } = {}) {
  const active = all.find((t) => t.tags.includes(ACTIVE_TAG)) ?? null;
  const tasks = all.filter((t) => matchesFilter(t, filter));
  const pinned = resolvePins(pins, all);
  const item = (t) => toItem(t, today, { pinned: pinned.includes(t), github, sources, repos, asks });
  // Waiting tasks with news on GitHub, and those that ask again.
  const back = (t) => Boolean(github?.back(t)) || asksAgain(t, today, asks);
  // Pinned tasks show even before their start date: pinning says "keep this in view". So do those that are back.
  const listed = withDone(tasks, done, filter);
  let pool = listed.filter((t) => t !== active && (started(t, today) || pinned.includes(t) || back(t)));
  const take = (pred, sort) => {
    const hit = pool.filter(pred).sort(sort);
    pool = pool.filter((t) => !hit.includes(t));
    return hit;
  };
  const byDate = (a, b) => byDue(a, b) || byPriority(a, b);
  // For the people one meets it is all there is, whatever the Focus.
  const here = filter.focus ? all.filter((t) => matchesFilter(t, { ...filter, focus: null })) : tasks;
  const met = meetings.flatMap((m) => m.groups.map((g) => ({ id: `${m.id}:${g.tag}`, title: g.name, meeting: m.id, tasks: g.tasks.filter((t) => here.includes(t)) })));
  pool = pool.filter((t) => !met.some((s) => s.tasks.includes(t)));
  const pinnedTasks = take((t) => pinned.includes(t), (a, b) => pinned.indexOf(a) - pinned.indexOf(b));
  const top3 = take((t) => t.tags.includes(TOP3_TAG), byDate);
  const overdue = take((t) => t.due && t.due < today, byDate);
  const dueToday = take((t) => t.due === today || back(t), byPriority);
  // Waiting for: someone else's move that has no place above.
  const waiting = take((t) => t.tags.includes(WF_TAG), (a, b) => byPriority(a, b) || byDue(a, b));
  const now = take((t) => tierOf(t) === 'now', (a, b) => byPriority(a, b) || byDue(a, b));
  const sections = [
    ...met,
    { id: 'pinned', title: 'Pinned', tasks: pinnedTasks },
    { id: 'top3', title: 'Top 3', tasks: top3 },
    { id: 'overdue', title: 'Overdue', tasks: overdue },
    { id: 'today', title: 'Today', tasks: dueToday },
    { id: 'now', title: 'Now', tasks: now },
    { id: 'waiting', title: 'Waiting for', tasks: waiting },
  ];
  // Finished ones that had no place here: from the inbox, or for later.
  const placed = new Set(sections.flatMap((s) => s.tasks));
  sections.push({ id: 'done', title: 'Done today', tasks: listed.filter((t) => t.finished && !placed.has(t)) });
  const shown = sections.filter((s) => s.tasks.length).map((s) => ({ ...s, tasks: s.tasks.map(item) }));

  return { today, active: active && item(active), sections: waitingLast(shown), counts: countsOf(tasks) };
}

function countsOf(tasks) {
  const count = (pred) => tasks.filter(pred).length;
  return {
    now: count((t) => tierOf(t) === 'now'),
    next: count((t) => tierOf(t) === 'next'),
    later: count((t) => tierOf(t) === 'later'),
    inbox: count(isInbox),
    wf: count((t) => t.tags.includes(WF_TAG)),
  };
}

// The inbox to process, one section per file: files with the oldest task first, tasks in file order.
export function inboxView(all, today, { pins = [], filter = {}, github = null, sources = null, repos, asks = null, done = [] } = {}) {
  const active = all.find((t) => t.tags.includes(ACTIVE_TAG)) ?? null;
  const tasks = all.filter((t) => matchesFilter(t, filter));
  const pinned = resolvePins(pins, all);
  const item = (t) => toItem(t, today, { pinned: pinned.includes(t), github, sources, repos, asks });
  const files = new Map();
  for (const t of withDone(tasks, done, filter).filter(isInbox)) files.set(t.path, [...(files.get(t.path) ?? []), t]);
  const oldest = (list) => list.map((t) => t.created ?? '').sort()[0];
  const sections = [...files.entries()]
    .sort(([pa, a], [pb, b]) => oldest(a).localeCompare(oldest(b)) || pa.localeCompare(pb))
    .map(([path, list]) => ({
      id: path,
      title: path.split('/').pop().replace(/\.md$/, ''),
      tasks: list.sort((a, b) => a.line - b.line).map(item),
    }));
  return { today, active: active && item(active), sections, counts: countsOf(tasks) };
}

// Every open task, the active and deferred ones too: by tier, then waiting for and the inbox.
export function allView(all, today, { pins = [], filter = {}, github = null, sources = null, repos, asks = null, done = [] } = {}) {
  const active = all.find((t) => t.tags.includes(ACTIVE_TAG)) ?? null;
  const tasks = all.filter((t) => matchesFilter(t, filter));
  const pinned = resolvePins(pins, all);
  const item = (t) => toItem(t, today, { pinned: pinned.includes(t), github, sources, repos, asks });
  const waiting = (t) => t.tags.includes(WF_TAG);
  const listed = withDone(tasks, done, filter);
  const of = (pred) => listed.filter(pred).sort((a, b) => byPriority(a, b) || byDue(a, b)).map(item);
  const sections = [
    ...TIERS.map((tier) => ({ id: tier, title: cap(tier), tasks: of((t) => tierOf(t) === tier && !waiting(t)) })),
    { id: 'inbox', title: 'Inbox', tasks: of(isInbox) },
    { id: 'waiting', title: 'Waiting for', tasks: of(waiting) },
  ].filter((s) => s.tasks.length);
  return { today, active: active && item(active), sections, counts: countsOf(tasks) };
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);

// Review screens, after TRO's daily, weekly and monthly ceremonies.
export const REVIEWS = ['daily', 'weekly', 'monthly'];

// Days a review stays fresh; last: { daily: 'YYYY-MM-DD', … }.
const REVIEW_DAYS = { daily: 0, weekly: 7, monthly: 30 };
// tasks: only a review with something in it is due, and one never done only for tasks as old as its round.
export const reviewsDue = (last, today, tasks = null) => REVIEWS.filter((k) => {
  const late = (day) => dayDiff(today, day) > REVIEW_DAYS[k];
  if (last[k] && !late(last[k])) return false;
  if (!tasks) return true;
  const old = last[k] ? tasks : tasks.filter((t) => !t.created || late(t.created));
  return REVIEW_BUILDERS[k](old, today, (t) => t).sections.some((s) => s.tasks.length);
});

function byArea(list, item) {
  const groups = new Map();
  for (const t of list) groups.set(areaOf(t), [...(groups.get(areaOf(t)) ?? []), t]);
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null) - (b === null) || (a ?? '').localeCompare(b ?? ''))
    .map(([area, ts]) => ({ id: `area:${area ?? ''}`, title: area ?? 'No area', tasks: ts.map(item) }));
}

function dailyReview(tasks, today, item) {
  let pool = tasks.filter((t) => tierOf(t) === 'now');
  const take = (pred) => {
    const hit = pool.filter(pred).sort((a, b) => byPriority(a, b) || byDue(a, b));
    pool = pool.filter((t) => !hit.includes(t));
    return hit.map(item);
  };
  const deferred = take((t) => !started(t, today));
  const week = addDays(today, 7);
  return {
    sections: [
      { id: 'overdue', title: 'Overdue', tasks: take((t) => t.due && t.due < today) },
      { id: 'today', title: 'Today', tasks: take((t) => t.due === today) },
      { id: 'week', title: 'Next 7 days', tasks: take((t) => t.due && t.due <= week) },
      { id: 'later', title: 'Later dates', tasks: take((t) => t.due) },
      { id: 'nodate', title: 'No date', tasks: take(() => true) },
      { id: 'deferred', title: 'Starts later', tasks: deferred },
    ],
    notes: [],
  };
}

// Old tasks to keep, to do or to let go: open for more than 90 days, with nothing that says they are still wanted: no date to
// come, not active, pinned, in the top 3 or repeating. The oldest first.
export const OLD_DAYS = 90;
export function oldTasks(tasks, today, { pinned = [] } = {}) {
  const dated = (t) => [t.due, t.start, t.scheduled].some((d) => d && d >= today);
  return tasks.filter((t) => t.created && dayDiff(today, t.created) > OLD_DAYS && !dated(t) && !t.recurrence && !pinned.includes(t)
    && !t.tags.includes(ACTIVE_TAG) && !t.tags.includes(TOP3_TAG)).sort((a, b) => a.created.localeCompare(b.created));
}

function weeklyReview(every, today, item, old = []) {
  const tasks = every.filter((t) => !old.includes(t));
  const next = tasks.filter((t) => tierOf(t) === 'next');
  const shown = next.filter((t) => started(t, today));
  const weekAgo = addDays(today, -7);
  const stale = tasks.filter((t) => tierOf(t) === 'now' && t.created && t.created < weekAgo && !t.due && started(t, today));
  const areas = new Set(every.map(areaOf).filter(Boolean));
  for (const t of every.filter((x) => tierOf(x) === 'now')) areas.delete(areaOf(t));
  const notes = [];
  if (next.length > shown.length) notes.push(`${next.length - shown.length} #next deferred, not shown`);
  if (areas.size) notes.push(`No #now in: ${[...areas].sort().join(', ')}`);
  return {
    sections: [{ id: 'letgo', title: 'Old tasks: keep, do or let go', tasks: old.map((t) => ({ ...item(t), age: dayDiff(today, t.created) })) },
      ...byArea(shown, item), { id: 'stale', title: 'On #now for over a week', tasks: stale.map(item) }],
    notes,
  };
}

function monthlyReview(tasks, today, item) {
  return { sections: byArea(tasks.filter((t) => tierOf(t) === 'later'), item), notes: [] };
}

// Waiting-for tasks go to the bottom of their section, in the section's order; pins keep theirs.
function waitingLast(sections) {
  return sections.map((s) => (s.id === 'pinned' ? s : { ...s, tasks: [...s.tasks].sort((a, b) => a.wf - b.wf) }));
}

const REVIEW_BUILDERS = { daily: dailyReview, weekly: weeklyReview, monthly: monthlyReview };

// Grouping: a view's tasks, in its order, under their due date, area, project, tag or person instead of its sections.
export const GROUPS = ['due', 'area', 'project', 'tag', 'person'];

const DUE_GROUPS = [
  ['overdue', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next 7 days'], ['later', 'Later'], ['none', 'No due date'],
];
function dueGroup(t, today) {
  if (t.due && t.due < today) return 'overdue';
  if (t.due === today || t.back || t.ask) return 'today';
  if (!t.due) return 'none';
  if (t.due === addDays(today, 1)) return 'tomorrow';
  return t.due <= addDays(today, 7) ? 'week' : 'later';
}

// The groups a task goes under (a task with two tags or people shows under each), and the one for none.
const GROUPERS = {
  area: { keys: (t) => [t.area ?? t.areaGuess].filter(Boolean), none: 'No area' },
  project: { keys: (t) => [t.project].filter(Boolean), none: 'No project' },
  tag: { keys: (t) => [...t.labels, t.git].filter(Boolean), none: 'No tags' },
  person: { keys: (t) => t.agenda.map((x) => `@${x}`), none: 'No one' },
};

export function groupView(v, by, today) {
  if (!by) return v;
  const items = v.sections.flatMap((s) => s.tasks);
  // Pins first, waiting-for tasks last, the rest in the order they came.
  const rank = (t) => (t.pinned ? 0 : t.wf ? 2 : 1);
  const settle = (list) => [...list].sort((a, b) => rank(a) - rank(b));
  let sections;
  if (by === 'due') {
    sections = DUE_GROUPS.map(([id, title]) => ({
      id: `group:due:${id}`, title, tasks: settle(items.filter((t) => dueGroup(t, today) === id).sort(byDue)),
    }));
  } else {
    const { keys, none } = GROUPERS[by];
    const groups = new Map();
    for (const t of items) {
      for (const key of keys(t).length ? keys(t) : [null]) groups.set(key, [...(groups.get(key) ?? []), t]);
    }
    sections = [...groups.entries()]
      .sort(([a], [b]) => (a === null) - (b === null) || (a ?? '').localeCompare(b ?? ''))
      .map(([key, list]) => ({ id: `group:${by}:${key ?? ''}`, title: key ?? none, tasks: settle(list) }));
  }
  return { ...v, sections: sections.filter((s) => s.tasks.length), group: by };
}

// old: which old tasks the weekly one asks about (server/memory.js).
export function reviewView(kind, all, today, { pins = [], filter = {}, github = null, sources = null, repos, asks = null, old = () => false } = {}) {
  const active = all.find((t) => t.tags.includes(ACTIVE_TAG)) ?? null;
  const tasks = all.filter((t) => matchesFilter(t, filter));
  const pinned = resolvePins(pins, all);
  const item = (t) => toItem(t, today, { pinned: pinned.includes(t), github, sources, repos, asks });
  const { sections, notes } = REVIEW_BUILDERS[kind](tasks, today, item, kind === 'weekly' ? oldTasks(tasks, today, { pinned }).filter(old) : []);
  return {
    today,
    active: active && item(active),
    sections: waitingLast(sections).filter((s) => s.tasks.length),
    counts: countsOf(tasks),
    review: { kind, notes },
  };
}

// What got done: finished tasks (as finished() gives them) of a period, the newest day first.
export const PERIODS = ['today', 'week', 'lastWeek', 'month'];
const periodOf = (period, today) => {
  const monday = weekStart(today);
  return { today: [today, today], week: [monday, today], lastWeek: [addDays(monday, -7), addDays(monday, -1)], month: [addDays(today, -29), today] }[period];
};
export function doneView(done, all, today, { period = 'week', filter = {}, github = null, sources = null, repos } = {}) {
  const [from, to] = periodOf(period, today);
  const days = new Map();
  let n = 0;
  for (const t of done) {
    if (!t.done || t.done < from || t.done > to || !matchesFilter(t, filter)) continue;
    if (!days.has(t.done)) days.set(t.done, []);
    days.get(t.done).push(toItem(t, today, { github, sources, repos }));
    n += 1;
  }
  const near = { [today]: 'Today, ', [addDays(today, -1)]: 'Yesterday, ' };
  const sections = [...days.keys()].sort().reverse().map((day) => ({ id: `done:${day}`, title: `${near[day] ?? ''}${dayLabel(day)}`, tasks: days.get(day) }));
  const active = all.find((t) => t.tags.includes(ACTIVE_TAG)) ?? null;
  return { today, active: active && toItem(active, today, { github, sources, repos }), sections, counts: countsOf(all), done: { period, count: n } };
}
