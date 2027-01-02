// The TRO API, independent of transport: handle({method, path, query, body}) -> {status, body}.
// The local HTTP server uses it today; a relay (e.g. a Cloudflare Worker socket) can use it later.
import { randomUUID } from 'node:crypto';
import { dayDiff, ymd } from '../core/dates.js';
import { mailTaskText, pageTaskText, selectionTaskText, parseTaskUrl, slackLink } from '../core/links.js';
import {
  cleanTitle, conversationName, isSlackMessage, slackAppLink, slackDomain, slackMessages, slackTaskText, titlePrompt, wordsTitle,
} from '../core/slack.js';
import { setBody, setTitle } from '../core/title.js';
import { PINS_HEADER, parsePins, pinLine, pinMatches, resolvePins } from '../core/pins.js';
import {
  cancel, complete, displayText, newTaskLine, parseTaskLine, setArea, setBlockLink, setDate, setPriority, setProject, setRecurrence, setStatus, setTag,
  setTier,
} from '../core/task.js';
import { copyOf } from '../core/copy.js';
import { completeRepeating } from '../core/recurrence.js';
import { areaFromPath, inTroScope, isAreaName } from '../core/rules.js';
import { bulletOf, childIndent, nested, outdent, reindent, whereLine } from '../core/where.js';
import {
  ACTIVE_TAG, GROUPS, OLD_DAYS, PERIODS, REVIEWS, TIERS, TOP3_TAG, WF_TAG, allView, doneView, facets, finished, focusView, groupView, inboxView, isFreeTag,
  isInbox, asksAgain, oldTasks, reviewView, reviewsDue, toItem,
} from '../core/views.js';
import { addToPeople, parsePeople } from '../core/people.js';
import { tourLines, tourStep } from '../core/tour.js';
import { createMemory } from './memory.js';
import { MODELS } from './suggest.js';
import { createTop3 } from './top3.js';

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRIORITIES = ['0', '1', '2', '3', '4', '5'];
// What obsidian-tasks accepts after # (or #a/, #p/) in a tag.
const AREA_RE = /^[^\s!@#$%^&*(),.?":{}|<>]+$/;
const TAG_RE = /^#[^\s!@#$%^&*(),.?":{}|<>]+$/;
// What obsidian-tasks reads as a repeat rule (src/Task/Recurrence.ts), starting with "every".
const RULE_RE = /^every [a-zA-Z0-9, !]+$/i;

// So often a task is put off before it is asked for its first small step, and so many old ones a weekly review asks about.
const SNOOZES = 3;
const OLD_AT_ONCE = 3;
// What answers whether an old task is still wanted.
const ANSWERS = ['stay', 'tier', 'due', 'start', 'until', 'scheduled', 'wf', 'top3', 'pin', 'activate', 'done', 'cancel', 'delete'];

// { area, project, tag, q, group, done, period } from a query or body; empty values drop out.
// done: with the tasks finished today; period: which ones the view 'done' lists; held: [{ id, raw }] of tasks the page keeps in
// their place after a change (web/held.js), which come along as they are now.
function filterOf(src = {}) {
  const f = {};
  if (src.area) f.area = String(src.area);
  if (src.project) f.project = String(src.project).replace(/^#?(p\/)?/, '');
  if (src.tag) f.tag = String(src.tag).replace(/^#?/, '#');
  if (src.q) f.q = String(src.q);
  if (src.group) f.group = String(src.group);
  if (src.done) f.done = true;
  if (src.period) f.period = String(src.period);
  if (Array.isArray(src.held) && src.held.length) f.held = src.held.map((h) => ({ id: String(h?.id), raw: String(h?.raw) }));
  return f;
}

function need(ok, message) {
  if (!ok) throw new ApiError(400, message);
}

const toggle = (tag) => (line) => setTag(line, tag, !parseTaskLine(line).tags.includes(tag));
const dateAction = (field) => (line, value) => {
  need(value === null || value === undefined || DATE_RE.test(value), `${field} must be YYYY-MM-DD or null`);
  return setDate(line, field, value ?? null);
};

const APP_ID_RE = /^tro-/;
// So long after a key (ms), ⌘Z is meant for it.
const JUST_NOW = 15_000;
const pathOf = (id) => id.slice(0, id.lastIndexOf(':'));
const noteName = (path) => path.split('/').pop().replace(/\.md$/, '');

export function createApi({
  vault, inbox = '_org/Inbox/_Tasks.md', pinsFile = '_org/tro-pins.md', stateFile = '_org/tro-state.md', peopleFile = '_org/tro-people.md',
  vaultName = 'vault', today = () => ymd(new Date()),
  newId = () => `tro-${randomUUID().slice(0, 6)}`, suggester = null, settings = null, reminders = null, remindersBridge = null, titler = null,
  github = null, sources = null, meetings = null, updates = null, slackWorkspaces = null, models = Object.keys(MODELS), builtin = [], slack = true, now = Date.now,
  memory: remembered = null,
  plugins = null, // download only
}) {
  const memory = remembered ?? createMemory(today);
  const undoStack = [];
  // The step the last undo could not take back, as its note was changed since: the next one skips it.
  let blocked = null;
  // When the person last did something, and the task a source took out of the notes last.
  let acted = -Infinity;
  let went = null;
  // What the Focus of the Mac shows: { areas, except, lifted }, or null.
  let focus = null;
  // Since when a waiting task asks again on its start date (server/main.js).
  const asks = () => settings?.get().waiting?.since ?? null;
  // The first tasks (core/tour.js): 'offer' to a folder that has no task yet and was not asked, { left: the steps to do,
  // lines: how many are in the notes } while there are any, else null.
  const toured = () => !settings || settings.get().tour.folders.includes(vault.root);
  const tour = () => {
    const steps = vault.allTasks().filter(tourStep);
    if (steps.length) return { left: steps.filter((t) => vault.tasks().includes(t)).map(tourStep), lines: steps.length };
    return vault.hasTasks() || toured() || !vault.complete() ? null : 'offer';
  };
  const setToured = () => settings.set({ tour: { folders: [...settings.get().tour.folders, vault.root] } });
  // Something asks a server now and then, less often while nobody is at the computer.
  const watching = () => Boolean(github?.on()
    || plugins?.on() // download only
  );
  const pins = () => parsePins(vault.text(pinsFile) ?? '');
  // Finished tasks, all or those of a day.
  const doneTasks = (day = null) => vault.allTasks().filter((t) => t.done && (!day || t.done === day) && vault.statusTypes.get(t.status) === 'DONE' && inTroScope(t)).map(finished);
  const views = { focus: focusView, inbox: inboxView, all: allView, done: (all, day, o) => doneView(doneTasks(), all, day, { ...o, period: o.filter.period }) };
  for (const kind of REVIEWS) views[kind] = (...args) => reviewView(kind, ...args);
  const viewName = (name = 'focus') => {
    need(views[name], `unknown view: ${name}`);
    return name;
  };
  // tro-last-<key> dates of the TRO state note, read from its frontmatter.
  const stateLines = () => (vault.text(stateFile) ?? '').split('\n').map((l) => l.replace(/\r$/, ''));
  const lastDone = (key) => {
    const lines = stateLines();
    const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    const m = lines.slice(1, Math.max(end, 1)).join('\n').match(new RegExp(`^tro-last-${key}:\\s*"?([\\d-]+)"?`, 'm'));
    return m?.[1] ?? null;
  };
  // Whom one meets now or in a moment, with their tasks.
  const meetingsNow = () => meetings?.views({ tasks: vault.tasks(), people: parsePeople(vault.text(peopleFile) ?? ''), today: today() }) ?? [];
  // The tasks the page holds: { was: the id it asked with, now: how the task is, null for one that is done, gone or another by now }. changed: the
  // lines that were just written, so it is the same task whatever they say.
  const heldNow = (held, changed) => {
    const tasks = vault.tasks();
    return held.map(({ id, raw }) => {
      const was = parseTaskLine(raw);
      const here = tasks.find((t) => t.id === id);
      const inNote = (pred) => tasks.find((t) => t.path === pathOf(id) && pred(t));
      const now = (changed.has(id) && here) || (here?.raw === raw && here) || inNote((t) => t.raw === raw)
        || (was?.blockId && inNote((t) => t.blockId === was.blockId)) || (here && was && displayText(here) === displayText(was) && here);
      return { was: id, now: now ? itemOf(now.id) : null };
    });
  };
  // What copies wrote, or took out again, changed no task.
  const written = (patches) => new Set(patches.filter((p) => !p.copy).map((p) => `${p.path}:${p.line}`));
  const view = (name, filter = {}, patches = []) => {
    const v = placed(name, filter);
    return filter.held ? { ...v, held: heldNow(filter.held, written(patches)) } : v;
  };
  const placed = (name, filter) => {
    need(!filter.group || GROUPS.includes(filter.group), `group by one of: ${GROUPS.join(', ')}`);
    need(!filter.period || PERIODS.includes(filter.period), `the period is one of: ${PERIODS.join(', ')}`);
    // What got done has its days already.
    const group = name === 'done' && filter.group === 'due' ? null : filter.group;
    const met = meetingsNow();
    // A review and what got done are about all of it.
    if (focus && !focus.lifted && ['focus', 'inbox', 'all'].includes(viewName(name))) filter = { ...filter, focus };
    filter = { ...filter, gitTag: github?.tag };
    const v = { unread: vault.unread.size ? { paths: [...vault.unread.keys()].sort(), complete: vault.complete() } : null, undo: undoStack.length > 0, went, update: updates?.line() ?? null, updates: updates?.info().available ?? false, tour: tour(), presence: watching(), focus, huddles: Boolean(meetings && settings.get().meetings.enabled && settings.get().meetings.slack), meetings: met.map(({ groups, size, people, me, ...m }) => ({ ...m, names: groups.map((g) => g.name) })), github: github?.on() ?? false, ...groupView(views[viewName(name)](vault.tasks(), today(), { pins: pins(), filter, github, sources, repos: vault.repos(), asks: asks(), meetings: met, old: memory.picked, ...(filter.done ? { done: doneTasks(today()) } : {}) }), group, today()) };
    v.update ??= github?.line() ?? null;
    v.update ??= plugins?.line() ?? null; // download only
    // The app's own inbox note goes by what it is, whatever its file is called.
    const own = v.sections.find((s) => s.id === inbox);
    if (own) own.title = 'New';
    if (v.review) return { ...v, counts: { ...v.counts, top3: vault.tasks().filter((t) => t.tags.includes(TOP3_TAG)).length }, review: { ...v.review, last: lastDone(v.review.kind) } };
    if (viewName(name) !== 'focus') return v;
    const last = Object.fromEntries(REVIEWS.map((k) => [k, lastDone(k)]));
    return { ...v, reviewsDue: reviewsDue(last, today(), vault.tasks().filter((t) => !tourStep(t))), noAccount: github?.noAccount() ?? false };
  };
  // The view plus the task an action changed (null once it is done), so a surface can follow it.
  const itemOf = (id) => {
    const t = vault.tasks().find((x) => x.id === id);
    return t ? toItem(t, today(), { pinned: resolvePins(pins(), vault.tasks()).includes(t), github, sources, repos: vault.repos(), asks: asks() }) : null;
  };
  // touched: the task an action changed, or a list of them for an action on several.
  const viewWith = (touched, name, filter, patches) => ({
    ...view(name, filter, patches), touched: Array.isArray(touched) ? touched.map(itemOf).filter(Boolean) : itemOf(touched),
  });

  // Areas, projects and tags come from the open tasks; one that no task has yet needs create.
  const known = (kind, value, create) => {
    need(create || facets(vault.tasks())[kind].some(([x]) => x === value), `no open task has ${value} yet; create adds it`);
  };

  const actions = {
    pause: (line) => setTag(line, ACTIVE_TAG, false),
    cancel: (line) => cancel(setTag(line, ACTIVE_TAG, false), today()),
    // Waiting from now on: a start date that came before is over, else it would ask at once.
    wf: (line) => {
      const out = toggle(WF_TAG)(line);
      return asksAgain(parseTaskLine(out), today(), asks()) ? setDate(out, 'start', null) : out;
    },
    top3: (line) => {
      const t = parseTaskLine(line);
      if (t.tags.includes(TOP3_TAG)) return setTag(line, TOP3_TAG, false);
      let out = TIERS.some((x) => t.tags.includes(`#${x}`)) ? line : setTag(line, '#now', true);
      out = setTag(out, TOP3_TAG, true);
      return t.due ? out : setDate(out, 'due', today());
    },
    tier: (line, value) => {
      need(TIERS.includes(value), `tier must be one of ${TIERS.join(', ')}`);
      return setTier(line, value);
    },
    due: dateAction('due'),
    // A snooze, and for a waiting task a day it waits until, unless something happens before.
    start: dateAction('start'),
    until: dateAction('start'),
    scheduled: dateAction('scheduled'),
    priority: (line, value) => {
      need(PRIORITIES.includes(String(value)), 'priority must be 0-5');
      return setPriority(line, String(value));
    },
    area: (line, value, { create }) => {
      need(!value || AREA_RE.test(value), 'area must be one word, no spaces or #');
      if (value) known('areas', value, create);
      return setArea(line, value || null);
    },
    repeat: (line, value) => {
      need(!value || RULE_RE.test(value), 'a repeat rule reads like "every week" or "every 2 days when done"');
      return setRecurrence(line, value || null);
    },
    project: (line, value, { create }) => {
      need(!value || AREA_RE.test(value), 'project must be one word, no spaces or #');
      if (value) known('projects', value, create);
      return setProject(line, value || null);
    },
    // value: the free tags the task should have; only the difference is written.
    tags: (line, value, { create }) => {
      need(Array.isArray(value), 'tags must be a list');
      const wanted = value.map((x) => (String(x).startsWith('#') ? String(x) : `#${x}`));
      need(wanted.every((x) => TAG_RE.test(x)), 'a tag is one word, no spaces');
      need(wanted.every(isFreeTag), 'tiers, top 3, waiting, area and project have keys of their own');
      const current = parseTaskLine(line).tags.filter(isFreeTag);
      for (const x of wanted.filter((w) => !current.includes(w))) known('tags', x, create);
      let out = line;
      for (const x of current.filter((c) => !wanted.includes(c))) out = setTag(out, x, false);
      for (const x of wanted.filter((w) => !current.includes(w))) out = setTag(out, x, true);
      return out;
    },
    // The text without tags, dates and link targets, as the list shows it.
    title: (line, value) => {
      need(typeof value === 'string' && value.trim(), 'the title must not be empty');
      return setTitle(line, value);
    },
    reopen: (line) => {
      const t = parseTaskLine(line);
      need(t.done, 'the task is not done');
      need(!t.recurrence, 'It repeats, so the next one is there already; ⌘Z takes back the last change');
      return setDate(setStatus(line, ' '), 'done', null);
    },
    // Everything after the checkbox.
    line: (line, value) => {
      need(typeof value === 'string' && value.trim(), 'the line must not be empty');
      return setBody(line, value);
    },
  };

  // An action that says it failed has changed nothing: what it did before the error goes back.
  async function giveBack(patches, e) {
    await takeBack(patches).catch(() => {
      const notes = [...new Set(patches.filter((p) => !p.undo).map((p) => `“${noteName(p.path)}”`))];
      throw new ApiError(500, `This was done only in part, and that could not be taken back. Please look at the note${notes.length > 1 ? 's' : ''} ${notes.join(', ')}.`);
    });
    throw e;
  }
  // The next part of an action that made these changes already.
  const orBack = async (patches, next) => {
    try {
      return await next();
    } catch (e) {
      return giveBack(patches, e);
    }
  };

  // The text of a note before something is added to it: one that is not known yet may be there.
  async function textNow(path) {
    if (!vault.text(path)?.trim()) await vault.refresh(path, { must: true });
    return vault.text(path) ?? '';
  }

  // A change to a task nobody pressed a key on: a snoozed one sleeps on. Returns the patches.
  async function editAside(t, fn) {
    const patch = await vault.edit(t.id, t.raw, fn);
    const after = vault.allTasks().find((x) => x.id === t.id);
    const undo = after && await orBack([patch], () => github?.changed(t, after));
    return [patch, ...(undo ? [{ undo, path: t.path, before: [], after: [] }] : [])];
  }

  async function clearActive(exceptId) {
    const patches = [];
    for (const t of vault.tasks().filter((x) => x.tags.includes(ACTIVE_TAG) && x.id !== exceptId)) {
      patches.push(...await orBack(patches, () => editAside(t, (l) => setTag(l, ACTIVE_TAG, false))));
    }
    return patches;
  }

  async function activate(id, raw) {
    const patch = await vault.edit(id, raw, (l) => setTag(l, ACTIVE_TAG, true));
    return [patch, ...(await orBack([patch], () => clearActive(id)))];
  }

  async function done(id, raw) {
    const t = parseTaskLine(raw);
    need(t, 'not a task line');
    if (!t.recurrence && !t.onCompletion) {
      return [await vault.edit(id, raw, (l) => complete(setTag(l, ACTIVE_TAG, false), today()))];
    }
    // A repeat rule or 🏁: the lines the Tasks plugin would write, the next one without #top3.
    let lines;
    try {
      lines = completeRepeating(setTag(raw, ACTIVE_TAG, false), today(), vault.recurrence);
    } catch (e) {
      throw new ApiError(400, `${e.message}; ⇧R changes it`);
    }
    lines = lines.map((x) => (parseTaskLine(x)?.status === ' ' ? setTag(x, TOP3_TAG, false) : x));
    // Subtasks stay with the done line, so the next one goes below all of that; so does where you stopped, while other notes
    // stay where they are. When 🏁 deletes the task, where you stopped goes with it and the rest moves up, as with ⌫.
    const { where, line, path, indent, subs } = taskAt(id, raw);
    const all = linesOf(path);
    const block = all.slice(line, line + 1 + nested(all, line));
    const [first, ...rest] = lines;
    if (block.length === 1 || parseTaskLine(lines.at(-1) ?? '')?.status === 'x') return [await vault.edit(id, raw, () => lines)];
    const from = block.map((_, i) => i).filter((i) => i && line + i !== where?.line);
    const left = from.map((i) => block[i]);
    if (first && parseTaskLine(first).status === 'x') {
      if (subs) return [await vault.replace(path, line, block, [first, ...block.slice(1), ...rest])];
      return [await vault.replace(path, line, block, [first, ...(where ? [where.raw] : []), ...rest, ...left], [0, ...(where ? [where.line - line] : []), ...rest.map(() => null), ...from])];
    }
    return [await vault.replace(path, line, block, [...lines, ...(lines.length ? left : outdent(left, indent))], [...lines.keys(), ...from])];
  }

  const linesOf = (path) => (vault.text(path) ?? '').split('\n').map((l) => l.replace(/\r$/, ''));
  // The task on this line, or where it moved to in its note; a conflict when the line reads differently by now.
  function taskAt(id, raw) {
    const same = vault.allTasks().filter((x) => x.path === pathOf(id) && x.raw === raw);
    const t = same.find((x) => x.id === id) ?? (same.length === 1 ? same[0] : null);
    if (!t) throw new ApiError(409, 'The task changed since it was shown; refreshed.');
    return t;
  }

  // Where you stopped, or the first small step (core/where.js): one line under the task, in place of the one it has. A step
  // that is done goes with an empty text. Returns the patches and the task's id.
  async function where(id, raw, value, { step = false } = {}) {
    const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    const t = taskAt(id, raw);
    if (step && !text) return { patches: t.where?.step ? [await vault.replace(t.path, t.where.line, [t.where.raw], [])] : [], touched: t.id };
    need(text, 'where you stopped must not be empty');
    if (t.where?.text === text) return { patches: [], touched: t.id };
    const line = whereLine(linesOf(t.path), t.line, text, { step });
    const patch = t.where ? await vault.replace(t.path, t.where.line, [t.where.raw], [line]) : await vault.edit(t.id, raw, (l) => [l, line]);
    return { patches: [patch], touched: t.id };
  }

  // Takes the task out of its note, with where you stopped. What else is under it stays, one level up.
  async function remove(id, raw, { processed = true } = {}) {
    const t = taskAt(id, raw);
    const lines = linesOf(t.path);
    const block = lines.slice(t.line, t.line + 1 + nested(lines, t.line));
    const from = block.map((_, i) => i).filter((i) => i && t.line + i !== t.where?.line);
    const rest = from.map((i) => block[i]);
    // The unpinning reads the task, so it comes first.
    const patches = await unpin(t.id, raw, { keepId: true });
    patches.push({ ...(await orBack(patches, () => vault.replace(t.path, t.line, block, outdent(rest, t.indent), from))), raw });
    if (processed && isInbox(t)) patches.push(...(await orBack(patches, () => stamp('process'))));
    return { patches, touched: null };
  }

  // A new subtask, below everything that is under the task.
  async function addSub(id, raw, value, set) {
    need(typeof value === 'string' && value.trim(), 'text must not be empty');
    const t = taskAt(id, raw);
    const lines = linesOf(t.path);
    const last = t.line + nested(lines, t.line);
    const line = typed(newTaskLine(value.trim().split(/\s*[\r\n]+\s*/).join(' '), today()), set).replace(/^-/, bulletOf(raw));
    return { patches: [await vault.replace(t.path, last, [lines[last]], [lines[last], childIndent(lines, t.line) + line])], touched: t.id };
  }

  // The task with all that is nested under it, below what the task `to` ({ id, raw }) has already, or with null to the top
  // level, right after the block it was in. Into another note it is written there first and taken out here then, so nothing
  // is lost in between.
  async function move(id, raw, to) {
    const t = taskAt(id, raw);
    const lines = linesOf(t.path);
    const size = 1 + nested(lines, t.line);
    let block = lines.slice(t.line, t.line + size);
    const p = to ? taskAt(to.id, to.raw) : vault.allTasks().find((x) => x.id === t.parents.at(-1));
    need(p, 'It is at the top level already');
    need(p.id !== t.id && !p.parents.includes(t.id), 'A task can’t go under itself');
    need(!to || vault.tasks().includes(p), 'That task is not open');
    if (to && t.parents[0] === p.id) return { patches: [], touched: t.id };
    const there = p.path === t.path ? lines : linesOf(p.path);
    const at = p.line + nested(there, p.line) + 1;
    if (!to) {
      // On its own it keeps what it had from its parents, so it stays where it was seen.
      const { tier, area, project } = t.inherited;
      let line = tier && !t.tags.includes(WF_TAG) ? setTier(raw, tier) : raw;
      if (area) line = setArea(line, area);
      if (project) line = setProject(line, project);
      block[0] = line;
    }
    block = reindent(block, t.indent, to ? childIndent(there, p.line) : p.indent);
    const moved = vault.allTasks().filter((x) => x.path === t.path && x.line >= t.line && x.line < t.line + size);
    const patches = [];
    let first;
    if (p.path === t.path) {
      const lo = Math.min(t.line, at);
      const hi = Math.max(t.line + size, at);
      first = at <= t.line ? at : at - size;
      const order = (own, others) => (at <= t.line ? [...own, ...others.slice(at, t.line)] : [...others.slice(t.line + size, at), ...own]);
      const all = [...lines.keys()].map((i) => i - lo);
      patches.push({ ...(await vault.replace(t.path, lo, lines.slice(lo, hi), order(block, lines), order(all.slice(t.line, t.line + size), all))), raw });
    } else {
      const ids = block.map(blockIdOf).filter(Boolean);
      const taken = ids.find((x) => there.some((l) => blockIdOf(l) === x));
      if (taken) throw new ApiError(409, `That note has a block ^${taken} already.`);
      first = at;
      // A link within the note to what stays there has to say the note now.
      block = block.map((l) => relink(l, '', (x) => !ids.includes(x), t.path));
      patches.push(await vault.replace(p.path, at - 1, [there[at - 1]], [there[at - 1], ...block]));
      patches.push({ ...(await orBack(patches, () => vault.replace(t.path, t.line, lines.slice(t.line, t.line + size), []))), raw });
      if (ids.length) patches.push(...await orBack(patches, () => follow(ids, t.path, p.path)));
    }
    const now = vault.allTasks().find((x) => x.id === `${p.path}:${first}`);
    if (isInbox(t) && now && !isInbox(now)) patches.push(...(await orBack(patches, () => stamp('process'))));
    await orBack(patches, async () => {
      for (const x of moved) {
        const to = vault.allTasks().find((y) => y.path === p.path && y.line === first + x.line - t.line);
        if (to) await memory.follow(x, to);
      }
    });
    return { patches, touched: `${p.path}:${first}` };
  }

  // A copy of the task with what is under it, right below. One of a task that a source made, or that the memory knows something of,
  // gets a block id: by its text it would be taken for the original.
  async function duplicate(id, raw) {
    const t = taskAt(id, raw);
    const lines = linesOf(t.path);
    const last = t.line + nested(lines, t.line);
    const copy = copyOf(lines, t, vault.allTasks().filter((x) => x.path === t.path), { today: today(), types: vault.statusTypes });
    for (const x of copy) {
      const known = x.from && { made: sources?.knows(x.from), kept: memory.get(x.from) || memory.picked(x.from) };
      if (!known?.made && !known?.kept) continue;
      const blockId = freeId(t.path);
      x.line = setBlockLink(x.line, blockId);
      if (known.made) await sources.copied(x.from, blockId);
      if (known.kept) await memory.apart(blockId);
    }
    const patch = await vault.replace(t.path, last, [lines[last]], [lines[last], ...copy.map((x) => x.line)]);
    return { patches: [{ ...patch, raw, copy: true }], touched: `${t.path}:${last + 1}`, copies: [{ of: t.id, id: `${t.path}:${last + 1}`, size: copy.length }] };
  }
  const blockIdOf = (line) => line.match(/ \^([a-zA-Z0-9-]+)\s*$/)?.[1] ?? null;
  // The links [[note#^id]] of a line that name the note `from` ('' for its own) and an id that is meant, to another note.
  const relink = (line, from, meant, to) => line.replace(/\[\[([^\]|#]*)#\^([a-zA-Z0-9-]+)(\|[^\]]*)?\]\]/g, (all, name, id, label = '') => {
    const path = name.trim() && `${name.trim().replace(/\.md$/, '')}.md`;
    return meant(id) && (path ? from === path || from.endsWith(`/${path}`) : !from) ? `[[${to.replace(/\.md$/, '')}#^${id}${label}]]` : all;
  });
  // The links in all notes, the pins too, to blocks that went from one note to another.
  async function follow(ids, from, to) {
    const patches = [];
    const meant = (id) => ids.includes(id);
    for (const [path, text] of [...vault.texts]) {
      if (!ids.some((id) => text.includes(`#^${id}`))) continue;
      for (const [i, line] of linesOf(path).entries()) {
        const out = path === from ? relink(line, '', meant, to) : line;
        const now = relink(out, from, meant, to);
        if (now !== line) patches.push(await orBack(patches, () => vault.replace(path, i, [line], [now])));
      }
    }
    return patches;
  }

  // Pin lines that point at the task on this line, last first so earlier line numbers hold.
  const pinsOf = (id, raw) => {
    const task = { path: pathOf(id), blockId: parseTaskLine(raw)?.blockId };
    return task.blockId ? pins().filter((p) => pinMatches(p, task)).reverse() : [];
  };

  async function unpin(id, raw, { keepId = false } = {}) {
    const patches = [];
    for (const p of pinsOf(id, raw)) patches.push(await orBack(patches, () => vault.replace(pinsFile, p.line, [p.raw], [])));
    const { blockId } = parseTaskLine(raw);
    if (!keepId && patches.length && APP_ID_RE.test(blockId)) {
      patches.unshift(await orBack(patches, () => vault.edit(id, raw, (l) => setBlockLink(l, null))));
    }
    return patches;
  }

  // A block id that isn't in the note.
  function freeId(path) {
    const text = vault.text(path) ?? '';
    let blockId;
    do blockId = newId(); while (text.includes(`^${blockId}`));
    return blockId;
  }

  // The task's block id, and the patch that adds one (^tro-…) when it has none.
  async function ensureBlockId(id, raw) {
    const t = parseTaskLine(raw);
    need(t, 'not a task line');
    if (t.blockId) return { blockId: t.blockId, patches: [] };
    const blockId = freeId(pathOf(id));
    return { blockId, patches: [await vault.edit(id, raw, (l) => setBlockLink(l, blockId))] };
  }

  // Today's top 3 in Reminders (server/top3.js), when the Mac app runs the gateway with its helper.
  const top3Tasks = () => vault.tasks().filter((t) => t.tags.includes(TOP3_TAG));
  const mirrored = (t) => Boolean(t && settings?.get().reminders.top3.enabled && t.tags.includes(TOP3_TAG));
  const top3 = remindersBridge && settings ? createTop3({
    bridge: remindersBridge,
    settings: () => settings.get().reminders.top3,
    save: (patch) => settings.set({ reminders: { top3: patch } }),
    top3: top3Tasks,
    complete: () => vault.complete(),
    async link() {
      for (const t of top3Tasks().filter((x) => !x.blockId)) {
        try {
          const { patches } = await ensureBlockId(t.id, t.raw);
          // Part of the last undo step: that one's lines read without the id.
          undoStack.at(-1)?.push(...patches);
        } catch (e) {
          if (e.code !== 'CONFLICT' && e.status !== 409) throw e;
        }
      }
      return top3Tasks().filter((t) => t.blockId);
    },
    find(url) {
      const link = parseTaskUrl(url);
      const t = link && taskByBlock(link.blockId, link.path);
      return t && vault.tasks().includes(t) ? t : null;
    },
    finish: async (t) => remember((await act({ id: t.id, raw: t.raw, action: 'done' })).patches),
  }) : null;

  // The task with a block id: in the file it is said to be in, else the only one that has it.
  function taskByBlock(blockId, path) {
    const all = vault.allTasks().filter((t) => t.blockId === blockId);
    return all.find((t) => t.path === path) ?? (all.length === 1 ? all[0] : null);
  }

  async function pin(id, raw) {
    need(parseTaskLine(raw), 'not a task line');
    const header = (await textNow(pinsFile)).trim() ? [] : PINS_HEADER;
    if (pinsOf(id, raw).length) return unpin(id, raw, { keepId: mirrored(parseTaskLine(raw)) });
    const { blockId, patches } = await ensureBlockId(id, raw);
    patches.push(await orBack(patches, () => vault.append(pinsFile, [...header, pinLine(pathOf(id), blockId)])));
    return patches;
  }

  // Swap the pin with its visible neighbour; pins that no longer resolve are skipped.
  async function movePin(id, raw, step) {
    const all = pins();
    const tasks = vault.tasks();
    const shown = resolvePins(all, tasks).map((t) => all.find((p) => pinMatches(p, t)));
    const k = shown.findIndex((p) => p.line === pinsOf(id, raw).at(-1)?.line);
    const other = shown[k + step];
    if (k < 0 || !other) return [];
    const [lo, hi] = [shown[k].line, other.line].sort((a, b) => a - b);
    const before = (vault.text(pinsFile) ?? '').split('\n').slice(lo, hi + 1).map((l) => l.replace(/\r$/, ''));
    const after = [before.at(-1), ...before.slice(1, -1), before[0]];
    return [await vault.replace(pinsFile, lo, before, after)];
  }

  // An inbox item that gets a tier or #wf also gets the area of its file.
  const withArea = (line, before, area) => {
    const t = parseTaskLine(line);
    const processed = isInbox(parseTaskLine(before)) && !isInbox(t) && t.status === ' ';
    return processed && area && !t.tags.some((x) => x.startsWith('#a/')) ? setArea(line, area) : line;
  };

  // Sets tro-last-<key> in the TRO state note to today, as the ceremonies do. A vault without
  // the note gets one; keys a note lacks stay out.
  async function stamp(key) {
    await textNow(stateFile);
    const lines = stateLines();
    const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    const i = lines.findIndex((l, k) => k < end && l.startsWith(`tro-last-${key}:`));
    const line = `tro-last-${key}: "${today()}"`;
    if (!lines.join('').trim()) {
      const keys = [...REVIEWS, 'process'].map((k) => (k === key ? line : `tro-last-${k}:`));
      return [await vault.append(stateFile, ['---', 'doNotTrackTasks: true', ...keys, '---'])];
    }
    if (i < 0 || lines[i] === line) return [];
    return [await vault.replace(stateFile, i, [lines[i]], [line])];
  }

  // Daily review, step 1: yesterday's top 3 lose #top3; a #top3 task without a tier gets #now.
  async function startDaily() {
    const patches = [];
    for (const t of vault.tasks().filter((x) => x.tags.includes(TOP3_TAG))) {
      if (t.due && t.due < today()) patches.push(...await orBack(patches, () => editAside(t, (l) => setTag(l, TOP3_TAG, false))));
      else if (!TIERS.some((x) => t.tags.includes(`#${x}`))) patches.push(...await orBack(patches, () => editAside(t, (l) => setTag(l, '#now', true))));
    }
    return patches;
  }

  // What an action says about a task beyond its line (server/memory.js): one more snooze, that an old one is still wanted, or
  // that it is over. Adds to the patches, and returns the task's id when it is time to ask for its first small step.
  async function note(before, action, value, touched, patches) {
    const back = (undo) => ({ undo, path: before.path, before: [], after: [] });
    const task = vault.allTasks().find((t) => t.id === touched) ?? null;
    // One that a source made goes by itself, so nobody has to begin with it.
    const managed = Boolean(sources?.manages(before));
    if (task) {
      await memory.follow(before, task);
      if (action === 'start') {
        const undoSnooze = await sources?.snoozed(before, task);
        if (undoSnooze) patches.push(back(undoSnooze));
      }
      const undo = await github?.changed(before, task, { start: true, until: false, wf: false }[action] ?? null);
      if (undo) patches.push(back(undo));
    }
    const known = memory.get(before) ?? {};
    if (action === 'done') {
      if (memory.get(before) || memory.picked(before)) patches.push(back(await memory.set(before, null, { answered: true })));
      return null;
    }
    const snoozed = action === 'start' && task && value > today() && value !== before.start && !before.tags.includes(WF_TAG) && !managed;
    const answered = ANSWERS.includes(action) && memory.picked(before);
    if (!snoozed && !answered) return null;
    const snoozes = (known.snoozes ?? 0) + (snoozed ? 1 : 0);
    const entry = { ...known, ...(snoozes ? { snoozes } : {}), ...(answered ? { kept: today() } : {}) };
    // Put off a second time, it gets a block id, so the count stays with it whatever happens to its line.
    let now = task ?? before;
    if (snoozed && snoozes > 1 && !task.blockId) {
      patches.push(...(await ensureBlockId(task.id, task.raw)).patches);
      now = vault.allTasks().find((t) => t.id === touched);
      await memory.follow(before, now);
    }
    patches.push(back(await memory.set(now, entry, { answered })));
    return snoozed && snoozes >= SNOOZES && !known.step ? touched : null;
  }

  // The old tasks this week's review asks about: the same until it is done, for up to a week.
  async function pickOld() {
    const { day } = memory.old();
    if (day && dayDiff(today(), day) < 7 && !((lastDone('weekly') ?? '') >= day)) return;
    const kept = (t) => memory.get(t)?.kept;
    const old = oldTasks(vault.tasks(), today(), { pinned: resolvePins(pins(), vault.tasks()) }).filter((t) => !kept(t) || dayDiff(today(), kept(t)) > OLD_DAYS);
    await memory.pick(old.slice(0, OLD_AT_ONCE));
  }

  // Returns the patches, the id of the task the action left in place, if any, and of the one to ask for its first small step.
  async function act(what = {}) {
    const before = vault.allTasks().find((t) => t.path === pathOf(what.id ?? '') && t.raw === what.raw);
    if (what.action === 'stay') {
      const t = taskAt(what.id, what.raw);
      const undo = await memory.set(t, { ...memory.get(t), kept: today() }, { answered: true });
      return { patches: [{ undo, path: t.path, raw: t.raw, before: [], after: [] }], touched: t.id };
    }
    const r = await change(what);
    // What is remembered of a task stays with the original.
    if (!before || what.action === 'duplicate') return r;
    const ask = await orBack(r.patches, () => note(before, what.action, what.value, r.touched, r.patches));
    return { ...r, ask };
  }

  async function change({ id, raw, action, value, create = false, set = [] } = {}) {
    need(id && typeof raw === 'string' && action, 'id, raw and action are required');
    if (action === 'pin') return { patches: await pin(id, raw), touched: id };
    // A block id for a link to the task (core/links.js).
    if (action === 'link') return { patches: (await ensureBlockId(id, raw)).patches, touched: id };
    if (action === 'where') return where(id, raw, value);
    if (action === 'step') return where(id, raw, value, { step: true });
    if (action === 'delete') return remove(id, raw);
    if (action === 'duplicate') return duplicate(id, raw);
    if (action === 'sub') return addSub(id, raw, value, set);
    if (action === 'move') return move(id, raw, value ?? null);
    // A task that is back from waiting waits on, until the next news (server/github.js). The note stays as it is, but for
    // the start date it asked again for.
    if (action === 'keep') {
      const t = vault.tasks().find((x) => x.id === id && x.raw === raw);
      if (!t) throw new ApiError(409, 'The task changed since it was shown; refreshed.');
      const undo = await github?.keep(t, value);
      const patches = asksAgain(t, today(), asks()) ? [{ ...(await vault.edit(id, raw, (l) => setDate(l, 'start', null))), follow: true }] : [];
      return { patches: undo ? [...patches, { undo, path: t.path, raw }] : patches, touched: id };
    }
    if (action === 'pinUp' || action === 'pinDown') {
      return { patches: await movePin(id, raw, action === 'pinUp' ? -1 : 1), touched: id };
    }
    const before = parseTaskLine(raw);
    need(before, 'not a task line');
    // A subtask is no inbox item of its own, so it takes no area from the folder either.
    const isSub = vault.allTasks().some((t) => t.id === id && t.raw === raw && t.parents.length);
    let patches;
    if (action === 'activate') patches = await activate(id, raw);
    else if (action === 'done') patches = await done(id, raw);
    else {
      const fn = actions[action];
      need(fn, `unknown action: ${action}`);
      patches = [await vault.edit(id, raw, (l) => withArea(fn(l, value, { create }), l, !isSub && areaFromPath(pathOf(id), vault.folders)))];
    }
    if (action === 'done' || action === 'cancel') patches.push(...(await orBack(patches, () => unpin(id, raw, { keepId: true }))));
    const [first] = patches;
    const touched = first.after.length === 1 ? `${first.path}:${first.line}` : null;
    const after = vault.tasks().find((t) => t.id === touched);
    if (action === 'top3' && mirrored(after)) patches.push(...(await orBack(patches, () => ensureBlockId(after.id, after.raw))).patches);
    if (!isSub && isInbox(before) && !(after && isInbox(after))) patches.push(...(await orBack(patches, () => stamp('process'))));
    return { patches, touched };
  }

  // Ticks off the first tasks whose step was just done; self: not the one it was done on. Returns the patches and the steps.
  async function tick(steps, { self = null } = {}) {
    const patches = [];
    const ticked = [];
    for (const t of vault.tasks().filter((x) => steps.includes(tourStep(x)) && x.id !== self)) {
      try {
        patches.push(...(await act({ id: t.id, raw: t.raw, action: 'done' })).patches);
        ticked.push(tourStep(t));
      } catch (e) {
        if (e.code !== 'CONFLICT' && e.status !== 409) await giveBack(patches, e);
      }
    }
    return { patches, ticked };
  }

  // What an action was the step for. The task one works on is done with x.
  function stepOf(action, touched) {
    const after = [touched].flat().map((id) => vault.tasks().find((t) => t.id === id)).filter(Boolean);
    if (action === 'activate') return tick(['work'], { self: touched });
    if (action === 'top3' && after.some((t) => t.tags.includes(TOP3_TAG))) return tick(['top3']);
    if (action === 'due' && after.some((t) => t.due)) return tick(['due']);
    return { patches: [], ticked: [] };
  }

  // All of them out of the notes, the done ones too, from the last line up.
  async function endTour() {
    const patches = [];
    for (const t of vault.allTasks().filter(tourStep).reverse()) patches.push(...(await orBack(patches, () => remove(t.id, t.raw))).patches);
    return patches;
  }

  // One action on several tasks, each item with its own value where it has one. They change together
  // or not at all: a task that fails puts the ones before it back.
  // subs: with all open subtasks of each.
  async function actAll({ items: wanted, action, value, create = false, subs = false }) {
    need(Array.isArray(wanted) && wanted.length, 'items must list the tasks');
    let items = wanted;
    if (subs) {
      const all = new Map(vault.allTasks().map((t) => [t.id, t]));
      items = [...new Map(items.flatMap((x) => [x, ...(taskAt(x?.id, x?.raw).subs?.open ?? []).map((id) => all.get(id))]).map((x) => [x.id, { id: x.id, raw: x.raw }])).values()];
    }
    // What is under one that moves or is copied goes with it.
    if (['move', 'duplicate'].includes(action)) items = items.filter((x) => !taskAt(x?.id, x?.raw).parents.some((id) => items.some((y) => y.id === id)));
    // From the last line up, so the lines of the others hold.
    const lineOf = (item) => Number(String(item?.id).split(':').at(-1));
    const list = ['delete', 'duplicate'].includes(action) || subs ? [...items].sort((a, b) => lineOf(b) - lineOf(a)) : items;
    const patches = [];
    const touched = [];
    const copies = [];
    await orBack(patches, async () => {
      for (const item of list) {
        const r = await act({ id: item?.id, raw: item?.raw, action, value: item && 'value' in item ? item.value : value, create });
        patches.push(...r.patches);
        touched.push(r.touched);
        if (!r.copies) continue;
        // The ones below it in the note moved down.
        const [{ size, ...copy }] = r.copies;
        for (const x of copies.filter((y) => pathOf(y.id) === pathOf(copy.id))) for (const k of ['of', 'id']) x[k] = `${pathOf(x[k])}:${lineOf({ id: x[k] }) + size}`;
        copies.push(copy);
      }
    });
    if (action === 'duplicate') {
      const order = items.map((x) => pathOf(x.id));
      copies.sort((a, b) => order.indexOf(pathOf(a.id)) - order.indexOf(pathOf(b.id)) || lineOf(a) - lineOf(b));
      return { patches, touched: copies.map((x) => x.id), copies, count: list.length };
    }
    return { patches, touched, count: list.length };
  }

  // What the page understood of a new task typed in one go (core/quick.js), set as the keys do.
  function typed(line, set) {
    need(Array.isArray(set), 'set must be a list');
    let out = line;
    for (const { kind, value, create = false } of set) {
      const [action, x] = {
        due: ['due', value], start: ['start', value], repeat: ['repeat', value], priority: ['priority', value], project: ['project', value],
        person: ['tags', [...parseTaskLine(out).tags.filter(isFreeTag), `#agenda/${value}`]],
      }[kind] ?? [];
      need(action, `unknown: ${kind}`);
      out = actions[action](out, x, { create });
    }
    return out;
  }

  async function capture({ text, activate: start = false, set = [] } = {}) {
    need(typeof text === 'string' && text.trim(), 'text must not be empty');
    // A task is one line, also from a shortcut that hands over several.
    let line = newTaskLine(text.trim().split(/\s*[\r\n]+\s*/).join(' '), today());
    line = typed(line, set);
    if (start) line = setTag(line, ACTIVE_TAG, true);
    const patch = await vault.append(inbox, line);
    return [patch, ...(start ? await orBack([patch], () => clearActive(`${inbox}:${patch.line}`)) : [])];
  }

  // The active task, and after a pause or a switch the same one again as the task you left (null when
  // it is still active). Taking #doing off moves no lines, so it is where it was.
  const activeTask = () => vault.tasks().find((t) => t.tags.includes(ACTIVE_TAG)) ?? null;
  const leftNow = (before) => {
    const item = before && itemOf(before.id);
    return item && !item.active ? item : null;
  };

  // Takes back what an action did: its changes to notes, all or none, and what it changed elsewhere (undo).
  async function takeBack(patches, { failed = () => {} } = {}) {
    // `first`: what has to be back elsewhere before its lines go, and goes again when they can't.
    const first = patches.filter((p) => p.first);
    try {
      for (const p of first) await p.undo();
      try {
        await vault.undo(patches.filter((p) => !p.undo));
      } catch (e) {
        for (const p of first) await p.redo();
        throw e;
      }
    } catch (e) {
      failed();
      throw e;
    }
    for (const p of patches.filter((x) => x.undo && !x.first)) await p.undo();
  }

  // join: the tasks as they were changed. They go into the step that left them so, if that is the last one.
  function remember(patches, join) {
    if (!patches.length) return;
    blocked = null;
    const last = undoStack.at(-1) ?? [];
    if (join?.every((x) => last.some((p) => p.raw === x.raw || p.after?.includes(x.raw)))) {
      last.push(...patches.map((p) => ({ ...p, follow: true })));
      return;
    }
    acted = now();
    undoStack.push(patches);
    if (undoStack.length > 50) undoStack.shift();
  }

  // Takes back the last step and returns its patches. One that fails stays; when its note was changed since, the next undo tries it
  // once more, and skips it for the step before if that fails too.
  async function undoLast() {
    const again = blocked;
    blocked = null;
    for (let skipped = false; ; skipped = true) {
      const patches = undoStack.pop();
      if (!patches) throw new ApiError(409, skipped ? 'That step was skipped. There is nothing else to undo.' : 'Nothing to undo.');
      const at = undoStack.length;
      try {
        await takeBack(patches, { failed: () => undoStack.splice(at, 0, patches) });
        return patches;
      } catch (e) {
        const changed = e.code === 'CONFLICT';
        if (!e.note || (!changed && !e.syscall)) throw e;
        if (!changed) throw new ApiError(500, `Nothing was undone: the note “${noteName(e.note)}” can’t be written. You can try again.`);
        if (patches !== again) {
          blocked = patches;
          throw new ApiError(409, `Nothing was undone: the note “${noteName(e.note)}” was changed in the same place since. ⌘Z again skips this step.`);
        }
        undoStack.splice(undoStack.indexOf(patches), 1);
      }
    }
  }

  // The steps of undo that made a task what it was, once it is gone without a word: they have nothing to take back any more.
  function forgetSteps({ path, raw }) {
    let line = raw;
    for (let i = undoStack.length - 1; i >= 0; i -= 1) {
      const step = undoStack[i];
      const p = step.find((x) => x.path === path && !x.undo && x.after?.length === 1 && x.after[0] === line && x.before?.length === 1);
      if (!p) continue;
      [line] = p.before;
      const rest = step.filter((x) => x !== p);
      if (rest.some((x) => !x.undo)) undoStack[i] = rest;
      else undoStack.splice(i, 1);
    }
  }

  // The way of the sources to the notes (server/sources.js).
  const notes = {
    // A pin names a task by its block id, so the line gets it before it is written.
    ready: (line, set) => (set?.pin ? setBlockLink(line, newId()) : line),
    async add(line, set) {
      const patch = await vault.append(inbox, line);
      if (!set?.pin) return;
      const task = vault.tasks().find((t) => t.raw === line);
      if (task) await orBack([patch], () => pin(task.id, line));
    },
    // Takes a task out again. Undo brings it back and tells the source; right after a key ⌘Z is about that key first.
    // quiet: it is not in view, so nothing is said and ⌘Z has nothing to do with it.
    async drop(task, word, onUndo, { quiet = false } = {}) {
      const { patches } = await remove(task.id, task.raw, { processed: false });
      if (quiet) {
        forgetSteps(task);
        return;
      }
      const last = now() - acted < JUST_NOW && undoStack.length > 0;
      undoStack.splice(last ? -1 : undoStack.length, 0, [...patches, { undo: onUndo, path: task.path, raw: task.raw }]);
      went = { id: randomUUID(), text: displayText(task), word, undo: !last };
    },
  };

  // Reminders is there when the Mac app runs the gateway with its helper (server/reminders.js).
  const settingsBody = async () => {
    need(settings, 'settings are not set up');
    const info = reminders ? await reminders.info() : { available: false };
    if (reminders && top3) {
      const { list } = settings.get().reminders.top3;
      info.lists = info.lists?.filter((l) => l.id !== list) ?? null;
      info.top3 = await top3.info();
    }
    return {
      settings: settings.get(),
      models: Object.entries(MODELS).filter(([key]) => models.includes(key)).map(([key, m]) => ({
        key, label: m.label, size: builtin.includes(key) ? 'built in' : m.size,
      })),
      reminders: info,
      github: github ? await github.info() : null,
      updates: updates?.info() ?? null,
      meetings: meetings ? { ...await meetings.info(), people: vault.text(peopleFile) === null ? null : peopleFile } : { available: false },
      slack,
      ...(plugins && { plugins: await plugins.info() }), // download only
    };
  };

  // The task suggestions are asked for: { id, raw }.
  const suggestFor = (x) => {
    const t = vault.tasks().find((y) => y.id === x?.id);
    if (!t || t.raw !== x.raw) throw new ApiError(409, 'The task changed since it was shown; refreshed.');
    return t;
  };
  // What a module says is wrong with a request.
  const refused = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      throw e instanceof RangeError ? new ApiError(400, e.message) : e;
    }
  };

  // Undoes a confirmed list: its reminders are open again. The list is the one before first, or they would be taken again.
  const handBack = (ids, confirmed, before) => {
    const swap = async (from, to) => {
      const { list, after } = settings.get().reminders;
      if (list === from.list && after === from.after) await settings.set({ reminders: to });
      await reminders.idle();
    };
    return {
      first: true,
      path: '',
      before: [],
      after: [],
      async undo() {
        await swap(confirmed, before);
        try {
          await reminders.reopen(ids);
        } catch (e) {
          await swap(before, confirmed);
          throw new ApiError(502, `The reminders could not be opened again: ${e.message}`);
        }
      },
      async redo() {
        await reminders.complete(ids);
        await swap(before, confirmed);
      },
    };
  };

  const lookAt = async (id) => {
    let found;
    try {
      found = await reminders.look(id);
    } catch (e) {
      throw new ApiError(502, e.message);
    }
    if (!found) throw new ApiError(404, 'There is no such list in Reminders.');
    return found;
  };

  const routes = {
    'GET /api/view': ({ query }) => {
      updates?.started();
      return view(query?.view, filterOf(query));
    },
    // The same with a filter in the body, for the page while it holds tasks in their place.
    'POST /api/view': ({ body }) => view(body?.view, filterOf(body?.filter)),
    'GET /api/inbox': ({ query }) => view('inbox', filterOf(query)),
    'GET /api/facets': () => facets(vault.tasks(), github?.tag),
    // The open tasks another one can go under: { id, raw, text, note, of: the parent's name, parents }.
    'GET /api/tasks': () => ({
      tasks: vault.tasks().map((t) => ({ id: t.id, raw: t.raw, text: displayText(t), note: noteName(t.path), of: t.parent?.text ?? null, parents: t.parents })),
    }),
    // Labels the local model suggests for a task (server/suggest.js); raw guards against a stale line.
    'GET /api/suggest': async ({ query }) => {
      const t = suggestFor(query);
      if (!suggester) return { source: 'off', suggestions: [], reason: 'suggestions are not set up' };
      const local = await suggester.suggest(t);
      // Download only, from here
      // With a plugin that may suggest: what it said about this task before goes first, else more says that it can be asked.
      const own = local.source === 'off' ? null : await plugins?.suggests(suggester.about(t));
      if (own) {
        const list = own.kept ? await suggester.picked(t, own.kept) : [];
        return list.length ? { source: 'plugin', suggestions: list, from: own.name } : { ...local, from: own.name, ...(!own.kept && { more: true }) };
      }
      // to here.
      return local;
    },
    // Download only, from here
    // Asks the plugin, if it may, which sends the task to where that says: { id, raw } as above.
    'POST /api/suggest': async ({ body }) => {
      const t = suggestFor(body);
      const about = suggester?.about(t);
      const own = suggester && await plugins?.suggests(about);
      const question = own && !own.kept ? await suggester.question(t) : null;
      const picks = own?.kept ?? (question && await plugins.suggest({ about, ...question }));
      return picks ? { suggestions: await suggester.picked(t, picks), from: own.name } : { suggestions: [] };
    },
    // to here.
    // This Mac's settings (server/settings.js) and the models they offer; a change loads the new model.
    'GET /api/settings': () => settingsBody(),
    'POST /api/settings': async ({ body }) => {
      need(settings, 'settings are not set up');
      need(!body?.suggest?.model || models.includes(body.suggest.model), `the model must be one of ${models.join(', ')}`);
      // What takes reminders out of Reminders comes only with its question (/api/reminders/confirm).
      const { enabled, list, after } = settings.get().reminders;
      const wanted = body?.reminders ?? {};
      need(!wanted.list || wanted.list === list, 'a Reminders list has to be confirmed');
      need(wanted.after !== 'delete' || after === 'delete' || !list, 'deleting reminders has to be confirmed');
      // Turned on again, the list is asked for again: it may be long ago, or never have been confirmed.
      const patch = wanted.enabled && !enabled ? { ...body, reminders: { ...wanted, list: null } } : body;
      try {
        await settings.set(patch);
      } catch (e) {
        throw new ApiError(400, e.message);
      }
      if (body?.areas) vault.setFolders(settings.get().areas);
      if (body?.suggest?.model) suggester?.warm?.().catch(() => {});
      if (body?.reminders?.top3) await top3?.sync();
      if (body?.meetings) await meetings?.changed();
      // Which news brings tasks back is decided here; the rest asks GitHub again.
      if (body?.github?.back || body?.github?.make) await github?.switched();
      if (Object.keys(body?.github ?? {}).some((k) => !['back', 'away', 'make'].includes(k))) github?.check({ all: true });
      else if (body?.github?.make) github?.check();
      return settingsBody();
    },
    // What a Reminders list would give; only looks.
    'GET /api/reminders/list': async ({ query }) => {
      need(reminders?.look && settings, 'harvesting Reminders needs the Mac app');
      return lookAt(query?.id);
    },
    // The answer to the question about a list: from now on it is harvested, at once for the first time. open: the number the
    // question said; when there are more by now, it is asked again.
    'POST /api/reminders/confirm': async ({ body }) => {
      need(reminders?.look && settings, 'harvesting Reminders needs the Mac app');
      const { list, after, open } = body ?? {};
      need(settings.get().reminders.enabled, 'the harvest is turned off');
      need(['complete', 'delete'].includes(after), 'after must be complete or delete');
      need(Number.isInteger(open), 'open must say how many reminders were asked about');
      if ((await lookAt(list)).open > open) throw new ApiError(409, 'There are more reminders in the list by now.');
      const { list: hadList, after: hadAfter } = settings.get().reminders;
      const before = { list: hadList, after: hadAfter };
      await refused(() => settings.set({ reminders: { list, after } }));
      const harvested = await reminders.harvestAfresh('list confirmed');
      const taken = reminders.taken();
      if (taken) remember([taken.patch, handBack(taken.ids, { list, after }, before)]);
      return { ...(await settingsBody()), harvested, undo: Boolean(taken) };
    },
    // The full view opened: both ways with Reminders now, instead of within the minute.
    'POST /api/reminders/harvest': () => {
      top3?.sync();
      return reminders ? reminders.harvest('window opened') : { added: 0, skipped: 0, error: 'harvesting Reminders needs the Mac app' };
    },
    // Download only, from here
    // Plugins (server/plugins/index.js): { step, … }. Answers like GET /api/settings, with `open`, an address for the browser, for a sign-in.
    'POST /api/plugins': async ({ body }) => {
      const answer = await refused(() => plugins.step(body ?? {}));
      return { ...(await settingsBody()), ...answer };
    },
    // to here.
    // From the Mac app: whether someone is at the computer, for how often servers are asked (watching).
    'POST /api/presence': async ({ body }) => {
      need(typeof body?.away === 'boolean', 'away must be true or false');
      github?.presence(body.away);
      plugins?.presence(body.away); // download only
      return { ok: true };
    },
    // What the Focus of the Mac shows: { areas, except }, no areas for no Focus, or { lift: true } to see all until it changes, false to see less again.
    'GET /api/focus': () => ({ focus, areas: [...new Set([...facets(vault.tasks()).areas.map(([a]) => a), ...Object.values(vault.folders ?? {})])].sort() }),
    'POST /api/focus': async ({ body }) => {
      const { areas, except = false, lift } = body ?? {};
      if (typeof lift === 'boolean') {
        if (focus) focus = { ...focus, lifted: lift };
      } else {
        need(Array.isArray(areas) && areas.every(isAreaName), 'areas must list areas');
        need(typeof except === 'boolean', 'except must be true or false');
        // The Mac app says it again to a new gateway, and macOS now and then.
        const same = focus && focus.except === except && focus.areas.join() === areas.join();
        if (!same) focus = areas.length ? { areas, except, lifted: false } : null;
      }
      vault.emit('change', null);
      return { focus };
    },
    // GitHub (server/github.js): now, or with { opened } as the full view opening asks for it, at most once a minute.
    'POST /api/github/check': async ({ body }) => {
      need(github, 'GitHub is not set up');
      if (body?.opened) github.opened();
      else await github.check({ all: true });
      return settingsBody();
    },
    // { token }: another account, by a token the Mac app took from the clipboard; it goes to the keychain.
    'POST /api/github/accounts': async ({ body }) => {
      need(github, 'GitHub is not set up');
      const { login } = await refused(() => github.add(body?.token));
      return { ...(await settingsBody()), added: login };
    },
    'POST /api/github/remove': async ({ body }) => {
      need(github, 'GitHub is not set up');
      await refused(() => github.remove(body?.id));
      return settingsBody();
    },
    // The line about a key that no longer works, put off until the key has worked again.
    'POST /api/github/later': async ({ body }) => {
      need(github, 'GitHub is not set up');
      await refused(() => github.later(body?.id));
      return settingsBody();
    },
    // A new version (server/update.js): { step: 'answer', yes } to the question whether to look, 'check' now, 'get' it, 'install'
    // what was got as the app quits, or 'hide' it until the next one.
    'POST /api/update': async ({ body }) => {
      need(updates, 'updates come from the App Store, or with the Mac app');
      const { step, yes } = body ?? {};
      need(['answer', 'check', 'get', 'install', 'hide'].includes(step), 'step must be answer, check, get, install or hide');
      need(step !== 'answer' || typeof yes === 'boolean', 'yes must be true or false');
      if (step === 'answer') await updates.answer(yes);
      else if (step === 'check') await updates.check();
      else if (step === 'hide') await updates.hide();
      else if (step === 'install') await refused(() => updates.install(process.ppid));
      // It takes a while; the view says how far it is.
      else updates.get();
      return settingsBody();
    },
    // The task a link points at (core/links.js): the block id in the file, or the only task with it.
    'GET /api/task': ({ query }) => {
      const t = taskByBlock(query?.block, query?.file);
      if (!t) throw new ApiError(404, `No task has the block id ^${query?.block ?? ''} (any more).`);
      const pinned = resolvePins(pins(), vault.tasks()).includes(t);
      return { item: toItem(t, today(), { pinned, github, sources, repos: vault.repos() }), open: vault.tasks().includes(t), status: t.status };
    },
    'GET /api/health': () => ({ ok: true, vaultName, slack, obsidian: vault.obsidian(), tasks: vault.tasks().length, today: today() }),
    // { id, raw, action, value }, or { items: [{ id, raw, value? }], action, value } for several tasks.
    'POST /api/act': async ({ body }) => {
      viewName(body?.view);
      const before = ['pause', 'activate'].includes(body?.action) ? activeTask() : null;
      const { patches, touched, ask, count, copies } = body?.items !== undefined ? await actAll(body) : await act(body ?? {});
      // steps: the page asks for the first small step. Once per task.
      const step = body?.steps && ask ? itemOf(ask) : null;
      const { patches: more, ticked } = await orBack(patches, async () => {
        if (step) await memory.asked(vault.tasks().find((t) => t.id === ask));
        return stepOf(body.action, touched);
      });
      remember([...patches, ...more], body?.join ? body.items ?? [body] : null);
      return { ...viewWith(touched, body?.view, filterOf(body?.filter), patches), left: leftNow(before), ticked, step, ...(count && { count }), ...(copies && { copies: copies.map(({ of, id }) => ({ of, id })) }) };
    },
    // Finishes the active task, for Siri and Shortcuts (mac/intents.swift): its text, or null when there is none.
    'POST /api/done': async () => {
      const t = activeTask();
      if (!t) return { done: null };
      const { text } = itemOf(t.id);
      remember((await act({ id: t.id, raw: t.raw, action: 'done' })).patches);
      return { done: text };
    },
    'POST /api/capture': async ({ body }) => {
      viewName(body?.view);
      const before = activeTask();
      const offered = tour() === 'offer';
      const patches = await capture(body ?? {});
      const added = `${patches[0].path}:${patches[0].line}`;
      const { patches: more, ticked } = await orBack(patches, async () => {
        // A task of one's own is an answer to the offer, too.
        if (offered) await setToured();
        return tick(body?.activate ? ['new', 'work'] : ['new']);
      });
      remember([...patches, ...more]);
      return { ...viewWith(added, body?.view, filterOf(body?.filter)), left: leftNow(before), ticked };
    },
    // A task from a mail (the Mac app's mail shortcut): { subject, messageId } from Mail.
    'POST /api/capture/mail': async ({ body }) => {
      const text = mailTaskText(body ?? {});
      need(text, 'a mail needs a messageId');
      const patches = await capture({ text });
      remember(patches);
      return viewWith(`${patches[0].path}:${patches[0].line}`, body?.view, filterOf(body?.filter));
    },
    // A task from a web page (the Mac app's shortcut in Chrome or Safari): { title, url } of the front tab.
    'POST /api/capture/page': async ({ body }) => {
      const text = pageTaskText(body ?? {});
      need(text, 'a page capture needs the address of a web page');
      const patches = await capture({ text });
      remember(patches);
      return viewWith(`${patches[0].path}:${patches[0].line}`, body?.view, filterOf(body?.filter));
    },
    // A task from the text selected in any other app: { text, title, url }, with the page or document it is in when the app says.
    'POST /api/capture/text': async ({ body }) => {
      const text = selectionTaskText(body ?? {});
      need(text, 'there is no text for the task');
      const patches = await capture({ text });
      remember(patches);
      return viewWith(`${patches[0].path}:${patches[0].line}`, body?.view, filterOf(body?.filter));
    },
    // A task from Slack (the Mac app's shortcut in Slack): { permalink, conversation, messages, user }
    // with the message's link, the window or list label, the message labels (a thread's too) and who
    // the task is for. The model writes the title, else it is the message's first words.
    'POST /api/capture/slack': async ({ body }) => {
      const { permalink, conversation, user, messages: labels } = body ?? {};
      need(isSlackMessage(permalink), 'a Slack capture needs the link to a message');
      const messages = slackMessages(labels);
      need(messages.length, 'a Slack capture needs the text of the message');
      const where = conversationName(conversation);
      const prompt = titlePrompt({ user, where, messages });
      let title = null;
      title = cleanTitle(await plugins?.title({ user, where, messages, prompt })); // download only
      title ??= cleanTitle(await titler?.reply(prompt).catch(() => null));
      const patches = await capture({ text: slackTaskText({ title: title ?? wordsTitle(messages, user), where, permalink }) });
      remember(patches);
      return { ...viewWith(`${patches[0].path}:${patches[0].line}`, body?.view, filterOf(body?.filter)), titled: title ? 'model' : 'words' };
    },
    // What opens a Slack link in Slack's app: its slack:// link, else the link itself. The workspace ids
    // are the ones learned (below) and the ones Slack's own state names.
    'GET /api/slack/app-link': async ({ query }) => {
      need(slackLink(query?.url ?? '') === query?.url, 'url must be a link to Slack');
      const learned = Object.entries(settings?.get().slack.workspaces ?? {}).map(([domain, id]) => ({ id, domain }));
      return { url: slackAppLink(query.url, [...learned, ...(await slackWorkspaces?.() ?? [])]) ?? query.url };
    },
    // { link, team }: the Mac app saw Slack show a link of this domain in the workspace with this id.
    'POST /api/slack/workspace': async ({ body }) => {
      const domain = slackDomain(body?.link);
      need(domain, 'link must be a link to Slack');
      need(settings, 'settings are not set up');
      try {
        await settings.set({ slack: { workspaces: { [domain]: body.team } } });
      } catch (e) {
        throw new ApiError(400, e.message);
      }
      return { domain, team: body.team };
    },
    // { kind: daily|weekly|monthly, step: start|done, view }: start runs the ceremony's opening
    // clean-up (daily only), done sets tro-last-<kind>.
    'POST /api/review': async ({ body }) => {
      viewName(body?.view);
      need(REVIEWS.includes(body?.kind), `kind must be one of ${REVIEWS.join(', ')}`);
      need(['start', 'done'].includes(body?.step), 'step must be start or done');
      const patches = body.step === 'start' ? (body.kind === 'daily' ? await startDaily() : []) : await stamp(body.kind);
      if (body.step === 'start' && body.kind === 'weekly') await pickOld();
      remember(patches);
      return { ...view(body.view, filterOf(body.filter)), changed: patches.length };
    },
    // The first tasks of a new folder: { step: start|skip|inbox (it was opened)|end (take them out), view, filter }.
    'POST /api/tour': async ({ body }) => {
      viewName(body?.view);
      const { step } = body ?? {};
      need(['start', 'skip', 'inbox', 'end'].includes(step), 'step must be start, skip, inbox or end');
      let patches = [];
      let ticked = [];
      if (step === 'start' || step === 'skip') {
        if (!vault.complete()) throw new ApiError(409, 'Some of your notes can’t be read right now. Try again once they can.');
        need(tour() === 'offer', 'the first tasks are for a folder without tasks, once');
        await setToured();
        if (step === 'start') patches = [await vault.append(inbox, tourLines(today()))];
      } else if (step === 'end') patches = await endTour();
      else ({ patches, ticked } = await tick(['inbox']));
      remember(patches);
      return { ...view(body.view, filterOf(body.filter)), ticked };
    },
    // A meeting (core/meetings.js) by its id: { step: notified (its notification was shown)|away (put it away for this time)|
    // answer: question is one of its questions, tag who that is, null for nobody }.
    'POST /api/meetings': async ({ body }) => {
      viewName(body?.view);
      need(meetings, 'meetings are not set up');
      const { step, id, question: q, tag = null } = body ?? {};
      need(['notified', 'away', 'answer'].includes(step), 'step must be notified, away or answer');
      const ids = [id, meetingsNow().find((m) => m.id === id)?.with].filter(Boolean);
      if (step === 'notified') meetings.notified(ids);
      else if (step === 'away') remember([{ undo: meetings.putAway(ids), path: '', before: [], after: [] }]);
      else {
        need(tag === null || (typeof tag === 'string' && TAG_RE.test(`#agenda/${tag}`)), 'a tag is one word, no spaces');
        const asked = meetingsNow().find((m) => m.id === id)?.questions.find((x) => ['name', 'address', 'slack', 'meeting', 'tag'].every((k) => x[k] === q?.[k]));
        if (!asked) throw new ApiError(409, 'That question is no longer there; refreshed.');
        const change = addToPeople(await textNow(peopleFile), tag, asked);
        remember([change.append ? await vault.append(peopleFile, change.append) : await vault.replace(peopleFile, change.line, change.before, change.after)]);
        // Whoever answers is looking at it.
        meetings.notified(ids);
      }
      return view(body.view, filterOf(body.filter));
    },
    // From the Mac app during a huddle in Slack: people are the others in it, [{ name, slack }], null once it is over.
    'POST /api/meetings/huddle': async ({ body }) => {
      need(meetings, 'meetings are not set up');
      const { people } = body ?? {};
      need(people === null || (Array.isArray(people) && people.every((p) => typeof p?.name === 'string' && /^[UW][A-Z0-9]+$/.test(p.slack))), 'people must list { name, slack }, or be null');
      meetings.huddle(people);
      return { ok: true };
    },
    'POST /api/undo': async ({ body }) => {
      viewName(body?.view);
      const patches = await undoLast();
      // The tasks that left the list to wait and the ones that were deleted or moved, so the page selects them again: those before
      // the lines that changed around them.
      const was = patches.some((p) => p.undo || p.follow || p.raw) ? [...patches].sort((a, b) => Boolean(b.raw) - Boolean(a.raw)).flatMap((p) => (p.raw ? [p.raw] : p.before).map((raw) => ({ path: p.path, raw }))) : [];
      const back = was.map((p) => vault.allTasks().find((t) => t.path === p.path && t.raw === p.raw)?.id).filter(Boolean);
      return { ...viewWith([...new Set(back)], body?.view, filterOf(body?.filter), patches), back: [...new Set(back)] };
    },
  };

  // The store edition reads nothing from Slack; its links still open.
  if (!plugins) for (const k of ['POST /api/plugins', 'POST /api/suggest']) delete routes[k]; // download only
  if (!slack) for (const r of ['POST /api/capture/slack', 'POST /api/slack/workspace']) delete routes[r];

  async function handle(req) {
    const route = routes[`${req.method} ${req.path}`];
    if (!route) return { status: 404, body: { error: 'not found' } };
    try {
      return { status: 200, body: await route(req) };
    } catch (e) {
      if (e instanceof ApiError || e.code === 'UNREAD') return { status: e.status, body: { error: e.message } };
      if (e.code === 'CONFLICT') return { status: 409, body: { error: e.message } };
      if (/not a task line/.test(e.message)) return { status: 400, body: { error: e.message } };
      throw e;
    }
  }

  return { handle, top3, notes };
}
