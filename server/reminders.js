// Harvesting a Reminders list into the TRO inbox, when the settings turn it on and name the list.
// The Mac app ships the helper that talks to Reminders (mac/reminders.swift); the gateway runs it.
import { execFile } from 'node:child_process';
import { reminderLine } from '../core/reminders.js';
import { ending, whole } from './finish.js';

// The helper prints JSON; on a failure its message (stderr) is the error. The first run may wait
// for macOS to ask whether Trotzdem may use Reminders.
export function remindersBridge(helper) {
  const run = (...args) => new Promise((resolve, reject) => {
    execFile(helper, args, { timeout: 120_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr.trim() || err.message));
      else resolve(JSON.parse(stdout));
    });
  });
  return {
    lists: () => run('lists'),
    items: (list) => run('items', list),
    complete: (ids) => run('complete', ...ids),
    remove: (ids) => run('delete', ...ids),
    // All of them or none: one that is gone from Reminders is an error.
    reopen: (ids) => run('reopen', ...ids),
    all: (list) => run('all', list),
    createList: (title) => run('create-list', title),
    deleteList: (list) => run('delete-list', list),
    add: (list, title, url) => run('add', list, title, url),
    rename: (id, title) => run('rename', id, title),
  };
}

// settings: () => { enabled, list, after: 'complete' | 'delete' }; append: (lines) => written to the inbox. log: every
// harvest that took something, by how many and why; warn: an error, once while it stays the same. Never a title.
export function createHarvester({ bridge, settings, append, today, log = () => {}, warn = () => {} }) {
  // In the inbox already but not yet completed or deleted in Reminders: never added twice.
  const unfinished = new Set();
  let running = null;
  let lastError = null;
  // What the last harvest completed: { patch: its lines in the inbox, ids }. Deleted ones cannot come back.
  let taken = null;

  async function run() {
    const { enabled, list, after } = settings();
    taken = null;
    if (!enabled || !list) return { added: 0, skipped: 0 };
    let items;
    try {
      items = await bridge.items(list);
    } catch (e) {
      return { added: 0, skipped: 0, error: e.message };
    }
    if (ending()) return { added: 0, skipped: 0 };
    return whole(() => take(items, after));
  }

  async function take(items, after) {
    // A repeating reminder stays: completing it makes the next one, which the next harvest would take.
    const skipped = items.filter((r) => r.recurring).length;
    const fresh = items.filter((r) => !r.recurring && !unfinished.has(r.id));
    const patch = fresh.length ? await append(fresh.map((r) => reminderLine(r, today()))) : null;
    for (const r of fresh) unfinished.add(r.id);
    const ids = items.filter((r) => unfinished.has(r.id)).map((r) => r.id);
    if (!ids.length) return { added: fresh.length, skipped };
    try {
      await (after === 'delete' ? bridge.remove(ids) : bridge.complete(ids));
      for (const id of ids) unfinished.delete(id);
      if (patch && after === 'complete') taken = { patch, ids: fresh.map((r) => r.id) };
    } catch (e) {
      return { added: fresh.length, skipped, error: e.message };
    }
    return { added: fresh.length, skipped };
  }

  async function logged(why) {
    const result = await run();
    const { added, skipped, error = null } = result;
    const then = error ? '' : ` and ${settings().after === 'delete' ? 'deleted' : 'completed'} there`;
    if (added) log(`reminders, ${why}: ${added} to the inbox${then}${skipped ? `, ${skipped} repeating left` : ''}`);
    if (error && error !== lastError) warn(`reminders, ${why}: ${error}`);
    lastError = error;
    return result;
  }

  function harvest(why) {
    running ??= logged(why).finally(() => { running = null; });
    return running;
  }

  return {
    // One harvest at a time: a call while one runs gets its result.
    harvest,
    // After the settings changed: not the result of one that began before.
    async harvestAfresh(why) {
      await running?.catch(() => {});
      return harvest(why);
    },
    taken: () => taken,
    reopen: (ids) => bridge.reopen(ids),
    complete: (ids) => bridge.complete(ids),
    idle: async () => { await running; },
    // What a list would give, without taking it: { id, title, open, repeating }, or null when there is none.
    async look(id) {
      const list = (await bridge.lists()).find((l) => l.id === id);
      if (!list) return null;
      const items = await bridge.items(id);
      const repeating = items.filter((r) => r.recurring).length;
      return { id, title: list.title, open: items.length - repeating, repeating };
    },
    // For the settings: the lists to pick from once the harvest is on (asking macOS the first time).
    async info() {
      if (!settings().enabled) return { available: true, lists: null, error: null };
      try {
        return { available: true, lists: await bridge.lists(), error: null };
      } catch (e) {
        return { available: true, lists: null, error: e.message };
      }
    },
  };
}
