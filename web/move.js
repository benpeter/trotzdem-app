// The tasks another one can go under (m), found by words of their text.
export const TOP = 'To the top level';

// The places of each word in the name, and how well it fits: at its start, at the start of a word, inside one. Or null.
function fit(typed, name) {
  const s = name.toLowerCase();
  const at = [];
  let score = 0;
  for (const word of typed.toLowerCase().split(/\s+/).filter(Boolean)) {
    const starts = [...s.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m.index).find((i) => s.startsWith(word, i));
    const i = starts ?? s.indexOf(word);
    if (i < 0) return null;
    score += i === 0 ? 0 : starts !== undefined ? 1 : 2;
    at.push(...Array.from(word, (_, n) => i + n));
  }
  return { at, score };
}

// items: the ones that move; tasks: GET /api/tasks. Best first, as { name, to: { id, raw } or null, at, label }.
export function moveOffers(typed, items, tasks) {
  const ids = items.map((t) => t.id);
  const known = new Map(tasks.map((t) => [t.id, t]));
  const own = items.map((t) => known.get(t.id)?.parents ?? t.parents);
  const parents = own.map((p) => p[0]);
  const top = own.every((p) => p.length) && fit(typed, TOP);
  const list = tasks.filter((t) => !ids.includes(t.id) && !parents.includes(t.id) && !t.parents.some((id) => ids.includes(id)))
    .map((t) => ({ t, hit: fit(typed, t.text) })).filter((x) => x.hit).sort((a, b) => a.hit.score - b.hit.score)
    .map(({ t, hit }) => ({ name: t.text, to: { id: t.id, raw: t.raw }, at: hit.at, label: t.of ? `${t.of} · ${t.note}` : t.note }));
  return [...(top ? [{ name: TOP, to: null, at: top.at }] : []), ...list];
}
