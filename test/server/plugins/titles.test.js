// A plugin that writes the titles of Slack tasks, by way of an app on this Mac: examples/titles with a stand-in for its app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../../server/vault.js';
import { createApi } from '../../../server/api.js';
import { createSources, openOffers } from '../../../server/sources.js';
import { createPlugins } from '../../../server/plugins/index.js';
import { newRights, readManifest, rightsOf } from '../../../server/plugins/manifest.js';
import { openSettings } from '../../../server/settings.js';
import { fakeApp } from './fake-app.js';

const mac = { skip: process.platform !== 'darwin' };
const here = new URL('../../../examples/titles/', import.meta.url);
const [MANIFEST, CODE] = await Promise.all(['trotzdem.json', 'plugin.js'].map((f) => readFile(new URL(f, here), 'utf8')));
const example = JSON.parse(MANIFEST);
const read = (change = {}) => readManifest(JSON.stringify({ ...structuredClone(example), ...change }));

const SLACK = { permalink: 'https://sample-team.slack.com/archives/C1/p1700000000000100', conversation: '#shop (channel)', user: 'Priya Nair', messages: ['Oskar Lind: @Priya Nair can you review the prices? 10:02.'] };

async function setup(t, { code = CODE, titleTime, change = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tro-titles-'));
  await writeFile(join(root, 'Inbox.md'), '');
  const vault = new Vault(root);
  await vault.load();
  const app = await fakeApp(t, join(root, 'w.sock'));
  const repo = { commit: 'a'.repeat(40), manifest: { ...structuredClone(example), signIn: { ...example.signIn, socket: '~/w.sock' }, ...change } };
  const github = async (path) => (path.includes('/commits/') ? repo.commit : path.includes('/contents/trotzdem.json') ? JSON.stringify(repo.manifest) : code);
  const secrets = new Map();
  const keychain = { get: async (k) => secrets.get(k) ?? null, set: async (k, v) => { secrets.set(k, v); }, remove: async (k) => { secrets.delete(k); } };
  const own = { asked: 0, log: [] };
  const titler = { reply: async () => { own.asked += 1; return 'From the model here'; } };
  const settings = await openSettings(join(root, '.s/settings.json'));
  const sources = createSources({ notes: () => api.notes, tasks: () => vault.tasks(), state: await openOffers(join(root, '.s/sources.json')), today: () => '2026-12-15', now: Date.now });
  const dir = join(root, '.s/plugins');
  const plugins = await createPlugins({ dir, github, keychain, sources, tasks: () => vault.tasks(), home: root, app: 'com.example.tasks', log: (line) => own.log.push(line), ...(titleTime && { titleTime }) });
  const api = createApi({ vault, settings, sources, plugins, titler, today: () => '2026-12-15', inbox: 'Inbox.md', pinsFile: 'pins.md' });
  const post = (path, body) => api.handle({ method: 'POST', path, body, query: {} });
  const s = {
    app, own, plugins, repo, secrets, dir,
    step: async (step, body = {}) => { const r = await post('/api/plugins', { step, ...body }); await plugins.idle(); return r; },
    mine: (step, body = {}) => s.step(step, { id: 'acme-writer', ...body }),
    info: async () => (await plugins.info()).list[0],
    add: async () => { await s.step('look', { repo: 'acme/writer-plugin' }); return s.step('install', { commit: repo.commit }); },
    until: async (ok) => { for (let i = 0; !ok(await s.info()); i += 1) { assert.ok(i < 200, 'in time'); await new Promise((go) => { setTimeout(go, 10); }); } },
    allow: async () => { await s.mine('signIn'); await app.say(true); await s.until((p) => p.signIn.ready); },
    capture: async () => { const r = await post('/api/capture/slack', SLACK); assert.equal(r.status, 200); return (await readFile(join(root, 'Inbox.md'), 'utf8')).match(/- \[ \] \[(.*?) \(#shop\)\]/)[1]; },
  };
  return s;
}

test('before the yes: what Trotzdem says it gets, and what it says itself about the data', mac, async (t) => {
  const s = await setup(t);
  const { pending } = (await s.step('look', { repo: 'acme/writer-plugin' })).body.plugins;
  assert.deepEqual(pending.rights, [
    'It asks Acme Writer, an app on your Mac that has to allow Trotzdem first. Trotzdem can’t see what that app does with it.',
    'It runs apart from your notes and files.',
    'It writes the titles of tasks you make from Slack, and gets the text of the message or thread for it, where it was written and your name.',
  ]);
  assert.deepEqual(pending.privacy, example.privacy);
  await s.add();
  assert.deepEqual([(await s.info()).privacy, (await s.info()).does], [example.privacy, ['titles']]);
});

test('its title is the task’s, asked for with a key the plugin never gets', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  assert.equal((await s.info()).signIn.ready, false);
  assert.equal(await s.capture(), 'From the model here', 'nothing goes to it before the app allowed it');
  assert.equal(s.app.heard.length, 0);
  await s.allow();
  assert.deepEqual((await s.info()).signIn.waiting, false);
  assert.deepEqual(s.app.heard.find((x) => x.method === 'access.request').params, { app: 'com.example.tasks.acme-writer', name: 'Trotzdem' });
  await writeFile(join(s.dir, '../../Inbox.md'), '');
  assert.equal(await s.capture(), 'Review the prices');
  assert.equal(s.own.asked, 1);
  const { params } = s.app.heard.at(-1);
  assert.deepEqual([params.app, params.model, params.token], ['com.example.tasks.acme-writer', 'acme-1', 'secret-1']);
  assert.match(params.messages.at(-1).text, /In #shop:\nOskar Lind: @Priya Nair can you review the prices\?/);
  const files = (await Promise.all((await readdir(s.dir)).map((f) => readFile(join(s.dir, f), 'utf8')))).join('');
  for (const text of [files, JSON.stringify(await s.info())]) assert.equal(text.includes('secret-1'), false);
});

test('a plugin can’t name another app or key, call something else or learn the key', mac, async (t) => {
  const code = `export async function title(x) {
    const tries = [{ app: 'other', messages: [] }, { token: 'x', messages: [] }, { method: 'access.request' }, 'text', { system: 'x'.repeat(300000), messages: [] }];
    const said = [];
    for (const q of tries) said.push(await x.ask(q).then(() => 'went', () => 'no'));
    const a = await x.ask({ messages: [{ role: 'user', text: 'x' }] });
    return said.join('') + JSON.stringify([Object.keys(x).sort(), a]).replace(/[^a-z0-9-]/gi, ' ');
  }`;
  const s = await setup(t, { code });
  await s.add();
  await s.allow();
  const title = await s.plugins.title({ user: 'Priya', where: '#shop', messages: ['a'], prompt: [] });
  assert.match(title, /^nonononono/);
  assert.doesNotMatch(title, /secret/);
  assert.equal(s.app.heard.filter((x) => x.method === 'ask').length, 1);
});

test('when it can’t, the model here writes the title, and its page says why', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.allow();
  const title = () => s.plugins.title({ user: 'Priya', where: '#shop', messages: ['a'], prompt: [{ role: 'system', content: 's' }, { role: 'user', content: 'a' }] });
  s.app.fail = { code: 'signed_out', message: 'Acme Writer is not signed in.' };
  assert.equal(await s.capture(), 'From the model here');
  assert.equal((await s.info()).error, 'Acme Writer didn’t write the last title. The reason: Acme Writer is not signed in.');
  s.app.fail = null;
  assert.equal(await title(), 'Review the prices');
  assert.equal((await s.info()).error, null);
  s.app.models = [];
  assert.equal(await title(), null);
  assert.match((await s.info()).error, /offers no model right now/);
  s.app.models = [{ id: 'acme-1' }];
  s.app.protocol = 2;
  assert.equal(await title(), null);
  assert.match((await s.info()).error, /speaks another version/);
  s.app.protocol = 1;
  await s.app.close();
  assert.equal(await title(), null);
  assert.match((await s.info()).error, /Acme Writer isn’t open/);
});

test('nothing in its title can hide or be HTML in a note', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.allow();
  s.app.answer = 'Review\u202e <img src=x> the\u0007 prices\nand more';
  assert.equal(await s.capture(), 'Review  ‹img src=x› the  prices'.replace(/ +/g, ' '));
});

test('one that takes too long is not waited for', mac, async (t) => {
  const s = await setup(t, { titleTime: 400 });
  await s.add();
  await s.allow();
  s.app.silent = true;
  const from = Date.now();
  assert.equal(await s.capture(), 'From the model here');
  assert.ok(Date.now() - from < 3000);
  assert.match((await s.info()).error, /took too long/);
});

test('a no in the app, and a permission taken back there', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.mine('signIn');
  assert.equal((await s.info()).signIn.waiting, true);
  await s.app.say(false);
  await s.until((p) => !p.signIn.waiting);
  assert.deepEqual([(await s.info()).signIn.ready, (await s.info()).signIn.error], [false, 'Acme Writer didn’t allow it.']);
  await s.allow();
  assert.equal((await s.info()).signIn.error, null);
  s.app.tokens.clear();
  assert.equal(await s.capture(), 'From the model here');
  const { signIn } = await s.info();
  assert.deepEqual([signIn.ready, signIn.error, s.secrets.size], [false, 'Acme Writer no longer allows Trotzdem. Ask it again.', 0]);
});

test('turned off it gets nothing; removed, its key goes and an open question ends', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.allow();
  await s.mine('set', { enabled: false });
  assert.equal(await s.capture(), 'From the model here');
  assert.equal(s.app.heard.some((x) => x.method === 'ask'), false);
  await s.mine('signIn');
  await s.app.asked();
  await s.mine('remove', { tasks: 'keep' });
  for (let i = 0; s.app.waiting && i < 100; i += 1) await new Promise((ok) => { setTimeout(ok, 5); });
  assert.deepEqual([s.app.waiting, s.secrets.size, await readdir(s.dir)], [null, 0, ['plugins.json']]);
});

test('it is not checked for tasks, and nobody has to be watched for it', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.allow();
  await s.plugins.tick();
  await s.mine('check');
  assert.deepEqual([(await s.info()).error, (await s.info()).checked, s.plugins.on()], [null, null, false]);
  // Unless it is asked for what its settings can offer.
  const settings = [{ title: 'A', fields: [{ key: 'tone', type: 'choice', label: 'Tone', options: { from: 'plugin', name: 'tones' } }] }];
  const offers = await setup(t, { change: { settings } });
  await offers.add();
  assert.equal(offers.plugins.on(), true);
});

test('what went wrong with a title is on the page, but not in the log: it may have words of the message', mac, async (t) => {
  const s = await setup(t, { code: 'export async function title({ messages }) { throw new Error(messages[0]); }' });
  await s.add();
  await s.allow();
  await s.capture();
  assert.match((await s.info()).error, /review the prices/);
  assert.ok(s.own.log.some((line) => /no title/.test(line)));
  assert.doesNotMatch(s.own.log.join(), /prices/);
});

test('an update shows what it says about the data only when that changed', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  const release = async (version, change) => {
    s.repo.manifest = { ...s.repo.manifest, version, ...change };
    s.repo.commit = version.replace(/\D/g, '').padEnd(40, 'e');
    await s.mine('lookForUpdate');
    return (await s.info()).update;
  };
  assert.equal((await release('1.1.0', {})).privacy, null);
  const privacy = { ...example.privacy, keeps: 'Acme keeps it for 30 days.' };
  assert.deepEqual((await release('1.2.0', { privacy })).privacy, privacy);
  await s.mine('update', { commit: s.repo.commit });
  assert.deepEqual((await s.info()).privacy, privacy);
});

test('one that writes titles has to say what happens to the data; one for tasks may', () => {
  const desk = { does: undefined, hosts: ['desk.acme.example'], signIn: undefined };
  assert.throws(() => read({ privacy: undefined }), /has a mistake.*privacy/);
  assert.equal(read({ ...desk, privacy: undefined }).privacy, undefined);
  assert.deepEqual(read(desk).privacy, example.privacy);
  const bad = (change) => assert.throws(() => read({ privacy: { ...example.privacy, ...change } }), RangeError, JSON.stringify(change));
  for (const k of ['consent', 'sends', 'to', 'keeps']) { bad({ [k]: undefined }); bad({ [k]: 'x'.repeat(201) }); }
  for (const page of ['http://acme.example', 'javascript:alert(1)', 'https://a:b@acme.example', 5]) bad({ page });
  bad({ more: 'x' });
  assert.equal(read({ privacy: { ...example.privacy, page: undefined } }).privacy.page, undefined);
  assert.equal(read({ privacy: { ...example.privacy, sends: 'a\n b\u202e' } }).privacy.sends, 'a b');
});

test('what it does, and which app it asks, is one of a few things', () => {
  const bad = (change) => assert.throws(() => read(change), RangeError, JSON.stringify(change));
  for (const does of [[], ['files'], 'titles', ['titles', 'notes']]) bad({ does });
  // What is about tasks is nothing for one that makes none.
  bad({ sets: ['project'] });
  bad({ touches: ['top3'] });
  // Without an app it has to name a server.
  bad({ signIn: undefined });
  for (const socket of ['/var/run/x.sock', '~/../x.sock', '~/a/../../x.sock', '~x.sock', '~/x', '~/a//x.sock', '~/a\nb.sock', undefined]) bad({ signIn: { ...example.signIn, socket } });
  bad({ signIn: { ...example.signIn, name: '' } });
  bad({ signIn: { ...example.signIn, token: 'x' } });
  // What was there before stays as it was, so an update that changes nothing is none.
  assert.equal('does' in read({ does: ['tasks'], hosts: ['desk.acme.example'] }), false);
});

test('to write titles, or to ask another app, is a new right', () => {
  const both = { does: ['tasks', 'titles'] };
  const before = read({ does: ['tasks'] });
  assert.deepEqual(newRights(before, read(both)), ['It writes the titles of tasks you make from Slack, and gets the text of the message or thread for it, where it was written and your name.']);
  const settings = [{ title: 'A', fields: [{ key: 'a', type: 'text', label: 'A' }] }];
  assert.deepEqual(newRights(read(), read({ settings })), ['It gets what you choose in its settings, and could send that to Acme Writer.']);
  assert.match(rightsOf(read({ settings }))[1], /^It runs apart from your notes and files\. It does get what you choose in its settings/);
  assert.match(newRights(read(), read({ signIn: { ...example.signIn, socket: '~/other.sock' } })).join(), /^It asks Acme Writer/);
  assert.equal(rightsOf(read({ hosts: ['acme.example'] }))[1], 'It also exchanges data with acme.example.');
  assert.deepEqual(newRights(read(), read()), []);
});
