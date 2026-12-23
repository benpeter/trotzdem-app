import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHarvester, remindersBridge } from '../../server/reminders.js';
import { createApi } from '../../server/api.js';
import { openSettings } from '../../server/settings.js';
import { Vault } from '../../server/vault.js';
import { browse, questionOf, shown } from '../../web/choice.js';

const today = '2026-12-17';
const LISTS = [{ id: 'L1', title: 'Inbox', default: true }, { id: 'L2', title: 'Shopping', default: false }];

// A Reminders list in memory: what is completed or deleted is gone from the next read.
function setup({ items = [], settings = { enabled: true, list: 'L1', after: 'complete' }, fail = {} } = {}) {
  const calls = [];
  const gone = new Set();
  const appended = [];
  const bridge = {
    lists: async () => {
      if (fail.lists) throw new Error(fail.lists);
      return LISTS;
    },
    items: async (list) => {
      calls.push(['items', list]);
      if (fail.items) throw new Error(fail.items);
      return items.filter((r) => !gone.has(r.id));
    },
    complete: async (ids) => {
      calls.push(['complete', ids]);
      if (fail.finish?.length) throw new Error(fail.finish.shift());
      ids.forEach((id) => gone.add(id));
    },
    remove: async (ids) => {
      calls.push(['delete', ids]);
      ids.forEach((id) => gone.add(id));
    },
  };
  const harvester = createHarvester({
    bridge, settings: () => settings, append: async (lines) => { appended.push(...lines); }, today: () => today,
  });
  return { harvester, calls, appended };
}

const r1 = { id: 'r1', title: 'Call the plumber', created: '2026-12-16' };
const r2 = { id: 'r2', title: 'Buy milk', due: '2026-12-18', created: '2026-12-17' };
const r3 = { id: 'r3', title: 'Water the plants', recurring: true, created: '2026-12-01' };

test('off: Reminders is not read', async () => {
  const { harvester, calls, appended } = setup({ items: [r1], settings: { enabled: false, list: 'L1', after: 'complete' } });
  assert.deepEqual(await harvester.harvest(), { added: 0, skipped: 0 });
  assert.deepEqual(calls, []);
  assert.deepEqual(appended, []);
});

test('on: the open reminders of the list go to the inbox, then they are completed in Reminders', async () => {
  const { harvester, calls, appended } = setup({ items: [r1, r2] });
  assert.deepEqual(await harvester.harvest(), { added: 2, skipped: 0 });
  assert.deepEqual(appended, ['- [ ] Call the plumber ➕ 2026-12-16', '- [ ] Buy milk ➕ 2026-12-17 📅 2026-12-18']);
  assert.deepEqual(calls, [['items', 'L1'], ['complete', ['r1', 'r2']]]);
  assert.deepEqual(await harvester.harvest(), { added: 0, skipped: 0 });
  assert.equal(appended.length, 2);
});

test('or deleted, as the settings say', async () => {
  const { harvester, calls } = setup({ items: [r1], settings: { enabled: true, list: 'L2', after: 'delete' } });
  await harvester.harvest();
  assert.deepEqual(calls, [['items', 'L2'], ['delete', ['r1']]]);
});

test('on but no list chosen yet: nothing is harvested, so turning it on empties no list by surprise', async () => {
  const { harvester, calls } = setup({ items: [r1], settings: { enabled: true, list: null, after: 'complete' } });
  assert.deepEqual(await harvester.harvest(), { added: 0, skipped: 0 });
  assert.deepEqual(calls, []);
});

test('repeating reminders stay in Reminders: completing one would bring the next right back', async () => {
  const { harvester, calls, appended } = setup({ items: [r1, r3] });
  assert.deepEqual(await harvester.harvest(), { added: 1, skipped: 1 });
  assert.deepEqual(appended, ['- [ ] Call the plumber ➕ 2026-12-16']);
  assert.deepEqual(calls, [['items', 'L1'], ['complete', ['r1']]]);
});

test('harvests do not overlap: one asked for while one runs gets its result', async () => {
  const { harvester, calls, appended } = setup({ items: [r1] });
  const [a, b] = await Promise.all([harvester.harvest(), harvester.harvest()]);
  assert.deepEqual(a, { added: 1, skipped: 0 });
  assert.deepEqual(b, a);
  assert.equal(calls.filter(([k]) => k === 'items').length, 1);
  assert.equal(appended.length, 1);
});

test('a reminder that could not be completed is not added again; completing it is tried again', async () => {
  const { harvester, calls, appended } = setup({ items: [r1], fail: { finish: ['Reminders is busy'] } });
  assert.deepEqual(await harvester.harvest(), { added: 1, skipped: 0, error: 'Reminders is busy' });
  assert.deepEqual(await harvester.harvest(), { added: 0, skipped: 0 });
  assert.equal(appended.length, 1);
  assert.deepEqual(calls.filter(([k]) => k === 'complete'), [['complete', ['r1']], ['complete', ['r1']]]);
});

test('without access to Reminders nothing is written and the reason is given', async () => {
  const { harvester, appended } = setup({ items: [r1], fail: { items: 'TRO may not use Reminders' } });
  assert.deepEqual(await harvester.harvest(), { added: 0, skipped: 0, error: 'TRO may not use Reminders' });
  assert.deepEqual(appended, []);
});

test('info: the lists once the harvest is on, or why there are none', async () => {
  assert.deepEqual(await setup({ settings: { enabled: false, list: null, after: 'complete' } }).harvester.info(), { available: true, lists: null, error: null });
  assert.deepEqual(await setup().harvester.info(), { available: true, lists: LISTS, error: null });
  const denied = setup({ fail: { lists: 'TRO may not use Reminders' } });
  assert.deepEqual(await denied.harvester.info(), { available: true, lists: null, error: 'TRO may not use Reminders' });
});

test('the bridge runs the helper with the command and reads its JSON; the helper\'s message is the error', async () => {
  const helper = join(await mkdtemp(join(tmpdir(), 'tro-reminders-')), 'tro-reminders');
  await writeFile(helper, [
    '#!/bin/sh',
    'if [ "$1" = lists ]; then echo "TRO may not use Reminders" >&2; exit 2; fi',
    'printf \'{"args":"%s"}\' "$*"',
  ].join('\n'), { mode: 0o755 });
  const bridge = remindersBridge(helper);
  assert.deepEqual(await bridge.items('L1'), { args: 'items L1' });
  assert.deepEqual(await bridge.complete(['a', 'b']), { args: 'complete a b' });
  assert.deepEqual(await bridge.remove(['a']), { args: 'delete a' });
  assert.deepEqual(await bridge.all('T1'), { args: 'all T1' });
  assert.deepEqual(await bridge.createList('Top 3'), { args: 'create-list Top 3' });
  assert.deepEqual(await bridge.deleteList('T1'), { args: 'delete-list T1' });
  assert.deepEqual(await bridge.add('T1', 'Call Leo', 'tro://task/tro-1'), { args: 'add T1 Call Leo tro://task/tro-1' });
  assert.deepEqual(await bridge.rename('r1', 'Call Mira'), { args: 'rename r1 Call Mira' });
  await assert.rejects(bridge.lists(), /^Error: TRO may not use Reminders$/);
});

// The gateway with Reminders in memory: lists by id, each with its open reminders, and what was done to them.
async function gateway({ saved = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tro-lists-'));
  await writeFile(join(dir, 'a.md'), '- [ ] A #now\n');
  if (saved) await writeFile(join(dir, '.settings.json'), JSON.stringify(saved));
  const r = (id, more) => ({ id, title: `Reminder ${id}`, created: '2026-12-16', ...more });
  const lists = { L1: [r('a1')], L2: [r('b1'), r('b2'), r('b3', { recurring: true })], L3: [r('c1')], L4: [] };
  const titles = { L1: 'Inbox', L2: 'Shopping', L3: 'Shared with Mira', L4: 'Empty' };
  const taken = [];
  const said = [];
  const broken = {};
  const take = (how) => async (ids) => { for (const id of ids) { taken.push(`${how} ${id}`); for (const k of Object.keys(lists)) lists[k] = lists[k].filter((x) => x.id !== id); } };
  const bridge = {
    lists: async () => Object.entries(titles).map(([id, title]) => ({ id, title, default: id === 'L2', icloud: true })),
    items: async (id) => { if (!lists[id]) throw new Error('there is no such list'); return lists[id]; },
    complete: take('complete'), remove: take('delete'),
    reopen: async (ids) => {
      if (broken.reopen) throw new Error('Reminders is busy');
      for (const id of ids) { taken.push(`reopen ${id}`); lists[{ a: 'L1', b: 'L2', c: 'L3', d: 'L4' }[id[0]]].push(r(id)); }
    },
  };
  const vault = new Vault(dir);
  await vault.load();
  const settings = await openSettings(join(dir, '.settings.json'));
  const reminders = createHarvester({ bridge, settings: () => settings.get().reminders, append: (lines) => vault.append('Inbox.md', lines), today: () => today, log: (x) => said.push(x), warn: (x) => said.push(x) });
  const api = createApi({ vault, settings, reminders, today: () => today, inbox: 'Inbox.md', pinsFile: 'pins.md' });
  const call = async (method, path, body = null, query = {}) => {
    const answer = await api.handle({ method, path, query, body });
    await reminders.idle();
    return answer;
  };
  return { broken, call, post: (path, body) => call('POST', path, body), taken, said, lists, settings, vault, minute: () => reminders.harvest('every minute'), now: async () => (await call('GET', '/api/settings')).body };
}

test('looking through the lists takes nothing, not as the page does it nor as it did', async () => {
  const s = await gateway();
  await s.post('/api/settings', { reminders: { enabled: true } });
  // As up to 1.2: each step a setting.
  for (const list of ['L2', 'L3', 'L4', 'L1']) assert.equal((await s.post('/api/settings', { reminders: { list } })).status, 400);
  // As now: the page only looks.
  let choice = null;
  const seen = [];
  for (let i = 0; i < 9; i += 1) {
    const g = await s.now();
    choice = browse(choice, 'list', g, 1);
    seen.push(shown(choice, g).list);
    await s.minute();
    await s.post('/api/reminders/harvest', {});
  }
  assert.deepEqual(seen.slice(0, 5), ['L2', 'L3', 'L4', 'L1', 'L2'], 'from the list new reminders go to');
  // Asking what is in one is looking too.
  assert.deepEqual((await s.call('GET', '/api/reminders/list', null, { id: 'L2' })).body, { id: 'L2', title: 'Shopping', open: 2, repeating: 1 });
  await s.minute();
  assert.deepEqual([s.taken, (await s.now()).settings.reminders.list], [[], null]);
  assert.equal(s.vault.tasks().length, 1);
});

test('a confirmed list is taken, that one only, and stays the list', async () => {
  const s = await gateway();
  await s.post('/api/settings', { reminders: { enabled: true } });
  const { status, body } = await s.post('/api/reminders/confirm', { list: 'L2', after: 'complete', open: 2 });
  assert.equal(status, 200);
  assert.deepEqual([body.harvested, body.settings.reminders.list], [{ added: 2, skipped: 1 }, 'L2']);
  assert.deepEqual(s.taken, ['complete b1', 'complete b2']);
  s.lists.L2.push({ id: 'b9', title: 'Later' });
  await s.minute();
  assert.deepEqual(s.taken.slice(2), ['complete b9']);
});

test('what was asked is what happens: more reminders by now ask again, and an unknown list is none', async () => {
  const s = await gateway();
  assert.equal((await s.post('/api/reminders/confirm', { list: 'L2', after: 'complete', open: 2 })).status, 400, 'the switch is off');
  await s.post('/api/settings', { reminders: { enabled: true } });
  s.lists.L2.push({ id: 'b9', title: 'Later' });
  assert.equal((await s.post('/api/reminders/confirm', { list: 'L2', after: 'complete', open: 2 })).status, 409);
  assert.equal((await s.post('/api/reminders/confirm', { list: 'L9', after: 'complete', open: 0 })).status, 404);
  assert.equal((await s.call('GET', '/api/reminders/list', null, { id: 'L9' })).status, 404);
  for (const bad of [{ list: 'L2', open: 3 }, { list: 'L2', after: 'burn', open: 3 }, { list: 'L2', after: 'complete' }]) assert.equal((await s.post('/api/reminders/confirm', bad)).status, 400);
  assert.deepEqual([s.taken, (await s.now()).settings.reminders.list], [[], null]);
});

test('deleting them needs a confirmation too, completing them again does not', async () => {
  const s = await gateway({ saved: { reminders: { enabled: true, list: 'L4', after: 'complete' } } });
  assert.equal((await s.post('/api/settings', { reminders: { after: 'delete' } })).status, 400);
  assert.equal((await s.now()).settings.reminders.after, 'complete');
  assert.equal((await s.post('/api/reminders/confirm', { list: 'L4', after: 'delete', open: 0 })).status, 200);
  s.lists.L4 = [{ id: 'd1', title: 'Later' }];
  await s.minute();
  assert.deepEqual(s.taken, ['delete d1']);
  assert.equal((await s.post('/api/settings', { reminders: { after: 'complete' } })).status, 200);
});

test('a list from before the update goes on; turned off and on, it has to be confirmed again', async () => {
  const s = await gateway({ saved: { reminders: { enabled: true, list: 'L1', after: 'complete' } } });
  await s.minute();
  assert.deepEqual(s.taken, ['complete a1']);
  s.lists.L1 = [{ id: 'a2', title: 'Later' }];
  await s.post('/api/settings', { reminders: { enabled: false } });
  await s.post('/api/settings', { reminders: { enabled: true } });
  await s.minute();
  assert.deepEqual([s.taken.length, (await s.now()).settings.reminders.list], [1, null]);
  // One that was only looked at with the old settings page, then turned off.
  const old = await gateway({ saved: { reminders: { enabled: false, list: 'L3', after: 'delete' } } });
  await old.post('/api/settings', { reminders: { enabled: true } });
  await old.minute();
  assert.deepEqual(old.taken, []);
});

test('no setting starts a harvest', async () => {
  const s = await gateway({ saved: { reminders: { enabled: true, list: 'L2', after: 'complete' } } });
  for (const patch of [
    { suggest: { bars: { area: 0.4 } } }, { github: { every: 15 } }, { meetings: { before: 5 } }, { areas: { 'Areas/Home': 'home' } }, { waiting: { since: null } },
    { reminders: { after: 'complete' } }, { reminders: { enabled: true } }, { reminders: { list: 'L2' } }, {},
  ]) assert.equal((await s.post('/api/settings', patch)).status, 200, JSON.stringify(patch));
  assert.deepEqual(s.taken, []);
});

test('each harvest is logged with its number and why, never a title', async () => {
  const s = await gateway({ saved: { reminders: { enabled: true, list: 'L2', after: 'complete' } } });
  await s.post('/api/reminders/harvest', {});
  s.lists.L2.push({ id: 'b9', title: 'Later' });
  await s.minute();
  await s.minute();
  await s.post('/api/reminders/confirm', { list: 'L1', after: 'delete', open: 1 });
  assert.deepEqual(s.said, [
    'reminders, window opened: 2 to the inbox and completed there, 1 repeating left', 'reminders, every minute: 1 to the inbox and completed there, 1 repeating left',
    'reminders, list confirmed: 1 to the inbox and deleted there',
  ]);
});

test('the question names the list, how many it takes and what becomes of them', () => {
  const q = (more) => questionOf({ title: 'Shopping', open: 5, repeating: 0, after: 'complete', ...more });
  assert.equal(q(), 'Move the 5 open reminders of “Shopping” to your inbox and complete them there? New ones follow every minute.');
  assert.equal(q({ open: 1, after: 'delete' }), 'Move the open reminder of “Shopping” to your inbox and delete it in Reminders? New ones follow every minute.');
  assert.equal(q({ open: 0 }), 'Move every new reminder of “Shopping” to your inbox and complete it there? It has no open ones now.');
  assert.match(q({ repeating: 2 }), / 2 repeating ones stay\.$/);
  assert.match(q({ repeating: 1 }), / A repeating one stays\.$/);
});

test('looking: back at the list that is confirmed there is nothing to confirm', () => {
  const g = (list, after = 'complete') => ({ settings: { reminders: { list, after } }, reminders: { lists: [{ id: 'L1' }, { id: 'L2', default: true }, { id: 'L3' }] } });
  assert.equal(browse(null, 'list', g(null), -1).list, 'L2');
  assert.equal(browse(null, 'list', g('L3'), 1).list, 'L1');
  assert.equal(browse(browse(null, 'list', g('L3'), 1), 'list', g('L3'), -1), null);
  assert.deepEqual(browse(null, 'after', g('L1'), 1), { key: 'after', list: 'L1', after: 'delete' });
  assert.equal(browse(browse(null, 'after', g('L1'), 1), 'after', g('L1'), 1), null);
  assert.deepEqual(shown(null, g('L1')), { list: 'L1', after: 'complete' });
});

const inbox = (s) => s.vault.tasks().filter((t) => t.path === 'Inbox.md').length;
test('⌘Z after a list was confirmed: the tasks leave the inbox, the reminders are open again, and the list is the one before', async () => {
  const s = await gateway({ saved: { reminders: { enabled: true, list: 'L4', after: 'complete' } } });
  await s.post('/api/reminders/confirm', { list: 'L2', after: 'complete', open: 2 });
  assert.equal(inbox(s), 2);
  assert.equal((await s.post('/api/undo', {})).status, 200);
  assert.deepEqual([inbox(s), s.lists.L2.map((r) => r.id).sort(), (await s.now()).settings.reminders.list], [0, ['b1', 'b2', 'b3'], 'L4']);
  // Not taken again a minute later.
  await s.minute();
  assert.deepEqual([inbox(s), s.taken], [0, ['complete b1', 'complete b2', 'reopen b1', 'reopen b2']]);
});

test('⌘Z loses nothing: with Reminders refusing, the tasks stay; what was deleted there cannot come back, so its tasks stay too', async () => {
  const s = await gateway({ saved: { reminders: { enabled: true, list: null, after: 'complete' } } });
  await s.post('/api/reminders/confirm', { list: 'L2', after: 'complete', open: 2 });
  s.broken.reopen = true;
  assert.equal((await s.post('/api/undo', {})).status, 502);
  assert.equal(inbox(s), 2);
  s.broken.reopen = false;
  assert.equal((await s.post('/api/undo', {})).status, 200, 'and it can be tried again');
  assert.equal(inbox(s), 0);
  const { body } = await s.post('/api/reminders/confirm', { list: 'L1', after: 'delete', open: 1 });
  assert.equal(body.undo, false);
  assert.equal((await s.post('/api/undo', {})).status, 409);
  assert.equal(inbox(s), 1);
});

test('⌘Z leaves a list alone that was changed since, and what the minute brought in', async () => {
  const s = await gateway({ saved: { reminders: { enabled: true, list: null, after: 'complete' } } });
  assert.equal((await s.post('/api/reminders/confirm', { list: 'L2', after: 'complete', open: 2 })).body.undo, true);
  s.lists.L2.push({ id: 'b9', title: 'Later' });
  await s.minute();
  await s.post('/api/reminders/confirm', { list: 'L4', after: 'complete', open: 0 });
  await s.post('/api/undo', {});
  assert.deepEqual([inbox(s), (await s.now()).settings.reminders.list], [1, 'L4']);
});
