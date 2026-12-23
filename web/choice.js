// Which Reminders list goes to the inbox, and what becomes of its reminders there: ← → only look, and nothing is kept or
// taken before ⏎ was pressed and its question answered. A choice is { key: the row, list, after }, with `asked` (what
// /api/reminders/list says) once the question is there; null is what the gateway has. The suggestion model is looked for the
// same way, since choosing one may download it: { key: 'model', model }, and ⏎ takes it.

const stored = (g) => ({ list: g.settings.reminders.list, after: g.settings.reminders.after });
const usedModel = (g) => g.settings.suggest?.model;

// What the rows show.
export const shown = (choice, g) => (choice?.list !== undefined ? { list: choice.list, after: choice.after } : stored(g));
export const shownModel = (choice, g) => choice?.model ?? usedModel(g);

// One step on; from no list, the first is the one new reminders go to. Back at what is confirmed there is no choice.
export function browse(choice, key, g, step) {
  if (key === 'model') {
    const i = g.models.findIndex((m) => m.key === shownModel(choice, g));
    const { key: model } = g.models[(i + step + g.models.length) % g.models.length];
    return model === usedModel(g) ? null : { key, model };
  }
  const has = stored(g);
  const now = choice?.key === key ? shown(choice, g) : has;
  const { lists } = g.reminders;
  const i = lists.findIndex((l) => l.id === now.list);
  const next = key === 'after' ? { ...now, after: now.after === 'delete' ? 'complete' : 'delete' }
    : { ...now, list: lists[i < 0 ? Math.max(0, lists.findIndex((l) => l.default)) : (i + step + lists.length) % lists.length]?.id ?? null };
  return next.list === has.list && next.after === has.after ? null : { key, ...next };
}

// What choosing a model does.
export function modelNote(model, g) {
  const of = (key) => g.models.find((m) => m.key === key);
  const { label, size } = of(model);
  return `Until you choose it, “${of(usedModel(g))?.label}” stays. “${label}” ${/download/.test(size) ? `is a ${size}, the first time` : /^needs/.test(size) ? size : `is ${size}`}.`;
}

export function questionOf({ title, open, repeating, after }) {
  const then = (it) => (after === 'delete' ? `delete ${it} in Reminders` : `complete ${it} there`);
  const what = open > 1 ? `Move the ${open} open reminders of “${title}” to your inbox and ${then('them')}? New ones follow every minute.`
    : open ? `Move the open reminder of “${title}” to your inbox and ${then('it')}? New ones follow every minute.`
      : `Move every new reminder of “${title}” to your inbox and ${then('it')}? It has no open ones now.`;
  return `${what}${repeating > 1 ? ` ${repeating} repeating ones stay.` : repeating ? ' A repeating one stays.' : ''}`;
}
