// Back at the desk (POST /api/presence): what the floater says after a longer break.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openSettings } from '../../server/settings.js';
import { setup } from './night.js';

const MIN = 60_000;
async function desk(notes, { on = true, github = null } = {}) {
  const clock = { now: 1e12 };
  const s = await setup({ 'a.md': notes }, { more: async (root) => ({ now: () => clock.now, settings: await openSettings(join(root, '.state/settings.json')), github }) });
  if (on) assert.equal((await s.post('/api/settings', { desk: { back: true } })).status, 200);
  const away = (minutes, idle = 0) => async () => {
    await s.post('/api/presence', { away: true, idle });
    clock.now += minutes * MIN;
    return (await s.post('/api/presence', { away: false, idle: 1 })).body.back;
  };
  return { ...s, clock, away };
}
const NOTES = '- [ ] Write the offer for acme #now #doing\n  - ⏸️ the prices of page 2\n- [ ] Call Leo #now\n';

test('after 15 minutes the floater says where one stopped, after 14 nothing', async () => {
  const { away } = await desk(NOTES);
  assert.equal(await away(14)(), null);
  assert.deepEqual(await away(15)(), { text: 'Write the offer for acme', where: 'the prices of page 2', step: false });
  assert.equal((await away(0)()), null);
});

test('the minutes without input before the Mac noticed count', async () => {
  const { away } = await desk(NOTES);
  assert.equal(await away(9, 300)(), null);
  assert.ok(await away(10, 300)());
});

test('the first small step, too', async () => {
  const { away } = await desk('- [ ] Sort the photos #now #doing\n  - 👣 open the box\n');
  assert.deepEqual(await away(60)(), { text: 'Sort the photos', where: 'open the box', step: true });
});

test('without a task under way it is the one that was paused last, as long as it is open', async () => {
  const s = await desk(NOTES);
  await s.act('Write the offer', 'pause');
  assert.equal((await s.away(20)()).text, 'Write the offer for acme');
  await s.act('Write the offer', 'done');
  assert.equal(await s.away(20)(), null);
});

test('nothing when there is neither a line nor a step, when it is off, or while nothing is known', async () => {
  assert.equal(await (await desk('- [ ] Call Leo #now #doing\n')).away(60)(), null);
  assert.equal(await (await desk(NOTES, { on: false, github: { on: () => true, presence() {}, back: () => null, news: () => null, refs: () => [], noAccount: () => false } })).away(60)(), null);
  const s = await desk(NOTES);
  assert.equal((await s.post('/api/presence', { away: false })).body.back, null);
});

test('the Mac app watches for it with GitHub off, and only when it is on', async () => {
  assert.equal((await (await desk(NOTES, { on: false })).view()).presence, false);
  assert.equal((await (await desk(NOTES)).view()).presence, true);
});

test('GitHub still hears of it', async () => {
  const heard = [];
  const { away } = await desk(NOTES, { github: { on: () => true, presence: (x) => heard.push(x), back: () => null, news: () => null, refs: () => [], noAccount: () => false } });
  await away(1)();
  assert.deepEqual(heard, [true, false]);
});
