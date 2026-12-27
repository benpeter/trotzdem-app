import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { behind, lacks, offersFor, parseSet, pluginRows, sameTask, setText } from '../../web/plugins.js';
import { above, firstOf, pageName, pageRows, search, tabOf } from '../../web/settings.js';
import { readManifest } from '../../server/plugins/manifest.js';

const manifest = readManifest(await readFile(new URL('../../examples/plugin/trotzdem.json', import.meta.url), 'utf8'));
const settings = Object.fromEntries(manifest.settings.flatMap((p) => p.fields).map((f) => [f.key, f.default]));
const plugin = (x) => ({
  id: 'acme-desk', name: 'Acme Desk', version: '1.0.0', about: 'Tickets.', repo: 'acme/desk-plugin', enabled: true, signIn: { type: 'oauth', ready: true, waiting: false, error: null }, touches: ['top3', 'pins'], allowed: { top3: false, pins: false },
  pages: manifest.settings, settings, options: { teams: [{ value: 'web', label: 'Web team' }], customers: [{ value: 'bakery', label: 'Bakery & Sons' }] }, error: null, checked: '2026-12-15T10:00:00Z', skipped: 0, untouched: 0, update: null, looked: '2026-12-15T10:00:00Z', looking: false, lookError: null, ...x,
});
const rows = (list = [], pending = null) => pluginRows({ native: true, facets: { areas: [['home', 1]] }, gateway: { plugins: { list, pending } } });
const row = (list, label) => list.find((r) => r.label === label);
// The rows of the plugins' own pages, without the list that leads to them.
const inside = (list) => rows(list).filter((r) => r.page !== 'plugins');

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
  assert.deepEqual([row(list, 'Web team').check, row(list, 'Web team').section], [false, 'Only from these teams']);
  assert.deepEqual([row(list, 'Bakery & Sons').shows, row(list, 'High').shows, row(list, 'Low').shows], ['nothing set', '!2', 'nothing set']);
  assert.equal(new Set(list.map((r) => r.id)).size, list.length);
  // Before the first check, and once a customer that is set has gone.
  assert.equal(rows([plugin({ options: {} })]).some((r) => /teams|Customers/.test(`${r.label} ${r.section}`)), false, 'an empty list is hidden');
  assert.equal(row(rows([plugin({ settings: { ...settings, customers: { old: { project: 'x' } } } })]), 'old').shows, '+x');
  assert.equal(rows([plugin({ enabled: false })]).some((r) => r.label === 'Questions, too'), false);
});

test('the rows ask only for what the page has', async () => {
  const [rows_, page] = await Promise.all(['plugins', 'app'].map((x) => readFile(new URL(`../../web/${x}.js`, import.meta.url), 'utf8')));
  const has = page.match(/const settingsUi = \{([^]*?)\n\};/)[1];
  const asked = new Set([...rows_.matchAll(/\bui\.(\w+)\(/g)].map((m) => m[1]));
  assert.ok(asked.size > 3);
  for (const name of asked) assert.match(has, new RegExp(`^  ${name}(: |\\()`, 'm'), name);
});

test('nothing is added, updated or removed without a question', async () => {
  const pending = { repo: 'acme/desk-plugin', commit: 'a'.repeat(40), id: 'acme-desk', name: 'Acme Desk', version: '1.0.0', about: null, rights: ['Asks desk.acme.example'] };
  const said = [];
  const ui = { step: async (b) => said.push(b), ask: (id) => said.push(id), go() {}, plugin: () => null };
  const add = rows([], pending)[0];
  assert.equal(add.asking, true);
  assert.deepEqual(add.question.lines, ['Asks desk.acme.example', 'Acme Desk doesn’t say what happens to your data.', 'Only add plugins from people you trust.']);
  await add.question.Enter[1](ui);
  const list = rows([plugin({ untouched: 2, update: { commit: 'b'.repeat(40), version: '1.1.0', changes: ['Wants to pin tasks'] } })]);
  const remove = row(list, 'Remove Acme Desk');
  await remove.does(ui);
  await remove.question.t[1](ui);
  const update = row(list, 'Install Acme Desk 1.1.0');
  await update.does(ui);
  assert.deepEqual(update.question.lines, ['New in what it may do:', 'Wants to pin tasks']);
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
  assert.ok(at('top').warn.includes(row(rows([plugin()]), 'Let Acme Desk put tasks in your top 3').label));
  assert.ok(at('pin').warn.includes('“Let Acme Desk pin tasks” below'));
  assert.equal(at('top', { top3: true }).warn, null);
  assert.ok(at('pin', { top3: true }).warn);
});

test('the row for a new version says how the last look went, on the page itself', async () => {
  const at = '2026-12-15T10:00:00Z';
  const of = (x) => rows([plugin({ looked: at, looking: false, lookError: null, ...x })]).find((r) => r.key === 'update');
  assert.deepEqual(of().shows, { time: at, first: '1.0.0 is the newest' });
  assert.equal(of({ looking: true }).shows, 'looking…');
  assert.deepEqual([of({ lookError: 'GitHub can’t be reached' }).warn, of({ lookError: 'GitHub can’t be reached' }).shows], ['GitHub can’t be reached', { time: at, first: 'you have 1.0.0' }]);
  const said = [];
  const ui = { step: async (b) => said.push(b), ask: (x) => said.push(x), toast: () => assert.fail('nothing behind the settings') };
  await of().does(ui);
  const update = of({ update: { commit: 'b'.repeat(40), version: '1.1.0', changes: [] } });
  await update.question.Escape[1](ui);
  assert.deepEqual(said, [{ id: 'acme-desk', step: 'lookForUpdate' }, { id: 'acme-desk', step: 'later', commit: 'b'.repeat(40) }]);
});

test('the question before an update has the plugin’s own words first, marked as such, then the rights', () => {
  const lines = (says, changes) => rows([plugin({ update: { commit: 'b'.repeat(40), version: '1.1.0', changes, says } })]).find((r) => r.key === 'update').question.lines;
  const none = 'What it may do stays the same.';
  assert.deepEqual(lines(['Urgent tickets can be pinned', 'Quicker'], ['Wants to pin tasks']), ['Acme Desk says what’s new:', '“Urgent tickets can be pinned”', '“Quicker”', 'New in what it may do:', 'Wants to pin tasks']);
  assert.deepEqual(lines(['Quicker'], []).slice(-2), ['“Quicker”', none]);
  // Kept by a version of Trotzdem that didn't know them.
  for (const says of [[], undefined]) assert.deepEqual(lines(says, []), [none]);
});

const keys = (list) => list.map((r) => r.key).filter((k) => k !== 'field');

test('the version is first, the two checks don’t stand side by side, and what can’t work yet isn’t there', () => {
  const all = { enabled: true, skipped: 7 };
  assert.deepEqual(keys(inside([plugin(all)])), ['update', 'on', 'all', 'check', 'top3', 'pins', 'out', 'remove']);
  const out = { type: 'oauth', ready: false, waiting: false, error: null };
  assert.deepEqual(inside([plugin({ ...all, signIn: out })]).map((r) => r.key), ['sign', 'update', 'remove']);
  assert.deepEqual(keys(inside([plugin({ enabled: false })])), ['update', 'on', 'remove']);
  // The new version is in the place of the look for one.
  const update = { commit: 'b'.repeat(40), version: '1.1.0', changes: [], says: [] };
  const [install] = inside([plugin({ update })]);
  assert.deepEqual([install.id, install.label, install.shows], [inside([plugin()])[0].id, 'Install Acme Desk 1.1.0', 'you have 1.0.0']);
  const [same] = inside([plugin({ update: { ...update, version: '1.0.0' } })]);
  assert.deepEqual([same.label, same.question.title, same.question.Escape[0]], ['Install the latest Acme Desk 1.0.0', 'Install the latest Acme Desk 1.0.0?', 'Not now']);
  // Its name is over the page, so no heading says it, with several plugins neither.
  const heads = inside([plugin(), plugin({ id: 'other', name: 'Other' })]).map((r) => r.section ?? '');
  assert.ok(heads.includes('Customers') && !heads.some((x) => /Acme Desk|Other/.test(x)));
});

test('a key for a service: created first, then added, and replaced only when something is wrong', () => {
  const signIn = { type: 'token', ready: false, waiting: false, error: null, page: 'https://desk.acme.example/keys', note: null };
  const list = inside([plugin({ signIn })]);
  assert.deepEqual(list.slice(0, 2).map((r) => r.label), ['Create an access key', 'Add the key you copied']);
  assert.match(list[0].says, /“token”/);
  // Without a page for keys the explanation is where the key is added.
  assert.match(inside([plugin({ signIn: { ...signIn, page: null } })])[0].says, /“token”/);
  const ready = (error) => rows([plugin({ signIn: { ...signIn, ready: true }, error })]).some((r) => r.label === 'Replace the access key');
  assert.deepEqual([ready(null), ready('It failed.')], [false, true]);
});

test('to pick what isn’t allowed yet asks right there, and a no leaves the choice and says what is missing', async () => {
  const pages = [{ title: 'Tasks', fields: [{ key: 'urgent', type: 'choice', label: 'Urgent ones', options: [{ value: 'no', label: 'like all others' }, { value: 'top', label: 'also go into your top 3', needs: 'top3' }] }] }];
  const at = (value, top3 = false) => row(rows([plugin({ pages, settings: { urgent: value }, allowed: { top3, pins: false } })]), 'Urgent ones');
  const said = [];
  const ui = { step: async (b) => said.push(b), ask: (id) => said.push(id) };
  await at('no').does(ui, 1);
  assert.deepEqual(said.splice(0), [{ id: 'acme-desk', step: 'set', settings: { urgent: 'top' } }, at('no').id]);
  const { question } = at('top');
  assert.equal(question.title, 'Let Acme Desk put tasks in your top 3?');
  await question.Enter[1](ui);
  assert.deepEqual(said.splice(0), [{ id: 'acme-desk', step: 'set', allowed: { top3: true } }]);
  assert.deepEqual(question.Escape, ['Not now', null]);
  // Allowed, there is nothing to ask.
  await at('no', true).does(ui, 1);
  assert.deepEqual([said.length, Boolean(at('top', true).question), at('top', true).warn], [1, false, null]);
});

test('what the rows promise is what happens', () => {
  const remove = (x) => inside([plugin(x)]).at(-1).question;
  assert.deepEqual(remove().lines, ['Deletes settings and signs you out.', 'Its tasks stay.']);
  // Nobody is signed out who wasn't signed in.
  assert.equal(remove({ enabled: false, signIn: { type: 'oauth', ready: false } }).lines[0], 'Deletes settings.');
  assert.equal(remove({ signIn: { type: 'none', ready: true } }).lines[0], 'Deletes settings.');
  assert.deepEqual([remove({ untouched: 3 }).lines[1], remove({ untouched: 1 }).lines[1]], [
    'Remove 3 unchanged tasks too? Changed tasks stay.', 'Remove 1 unchanged task too? Changed tasks stay.']);
  assert.deepEqual([3, 1].map((n) => { const q = remove({ untouched: n }); return [q.Enter[0], q.t[0]]; }), [['Remove, keep the tasks', 'Remove with those tasks'], ['Remove, keep the task', 'Remove with that task']]);
  // One that is turned off isn't looked at once a day (server/plugins/index.js).
  const look = (enabled) => row(rows([plugin({ enabled })]), 'Look for a new version').says;
  assert.deepEqual([look(true), look(false)], ['Trotzdem also looks once a day, and when you open this page.', 'Trotzdem also looks when you open this page.']);
});

test('in the search each row says which plugin it is of, and is found by its name', () => {
  const s = { native: true, facets: { areas: [] }, collapseDelay: null, vault: null, hotkeys: null, gateway: { settings: { areas: {} }, plugins: { list: [plugin(), plugin({ id: 'other', name: 'Bakery Post' })], pending: null } } };
  const found = search('look for a new version', s).filter((r) => r.key === 'update');
  assert.deepEqual(found.map((r) => r.place), ['Acme Desk', 'Bakery Post']);
  assert.ok(search('bakery post', s).some((r) => r.label === 'Check for new tasks now'));
  assert.ok(search('update', s).some((r) => r.key === 'update'), 'by the word it had before');
});

const update = { commit: 'b'.repeat(40), version: '1.1.0', changes: [], says: [] };
const signIn = { type: 'oauth', ready: false, waiting: false, error: null };

test('the page starts with the row to add a plugin, then has one for each, with what matters most about it', () => {
  const list = rows([plugin(), plugin({ id: 'other', name: 'Bakery Post' })]).filter((r) => r.page === 'plugins');
  assert.deepEqual(list.map((r) => r.label), ['Add a plugin', 'Acme Desk', 'Bakery Post']);
  const state = (x) => { const [, r] = rows([plugin(x)]); return [r.shows, Boolean(r.alert)]; };
  const wrong = { error: 'It failed.', lookError: 'GitHub can’t be reached' };
  // Each has what comes after it as well.
  assert.deepEqual(state({ looking: true, running: true, update, signIn }), ['looking…', false]);
  assert.deepEqual(state({ running: true, update, signIn }), ['checking…', false]);
  assert.deepEqual(state({ update, signIn, ...wrong }), ['1.1.0 is out', false]);
  assert.deepEqual(state({ update: { ...update, version: '1.0.0' } }), ['changed since you installed it', false]);
  assert.deepEqual(state({ signIn, ...wrong }), ['sign in', true]);
  assert.deepEqual(state(wrong), ['couldn’t check for tasks', true]);
  assert.deepEqual(state({ lookError: wrong.lookError }), ['couldn’t look for a new version', true]);
  assert.deepEqual(state(), ['on', false]);
  // Turned off, it neither checks nor needs a sign-in.
  assert.deepEqual(state({ enabled: false, signIn, error: 'It failed.' }), ['off', false]);
});

test('one starts on the first plugin, or on the row to add one; elsewhere on the first row', () => {
  const start = (list) => list[firstOf(list)].label;
  const own = rows([plugin(), plugin({ id: 'other', name: 'Bakery Post' })]);
  assert.equal(start(own.filter((r) => r.page === 'plugins')), 'Acme Desk');
  assert.equal(start(rows()), 'Add a plugin');
  assert.equal(firstOf(own.filter((r) => r.page !== 'plugins')), 0);
});

test('a plugin’s page is one inside Plugins: there and back, to the row one came from', async () => {
  const s = { native: true, facets: { areas: [] }, collapseDelay: null, vault: null, hotkeys: null, gateway: { settings: { areas: {} }, plugins: { list: [plugin(), plugin({ id: 'other', name: 'Bakery Post' })], pending: null } } };
  const went = [];
  const other = pageRows(s, 'plugins')[2];
  await other.does({ go: (...x) => went.push(x) });
  assert.deepEqual(went, [[other.opens]]);
  const own = pageRows(s, other.opens);
  assert.ok(own.length > 5 && own.every((r) => r.place === 'Bakery Post'));
  assert.deepEqual([tabOf(other.opens), pageName(other.opens)], ['plugins', 'Plugins']);
  assert.deepEqual(above(other.opens, s), { page: 'plugins', on: other.id });
  assert.equal(above('plugins', s), null);
  // It was removed.
  s.gateway.plugins.list.pop();
  assert.deepEqual([pageRows(s, other.opens).length, above(other.opens, s)], [0, { page: 'plugins', on: null }]);
});

test('after adding, its page is there, on the row to sign in with; signed out, that is where one is, too', async () => {
  const pending = { repo: 'acme/desk-plugin', commit: 'a'.repeat(40), id: 'acme-desk', name: 'Acme Desk', version: '1.0.0', about: null, rights: [] };
  const at = async (signIn_, act) => {
    const went = [];
    await act({ step: async () => {}, plugin: () => ({ signIn: signIn_ }), go: (...x) => went.push(x) });
    return went;
  };
  const add = rows([], pending).find((r) => r.key === 'add').question.Enter[1];
  const page = row(rows([plugin()]), 'Acme Desk').opens;
  assert.deepEqual(await at(signIn, add), [[page, 'plugin:sign:acme-desk']]);
  assert.deepEqual(await at({ type: 'token', ready: false, page: 'https://desk.acme.example/keys' }, add), [[page, 'plugin:page:acme-desk']]);
  assert.deepEqual(await at({ type: 'none', ready: true }, add), [[page, 'plugin:on:acme-desk']]);
  assert.deepEqual(await at(signIn, row(rows([plugin()]), 'Sign out').does), [[page, 'plugin:sign:acme-desk']]);
});

const privacy = { consent: 'Messages leave your Mac.', sends: 'The text.', to: 'Acme.', keeps: 'Nothing.', page: 'https://writer.acme.example/privacy' };
const said = ['“Messages leave your Mac.”', 'What it sends: “The text.”', 'Who gets it: “Acme.”', 'What is kept: “Nothing.”'];
const writer = (x) => plugin({
  id: 'acme-writer', name: 'Acme Titles', does: ['titles'], privacy, rights: ['It asks Acme Writer.'], touches: [], allowed: {}, pages: [], settings: {}, options: {}, checked: null,
  signIn: { type: 'app', app: 'Acme Writer', ready: true, waiting: false, error: null }, ...x,
});

test('each plugin’s own words about the data are in the question before it is added, and on its page', async () => {
  const pending = { repo: 'acme/writer-plugin', commit: 'a'.repeat(40), id: 'acme-writer', name: 'Acme Titles', version: '1.0.0', about: 'Titles.', rights: ['It asks Acme Writer.'], privacy };
  assert.deepEqual(rows([], pending)[0].question.lines, ['Titles.', 'It asks Acme Writer.', 'What happens to your data, in the words of Acme Titles:', ...said, 'More at writer.acme.example/privacy', 'Only add plugins from people you trust.']);
  const own = row(rows([writer()]), 'Privacy');
  const did = [];
  await own.does({ ask: (id) => did.push(id) });
  assert.deepEqual(own.question.lines, ['It asks Acme Writer.', 'What happens to your data, in the words of Acme Titles:', ...said]);
  await own.question.Enter[1]({ open: (x) => did.push(x) });
  assert.deepEqual(did, [own.id, privacy.page]);
  // Also before it is signed in to, and without a page of its own.
  assert.ok(row(rows([writer({ signIn: { type: 'app', app: 'Acme Writer', ready: false } })]), 'Privacy'));
  const none = row(rows([writer({ privacy: { ...privacy, page: undefined } })]), 'Privacy').question;
  assert.deepEqual([none.Enter, none.Escape], [undefined, ['Close', null]]);
});

test('an update has what it says about the data only when that is new', () => {
  const lines = (x) => rows([writer({ update: { commit: 'b'.repeat(40), version: '1.1.0', changes: [], says: [], ...x } })]).find((r) => r.key === 'update').question.lines;
  const same = 'What it may do stays the same.';
  assert.deepEqual(lines({ privacy: null }), [same]);
  assert.deepEqual(lines({}), [same], 'kept by a version that didn’t know it');
  assert.deepEqual(lines({ privacy }), [same, 'What it says about your data has changed:', ...said, 'More at writer.acme.example/privacy']);
  assert.deepEqual(lines({ privacy: 'gone' }), [same, 'It no longer says what happens to your data.']);
});

test('one that writes titles has a page about titles: no check for tasks, and the app to allow it first', () => {
  assert.deepEqual(inside([writer()]).map((r) => r.key), ['update', 'on', 'out', 'privacy', 'remove']);
  const on = row(rows([writer()]), 'Write the titles of Slack tasks');
  assert.equal(on.check, true);
  assert.match(on.says, /model on this Mac/);
  const out = { type: 'app', app: 'Acme Writer', ready: false, waiting: false, error: null };
  const [sign] = inside([writer({ signIn: out })]);
  assert.deepEqual([sign.key, sign.label, sign.shows], ['sign', 'Ask Acme Writer to allow Trotzdem', 'answer there']);
  assert.equal(inside([writer({ signIn: { ...out, waiting: true } })])[0].shows, 'waiting for your answer in Acme Writer');
  const state = (x) => { const [, r] = rows([writer(x)]); return [r.shows, Boolean(r.alert)]; };
  assert.deepEqual([state(), state({ error: 'No.' }), state({ signIn: out })], [['on', false], ['couldn’t write a title', true], ['needs a yes in Acme Writer', true]]);
  assert.deepEqual(inside([writer()]).at(-1).question.lines, ['Deletes settings and the key from Acme Writer.']);
  assert.ok(row(rows([writer({ does: ['tasks', 'titles'] })]), 'Create tasks and write titles with Acme Titles'));
});

const labeller = (x) => writer({ name: 'Acme', does: ['titles', 'suggestions'], allowed: { suggestions: false }, suggestError: null, ...x });

test('labels are suggested by a plugin only after a question that says what leaves the Mac', async () => {
  const own = row(rows([labeller()]), 'Suggest labels with Acme');
  assert.equal(own.check, false);
  const did = [];
  const ui = { ask: (id) => did.push(id), step: async (b) => did.push(b) };
  await own.does(ui);
  assert.deepEqual(did, [own.id]);
  const text = own.question.lines.join(' ');
  for (const part of ['selected task', 'eight similar tasks', 'labels', 'names of their notes', 'all areas, projects, tags and people', 'Acme Writer', '“Acme.”', '“Nothing.”']) assert.ok(text.includes(part), part);
  await own.question.Enter[1](ui);
  assert.deepEqual(did[1], { id: 'acme-writer', step: 'set', allowed: { suggestions: true } });
  const on = row(rows([labeller({ allowed: { suggestions: true } })]), 'Suggest labels with Acme');
  assert.deepEqual([on.check, on.question], [true, undefined]);
  await on.does(ui);
  assert.deepEqual(did[2], { id: 'acme-writer', step: 'set', allowed: { suggestions: false } });
  assert.equal(rows([writer()]).some((r) => /Suggest/.test(r.label)), false);
  assert.match(row(rows([labeller()]), 'Write the titles of Slack tasks').says, /suggest/);
});

test('why there were no suggestions is said at their row, not at the titles', () => {
  const allowed = { suggestions: true };
  const list = rows([labeller({ allowed, suggestError: 'No.' })]);
  assert.equal(row(list, 'Suggest labels with Acme').warn, 'No.');
  assert.equal(row(list, 'Write the titles of Slack tasks').warn, null);
  assert.deepEqual([list[1].shows, list[1].alert], ['couldn’t suggest labels', true]);
  assert.equal(rows([labeller({ suggestError: 'No.' })])[1].shows, 'on');
  const without = pluginRows({ native: true, suggest: false, gateway: { plugins: { list: [labeller({ allowed })], pending: null } } });
  assert.match(row(without, 'Suggest labels with Acme').warn, /Suggest labels from similar tasks/);
});

test('what a plugin suggests comes behind what is there, on the free keys', () => {
  const x = (kind, value, key) => ({ kind, value, label: String(value), ...(key && { key }) });
  const shown = [x('area', 'home', '4'), x('project', 'kitchen', '5')];
  const more = [x('area', 'work', '4'), x('project', 'kitchen', '5'), x('tag', '#shop', '6')];
  const items = behind(shown, more, 'Acme');
  assert.deepEqual(items.slice(0, 2), shown);
  assert.deepEqual(items.slice(2).map((i) => [i.key, i.value, i.from]), [['6', 'work', 'Acme'], ['7', '#shop', 'Acme']]);
  assert.deepEqual(behind([], more, 'Acme').map((i) => i.key), ['4', '5', '6']);
  const many = Array.from({ length: 9 }, (_, i) => x('tag', `#t${i}`));
  assert.deepEqual(behind(shown, many, 'Acme').map((i) => i.key), ['4', '5', '6', '7', '8', '9', '0']);
});

test('while a task stays selected, one that was taken leaves its key empty, and comes back when it is undone', () => {
  const items = [['area', 'home'], ['area', 'work'], ['project', 'kitchen'], ['tag', '#shop'], ['tag', '#shop/new'], ['wf', true]].map(([kind, value]) => ({ kind, value }));
  const left = (raw, more = {}) => items.filter((x) => lacks({ raw, wf: false, ...more }, x)).map((x) => x.value);
  assert.deepEqual(left('- [ ] Plan'), items.map((x) => x.value));
  assert.deepEqual(left('- [ ] Plan #a/work #shop/new'), ['kitchen', '#shop', true]);
  assert.deepEqual(left('- [ ] Plan #p/other #wf', { wf: true, area: 'home' }), ['home', 'work', '#shop', '#shop/new'], 'an area from its parent is not its own');
});

test('the same task is its text in its note, whatever its labels and dates', () => {
  const at = { path: 'A.md', text: 'Plan' };
  assert.equal(sameTask(at, { ...at, raw: 'x', id: 'A.md:7' }), true);
  assert.equal(sameTask(at, { ...at, text: 'Plan it' }), false);
  assert.equal(sameTask(at, { ...at, path: 'B.md' }), false);
  assert.equal(sameTask(null, at), false);
  assert.equal(sameTask(at, null), false);
});
