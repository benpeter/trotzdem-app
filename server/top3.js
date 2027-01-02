// Today's top 3 in a Reminders list of their own, so they are on the iPhone and the Watch: one reminder
// per open #top3 task, linked to it by its block id. A reminder ticked there is done here. Reminders the
// user adds to the list stay alone, and no other list is touched.
// A reminder goes when its task is done, never completed: so a completed one is always a tick that
// still has to reach the notes.
import { taskUrl } from '../core/links.js';
import { displayText } from '../core/task.js';
import { ending, whole } from './finish.js';

const LIST_TITLE = 'Trotzdem Top 3';

// settings: () => { enabled, list, items: { <reminder id>: <link to its task> } }; save: (patch) => kept.
// top3: () => the open #top3 tasks; link: () => the same, each with a block id; find: (link) => the open
// task it points at, or null; finish: (task) => done, as x does it.
export function createTop3({ bridge, settings, save, top3, link, find, finish, complete = () => true }) {
  // Done here already, but not yet out of Reminders: never done twice, not even after an undo.
  const handled = new Set();
  let running = null;
  let next = null;
  let seen = null;
  let cleared = false;
  let refused = null; // why the list could not be made

  const signature = () => top3().map((t) => `${t.blockId}\n${displayText(t)}`).sort().join('\n');

  async function run() {
    const { enabled, list: known, items: saved } = settings();
    // A task in a note that can't be read yet would look deleted.
    if (!complete() || (!enabled && (!known || cleared))) return { done: 0 };
    let done = 0;
    let error;
    seen = signature();
    try {
      let list = known;
      if (!list) {
        try {
          list = (await bridge.createList(LIST_TITLE)).id;
          refused = null;
        } catch (e) {
          refused = e.message;
          throw e;
        }
        await save({ list });
      }
      let found;
      try {
        found = await bridge.all(list);
      } catch (e) {
        if (enabled || (await bridge.lists()).some((l) => l.id === list)) throw e;
        await save({ list: null, items: {} });
        return { done };
      }
      const here = new Set(found.map((r) => r.id));
      const items = Object.fromEntries(Object.entries(saved).filter(([id]) => here.has(id)));
      // One that was added but not remembered: its link says whose it is.
      const linked = new Set(Object.values(items));
      const urls = new Set(top3().map(taskUrl));
      for (const r of found) {
        if (items[r.id] || !r.url || !urls.has(r.url) || linked.has(r.url)) continue;
        items[r.id] = r.url;
        linked.add(r.url);
      }
      const ours = found.filter((r) => items[r.id]);

      const stuck = new Set();
      for (const r of ours.filter((x) => x.completed && !handled.has(x.id))) {
        const t = find(items[r.id]);
        try {
          if (t) {
            await finish(t);
            done += 1;
          }
          handled.add(r.id);
        } catch (e) {
          error = e.message;
          stuck.add(r.id);
        }
      }

      const wanted = new Map((enabled ? await link() : []).map((t) => [taskUrl(t), displayText(t)]));
      seen = signature();
      const kept = new Map();
      const gone = [];
      for (const r of ours) {
        const t = handled.has(r.id) ? null : find(items[r.id]);
        const url = t && taskUrl(t);
        if (wanted.has(url) && !kept.has(url)) kept.set(url, r);
        else if (!stuck.has(r.id)) gone.push(r.id);
      }
      if (gone.length) await bridge.remove(gone);
      for (const id of gone) {
        delete items[id];
        handled.delete(id);
      }
      if (JSON.stringify(items) !== JSON.stringify(saved)) await save({ items });
      for (const [url, title] of wanted) {
        const r = kept.get(url);
        if (r && !r.completed && r.title !== title) await bridge.rename(r.id, title);
        if (r) continue;
        items[(await bridge.add(list, title, url)).id] = url;
        await save({ items });
      }
      if (!enabled && found.length === gone.length) {
        await bridge.deleteList(list);
        await save({ list: null });
      }
      cleared = !enabled && !stuck.size;
    } catch (e) {
      error = e.message;
    }
    return { done, ...(error ? { error } : {}) };
  }

  const start = () => {
    running = (ending() ? Promise.resolve({ done: 0 }) : whole(run)).finally(() => { running = null; });
    return running;
  };

  return {
    // One at a time: asked for while one runs, another follows, so a change during one is not missed.
    sync() {
      if (settings().enabled) cleared = false;
      if (!running) return start();
      next ??= running.then(() => {
        next = null;
        return start();
      });
      return next;
    },
    // Whether the top 3 or their titles are other ones than at the last sync.
    changed: () => settings().enabled && seen !== signature(),
    // For the settings: the list and whether it is in iCloud, or what is in the way.
    async info() {
      const { enabled, list } = settings();
      if (!enabled) return { title: null, icloud: null, error: null };
      try {
        const lists = await bridge.lists();
        const l = lists.find((x) => x.id === list);
        if (l) return { title: l.title, icloud: l.icloud, error: null };
        const unmade = `The list could not be made in Reminders${refused ? `: ${refused}` : '.'}`;
        return { title: null, icloud: null, error: list ? 'The list is gone from Reminders. Turn this off and on to make a new one.' : unmade };
      } catch (e) {
        return { title: null, icloud: null, error: e.message };
      }
    },
  };
}
