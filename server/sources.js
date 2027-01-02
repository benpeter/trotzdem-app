// Sources make tasks: what one of them finds that someone wants from you becomes a line in the inbox. A source says what is
// new, take(source, { items, gone }), and never touches the notes; this module writes the line, avoids doubles and takes it
// out again. GitHub is one (server/github.js).
//
// An item: { id: of the request, kind: a word of the source's own for it, key: what it is about, as keysOf finds it in a task, url, name: of the link, title, lead:
// what to do (or null), set: what the task gets, { area, project, tags, person, priority, due, start, waiting, top3, pin } }.
// gone: the requests that are over, [{ id, word: why, again: they count as new when they come once more }].
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { escapeLabel, escapeText, encodeParens } from '../core/links.js';
import { newTaskLine, setArea, setDate, setPriority, setProject, setTag } from '../core/task.js';
import { TIERS, TOP3_TAG, WF_TAG } from '../core/views.js';
import { ending, whole } from './finish.js';

const LONGEST = 200;
const DAY = 24 * 60 * 60_000;
// How long a task that is gone is remembered, for undo, and a request that no source has named since.
const FORGET_AFTER = 90 * DAY;
const REMEMBER = 365 * DAY;

// Up to 1.12 a request to merge named the commit too, so it came again with each.
const requestId = (id) => id.replace(/^(ready \S+#\d+) \S+$/, '$1');
export const withoutCommits = (ids) => [...new Set(ids.map(requestId))];
function oldIds({ offered, made }) {
  for (const [id, seen] of Object.entries(offered)) {
    const now = requestId(id);
    if (now === id) continue;
    offered[now] = Math.max(offered[now] ?? 0, seen);
    delete offered[id];
  }
  for (const m of Object.values(made)) {
    m.ids = withoutCommits(m.ids);
    m.kinds = Object.fromEntries(Object.entries(m.kinds ?? {}).map(([id, kind]) => [requestId(id), kind]));
  }
}

// Per source: offered, the requests that had their turn { id: when last seen }, and made, the tasks written for them
// { key: { line, ids: the requests it stands for, kinds: of each, gone: why, again: for now only, kept, copies: the block ids of copies, which are nobody's } }. In a file next to the settings, not in the notes: a
// task that was deleted stays away.
export async function openOffers(file) {
  const state = { sources: {} };
  try {
    Object.assign(state, JSON.parse(await readFile(file, 'utf8')));
  } catch {
    // none yet
  }
  if (state.sources.github) oldIds(state.sources.github);
  const write = async () => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.new`, JSON.stringify(state));
    await rename(`${file}.new`, file);
  };
  let last = Promise.resolve();
  state.save = () => {
    last = whole(() => last.catch(() => {}).then(write));
    return last;
  };
  return state;
}

// Someone else wrote the title. An HTML tag in it would load what it names in an app that shows notes.
const titleText = (s) => {
  const line = String(s ?? '').replace(/\s+/g, ' ').trim();
  const cut = line.length > LONGEST ? `${line.slice(0, LONGEST - 1).trimEnd()}…` : line;
  return escapeText(cut.replace(/<([a-z/!][^<>]*)>/gi, '‹$1›').replace(/<(?=[a-z/!])/gi, '‹'));
};

export function lineFor({ lead = null, title, name, url, set = {} }, today) {
  let line = newTaskLine(`${lead ? `${lead}: ` : ''}${titleText(title)} [${escapeLabel(name)}](${encodeParens(url)})`, today);
  if (set.area) line = setArea(line, set.area);
  if (set.project) line = setProject(line, set.project);
  for (const tag of set.tags ?? []) line = setTag(line, tag, true);
  if (set.person) line = setTag(line, `#agenda/${set.person}`, true);
  if (set.waiting) line = setTag(line, WF_TAG, true);
  // As t does it: for today, and #now.
  if (set.top3) {
    if (!TIERS.some((x) => (set.tags ?? []).includes(`#${x}`))) line = setTag(line, '#now', true);
    line = setTag(line, TOP3_TAG, true);
    if (!set.due) line = setDate(line, 'due', today);
  }
  if (set.priority) line = setPriority(line, String(set.priority));
  for (const field of ['due', 'start']) if (set[field]) line = setDate(line, field, set[field]);
  return line;
}

// notes: () => { add(line), drop(task, word, onUndo) } (server/api.js); tasks: () => the open tasks.
export function createSources({ notes, tasks, state, today, now = Date.now, log = () => {} }) {
  const of = (source) => (state.sources[source] ??= { offered: {}, made: {} });
  const finders = new Map();
  // Exactly as it was written, or snoozed since (snoozed), with nothing under it.
  const untouched = (t, made) => t.raw === made.line && !t.where && !t.under;
  const madeFor = (task, pick) => {
    for (const [source, { made }] of Object.entries(state.sources)) {
      const k = finders.get(source)?.keysOf(task).find((x) => made[x] && pick(made[x], source));
      if (k) return { source, m: made[k] };
    }
    return null;
  };
  const managed = (task) => madeFor(task, (m) => !m.gone && !m.kept && untouched(task, m));
  // Brought back with undo, also when it was made again since: it stays from then on.
  const wanted = (source, key, m) => { (of(source).made[key] ??= m).kept = true; return state.save(); };
  // Takes a task out, without a word when it is snoozed: nobody sees it. False when it was edited just now.
  async function drop(task, word, onUndo) {
    try {
      await notes().drop(task, word, onUndo, { quiet: Boolean(task.start && task.start > today()) });
      return true;
    } catch (e) {
      if (e.code !== 'CONFLICT' && e.status !== 409) throw e;
      return false;
    }
  }

  async function round(source, { items = [], gone = [] }) {
    const { keysOf } = finders.get(source);
    const { offered, made } = of(source);
    const time = now();
    const met = [];
    let written = 0;
    let dropped = 0;
    const open = tasks().map((task) => ({ task, keys: keysOf(task) }));
    for (const item of items) {
      const known = offered[item.id] !== undefined;
      offered[item.id] = time;
      if (known) {
        // It was over for now only, and its task is still there.
        const m = made[item.key];
        if (m?.again && m.ids.includes(item.id)) Object.assign(m, { gone: null, again: false });
        continue;
      }
      const have = open.filter((x) => x.keys.includes(item.key));
      if (have.length) {
        met.push(...have.map(({ task }) => ({ item, task })));
        if (made[item.key]) {
          if (!made[item.key].ids.includes(item.id)) made[item.key].ids.push(item.id);
          made[item.key].kinds[item.id] = item.kind ?? null;
          Object.assign(made[item.key], { gone: null, again: false });
        }
        continue;
      }
      const line = notes().ready?.(lineFor(item, today()), item.set) ?? lineFor(item, today());
      const was = made[item.key];
      made[item.key] = { line, ids: [item.id], kinds: { [item.id]: item.kind ?? null }, gone: null };
      try {
        await notes().add(line, item.set);
      } catch (e) {
        // The inbox can't be written now: it is new again the next time.
        delete offered[item.id];
        if (was) made[item.key] = was;
        else delete made[item.key];
        throw e;
      }
      written += 1;
      // The next request about the same is this task's too.
      const task = tasks().find((t) => t.raw === line);
      if (task) open.push({ task, keys: keysOf(task) });
    }
    for (const { id, word, again } of gone) {
      const [key, m] = Object.entries(made).find(([, x]) => x.ids.includes(id)) ?? [];
      if (!m) continue;
      if (m.ids.length > 1) {
        m.ids = m.ids.filter((x) => x !== id);
        continue;
      }
      if (m.gone && !m.again) continue;
      Object.assign(m, { gone: word, again: Boolean(again) });
      const task = tasks().find((t) => untouched(t, m) && keysOf(t).includes(key));
      if (!task || m.kept) continue;
      if (await drop(task, word, () => { offered[id] ??= time; return wanted(source, key, m); })) {
        dropped += 1;
        // A deleted one stays away, this one does not.
        if (again) delete offered[id];
      } else {
        // Edited just now: the next round sees whether it is the person's.
        Object.assign(m, { gone: null, again: false });
      }
    }
    // One gives way to a task the person wrote about the same. No such task is one that a source made and the person changed: it
    // is about something that has no unchanged one.
    const list = tasks().map((task) => ({ task, keys: keysOf(task) }));
    const own = (t) => !managed(t) && !madeFor(t, (m) => m.copies?.includes(t.blockId) || !tasks().some((x) => untouched(x, m)));
    for (const [key, m] of Object.entries(made)) {
      if (m.gone || m.kept) continue;
      const about = list.filter((x) => x.keys.includes(key)).map((x) => x.task);
      const task = about.find((t) => untouched(t, m));
      if (!task || !about.some((t) => t !== task && own(t))) continue;
      if (!await drop(task, 'you have a task of your own for it', () => wanted(source, key, m))) continue;
      delete made[key];
      dropped += 1;
    }
    // A task that is done or deleted needs no more looking after, once it can't come back with undo.
    const keys = new Set(tasks().flatMap(keysOf));
    for (const [key, m] of Object.entries(made)) {
      if (keys.has(key)) delete m.missing;
      else if (time - (m.missing ??= time) > FORGET_AFTER) delete made[key];
    }
    const needed = new Set(Object.values(made).flatMap((m) => m.ids));
    for (const [id, seen] of Object.entries(offered)) if (time - seen > REMEMBER && !needed.has(id)) delete offered[id];
    await state.save();
    if (written || dropped) log(`${source}: ${written} tasks made, ${dropped} taken back`);
    return { met };
  }

  let last = Promise.resolve();
  return {
    // keysOf: what a task is about, as the items of this source call it; watches: whether it still looks after its tasks.
    add(source, keysOf, watches = () => true) {
      finders.set(source, { keysOf, watches });
    },
    // One after the other. Resolves with { met: the new requests about tasks that are there already, [{ item, task }], each of several }.
    take(source, news) {
      // When the gateway ends they keep their turn for the next start.
      const mine = last.catch(() => {}).then(() => (ending() ? { met: [] } : whole(() => round(source, news))));
      last = mine;
      return mine;
    },
    // Requests that had no turn and get none: what was there before a source was turned on. again: they do, after all.
    async skip(source, ids) {
      const { offered } = of(source);
      for (const id of ids) offered[id] ??= now();
      await state.save();
    },
    async again(source, ids) {
      const { offered, made } = of(source);
      const had = new Set(Object.values(made).flatMap((m) => m.ids));
      for (const id of ids) if (!had.has(id)) delete offered[id];
      await state.save();
    },
    // Takes out the tasks of a source that nobody touched; resolves with how many. count: only says it.
    release(source, word, { count = false } = {}) {
      const mine = last.catch(() => {}).then(async () => {
        const { keysOf } = finders.get(source);
        let n = 0;
        for (const [key, m] of Object.entries(of(source).made)) {
          const task = tasks().find((t) => untouched(t, m) && keysOf(t).includes(key));
          if (!task) continue;
          if (!count) await notes().drop(task, word, () => {});
          n += 1;
        }
        return n;
      });
      last = mine;
      return mine;
    },
    // The requests whose tasks are still open.
    live(source) {
      return Object.entries(of(source).made).filter(([, m]) => !m.missing && (!m.gone || m.again)).flatMap(([key, m]) => m.ids.map((id) => ({ id, key, kind: m.kinds[id] })));
    },
    // Why nobody waits for this task any more, or null.
    gone(task) {
      for (const [source, { made }] of Object.entries(state.sources)) {
        const key = finders.get(source)?.keysOf(task).find((k) => made[k]?.gone && !made[k].copies?.includes(task.blockId));
        if (key) return made[key].gone;
      }
      return null;
    },
    // Whether a source made a task about the same, so a copy of this one needs a block id; and that a copy has it.
    knows: (task) => Object.entries(state.sources).some(([source, { made }]) => finders.get(source)?.keysOf(task).some((k) => made[k])),
    async copied(task, blockId) {
      for (const [source, { made }] of Object.entries(state.sources)) for (const k of finders.get(source)?.keysOf(task) ?? []) if (made[k]) (made[k].copies ??= []).push(blockId);
      await state.save();
    },
    // The source that made this task and takes it out again when nobody waits for it, or null.
    manages(task) {
      const { source } = managed(task) ?? {};
      return source && finders.get(source).watches() ? source : null;
    },
    // It was snoozed in the app: that is no change of the person's, unless another one is there as it was. Resolves with what
    // undoes it, or null.
    async snoozed(before, after) {
      const m = managed(before)?.m;
      if (!m || tasks().some((t) => untouched(t, m))) return null;
      const { line } = m;
      m.line = after.raw;
      await state.save();
      return () => { m.line = line; return state.save(); };
    },
    forget(source) {
      delete state.sources[source];
      finders.delete(source);
      return state.save();
    },
  };
}
