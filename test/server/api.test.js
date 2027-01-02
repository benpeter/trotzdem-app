import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { openSettings } from '../../server/settings.js';

const today = '2026-12-15';

async function setup(files, opts = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tro-api-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const vault = new Vault(root, { folders: { 'Areas/Home': 'home' } });
  await vault.load();
  let n = 0;
  const api = createApi({ vault, today: () => today, inbox: 'Inbox.md', newId: () => `tro-id${++n}`, ...opts });
  const call = (method, path, body, query = {}) => api.handle({ method, path, query, body });
  call.on = { root, vault };
  const file = (p) => readFile(join(root, p), 'utf8');
  const find = (text) => vault.tasks().find((t) => t.description.startsWith(text));
  const act = (text, action, value, extra = {}) => {
    const t = find(text);
    return call('POST', '/api/act', { id: t.id, raw: t.raw, action, value, ...extra });
  };
  return { call, file, find, act };
}

test('GET /api/view returns the focus view', async () => {
  const { call } = await setup({ 'a.md': '- [ ] A #now #doing\n- [ ] B #now #top3' });
  const r = await call('GET', '/api/view');
  assert.equal(r.status, 200);
  assert.equal(r.body.active.text, 'A');
  assert.equal(r.body.sections[0].tasks[0].text, 'B');
});

test('activate moves #doing to the chosen task, across files', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now #doing', 'b.md': '- [ ] B #now' });
  const r = await act('B', 'activate');
  assert.equal(r.body.active.text, 'B');
  assert.equal(r.body.touched.raw, '- [ ] B #now #doing');
  assert.equal(await file('a.md'), '- [ ] A #now');
  assert.equal(await file('b.md'), '- [ ] B #now #doing');
});

test('pause clears the active task', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now #doing' });
  const r = await act('A', 'pause');
  assert.equal(r.body.active, null);
  assert.equal(await file('a.md'), '- [ ] A #now');
});

test('done and cancel stamp the date and drop #doing', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now #doing #top3\n- [ ] B #now' });
  assert.equal((await act('A', 'done')).body.touched, null);
  await act('B', 'cancel');
  assert.equal(await file('a.md'), `- [x] A #now #top3 ✅ ${today}\n- [-] B #now ❌ ${today}`);
});

test('done on a repeating task writes the next one above, without Obsidian, and keeps #doing and #top3 off it', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] R #now #top3 #doing 🔁 every week 📅 2026-12-15' });
  const r = await act('R', 'done');
  assert.equal(r.status, 200);
  assert.equal(await file('a.md'), `- [ ] R #now 🔁 every week 📅 2026-12-22 ➕ ${today}\n- [x] R #now #top3 🔁 every week 📅 2026-12-15 ✅ ${today}`);
});

test('the vault\'s Tasks settings decide the order and the created date; a rule it can\'t read is refused, untouched', async () => {
  const { act, file } = await setup({
    '.obsidian/plugins/obsidian-tasks-plugin/data.json': JSON.stringify({ recurrenceOnNextLine: true, setCreatedDate: false }),
    'a.md': '- [ ] R #now 🔁 every week 📅 2026-12-15\n- [ ] Odd #now 🔁 every blue moon',
  });
  await act('R', 'done');
  assert.deepEqual((await file('a.md')).split('\n').slice(0, 2), [`- [x] R #now 🔁 every week 📅 2026-12-15 ✅ ${today}`, '- [ ] R #now 🔁 every week 📅 2026-12-22']);
  const odd = await act('Odd', 'done');
  assert.equal(odd.status, 400);
  assert.match(odd.body.error, /every blue moon/);
  assert.equal((await file('a.md')).split('\n')[2], '- [ ] Odd #now 🔁 every blue moon');
});

test('top3 follows the daily ceremony: due today and a tier when missing', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #a/home\n- [ ] B #next 📅 2026-12-20' });
  await act('A', 'top3');
  await act('B', 'top3');
  assert.equal(await file('a.md'), `- [ ] A #a/home #now #top3 📅 ${today}\n- [ ] B #next #top3 📅 2026-12-20`);
  await act('B', 'top3');
  assert.equal((await file('a.md')).split('\n')[1], '- [ ] B #next 📅 2026-12-20');
});

test('attribute actions: tier, due, start, priority, wf, area, title', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #next' });
  await act('A', 'tier', 'now');
  await act('A', 'due', '2026-12-18');
  await act('A', 'start', '2026-12-16');
  await act('A', 'priority', '1');
  await act('A', 'wf');
  await act('A', 'area', 'acme', { create: true });
  await act('A', 'title', 'A renamed');
  assert.equal(await file('a.md'), '- [ ] A renamed #now #wf #a/acme ⏫ 📅 2026-12-18 🛫 2026-12-16');
  await act('A renamed', 'due', null);
  await act('A renamed', 'wf');
  assert.equal(await file('a.md'), '- [ ] A renamed #now #a/acme ⏫ 🛫 2026-12-16');
});

test('capture appends to the inbox and can start the new task right away', async () => {
  const { call, file } = await setup({ 'Inbox.md': '# Inbox\n', 'a.md': '- [ ] A #now #doing' });
  await call('POST', '/api/capture', { text: 'Call Anna #now' });
  const r = await call('POST', '/api/capture', { text: 'Write memo', activate: true });
  assert.equal(await file('Inbox.md'), `# Inbox\n- [ ] Call Anna #now ➕ ${today}\n- [ ] Write memo #doing ➕ ${today}\n`);
  assert.equal(await file('a.md'), '- [ ] A #now');
  assert.equal(r.body.active.text, 'Write memo');
  assert.equal(r.body.touched.text, 'Write memo');
});

test('undo reverts the last change, including multi-file ones', async () => {
  const { act, call, file } = await setup({ 'a.md': '- [ ] A #now #doing', 'b.md': '- [ ] B #now' });
  assert.equal((await call('GET', '/api/view')).body.undo, false);
  assert.equal((await act('B', 'activate')).body.undo, true);
  const r = await call('POST', '/api/undo');
  assert.equal(r.body.active.text, 'A');
  assert.equal(r.body.undo, false);
  assert.equal(await file('a.md'), '- [ ] A #now #doing');
  assert.equal(await file('b.md'), '- [ ] B #now');
  assert.equal((await call('POST', '/api/undo')).status, 409);
});

test('one action on several tasks: items, a value each where given, one undo for all', async () => {
  const { call, file, find } = await setup({ 'a.md': '- [ ] A #next\n- [ ] B #later', 'b.md': '- [ ] C #now #x' });
  const items = ['A', 'B', 'C'].map((x) => ({ id: find(x).id, raw: find(x).raw }));
  const r = await call('POST', '/api/act', { items, action: 'due', value: '2026-12-20' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.touched.map((t) => t.text), ['A', 'B', 'C']);
  assert.equal(await file('a.md'), '- [ ] A #next 📅 2026-12-20\n- [ ] B #later 📅 2026-12-20');
  assert.equal(await file('b.md'), '- [ ] C #now #x 📅 2026-12-20');
  await call('POST', '/api/undo');
  assert.equal(await file('a.md'), '- [ ] A #next\n- [ ] B #later');
  assert.equal(await file('b.md'), '- [ ] C #now #x');
  const tagged = [{ id: find('A').id, raw: find('A').raw, value: ['#y'] }, { id: find('C').id, raw: find('C').raw, value: ['#x', '#y'] }];
  await call('POST', '/api/act', { items: tagged, action: 'tags', create: true });
  assert.equal(await file('a.md'), '- [ ] A #next #y\n- [ ] B #later');
  assert.equal(await file('b.md'), '- [ ] C #now #x #y');
});

test('several tasks change together or not at all: a stale one rolls the others back', async () => {
  const { call, file, find } = await setup({ 'a.md': '- [ ] A #next\n- [ ] B #later' });
  const items = [{ id: find('A').id, raw: find('A').raw }, { id: find('B').id, raw: '- [ ] B changed' }];
  assert.equal((await call('POST', '/api/act', { items, action: 'tier', value: 'now' })).status, 409);
  assert.equal(await file('a.md'), '- [ ] A #next\n- [ ] B #later');
  assert.equal((await call('POST', '/api/undo')).status, 409);
  assert.equal((await call('POST', '/api/act', { items: [], action: 'wf' })).status, 400);
});

test('a stale task reference is a conflict', async () => {
  const { call, find } = await setup({ 'a.md': '- [ ] A #now' });
  const r = await call('POST', '/api/act', { id: find('A').id, raw: '- [ ] other', action: 'wf' });
  assert.equal(r.status, 409);
});

test('all tasks with search words, health and unknown routes', async () => {
  const { call } = await setup({ 'a.md': '- [ ] Alpha #later\n- [ ] Beta #now' });
  const s = await call('GET', '/api/view', null, { view: 'all', q: 'alp' });
  assert.deepEqual(s.body.sections.flatMap((x) => x.tasks.map((t) => t.text)), ['Alpha']);
  assert.equal((await call('GET', '/api/health')).body.ok, true);
  assert.equal((await call('GET', '/api/health')).body.vaultName, 'vault');
  assert.equal((await call('GET', '/api/health')).body.slack, true);
  assert.equal((await call('GET', '/api/health')).body.obsidian, null);
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('POST', '/api/act', { action: 'wf' })).status, 400);
});

const PINS = '_org/tro-pins.md';
const pinLines = async (file) => (await file(PINS)).split('\n').filter((l) => l.startsWith('- [['));

test('pin adds a block id and a line to the pins file, and the task shows as pinned', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now ^mine' });
  await act('A', 'pin');
  const r = await act('B', 'pin');
  assert.equal(await file('a.md'), '- [ ] A #now ^tro-id1\n- [ ] B #now ^mine');
  assert.match(await file(PINS), /^---\ndoNotTrackTasks: true\n---\n/);
  assert.deepEqual(await pinLines(file), ['- [[a#^tro-id1]]', '- [[a#^mine]]']);
  assert.equal(r.body.sections[0].id, 'pinned');
  assert.deepEqual(r.body.sections[0].tasks.map((t) => t.text), ['A', 'B']);
  assert.equal(r.body.touched.pinned, true);
});

test('pin again unpins, removing only block ids the app made', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now ^mine' });
  await act('A', 'pin');
  await act('B', 'pin');
  await act('A', 'pin');
  await act('B', 'pin');
  assert.equal(await file('a.md'), '- [ ] A #now\n- [ ] B #now ^mine');
  assert.deepEqual(await pinLines(file), []);
});

test('pinUp and pinDown reorder pins; moving past the ends does nothing', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now\n- [ ] C #now' });
  for (const x of ['A', 'B', 'C']) await act(x, 'pin');
  await act('C', 'pinUp');
  assert.deepEqual(await pinLines(file), ['- [[a#^tro-id1]]', '- [[a#^tro-id3]]', '- [[a#^tro-id2]]']);
  await act('A', 'pinDown');
  assert.deepEqual(await pinLines(file), ['- [[a#^tro-id3]]', '- [[a#^tro-id1]]', '- [[a#^tro-id2]]']);
  const r = await act('C', 'pinUp');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.sections[0].tasks.map((t) => t.text), ['C', 'A', 'B']);
});

test('done and cancel unpin; undo of a pin restores task and pins file', async () => {
  const { act, call, file } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now' });
  await act('A', 'pin');
  await act('B', 'pin');
  await act('A', 'done');
  assert.deepEqual(await pinLines(file), ['- [[a#^tro-id2]]']);
  await call('POST', '/api/undo');
  await call('POST', '/api/undo');
  assert.deepEqual(await pinLines(file), ['- [[a#^tro-id1]]']);
  assert.equal(await file('a.md'), '- [ ] A #now ^tro-id1\n- [ ] B #now');
});

test('GET /api/inbox lists the tasks to process', async () => {
  const { call } = await setup({ 'Inbox.md': '- [ ] A\n- [ ] B #wf\n- [ ] C #next' });
  const r = await call('GET', '/api/inbox');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.sections.map((s) => s.tasks.map((t) => t.text)), [['A']]);
});

const STATE = '_org/tro-state.md';

test('leaving the inbox adds the area of the file and stamps tro-last-process once', async () => {
  const { act, call, file } = await setup({
    'Areas/Home/Tasks.md': '- [ ] A\n- [ ] B #a/music\n- [ ] C #next',
    'Inbox.md': '- [ ] D',
    [STATE]: '---\ntro-last-daily: "2026-05-04"\ntro-last-process: "2026-10-06"\ndoNotTrackTasks: true\n---\n# TRO State\n',
  });
  const r = await act('A', 'tier', 'next', { view: 'inbox' });
  assert.deepEqual(r.body.sections.map((s) => s.tasks.map((t) => t.text)), [['B'], ['D']]);
  assert.equal(r.body.touched.tier, 'next');
  await act('B', 'wf');
  await act('C', 'tier', 'later');
  assert.equal(await file('Areas/Home/Tasks.md'), '- [ ] A #next #a/home\n- [ ] B #a/music #wf\n- [ ] C #later');
  assert.equal(await file(STATE), '---\ntro-last-daily: "2026-05-04"\ntro-last-process: "2026-12-15"\ndoNotTrackTasks: true\n---\n# TRO State\n');
  await act('D', 'tier', 'now');
  assert.equal(await file('Inbox.md'), '- [ ] D #now');
  for (let i = 0; i < 3; i += 1) await call('POST', '/api/undo');
  assert.match(await file(STATE), /tro-last-process: "2026-12-15"/);
  const u = await call('POST', '/api/undo', { view: 'inbox' });
  assert.equal(u.body.sections.length, 2);
  assert.match(await file(STATE), /tro-last-process: "2026-10-06"/);
  assert.equal(await file('Areas/Home/Tasks.md'), '- [ ] A\n- [ ] B #a/music\n- [ ] C #next');
});

test('starting an inbox item keeps it in the inbox; an unknown view is a 400', async () => {
  const { act, file } = await setup({ 'Inbox.md': '- [ ] A', [STATE]: '---\ntro-last-process: "2026-10-06"\n---\n' });
  const r = await act('A', 'activate', undefined, { view: 'inbox' });
  assert.equal(r.body.sections[0].tasks[0].text, 'A');
  assert.match(await file(STATE), /2026-10-06/);
  assert.equal((await act('A', 'pause', undefined, { view: 'nope' })).status, 400);
});

test('a new area must be one tag word', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #next' });
  const create = { create: true };
  assert.equal((await act('A', 'area', 'garden', create)).status, 200);
  assert.equal((await act('A', 'area', 'home office', create)).status, 400);
  assert.equal((await act('A', 'area', '#x', create)).status, 400);
  assert.equal((await act('A', 'area', 'work/side', create)).status, 200);
  assert.equal(await file('a.md'), '- [ ] A #next #a/work/side');
});

test('tags change by difference and refuse the ones other keys own; project replaces #p/', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] Call #anna about #x #now' });
  await act('Call', 'tags', ['#anna', 'ctx/call'], { create: true });
  assert.equal(await file('a.md'), '- [ ] Call #anna about #now #ctx/call');
  assert.equal((await act('Call', 'tags', ['#now'])).status, 400);
  assert.equal((await act('Call', 'tags', ['two words'])).status, 400);
  assert.equal((await act('Call', 'tags', '#x')).status, 400);
  await act('Call', 'project', 'talk', { create: true });
  await act('Call', 'project', 'web-shop', { create: true });
  assert.equal(await file('a.md'), '- [ ] Call #anna about #now #ctx/call #p/web-shop');
  await act('Call', 'project', null);
  assert.equal(await file('a.md'), '- [ ] Call #anna about #now #ctx/call');
  assert.equal((await act('Call', 'project', 'a b', { create: true })).status, 400);
});

test('GET /api/facets lists the areas, projects and tags of open tasks, most used first', async () => {
  const { call } = await setup({ 'Areas/Home/a.md': '- [ ] A #now #p/talk #ctx/call\n- [ ] B #next #p/talk #a/acme\n- [x] C #p/old #x' });
  assert.deepEqual((await call('GET', '/api/facets')).body, {
    areas: [['acme', 1], ['home', 1]], projects: [['talk', 2]], tags: [['#ctx/call', 1]],
  });
});

test('an area, project or tag that no open task has needs create', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #next #old\n- [ ] B #now #a/home #p/talk #ctx/call' });
  assert.equal((await act('A', 'area', 'garden')).status, 400);
  assert.equal((await act('A', 'project', 'web')).status, 400);
  assert.equal((await act('A', 'tags', ['#old', '#ctx/new'])).status, 400);
  await act('A', 'area', 'home');
  await act('A', 'project', 'talk');
  await act('A', 'tags', ['#old', '#ctx/call']);
  assert.equal((await file('a.md')).split('\n')[0], '- [ ] A #next #old #a/home #p/talk #ctx/call');
  await act('A', 'tags', ['#ctx/call', '#ctx/new'], { create: true });
  await act('A', 'project', null);
  assert.equal((await file('a.md')).split('\n')[0], '- [ ] A #next #a/home #ctx/call #ctx/new');
});

test('daily review start clears stale top 3 and tiers orphaned ones; done stamps the date', async () => {
  const original = '- [ ] A #now #top3 📅 2026-12-14\n- [ ] B #top3 📅 2026-12-15\n- [ ] C #now #top3 📅 2026-12-15\n- [ ] D #next';
  const { call, file } = await setup({
    'a.md': original,
    [STATE]: '---\ntro-last-daily: "2026-05-04"\ntro-last-weekly: "2026-07-06"\n---\n',
  });
  const r = await call('POST', '/api/review', { kind: 'daily', step: 'start', view: 'daily' });
  assert.equal(await file('a.md'), '- [ ] A #now 📅 2026-12-14\n- [ ] B #top3 #now 📅 2026-12-15\n- [ ] C #now #top3 📅 2026-12-15\n- [ ] D #next');
  assert.equal(r.body.review.kind, 'daily');
  assert.equal(r.body.review.last, '2026-05-04');
  assert.deepEqual(r.body.sections.map((s) => s.id), ['overdue', 'today']);
  const d = await call('POST', '/api/review', { kind: 'daily', step: 'done' });
  assert.match(await file(STATE), /tro-last-daily: "2026-12-15"/);
  assert.equal(d.body.sections[0].id, 'top3');
  await call('POST', '/api/undo');
  await call('POST', '/api/undo');
  assert.match(await file(STATE), /tro-last-daily: "2026-05-04"/);
  assert.equal(await file('a.md'), original);
  assert.equal((await call('POST', '/api/review', { kind: 'yearly', step: 'done' })).status, 400);
  const w = await call('GET', '/api/view', null, { view: 'weekly' });
  assert.equal(w.body.review.last, '2026-07-06');
});

test('the focus view says which reviews are due', async () => {
  const { call } = await setup({
    'a.md': '- [ ] A #now\n- [ ] B #next',
    [STATE]: '---\ntro-last-daily: "2026-12-15"\ntro-last-weekly: "2026-12-01"\ntro-last-monthly: "2026-12-01"\n---\n',
  });
  assert.deepEqual((await call('GET', '/api/view')).body.reviewsDue, ['weekly']);
});

test('repeat sets or clears the rule; a filter narrows the view of reads and writes', async () => {
  const { act, call, file } = await setup({ 'a.md': '- [ ] A #now 📅 2026-12-15\n- [ ] B #now #p/talk' });
  await act('A', 'repeat', 'every week');
  assert.equal((await file('a.md')).split('\n')[0], '- [ ] A #now 📅 2026-12-15 🔁 every week');
  assert.equal((await act('A', 'repeat', 'sometimes')).status, 400);
  await act('A', 'repeat', null);
  assert.equal((await file('a.md')).split('\n')[0], '- [ ] A #now 📅 2026-12-15');
  const texts = (r) => r.body.sections.flatMap((s) => s.tasks.map((t) => t.text));
  assert.deepEqual(texts(await call('GET', '/api/view', null, { project: 'talk' })), ['B']);
  assert.deepEqual(texts(await act('A', 'tier', 'next', { filter: { project: 'talk' } })), ['B']);
  assert.deepEqual(texts(await call('POST', '/api/undo', { filter: { area: 'nowhere' } })), []);
});

test('GET /api/suggest hands the task to the suggester; a stale line is a conflict; no suggester, no suggestions', async () => {
  const seen = [];
  const suggester = { suggest: async (t) => (seen.push(t.description), { source: 'model', suggestions: [{ key: '4', kind: 'area', value: 'home', label: 'area home' }] }) };
  const { call, find } = await setup({ 'a.md': '- [ ] A #now' }, { suggester });
  const t = find('A');
  const r = await call('GET', '/api/suggest', null, { id: t.id, raw: t.raw });
  assert.equal(r.status, 200);
  assert.equal(r.body.suggestions[0].label, 'area home');
  assert.deepEqual(seen, ['A #now']);
  assert.equal((await call('GET', '/api/suggest', null, { id: t.id, raw: '- [ ] other' })).status, 409);
  const plain = await setup({ 'a.md': '- [ ] A #now' });
  const p = plain.find('A');
  assert.deepEqual((await plain.call('GET', '/api/suggest', null, { id: p.id, raw: p.raw })).body, { source: 'off', suggestions: [], reason: 'suggestions are not set up' });
});

test('GET /api/settings has the settings and the models; POST changes them and warms the suggester', async () => {
  const settings = await openSettings(join(await mkdtemp(join(tmpdir(), 'tro-api-settings-')), 'settings.json'));
  let warmed = 0;
  const suggester = { suggest: async () => ({ source: 'off', suggestions: [] }), warm: async () => { warmed += 1; } };
  const { call } = await setup({ 'a.md': '- [ ] A #now' }, { settings, suggester });
  const r = await call('GET', '/api/settings');
  assert.equal(r.body.settings.suggest.model, 'e5-small');
  assert.deepEqual(r.body.models.map((m) => m.key), ['e5-small', 'embeddinggemma', 'ollama']);
  assert.match(r.body.models[0].label, /multilingual-e5-small/);
  const w = await call('POST', '/api/settings', { suggest: { model: 'ollama', bars: { project: 0.4 } } });
  assert.equal(w.status, 200);
  assert.equal(w.body.settings.suggest.model, 'ollama');
  assert.equal(w.body.settings.suggest.bars.project, 0.4);
  assert.equal(warmed, 1);
  for (const patch of [{ suggest: { bars: { wf: 0.4 } } }, { github: { every: 15 } }]) assert.equal((await call('POST', '/api/settings', patch)).status, 200);
  assert.equal(warmed, 1, 'only a model is loaded, and only when one is chosen');
  assert.equal((await call('POST', '/api/settings', { suggest: { bars: { wf: -1 } } })).status, 400);
});

test('link gives a task a block id once and keeps one it has; GET /api/task finds it by its link, also after a move', async () => {
  const { act, call, file } = await setup({
    'a.md': '- [ ] A #now',
    'b.md': '- [ ] B #now ^mine',
    'c.md': '- [x] C ✅ 2026-12-01 ^c1',
    'd.md': '- [ ] D #now ^dup',
    'e.md': '- [ ] E #now ^dup',
  });
  const r = await act('A', 'link');
  assert.equal(r.body.touched.blockId, 'tro-id1');
  assert.equal(await file('a.md'), '- [ ] A #now ^tro-id1');
  assert.equal((await act('B', 'link')).body.touched.blockId, 'mine');
  assert.equal(await file('b.md'), '- [ ] B #now ^mine');
  const found = await call('GET', '/api/task', null, { block: 'tro-id1', file: 'a.md' });
  assert.equal(found.body.item.text, 'A');
  assert.equal(found.body.open, true);
  assert.equal((await call('GET', '/api/task', null, { block: 'tro-id1', file: 'moved.md' })).body.item.text, 'A');
  const done = (await call('GET', '/api/task', null, { block: 'c1', file: 'c.md' })).body;
  assert.deepEqual([done.item.text, done.open, done.status], ['C', false, 'x']);
  assert.equal((await call('GET', '/api/task', null, { block: 'dup', file: 'e.md' })).body.item.text, 'E');
  assert.equal((await call('GET', '/api/task', null, { block: 'dup', file: 'x.md' })).status, 404);
  assert.equal((await call('GET', '/api/task', null, { block: 'nope', file: 'a.md' })).status, 404);
});

test('a view can be grouped by due, area, project, tag or person: in reads and in the view a write returns', async () => {
  const { act, call } = await setup({ 'a.md': '- [ ] A #now #a/home\n- [ ] B #now #a/acme #agenda/mira\n- [ ] C #now #a/acme' });
  const groups = (r) => r.body.sections.map((s) => [s.title, s.tasks.map((t) => t.text).join('')]);
  assert.deepEqual(groups(await call('GET', '/api/view', null, { group: 'area' })), [['acme', 'BC'], ['home', 'A']]);
  assert.deepEqual(groups(await call('GET', '/api/view', null, { group: 'person', area: 'acme' })), [['@mira', 'B'], ['No one', 'C']]);
  assert.deepEqual(groups(await act('A', 'tier', 'now', { filter: { group: 'area' } })), [['acme', 'BC'], ['home', 'A']]);
  assert.deepEqual(groups(await call('GET', '/api/view', null, { view: 'all', group: 'project' })), [['No project', 'ABC']]);
  assert.equal((await call('GET', '/api/view', null, { group: 'colour' })).status, 400);
});

test('settings say whether Reminders can be harvested and list its lists; a harvest can be asked for', async () => {
  const settings = await openSettings(join(await mkdtemp(join(tmpdir(), 'tro-api-settings-')), 'settings.json'));
  const harvests = [];
  const lists = [{ id: 'L1', title: 'Inbox', default: true }];
  const reminders = {
    info: async () => ({ available: true, lists, error: null }),
    harvest: async () => (harvests.push(1), { added: 2, skipped: 0 }),
  };
  const { call } = await setup({ 'a.md': '- [ ] A #now' }, { settings, reminders });
  assert.deepEqual((await call('GET', '/api/settings')).body.reminders, { available: true, lists, error: null });
  assert.deepEqual((await call('POST', '/api/reminders/harvest', {})).body, { added: 2, skipped: 0 });
  const bare = await setup({ 'a.md': '- [ ] A #now' }, { settings });
  assert.deepEqual((await bare.call('GET', '/api/settings')).body.reminders, { available: false });
  assert.deepEqual((await bare.call('POST', '/api/reminders/harvest', {})).body, { added: 0, skipped: 0, error: 'harvesting Reminders needs the Mac app' });
});

test('editing: the title keeps tags, dates and links; the line replaces everything after the checkbox', async () => {
  const { act, call, file, find } = await setup({ 'a.md': '- [ ] [Re: budget](message://%3Ca@x%3E) #now 📅 2026-12-18 ^tro-1' });
  await act('[Re: budget]', 'title', 'Re: budget 2027');
  assert.equal(await file('a.md'), '- [ ] [Re: budget 2027](message://%3Ca@x%3E) #now 📅 2026-12-18 ^tro-1');
  await act('[Re: budget', 'line', 'Budget #next ^tro-1');
  assert.equal(await file('a.md'), '- [ ] Budget #next ^tro-1');
  const t = find('Budget');
  for (const [action, value] of [['title', '  '], ['line', ''], ['text', 'Old way']]) {
    assert.equal((await call('POST', '/api/act', { id: t.id, raw: t.raw, action, value })).status, 400);
  }
});

test('a capture of several lines is one task', async () => {
  const { call, file } = await setup({ 'Inbox.md': '' });
  const r = await call('POST', '/api/capture', { text: ' Call Leo\r\n  about the weekend\n\nand the car ' });
  assert.equal(r.body.touched.text, 'Call Leo about the weekend and the car');
  assert.equal((await file('Inbox.md')).trim(), `- [ ] Call Leo about the weekend and the car ➕ ${today}`);
});

test('POST /api/done finishes the active task and names it, in one undo step', async () => {
  const { call, file } = await setup({ 'a.md': '- [ ] B #now\n- [ ] Call Leo #now #doing' });
  const r = await call('POST', '/api/done');
  assert.deepEqual(r, { status: 200, body: { done: 'Call Leo' } });
  assert.equal(await file('a.md'), `- [ ] B #now\n- [x] Call Leo #now ✅ ${today}`);
  await call('POST', '/api/undo', {});
  assert.equal(await file('a.md'), '- [ ] B #now\n- [ ] Call Leo #now #doing');
});

test('POST /api/done on a repeating task writes the next one, as x does', async () => {
  const { call, file } = await setup({ 'a.md': '- [ ] Water the plants #now #doing 🔁 every week 📅 2026-12-15' });
  assert.equal((await call('POST', '/api/done')).body.done, 'Water the plants');
  assert.equal(await file('a.md'), `- [ ] Water the plants #now 🔁 every week 📅 2026-12-22 ➕ ${today}\n- [x] Water the plants #now 🔁 every week 📅 2026-12-15 ✅ ${today}`);
});

test('POST /api/done with nothing active changes nothing and leaves no undo step', async () => {
  const { call, file } = await setup({ 'a.md': '- [ ] B #now' });
  assert.deepEqual(await call('POST', '/api/done'), { status: 200, body: { done: null } });
  assert.equal(await file('a.md'), '- [ ] B #now');
  assert.equal((await call('POST', '/api/undo', {})).status, 409);
});

test('POST /api/capture/slack: an inbox task with the title the model wrote and where it was, linking to the message', async () => {
  const prompts = [];
  const titler = { reply: async (messages) => (prompts.push(messages), '"Review the preflight PR."') };
  const { call, file } = await setup({ 'Inbox.md': '- [ ] A' }, { titler });
  const permalink = 'https://sample-team.slack.com/archives/C0SAMPLE1/p1700000000000100';
  const r = await call('POST', '/api/capture/slack', {
    permalink, conversation: 'web-dev (Channel) - Acme - Slack', user: 'Alex Kim',
    messages: ['Priya Shah: @Alex Kim could you review the preflight PR before Friday? 10:02. 2 reactions.'],
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.titled, 'model');
  assert.equal(r.body.touched.text, 'Review the preflight PR (#web-dev)');
  assert.equal(r.body.touched.slack, permalink);
  assert.equal(await file('Inbox.md'), `- [ ] A\n- [ ] [Review the preflight PR (#web-dev)](${permalink}) ➕ ${today}\n`);
  assert.match(prompts[0][0].content, /to-do titles for Alex Kim/);
  assert.equal(prompts[0].at(-1).content, 'In #web-dev:\nPriya Shah: @Alex Kim could you review the preflight PR before Friday?');
});

test('POST /api/capture/slack: without a model, or when it fails, the title is the first words of the message', async () => {
  const permalink = 'https://sample-team.slack.com/archives/D0SAMPLE3/p1700000000000100';
  const body = { permalink, conversation: 'Oskar Lind (DM) - Acme - Slack', messages: ['Oskar Lind: can you send me the deck? 09:12.'] };
  for (const titler of [null, { reply: async () => null }, { reply: async () => { throw new Error('model gone'); } }, { reply: async () => '  ' }]) {
    const { call, file } = await setup({ 'Inbox.md': '' }, { titler });
    const r = await call('POST', '/api/capture/slack', body);
    assert.equal(r.status, 200);
    assert.equal(r.body.titled, 'words');
    assert.equal(await file('Inbox.md'), `- [ ] [can you send me the deck? (Oskar Lind)](${permalink}) ➕ ${today}\n`);
  }
});

test('POST /api/capture/slack needs the permalink of a message and its text', async () => {
  const { call, file } = await setup({ 'Inbox.md': '- [ ] A' });
  const messages = ['Ana: hi 01:00.'];
  for (const body of [{ messages }, { permalink: 'https://sample-team.slack.com/archives/C1', messages },
    { permalink: 'https://example.com/archives/C1/p1', messages }, { permalink: 'https://sample-team.slack.com/archives/C1/p1', messages: [] }, undefined]) {
    assert.equal((await call('POST', '/api/capture/slack', body)).status, 400);
  }
  assert.equal(await file('Inbox.md'), '- [ ] A');
});

test('POST /api/capture/page: an inbox task with the page title linking to the page', async () => {
  const { call, file } = await setup({ 'Inbox.md': '- [ ] A' });
  const r = await call('POST', '/api/capture/page', { title: 'TRO · acme/web-app', url: 'https://github.com/acme/web-app' });
  assert.equal(r.status, 200);
  assert.equal(r.body.touched.text, 'TRO · acme/web-app');
  assert.equal(r.body.touched.link, 'https://github.com/acme/web-app');
  assert.equal(await file('Inbox.md'), `- [ ] A\n- [ ] [TRO · acme/web-app](https://github.com/acme/web-app) ➕ ${today}\n`);
  assert.equal((await call('POST', '/api/capture/page', { title: 'New Tab', url: 'chrome://newtab/' })).status, 400);
  assert.equal((await call('POST', '/api/capture/page', { title: 'x' })).status, 400);
});

test('GET /api/slack/app-link: the slack:// link that opens a Slack link in the app, else the link itself', async () => {
  const url = 'https://acme.enterprise.slack.com/archives/C0SAMPLE2/p1700000000000100';
  const { call } = await setup({}, { slackWorkspaces: async () => [{ id: 'E0SAMPLE1', domain: 'acme' }] });
  const r = await call('GET', '/api/slack/app-link', undefined, { url });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { url: 'slack://channel?team=E0SAMPLE1&id=C0SAMPLE2&message=1700000000.000100' });
  assert.equal((await call('GET', '/api/slack/app-link', undefined, { url: 'https://example.com/x' })).status, 400);
  for (const slackWorkspaces of [null, async () => []]) {
    const other = await setup({}, { slackWorkspaces });
    assert.deepEqual((await other.call('GET', '/api/slack/app-link', undefined, { url })).body, { url });
  }
});

test('POST /api/slack/workspace keeps the workspace id of a Slack link\'s domain, and its links then open in the app', async () => {
  const settings = await openSettings(join(await mkdtemp(join(tmpdir(), 'tro-api-settings-')), 'settings.json'));
  const url = 'https://sample-team.slack.com/archives/C0SAMPLE1/p1700000000000100';
  const { call } = await setup({}, { settings, slackWorkspaces: async () => [{ id: 'E0SAMPLE2', domain: 'acme-support' }] });
  assert.deepEqual((await call('GET', '/api/slack/app-link', undefined, { url })).body, { url });
  const r = await call('POST', '/api/slack/workspace', { link: url, team: 'E0SAMPLE1' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { domain: 'sample-team', team: 'E0SAMPLE1' });
  assert.deepEqual(settings.get().slack.workspaces, { 'sample-team': 'E0SAMPLE1' });
  assert.deepEqual((await call('GET', '/api/slack/app-link', undefined, { url })).body, { url: 'slack://channel?team=E0SAMPLE1&id=C0SAMPLE1&message=1700000000.000100' });
  for (const body of [{ link: 'https://example.com/x', team: 'E1' }, { link: url, team: 'nope' }, { link: url }]) {
    assert.equal((await call('POST', '/api/slack/workspace', body)).status, 400);
  }
});

test('POST /api/capture/mail: an inbox task with the subject linking to the message', async () => {
  const { call, file } = await setup({ 'Inbox.md': '- [ ] A' });
  const r = await call('POST', '/api/capture/mail', { subject: 'Re: [x] budget', messageId: 'abc@x.com' });
  assert.equal(r.status, 200);
  assert.equal(r.body.touched.text, 'Re: [x] budget');
  assert.equal(r.body.touched.mail, 'message://%3Cabc@x.com%3E');
  assert.equal(await file('Inbox.md'), `- [ ] A\n- [ ] [Re: \\[x\\] budget](message://%3Cabc@x.com%3E) ➕ ${today}\n`);
  assert.equal((await call('POST', '/api/capture/mail', { subject: 'no link' })).status, 400);
  assert.equal((await call('POST', '/api/capture/mail', { subject: 'x', url: 'https://outlook.office.com/mail/0/search?q=x' })).status, 400);
});

test('a vault without a state note gets one with the first review or processed task; undo takes it out again', async () => {
  const { act, call, file } = await setup({ 'a.md': '- [ ] A #now', 'Inbox.md': '- [ ] B' });
  await call('POST', '/api/review', { kind: 'weekly', step: 'done' });
  assert.equal(await file(STATE), `---\ndoNotTrackTasks: true\ntro-last-daily:\ntro-last-weekly: "${today}"\ntro-last-monthly:\ntro-last-process:\n---\n`);
  assert.deepEqual((await call('GET', '/api/view')).body.reviewsDue, ['daily']);
  await act('B', 'tier', 'now');
  assert.equal(await file(STATE), `---\ndoNotTrackTasks: true\ntro-last-daily:\ntro-last-weekly: "${today}"\ntro-last-monthly:\ntro-last-process: "${today}"\n---\n`);
  await call('POST', '/api/undo');
  await call('POST', '/api/undo');
  assert.equal(await file(STATE), '');
});

test('POST /api/settings with areas gives tasks the area of their folder at once', async () => {
  const settings = await openSettings(join(await mkdtemp(join(tmpdir(), 'tro-api-settings-')), 'settings.json'));
  const { call } = await setup({ 'Family/a.md': '- [ ] A #now' }, { settings });
  assert.deepEqual((await call('GET', '/api/facets')).body.areas, []);
  assert.equal((await call('POST', '/api/settings', { areas: { Family: 'family' } })).status, 200);
  assert.deepEqual((await call('GET', '/api/facets')).body.areas, [['family', 1]]);
});

test('the store edition offers its models only, and takes nothing from Slack', async () => {
  const settings = await openSettings(join(await mkdtemp(join(tmpdir(), 'tro-api-settings-')), 'settings.json'));
  const { call } = await setup({ 'a.md': '- [ ] A #now' }, { settings, models: ['e5-small'], builtin: ['e5-small'], slack: false });
  assert.equal((await call('GET', '/api/health')).body.slack, false);
  const r = await call('GET', '/api/settings');
  assert.deepEqual(r.body.models, [{ key: 'e5-small', label: 'multilingual-e5-small', size: 'built in' }]);
  assert.equal(r.body.slack, false);
  assert.equal((await call('POST', '/api/settings', { suggest: { model: 'ollama' } })).status, 400);
  assert.equal((await call('POST', '/api/capture/slack', { permalink: 'https://sample-team.slack.com/archives/C1/p1', messages: ['Ana: hi 01:00.'] })).status, 404);
});

const asking = { get: () => ({ waiting: { since: '2026-12-10' } }) };

test('waiting until a day: one step to undo, for one task and for several', async () => {
  const { act, call, file, find } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now\n' }, { settings: asking });
  const before = await file('a.md');
  await act('A', 'wf');
  await act('A', 'start', '2026-12-18', { join: true });
  assert.equal((await file('a.md')).split('\n')[0], '- [ ] A #now #wf 🛫 2026-12-18');
  const undone = await call('POST', '/api/undo', {});
  assert.equal(await file('a.md'), before);
  // The cursor goes back to it.
  assert.deepEqual(undone.body.touched.map((x) => x.text), ['A']);
  const items = () => ['A', 'B'].map((x) => ({ id: find(x).id, raw: find(x).raw }));
  await call('POST', '/api/act', { items: items(), action: 'wf' });
  await call('POST', '/api/act', { items: items(), action: 'start', value: '2026-12-16', join: true });
  assert.equal((await call('GET', '/api/view')).body.sections.length, 0);
  await call('POST', '/api/undo', {});
  assert.equal(await file('a.md'), before);
});

test('a day joins only the step that made the task wait', async () => {
  const { act, call, file } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now\n' }, { settings: asking });
  await act('A', 'wf');
  await act('B', 'priority', '1');
  await act('A', 'start', '2026-12-18', { join: true });
  await call('POST', '/api/undo', {});
  assert.equal(await file('a.md'), '- [ ] A #now #wf\n- [ ] B #now ⏫\n'.replace('⏫', (await file('a.md')).match(/B #now (\S+)/)[1]));
});

test('w on a task that asks again takes the day off, so it waits on; undo brings both back', async () => {
  const { act, call, file } = await setup({ 'a.md': '- [ ] A #wf 🛫 2026-12-14\n' }, { settings: asking });
  const sections = async () => (await call('GET', '/api/view')).body.sections.map((s) => [s.id, s.tasks[0].ask]);
  assert.deepEqual(await sections(), [['today', true]]);
  assert.equal((await act('A', 'keep')).status, 200);
  assert.equal(await file('a.md'), '- [ ] A #wf\n');
  assert.deepEqual(await sections(), [['waiting', false]]);
  await act('A', 'start', '2026-12-20', { join: true });
  assert.deepEqual(await sections(), []);
  const undone = await call('POST', '/api/undo', {});
  assert.equal(await file('a.md'), '- [ ] A #wf 🛫 2026-12-14\n');
  assert.deepEqual(undone.body.touched.map((x) => x.text), ['A']);
});

test('a task that starts to wait after its start date came does not ask at once', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now 🛫 2026-12-14\n- [ ] B #now 🛫 2026-12-01\n- [ ] C #now 🛫 2026-12-20\n' }, { settings: asking });
  for (const x of ['A', 'B', 'C']) await act(x, 'wf');
  assert.equal(await file('a.md'), '- [ ] A #now #wf\n- [ ] B #now #wf 🛫 2026-12-01\n- [ ] C #now #wf 🛫 2026-12-20\n');
});

test('a task typed in one go is written as the keys would write it, in one step', async () => {
  const { act, call, file } = await setup({ 'Inbox.md': '- [ ] A #p/kitchen #agenda/mira\n- [ ] B\n' });
  const add = (text, set) => call('POST', '/api/capture', { text, set });
  const r = await add('Order the tiles', [{ kind: 'due', value: '2026-12-18' }, { kind: 'person', value: 'mira' }, { kind: 'project', value: 'kitchen' }, { kind: 'priority', value: '1' }]);
  assert.equal(r.status, 200);
  await act('B', 'priority', '1');
  await act('B', 'project', 'kitchen');
  await act('B', 'tags', ['#agenda/mira']);
  const lines = (await file('Inbox.md')).trim().split('\n');
  assert.equal(lines.at(-1), '- [ ] Order the tiles #agenda/mira #p/kitchen ⏫ ➕ 2026-12-15 📅 2026-12-18');
  assert.deepEqual([r.body.touched.text, r.body.touched.due, r.body.touched.agenda], ['Order the tiles', '2026-12-18', ['mira']]);
  for (let i = 0; i < 4; i += 1) await call('POST', '/api/undo', {});
  assert.equal(await file('Inbox.md'), '- [ ] A #p/kitchen #agenda/mira\n- [ ] B\n');
});

test('typed in one go: someone new only with create, nothing written otherwise', async () => {
  const { call, file } = await setup({ 'Inbox.md': '- [ ] A\n' });
  const add = (set) => call('POST', '/api/capture', { text: 'Ask Nina', set });
  assert.equal((await add([{ kind: 'person', value: 'nina' }])).status, 400);
  assert.equal((await add([{ kind: 'due', value: 'soon' }])).status, 400);
  assert.equal((await add([{ kind: 'colour', value: 'red' }])).status, 400);
  assert.equal(await file('Inbox.md'), '- [ ] A\n');
  assert.equal((await add([{ kind: 'person', value: 'nina', create: true }])).status, 200);
  assert.match(await file('Inbox.md'), /- \[ \] Ask Nina #agenda\/nina ➕/);
});

test('delete takes the line out of the note with where you stopped; undo puts both back in their place', async () => {
  const note = '# Home\n- [ ] A #now\n- [ ] B #now #doing ^b1\n\t- ⏸️ page 4\n- [ ] C #now\nText';
  const { call, act, file } = await setup({ 'a.md': note, '_org/tro-pins.md': '- [[a#^b1]]\n' });
  const pins = await file('_org/tro-pins.md');
  const r = await act('B', 'delete');
  assert.equal(r.status, 200);
  assert.equal(r.body.touched, null);
  assert.equal(r.body.active, null);
  assert.equal(await file('a.md'), '# Home\n- [ ] A #now\n- [ ] C #now\nText');
  const u = await call('POST', '/api/undo');
  assert.equal(await file('a.md'), note);
  assert.equal(await file('_org/tro-pins.md'), pins);
  assert.deepEqual(u.body.touched.map((t) => t.text), ['B']);
});

test('delete keeps what else is under the task, one level up, and says how much that is', async () => {
  const note = '- [ ] A #now\n\t- ⏸️ page 4\n\t- [ ] sub #now\n\t\t- detail\n\n\tmore on it\n- [ ] B #now';
  const { call, act, file, find } = await setup({ 'a.md': note });
  assert.equal((await call('GET', '/api/view')).body.sections.flatMap((s) => s.tasks).find((t) => t.text === 'A').under, 3);
  assert.equal(find('B').under, 0);
  const r = await act('A', 'delete');
  assert.equal(r.body.touched, null);
  assert.equal(await file('a.md'), '- [ ] sub #now\n\t- detail\n\nmore on it\n- [ ] B #now');
  await call('POST', '/api/undo');
  assert.equal(await file('a.md'), note);
});

test('delete of a repeating task leaves no next one', async () => {
  const { act, file } = await setup({ 'a.md': '- [ ] A #now 🔁 every week 📅 2026-12-15\n- [ ] B #now' });
  await act('A', 'delete');
  assert.equal(await file('a.md'), '- [ ] B #now');
});

test('delete of several tasks, a parent and its subtask among them: one undo, or none when one changed', async () => {
  const note = '- [ ] A #now\n  - [ ] B #now\n  - note\n- [ ] C #now\n- [ ] C #now\n- [ ] D #now';
  const { call, file, find } = await setup({ 'a.md': note });
  const at = (id, raw) => ({ id: `a.md:${id}`, raw });
  const items = [at(0, '- [ ] A #now'), at(1, '  - [ ] B #now'), at(3, '- [ ] C #now'), at(4, '- [ ] C #now')];
  assert.equal((await call('POST', '/api/act', { items, action: 'delete' })).status, 200);
  assert.equal(await file('a.md'), '- note\n- [ ] D #now');
  await call('POST', '/api/undo');
  assert.equal(await file('a.md'), note);
  const stale = await call('POST', '/api/act', { items: [{ id: find('D').id, raw: find('D').raw }, at(0, '- [ ] A, but older')], action: 'delete' });
  assert.equal(stale.status, 409);
  assert.equal(await file('a.md'), note);
});

test('undo of a delete finds the place again when the note changed above it, and keeps the end of the file', async () => {
  const { call, act, file } = await setup({ 'a.md': '- [ ] A #now\r\n- [ ] B #now\r\n- [ ] C #now' });
  await act('C', 'delete');
  assert.equal(await file('a.md'), '- [ ] A #now\r\n- [ ] B #now\r\n');
  await call('POST', '/api/undo');
  assert.equal(await file('a.md'), '- [ ] A #now\r\n- [ ] B #now\r\n- [ ] C #now');
  await act('B', 'delete');
  // Another change in the same note, not one of undo's.
  const { root, vault } = call.on;
  await writeFile(join(root, 'a.md'), 'New\r\nlines\r\n- [ ] A #now\r\n- [ ] C #now');
  await vault.refresh('a.md');
  await call('POST', '/api/undo');
  assert.equal(await file('a.md'), 'New\r\nlines\r\n- [ ] A #now\r\n- [ ] B #now\r\n- [ ] C #now');
});

test('a new task takes the start date and the repeat rule that were typed with it', async () => {
  const { call, file } = await setup({ 'a.md': '- [ ] A #now' });
  const add = (set) => call('POST', '/api/capture', { text: 'Water the plants', set });
  assert.equal((await add([{ kind: 'repeat', value: 'every week' }, { kind: 'due', value: '2026-12-18' }, { kind: 'start', value: '2026-12-17' }])).status, 200);
  assert.match(await file('Inbox.md'), /- \[ \] Water the plants ➕ \S+ 🔁 every week 📅 2026-12-18 🛫 2026-12-17/);
  assert.equal((await add([{ kind: 'repeat', value: 'sometimes' }])).status, 400);
  assert.equal((await add([{ kind: 'start', value: 'soon' }])).status, 400);
});

test('a task on hold comes along with the view after a change, wherever it belongs now', async () => {
  const { call, find, file, act } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now\n- [ ] C #now', 'b.md': '- [ ] D #now' });
  const b = find('B');
  const held = [{ id: b.id, raw: b.raw }];
  const r = await act('B', 'start', '2027-01-04', { filter: { held } });
  assert.deepEqual(r.body.sections.flatMap((s) => s.tasks.map((t) => t.text)), ['A', 'C', 'D']);
  assert.deepEqual(r.body.held.map((h) => [h.was, h.now.text, h.now.deferred]), [['a.md:1', 'B', true]]);
  const [{ now }] = r.body.held;
  const again = (filter) => call('POST', '/api/view', { view: 'focus', filter });
  const h = [{ id: now.id, raw: now.raw }];
  assert.equal((await again({ held: h })).body.held[0].now.raw, now.raw);
  assert.equal((await again({})).body.held, undefined);
  // Undone, it is the same task still.
  const u = await call('POST', '/api/undo', { filter: { held: h } });
  assert.equal(u.body.held[0].now.raw, b.raw);
  assert.match(await file('a.md'), /- \[ \] B #now\n/);
});

test('a task on hold is followed in its note: lines before it, another date, another title, and its end', async () => {
  const { call, find } = await setup({ 'a.md': '- [ ] A #now\n- [ ] B #now 🛫 2027-01-04', 'b.md': '- [ ] B #now' });
  const b = find('B');
  const held = [{ id: 'a.md:1', raw: '- [ ] B #now 🛫 2027-01-04' }];
  assert.ok(b);
  const write = async (text) => { await writeFile(join(call.on.root, 'a.md'), text); await call.on.vault.rescan(); };
  const get = async () => (await call('POST', '/api/view', { filter: { held } })).body.held[0].now;
  await write('# New\n\n- [ ] A #now\n- [ ] B #now 🛫 2027-01-04');
  assert.equal((await get()).id, 'a.md:3');
  await write('- [ ] A #now\n- [ ] B #now 🛫 2027-02-01');
  assert.equal((await get()).start, '2027-02-01');
  await write('- [ ] A #now\n- [ ] Something else #now');
  assert.equal(await get(), null, 'another task on that line is not it');
  await write('- [ ] A #now\n- [x] B #now 🛫 2027-01-04');
  assert.equal(await get(), null);
});

test('the daily review counts the top 3 of all areas', async () => {
  const { call } = await setup({ 'a.md': '- [ ] A #now #top3 #a/home\n- [ ] B #now #top3 #a/work\n- [x] C #now #top3 ✅ 2026-12-15\n- [ ] D #now' });
  assert.equal((await call('GET', '/api/view', undefined, { view: 'daily' })).body.counts.top3, 2);
  assert.equal((await call('GET', '/api/view', undefined, { view: 'daily', area: 'home' })).body.counts.top3, 2);
});

test('undo of several tasks, one of them changed since: none goes back, it says where, and the step stays', async () => {
  const { call, find, file } = await setup({ 'a.md': '- [ ] A #now\n', 'Areas/b.md': '- [ ] B #now\n' });
  const { root } = call.on;
  await call('POST', '/api/act', { items: ['A', 'B'].map((x) => ({ id: find(x).id, raw: find(x).raw })), action: 'done' });
  const done = await file('Areas/b.md');
  await writeFile(join(root, 'Areas/b.md'), done.replace('B', 'B, and more'));
  const r = await call('POST', '/api/undo');
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'Nothing was undone: the note “b” was changed in the same place since. ⌘Z again skips this step.');
  assert.equal(await file('a.md'), `- [x] A #now ✅ ${today}\n`);
  assert.equal((await call('GET', '/api/view')).body.undo, true);
  await writeFile(join(root, 'Areas/b.md'), done);
  assert.equal((await call('POST', '/api/undo')).status, 200);
  assert.deepEqual([await file('a.md'), await file('Areas/b.md')], ['- [ ] A #now\n', '- [ ] B #now\n']);
});

const blocked = (note) => `Nothing was undone: the note “${note}” was changed in the same place since. ⌘Z again skips this step.`;

test('undo again on a step that is still blocked skips it and undoes the one before', async () => {
  const { call, act, file } = await setup({ 'a.md': '- [ ] A #now\n', 'b.md': '- [ ] B #now\n' });
  await act('A', 'tier', 'next');
  await act('B', 'tier', 'next');
  await writeFile(join(call.on.root, 'b.md'), '- [ ] B, and more #next\n');
  const r = await call('POST', '/api/undo');
  assert.deepEqual([r.status, r.body.error], [409, blocked('b')]);
  assert.equal(await file('a.md'), '- [ ] A #next\n');
  const next = await call('POST', '/api/undo');
  assert.deepEqual([next.status, next.body.undo], [200, false]);
  assert.deepEqual([await file('a.md'), await file('b.md')], ['- [ ] A #now\n', '- [ ] B, and more #next\n']);
});

test('two blocked steps: each is said once, and after the last there is nothing to undo', async () => {
  const { call, act, file } = await setup({ 'a.md': '- [ ] A #now\n', 'b.md': '- [ ] B #now\n' });
  await act('A', 'tier', 'next');
  await act('B', 'tier', 'next');
  for (const x of ['a', 'b']) await writeFile(join(call.on.root, `${x}.md`), `- [ ] ${x}, and more #next\n`);
  const said = [];
  for (let i = 0; i < 4; i += 1) said.push((await call('POST', '/api/undo')).body.error);
  assert.deepEqual(said, [blocked('b'), blocked('a'), 'That step was skipped. There is nothing else to undo.', 'Nothing to undo.']);
  assert.equal((await call('GET', '/api/view')).body.undo, false);
  assert.deepEqual([await file('a.md'), await file('b.md')], ['- [ ] a, and more #next\n', '- [ ] b, and more #next\n']);
});

test('a new action after a blocked undo: the first undo is about that one, and the blocked step is said anew', async () => {
  const { call, act, file } = await setup({ 'a.md': '- [ ] A #now\n', 'b.md': '- [ ] B #now\n', 'c.md': '- [ ] C #now\n' });
  await act('A', 'tier', 'next');
  await act('B', 'tier', 'next');
  await writeFile(join(call.on.root, 'b.md'), '- [ ] B, and more #next\n');
  assert.equal((await call('POST', '/api/undo')).body.error, blocked('b'));
  await act('C', 'tier', 'next');
  assert.equal((await call('POST', '/api/undo')).status, 200);
  assert.equal(await file('c.md'), '- [ ] C #now\n');
  assert.equal((await call('POST', '/api/undo')).body.error, blocked('b'));
  assert.equal(await file('a.md'), '- [ ] A #next\n');
});

test('undo in a note that can\'t be written says so, and the step stays', async () => {
  const { call, act, file } = await setup({ 'a.md': '- [ ] A #now\n' });
  const path = join(call.on.root, 'a.md');
  await act('A', 'tier', 'next');
  await chmod(path, 0o444);
  const r = await call('POST', '/api/undo');
  assert.deepEqual([r.status, r.body.error], [500, 'Nothing was undone: the note “a” can’t be written. You can try again.']);
  assert.equal((await call('POST', '/api/undo')).body.error, r.body.error);
  await chmod(path, 0o644);
  assert.equal((await call('POST', '/api/undo')).status, 200);
  assert.equal(await file('a.md'), '- [ ] A #now\n');
});

test('an action whose second note can\'t be written has changed nothing', async () => {
  const note = '- [ ] A ^a1\n- [ ] B';
  const pinned = '---\ndoNotTrackTasks: true\n---\n- [[Inbox#^a1]]\n';
  const { call, act, file, find } = await setup({ 'Inbox.md': note, 'pins.md': pinned, 'c.md': '- [ ] C #doing', [STATE]: '---\ntro-last-process: "2026-12-01"\n---\n' }, { pinsFile: 'pins.md' });
  const { root } = call.on;
  const fails = async (path, run) => {
    await chmod(join(root, path), 0o444);
    await assert.rejects(run, { code: 'EACCES' });
    await chmod(join(root, path), 0o644);
    assert.deepEqual([await file('Inbox.md'), await file('pins.md')], [note, pinned]);
    assert.equal((await call('GET', '/api/view')).body.undo, false);
  };
  await fails(STATE, () => act('B', 'tier', 'now'));
  await fails(STATE, () => act('A', 'delete'));
  await fails('pins.md', () => act('A', 'done'));
  await fails('pins.md', () => act('B', 'pin'));
  await fails('c.md', () => act('B', 'activate'));
  await fails('c.md', () => call('POST', '/api/capture', { text: 'D', activate: true }));
  assert.equal(find('B').raw, '- [ ] B');
});

test('an action that stays half done says in which note', async () => {
  const { call, act } = await setup({ 'Inbox.md': '- [ ] A', [STATE]: '---\ntro-last-process: "2026-12-01"\n---\n' });
  await chmod(join(call.on.root, STATE), 0o444);
  call.on.vault.undo = () => Promise.reject(new Error('no'));
  const r = await act('A', 'tier', 'now');
  assert.deepEqual([r.status, r.body.error], [500, 'This was done only in part, and that could not be taken back. Please look at the note “Inbox”.']);
});

test('a note that came since the last look is written into, not taken for missing', async () => {
  const { call, act, file } = await setup({ 'Inbox.md': '- [ ] A\n- [ ] B' }, { pinsFile: 'pins.md' });
  const { root } = call.on;
  await mkdir(join(root, '_org'), { recursive: true });
  await writeFile(join(root, STATE), '---\ntro-last-process: "2026-12-01"\n---\nmine\n');
  await writeFile(join(root, 'pins.md'), 'My pins\n');
  await act('A', 'tier', 'now');
  assert.equal(await file(STATE), `---\ntro-last-process: "${today}"\n---\nmine\n`);
  await act('B', 'pin');
  assert.equal(await file('pins.md'), 'My pins\n- [[Inbox#^tro-id1]]\n');
});
