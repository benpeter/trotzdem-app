import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { createSources, openOffers } from '../../server/sources.js';
import { halfSaved } from './half-saved.js';

const URL = 'https://acme.test/t/1';
const item = (x) => ({ id: 'r1', key: 'acme/web#1', url: URL, name: 'acme/web#1', title: 'Fix the header', lead: 'Review', ...x });

async function setup(note = '', { dir = null } = {}) {
  const root = dir ?? await mkdtemp(join(tmpdir(), 'tro-sources-'));
  if (!dir) await writeFile(join(root, 'Inbox.md'), note);
  const vault = new Vault(root);
  await vault.load();
  const clock = { now: Date.parse('2026-12-15T09:00:00Z') };
  const sources = createSources({ notes: () => api.notes, tasks: () => vault.tasks(), state: await openOffers(join(root, '.sources.json')), today: () => '2026-12-15', now: () => clock.now });
  const api = createApi({ vault, today: () => '2026-12-15', inbox: 'Inbox.md', now: () => clock.now, sources });
  sources.add('hub', (t) => (t.description.includes(URL) ? ['acme/web#1'] : []));
  const call = (method, path, body = null) => api.handle({ method, path, body, query: {} });
  return {
    root, vault, sources, call, clock,
    take: (items, gone = []) => sources.take('hub', { items, gone }),
    file: () => readFile(join(root, 'Inbox.md'), 'utf8'),
    act: async (action, value) => { const [t] = vault.tasks(); return call('POST', '/api/act', { id: t.id, raw: t.raw, action, value }); },
  };
}
const LINE = `- [ ] Review: Fix the header [acme/web#1](${URL}) ➕ 2026-12-15`;

test('a request becomes one line in the inbox, once', async () => {
  const s = await setup('- [ ] Mine #now\n');
  await s.take([item()]);
  await s.take([item()]);
  assert.equal(await s.file(), `- [ ] Mine #now\n${LINE}\n`);
});

test('what a source sets is written as the keys would write it', async () => {
  const s = await setup();
  await s.take([item({ lead: null, set: { area: 'work', project: 'web', tags: ['#agenda/mira'], priority: '1', due: '2026-12-20', start: '2026-12-18', waiting: true } })]);
  const [t] = s.vault.tasks();
  assert.deepEqual([t.tags, t.priority, t.due, t.start], [['#a/work', '#p/web', '#agenda/mira', '#wf'], '1', '2026-12-20', '2026-12-18']);
});

test('a title stays text: no tags, links, pages or fields come out of it', async () => {
  const s = await setup();
  await s.take([item({ title: 'Use #now [x](https://evil.test) <img src=y> 📅 2020-01-01\n- [ ] more ^id' })]);
  const [t, ...rest] = s.vault.tasks();
  assert.deepEqual([rest, t.tags, t.due, t.blockId], [[], [], null, null]);
  assert.doesNotMatch(await s.file(), /<img/);
  assert.match((await s.call('GET', '/api/inbox')).body.sections[0].tasks[0].text, /^Review: Use #now \[x\]/);
});

test('a task that has the link already is the one: no second, and the source hears of it', async () => {
  const s = await setup(`- [ ] Look at [it](${URL}) #wf\n`);
  const { met } = await s.take([item()]);
  assert.deepEqual(met.map((m) => [m.item.id, m.task.raw]), [['r1', `- [ ] Look at [it](${URL}) #wf`]]);
  assert.equal(await s.file(), `- [ ] Look at [it](${URL}) #wf\n`);
  // It is the person's own: it stays when the request goes.
  await s.take([], [{ id: 'r1', word: 'reviewed' }]);
  assert.equal(await s.file(), `- [ ] Look at [it](${URL}) #wf\n`);
});

test('a deleted or finished task does not come back for the same request, also after a restart, but does for another', async () => {
  const s = await setup();
  await s.take([item()]);
  assert.equal((await s.act('delete')).status, 200);
  await s.take([item()]);
  assert.equal(s.vault.tasks().length, 0);
  const again = await setup('', { dir: s.root });
  again.clock.now += 200 * 86_400_000;
  await again.take([item()]);
  assert.equal(again.vault.tasks().length, 0);
  await again.take([item({ id: 'r2' })]);
  assert.equal(again.vault.tasks().length, 1);
});

test('untouched, it goes when its request goes; undo brings it back, and then it stays', async () => {
  const s = await setup();
  await s.take([item()]);
  await s.take([], [{ id: 'r1', word: 'reviewed' }]);
  assert.equal((await s.file()).trim(), '');
  const { went } = (await s.call('GET', '/api/view')).body;
  assert.deepEqual([went.text, went.word], ['Review: Fix the header acme/web#1', 'reviewed']);
  assert.equal((await s.call('POST', '/api/undo', {})).status, 200);
  assert.equal(await s.file(), `${LINE}\n`);
  assert.equal(s.sources.gone(s.vault.tasks()[0]), 'reviewed');
  await s.take([], [{ id: 'r1', word: 'reviewed' }]);
  assert.equal(await s.file(), `${LINE}\n`);
});

test('touched in any way, it stays and says why', async () => {
  for (const [action, value] of [['tier', 'now'], ['title', 'Look at the header'], ['due', '2026-12-20'], ['where', 'half way'], ['link']]) {
    const s = await setup();
    await s.take([item()]);
    await s.act(action, value);
    await s.take([], [{ id: 'r1', word: 'reviewed' }]);
    const [t] = s.vault.tasks();
    assert.ok(t, action);
    // A title that lost its link is the person's own from then on.
    if (action !== 'title') assert.equal(s.sources.gone(t), 'reviewed', action);
  }
});

test('two requests about one link are one task, and it goes with the last', async () => {
  const s = await setup();
  await s.take([item(), item({ id: 'r2', lead: 'Fix the checks' })]);
  assert.equal(s.vault.tasks().length, 1);
  await s.take([item({ id: 'r2' })], [{ id: 'r1', word: 'reviewed' }]);
  assert.equal(s.vault.tasks().length, 1);
  await s.take([], [{ id: 'r2', word: 'merged' }]);
  assert.equal(s.vault.tasks().length, 0);
});

test('⌘Z right after a key takes back what the key did, not what the source took away', async () => {
  const s = await setup();
  await s.take([item()]);
  await s.vault.append('Inbox.md', '- [ ] Mine #now');
  const mine = s.vault.tasks().find((t) => t.description.startsWith('Mine'));
  await s.call('POST', '/api/act', { id: mine.id, raw: mine.raw, action: 'done' });
  await s.take([], [{ id: 'r1', word: 'reviewed' }]);
  await s.call('POST', '/api/undo', {});
  assert.deepEqual(s.vault.tasks().map((t) => t.description), ['Mine #now']);
  await s.call('POST', '/api/undo', {});
  assert.equal(s.vault.tasks().length, 2);
});

test('what still waits for an answer is named, so a source asks only about that', async () => {
  const s = await setup();
  await s.take([item()]);
  assert.deepEqual(s.sources.live('hub'), [{ id: 'r1', key: 'acme/web#1', kind: null }]);
  await s.act('done');
  await s.take([]);
  assert.deepEqual(s.sources.live('hub'), []);
});

test('while another app saves the inbox no task is made twice, and one nobody waits for goes', async () => {
  const mine = `- [ ] Look at [it](${URL}) #now\n`;
  const s = await setup(mine);
  await halfSaved(s.vault, 'Inbox.md', () => s.take([item()]));
  assert.equal(await s.file(), mine);
  const other = await setup('- [ ] Mine #now\n');
  await other.take([item()]);
  await halfSaved(other.vault, 'Inbox.md', () => { other.gone = other.take([], [{ id: 'r1', word: 'merged' }]); });
  await other.gone;
  await other.take([], [{ id: 'r1', word: 'merged' }]);
  assert.equal(await other.file(), '- [ ] Mine #now\n');
});

test('snoozed, it is still the source’s: it goes with its request, without a word and without a place in undo', async () => {
  const s = await setup();
  await s.take([item()]);
  assert.equal(s.sources.manages(s.vault.tasks()[0]), 'hub');
  await s.act('start', '2026-12-22');
  await s.act('start', '2026-12-30');
  assert.doesNotMatch(await s.file(), /\^/, 'no block id');
  assert.equal(s.sources.manages(s.vault.tasks()[0]), 'hub');
  await s.take([], [{ id: 'r1', word: 'reviewed' }]);
  assert.deepEqual(s.vault.tasks(), []);
  assert.equal((await s.call('POST', '/api/view', { view: 'focus' })).body.went, null);
  // ⌘Z is about the last key.
  await s.call('POST', '/api/undo', {});
  assert.deepEqual(s.vault.tasks(), []);
});

test('it gives way to a task of one’s own about the same; undo brings it back, and then both stay', async () => {
  const s = await setup();
  await s.take([item()]);
  await s.vault.append('Inbox.md', `- [ ] Ask Mira about [it](${URL}) #wf`);
  await s.take([]);
  assert.deepEqual(s.vault.tasks().map((t) => t.tags), [['#wf']]);
  assert.match((await s.call('POST', '/api/view', { view: 'focus' })).body.went.word, /task of your own/);
  assert.equal(s.sources.gone(s.vault.tasks()[0]), null);
  await s.call('POST', '/api/undo', {});
  await s.take([]);
  assert.equal(s.vault.tasks().length, 2);
  assert.ok(s.vault.tasks().every((t) => !s.sources.manages(t)));
  // Not made again for the request it had.
  const t = s.vault.tasks().find((x) => x.raw === LINE);
  await s.call('POST', '/api/act', { id: t.id, raw: t.raw, action: 'delete' });
  await s.take([item()]);
  assert.equal(s.vault.tasks().length, 1);
});

test('a changed one stays beside a task of one’s own, and so does one beside its copy', async () => {
  const s = await setup();
  await s.take([item()]);
  await s.act('tier', 'now');
  await s.vault.append('Inbox.md', `- [ ] Ask Mira about [it](${URL}) #wf`);
  await s.take([]);
  assert.equal(s.vault.tasks().length, 2);
  const c = await setup();
  await c.take([item()]);
  await c.act('duplicate');
  await c.take([]);
  assert.equal(c.vault.tasks().length, 2);
  assert.deepEqual(c.vault.tasks().map((t) => c.sources.manages(t)), ['hub', null]);
});

test('a request that is over for now only may come again', async () => {
  const s = await setup();
  await s.take([item()]);
  await s.take([], [{ id: 'r1', word: 'waits for a review', again: true }]);
  assert.equal(s.vault.tasks().length, 0);
  await s.take([item()]);
  assert.equal(await s.file(), `${LINE}\n`);
  // Changed, it stays with the word until it comes again.
  await s.act('tier', 'now');
  await s.take([], [{ id: 'r1', word: 'waits for a review', again: true }]);
  assert.equal(s.sources.gone(s.vault.tasks()[0]), 'waits for a review');
  await s.take([item()]);
  assert.deepEqual([s.sources.gone(s.vault.tasks()[0]), s.vault.tasks().length], [null, 1]);
  await s.take([], [{ id: 'r1', word: 'merged' }]);
  assert.equal(s.sources.gone(s.vault.tasks()[0]), 'merged');
});

test('for now only: deleted by the person it stays away; brought back by undo it says how things are', async () => {
  const later = [{ id: 'r1', word: 'waits for a review', again: true }];
  const s = await setup();
  await s.take([item()]);
  await s.act('tier', 'now');
  await s.take([], later);
  await s.act('delete');
  await s.take([item()]);
  assert.equal(s.vault.tasks().length, 0);
  const u = await setup();
  await u.take([item()]);
  await u.take([], later);
  await u.call('POST', '/api/undo', {});
  await u.take([], later);
  assert.equal(u.sources.gone(u.vault.tasks()[0]), 'waits for a review');
  assert.deepEqual(u.sources.live('hub').map((x) => x.id), ['r1']);
  await u.take([item()]);
  assert.equal(u.sources.gone(u.vault.tasks()[0]), null);
  await u.take([], [{ id: 'r1', word: 'merged' }]);
  assert.deepEqual([u.sources.gone(u.vault.tasks()[0]), u.vault.tasks().length], ['merged', 1]);
});

test('brought back by undo after it was made again: both are the person’s', async () => {
  const s = await setup();
  await s.take([item()]);
  await s.take([], [{ id: 'r1', word: 'waits for a review', again: true }]);
  await s.take([item()]);
  await s.call('POST', '/api/undo', {});
  assert.equal(s.vault.tasks().length, 2);
  await s.take([], [{ id: 'r1', word: 'merged' }]);
  assert.deepEqual(s.vault.tasks().map((t) => s.sources.gone(t)), ['merged', 'merged']);
});

test('only a snooze from the app is none of a change: a line dated elsewhere is the person’s', async () => {
  const s = await setup();
  await s.take([item()]);
  const [t] = s.vault.tasks();
  await s.vault.edit(t.id, t.raw, (l) => `${l} 🛫 2026-12-22`);
  await s.take([], [{ id: 'r1', word: 'reviewed' }]);
  assert.equal(s.vault.tasks().length, 1);
  // Taken back with undo, the snooze is no more, and it is as it was made.
  const u = await setup();
  await u.take([item()]);
  await u.act('start', '2026-12-22');
  await u.call('POST', '/api/undo', {});
  assert.equal(u.sources.manages(u.vault.tasks()[0]), 'hub');
  await u.act('start', '2026-12-22');
  await u.act('start', null);
  assert.deepEqual([u.vault.tasks()[0].raw, u.sources.manages(u.vault.tasks()[0])], [LINE, 'hub']);
});

test('snoozed together with others and then taken out: ⌘Z still wakes the others', async () => {
  const s = await setup('- [ ] Bread\n- [ ] Milk\n');
  await s.take([item()]);
  const snooze = (value, list) => s.call('POST', '/api/act', { items: list.map(({ id, raw }) => ({ id, raw })), action: 'start', value });
  await snooze('2026-12-22', s.vault.tasks());
  await snooze('2026-12-29', s.vault.tasks());
  await s.take([], [{ id: 'r1', word: 'reviewed' }]);
  const starts = () => s.vault.tasks().map((t) => t.start);
  assert.deepEqual(starts(), ['2026-12-29', '2026-12-29']);
  assert.equal((await s.call('POST', '/api/undo', {})).status, 200);
  assert.deepEqual(starts(), ['2026-12-22', '2026-12-22']);
  assert.equal((await s.call('POST', '/api/undo', {})).status, 200);
  assert.deepEqual(starts(), [null, null]);
});

test('snoozed alone and taken out: that snooze is no step of undo any more', async () => {
  const s = await setup('- [ ] Bread\n');
  const bread = s.vault.tasks()[0];
  await s.call('POST', '/api/act', { id: bread.id, raw: bread.raw, action: 'tier', value: 'now' });
  await s.take([item()]);
  const made = s.vault.tasks().find((t) => t.raw === LINE);
  await s.call('POST', '/api/act', { id: made.id, raw: made.raw, action: 'start', value: '2026-12-22' });
  await s.take([], [{ id: 'r1', word: 'reviewed' }]);
  assert.equal((await s.call('POST', '/api/undo', {})).status, 200);
  assert.deepEqual(s.vault.tasks().map((t) => t.raw), ['- [ ] Bread']);
});

test('a changed task the source made about something else is no task of one’s own, one that names both is', async () => {
  const TWO = 'https://acme.test/t/2';
  const keys = (t) => [[URL, 'acme/web#1'], [TWO, 'acme/web#2']].filter(([url]) => t.description.includes(url)).map(([, key]) => key);
  const setBoth = async () => {
    const s = await setup();
    s.sources.add('hub', keys);
    await s.take([item()]);
    await s.take([item({ id: 'r2', key: 'acme/web#2', url: TWO, name: 'acme/web#2', title: `Like ${URL}` })]);
    assert.equal(s.vault.tasks().length, 2);
    return s;
  };
  const s = await setBoth();
  const two = s.vault.tasks().find((t) => t.description.includes(TWO));
  await s.call('POST', '/api/act', { id: two.id, raw: two.raw, action: 'tier', value: 'now' });
  await s.take([]);
  assert.equal(s.vault.tasks().length, 2);
  const own = await setBoth();
  await own.vault.append('Inbox.md', `- [ ] Ask about ${URL} and ${TWO}`);
  await own.take([]);
  assert.deepEqual(own.vault.tasks().map((t) => t.description), [`Ask about ${URL} and ${TWO}`]);
});

test('of two with the same line the source keeps the one that was not snoozed; the other is the person’s and stays', async () => {
  const s = await setup();
  await s.take([item()]);
  await writeFile(join(s.root, 'Zdaily.md'), `${LINE}\n`);
  await s.vault.load();
  const twin = s.vault.tasks().find((t) => t.path === 'Zdaily.md');
  await s.call('POST', '/api/act', { id: twin.id, raw: twin.raw, action: 'start', value: '2026-12-22' });
  await s.take([]);
  assert.deepEqual(s.vault.tasks().filter((t) => t.start).map((t) => t.path), ['Zdaily.md']);
});
