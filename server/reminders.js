// Harvesting a Reminders list into the TRO inbox, when the settings turn it on and name the list.
// The Mac app ships the helper that talks to Reminders (mac/reminders.swift); the gateway runs it.
import { execFile } from 'node:child_process';
import { reminderLine } from '../core/reminders.js';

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
    all: (list) => run('all', list),
    createList: (title) => run('create-list', title),
    deleteList: (list) => run('delete-list', list),
    add: (list, title, url) => run('add', list, title, url),
    rename: (id, title) => run('rename', id, title),
  };
}

// settings: () => { enabled, list, after: 'complete' | 'delete' }; append: (lines) => written to the inbox.
export function createHarvester({ bridge, settings, append, today }) {
  // In the inbox already but not yet completed or deleted in Reminders: never added twice.
  const unfinished = new Set();
  let running = null;

  async function run() {
    const { enabled, list, after } = settings();
    if (!enabled || !list) return { added: 0, skipped: 0 };
    let items;
    try {
      items = await bridge.items(list);
    } catch (e) {
      return { added: 0, skipped: 0, error: e.message };
    }
    // A repeating reminder stays: completing it makes the next one, which the next harvest would take.
    const skipped = items.filter((r) => r.recurring).length;
    const fresh = items.filter((r) => !r.recurring && !unfinished.has(r.id));
    if (fresh.length) await append(fresh.map((r) => reminderLine(r, today())));
    for (const r of fresh) unfinished.add(r.id);
    const ids = items.filter((r) => unfinished.has(r.id)).map((r) => r.id);
    if (!ids.length) return { added: fresh.length, skipped };
    try {
      await (after === 'delete' ? bridge.remove(ids) : bridge.complete(ids));
      for (const id of ids) unfinished.delete(id);
    } catch (e) {
      return { added: fresh.length, skipped, error: e.message };
    }
    return { added: fresh.length, skipped };
  }

  return {
    // One harvest at a time: a call while one runs gets its result.
    harvest() {
      running ??= run().finally(() => { running = null; });
      return running;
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
