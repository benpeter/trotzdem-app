// What Trotzdem remembers about tasks that isn't in the notes, as JSON next to the settings: how often one was snoozed, that it
// was asked for its first small step, when an old one was kept, and the old ones this week's review asks about.
// A task is known by its block id if it has one, and by its note and title. today: the day as YYYY-MM-DD.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { dayDiff } from '../core/dates.js';
import { taskTitle } from '../core/title.js';
import { whole } from './finish.js';

const FORGET_AFTER = 400;
export const keysOf = ({ path, raw, blockId }) => [...(blockId ? [`^${blockId}`] : []), `${path}\n${taskTitle(raw)}`];

// apart: a copy, which only its block id names, as the title is the original's too.

export async function openMemory(file, today) {
  let saved = {};
  try {
    saved = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    // none yet, or not readable: counted from now on
  }
  return createMemory(today, { saved, file });
}

export function createMemory(today, { saved = {}, file = null } = {}) {
  const data = { tasks: {}, old: { day: null, keys: [] }, ...saved };
  let last = Promise.resolve();
  const save = () => {
    for (const [key, x] of Object.entries(data.tasks)) if (dayDiff(today(), x.at) > FORGET_AFTER) delete data.tasks[key];
    if (!file) return last;
    const text = JSON.stringify(data);
    last = whole(() => last.catch(() => {}).then(async () => {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.new`, text);
      await rename(`${file}.new`, file);
    }));
    return last;
  };
  const keys = (task) => (task.blockId && data.tasks[`^${task.blockId}`]?.apart ? [`^${task.blockId}`] : keysOf(task));
  const get = (task) => keys(task).map((k) => data.tasks[k]).find(Boolean) ?? null;
  const picked = (task) => keys(task).some((k) => data.old.keys.includes(k));

  // Changes what is known of a task, null for nothing any more, and whether the review still asks about it.
  // Returns what undoes it. That it was asked for a step stays: undone or not, it was.
  async function set(task, entry, { answered = false } = {}) {
    const mine = keys(task);
    const before = mine.map((k) => [k, data.tasks[k]]);
    const asked = answered ? data.old.keys.filter((k) => mine.includes(k)) : [];
    for (const k of mine) {
      if (entry) data.tasks[k] = { ...entry, at: today() };
      else delete data.tasks[k];
    }
    if (answered) data.old.keys = data.old.keys.filter((k) => !mine.includes(k));
    await save();
    return async () => {
      for (const [k, x] of before) {
        const step = data.tasks[k]?.step ?? x?.step;
        if (x) data.tasks[k] = { ...x, ...(step ? { step } : {}) };
        else if (step) data.tasks[k] = { step, at: today() };
        else delete data.tasks[k];
      }
      data.old.keys.push(...asked);
      await save();
    };
  }

  return {
    get, set, picked,
    // The same task under another title or with a block id.
    async follow(from, to) {
      const entry = get(from);
      if (!entry && !picked(from)) return;
      for (const k of keys(to)) {
        if (entry) data.tasks[k] = entry;
        if (picked(from) && !data.old.keys.includes(k)) data.old.keys.push(k);
      }
      await save();
    },
    // The copy of a task it knows something of gets this block id, and starts anew.
    async apart(blockId) {
      data.tasks[`^${blockId}`] = { apart: true, at: today() };
      await save();
    },
    // Its first small step was asked for.
    asked: (task) => set(task, { ...get(task), step: today() }),
    old: () => data.old,
    pick(tasks) {
      data.old = { day: today(), keys: tasks.map((t) => keysOf(t)[0]) };
      return save();
    },
  };
}
