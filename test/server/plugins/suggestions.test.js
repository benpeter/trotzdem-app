// A plugin that suggests labels, by way of an app on this Mac: what is sent, when, and what becomes of the answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { facets } from '../../../core/views.js';
import { createApi } from '../../../server/api.js';
import { createPlugins } from '../../../server/plugins/index.js';
import { newRights, readManifest, rightsOf } from '../../../server/plugins/manifest.js';
import { openOffers, createSources } from '../../../server/sources.js';
import { createSuggester } from '../../../server/suggest.js';
import { Vault } from '../../../server/vault.js';
import { fakeApp } from './fake-app.js';

const mac = { skip: process.platform !== 'darwin' };
const example = JSON.parse(await readFile(new URL('../../../examples/titles/trotzdem.json', import.meta.url), 'utf8'));
const BOTH = ['titles', 'suggestions'];
const CODE = `
const answer = async ({ ask, prompt }) => (await ask({ system: prompt[0].content, messages: prompt.slice(1).map((m) => ({ role: m.role, text: m.content })) })).text;
export { answer as title, answer as suggest };`;
const NOTES = [
  '- [ ] Plan the kitchen call #now',
  '- [ ] Order the kitchen tiles #a/home #p/kitchen #now',
  '- [ ] Paint the kitchen #a/home #p/kitchen #now',
  '- [ ] Raise the budget with Mira #a/work #p/launch #agenda/mira #now',
  '- [ ] Something for the shop #now',
].join('\n');
const PICKS = { area: 'work', project: 'kitchen', tags: ['#agenda/nobody'], waiting: false };

async function setup(t, { does = BOTH, code = CODE, titleTime, at = () => Date.now(), embedFails = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tro-labels-'));
  await writeFile(join(root, 'Inbox.md'), '');
  await writeFile(join(root, 'Tasks.md'), NOTES);
  const vault = new Vault(root);
  await vault.load();
  const app = await fakeApp(t, join(root, 'w.sock'));
  app.answer = JSON.stringify(PICKS);
  const repo = { commit: 'a'.repeat(40), manifest: { ...structuredClone(example), does, signIn: { ...example.signIn, socket: '~/w.sock' } } };
  const github = async (path) => (path.includes('/commits/') ? repo.commit : path.includes('/contents/trotzdem.json') ? JSON.stringify(repo.manifest) : code);
  const secrets = new Map();
  const keychain = { get: async (k) => secrets.get(k) ?? null, set: async (k, v) => { secrets.set(k, v); }, remove: async (k) => { secrets.delete(k); } };
  const log = [];
  const dir = join(root, '.s/plugins');
  const sources = createSources({ notes: () => api.notes, tasks: () => vault.tasks(), state: await openOffers(join(root, '.s/sources.json')), today: () => '2026-12-15', now: Date.now });
  const start = () => createPlugins({ dir, github, keychain, sources, tasks: () => vault.tasks(), home: root, now: at, app: 'com.example.tasks', answers: join(root, '.c/answers.json'), log: (line) => log.push(line), ...(titleTime && { titleTime }) });
  const s = { app, repo, log, dir, vault, root, file: join(root, '.c/answers.json'), plugins: await start() };
  const suggester = createSuggester({
    allTasks: () => vault.allTasks(), facets: () => facets(vault.tasks()),
    loadLocal: async () => async (texts) => { if (embedFails) throw new Error('no model'); return texts.map((x) => [/kitchen/i.test(x) ? 1 : 0, /mira|budget/i.test(x) ? 1 : 0, 0.1]); },
  });
  await suggester.warm().catch(() => {});
  const api = createApi({ vault, sources, plugins: { step: (b) => s.plugins.step(b), info: () => s.plugins.info(), on: () => s.plugins.on(), line: () => null, title: (x) => s.plugins.title(x), suggests: (x) => s.plugins.suggests(x), suggest: (x) => s.plugins.suggest(x) }, suggester, today: () => '2026-12-15', inbox: 'Inbox.md', pinsFile: 'pins.md' });
  const task = (words) => vault.tasks().find((x) => x.raw.includes(words));
  const body = (words) => { const { id, raw } = task(words); return { id, raw }; };
  return Object.assign(s, {
    code: (x) => { code = x; },
    again: async () => { s.plugins = await start(); },
    mine: async (step, x = {}) => { const r = await s.plugins.step({ step, id: 'acme-writer', ...x }); await s.plugins.idle(); return r; },
    info: async () => (await s.plugins.info()).list[0],
    add: async () => { await s.plugins.step({ step: 'look', repo: 'acme/writer-plugin' }); await s.plugins.step({ step: 'install', commit: repo.commit }); },
    allow: async () => {
      await s.mine('signIn');
      await app.say(true);
      for (let i = 0; !(await s.info()).signIn.ready; i += 1) { assert.ok(i < 200); await new Promise((go) => { setTimeout(go, 10); }); }
    },
    on: () => s.mine('set', { allowed: { suggestions: true } }),
    ready: async () => { await s.add(); await s.allow(); await s.on(); },
    local: async (words) => (await api.handle({ method: 'GET', path: '/api/suggest', query: body(words) })).body,
    more: async (words) => { const r = await api.handle({ method: 'POST', path: '/api/suggest', query: {}, body: body(words) }); assert.equal(r.status, 200); return r.body; },
    stale: async () => (await api.handle({ method: 'POST', path: '/api/suggest', query: {}, body: { id: task('Plan').id, raw: 'x' } })).status,
    asks: () => app.heard.filter((x) => x.method === 'ask'),
    title: () => s.plugins.title({ user: 'Priya', where: '#shop', messages: ['a'], prompt: [{ role: 'system', content: 's' }, { role: 'user', content: 'a title' }] }),
  });
}
const labels = (r) => r.suggestions.map((x) => x.label);

test('it is off until it is turned on, and then nothing is sent, whoever asks', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.allow();
  assert.equal((await s.info()).allowed.suggestions, false);
  assert.equal((await s.local('Plan')).more, undefined);
  assert.deepEqual(await s.more('Plan'), { suggestions: [] });
  assert.equal(s.asks().length, 0);
  await s.on();
  assert.equal((await s.local('Plan')).more, true);
  assert.ok(labels(await s.more('Plan')).length);
  assert.equal(s.asks().length, 1);
  // Off again: also not what was answered before.
  await s.mine('set', { allowed: { suggestions: false } });
  assert.deepEqual(await s.more('Plan'), { suggestions: [] });
  await s.on();
  await s.mine('set', { enabled: false });
  assert.deepEqual(await s.more('shop'), { suggestions: [] });
  assert.equal(s.asks().length, 1);
});

test('one that only writes titles is never asked, and can’t be allowed to', mac, async (t) => {
  const s = await setup(t, { does: ['titles'] });
  await s.add();
  await s.allow();
  await assert.rejects(s.on(), /doesn’t ask for that/);
  assert.equal('suggestions' in (await s.info()).allowed, false);
  assert.equal((await s.local('Plan')).more, undefined);
  assert.deepEqual(await s.more('Plan'), { suggestions: [] });
});

test('an update that brings suggestions leaves them off; a later one keeps the yes', mac, async (t) => {
  const s = await setup(t, { does: ['titles'] });
  await s.add();
  await s.allow();
  const update = async (version) => {
    Object.assign(s.repo, { commit: version.replace(/\D/g, '').padEnd(40, 'b'), manifest: { ...s.repo.manifest, does: BOTH, version } });
    await s.mine('lookForUpdate');
    const { update: found } = await s.info();
    await s.mine('update', { commit: s.repo.commit });
    return found;
  };
  assert.match((await update('1.1.0')).changes.join(), /suggest labels/);
  assert.equal((await s.info()).allowed.suggestions, false);
  await s.on();
  assert.deepEqual((await update('1.2.0')).changes, []);
  assert.equal((await s.info()).allowed.suggestions, true);
});

test('what is sent: the task, similar ones with their notes’ names, and the labels in use; what comes back is checked', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  const r = await s.more('Plan the kitchen');
  // The area is one in use, the project is backed by similar tasks, and a person that isn't in use is dropped.
  assert.deepEqual(r.suggestions.map(({ kind, value }) => [kind, value]), [['area', 'work'], ['project', 'kitchen']]);
  assert.equal(r.from, 'Acme Writer');
  const { params } = s.asks()[0];
  const { text } = params.messages[0];
  for (const part of ['"Plan the kitchen call" (Tasks)', '"Paint the kitchen" (Tasks): area home', 'launch', '#agenda/mira']) assert.ok(text.includes(part), part);
  assert.match(params.system, /only with JSON/);
  assert.equal(await s.stale(), 409);
});

test('the suggestions from this Mac don’t wait for it', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  s.app.silent = true;
  s.more('Plan').catch(() => {});
  assert.deepEqual(labels(await s.local('Plan the kitchen')), ['+kitchen', 'area home']);
});

test('it is asked once for a line, one at a time, and of those that wait only for the last', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  const [a, b, c] = await Promise.all([s.more('Plan'), s.more('Paint'), s.more('shop')]);
  assert.ok(labels(a).length);
  assert.deepEqual(b.suggestions, []);
  assert.ok(labels(c).length);
  assert.deepEqual(s.asks().map((x) => x.params.messages[0].text.match(/New task: "(\w+)/)[1]), ['Plan', 'Something']);
  await s.more('Plan');
  assert.equal(s.asks().length, 2);
  // The one that was passed over is asked for when it is wanted again.
  await s.more('Paint');
  assert.equal(s.asks().length, 3);
});

test('at most 300 a day, also after a restart, and titles still go', mac, async (t) => {
  let time = new Date(2026, 11, 15, 12).getTime();
  const s = await setup(t, { at: () => time });
  await s.ready();
  await s.more('Plan');
  const file = join(s.dir, 'plugins.json');
  const kept = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(kept.plugins['acme-writer'].asked, { day: '2026-12-15', count: 1 });
  kept.plugins['acme-writer'].asked.count = 300;
  await writeFile(file, JSON.stringify(kept));
  await s.again();
  assert.deepEqual(await s.more('shop'), { suggestions: [] });
  assert.equal(s.asks().length, 1);
  assert.match((await s.info()).suggestError, /300/);
  s.app.answer = 'A title';
  assert.equal(await s.title(), 'A title');
  s.app.answer = JSON.stringify(PICKS);
  time += 864e5;
  assert.ok(labels(await s.more('shop')).length);
  assert.equal((await s.info()).suggestError, null);
});

test('at most 15 a minute, so titles have room in what the app allows', mac, async (t) => {
  let time = new Date(2026, 11, 15, 12).getTime();
  const s = await setup(t, { at: () => time });
  await s.ready();
  const read = () => ({});
  let n = 0;
  for (let i = 0; i < 15; i += 1) assert.ok(await s.plugins.suggest({ about: `${n += 1}`, prompt: [{ content: 's' }], read }));
  assert.equal(await s.plugins.suggest({ about: `${n += 1}`, prompt: [{ content: 's' }], read }), null);
  assert.equal(s.asks().length, 15);
  time += 60_000;
  assert.ok(await s.plugins.suggest({ about: `${n += 1}`, prompt: [{ content: 's' }], read }));
});

test('a title goes first', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  s.app.answer = JSON.stringify(PICKS);
  const [title, more] = await Promise.all([s.title(), s.more('Plan')]);
  assert.ok(title);
  assert.ok(labels(more).length);
  assert.deepEqual(s.asks().map((x) => x.params.messages[0].text === 'a title'), [true, false]);
});

test('when it fails its page says why, apart from the titles, and the log has no words of a task', mac, async (t) => {
  const s = await setup(t, { titleTime: 1500 });
  await s.ready();
  const why = async (words) => { assert.deepEqual((await s.more(words)).suggestions, []); return (await s.info()).suggestError; };
  s.app.fail = { code: 'rate_limited', message: 'That was the last one for today.' };
  assert.equal(await why('Plan'), 'Acme Writer had no suggestions for the last task. The reason: That was the last one for today.');
  assert.equal((await s.info()).error, null);
  s.app.fail = null;
  s.app.answer = 'I would say home, for the kitchen.';
  assert.match(await why('Plan'), /couldn’t read its answer/);
  s.app.silent = true;
  assert.match(await why('Plan'), /took too long/);
  s.app.silent = false;
  s.app.answer = JSON.stringify(PICKS);
  assert.ok(labels(await s.more('Plan')).length, 'a failure isn’t kept as the answer');
  assert.equal((await s.info()).suggestError, null);
  assert.ok(s.log.some((x) => /no suggestions/.test(x)));
  assert.doesNotMatch(s.log.join(), /kitchen/i);
});

test('an answer that comes after it was turned off is dropped, and says nothing on its page', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  s.app.silent = true;
  const open = s.more('Plan');
  for (let i = 0; !s.app.heard.at(-1).params.token || i < 1; i += 1) await new Promise((go) => { setTimeout(go, 20); });
  await s.mine('set', { allowed: { suggestions: false } });
  const from = Date.now();
  assert.deepEqual((await open).suggestions, []);
  assert.ok(Date.now() - from < 3000);
  assert.equal((await s.info()).suggestError, null);
});

test('what it says it does with labels, before the yes', () => {
  const read = (change) => readManifest(JSON.stringify({ ...structuredClone(example), ...change }));
  const [said] = newRights(read({ does: ['titles'] }), read({ does: BOTH }));
  assert.match(said, /^It can suggest labels.*Off until you turn it on.*selected task.*eight similar.*areas, projects, tags and people/s);
  assert.ok(rightsOf(read({ does: ['suggestions'] })).includes(said));
  assert.throws(() => read({ does: ['suggestions'], privacy: undefined }), /privacy/);
});

test('without the model on this Mac there is nothing to go by, so nothing is sent', mac, async (t) => {
  const s = await setup(t, { embedFails: true });
  await s.ready();
  assert.deepEqual(await s.more('Plan'), { suggestions: [] });
  assert.equal(s.asks().length, 0);
  assert.ok((await readdir(s.dir)).includes('plugins.json'));
});

const change = async (s, from, to) => {
  const file = join(s.root, 'Tasks.md');
  await writeFile(file, (await readFile(file, 'utf8')).replace(from, to));
  await s.vault.load();
};
const values = (r) => r.suggestions.map((x) => `${x.key} ${x.value}`);

test('once answered, it is shown at once in place of the local ones, and asks nothing', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  const first = await s.local('Plan the kitchen');
  assert.deepEqual([values(first), first.more, first.source], [['4 kitchen', '5 home'], true, 'neighbours']);
  await s.more('Plan the kitchen');
  const next = await s.local('Plan the kitchen');
  assert.deepEqual([values(next), next.more, next.source, next.from], [['4 work', '5 kitchen'], undefined, 'plugin', 'Acme Writer']);
  await s.again();
  assert.deepEqual(values(await s.local('Plan the kitchen')), ['4 work', '5 kitchen'], 'also after a restart');
  assert.equal(s.asks().length, 1);
});

test('a label, a date or a tier costs no new question; another text or note does', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  await s.more('Plan the kitchen');
  await change(s, 'Plan the kitchen call #now', 'Plan the kitchen call #next #a/work ⏫ 📅 2026-12-20');
  const next = await s.local('Plan the kitchen');
  assert.deepEqual([values(next), next.more], [['4 kitchen'], undefined], 'what it has by now is left out');
  await change(s, '#next #a/work', '#next #a/work #p/kitchen');
  const none = await s.local('Plan the kitchen');
  assert.deepEqual([none.source, none.more], ['neighbours', undefined], 'nothing left of it: the local ones, and no question');
  await change(s, 'Plan the kitchen call', 'Plan the kitchen party');
  assert.equal((await s.local('Plan the kitchen')).more, true);
  await s.more('Plan the kitchen');
  await writeFile(join(s.root, 'Other.md'), '- [ ] Plan the kitchen party #now');
  await change(s, '- [ ] Plan the kitchen party', '- [ ] Something else');
  assert.equal((await s.local('Plan the kitchen')).more, true);
  assert.equal(s.asks().length, 2);
});

test('kept answers have no task text in clear, are for this user only, and end after 30 days', mac, async (t) => {
  let time = new Date(2026, 11, 15, 12).getTime();
  const s = await setup(t, { at: () => time });
  await s.ready();
  await s.more('Plan the kitchen');
  const text = await readFile(s.file, 'utf8');
  assert.doesNotMatch(text, /Plan|call|Tasks/);
  assert.equal((await stat(s.file)).mode & 0o777, 0o600);
  time += 29 * 864e5;
  assert.equal((await s.local('Plan the kitchen')).source, 'plugin');
  time += 2 * 864e5;
  assert.equal((await s.local('Plan the kitchen')).more, true);
});

test('a label nobody uses any more is dropped from a kept answer', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  await s.more('Plan the kitchen');
  await change(s, '#a/work #p/launch', '#p/launch');
  assert.deepEqual(values(await s.local('Plan the kitchen')), ['4 kitchen']);
});

test('at most 2000 are kept, the oldest go', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  await s.more('Plan the kitchen');
  const kept = JSON.parse(await readFile(s.file, 'utf8'));
  const { answers } = kept['acme-writer'];
  const [mine] = Object.keys(answers);
  for (let i = 0; i < 2000; i += 1) answers[`x${i}`] = { at: Date.now() + i, picks: {} };
  await writeFile(s.file, JSON.stringify(kept));
  await s.again();
  await s.more('shop');
  const after = JSON.parse(await readFile(s.file, 'utf8'))['acme-writer'].answers;
  assert.deepEqual([Object.keys(after).length, mine in after], [2000, false]);
});

test('turning it off, or removing the plugin, deletes them; a new version or model starts anew', mac, async (t) => {
  const s = await setup(t);
  await s.ready();
  const gone = async () => !/picks/.test(await readFile(s.file, 'utf8').catch(() => ''));
  await s.more('Plan the kitchen');
  assert.equal(await gone(), false);
  await s.mine('set', { allowed: { suggestions: false } });
  assert.equal(await gone(), true);
  assert.equal((await s.local('Plan the kitchen')).source, 'neighbours');
  await s.on();
  await s.more('Plan the kitchen');
  // The app has a newer model now: what the old one said goes with its first answer.
  s.app.models = [{ id: 'acme-2' }];
  await s.more('shop');
  assert.equal((await s.local('Plan the kitchen')).more, true);
  s.code(`${CODE}\n// asks in other words`);
  Object.assign(s.repo, { commit: 'b'.repeat(40), manifest: { ...s.repo.manifest, version: '1.1.0' } });
  await s.mine('lookForUpdate');
  await s.mine('update', { commit: s.repo.commit });
  assert.equal((await s.local('shop')).more, true);
  await s.more('shop');
  await s.mine('remove', { tasks: 'keep' });
  assert.equal(await gone(), true);
});
