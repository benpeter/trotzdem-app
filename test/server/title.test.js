import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTitler, TITLE_MODEL } from '../../server/title.js';

const chat = [{ role: 'user', content: 'In #ops:\nLena: the backup failed' }];

// A model that answers with the last message's text; it counts its loads and disposals.
function fakeModel({ loadMs = 0, failLoads = 0, failReply = false } = {}) {
  const log = { loads: 0, disposed: 0, specs: [] };
  const load = async (spec) => {
    log.loads += 1;
    log.specs.push(spec);
    if (loadMs) await sleep(loadMs);
    if (failLoads-- > 0) throw new Error('fetch failed');
    return {
      reply: async (messages) => {
        if (failReply) throw new Error('out of memory');
        return `Look into: ${messages.at(-1).content}`;
      },
      dispose: async () => { log.disposed += 1; },
    };
  };
  return { load, log };
}

test('the model loads once, on first use, and writes the replies', async () => {
  const { load, log } = fakeModel({ loadMs: 10 });
  const titler = createTitler({ load });
  assert.equal(log.loads, 0);
  const [a, b] = await Promise.all([titler.reply(chat), titler.reply(chat)]);
  assert.equal(a, 'Look into: In #ops:\nLena: the backup failed');
  assert.equal(b, a);
  assert.equal(log.loads, 1);
  assert.deepEqual(log.specs, [TITLE_MODEL]);
});

test('a model still loading gives no reply in time, and replies once it is there', async () => {
  const { load, log } = fakeModel({ loadMs: 80 });
  const titler = createTitler({ load, waitMs: 20 });
  assert.equal(await titler.reply(chat), null);
  await sleep(100);
  assert.match(await titler.reply(chat), /^Look into/);
  assert.equal(log.loads, 1);
});

test('a load that fails gives no reply and is tried again next time', async () => {
  const { load, log } = fakeModel({ failLoads: 1 });
  const titler = createTitler({ load });
  assert.equal(await titler.reply(chat), null);
  assert.match(await titler.reply(chat), /^Look into/);
  assert.equal(log.loads, 2);
});

test('a reply that fails is no reply; the model stays', async () => {
  const { load, log } = fakeModel({ failReply: true });
  const titler = createTitler({ load });
  assert.equal(await titler.reply(chat), null);
  assert.equal(await titler.reply(chat), null);
  assert.equal(log.loads, 1);
});

test('unused for a while, the model is let go, and loaded again when needed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // The clock moves only here; what it sets off has run by the next turn.
  const pass = (ms) => { t.mock.timers.tick(ms); return new Promise((resolve) => { setImmediate(resolve); }); };
  const { load, log } = fakeModel();
  const titler = createTitler({ load, idleMs: 30 });
  await titler.reply(chat);
  await pass(10);
  await titler.reply(chat);
  await pass(29);
  assert.equal(log.disposed, 0);
  await pass(1);
  assert.equal(log.disposed, 1);
  assert.match(await titler.reply(chat), /^Look into/);
  assert.equal(log.loads, 2);
});
