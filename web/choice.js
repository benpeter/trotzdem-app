// Which Reminders list goes to the inbox, and what becomes of its reminders there: ← → only look, and nothing is kept or
// taken before ⏎ was pressed and its question answered. A choice is { key: the row, list, after }, with `asked` (what
// /api/reminders/list says) once the question is there; null is what the gateway has.

const stored = (g) => ({ list: g.settings.reminders.list, after: g.settings.reminders.after });

// What the rows show.
export const shown = (choice, g) => (choice ? { list: choice.list, after: choice.after } : stored(g));

// One step on; from no list, the first is the one new reminders go to. Back at what is confirmed there is no choice.
export function browse(choice, key, g, step) {
  const has = stored(g);
  const now = choice?.key === key ? shown(choice, g) : has;
  const { lists } = g.reminders;
  const i = lists.findIndex((l) => l.id === now.list);
  const next = key === 'after' ? { ...now, after: now.after === 'delete' ? 'complete' : 'delete' }
    : { ...now, list: lists[i < 0 ? Math.max(0, lists.findIndex((l) => l.default)) : (i + step + lists.length) % lists.length]?.id ?? null };
  return next.list === has.list && next.after === has.after ? null : { key, ...next };
}

export function questionOf({ title, open, repeating, after }) {
  const then = (it) => (after === 'delete' ? `delete ${it} in Reminders` : `complete ${it} there`);
  const what = open > 1 ? `Move the ${open} open reminders of “${title}” to your inbox and ${then('them')}? New ones follow every minute.`
    : open ? `Move the open reminder of “${title}” to your inbox and ${then('it')}? New ones follow every minute.`
      : `Move every new reminder of “${title}” to your inbox and ${then('it')}? It has no open ones now.`;
  return `${what}${repeating > 1 ? ` ${repeating} repeating ones stay.` : repeating ? ' A repeating one stays.' : ''}`;
}
