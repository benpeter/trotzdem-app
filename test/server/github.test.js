import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { createGithub, openState } from '../../server/github.js';
import { openSettings } from '../../server/settings.js';
import { fakeGithub, issue, merged, pr } from './fake-github.js';

const PRIYA = 'ghp_priya0000000000000000000000000000000';
const OSKAR = 'github_pat_oskar000000000000000000000000';
const link = (ref, kind = 'pull') => `[${ref.split('/')[1].replace('#', ' ')}](https://github.com/${ref.replace('#', `/${kind}/`)})`;

// The keychain in memory. fail: a message for the next call.
function fakeKeychain() {
  const items = new Map();
  const k = {
    items,
    fail: null,
    get: async (id) => { if (k.fail) throw new Error(k.fail); return items.get(id) ?? null; },
    set: async (id, token) => { if (k.fail) throw new Error(k.fail); items.set(id, token); },
    remove: async (id) => { items.delete(id); },
  };
  return k;
}

async function setup(t, note, { nodes, tokens, on = true, add = Object.keys(tokens), cli = null, dir = null, keychain = fakeKeychain(), gh = null } = {}) {
  const fake = gh ?? await fakeGithub(t, { nodes, tokens });
  const root = dir ?? await mkdtemp(join(tmpdir(), 'tro-github-'));
  if (!dir) await writeFile(join(root, 'a.md'), note);
  const vault = new Vault(root);
  await vault.load();
  const settings = await openSettings(join(root, '.settings.json'));
  const clock = { now: Date.parse('2026-12-15T09:00:00Z') };
  const said = [];
  const github = createGithub({
    api: fake.api, tasks: () => vault.tasks(), settings: () => settings.get().github, save: (patch) => settings.set({ github: patch }),
    state: await openState(join(root, '.github.json')), keychain, cli, now: () => clock.now, log: (x) => said.push(x),
  });
  const api = createApi({ vault, settings, github, today: () => '2026-12-15', inbox: 'Inbox.md', pinsFile: 'pins.md' });
  const call = async (method, path, body = null, query = {}) => {
    const r = await api.handle({ method, path, query, body });
    return r;
  };
  const post = (path, body = {}) => call('POST', path, body);
  if (on && !dir) {
    await settings.set({ github: { enabled: true } });
    for (const token of add) assert.equal((await post('/api/github/accounts', { token })).status, 200);
    await github.idle();
    fake.requests.length = 0;
  }
  const view = async () => (await call('GET', '/api/view')).body;
  const all = async () => { const v = await view(); return [v.active, ...v.sections.flatMap((s) => s.tasks)].filter(Boolean); };
  const s = {
    ...fake, dir: root, vault, settings, github, call, post, clock, said, keychain, view, fake,
    find: async (text) => (await all()).find((x) => x.text.startsWith(text)),
    sections: async () => Object.fromEntries((await view()).sections.map((x) => [x.id, x.tasks.map((y) => y.text.split(' ')[0])])),
    accounts: async () => (await call('GET', '/api/settings')).body.github.accounts,
    states: async () => (await all()).flatMap((x) => x.refs.map((r) => `${r.key} ${r.state}`)),
    later: async (minutes, opts = { all: true }) => { clock.now += minutes * 60_000; fake.requests.length = 0; await github.check(opts); },
    act: async (text, action, value) => {
      const x = await s.find(text);
      const r = await post('/api/act', { id: x.id, raw: x.raw, action, value });
      assert.equal(r.status, 200, r.body.error);
      return r;
    },
  };
  return s;
}
const reads = (...repos) => ({ login: 'priya', repos });

test('off: nothing is asked of GitHub, tasks have no states, and an account can not be added', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #wf\n`, { on: false, nodes: { 'acme/web#1': merged() }, tokens: { [PRIYA]: reads('acme/web') } });
  await s.github.check({ all: true });
  await s.github.tick();
  await s.github.opened();
  assert.equal((await s.post('/api/github/accounts', { token: PRIYA })).status, 400);
  assert.deepEqual(s.requests, []);
  assert.deepEqual((await s.find('Header')).refs, []);
  assert.deepEqual(await s.sections(), { waiting: ['Header'] });
});

test('one query reads every link of the open tasks once; what can not be found leaves the rest', async (t) => {
  const s = await setup(t, [
    `- [ ] A ${link('acme/web#1')} and acme/api#7 #now`, `- [ ] B ${link('acme/web#1')} #now`, `- [ ] C ${link('acme/gone#3')} #now`,
    `- [x] D ${link('acme/web#9')} #now`, `- [ ] E ${link('acme/web#404')} #now`,
  ].join('\n'), {
    nodes: { 'acme/web#1': pr({ statusCheckRollup: { state: 'FAILURE' }, reviewDecision: 'APPROVED' }), 'acme/api#7': issue({ state: 'CLOSED', stateReason: 'NOT_PLANNED', closedAt: 'x' }) },
    tokens: { [PRIYA]: reads('acme/web', 'acme/api') },
  });
  await s.later(5);
  assert.equal(s.requests.length, 1);
  assert.deepEqual(s.requests[0].asked.sort(), ['acme/api#7', 'acme/gone#3', 'acme/web#1', 'acme/web#404']);
  assert.doesNotMatch(s.requests[0].query, /mutation/);
  const [web] = (await s.find('A')).refs;
  assert.equal(web.checks, 'failed');
  assert.equal(web.review, 'approved');
  assert.deepEqual(await s.states(), ['acme/web#1 open', 'acme/api#7 not_planned', 'acme/web#1 open']);
  const { github } = (await s.call('GET', '/api/settings')).body;
  assert.deepEqual([github.links, github.read], [4, 2]);
});

test('merged or closed: a waiting task comes back under Today; with some still open it waits; the notes stay as they are', async (t) => {
  const note = [
    `- [ ] Header ${link('acme/web#1')} #wf`, `- [ ] Both ${link('acme/web#1')} ${link('acme/web#2')} #wf`, `- [ ] Issue ${link('acme/web#3', 'issues')} #wf`,
    `- [ ] Mine ${link('acme/web#1')} #now`, '- [ ] Plain #wf',
  ].join('\n');
  const s = await setup(t, note, { nodes: { 'acme/web#1': pr(), 'acme/web#2': pr(), 'acme/web#3': issue() }, tokens: { [PRIYA]: reads('acme/web') } });
  assert.deepEqual(await s.sections(), { now: ['Mine'], waiting: ['Header', 'Both', 'Issue', 'Plain'] });
  s.nodes['acme/web#1'] = merged();
  s.nodes['acme/web#3'] = issue({ state: 'CLOSED', closedAt: '2026-12-15T08:00:00Z' });
  await s.later(5);
  assert.deepEqual(await s.sections(), { today: ['Header', 'Issue'], now: ['Mine'], waiting: ['Both', 'Plain'] });
  assert.equal((await s.find('Header')).back, 'merged');
  assert.equal((await s.find('Issue')).back, 'closed');
  assert.equal((await s.find('Mine')).back, null);
  s.nodes['acme/web#2'] = pr({ state: 'CLOSED', closedAt: '2026-12-15T09:05:00Z' });
  await s.later(5);
  assert.equal((await s.find('Both')).back, 'closed');
  assert.equal(await readFile(join(s.dir, 'a.md'), 'utf8'), note);
});

test('back until the task is changed: the same event does not bring it back, not after a restart either; undo does', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #wf\n- [ ] Footer ${link('acme/web#1')} #wf\n`, { nodes: { 'acme/web#1': merged() }, tokens: { [PRIYA]: reads('acme/web') } });
  const again = () => setup(t, null, { dir: s.dir, gh: s.fake, keychain: s.keychain, tokens: s.tokens });
  assert.deepEqual(await s.sections(), { today: ['Header', 'Footer'] });
  assert.deepEqual(await (await again()).sections(), { today: ['Header', 'Footer'] });
  await s.act('Header', 'priority', '1');
  assert.deepEqual(await s.sections(), { today: ['Footer'], waiting: ['Header'] });
  assert.deepEqual((await s.find('Header')).refs.map((r) => r.state), ['merged']);
  await s.later(5);
  assert.deepEqual(await s.sections(), { today: ['Footer'], waiting: ['Header'] });
  const s2 = await again();
  await s2.later(10);
  assert.deepEqual(await s2.sections(), { today: ['Footer'], waiting: ['Header'] });
  await s.post('/api/undo');
  assert.deepEqual(await s.sections(), { today: ['Header', 'Footer'] });
});

test('a link to the task (a block id) is no change; w on a task whose pull request is merged already does not send it back', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #wf\n- [ ] Mine ${link('acme/web#2')} #now\n`, { nodes: { 'acme/web#1': merged(), 'acme/web#2': merged() }, tokens: { [PRIYA]: reads('acme/web') } });
  await s.act('Header', 'link');
  await s.act('Mine', 'wf');
  await s.later(5);
  assert.deepEqual(await s.sections(), { today: ['Header'], waiting: ['Mine'] });
});

test('reopened: the task waits again, and the next merge brings it back', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #wf\n`, { nodes: { 'acme/web#1': pr({ state: 'CLOSED', closedAt: '2026-12-14T10:00:00Z' }) }, tokens: { [PRIYA]: reads('acme/web') } });
  await s.act('Header', 'priority', '1');
  s.nodes['acme/web#1'] = pr();
  await s.later(5);
  assert.deepEqual(await s.sections(), { waiting: ['Header'] });
  s.nodes['acme/web#1'] = merged('2026-12-15T09:07:00Z');
  await s.later(5);
  assert.deepEqual(await s.sections(), { today: ['Header'] });
  s.nodes['acme/web#1'] = pr();
  await s.later(5);
  assert.deepEqual(await s.sections(), { waiting: ['Header'] });
});

test('when GitHub can not be reached or read, the last state stays and says when it was read; nothing becomes closed', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #wf\n- [ ] New ${link('acme/web#2')} #wf\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
  const read = '2026-12-15T09:00:00.000Z';
  for (const [fail, missed, state] of [['down', 'unreachable', 'unreachable'], ['error', 'unreachable', 'unreachable'], ['expired', 'unreachable', 'refused'], ['redirect', 'unreachable', 'unreachable']]) {
    s.tokens[PRIYA].fail = fail;
    await s.later(60);
    const [r] = (await s.find('Header')).refs;
    assert.deepEqual([r.state, r.read, r.missed], ['open', read, missed], fail);
    assert.deepEqual((await s.find('New')).refs, []);
    assert.equal((await s.accounts())[0].state, state, fail);
  }
  s.tokens[PRIYA].fail = null;
  s.tokens[PRIYA].repos = [];
  await s.later(60);
  assert.equal((await s.find('Header')).refs[0].missed, 'unreadable');
  assert.deepEqual(await s.sections(), { waiting: ['Header', 'New'] });
  s.tokens[PRIYA].repos = ['acme/web'];
  await s.later(60);
  assert.equal((await s.find('Header')).refs[0].missed, null);
});

test('accounts: each repository is read by the one that can, remembered over a restart, and by another when that stops', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n- [ ] B ${link('leo/app#2')} #now\n`, {
    nodes: { 'acme/web#1': pr(), 'leo/app#2': pr() }, tokens: { [PRIYA]: reads('acme/web'), [OSKAR]: { login: 'oskar', repos: ['leo/app', 'acme/web'] } },
  });
  assert.deepEqual((await s.accounts()).map((a) => [a.login, a.state, a.owners]), [['priya', 'works', ['acme']], ['oskar', 'works', ['leo']]]);
  await s.later(5);
  assert.deepEqual(s.requests.map((r) => [r.token, r.asked]), [[PRIYA, ['acme/web#1']], [OSKAR, ['leo/app#2']]]);
  const next = await setup(t, null, { dir: s.dir, gh: s.fake, keychain: s.keychain, tokens: s.tokens });
  await next.later(5);
  assert.deepEqual(s.requests.map((r) => r.asked), [['acme/web#1'], ['leo/app#2']]);
  // One token expires: the other account reads what it can, and its own links as before.
  s.tokens[PRIYA].fail = 'expired';
  await s.later(5);
  assert.deepEqual(s.requests.map((r) => r.asked), [['acme/web#1'], ['leo/app#2', 'acme/web#1'].sort()].map((x) => x));
  assert.deepEqual((await s.accounts()).map((a) => [a.state, a.owners]), [['refused', []], ['works', ['acme', 'leo']]]);
  assert.deepEqual((await s.find('A')).refs.map((r) => r.missed), [null]);
});

test('an organisation that wants SSO approval or refuses the token is named, and the rest is read', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n- [ ] B ${link('corp/x#2')} #now\n- [ ] C ${link('strict/y#3')} #now\n`, {
    nodes: { 'acme/web#1': pr(), 'corp/x#2': pr() }, tokens: { [PRIYA]: { ...reads('acme/web'), saml: ['corp'], refuses: ['strict'], expires: '2027-01-20 10:00:00 UTC' } },
  });
  const [a] = await s.accounts();
  assert.deepEqual([a.state, a.sso, a.refusedBy, a.expires], ['works', ['corp'], ['strict'], '2027-01-20']);
  assert.deepEqual(await s.states(), ['acme/web#1 open']);
  // Another account that reads it ends the notice.
  s.tokens[OSKAR] = { login: 'oskar', repos: ['corp/x'] };
  await s.post('/api/github/accounts', { token: OSKAR });
  await s.github.idle();
  assert.deepEqual((await s.accounts())[0].sso, []);
});

test('rate limits: an account waits as long as GitHub says, also when asked by hand', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
  Object.assign(s.tokens[PRIYA], { fail: 'limit', reset: s.clock.now / 1000 + 40 * 60 });
  await s.later(5);
  assert.equal((await s.accounts())[0].state, 'limited');
  s.tokens[PRIYA].fail = null;
  await s.later(5);
  assert.equal(s.requests.length, 0);
  await s.later(31);
  assert.equal(s.requests.length, 1);
  s.tokens[PRIYA].fail = 'slow down';
  await s.later(5);
  s.tokens[PRIYA].fail = null;
  await s.later(1);
  assert.equal(s.requests.length, 0);
  await s.later(1.1);
  assert.equal((await s.accounts())[0].state, 'works');
});

test('the schedule: each round when it is time, opening at most once a minute, and errors back off', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
  const tick = async (minutes, how = 'tick') => { s.clock.now += minutes * 60_000; s.requests.length = 0; await s.github[how](); return s.requests.length; };
  assert.deepEqual([await tick(1), await tick(1), await tick(1), await tick(1), await tick(1)], [0, 0, 0, 0, 1]);
  assert.deepEqual([await tick(0.5, 'opened'), await tick(0.6, 'opened'), await tick(4), await tick(1)], [0, 1, 0, 1]);
  // Hours asleep are one round.
  assert.deepEqual([await tick(600), await tick(1)], [1, 0]);
  await s.settings.set({ github: { every: 1 } });
  assert.deepEqual([await tick(1), await tick(0.99)], [1, 1]);
  await s.settings.set({ github: { every: 0 } });
  assert.deepEqual([await tick(600), await tick(1, 'opened')], [0, 1]);
  await s.settings.set({ github: { every: 1 } });
  s.tokens[PRIYA].fail = 'down';
  const asked = [];
  for (let i = 0; i < 16; i += 1) asked.push(await tick(1));
  assert.deepEqual(asked, [1, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(await tick(1), 0);
  await s.github.check({ all: true });
  assert.equal(s.requests.length, 1);
});

test('finished pull requests are asked for once an hour, or by hand', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #wf\n`, { nodes: { 'acme/web#1': merged() }, tokens: { [PRIYA]: reads('acme/web') } });
  await s.later(5, {});
  assert.equal(s.requests.length, 0);
  await s.later(56, {});
  assert.equal(s.requests.length, 1);
  await s.later(5);
  assert.equal(s.requests.length, 1);
});

test('tokens are in the keychain only: not in a file, an answer, an error or the log', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
  const seen = [JSON.stringify((await s.call('GET', '/api/settings')).body), s.said.join('\n')];
  s.tokens[PRIYA].fail = 'down';
  await s.later(5);
  const bad = 'ghp_notgood00000000000000000000000000000';
  const refused = await s.post('/api/github/accounts', { token: bad });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /does not accept/);
  s.keychain.fail = 'the keychain is locked';
  s.tokens[OSKAR] = { login: 'oskar', repos: [] };
  const locked = await s.post('/api/github/accounts', { token: OSKAR });
  assert.match(locked.body.error, /keychain is locked/);
  assert.deepEqual((await s.accounts()).map((a) => a.login), ['priya']);
  await s.later(5);
  assert.equal((await s.accounts())[0].state, 'locked');
  seen.push(JSON.stringify([refused, locked]), s.said.join('\n'));
  for (const f of await readdir(s.dir)) seen.push(await readFile(join(s.dir, f), 'utf8'));
  for (const text of seen) for (const token of [PRIYA, OSKAR, bad]) assert.ok(!text.includes(token));
  assert.deepEqual([...s.keychain.items.values()], [PRIYA]);
});

test('adding: what is no token is refused unsent; one of a login again is another account, but takes the place of a refused one', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
  for (const token of ['', 'my password', 'https://github.com', 'ghp_a b', null]) {
    const r = await s.post('/api/github/accounts', { token });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /no GitHub token/);
  }
  assert.equal(s.requests.length, 0);
  await s.post('/api/github/accounts', { token: PRIYA });
  assert.equal((await s.accounts()).length, 1);
  const second = 'github_pat_priya11111111111111111111111';
  s.tokens[second] = reads('leo/app');
  await s.post('/api/github/accounts', { token: second });
  await s.github.idle();
  assert.deepEqual((await s.accounts()).map((a) => a.login), ['priya', 'priya']);
  s.tokens[PRIYA].fail = 'expired';
  await s.later(5);
  const third = 'ghp_priya2222222222222222222222222222222';
  s.tokens[third] = reads('acme/web');
  await s.post('/api/github/accounts', { token: third });
  await s.github.idle();
  assert.deepEqual((await s.accounts()).map((a) => a.state), ['works', 'works']);
  assert.deepEqual([...s.keychain.items.values()], [third, second]);
});

test('removing takes the token out of the keychain, and the others go on', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web'), [OSKAR]: { login: 'oskar', repos: ['acme/web'] } } });
  const [priya] = await s.accounts();
  assert.equal((await s.post('/api/github/remove', { id: priya.id })).status, 200);
  assert.deepEqual([...s.keychain.items.values()], [OSKAR]);
  await s.github.idle();
  await s.later(5);
  assert.deepEqual(s.requests.map((r) => [r.token, r.asked]), [[OSKAR, ['acme/web#1']]]);
  assert.equal((await s.post('/api/github/remove', { id: 'nobody' })).status, 400);
});

test('the accounts of GitHub CLI: all of them, tokens read when needed, only when turned on; a pasted one goes first', async (t) => {
  const calls = [];
  const cli = {
    logins: async () => { calls.push('logins'); return ['priya', 'oskar']; },
    token: async (login) => { calls.push(login); return { priya: PRIYA, oskar: OSKAR }[login]; },
  };
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n- [ ] B ${link('leo/app#2')} #now\n`, {
    add: [], cli, nodes: { 'acme/web#1': pr(), 'leo/app#2': pr() }, tokens: { [PRIYA]: reads('acme/web'), [OSKAR]: { login: 'oskar', repos: ['leo/app'] } },
  });
  await s.later(5);
  assert.deepEqual([calls, s.requests], [[], []]);
  assert.equal((await s.post('/api/settings', { github: { cli: true } })).body.github.cli, true);
  await s.github.idle();
  assert.deepEqual((await s.accounts()).map((a) => [a.id, a.login, a.source, a.state]), [['gh:priya', 'priya', 'cli', 'works'], ['gh:oskar', 'oskar', 'cli', 'works']]);
  assert.deepEqual(await s.states(), ['acme/web#1 open', 'leo/app#2 open']);
  await s.post('/api/github/accounts', { token: PRIYA });
  await s.github.idle();
  assert.deepEqual((await s.accounts()).map((a) => [a.login, a.source]), [['priya', 'token'], ['oskar', 'cli']]);
  assert.ok(!(await readFile(join(s.dir, '.settings.json'), 'utf8')).includes('gh:'));
});
