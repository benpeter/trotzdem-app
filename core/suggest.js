// Label suggestions from similar tasks: the labelled tasks of the vault are the examples, the
// most similar ones vote, and a small local model picks from the labels in use (see
// server/suggest.js). Pure functions; vectors come from whoever embeds the text.
import { areaFromPath, inTroScope } from './rules.js';
import { displayText } from './task.js';
import { areaOf, isFreeTag } from './views.js';

export const SUGGEST_KEYS = ['4', '5', '6', '7', '8', '9', '0'];
// Without the model, a label needs this share of the neighbours' weight to be offered, per kind; the
// settings can change them. Projects need less: at 0.3 the 150 newest tasks got 44 right and 9 wrong
// against 31 and 3 at 0.5 (2026-12-16). A label the model picks needs this much backing, or its name
// in the task (leave-one-out check: with it, 5 wrong labels of 58 instead of 8 of 62).
export const DEFAULT_BARS = Object.freeze({ area: 0.5, project: 0.3, tag: 0.5, wf: 0.5 });
const MIN_BACKING = 0.2;
const EXAMPLE_STATUS = new Set([' ', 'x', '-', '/']);

const names = (list) => list.map(([x]) => x);

export function labelsOf(t) {
  return {
    area: areaOf(t),
    project: t.tags.find((x) => x.startsWith('#p/'))?.slice(3) ?? null,
    tags: t.tags.filter(isFreeTag),
    wf: t.tags.includes('#wf'),
  };
}

// Tasks in TRO scope with a label that is still in use, done and cancelled ones too, one per text.
export function exampleTasks(tasks, facets) {
  const allowed = { area: new Set(names(facets.areas)), project: new Set(names(facets.projects)), tag: new Set(names(facets.tags)) };
  const seen = new Set();
  const out = [];
  for (const t of tasks) {
    if (!inTroScope(t) || !EXAMPLE_STATUS.has(t.status)) continue;
    const text = displayText(t);
    if (!text || seen.has(text)) continue;
    const l = labelsOf(t);
    const labels = {
      area: allowed.area.has(l.area) ? l.area : null,
      project: allowed.project.has(l.project) ? l.project : null,
      tags: l.tags.filter((x) => allowed.tag.has(x)),
      wf: l.wf,
    };
    if (!labels.area && !labels.project && !labels.tags.length && !labels.wf) continue;
    seen.add(text);
    out.push({ text, path: t.path, labels });
  }
  return out;
}

const norm = (v) => Math.sqrt(v.reduce((sum, x) => sum + x * x, 0));
export function cosine(a, b) {
  const d = norm(a) * norm(b);
  return d ? a.reduce((sum, x, i) => sum + x * b[i], 0) / d : 0;
}

export function nearest(vec, examples, { k = 8, skipText = null } = {}) {
  return examples
    .filter((e) => e.vec && e.text !== skipText)
    .map((example) => ({ example, sim: cosine(vec, example.vec) }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, k);
}

const labelList = ({ area, project, tags, wf }) => [
  ...(area ? [{ kind: 'area', value: area }] : []),
  ...(project ? [{ kind: 'project', value: project }] : []),
  ...tags.map((value) => ({ kind: 'tag', value })),
  ...(wf ? [{ kind: 'wf', value: true }] : []),
];

// Each label of the neighbours, weighted by the similarity of the ones that have it.
export function votes(hits) {
  const total = hits.reduce((sum, h) => sum + Math.max(0, h.sim), 0);
  if (!total) return [];
  const weights = new Map();
  for (const h of hits) {
    for (const l of labelList(h.example.labels)) {
      const key = `${l.kind}:${l.value}`;
      const w = weights.get(key) ?? { ...l, weight: 0 };
      w.weight += Math.max(0, h.sim) / total;
      weights.set(key, w);
    }
  }
  return [...weights.values()].sort((a, b) => b.weight - a.weight);
}

const SYSTEM = [
  'You label tasks in a personal task list. For the new task, choose the labels it should get,',
  'using only the allowed values. Choose a value only when the task\'s words or the similar tasks',
  'clearly point to it, otherwise leave it empty; most tasks need no tags.',
  'area: the part of life or work the task belongs to. project: the project it is part of.',
  'tags: #agenda/<name> when the task is something to raise with that person; other tags only as',
  'the similar tasks use them. waiting: true when the next move is someone else\'s (chasing a',
  'review, waiting for an answer).',
].join(' ');

const describe = (l) => [
  `area ${l.area ?? '—'}`, `project ${l.project ?? '—'}`, `tags ${l.tags.join(' ') || '—'}`, `waiting ${l.wf ? 'yes' : 'no'}`,
].join(' · ');

// Chat messages and the JSON schema that keeps the answer to the labels in use.
export function prompt(task, hits, facets) {
  const tags = names(facets.tags);
  const schema = {
    type: 'object',
    properties: {
      area: { type: 'string', enum: ['', ...names(facets.areas)] },
      project: { type: 'string', enum: ['', ...names(facets.projects)] },
      tags: tags.length ? { type: 'array', items: { type: 'string', enum: tags }, maxItems: 3 } : { type: 'array', maxItems: 0 },
      waiting: { type: 'boolean' },
    },
    required: ['area', 'project', 'tags', 'waiting'],
  };
  const user = [
    `Allowed areas: ${names(facets.areas).join(', ') || 'none'}`,
    `Allowed projects: ${names(facets.projects).join(', ') || 'none'}`,
    `Allowed tags: ${tags.join(', ') || 'none'}`,
    '',
    'Similar tasks and their labels:',
    ...hits.map(({ example: e }) => `- "${e.text}" (${e.path}): ${describe(e.labels)}`),
    '',
    `New task: "${displayText(task)}" (${task.path})`,
    `It has: ${describe(labelsOf(task))}`,
  ].join('\n');
  return { messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], schema };
}

const LABEL = { area: (v) => `area ${v}`, project: (v) => `+${v}`, tag: (v) => v, wf: () => 'waiting for' };

// The task's words name a label: the last part of a project or tag (mira of #agenda/mira) as a word.
const named = (task, value) => {
  const word = String(value).split('/').at(-1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${word}($|[^\\p{L}\\p{N}])`, 'iu').test(displayText(task));
};

// The labels to offer: the model's picks that similar tasks back (or, without the model, the votes
// over their kind's bar) and that the task lacks.
export function suggestions(task, { picks = null, votes: weighed = [], bars = DEFAULT_BARS } = {}) {
  const explicitArea = task.tags.some((x) => x.startsWith('#a/'));
  const have = labelsOf(task);
  const backing = (l) => weighed.find((v) => v.kind === l.kind && v.value === l.value)?.weight ?? 0;
  const backed = (l) => !weighed.length || l.kind === 'area' || backing(l) >= MIN_BACKING || (l.kind !== 'wf' && named(task, l.value));
  const wanted = picks
    ? labelList({ area: picks.area || null, project: picks.project || null, tags: picks.tags ?? [], wf: Boolean(picks.waiting) }).filter(backed)
    : weighed.filter((v) => v.weight >= (bars[v.kind] ?? DEFAULT_BARS[v.kind]));
  const lacks = {
    area: (v) => !explicitArea && v !== areaFromPath(task.path),
    project: () => !have.project,
    tag: (v) => !task.tags.includes(v),
    wf: () => !have.wf,
  };
  const seen = new Set();
  return wanted
    .filter((w) => lacks[w.kind](w.value) && !seen.has(`${w.kind}:${w.value}`) && seen.add(`${w.kind}:${w.value}`))
    .slice(0, SUGGEST_KEYS.length)
    .map((w, i) => ({ key: SUGGEST_KEYS[i], kind: w.kind, value: w.value, label: LABEL[w.kind](w.value) }));
}
