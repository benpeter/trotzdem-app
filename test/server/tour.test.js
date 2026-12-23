import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { openSettings } from '../../server/settings.js';

const today = '2026-12-15';
const temp = () => mkdtemp(join(tmpdir(), 'tro-tour-'));

async function setup(files = {}, { root, settingsFile } = {}) {
  const dir = root ?? await temp();
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  const kept = settingsFile ?? join(await temp(), 'settings.json');
  const vault = new Vault(dir);
  await vault.load();
  const api = createApi({ vault, today: () => today, inbox: 'Inbox.md', settings: await openSettings(kept) });
  const call = async (method, path, body, query = {}) => (await api.handle({ method, path, query, body }));
  const view = async (query) => (await call('GET', '/api/view', null, query)).body;
  const note = () => readFile(join(dir, 'Inbox.md'), 'utf8');
  const find = (text) => vault.tasks().find((t) => t.description.startsWith(text));
  const act = (text, action, value) => {
    const t = find(text);
    return call('POST', '/api/act', { id: t.id, raw: t.raw, action, value });
  };
  const tour = (step, extra) => call('POST', '/api/tour', { step, ...extra });
  return { dir, kept, vault, call, view, note, act, tour, find };
}
const STEPS = ['work', 'top3', 'due', 'new', 'inbox'];
const left = (r) => r.body.tour?.left;
const without = (...x) => STEPS.filter((s) => !x.includes(s));

test('only a folder that has no task at all, open or done, offers the first tasks; nothing is written before the yes', async () => {
  const empty = await setup({ 'Ideas.md': '# Ideas\n\n- a list, no task\n' });
  assert.equal((await empty.view()).tour, 'offer');
  await assert.rejects(empty.note(), /ENOENT/);
  for (const text of ['- [ ] A', '- [x] A ✅ 2026-01-01', '- [ ] a plain checkbox', '---\ndoNotTrackTasks: true\n---\n- [ ] A', '1. [-] A', '- [ ]']) {
    assert.equal((await (await setup({ 'a.md': text })).view()).tour, null, text);
  }
});

test('yes writes five tasks that show on the home view, in the order they are done; one undo takes them out', async () => {
  const t = await setup();
  const r = await t.tour('start');
  assert.deepEqual(r.body.tour, { left: STEPS, lines: 5 });
  assert.deepEqual(r.body.sections.map((s) => [s.id, s.tasks.length]), [['now', 5]]);
  assert.match(r.body.sections[0].tasks[0].text, /^Press ⏎ to work on this/);
  assert.doesNotMatch(r.body.sections[0].tasks.map((x) => x.text).join(), /\^|tour/);
  assert.equal((await t.note()).trim().split('\n').length, 5);
  assert.deepEqual(r.body.reviewsDue, []);
  const undone = await t.call('POST', '/api/undo', {});
  assert.equal((await t.note()).trim(), '');
  assert.equal(undone.body.tour, null);
});

test('once per folder: not after they are gone, not after a no, also over a restart, and not twice', async () => {
  for (const step of ['start', 'skip']) {
    const t = await setup();
    await t.tour(step);
    if (step === 'start') {
      assert.equal((await t.tour('start')).status, 400);
      await t.tour('end');
    }
    assert.equal((await t.view()).tour, null, step);
    const again = await setup({}, { root: t.dir, settingsFile: t.kept });
    assert.equal((await again.view()).tour, null, `${step}, restarted`);
    assert.equal((await again.tour('start')).status, 400);
    assert.equal((await (await setup({}, { settingsFile: t.kept })).view()).tour, 'offer', 'another folder');
  }
  const used = await setup({ 'a.md': '- [ ] A' });
  assert.equal((await used.tour('start')).status, 400);
  assert.equal(await used.call('POST', '/api/tour', { step: 'dance' }).then((r) => r.status), 400);
});

test('a task of your own instead of an answer is a no', async () => {
  const t = await setup();
  await t.call('POST', '/api/capture', { text: 'Buy bread' });
  const a = t.find('Buy bread');
  await t.call('POST', '/api/act', { id: a.id, raw: a.raw, action: 'delete' });
  assert.equal((await t.view()).tour, null);
});

test('doing what one says ticks it off: on itself', async () => {
  const t = await setup();
  await t.tour('start');
  let r = await t.act('Press t', 'top3');
  assert.deepEqual([r.body.ticked, left(r)], [['top3'], without('top3')]);
  assert.match(await t.note(), /- \[x\] Press t .*#top3.* ✅ 2026-12-15/);
  r = await t.act('Press d', 'due', '2026-12-16');
  assert.deepEqual([r.body.ticked, left(r)], [['due'], without('top3', 'due')]);
  // Working on the first one is no end of it: x is its second half.
  r = await t.act('Press ⏎', 'activate');
  assert.deepEqual([r.body.ticked, r.body.active.text.slice(0, 7), left(r)], [[], 'Press ⏎', without('top3', 'due')]);
  r = await t.act('Press ⏎', 'done');
  assert.deepEqual(left(r), ['new', 'inbox']);
});

test('doing what one says ticks it off: on another task, by a new task and in the inbox; one undo for both', async () => {
  const t = await setup();
  await t.tour('start');
  let r = await t.call('POST', '/api/capture', { text: 'Buy bread', set: [{ kind: 'due', value: '2026-12-16' }] });
  assert.deepEqual([r.body.ticked, left(r), r.body.touched.text], [['new'], without('new'), 'Buy bread']);
  r = await t.call('POST', '/api/undo', {});
  assert.deepEqual(left(r), STEPS);
  assert.equal(t.find('Buy bread'), undefined);
  await t.call('POST', '/api/capture', { text: 'Buy bread' });
  assert.deepEqual((await t.act('Buy bread', 'top3')).body.ticked, ['top3']);
  assert.deepEqual((await t.act('Buy bread', 'top3')).body.ticked, [], 'taking it out again');
  assert.deepEqual((await t.act('Buy bread', 'due', null)).body.ticked, [], 'no date');
  assert.deepEqual((await t.act('Buy bread', 'due', '2026-12-20')).body.ticked, ['due']);
  r = await t.act('Buy bread', 'activate');
  assert.deepEqual([r.body.ticked, r.body.active.text], [['work'], 'Buy bread']);
  r = await t.tour('inbox', { view: 'inbox' });
  assert.deepEqual([r.body.ticked, r.body.tour], [['inbox'], { left: [], lines: 5 }]);
  assert.deepEqual((await t.tour('inbox')).body.ticked, []);
  r = await t.call('POST', '/api/undo', {});
  assert.deepEqual(left(r), ['inbox']);
});

test('end takes all five out at once, the done ones too, and nothing else; one undo brings them back', async () => {
  const t = await setup();
  await t.tour('start');
  await t.call('POST', '/api/capture', { text: 'Buy bread' });
  await t.act('Press d', 'due', '2026-12-16');
  await t.act('Press ⏎', 'pin');
  // Made into a task of one's own: it stays.
  await t.act('Press t', 'title', 'Call Mira');
  const before = await t.note();
  const r = await t.tour('end');
  assert.equal(r.body.tour, null);
  assert.deepEqual((await t.note()).trim().split('\n').map((l) => l.replace(/ [#➕^].*/u, '')), ['- [ ] Call Mira', '- [ ] Buy bread']);
  await t.call('POST', '/api/undo', {});
  assert.equal(await t.note(), before);
});

test('reviews leave the first tasks out', async () => {
  const t = await setup();
  await t.tour('start');
  const text = (await t.note()).replaceAll('➕ 2026-12-15', '➕ 2026-12-01');
  await writeFile(join(t.dir, 'Inbox.md'), text);
  await t.vault.refresh('Inbox.md');
  assert.deepEqual((await t.view()).reviewsDue, []);
});

test('the inbox calls the app\'s own note New, others by their name', async () => {
  const t = await setup({ 'Inbox.md': '- [ ] A', 'Trip.md': '- [ ] B' });
  assert.deepEqual((await t.view({ view: 'inbox' })).sections.map((s) => s.title).sort(), ['New', 'Trip']);
});
