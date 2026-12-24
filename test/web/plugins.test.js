import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { offersFor, parseSet, setText, pluginRows } from '../../web/plugins.js';
import { readManifest } from '../../server/plugins/manifest.js';

const manifest = readManifest(await readFile(new URL('../../examples/plugin/trotzdem.json', import.meta.url), 'utf8'));
const settings = Object.fromEntries(manifest.settings.flatMap((p) => p.fields).map((f) => [f.key, f.default]));
const plugin = (x) => ({
  id: 'acme-desk', name: 'Acme Desk', version: '1.0.0', about: 'Tickets.', repo: 'acme/desk-plugin', enabled: true, signIn: { type: 'oauth', ready: true, waiting: false, error: null }, touches: ['top3', 'pins'], allowed: { top3: false, pins: false },
  pages: manifest.settings, settings, options: { teams: [{ value: 'web', label: 'Web team' }], customers: [{ value: 'bakery', label: 'Bakery & Sons' }] }, error: null, checked: '2026-12-15T10:00:00Z', skipped: 0, untouched: 0, update: null, ...x,
});
const rows = (list = [], pending = null) => pluginRows({ native: true, facets: { areas: [['home', 1]] }, gateway: { plugins: { list, pending } } });
const row = (list, label) => list.find((r) => r.label === label);

test('what a row of a table sets, as it is typed and read back', () => {
  const all = ['project', 'area', 'tags', 'person', 'priority'];
  const { value } = parseSet('+Bakery #a/work #shop #home2 @Mira !2', all);
  assert.deepEqual(value, { project: 'bakery', area: 'work', tags: ['#shop', '#home2'], person: 'mira', priority: '2' });
  assert.deepEqual(parseSet(setText(value), all).value, value);
  assert.deepEqual(parseSet('#home', all, ['home']).value, { area: 'home' });
  assert.deepEqual(parseSet('', all).value, {});
  for (const x of ['bakery', '!9', '+a +b', '#', '#a/', '#a/b/c d']) assert.ok(parseSet(x, all).error, x);
  assert.equal(parseSet('@mira', ['project', 'tags']).error, '“@mira” doesn’t work here. Use +project or #tag.');
});

test('its settings are rows like the others, with what only the service knows', () => {
  const list = rows([plugin()]);
  assert.equal(row(list, 'Questions, too').check, true);
  assert.deepEqual([row(list, 'Web team').check, row(list, 'Web team').section], [false, 'Acme Desk: Only from these teams']);
  assert.deepEqual([row(list, 'Bakery & Sons').shows, row(list, 'High').shows, row(list, 'Low').shows], ['nothing set', '!2', 'nothing set']);
  assert.equal(new Set(list.map((r) => r.id)).size, list.length);
  // Before the first check, and once a customer that is set has gone.
  assert.equal(row(rows([plugin({ options: {} })]), 'Customers').shows, 'appears after first check');
  assert.equal(row(rows([plugin({ settings: { ...settings, customers: { old: { project: 'x' } } } })]), 'old').shows, '+x');
  assert.equal(rows([plugin({ enabled: false })]).some((r) => r.label === 'Questions, too'), false);
});

test('nothing is added, updated or removed without a question', async () => {
  const pending = { repo: 'acme/desk-plugin', commit: 'a'.repeat(40), id: 'acme-desk', name: 'Acme Desk', version: '1.0.0', about: null, rights: ['Asks desk.acme.example'] };
  const said = [];
  const ui = { step: async (b) => said.push(b), ask: (id) => said.push(id), on() {} };
  const add = rows([], pending)[0];
  assert.equal(add.asking, true);
  assert.deepEqual(add.question.lines, ['Asks desk.acme.example']);
  await add.question.Enter[1](ui);
  const list = rows([plugin({ untouched: 2, update: { commit: 'b'.repeat(40), version: '1.1.0', changes: ['Wants to pin tasks'] } })]);
  const remove = row(list, 'Remove Acme Desk');
  await remove.does(ui);
  await remove.question.t[1](ui);
  const update = row(list, 'Update to version 1.1.0');
  await update.does(ui);
  assert.deepEqual(update.question.lines, ['New things it can do:', 'Wants to pin tasks']);
  assert.deepEqual(said, [{ step: 'install', commit: pending.commit }, remove.id, { id: 'acme-desk', step: 'remove', tasks: 'take' }, update.id]);
});

test('while a row is typed, what is in use is offered, and only what fits the table', () => {
  const facets = { areas: ['home', 'work'], projects: ['bakery', 'boiler'], tags: ['#shop'], people: ['mira', 'oskar'] };
  const all = ['project', 'area', 'tags', 'person', 'priority'];
  const names = (text, columns = all, at = text.length) => offersFor(text, at, columns, facets).list.map((x) => x.name);
  assert.deepEqual(names('+b'), ['+bakery', '+boiler']);
  assert.deepEqual(names('+bakery @mi'), ['@mira']);
  assert.deepEqual(names('#', ['area']), ['#a/home', '#a/work']);
  assert.deepEqual(names('#', ['tags']), ['#shop']);
  assert.deepEqual(names('!'), ['!1', '!2', '!3', '!4', '!5']);
  for (const [text, columns] of [['@m', ['project']], ['+b', ['tags']], ['!', ['tags']], ['bakery', all], ['+bakery', all]]) assert.deepEqual(names(text, columns), [], text);
  const { from, to } = offersFor('+bo #shop', 3, all, facets);
  assert.deepEqual([from, to], [0, 3]);
});

test('a choice that needs a right that is off says so on its row', () => {
  const pages = [{ title: 'Tasks', fields: [{ key: 'urgent', type: 'choice', label: 'Urgent ones', note: 'A note', options: [{ value: 'no', label: 'nothing' }, { value: 'top', label: 'top 3', needs: 'top3' }, { value: 'pin', label: 'pinned', needs: 'pins' }] }] }];
  const at = (value, allowed) => row(rows([plugin({ pages, settings: { urgent: value }, allowed: { top3: false, pins: false, ...allowed } })]), 'Urgent ones');
  assert.equal(at('no').warn, null);
  assert.ok(at('top').warn.includes(row(rows([plugin()]), 'Allow tasks in your top 3').label));
  assert.ok(at('pin').warn.includes('Allow pinning tasks'));
  assert.equal(at('top', { top3: true }).warn, null);
  assert.ok(at('pin', { top3: true }).warn);
});

test('the row for a new version says how the last look went, on the page itself', async () => {
  const at = '2026-12-15T10:00:00Z';
  const of = (x) => rows([plugin({ looked: at, looking: false, lookError: null, ...x })]).find((r) => r.key === 'update');
  assert.deepEqual(of().shows, { time: at, first: 'up to date' });
  assert.equal(of({ looking: true }).shows, 'checking…');
  assert.deepEqual([of({ lookError: 'GitHub can’t be reached' }).warn, of({ lookError: 'GitHub can’t be reached' }).shows], ['GitHub can’t be reached', { time: at }]);
  const said = [];
  const ui = { step: async (b) => said.push(b), ask: (x) => said.push(x), toast: () => assert.fail('nothing behind the settings') };
  await of().does(ui);
  const update = of({ update: { commit: 'b'.repeat(40), version: '1.1.0', changes: [] } });
  await update.question.Escape[1](ui);
  assert.deepEqual(said, [{ id: 'acme-desk', step: 'lookForUpdate' }, { id: 'acme-desk', step: 'later', commit: 'b'.repeat(40) }]);
});

test('the question before an update has the plugin’s own words first, marked as such, then the rights', () => {
  const lines = (says, changes) => rows([plugin({ update: { commit: 'b'.repeat(40), version: '1.1.0', changes, says } })]).find((r) => r.key === 'update').question.lines;
  const none = 'What it can do hasn’t changed.';
  assert.deepEqual(lines(['Urgent tickets can be pinned', 'Quicker'], ['Wants to pin tasks']), ['What’s new, in Acme Desk’s own words:', '“Urgent tickets can be pinned”', '“Quicker”', 'New things it can do:', 'Wants to pin tasks']);
  assert.deepEqual(lines(['Quicker'], []).slice(-2), ['“Quicker”', none]);
  // Kept by a version of Trotzdem that didn't know them.
  for (const says of [[], undefined]) assert.deepEqual(lines(says, []), [none]);
});
