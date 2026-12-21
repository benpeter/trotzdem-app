import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile as parse } from '../../core/file.js';
import { DEFAULT_BARS, exampleTasks, nearest, prompt, suggestions, votes } from '../../core/suggest.js';

const parseFile = (path, text) => parse(path, text, { 'Areas/Home': 'home' });
const facets = {
  areas: [['acme', 9], ['home', 5]],
  projects: [['kitchen', 4], ['hall', 3]],
  tags: [['#agenda/mira', 2], ['#ctx/call', 1]],
};

test('examples: labelled tasks in TRO scope, any status, labels cut to the ones in use, one per text', () => {
  const tasks = [
    ...parseFile('Areas/Home/A.md', '- [x] Fix the gate\n- [ ] Call mum #ctx/call #ctx/old').tasks,
    ...parseFile('B.md', [
      '- [-] Draft the kitchen plan #a/acme #p/kitchen #agenda/mira',
      '- [ ] Draft the kitchen plan #a/acme #p/kitchen',
      '- [ ] Unlabelled thing',
      '- [ ] Old project #p/gone',
      '- [ ] Skip me #a/acme #ignore',
    ].join('\n')).tasks,
    ...parseFile('Templates/T.md', '- [ ] Template task #a/acme').tasks,
    ...parseFile('Archive.md', '---\ndoNotTrackTasks: true\n---\n- [ ] Archived #a/acme').tasks,
  ];
  assert.deepEqual(exampleTasks(tasks, facets), [
    { text: 'Fix the gate', path: 'Areas/Home/A.md', labels: { area: 'home', project: null, tags: [], wf: false } },
    { text: 'Call mum', path: 'Areas/Home/A.md', labels: { area: 'home', project: null, tags: ['#ctx/call'], wf: false } },
    { text: 'Draft the kitchen plan', path: 'B.md', labels: { area: 'acme', project: 'kitchen', tags: ['#agenda/mira'], wf: false } },
  ]);
});

test('nearest: the k most similar by cosine, the task itself left out; votes weigh labels by similarity', () => {
  const ex = (text, vec, labels) => ({ text, vec, labels: { area: null, project: null, tags: [], wf: false, ...labels } });
  const examples = [
    ex('same', [1, 0], { area: 'acme' }),
    ex('close', [0.9, 0.1], { area: 'acme', project: 'kitchen' }),
    ex('closer', [1, 0.05], { area: 'acme', wf: true }),
    ex('far', [0, 1], { area: 'home' }),
  ];
  const hits = nearest([1, 0], examples, { k: 2, skipText: 'same' });
  assert.deepEqual(hits.map((h) => h.example.text), ['closer', 'close']);
  const v = votes(hits);
  assert.deepEqual(v.map(({ kind, value }) => `${kind}:${value}`), ['area:acme', 'wf:true', 'project:kitchen']);
  assert.equal(v[0].weight, 1);
  assert.ok(v[1].weight > 0.5 && v[1].weight < 0.51);
});

test('prompt: allowed values from the facets, the similar tasks with their labels, then the new task', () => {
  const task = parseFile('Inbox.md', '- [ ] Ask Mira about the kitchen launch #now').tasks[0];
  const hits = [{ example: { text: 'Draft the kitchen plan', path: 'B.md', labels: { area: 'acme', project: 'kitchen', tags: ['#agenda/mira'], wf: false } }, sim: 0.9 }];
  const { messages, schema } = prompt(task, hits, facets);
  assert.deepEqual(schema.properties.area.enum, ['', 'acme', 'home']);
  assert.deepEqual(schema.properties.project.enum, ['', 'kitchen', 'hall']);
  assert.deepEqual(schema.properties.tags.items.enum, ['#agenda/mira', '#ctx/call']);
  assert.equal(schema.properties.waiting.type, 'boolean');
  const user = messages.at(-1).content;
  assert.match(user, /Draft the kitchen plan.*area acme.*project kitchen.*#agenda\/mira/);
  assert.match(user, /New task: "Ask Mira about the kitchen launch"/);
});

test('suggestions: what the model picked that the task lacks, keyed 4 to 0', () => {
  const task = parseFile('Areas/Home/A.md', '- [ ] Ask Mira about the kitchen launch #now #ctx/call').tasks[0];
  const picks = { area: 'acme', project: 'kitchen', tags: ['#agenda/mira', '#ctx/call'], waiting: true };
  assert.deepEqual(suggestions(task, { picks }), [
    { key: '4', kind: 'area', value: 'acme', label: 'area acme' },
    { key: '5', kind: 'project', value: 'kitchen', label: '+kitchen' },
    { key: '6', kind: 'tag', value: '#agenda/mira', label: '#agenda/mira' },
    { key: '7', kind: 'wf', value: true, label: 'waiting for' },
  ]);
  assert.deepEqual(suggestions(task, { picks: { area: 'home', project: '', tags: [], waiting: false } }), []);
  const tagged = parseFile('B.md', '- [ ] Ask Mira #a/home #p/hall #wf').tasks[0];
  assert.deepEqual(suggestions(tagged, { picks }).map((s) => s.label), ['#agenda/mira', '#ctx/call']);
});

test('without the model, the votes that clear their kind\'s bar are the suggestions; projects need less', () => {
  const task = parseFile('Inbox.md', '- [ ] Ask Mira').tasks[0];
  const v = [
    { kind: 'area', value: 'acme', weight: 0.9 },
    { kind: 'tag', value: '#agenda/mira', weight: 0.5 },
    { kind: 'project', value: 'kitchen', weight: 0.3 },
    { kind: 'wf', value: true, weight: 0.4 },
    { kind: 'area', value: 'home', weight: 0.1 },
  ];
  assert.deepEqual(DEFAULT_BARS, { area: 0.5, project: 0.3, tag: 0.5, wf: 0.5 });
  assert.deepEqual(suggestions(task, { votes: v }).map((s) => `${s.key} ${s.label}`), ['4 area acme', '5 #agenda/mira', '6 +kitchen']);
  const bars = { area: 0.5, project: 0.5, tag: 0.6, wf: 0.4 };
  assert.deepEqual(suggestions(task, { votes: v, bars }).map((s) => s.label), ['area acme', 'waiting for']);
});

test('a pick of the model needs similar tasks behind it or its name in the task, except the area', () => {
  const task = parseFile('Inbox.md', '- [ ] Ask Mira to start the launch').tasks[0];
  const picks = { area: 'acme', project: 'art', tags: ['#agenda/mira', '#ctx/call', '#agenda/oskar'], waiting: true };
  const v = [{ kind: 'tag', value: '#ctx/call', weight: 0.4 }, { kind: 'tag', value: '#agenda/oskar', weight: 0.1 }];
  assert.deepEqual(suggestions(task, { picks, votes: v }).map((s) => s.label), ['area acme', '#agenda/mira', '#ctx/call']);
});
