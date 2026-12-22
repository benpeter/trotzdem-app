import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHarvester, remindersBridge } from '../../server/reminders.js';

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
