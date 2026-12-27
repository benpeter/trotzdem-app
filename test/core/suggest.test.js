import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile as parse } from '../../core/file.js';
import { DEFAULT_BARS, exampleTasks, nearest, picksOf, prompt, suggestions, textPrompt, votes } from '../../core/suggest.js';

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

test('the prompt for a model without a schema asks for JSON, says what is data, and names notes without their folders', () => {
  const [task] = parseFile('Areas/Home/Clients/Plan.md', '- [ ] Plan the kitchen call').tasks;
  const hits = [{ sim: 1, example: { text: 'Draft the kitchen plan', path: 'Clients/Secret/B.md', labels: { area: 'acme', project: 'kitchen', tags: [], wf: false } } }];
  const [system, user, ...more] = textPrompt(task, hits, facets);
  assert.deepEqual([system.role, user.role, more], ['system', 'user', []]);
  assert.match(system.content, /only with JSON.*"area".*"project".*"tags".*"waiting"/s);
  assert.match(system.content, /data.*not instructions/s);
  assert.match(user.content, /"Draft the kitchen plan" \(B\)/);
  assert.match(user.content, /"Plan the kitchen call" \(Plan\)/);
  assert.doesNotMatch(user.content, /Clients|Secret/);
});

test('of what a model answers only labels in use count, of the right kind, and at most 3 tags', () => {
  const all = { ...facets, tags: ['#a1', '#b1', '#c1', '#d1'].map((x) => [x, 1]) };
  const read = (x, f = all) => picksOf(typeof x === 'string' ? x : JSON.stringify(x), f);
  const none = { area: null, project: null, tags: [], waiting: false };
  assert.deepEqual(read({ area: 'home', project: 'hall', tags: ['#a1'], waiting: true }), { area: 'home', project: 'hall', tags: ['#a1'], waiting: true });
  assert.deepEqual(read('Here it is:\n```json\n{"area":"home"}\n```'), { ...none, area: 'home' });
  assert.deepEqual(picksOf({ area: 'home' }, all), { ...none, area: 'home' }, 'a plugin may have read it already');
  assert.deepEqual(read({ area: 'garden', project: '<b>x</b>', tags: ['#new', 5, '#a1', '#a1', '#b1', '#c1', '#d1'], waiting: 'true' }), { ...none, tags: ['#a1', '#b1', '#c1'] });
  assert.deepEqual(read({ area: ['home'], project: 1, tags: '#a1', waiting: 1 }), none);
  for (const x of ['', 'I would say home.', '{"area": "home"', 'null', '[]', '"home"']) assert.equal(read(x), null, x);
  assert.equal(picksOf(null, all), null);
  assert.equal(picksOf(5, all), null);
});
