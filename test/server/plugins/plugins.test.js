// Plugins from adding to removing, with the example and a stand-in for its service and for GitHub.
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
import { fakeDesk, ticket } from './fake-desk.js';

const mac = { skip: process.platform !== 'darwin' };
const here = new URL('../../../examples/plugin/', import.meta.url);
const [MANIFEST, CODE] = await Promise.all(['trotzdem.json', 'plugin.js'].map((f) => readFile(new URL(f, here), 'utf8')));
const example = JSON.parse(MANIFEST);

async function setup(t, { notes = '', change = (m) => m } = {}) {
  const desk = await fakeDesk(t);
  const root = await mkdtemp(join(tmpdir(), 'tro-plugins-'));
  await writeFile(join(root, 'Inbox.md'), notes);
  const vault = new Vault(root);
  await vault.load();
  const clock = { now: Date.parse('2026-12-15T09:00:00Z') };
  const local = (text) => text.replaceAll('https://desk.acme.example/api', `${desk.origin}/api`).replaceAll('"desk.acme.example"', `"${desk.host}"`);
  const repo = { commit: 'a'.repeat(40), files: { 'trotzdem.json': local(JSON.stringify(change(structuredClone(example)))), 'plugin.js': local(CODE) } };
  const secrets = new Map();
  const keychain = { get: async (k) => secrets.get(k) ?? null, set: async (k, v) => { secrets.set(k, v); }, remove: async (k) => { secrets.delete(k); } };
  // asked: what of the repository was asked for; down: what GitHub says instead of an answer.
  const gh = { asked: [], down: null, wait: null };
  const answerOf = (path) => (!path.startsWith('/repos/acme/desk-plugin/') ? null : path.includes('/commits/') ? repo.commit : repo.files[path.match(/contents\/([^?]+)/)[1]] ?? null);
  const github = async (path) => {
    gh.asked.push(path);
    await gh.wait;
    if (gh.down) throw new RangeError(gh.down);
    return answerOf(path);
  };
  const settings = await openSettings(join(root, '.s/settings.json'));
  const sources = createSources({ notes: () => api.notes, tasks: () => vault.tasks(), state: await openOffers(join(root, '.s/sources.json')), today: () => '2026-12-15', now: () => clock.now });
  const dir = join(root, '.s/plugins');
  const open = () => createPlugins({ dir, github, keychain, sources, tasks: () => vault.tasks(), now: () => clock.now, insecure: true });
  let plugins = await open();
  let api;
  let n = 0;
  const wire = () => { api = createApi({ vault, settings, sources, plugins, today: () => '2026-12-15', now: () => clock.now, inbox: 'Inbox.md', pinsFile: 'pins.md', newId: () => `tro-p${++n}` }); };
  wire();
  const post = async (path, body = {}) => api.handle({ method: 'POST', path, body, query: {} });
  const s = {
    desk, gh, root, vault, clock, repo, secrets, dir, post,
    step: async (step, body = {}) => { const r = await post('/api/plugins', { step, ...body }); await plugins.idle(); return r; },
    mine: async (step = 'set', body = {}) => s.step(step, { id: 'acme-desk', ...body }),
    info: async () => (await plugins.info()).list[0],
    view: async () => (await api.handle({ method: 'GET', path: '/api/view', query: {} })).body,
    line: async () => (await s.view()).update,
    release: (version, more = {}) => {
      repo.files['trotzdem.json'] = JSON.stringify({ ...JSON.parse(repo.files['trotzdem.json']), version, ...more });
      repo.commit = version.replace(/\D/g, '').padEnd(40, 'e');
    },
    file: (f = 'Inbox.md') => readFile(join(root, f), 'utf8'),
    tick: () => plugins.tick(),
    away: (is) => plugins.presence(is),
    restart: async () => { plugins = await open(); wire(); },
    add: async () => {
      await s.step('look', { repo: 'acme/desk-plugin' });
      assert.equal((await s.step('install', { commit: repo.commit })).status, 200);
    },
    signIn: async () => {
      const { body: { open: url } } = await s.mine('signIn');
      const page = await fetch(url);
      await plugins.idle();
      return { url, page: await page.text() };
    },
  };
  return s;
}

test('what it says it may do is what is asked about, and nothing of it is kept before the yes', mac, async (t) => {
  const s = await setup(t);
  const { status, body } = await s.step('look', { repo: 'https://github.com/acme/desk-plugin' });
  assert.equal(status, 200);
  const { pending } = body.plugins;
  assert.equal(pending.name, 'Acme Desk');
  const at = new URL(s.desk.origin).host;
  assert.deepEqual(pending.rights, [
    `It uses your account at ${at} and can do there whatever you can. You sign in with your browser; the plugin never sees your password.`,
    `It runs apart from your notes and files. It does get what you choose in its settings, and could send that to ${at}.`,
    'It creates tasks in your inbox and can fill in their project, area, tags, person, priority and due date. Once a task no longer needs you, it is removed, unless you have changed it.',
    'It asks to put tasks in your top 3 and to pin tasks. Both are off until you allow them.',
  ]);
  assert.deepEqual(await readdir(s.dir).catch(() => []), []);
  // Yes only to what was shown.
  assert.equal((await s.step('install', { commit: 'b'.repeat(40) })).status, 400);
  assert.equal((await s.step('install', { commit: s.repo.commit })).status, 200);
  assert.equal((await s.step('look', { repo: 'acme/desk-plugin' })).status, 400, 'twice');
  for (const repo of ['nothing', '../x/y', 'acme/none', 'a/b/c']) assert.equal((await s.step('look', { repo })).status, 400, repo);
});

test('signed in in the browser; the plugin never sees the token', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  assert.equal((await s.info()).signIn.ready, false);
  const { url, page } = await s.signIn();
  assert.match(page, /You’re signed in/);
  const q = new URL(url).searchParams;
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('resource'), `${s.desk.origin}/api`);
  const info = await s.info();
  assert.deepEqual([info.signIn.ready, info.error, info.checked !== null], [true, null, true]);
  const secret = JSON.parse(s.secrets.get('plugin:acme-desk'));
  assert.ok(s.desk.access.has(secret.access));
  // Neither in the files beside the settings nor in what the page gets.
  const files = (await Promise.all((await readdir(s.dir)).map((f) => readFile(join(s.dir, f), 'utf8')))).join('');
  for (const text of [files, JSON.stringify(info)]) for (const x of [secret.access, secret.refresh]) assert.equal(text.includes(x), false);
  // The page the browser came back to is gone.
  await assert.rejects(fetch(q.get('redirect_uri')));
});

test('someone else’s answer is no sign-in, nor is a server without PKCE or one that registers elsewhere', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  const { body: { open: url } } = await s.mine('signIn');
  const back = new URL(url).searchParams.get('redirect_uri');
  assert.equal((await fetch(`${back}?code=x&state=wrong`)).status, 404);
  assert.equal(s.secrets.size, 0);
  s.desk.pkce = [];
  assert.match((await s.mine('signIn')).body.error, /PKCE/);
  s.desk.pkce = ['S256'];
  s.desk.register = 'https://elsewhere.example/register';
  assert.match((await s.mine('signIn')).body.error, /elsewhere\.example, an address it hadn’t listed/);
});

test('a sign-in that ends is renewed, and one that can’t be asks for a new one', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.signIn();
  const first = JSON.parse(s.secrets.get('plugin:acme-desk')).access;
  s.desk.access.clear();
  await s.mine('check');
  assert.equal((await s.info()).error, null);
  assert.notEqual(JSON.parse(s.secrets.get('plugin:acme-desk')).access, first);
  s.desk.access.clear();
  s.desk.refresh.clear();
  await s.mine('check');
  const { signIn } = await s.info();
  assert.deepEqual([signIn.ready, signIn.error], [false, 'Your sign-in to Acme Desk has expired. Sign in again.']);
});

test('what was there before makes no task until one asks for it; what comes later does, with what the tables say', mac, async (t) => {
  const s = await setup(t);
  s.desk.tickets = [ticket(1, { waiting_since: '2026-12-14T10:00:00Z', title: 'Old one' })];
  await s.add();
  await s.signIn();
  assert.equal(await s.file(), '');
  assert.equal((await s.info()).skipped, 1);
  assert.deepEqual((await s.info()).options.customers.map((o) => o.label), ['Bakery & Sons', 'Florist']);
  await s.mine('set', { row: { key: 'customers', of: 'bakery', value: { project: 'bakery', area: 'work', tags: ['#shop'] } } });
  s.desk.tickets.push(ticket(2, { title: 'The <img src=x> prices #now are\nwrong', due: '2026-12-18' }));
  await s.mine('check');
  assert.ok((await s.file()).startsWith('- [ ] The ‹img src=x› prices \\#now are wrong [Desk 2](https://desk.acme.example/t/2) '), await s.file());
  const [task] = s.vault.tasks();
  assert.deepEqual([[...task.tags].sort(), task.priority, task.due], [['#a/work', '#p/bakery', '#shop'], '1', '2026-12-18']);
  await s.mine('all');
  assert.match(await s.file(), /Old one/);
});

test('a task goes when nobody waits any more, unless someone touched it; a plugin that fails takes nothing', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.signIn();
  s.desk.tickets = [ticket(1, { title: 'One' }), ticket(2, { title: 'Two' })];
  await s.mine('check');
  const two = s.vault.tasks().find((x) => x.description.includes('Two'));
  await s.post('/api/act', { id: two.id, raw: two.raw, action: 'tier', value: 'now' });
  s.desk.extra = (q, r, u) => u.pathname.startsWith('/api/') && (r.writeHead(500).end('{}'), true);
  await s.mine('check');
  assert.match((await s.info()).error, /answered 500/);
  assert.match(await s.file(), /One[^]*Two/);
  s.desk.extra = null;
  s.desk.tickets.forEach((x) => { x.waiting_for = 'the customer'; });
  await s.mine('check');
  assert.doesNotMatch(await s.file(), /One/);
  assert.match(await s.file(), /Two/);
  // ⌘Z is about the key first, then about the task.
  await s.post('/api/undo');
  await s.post('/api/undo');
  assert.match(await s.file(), /One/);
});

test('top 3 and pins only with a yes of their own; it hears about a no and works without', mac, async (t) => {
  const s = await setup(t);
  s.repo.files['plugin.js'] = `let n; export const news = ({ allowed }) => ({ items: [{ id: 'x' + JSON.stringify(allowed), url: 'https://desk.acme.example/' + allowed.top3 + allowed.pins, title: 'T ' + allowed.top3 + allowed.pins, at: '2026-12-15T10:00:00Z', set: { top3: true, pin: true, priority: '1', due: 'soon' } }] }); export const state = () => ({ gone: [] }); export const options = () => []`;
  await s.add();
  await s.signIn();
  let [task] = s.vault.tasks();
  assert.deepEqual([task.tags, task.priority], [[], '0']);
  await s.mine('set', { allowed: { top3: true } });
  await s.mine('set', { allowed: { pins: true } });
  task = s.vault.tasks().find((x) => x.description.includes('T truetrue'));
  assert.deepEqual([[...task.tags].sort(), task.due], [['#now', '#top3'], '2026-12-15']);
  assert.match(await s.file('pins.md'), new RegExp(`Inbox#\\^${task.blockId}`));
  assert.equal((await s.mine('set', { allowed: { everything: true } })).status, 400);
});

test('an update needs a yes, and says which rights are new', mac, async (t) => {
  const s = await setup(t, { change: (m) => ({ ...m, touches: ['pins'] }) });
  await s.add();
  await s.signIn();
  await s.mine('set', { allowed: { pins: true } });
  const m = JSON.parse(s.repo.files['trotzdem.json']);
  s.repo.files['trotzdem.json'] = JSON.stringify({ ...m, version: '1.1.0', touches: ['pins', 'top3'], hosts: [...m.hosts, 'files.acme.example'], signIn: { ...m.signIn, scope: 'tickets:write' } });
  s.repo.commit = 'c'.repeat(40);
  await s.mine('lookForUpdate');
  const { version, update } = await s.info();
  assert.equal(version, '1.0.0');
  assert.deepEqual([update.version, update.changes], ['1.1.0', [
    `It uses your account at ${new URL(s.desk.origin).host} and can do there whatever you can. You sign in with your browser; the plugin never sees your password.`,
    'It also exchanges data with files.acme.example.', 'It asks to put tasks in your top 3. That is off until you allow it.',
  ]]);
  await s.mine('update', { commit: update.commit });
  const after = await s.info();
  assert.deepEqual([after.version, after.update, after.allowed], ['1.1.0', null, { top3: false, pins: true }]);
  // It signs in for more, so that is a new sign-in.
  assert.equal(after.signIn.ready, false);
});

test('an update that swaps a switch for a choice and asks for one right more keeps the sign-in, the tables and the rights given', mac, async (t) => {
  const s = await setup(t, { change: (m) => ({ ...m, touches: ['top3'] }) });
  await s.add();
  await s.signIn();
  await s.mine('set', { allowed: { top3: true }, settings: { top3: true }, row: { key: 'customers', of: 'bakery', value: { project: 'bakery', area: 'work' } } });
  const m = JSON.parse(s.repo.files['trotzdem.json']);
  const fields = m.settings[1].fields.filter((f) => f.key !== 'top3');
  fields.push({ key: 'special', type: 'choice', label: 'Urgent ones', options: [{ value: 'nothing' }, { value: 'top3', needs: 'top3' }, { value: 'pin', needs: 'pins' }] });
  s.repo.files['trotzdem.json'] = JSON.stringify({ ...m, version: '1.1.0', touches: ['top3', 'pins'], settings: [m.settings[0], { ...m.settings[1], fields }] });
  s.repo.commit = 'd'.repeat(40);
  await s.mine('lookForUpdate');
  assert.equal((await s.info()).update.changes.length, 1);
  assert.equal((await s.mine('update', { commit: s.repo.commit })).status, 200);
  await s.restart();
  const p = await s.info();
  assert.deepEqual([p.version, p.signIn.ready, p.allowed, p.error], ['1.1.0', true, { top3: true, pins: false }, null]);
  assert.deepEqual([p.settings.customers, p.settings.special, p.settings.top3], [{ bakery: { project: 'bakery', area: 'work' } }, 'nothing', undefined]);
  assert.equal((await s.mine('set', { settings: { special: 'pin' } })).status, 200);
  assert.equal((await s.info()).settings.special, 'pin');
});

test('a choice can only need a right the plugin asks for', () => {
  const settings = (needs) => [{ title: 'A', fields: [{ key: 'a', type: 'choice', label: 'A', options: [{ value: 'x', needs }] }] }];
  const read = (touches, needs) => readManifest(JSON.stringify({ ...JSON.parse(MANIFEST), touches, settings: settings(needs) }));
  assert.equal(read(['pins'], 'pins').settings[0].fields[0].options[0].needs, 'pins');
  assert.throws(() => read(['top3'], 'pins'), RangeError);
  assert.throws(() => read([], 'files'), RangeError);
});

test('a file changed on this Mac does not run', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.signIn();
  await writeFile(join(s.dir, 'acme-desk.js'), 'export const news = () => ({ items: [] })');
  await s.mine('check');
  assert.match((await s.info()).error, /changed this plugin’s file/);
});

for (const what of ['keep', 'take']) {
  test(`removed: its tasks ${what === 'keep' ? 'stay' : 'go, but for touched ones'}, and nothing else is left of it`, mac, async (t) => {
    const s = await setup(t);
    await s.add();
    await s.signIn();
    s.desk.tickets = [ticket(1, { title: 'One' }), ticket(2, { title: 'Two' })];
    await s.mine('check');
    const two = s.vault.tasks().find((x) => x.description.includes('Two'));
    await s.post('/api/act', { id: two.id, raw: two.raw, action: 'tier', value: 'now' });
    assert.equal((await s.info()).untouched, 1);
    await s.mine('remove', { tasks: what });
    assert.equal(/One/.test(await s.file()), what === 'keep');
    assert.match(await s.file(), /Two/);
    assert.equal(s.secrets.size, 0);
    assert.deepEqual(await readdir(s.dir), ['plugins.json']);
    await s.restart();
    assert.equal(await s.info(), undefined);
  });
}

test('it goes on after a restart, once every five minutes, and hourly while nobody is there', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  await s.signIn();
  await s.restart();
  assert.equal((await s.info()).signIn.ready, true);
  const rounds = async (minutes) => {
    const before = s.desk.requests.length;
    for (let i = 0; i < minutes; i++) { s.clock.now += 60_000; await s.tick(); }
    return s.desk.requests.slice(before).filter((r) => r.path.startsWith('/api/tickets?')).length;
  };
  assert.equal(await rounds(20), 4);
  s.away(true);
  assert.equal(await rounds(120), 2);
  await s.mine('set', { enabled: false });
  s.away(false);
  assert.equal(await rounds(20), 0);
});

test('a manifest with anything unknown, a private address or a missing name is refused', () => {
  const bad = (change) => assert.throws(() => readManifest(JSON.stringify({ ...structuredClone(example), ...change })), RangeError, JSON.stringify(change));
  readManifest(MANIFEST);
  bad({ shell: true });
  bad({ trotzdem: 2 });
  bad({ id: 'github' });
  bad({ id: '../x' });
  for (const host of ['localhost', '127.0.0.1', '10.0.0.1', 'nas.local', '*.acme.example', 'x.example:8080', 'x', '[::1]']) bad({ hosts: ['desk.acme.example', host] });
  bad({ signIn: { type: 'oauth', resource: 'https://other.example/api' } });
  bad({ signIn: { type: 'oauth', resource: 'http://desk.acme.example/api' } });
  bad({ main: '../../x.js' });
  bad({ touches: ['notes'] });
  bad({ settings: [{ title: 'A', fields: [{ key: '__proto__', type: 'text', label: 'x' }] }] });
  bad({ settings: [{ title: 'A', fields: [{ key: 'a', type: 'html', label: 'x' }] }] });
  bad({ name: '' });
  for (const changes of ['New', [], [''], [1], [{ text: 'New' }], ['x'.repeat(161)], Array(6).fill('New')]) bad({ changes });
  assert.throws(() => readManifest('{'), RangeError);
  const m = readManifest(MANIFEST);
  assert.equal(rightsOf(m).length, 4);
  assert.deepEqual(newRights(m, m), []);
});

test('a right that is new shows, and only that, also where the sentence was there before', () => {
  const read = (change) => readManifest(JSON.stringify({ ...structuredClone(example), sets: ['project'], touches: ['top3'], ...change }));
  const more = (change, before = {}) => newRights(read(before), read(change));
  assert.deepEqual(more({ sets: ['project', 'due'] }), ['It can also fill in the due date of its tasks.']);
  assert.deepEqual(more({ touches: ['top3', 'pins'] }), ['It asks to pin tasks. That is off until you allow it.']);
  const [a, b] = ['files.acme.example', 'mail.acme.example'];
  assert.deepEqual(more({ hosts: [...example.hosts, a, b] }, { hosts: [...example.hosts, a] }), [`It also exchanges data with ${b}.`]);
  // The same way to sign in, at another of its servers.
  const at = (host) => ({ hosts: [a, b], signIn: { type: 'token', host } });
  assert.match(more(at(b), at(a)).join(), /^It uses your account at mail\.acme\.example/);
  assert.match(more({ signIn: { ...example.signIn, scope: 'tickets:write' } }).join(), /^It uses your account/);
  // Less than before is nothing new.
  assert.deepEqual(more({ sets: [], touches: [] }), []);
  assert.deepEqual(rightsOf(read({ signIn: undefined, hosts: [a] }))[0], `It exchanges data with ${a}, without an account.`);
});

test('a plugin made for a newer Trotzdem says so; one with a mistake says that', () => {
  const read = (change) => () => readManifest(JSON.stringify({ ...structuredClone(example), ...change }));
  for (const change of [{ later: true }, { trotzdem: 2 }]) assert.throws(read(change), /needs a newer Trotzdem.*For its maker/, JSON.stringify(change));
  for (const change of [{ trotzdem: 0 }, { name: '' }]) assert.throws(read(change), /has a mistake.*For its maker/, JSON.stringify(change));
});

const HOUR = 60 * 60_000;

test('only a finished look for a new version counts for the day; after a failed one it looks again in an hour, also after a restart', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  const first = (await s.info()).looked;
  assert.equal(first, '2026-12-15T09:00:00.000Z');
  s.release('1.1.0');
  s.gh.down = 'GitHub can’t be reached';
  s.gh.asked.length = 0;
  s.clock.now += 24 * HOUR;
  await s.tick();
  assert.deepEqual([s.gh.asked.length, (await s.info()).looked, (await s.info()).lookError], [1, first, 'GitHub can’t be reached']);
  s.gh.down = null;
  s.clock.now += 30 * 60_000;
  await s.tick();
  await s.restart();
  await s.tick();
  assert.equal(s.gh.asked.length, 1);
  s.clock.now += 31 * 60_000;
  await s.tick();
  const now = await s.info();
  assert.deepEqual([now.update.version, now.looked, now.lookError], ['1.1.0', new Date(s.clock.now).toISOString(), null]);
  s.gh.asked.length = 0;
  s.clock.now += 2 * HOUR;
  await s.tick();
  assert.equal(s.gh.asked.length, 0);
});

test('a look by hand that fails is no error of the page: the row says it, and that it is checking', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  let go;
  s.gh.wait = new Promise((ok) => { go = ok; });
  const looks = s.mine('lookForUpdate');
  await new Promise((ok) => { setTimeout(ok, 20); });
  assert.equal((await s.info()).looking, true);
  s.gh.down = 'GitHub asks to wait. Try again in a few minutes.';
  go();
  assert.equal((await looks).status, 200);
  assert.deepEqual([(await s.info()).looking, (await s.info()).lookError], [false, s.gh.down]);
});

test('nothing new costs one question; the page looks when it opens, but not again within minutes', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  s.gh.asked.length = 0;
  await s.step('opened');
  assert.equal(s.gh.asked.length, 0);
  s.clock.now += 6 * 60_000;
  await s.step('opened');
  await s.step('opened');
  assert.deepEqual(s.gh.asked, ['/repos/acme/desk-plugin/commits/HEAD']);
  s.gh.down = 'GitHub can’t be reached';
  s.clock.now += 6 * 60_000;
  await s.step('opened');
  await s.step('opened');
  assert.equal(s.gh.asked.length, 2);
  // Another commit with the same files is no new version, and is read once.
  s.gh.down = null;
  s.repo.commit = 'b'.repeat(40);
  s.clock.now += 6 * 60_000;
  await s.step('opened');
  assert.equal((await s.info()).update, null);
  s.gh.asked.length = 0;
  s.clock.now += 6 * 60_000;
  await s.step('opened');
  assert.equal(s.gh.asked.length, 1);
});

test('a new version is one line over the list until it is put off, which holds for that version', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  assert.equal(await s.line(), null);
  s.release('1.1.0');
  await s.mine('lookForUpdate');
  const line = { state: 'plugin', id: 'acme-desk', name: 'Acme Desk', next: '1.1.0', commit: s.repo.commit, says: false };
  assert.deepEqual(await s.line(), line);
  assert.equal((await s.info()).version, '1.0.0');
  await s.mine('later', { commit: s.repo.commit });
  assert.equal(await s.line(), null);
  await s.restart();
  assert.equal(await s.line(), null);
  assert.equal((await s.info()).update.version, '1.1.0', 'still offered in the settings');
  s.release('1.2.0');
  await s.mine('lookForUpdate');
  assert.deepEqual(await s.line(), { ...line, next: '1.2.0', commit: s.repo.commit });
  // Taken back by its maker.
  s.release('1.0.0');
  s.repo.commit = 'a'.repeat(40);
  await s.mine('lookForUpdate');
  assert.deepEqual([await s.line(), (await s.info()).update], [null, null]);
  s.release('1.2.0');
  await s.mine('lookForUpdate');
  // One that is off says nothing.
  await s.mine('set', { enabled: false });
  assert.equal(await s.line(), null);
  await s.mine('set', { enabled: true });
  await s.mine('update', { commit: s.repo.commit });
  assert.deepEqual([(await s.info()).version, await s.line()], ['1.2.0', null]);
});

test('a plugin can say in a few plain lines what changed in a version', mac, async (t) => {
  const s = await setup(t);
  await s.add();
  s.release('1.1.0', { changes: ['Urgent tickets\n can be\u202e pinned', '<b>Quicker</b>'] });
  await s.mine('lookForUpdate');
  assert.deepEqual((await s.info()).update.says, ['Urgent tickets can be pinned', '<b>Quicker</b>']);
  assert.equal((await s.line()).says, true);
  await s.mine('update', { commit: s.repo.commit });
  // The next one says nothing: what the last one said is not repeated.
  s.release('1.2.0', { changes: undefined });
  await s.mine('lookForUpdate');
  assert.deepEqual([(await s.info()).update.says, (await s.line()).says], [[], false]);
});

test('the Mac app says whether someone is there while a plugin is on, also without GitHub', mac, async (t) => {
  const s = await setup(t);
  const watched = async () => (await s.view()).presence;
  assert.equal(await watched(), false);
  await s.add();
  assert.equal(await watched(), true);
  assert.deepEqual((await s.post('/api/presence', { away: true })).body, { ok: true });
  await s.mine('set', { enabled: false });
  assert.equal(await watched(), false);
});
