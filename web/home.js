// The counters of the main view, and what it says when it is empty.

// What the list shows, so whoever counts its rows gets the same: every open task once, also the active one and one the page
// keeps or picked; not a subtask right under its open parent. waiting: those under Waiting for, now: all others. snoozed:
// what is #now and not there, as it starts later. rows: { item, section }; home: from the gateway (focusView in core/views.js).
// The answer of another screen, still there until the one for the main view comes, has none.
export function homeCounts(rows, { home = { waiting: [], snoozed: [] } }) {
  const shown = new Set();
  const counted = new Set();
  // Per depth, whether an open task stands above.
  let above = [];
  for (const { item: t, section } of rows) {
    const depth = section === 'active' ? 0 : t.depth ?? 0;
    const under = section === 'subtasks' || Boolean(depth && above[depth - 1]);
    above = [...above.slice(0, depth), under || !t.done];
    shown.add(t.id);
    if (!t.done && !under) counted.add(t.id);
  }
  const waiting = home.waiting.filter((id) => counted.has(id)).length;
  return { now: counted.size - waiting, waiting, snoozed: home.snoozed.filter((id) => !shown.has(id)).length };
}

export const homeLine = ({ now, waiting, snoozed }, inbox) => [`${now} now`, waiting && `${waiting} waiting`, snoozed && `${snoozed} snoozed`, inbox && `${inbox} inbox`].filter(Boolean);

// counts: of all tasks, whether they show or not.
export function emptyHome(counts, { snoozed }) {
  const { now, next, later, wf, inbox } = counts;
  if (inbox) return `<b>${inbox}</b> ${inbox === 1 ? 'task' : 'tasks'} in the inbox. <b>i</b> shows ${inbox === 1 ? 'it' : 'them'}.`;
  if (snoozed) return `All clear, <b>${snoozed}</b> ${snoozed === 1 ? 'task is' : 'tasks are'} snoozed. <b>⌘/</b> shows all tasks.`;
  return now + next + later + wf + counts.snoozed ? 'All clear. <b>⌘/</b> shows all tasks.' : 'No tasks yet. <b>n</b> adds one.';
}

let WAIT = 'GitHub and Reminders';
WAIT = 'GitHub, Reminders and plugins'; // download only

// What can't be read for now (`unread` of a view): a line over the list. complete: the tasks in it are known from before.
export function unreadLine({ paths, complete }) {
  if (paths.includes('')) return 'Trotzdem can’t get to the folder with your notes right now. It tries again every few seconds, and until then nothing can be changed.';
  const names = paths.map((p) => (p.endsWith('.md') ? `“${p.split('/').pop().slice(0, -3)}”` : `the folder “${p.split('/').pop()}”`));
  const few = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  const which = [few.slice(0, -1).join(', '), few.at(-1)].filter(Boolean).join(' and ');
  const its = paths.length === 1 && paths[0].endsWith('.md') ? 'its' : 'their';
  return `Trotzdem can’t read ${which} right now. It tries again every minute, and until then ${its} tasks ${complete ? 'can’t be changed.' : `are missing, and ${WAIT} wait.`}`;
}
