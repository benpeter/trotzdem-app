import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseSet, setText, pluginRows } from '../../web/plugins.js';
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
  assert.equal(parseSet('@mira', ['project', 'tags']).error, '“@mira” doesn’t fit here. Write +project or #tag');
});

test('its settings are rows like the others, with what only the service knows', () => {
  const list = rows([plugin()]);
  assert.equal(row(list, 'Questions, too').check, true);
  assert.deepEqual([row(list, 'Web team').check, row(list, 'Web team').section], [false, 'Acme Desk: Only from these teams']);
  assert.deepEqual([row(list, 'Bakery & Sons').shows, row(list, 'High').shows, row(list, 'Low').shows], ['nothing', '!2', 'nothing']);
  assert.equal(new Set(list.map((r) => r.id)).size, list.length);
  // Before the first check, and once a customer that is set has gone.
  assert.equal(row(rows([plugin({ options: {} })]), 'Customers').shows, 'known after the first check');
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
  const update = row(list, 'Install version 1.1.0');
  await update.does(ui);
  assert.deepEqual(update.question.lines, ['New in what it may do:', 'Wants to pin tasks']);
  assert.deepEqual(said, [{ step: 'install', commit: pending.commit }, remove.id, { id: 'acme-desk', step: 'remove', tasks: 'take' }, update.id]);
});
