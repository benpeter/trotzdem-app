import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { createHarvester } from '../../server/reminders.js';
import { openSettings } from '../../server/settings.js';
import { halfSaved } from './half-saved.js';

const today = '2026-12-15';

// Reminders in memory, as the helper shows it. fail: { command: [messages] }, one per call.
function fakeReminders({ icloud = true } = {}) {
  const lists = new Map([['L1', { title: 'Shopping', icloud: true, items: new Map() }]]);
  const fail = {};
  const calls = [];
  let n = 0;
  const step = (name) => {
    calls.push(name);
    if (fail[name]?.length) throw new Error(fail[name].shift());
  };
  const listOf = (id) => {
    if (!lists.has(id)) throw new Error(`there is no Reminders list ${id}`);
    return lists.get(id);
  };
  const add = (list, r) => {
    const id = `r${++n}`;
    listOf(list).items.set(id, { completed: false, url: null, ...r, id });
    return id;
  };
  const bridge = {
    lists: async () => { step('lists'); return [...lists].map(([id, l]) => ({ id, title: l.title, default: id === 'L1', icloud: l.icloud })); },
    items: async (list) => { step('items'); return [...listOf(list).items.values()].filter((r) => !r.completed); },
    all: async (list) => { step('all'); return [...listOf(list).items.values()].map((r) => ({ ...r })); },
    createList: async (title) => { step('createList'); lists.set('T1', { title, icloud, items: new Map() }); return { id: 'T1' }; },
    deleteList: async (list) => { step('deleteList'); if (listOf(list).items.size) throw new Error('not empty'); lists.delete(list); return { done: 1 }; },
    add: async (list, title, url) => { step('add'); return { id: add(list, { title, url }) }; },
    rename: async (id, title) => { step('rename'); for (const l of lists.values()) if (l.items.has(id)) l.items.get(id).title = title; return { done: 1 }; },
    remove: async (ids) => { step('remove'); for (const l of lists.values()) ids.forEach((id) => l.items.delete(id)); return { done: ids.length }; },
    complete: async () => { throw new Error('the top 3 never complete a reminder'); },
  };
  const top = () => [...(lists.get('T1')?.items.values() ?? [])];
  const named = (title) => top().find((r) => r.title === title);
  return { bridge, lists, fail, calls, add, top, titles: () => top().map((r) => r.title), tick: (title) => { named(title).completed = true; }, named };
}

const NOTE = `- [ ] Send the numbers to Priya #now #top3 📅 ${today}\n- [ ] Call Leo #now\n- [ ] Book the car #now #top3 📅 ${today}\n`;

async function setup(files = { 'a.md': NOTE }, { on = true, reminders = fakeReminders(), root = null } = {}) {
  const dir = root ?? await mkdtemp(join(tmpdir(), 'tro-top3-'));
  if (!root) {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(dir, path, '..'), { recursive: true });
      await writeFile(join(dir, path), text);
    }
  }
  const vault = new Vault(dir);
  await vault.load();
  const settings = await openSettings(join(dir, '.settings.json'));
  let n = 0;
  const api = createApi({
    vault, settings, today: () => today, inbox: 'Inbox.md', pinsFile: 'pins.md', newId: () => `tro-${root ? 'x' : 'n'}${++n}`, remindersBridge: reminders.bridge,
    reminders: createHarvester({ bridge: reminders.bridge, settings: () => settings.get().reminders, append: (lines) => vault.append('Inbox.md', lines), today: () => today }),
  });
  const call = (method, path, body = {}) => api.handle({ method, path, query: {}, body });
  const post = (path, body) => call('POST', path, body);
  const find = (text) => vault.allTasks().find((t) => t.description.startsWith(text));
  const act = async (text, action, value) => {
    const t = find(text);
    const r = await post('/api/act', { id: t.id, raw: t.raw, action, value });
    assert.equal(r.status, 200, r.body.error);
    return r;
  };
  if (on && !root) assert.equal((await post('/api/settings', { reminders: { top3: { enabled: true } } })).status, 200);
  return {
    ...reminders, dir, vault, settings, api, call, post, find, act, sync: () => api.top3.sync(), file: (p) => readFile(join(dir, p), 'utf8'),
    write: async (p, text) => { await writeFile(join(dir, p), text); await vault.refresh(p); },
  };
}

test('off: Reminders is not touched, and the tasks get no block ids', async () => {
  const s = await setup(undefined, { on: false });
  assert.deepEqual(await s.sync(), { done: 0 });
  assert.deepEqual(s.calls, []);
  assert.equal(await s.file('a.md'), NOTE);
});

test('on: a list of its own with the open top 3, titles as the app shows them, linked by block id', async () => {
  const s = await setup();
  assert.deepEqual(s.titles(), ['Send the numbers to Priya', 'Book the car']);
  assert.equal(s.lists.get('T1').title, 'Trotzdem Top 3');
  assert.equal(s.named('Book the car').url, 'tro://task/tro-n2?file=a.md');
  assert.match((await s.file('a.md')).split('\n')[2], / \^tro-n2$/);
  assert.deepEqual(s.settings.get().reminders.top3.items, { r1: 'tro://task/tro-n1?file=a.md', r2: 'tro://task/tro-n2?file=a.md' });
  assert.equal(s.lists.get('L1').items.size, 0);
  s.calls.length = 0;
  await s.sync();
  assert.deepEqual(s.calls, ['all']);
});

test('ticked in Reminders: done here like x, the reminder goes, and undo brings both back', async () => {
  const s = await setup({ 'a.md': `- [ ] Water the plants #now #top3 #doing 🔁 every week 📅 ${today}\n` });
  s.tick('Water the plants');
  assert.deepEqual(await s.sync(), { done: 1 });
  assert.equal(await s.file('a.md'), `- [ ] Water the plants #now 🔁 every week 📅 2026-12-22 ➕ ${today}\n- [x] Water the plants #now #top3 🔁 every week 📅 ${today} ✅ ${today} ^tro-n1\n`);
  assert.deepEqual(s.titles(), []);
  await s.post('/api/undo');
  assert.match(await s.file('a.md'), /^- \[ \] Water the plants #now #top3/);
  await s.sync();
  assert.deepEqual(s.top().map((r) => [r.title, r.completed]), [['Water the plants', false]]);
});

test('done, cancelled or off the top 3 here: its reminder goes', async () => {
  const s = await setup();
  await s.act('Send', 'done');
  await s.act('Book', 'top3');
  await s.sync();
  assert.deepEqual(s.titles(), []);
  await s.act('Call Leo', 'top3');
  await s.sync();
  assert.deepEqual(s.titles(), ['Call Leo']);
  await s.act('Call Leo', 'cancel');
  await s.sync();
  assert.deepEqual(s.titles(), []);
});

test('a new title here renames the reminder', async () => {
  const s = await setup();
  await s.act('Send', 'title', 'Send the numbers to Mira');
  await s.sync();
  assert.deepEqual(s.titles(), ['Send the numbers to Mira', 'Book the car']);
});

test('deleted or renamed on the phone: the notes stay as they are and the reminder is put right', async () => {
  const s = await setup();
  const before = await s.file('a.md');
  await s.bridge.remove([s.named('Book the car').id]);
  s.named('Send the numbers to Priya').title = 'Something else';
  await s.sync();
  assert.deepEqual(s.titles(), ['Send the numbers to Priya', 'Book the car']);
  assert.equal(await s.file('a.md'), before);
});

test('reminders you add to the list yourself stay alone, ticked ones too', async () => {
  const s = await setup();
  s.add('T1', { title: 'Milk' });
  s.add('T1', { title: 'Bread', completed: true });
  s.calls.length = 0;
  await s.sync();
  assert.deepEqual(s.calls, ['all']);
  await s.act('Send', 'done');
  await s.sync();
  assert.deepEqual(s.titles(), ['Book the car', 'Milk', 'Bread']);
});

test('both sides at once: done here and ticked there is done once; off the top 3 here and ticked there is done', async () => {
  const s = await setup();
  await s.act('Send', 'done');
  s.tick('Send the numbers to Priya');
  await s.act('Book', 'top3');
  s.tick('Book the car');
  assert.deepEqual(await s.sync(), { done: 1 });
  assert.equal((await s.file('a.md')).match(/✅/g).length, 2);
  assert.deepEqual(s.titles(), []);
});

test('retitled here and ticked there: done under the new title', async () => {
  const s = await setup();
  await s.act('Book', 'title', 'Book the van');
  s.tick('Book the car');
  await s.sync();
  assert.match(await s.file('a.md'), /- \[x\] Book the van/);
  assert.deepEqual(s.titles(), ['Send the numbers to Priya']);
});

test('done in the notes but the reminder could not be removed: the next round removes it, and undo in between holds', async () => {
  const s = await setup();
  s.tick('Book the car');
  s.fail.remove = ['Reminders is busy'];
  assert.deepEqual(await s.sync(), { done: 1, error: 'Reminders is busy' });
  assert.match(await s.file('a.md'), /- \[x\] Book the car/);
  await s.post('/api/undo');
  assert.deepEqual(await s.sync(), { done: 0 });
  assert.match(await s.file('a.md'), /- \[ \] Book the car/);
  assert.deepEqual(s.titles(), ['Send the numbers to Priya', 'Book the car']);
  assert.equal(s.named('Book the car').completed, false);
});

test('ticked, but the task cannot be written: it stays open and ticked, and the others go on', async () => {
  const s = await setup({ 'a.md': `- [ ] Odd #now #top3 🔁 every blue moon 📅 ${today}\n- [ ] Book the car #now #top3 📅 ${today}\n` });
  s.tick('Odd');
  s.tick('Book the car');
  const r = await s.sync();
  assert.equal(r.done, 1);
  assert.match(r.error, /repeat rule/);
  assert.match(await s.file('a.md'), /- \[ \] Odd/);
  assert.deepEqual(s.top().map((x) => [x.title, x.completed]), [['Odd', true]]);
});

test('added but not remembered (the gateway ended in between): the next one knows it by its link', async () => {
  const s = await setup();
  await s.settings.set({ reminders: { top3: { items: {} } } });
  const again = await setup(null, { root: s.dir, reminders: s });
  await again.sync();
  assert.equal(s.titles().length, 2);
  assert.deepEqual(Object.keys(again.settings.get().reminders.top3.items), ['r1', 'r2']);
});

test('a tick waits for the Mac: a gateway started later takes it', async () => {
  const s = await setup();
  s.tick('Book the car');
  const later = await setup(null, { root: s.dir, reminders: s });
  assert.deepEqual(await later.sync(), { done: 1 });
  assert.match(await s.file('a.md'), /- \[x\] Book the car/);
});

test('no access or a list that is gone: nothing changes, and the settings say why', async () => {
  const s = await setup();
  const before = await s.file('a.md');
  s.fail.all = ['Trotzdem may not use Reminders'];
  assert.deepEqual(await s.sync(), { done: 0, error: 'Trotzdem may not use Reminders' });
  s.lists.delete('T1');
  assert.match((await s.sync()).error, /no Reminders list/);
  const { top3 } = (await s.call('GET', '/api/settings')).body.reminders;
  assert.match(top3.error, /is gone/);
  assert.equal(await s.file('a.md'), before);
  // Off and on makes a new one.
  await s.post('/api/settings', { reminders: { top3: { enabled: false } } });
  await s.post('/api/settings', { reminders: { top3: { enabled: true } } });
  assert.deepEqual(s.titles(), ['Send the numbers to Priya', 'Book the car']);
});

test('off again: its reminders go, and the list when nothing else is in it', async () => {
  const s = await setup();
  await s.post('/api/settings', { reminders: { top3: { enabled: false } } });
  assert.deepEqual([...s.lists.keys()], ['L1']);
  assert.deepEqual(s.settings.get().reminders.top3, { enabled: false, list: null, items: {} });
  await s.post('/api/settings', { reminders: { top3: { enabled: true } } });
  s.add('T1', { title: 'Milk' });
  s.tick('Book the car');
  await s.post('/api/settings', { reminders: { top3: { enabled: false } } });
  assert.deepEqual(s.titles(), ['Milk']);
  assert.match(await s.file('a.md'), /- \[x\] Book the car/);
  await s.post('/api/settings', { reminders: { top3: { enabled: true } } });
  assert.deepEqual(s.titles(), ['Milk', 'Send the numbers to Priya']);
});

test('off again while Reminders fails: the next round clears them', async () => {
  const s = await setup();
  s.fail.all = ['Reminders is busy'];
  await s.post('/api/settings', { reminders: { top3: { enabled: false } } });
  assert.equal(s.titles().length, 2);
  await s.sync();
  assert.deepEqual([...s.lists.keys()], ['L1']);
});

test('the settings say whether the list reaches the iPhone; the harvest neither offers nor takes it', async () => {
  const s = await setup(undefined, { reminders: fakeReminders({ icloud: false }) });
  await s.post('/api/settings', { reminders: { enabled: true } });
  const { reminders } = (await s.call('GET', '/api/settings')).body;
  assert.deepEqual(reminders.top3, { title: 'Trotzdem Top 3', icloud: false, error: null });
  assert.deepEqual(reminders.lists.map((l) => l.id), ['L1']);
  assert.equal((await s.post('/api/settings', { reminders: { list: 'T1' } })).status, 400);
});

test('undo of steps made before a block id came in still works', async () => {
  const s = await setup(undefined, { on: false });
  await s.act('Call Leo', 'top3');
  await s.post('/api/settings', { reminders: { top3: { enabled: true } } });
  assert.equal(s.titles().length, 3);
  assert.equal((await s.post('/api/undo')).status, 200);
  assert.equal(await s.file('a.md'), NOTE);
  await s.sync();
  assert.deepEqual(s.titles(), ['Send the numbers to Priya', 'Book the car']);
});

test('t gives the task its block id at once, so the next key finds the line; unpin leaves it', async () => {
  const s = await setup();
  const r = await s.act('Call Leo', 'top3');
  assert.match(r.body.touched.raw, / \^tro-n3$/);
  await s.act('Call Leo', 'pin');
  await s.act('Call Leo', 'pin');
  assert.match(s.find('Call Leo').raw, / \^tro-n3$/);
});

test('a task that moved to another note keeps its reminder', async () => {
  const s = await setup();
  const [first, ...rest] = (await s.file('a.md')).split('\n');
  await s.write('b.md', `${first}\n`);
  await s.write('a.md', rest.join('\n'));
  s.calls.length = 0;
  await s.sync();
  assert.deepEqual(s.calls, ['all']);
  s.tick('Send the numbers to Priya');
  await s.sync();
  assert.match(await s.file('b.md'), /- \[x\] Send/);
});

test('one sync at a time; a change during one is taken by the next right after it', async () => {
  const s = await setup();
  const running = s.sync();
  await s.act('Book', 'top3');
  await Promise.all([running, s.sync()]);
  assert.deepEqual(s.titles(), ['Send the numbers to Priya']);
});

test('changed says whether the top 3 are other ones than at the last sync', async () => {
  const s = await setup();
  assert.equal(s.api.top3.changed(), false);
  await s.act('Call Leo', 'priority', '1');
  assert.equal(s.api.top3.changed(), false);
  await s.act('Send', 'done');
  assert.equal(s.api.top3.changed(), true);
  await s.sync();
  assert.equal(s.api.top3.changed(), false);
});

test('the list could not be made: the settings say why, and the next sync makes it, once', async () => {
  const reminders = fakeReminders();
  reminders.fail.createList = ['That account does not support reminders.'];
  const t = await setup(undefined, { reminders });
  const info = async () => (await t.call('GET', '/api/settings')).body;
  assert.equal((await info()).reminders.top3.error, 'The list could not be made in Reminders: That account does not support reminders.');
  assert.deepEqual([(await info()).settings.reminders.top3.enabled, (await info()).settings.reminders.top3.list], [true, null]);
  // An update later, with the switch still on: a new gateway on the same settings.
  const later = await setup(undefined, { reminders, on: false, root: t.dir });
  await Promise.all([later.sync(), later.sync()]);
  await later.sync();
  assert.equal(reminders.calls.filter((c) => c === 'createList').length, 2, 'the one that failed, and one');
  assert.deepEqual(reminders.titles().sort(), ['Book the car', 'Send the numbers to Priya']);
  const after = (await later.call('GET', '/api/settings')).body;
  assert.deepEqual([after.reminders.top3.error, after.settings.reminders.top3.list], [null, 'T1']);
});

test('a tick on the phone counts, also when another app is just saving the note', async () => {
  const s = await setup();
  await s.sync();
  s.tick('Book the car');
  let syncing;
  await halfSaved(s.vault, 'a.md', async () => { syncing = s.sync(); await sleep(60); });
  assert.deepEqual(await syncing, { done: 1 });
  assert.match(await s.file('a.md'), /- \[x\] Book the car/);
  assert.deepEqual(s.titles(), ['Send the numbers to Priya']);
});
