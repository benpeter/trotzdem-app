// A task that was changed keeps its place in the list until the cursor goes to another row, though it belongs elsewhere by
// now or left the list altogether. The gateway says where things are and how the task looks (`held` in its answer).
import { movedId } from '../core/views.js';

// was: the sections shown until now; sections: those of the gateway; held: [{ was: the id it had there, now: how it is }].
// Each stands below the row that was above it, wherever that is by now.
export function keepPlace(was, sections, held) {
  const before = was.flatMap((s) => s.tasks);
  const after = [...sections.flatMap((s) => s.tasks), ...held.map((h) => h.now)];
  const idNow = (t) => held.find((h) => h.was === t.id)?.now.id ?? movedId(t.id, before, after);
  const away = new Set(held.map((h) => h.now.id));
  const out = sections.map((s) => ({ ...s, tasks: s.tasks.filter((t) => !away.has(t.id)) }));
  const at = (s) => out.findIndex((x) => x.id === s?.id);
  was.forEach((section, n) => section.tasks.forEach((t, i) => {
    const h = held.find((x) => x.was === t.id);
    if (!h) return;
    if (at(section) < 0) {
      const above = was.slice(0, n).findLast((s) => at(s) >= 0);
      const below = was.slice(n + 1).find((s) => at(s) >= 0);
      out.splice(above ? at(above) + 1 : below ? at(below) : 0, 0, { ...section, tasks: [] });
    }
    const { tasks } = out[at(section)];
    const place = (x) => (x ? tasks.findIndex((y) => y.id === idNow(x)) : -1);
    const above = section.tasks.slice(0, i).findLast((x) => place(x) >= 0);
    const below = section.tasks.slice(i + 1).find((x) => place(x) >= 0);
    tasks.splice(above ? place(above) + 1 : below ? place(below) : i, 0, { ...h.now, ...(t.age ? { age: t.age } : {}), ...(t.depth === undefined ? {} : { depth: t.depth, of: t.of }) });
  }));
  return out.filter((s) => s.tasks.length);
}

// Copies, each right below its original and what stands under that, in the section `at` if it is there; one whose original is in no
// section stands over the list. copies: [{ of, item }]; copied: the tier it came with, which says nothing new.
// A copy brings its subtasks along from where the view has them.
export function placeBelow(sections, copies, at = null) {
  const depthOf = (t) => t.depth ?? 0;
  const end = (tasks, i) => { let k = i + 1; while (k < tasks.length && depthOf(tasks[k]) > depthOf(tasks[i])) k += 1; return k; };
  let out = sections;
  const placed = [];
  for (const { of, item } of copies) {
    const has = (id) => (s) => s.tasks.some((t) => t.id === id);
    // Where it has its subtasks, if it stands in several places.
    const blocks = sections.filter(has(item.id)).map(({ tasks }) => { const i = tasks.findIndex((t) => t.id === item.id); return tasks.slice(i, end(tasks, i)); });
    const block = blocks.sort((a, b) => b.length - a.length)[0] ?? [item];
    const away = new Set(block.map((t) => t.id));
    out = out.map((s) => ({ ...s, tasks: s.tasks.filter((t) => !away.has(t.id)) }));
    const there = out.find((s) => s.id === at && has(of)(s)) ?? out.find(has(of));
    const k = there?.tasks.findIndex((t) => t.id === of);
    const original = there?.tasks[k];
    const deeper = (original ? depthOf(original) : 0) - depthOf(block[0]);
    const rows = block.map((t, n) => ({ ...t, depth: depthOf(t) + deeper, of: n ? t.of : original ? original.of : t.of, copied: t.tier ?? null }));
    if (there) there.tasks.splice(end(there.tasks, k), 0, ...rows);
    else if (out[0]?.id === 'copy') out[0].tasks.push(...rows);
    else out.unshift({ id: 'copy', title: 'Copy', tasks: rows });
    placed.push(...rows);
  }
  return { sections: out.filter((s) => s.tasks.length), placed };
}

// These tasks with the subtasks that stand under them in the list, so a parent keeps its place with all of them.
export function withSubtasks(items, sections) {
  const all = new Map(items.map((t) => [t.id, t]));
  for (const { tasks } of sections) {
    for (const t of items) {
      const from = tasks.findIndex((x) => x.id === t.id);
      for (let i = from + 1; from >= 0 && tasks[i]?.depth > (tasks[from].depth ?? 0); i += 1) if (!all.has(tasks[i].id)) all.set(tasks[i].id, tasks[i]);
    }
  }
  return [...all.values()];
}

// list: which list it is; in another one nothing is held.
export function createHeld() {
  let hold = null;
  let got = null;
  return {
    any: () => Boolean(hold),
    has: (id) => Boolean(hold?.tasks.some((t) => t.id === id)),
    // These are about to change.
    hold(list, tasks) {
      const kept = hold?.list === list ? hold.tasks.filter((t) => !tasks.some((x) => x.id === t.id)) : [];
      hold = { list, tasks: [...kept, ...tasks] };
    },
    drop() { hold = null; },
    // The view with copies below their originals, where they stay until the cursor leaves them. view: as show gave it.
    place(list, view, copies, at) {
      got ??= view;
      const { sections, placed } = placeBelow(view.sections, copies, at);
      hold = { list, tasks: [...(hold?.list === list ? hold.tasks : []), ...placed] };
      return { ...view, sections };
    },
    // What the gateway has to look up for the next view.
    asks: (list) => (hold?.list === list ? hold.tasks.map(({ id, raw }) => ({ id, raw })) : []),
    // The view as it is shown, from what the gateway says and what was shown until now. A task that is gone is not held.
    show(list, view, shown = null) {
      got = view;
      if (hold?.list !== list || !shown) hold = null;
      if (!hold) return view;
      // An answer that was on its way before the change says nothing of the task: it stays as it is shown until the next one.
      const pairs = hold.tasks.map((t) => ({ t, h: view.held?.find((h) => h.was === t.id) ?? { was: t.id, now: t } })).filter(({ h }) => h.now)
        .map(({ t, h }) => (t.copied === undefined ? h : { ...h, now: { ...h.now, copied: t.copied } }));
      hold = pairs.length ? { list, tasks: pairs.map((h) => h.now) } : null;
      return hold ? { ...view, sections: keepPlace(shown.sections, view.sections, pairs) } : view;
    },
    // The cursor left: everything goes where it belongs.
    letGo() {
      hold = null;
      return got;
    },
  };
}
