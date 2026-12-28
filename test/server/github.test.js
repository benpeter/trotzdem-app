import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { createGithub, openState } from '../../server/github.js';
import { openSettings } from '../../server/settings.js';
import { comment, fakeGithub, issue, merged, pr, ready } from './fake-github.js';
import { halfSaved } from './half-saved.js';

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

async function setup(t, note, { nodes, tokens, on = true, add = Object.keys(tokens), cli = null, dir = null, behind = 0, keychain = fakeKeychain(), gh = null } = {}) {
  const fake = gh ?? await fakeGithub(t, { nodes, tokens });
  const root = dir ?? await mkdtemp(join(tmpdir(), 'tro-github-'));
  if (!dir) await writeFile(join(root, 'a.md'), note);
  const vault = new Vault(root);
  await vault.load();
  const settings = await openSettings(join(root, '.settings.json'));
  const clock = { now: Date.parse('2026-12-15T09:00:00Z') };
  fake.now = () => clock.now - behind;
  const said = [];
  let s = null;
  const github = createGithub({
    api: fake.api, tasks: () => vault.tasks(), repos: () => vault.repos(), settings: () => settings.get().github, save: (patch) => settings.set({ github: patch }),
    state: await openState(join(root, '.github.json')), keychain, cli, now: () => clock.now, log: (x) => said.push(x),
  });
  const api = createApi({ vault, settings, github, today: () => s?.today ?? '2026-12-15', inbox: 'Inbox.md', pinsFile: 'pins.md' });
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
  vault.on('change', () => github.noticed());
  s = {
    ...fake, dir: root, vault, settings, github, call, post, clock, said, keychain, view, fake,
    find: async (text) => (await all()).find((x) => x.text.startsWith(text)),
    sections: async () => Object.fromEntries((await view()).sections.map((x) => [x.id, x.tasks.map((y) => y.text.split(' ')[0])])),
    accounts: async () => (await call('GET', '/api/settings')).body.github.accounts,
    states: async () => (await all()).flatMap((x) => x.refs.filter((r) => r.state).map((r) => `${r.key} ${r.state}`)),
    later: async (minutes, opts = { all: true }) => { clock.now += minutes * 60_000; fake.requests.length = 0; await github.check(opts); },
    // One that is not on the home view too.
    any: async (text) => (await call('GET', '/api/view', null, { view: 'all' })).body.sections.flatMap((x) => x.tasks).find((x) => x.text.startsWith(text)),
    act: async (text, action, value) => {
      const x = (await s.find(text)) ?? await s.any(text);
      const r = await post('/api/act', { id: x.id, raw: x.raw, action, value });
      assert.equal(r.status, 200, r.body.error);
      return r;
    },
  };
  return s;
}
const reads = (...repos) => ({ login: 'priya', repos });

test('a pull request named without its owner counts in full: the notes know the owner, and it brings the task back', async (t) => {
  const s = await setup(t, '- [ ] Wait for web PR 12, then merge 12 #now #wf\n- [ ] Other tools PR 3 #now\n- [ ] Plan #now\n\nSee https://github.com/acme/web and https://github.com/leo/tools, https://github.com/mira/tools\n', {
    nodes: { 'acme/web#12': pr() }, tokens: { [PRIYA]: reads('acme/web') },
  });
  const x = await s.find('Wait');
  assert.deepEqual(x.refs.map((r) => [r.key, r.at]), [['acme/web#12', 9]]);
  assert.deepEqual(x.links.map((l) => [x.text.slice(l.at, l.end), l.url]), [
    ['web PR 12', 'https://github.com/acme/web/issues/12'], ['12', 'https://github.com/acme/web/issues/12'],
  ]);
  assert.deepEqual((await s.find('Other')).links, []);
  s.fake.nodes['acme/web#12'] = pr({ state: 'MERGED', closedAt: '2026-12-15T09:00:30Z' });
  await s.later(5);
  assert.equal((await s.find('Wait')).back, 'merged');
  // A second owner in any note: nobody can say whose it is any more.
  await writeFile(join(s.dir, 'b.md'), 'https://github.com/leo/web\n');
  await s.vault.refresh('b.md');
  assert.deepEqual([(await s.find('Wait')).links, (await s.find('Wait')).refs], [[], []]);
});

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
    assert.deepEqual((await s.find('New')).refs.filter((r) => r.missed !== 'absent'), []);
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

// How many requests a step of so many minutes makes; the clock moves first. how: tick, opened, away or back.
const steps = (s) => async (minutes, how = 'tick') => {
  s.clock.now += minutes * 60_000;
  s.requests.length = 0;
  await (how === 'away' || how === 'back' ? s.github.presence(how === 'away') : s.github[how]());
  return s.requests.length;
};
const watched = (t) => setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });

test('away from the computer GitHub is asked once an hour; back at it at once when it is time, else when it is', async (t) => {
  const s = await watched(t);
  const step = steps(s);
  // Nobody said anything: at the computer.
  assert.equal((await s.github.info()).presence, null);
  assert.deepEqual([await step(4), await step(1)], [0, 1]);
  assert.deepEqual([await step(0, 'away'), await step(5), await step(54), await step(1), await step(59), await step(1)], [0, 0, 0, 1, 0, 1]);
  assert.equal((await s.github.info()).presence, 'away');
  // Five minutes and more since the last one: at once, and the next after five.
  assert.deepEqual([await step(5, 'back'), await step(4), await step(1)], [1, 0, 1]);
  assert.equal((await s.github.info()).presence, 'active');
  // Less: when the five are over.
  assert.deepEqual([await step(1, 'away'), await step(2, 'back'), await step(1), await step(1)], [0, 0, 0, 1]);
});

test('coming back several times in a row, or being told twice, asks no more often', async (t) => {
  const s = await watched(t);
  const step = steps(s);
  await step(0, 'away');
  assert.deepEqual([await step(30, 'back'), await step(0.1, 'away'), await step(0.1, 'back'), await step(0.1, 'away'), await step(0.1, 'back'), await step(0, 'back')], [1, 0, 0, 0, 0, 0]);
  // Said twice while at it is no return.
  assert.deepEqual([await step(4, 'back'), await step(1, 'back'), await step(0)], [0, 0, 1]);
});

test('hours asleep are one round, whichever comes first, the clock or the person', async (t) => {
  const s = await watched(t);
  const step = steps(s);
  await step(0, 'away');
  assert.deepEqual([await step(600), await step(0.05, 'back'), await step(1)], [1, 0, 0]);
  await step(0, 'away');
  assert.deepEqual([await step(600, 'back'), await step(0.05), await step(1)], [1, 0, 0]);
});

test('the choices for the time away; it is never more often than at the computer', async (t) => {
  const s = await watched(t);
  const step = steps(s);
  // The first minute of so many away in which GitHub is asked, null for not within a day.
  const first = async (github) => {
    await s.settings.set({ github });
    await s.github.presence(false);
    await s.github.check();
    await s.github.presence(true);
    for (let i = 1; i <= 24 * 60; i += 1) if (await step(1)) return i;
    return null;
  };
  assert.equal(await first({ every: 5, away: 'same' }), 5);
  for (const away of [30, 60, 120, 240]) assert.equal(await first({ every: 5, away }), away);
  assert.equal(await first({ every: 5, away: 0 }), null);
  assert.equal(await first({ every: 60, away: 30 }), 60);
  assert.equal(await first({ every: 0, away: 30 }), null);
  assert.equal(await first({ every: 0, away: 'same' }), null);
  // Only when Trotzdem opens: coming back asks nothing. Not at all while away: coming back does.
  assert.equal(await step(600, 'back'), 0);
  await step(0, 'away');
  await s.settings.set({ github: { every: 5, away: 0 } });
  assert.equal(await step(600, 'back'), 1);
});

test('away, opening the window and asking by hand work as ever; off, coming back asks nothing', async (t) => {
  const s = await watched(t);
  const step = steps(s);
  await step(0, 'away');
  assert.deepEqual([await step(0.5, 'opened'), await step(0.6, 'opened')], [0, 1]);
  s.requests.length = 0;
  await s.github.check({ all: true });
  assert.equal(s.requests.length, 1);
  await s.settings.set({ github: { enabled: false } });
  assert.equal(await step(600, 'back'), 0);
});

test('coming back does not get around a limit; a network that is not there yet gets one more try', async (t) => {
  const s = await watched(t);
  const step = steps(s);
  await s.settings.set({ github: { every: 15 } });
  await step(0, 'away');
  s.tokens[PRIYA].fail = 'down';
  // Just awake there is no network: once more after a minute, then as ever.
  assert.equal(await step(600, 'back'), 1);
  delete s.tokens[PRIYA].fail;
  assert.deepEqual([await step(0.5), await step(0.5), await step(1), await step(13), await step(1)], [0, 1, 0, 0, 1]);
  // Also when the clock was first.
  await step(0, 'away');
  s.tokens[PRIYA].fail = 'down';
  assert.deepEqual([await step(600), await step(0.05, 'back'), await step(1), await step(1), await step(1)], [1, 0, 1, 0, 0]);
  delete s.tokens[PRIYA].fail;
  await step(60);
  Object.assign(s.tokens[PRIYA], { fail: 'limit', reset: s.clock.now / 1000 + 40 * 60 });
  await s.github.check({ all: true });
  await step(0, 'away');
  assert.deepEqual([await step(16, 'back'), await step(1), await step(15)], [0, 0, 0]);
});

test('the Mac app says whether someone is at the computer; the time away is no reason to ask GitHub', async (t) => {
  const s = await watched(t);
  assert.deepEqual((await s.post('/api/presence', { away: true })).body, { ok: true });
  assert.equal((await s.call('GET', '/api/settings')).body.github.presence, 'away');
  assert.equal((await s.post('/api/presence', { away: 'yes' })).status, 400);
  assert.equal((await s.post('/api/settings', { github: { away: 120 } })).status, 200);
  await s.github.idle();
  assert.equal(s.requests.length, 0);
  // The app looks only while this is on.
  assert.equal((await s.view()).presence, true);
  await s.settings.set({ github: { enabled: false } });
  assert.equal((await s.view()).presence, false);
  assert.ok(!s.said.some((x) => /away|active/.test(x)), 'when someone was there is not logged');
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
  assert.match(refused.body.error, /doesn’t accept this key/);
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

test('adding: what is no token is refused unsent', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
  for (const token of ['', 'my password', 'https://github.com', 'ghp_a b', null]) {
    const r = await s.post('/api/github/accounts', { token });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /no access key for GitHub/);
  }
  assert.equal(s.requests.length, 0);
  await s.post('/api/github/accounts', { token: PRIYA });
  assert.equal((await s.accounts()).length, 1);
});

const FINE = (x) => `github_pat_${x}11111111111111111111111111`;
const info = async (s) => { await s.github.idle(); return (await s.call('GET', '/api/settings')).body.github; };

test('another token of a login takes the place of one that reads no more than it; with something of its own each stays', async (t) => {
  const nodes = { 'acme/web#1': pr(), 'acme/api#2': pr(), 'leo/app#3': pr() };
  const s = await setup(t, Object.keys(nodes).map((k) => `- [ ] A ${link(k)} #now\n`).join(''), { nodes, tokens: { [PRIYA]: reads('acme/web') } });
  const [{ id }] = await s.accounts();
  const add = async (token, ...repos) => {
    s.tokens[token] = reads(...repos);
    const r = await s.post('/api/github/accounts', { token });
    assert.equal(r.status, 200, r.body.error);
    return (await info(s)).added;
  };
  // Reads more: in the place of the first, under the same id.
  assert.deepEqual(await add(FINE('more'), 'acme/web', 'acme/api'), { login: 'priya', replaced: true, links: 3, read: 2, unreadable: ['leo/app'] });
  assert.deepEqual((await s.accounts()).map((a) => [a.id, a.kind, a.owners]), [[id, 'fine-grained', ['acme']]]);
  assert.deepEqual([...s.keychain.items.values()], [FINE('more')]);
  // Reads something else: both.
  assert.deepEqual(await add(FINE('leo'), 'leo/app'), { login: 'priya', replaced: false, links: 3, read: 1, unreadable: ['acme/api', 'acme/web'] });
  assert.deepEqual((await s.accounts()).map((a) => a.owners), [['acme'], ['leo']]);
  assert.deepEqual((await info(s)).unreadable, []);
  // Reads less, maybe until an organisation approves it: both, and it says that it reads none.
  await add(FINE('waits'));
  assert.deepEqual((await s.accounts()).map((a) => a.owners), [['acme'], ['leo'], []]);
  // Reads all of it: the only one left.
  assert.equal((await add('ghp_all000000000000000000000000000000000', 'acme/web', 'acme/api', 'leo/app')).replaced, true);
  assert.deepEqual((await s.accounts()).map((a) => [a.kind, a.owners]), [['classic', ['acme', 'leo']]]);
  assert.equal(s.keychain.items.size, 1);
});

test('a key that no longer works is a line over the list, until it is put off, works again or is replaced', async (t) => {
  const tokens = { [PRIYA]: reads('acme/web'), [OSKAR]: { login: 'oskar', repos: ['leo/app'] } };
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n- [ ] B ${link('leo/app#2')} #now\n`, { nodes: { 'acme/web#1': pr(), 'leo/app#2': pr() }, tokens });
  const [priya, oskar] = await s.accounts();
  const line = async (x = s) => (await x.view()).update;
  const failed = (a) => ({ state: 'key', id: a.id, login: a.login, source: 'token' });
  assert.equal(await line(), null);
  // What passes by itself is no reason to say something.
  for (const fail of ['down', 'error']) {
    s.tokens[PRIYA].fail = fail;
    await s.later(120);
    assert.equal(await line(), null, fail);
  }
  s.tokens[PRIYA].fail = 'expired';
  await s.later(120);
  assert.deepEqual(await line(), failed(priya));
  // Put off, it stays away over a restart, and doesn't hide another one.
  assert.equal((await s.post('/api/github/later', { id: priya.id })).status, 200);
  assert.equal(await line(), null);
  const next = await setup(t, null, { dir: s.dir, gh: s.fake, keychain: s.keychain, tokens: s.tokens });
  await next.later(120);
  assert.equal(await line(next), null);
  s.tokens[OSKAR].fail = 'expired';
  await next.later(120);
  assert.deepEqual(await line(next), failed(oskar));
  delete s.tokens[OSKAR].fail;
  // It works again: the next time it fails is news.
  delete s.tokens[PRIYA].fail;
  await next.later(120);
  assert.equal(await line(next), null);
  // Gone from the keychain is the same to the person.
  s.keychain.items.delete(priya.id);
  await next.later(120);
  assert.deepEqual(await line(next), failed(priya));
  s.tokens[FINE('d')] = reads('acme/web');
  await next.post('/api/github/accounts', { token: FINE('d') });
  await next.github.idle();
  assert.equal(await line(next), null);
  // With GitHub off no key is needed.
  s.tokens[OSKAR].fail = 'expired';
  await next.later(120);
  await next.post('/api/settings', { github: { enabled: false } });
  assert.equal(await line(next), null);
  assert.equal((await s.post('/api/github/later', { id: 'none' })).status, 400);
});

test('a refused token is replaced; one that can not be asked now stays', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
  s.tokens[PRIYA].fail = 'error';
  s.tokens[FINE('b')] = reads('acme/web');
  await s.post('/api/github/accounts', { token: FINE('b') });
  assert.equal((await info(s)).added.replaced, false);
  assert.equal((await s.accounts()).length, 2);
  s.tokens[PRIYA].fail = 'expired';
  s.tokens[FINE('c')] = reads();
  await s.post('/api/github/accounts', { token: FINE('c') });
  assert.equal((await info(s)).added.replaced, true);
  assert.deepEqual([...s.keychain.items.values()].sort(), [FINE('b'), FINE('c')]);
});

test('without a link in the tasks nothing tells two tokens of a login apart: both stay, unless the new one is for everything', async (t) => {
  const s = await setup(t, '- [ ] A #now\n', { nodes: {}, tokens: { [FINE('a')]: reads() } });
  s.tokens[FINE('b')] = reads();
  await s.post('/api/github/accounts', { token: FINE('b') });
  assert.equal((await s.accounts()).length, 2);
  s.tokens[PRIYA] = reads();
  await s.post('/api/github/accounts', { token: PRIYA });
  assert.deepEqual((await s.accounts()).map((a) => a.kind), ['classic']);
});

test('a link no account can read says so, in the list and in the settings, with the owners that need a token', async (t) => {
  const nodes = { 'acme/web#1': pr(), 'Leo-Labs/App#3': pr() };
  const s = await setup(t, [
    `- [ ] A ${link('acme/web#1')} #now`, `- [ ] B ${link('Leo-Labs/App#3')} and ${link('Leo-Labs/App#4')} #now`, `- [ ] C ${link('mira/notes#5')} #now`, `- [ ] D ${link('acme/web#99')} #now`, '',
  ].join('\n'), { nodes, tokens: { [PRIYA]: reads('acme/web') } });
  const [b] = (await s.find('B')).refs;
  assert.deepEqual([b.key, b.name, b.state, b.missed], ['leo-labs/app#3', 'Leo-Labs/App#3', null, 'unreadable']);
  // The repository can be read, so this number is not there.
  assert.deepEqual((await s.find('D')).refs.map((r) => [r.state, r.missed]), [[null, 'absent']]);
  const g = await info(s);
  assert.deepEqual([g.links, g.read, g.unreadable, g.absent, g.missing], [5, 1, ['Leo-Labs/App', 'mira/notes'], ['acme/web#99'], ['Leo-Labs', 'mira']]);
  assert.deepEqual(g.accounts[0].owners, ['acme']);
  // It is no state: nothing comes back for it, and no word of it goes into the log.
  assert.ok(!/leo|mira|acme/i.test(s.said.join()));
});

test('not asked yet or GitHub not there: no symbol for a link that was never read, and no missing token', async (t) => {
  const s = await setup(t, `- [ ] A ${link('acme/web#1')} #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: { ...reads(), fail: 'down' } }, add: [] });
  assert.deepEqual((await s.find('A')).refs, []);
  // Without an account every owner needs one, the one with the most links first.
  assert.deepEqual((await info(s)).missing, ['acme']);
  s.tokens[PRIYA].fail = null;
  await s.post('/api/github/accounts', { token: PRIYA });
  s.tokens[PRIYA].fail = 'down';
  await s.later(120);
  assert.deepEqual((await s.find('A')).refs, []);
  const g = await info(s);
  assert.deepEqual([g.unreadable, g.missing], [[], []]);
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
  // Without an account their names are asked for, to offer them; no token.
  assert.deepEqual([[...new Set(calls)], s.requests], [['logins'], []]);
  assert.equal((await s.post('/api/settings', { github: { cli: true } })).body.github.cli, true);
  await s.github.idle();
  assert.deepEqual((await s.accounts()).map((a) => [a.id, a.login, a.source, a.state]), [['gh:priya', 'priya', 'cli', 'works'], ['gh:oskar', 'oskar', 'cli', 'works']]);
  assert.deepEqual(await s.states(), ['acme/web#1 open', 'leo/app#2 open']);
  await s.post('/api/github/accounts', { token: PRIYA });
  await s.github.idle();
  assert.deepEqual((await s.accounts()).map((a) => [a.login, a.source]), [['priya', 'token'], ['oskar', 'cli']]);
  assert.ok(!(await readFile(join(s.dir, '.settings.json'), 'utf8')).includes('gh:'));
});

const one = () => ({ nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
const waiting = `- [ ] Header ${link('acme/web#1')} #wf\n`;
const minute = (n) => new Date(Date.parse('2026-12-15T09:00:00Z') + n * 60_000).toISOString();
const set = (s, more) => { s.nodes['acme/web#1'] = { ...s.nodes['acme/web#1'], ...more }; };

test('approved, change requests and comments bring a waiting task back, with who and when; commits, checks and conflicts are off', async (t) => {
  const s = await setup(t, waiting, one());
  assert.deepEqual(await s.sections(), { waiting: ['Header'] });
  set(s, { mergeable: 'CONFLICTING', statusCheckRollup: { state: 'FAILURE' }, news: [comment('a', 'leo', minute(3)), comment('b', 'priya', minute(3)), comment('c', 'mira', minute(4))] });
  await s.later(5);
  assert.deepEqual(await s.sections(), { today: ['Header'] });
  const x = await s.find('Header');
  assert.deepEqual([x.back, x.news.kind, x.news.url], ['2 comments', 'comments', 'https://github.com/x#a']);
  assert.deepEqual(x.news.reasons.map((r) => [r.name, r.text, r.at]), [['acme/web#1', '2 comments by leo and mira', minute(4)]]);
  assert.deepEqual(x.refs[0].news, { comments: '2', url: 'https://github.com/x#a' });
  set(s, { reviewDecision: 'APPROVED', latestOpinionatedReviews: { nodes: [{ id: 'r', state: 'APPROVED', submittedAt: minute(8), url: 'https://github.com/x#r', author: { login: 'leo' } }] } });
  await s.later(5);
  assert.deepEqual((await s.find('Header')).news.reasons.map((r) => r.text), ['approved by leo', '2 comments by leo and mira']);
  assert.equal((await s.find('Header')).back, 'approved');
  assert.equal(await readFile(join(s.dir, 'a.md'), 'utf8'), waiting);
});

test('comments of all the user\'s accounts are theirs, whichever reads the pull request, also GitHub CLI\'s', async (t) => {
  const cli = { logins: async () => ['priya-home'], token: async () => OSKAR };
  const s = await setup(t, waiting, { ...one(), cli, tokens: { ...one().tokens, [OSKAR]: { login: 'priya-home', repos: [] } }, add: [PRIYA] });
  await s.settings.set({ github: { cli: true } });
  await s.later(5);
  set(s, { news: [comment('a', 'Priya-Home', minute(7))] });
  await s.later(5);
  assert.deepEqual(await s.sections(), { waiting: ['Header'] });
});

test('keep waiting: the task goes back to waiting unchanged, the next event brings it back, and undo does too', async (t) => {
  const s = await setup(t, `${waiting}- [ ] Footer ${link('acme/web#1')} #wf\n- [ ] Plain #wf\n`, one());
  set(s, { news: [comment('a', 'leo', minute(3))] });
  await s.later(5);
  const keep = async (...names) => {
    const items = [];
    for (const n of names) { const x = await s.find(n); items.push({ id: x.id, raw: x.raw, value: x.news?.at }); }
    return s.post('/api/act', { items, action: 'keep' });
  };
  assert.deepEqual(await s.sections(), { today: ['Header', 'Footer'], waiting: ['Plain'] });
  assert.equal((await keep('Header', 'Footer', 'Plain')).status, 200);
  assert.deepEqual(await s.sections(), { waiting: ['Header', 'Footer', 'Plain'] });
  assert.equal(await readFile(join(s.dir, 'a.md'), 'utf8'), `${waiting}- [ ] Footer ${link('acme/web#1')} #wf\n- [ ] Plain #wf\n`);
  await s.later(5);
  assert.deepEqual(await s.sections(), { waiting: ['Header', 'Footer', 'Plain'] });
  await s.post('/api/undo');
  assert.deepEqual(await s.sections(), { today: ['Header', 'Footer'], waiting: ['Plain'] });
  await keep('Header');
  const again = await setup(t, null, { dir: s.dir, gh: s.fake, keychain: s.keychain, tokens: s.tokens });
  again.clock.now = s.clock.now;
  assert.deepEqual(await again.sections(), { today: ['Footer'], waiting: ['Header', 'Plain'] });
  set(again, { news: [comment('a', 'leo', minute(3)), comment('b', 'mira', minute(12))] });
  await again.later(5);
  assert.deepEqual([(await again.find('Header')).back, (await again.find('Footer')).back], ['1 comment', '2 comments']);
  assert.equal((await s.post('/api/act', { id: 'a.md:0', raw: 'not the line', action: 'keep' })).status, 409);
});

test('keep waiting takes only what was on the screen: what a round found since then still brings the task back', async (t) => {
  const s = await setup(t, waiting, one());
  set(s, { news: [comment('a', 'leo', minute(3))] });
  await s.later(5);
  const old = await s.find('Header');
  set(s, { news: [comment('a', 'leo', minute(3)), comment('b', 'mira', minute(7))] });
  await s.later(5);
  await s.post('/api/act', { id: old.id, raw: old.raw, action: 'keep', value: old.news.at });
  assert.deepEqual((await s.find('Header')).news.reasons.map((r) => r.text), ['1 comment by mira']);
});

test('after keep waiting on a merged one it stays; w then ends the waiting, as on any other', async (t) => {
  const s = await setup(t, waiting, { ...one(), nodes: { 'acme/web#1': merged() } });
  await s.act('Header', 'keep');
  await s.later(61);
  assert.deepEqual(await s.sections(), { waiting: ['Header'] });
  await s.act('Header', 'wf');
  assert.equal((await s.find('Header')) ?? null, null);
});

test('the switches: off, only the symbols are left; on again or later, a review, a merge or conflicts that are there count, old comments do not', async (t) => {
  const s = await setup(t, `${waiting}- [ ] Footer ${link('acme/web#2')} #wf\n`, { nodes: { 'acme/web#1': pr({ reviewDecision: 'APPROVED', mergeable: 'CONFLICTING' }), 'acme/web#2': pr() }, tokens: one().tokens });
  const back = async (patch) => { await s.post('/api/settings', { github: { back: patch } }); await s.github.idle(); return Promise.all(['Header', 'Footer'].map(async (n) => (await s.find(n)).back)); };
  assert.deepEqual(await back({ done: false, approved: false, changes: false, comments: false }), [null, null]);
  assert.deepEqual((await s.states()), ['acme/web#1 open', 'acme/web#2 open']);
  s.nodes['acme/web#2'].news = [comment('a', 'leo', minute(3))];
  await s.later(5);
  assert.deepEqual(await back({ conflicts: true }), ['conflicts', null]);
  assert.deepEqual(await back({ approved: true, comments: true, checks: true, commits: true }), ['approved', null]);
  s.nodes['acme/web#2'].news.push(comment('b', 'leo', minute(8)));
  await s.later(5);
  assert.deepEqual(await back({}), ['approved', '1 comment']);
  // What was sent back to waiting is not brought back by switching.
  await s.act('Header', 'keep');
  assert.deepEqual(await back({ approved: false, conflicts: false }), [null, '1 comment']);
  assert.deepEqual(await back({ approved: true, conflicts: true }), [null, '1 comment']);
});

test('commits are asked for only while their switch is on', async (t) => {
  const s = await setup(t, waiting, one());
  await s.later(5);
  assert.doesNotMatch(s.requests[0].query, /commits\(/);
  await s.settings.set({ github: { back: { commits: true } } });
  await s.later(5);
  assert.match(s.requests[0].query, /commits\(/);
  set(s, { headRefOid: 'c2', commits: { nodes: [{ commit: { oid: 'c1', author: { name: 'x', user: null } } }, { commit: { oid: 'c2', author: { name: 'Leo', user: { login: 'leo' } } } }] } });
  await s.later(5);
  const x = await s.find('Header');
  assert.deepEqual([x.back, x.news.reasons[0].text, x.refs[0].news], ['new commits', 'new commits by leo', { commits: true }]);
});

test('states kept by the first builds of 1.2: an approval that was there brings the task back, a merge that was dealt with does not', async (t) => {
  const s = await setup(t, `${waiting}- [ ] Footer ${link('acme/web#2')} #wf\n- [ ] Third ${link('acme/web#2')} #wf\n`, { on: false, nodes: { 'acme/web#1': pr({ reviewDecision: 'APPROVED' }), 'acme/web#2': merged() }, tokens: one().tokens });
  const read = minute(-60);
  const old = { checks: null, conflicts: false, closedAt: null, read };
  await writeFile(join(s.dir, '.github.json'), JSON.stringify({
    refs: { 'acme/web#1': { type: 'pr', state: 'open', review: 'approved', ...old }, 'acme/web#2': { type: 'pr', state: 'merged', review: null, ...old, closedAt: '2026-12-14T10:00:00Z' } },
    repos: {}, back: { [`- [ ] Third ${link('acme/web#2')} #wf`]: read }, checked: read,
  }));
  await s.settings.set({ github: { enabled: true, accounts: [{ id: 'a1', login: 'priya' }] } });
  s.keychain.items.set('a1', PRIYA);
  const next = await setup(t, null, { dir: s.dir, gh: s.fake, keychain: s.keychain, tokens: s.tokens });
  assert.deepEqual(await next.sections(), { today: ['Third'], waiting: ['Header', 'Footer'] });
  await next.later(5);
  assert.deepEqual(await next.sections(), { today: ['Header', 'Third'], waiting: ['Footer'] });
});

test('a comment made while a round is under way, or while this Mac\'s clock is off, is not lost', async (t) => {
  // GitHub is ten minutes behind this Mac.
  const s = await setup(t, waiting, { ...one(), behind: 10 * 60_000 });
  await s.later(5);
  set(s, { news: [comment('a', 'leo', new Date(s.fake.now() + 30_000).toISOString())] });
  await s.later(5);
  assert.equal((await s.find('Header')).back, '1 comment');
});

test('a round too big for GitHub is asked in halves; when it answers nothing at all, only a few times', async (t) => {
  const all = Array.from({ length: 30 }, (_, i) => `acme/web#${i + 1}`);
  const s = await setup(t, all.map((k) => `- [ ] T ${link(k)} #now\n`).join(''), { ...one(), nodes: Object.fromEntries(all.map((k) => [k, pr()])), on: false });
  s.fake.most = 16;
  await s.settings.set({ github: { enabled: true, accounts: [{ id: 'a1', login: 'priya' }] } });
  s.keychain.items.set('a1', PRIYA);
  await s.github.check({ all: true });
  assert.deepEqual(s.requests.map((r) => r.asked.length), [30, 15, 15]);
  assert.deepEqual([(await s.github.info()).read, (await s.github.info()).accounts[0].state], [30, 'works']);
  s.fake.most = -1;
  s.requests.length = 0;
  await s.later(5);
  assert.deepEqual(s.requests.map((r) => r.asked.length), [30, 15, 8]);
  assert.equal((await s.github.info()).accounts[0].state, 'unreachable');
});

const approvedBy = (login, at) => ({ reviewDecision: 'APPROVED', latestOpinionatedReviews: { nodes: [{ id: login, state: 'APPROVED', submittedAt: at, url: `https://github.com/x#${login}`, author: { login } }] } });
const later = (text, n, start = '2027-01-04') => `- [ ] ${text} ${link(`acme/web#${n}`)} #wf 🛫 ${start}\n`;

test('snoozed: what was true before does not bring a task back early, not after a restart either; on its start date it does', async (t) => {
  const s = await setup(t, later('Header', 1) + later('Footer', 2), { nodes: { 'acme/web#1': pr({ ...approvedBy('leo', minute(-60)), mergeable: 'CONFLICTING' }), 'acme/web#2': merged() }, tokens: one().tokens });
  await s.settings.set({ github: { back: { conflicts: true } } });
  await s.later(5);
  assert.deepEqual([(await s.find('Header')) ?? null, (await s.find('Footer')) ?? null], [null, null]);
  const next = await setup(t, null, { dir: s.dir, gh: s.fake, keychain: s.keychain, tokens: s.tokens });
  next.clock.now = s.clock.now;
  await next.later(5);
  assert.equal((await next.find('Header')) ?? null, null);
  next.clock.now = Date.parse('2027-01-04T09:00:00Z');
  next.today = '2027-01-04';
  assert.deepEqual([(await next.find('Header')).back, (await next.find('Footer')).back], ['approved', 'merged']);
});

test('snoozed: a review, a merge or a comment after that brings it back, and says only that', async (t) => {
  const s = await setup(t, later('Header', 1) + later('Footer', 2), { nodes: { 'acme/web#1': pr(approvedBy('leo', minute(-60))), 'acme/web#2': pr() }, tokens: one().tokens });
  s.nodes['acme/web#1'].news = [comment('a', 'mira', minute(3))];
  s.nodes['acme/web#2'] = merged(minute(4));
  await s.later(5);
  assert.deepEqual((await s.find('Header')).news.reasons.map((r) => r.text), ['1 comment by mira']);
  assert.equal((await s.find('Footer')).back, 'merged');
});

test('waiting until a day, set between a comment and the check that finds it: that is no news; the next comment is', async (t) => {
  const s = await setup(t, waiting, one());
  s.nodes['acme/web#1'].news = [comment('a', 'leo', minute(1))];
  s.clock.now += 2 * 60_000;
  await s.act('Header', 'until', '2027-01-04');
  await s.later(3);
  assert.equal((await s.find('Header')) ?? null, null);
  s.nodes['acme/web#1'].news.push(comment('b', 'mira', minute(6)));
  await s.later(5);
  assert.deepEqual((await s.find('Header')).news.reasons.map((r) => r.text), ['1 comment by mira']);
});

test('undo of keep waiting names the tasks, so they are selected again', async (t) => {
  const s = await setup(t, waiting, { ...one(), nodes: { 'acme/web#1': merged() } });
  const { id } = await s.find('Header');
  await s.act('Header', 'keep');
  assert.deepEqual((await s.post('/api/undo')).body.touched.map((x) => [x.id, x.back]), [[id, 'merged']]);
  await s.act('Header', 'tier', 'now');
  assert.deepEqual((await s.post('/api/undo')).body.touched, []);
});

test('without an account: the view and the settings say so, and name GitHub CLI\'s without using them', async (t) => {
  let tokens = 0;
  const cli = { logins: async () => ['priya', 'oskar'], token: async () => { tokens += 1; return PRIYA; } };
  const s = await setup(t, waiting, { ...one(), cli, add: [] });
  await s.later(5);
  const info = async () => { const { accounts, offer } = await s.github.info(); return [accounts.length, offer]; };
  assert.deepEqual(await info(), [0, ['priya', 'oskar']]);
  assert.equal((await s.view()).noAccount, true);
  assert.deepEqual([tokens, s.requests.length], [0, 0]);
  await s.settings.set({ github: { cli: true } });
  await s.later(5);
  assert.deepEqual(await info(), [2, []]);
  assert.equal((await s.view()).noAccount, false);
  await s.settings.set({ github: { enabled: false, cli: false } });
  assert.equal((await s.view()).noAccount, false);
});

test('without an account and without a link in the tasks the view says nothing', async (t) => {
  const s = await setup(t, '- [ ] Header #now\n', { ...one(), add: [] });
  assert.equal((await s.view()).noAccount, false);
  assert.deepEqual((await s.github.info()).offer, []);
});

const byPriya = (submittedAt, state = 'APPROVED') => ({ latestOpinionatedReviews: { nodes: [{ state, submittedAt, url: 'https://github.com/x#p', commit: { oid: 'c1' }, author: { login: 'leo' } }] } });
const rules = (n, mine = 0) => ({ baseRef: { branchProtectionRule: n === null ? null : { requiredApprovingReviewCount: n }, refUpdateRule: { requiredApprovingReviewCount: mine }, rules: { nodes: [] } } });

test('approved by the branch\'s own number: word and symbol agree, also for someone who may merge without', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #wf\n`, { nodes: { 'acme/web#1': pr(rules(2)) }, tokens: { [PRIYA]: reads('acme/web') } });
  const now = async () => { const x = await s.find('Header'); return [x.back, x.refs[0].review, x.refs[0].approvals]; };
  assert.deepEqual(await now(), [null, 'required', { given: 0, required: 2 }]);
  Object.assign(s.fake.nodes['acme/web#1'], byPriya('2026-12-15T09:01:00Z'));
  await s.later(5);
  assert.deepEqual(await now(), [null, 'required', { given: 1, required: 2 }]);
  Object.assign(s.fake.nodes['acme/web#1'], rules(1));
  await s.later(5);
  assert.deepEqual(await now(), ['approved', 'approved', { given: 1, required: 1 }]);
  Object.assign(s.fake.nodes['acme/web#1'], byPriya('2026-12-15T09:01:00Z', 'DISMISSED'));
  await s.later(5);
  assert.deepEqual(await now(), [null, 'required', { given: 0, required: 1 }]);
});

test('rules that can not be read are no refusal: the account works, the rest is read', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #wf\n`, { nodes: { 'acme/web#1': pr({ ...rules(null), hidden: true, ...byPriya('2026-12-15T08:00:00Z') }) }, tokens: { [PRIYA]: reads('acme/web') } });
  const x = await s.find('Header');
  assert.deepEqual([x.back, x.refs[0].state, x.refs[0].review, x.refs[0].missed], [null, 'open', null, null]);
  assert.deepEqual((await s.accounts()).map((a) => [a.state, a.refusedBy]), [['works', []]]);
  // Nothing at all of them, with the error: not "no rule".
  s.fake.nodes['acme/web#1'].baseRef.refUpdateRule = null;
  await s.later(5);
  assert.deepEqual([(await s.find('Header')).back, (await s.find('Header')).refs[0].review], [null, null]);
});

test('a waiting task that is back stays back when another app saves its note', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #now #wf 🛫 2026-12-20\n`, { nodes: { 'acme/web#1': pr() }, tokens: { [PRIYA]: reads('acme/web') } });
  s.fake.nodes['acme/web#1'] = pr({ state: 'MERGED', closedAt: '2026-12-15T09:04:00Z' });
  await s.later(5);
  assert.equal((await s.find('Header')).back, 'merged');
  s.clock.now += 60_000;
  await halfSaved(s.vault, 'a.md', () => {});
  assert.equal((await s.find('Header')).back, 'merged');
});

test('s hides a waiting task until its day, whatever happens; on that day it says what did', async (t) => {
  const s = await setup(t, waiting, { nodes: { 'acme/web#1': pr() }, tokens: one().tokens });
  const news = [comment('c1', 'mira', '2026-12-15T09:03:00Z')];
  s.nodes['acme/web#1'] = pr({ news });
  await s.later(5);
  assert.equal((await s.find('Header')).back, '1 comment');
  await s.act('Header', 'start', '2026-12-22');
  assert.deepEqual([await s.find('Header'), (await s.any('Header')).back], [undefined, null]);
  news.push(comment('c2', 'mira', '2026-12-15T09:08:00Z'));
  s.nodes['acme/web#1'] = pr({ news, reviewDecision: 'CHANGES_REQUESTED' });
  await s.later(5);
  assert.deepEqual([await s.find('Header'), (await s.any('Header')).back], [undefined, null]);
  // Another change to it leaves it asleep, and so does a restart.
  await s.act('Header', 'priority', '1');
  await s.later(5);
  assert.deepEqual([await s.find('Header'), (await s.any('Header')).back], [undefined, null]);
  s.today = '2026-12-22';
  s.clock.now = Date.parse('2026-12-22T09:00:00Z');
  await s.later(5);
  assert.equal((await s.find('Header')).back, 'changes requested');
});

test('w until a day listens all the while, also on a task that was snoozed; undo brings back how it was', async (t) => {
  const s = await setup(t, waiting, { nodes: { 'acme/web#1': pr() }, tokens: one().tokens });
  await s.act('Header', 'start', '2026-12-22');
  await s.act('Header', 'until', '2026-12-22');
  s.nodes['acme/web#1'] = pr({ news: [comment('c1', 'mira', '2026-12-15T09:03:00Z')] });
  await s.later(5);
  assert.equal((await s.find('Header')).back, '1 comment');
  await s.act('Header', 'start', '2026-12-22');
  assert.equal(await s.find('Header'), undefined);
  await s.post('/api/undo', {});
  assert.equal((await s.find('Header')).back, '1 comment');
});

test('what happened while it was snoozed is there when it is woken early, by hand or with undo', async (t) => {
  for (const wake of [(s) => s.act('Header', 'start', null), (s) => s.post('/api/undo', {})]) {
    const s = await setup(t, waiting, { nodes: { 'acme/web#1': pr() }, tokens: one().tokens });
    await s.act('Header', 'start', '2026-12-22');
    s.nodes['acme/web#1'] = merged('2026-12-15T09:03:00Z');
    await s.later(5);
    assert.equal(await s.find('Header'), undefined);
    await wake(s);
    assert.equal((await s.find('Header')).back, 'merged');
  }
});

test('a key that leaves the line as it is takes no news away, nor does undoing it', async (t) => {
  for (const [action, value] of [['until', '2026-12-22'], ['start', '2026-12-22'], ['link']]) {
    const s = await setup(t, waiting, { nodes: { 'acme/web#1': pr() }, tokens: one().tokens });
    await s.act('Header', 'start', '2026-12-22');
    await s.act('Header', action, value);
    s.nodes['acme/web#1'] = merged('2026-12-15T09:03:00Z');
    await s.later(5);
    await s.post('/api/undo', {});
    assert.equal((await s.any('Header')).back, null, action);
    s.today = '2026-12-22';
    s.clock.now = Date.parse('2026-12-22T09:00:00Z');
    assert.equal((await s.any('Header')).back, 'merged', action);
    // Sent back to waiting on that day, and undone.
    await s.act('Header', 'keep');
    assert.equal((await s.any('Header')).back, null, action);
    await s.post('/api/undo', {});
    assert.equal((await s.any('Header')).back, 'merged', action);
  }
});

test('waiting for off and on again listens; undoing what took the mark of a snoozed task leaves it its news', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #wf #doing\n- [ ] Bread #now\n`, { nodes: { 'acme/web#1': pr() }, tokens: one().tokens });
  await s.act('Header', 'start', '2026-12-22');
  await s.act('Bread', 'activate');
  s.nodes['acme/web#1'] = merged('2026-12-15T09:03:00Z');
  await s.later(5);
  assert.equal((await s.any('Header')).back, null);
  await s.post('/api/undo', {});
  s.today = '2026-12-22';
  s.clock.now = Date.parse('2026-12-22T09:00:00Z');
  assert.equal((await s.view()).active.back, 'merged');
  const w = await setup(t, waiting, { nodes: { 'acme/web#1': pr() }, tokens: one().tokens });
  for (const [action, value] of [['start', '2026-12-22'], ['wf'], ['wf']]) await w.act('Header', action, value);
  w.nodes['acme/web#1'] = merged('2026-12-15T09:03:00Z');
  await w.later(5);
  assert.equal((await w.find('Header')).back, 'merged');
});

test('a snoozed task stays asleep when starting another takes its mark, and when the daily review clears the top 3', async (t) => {
  const note = `- [ ] Header ${link('acme/web#1')} #wf #doing\n- [ ] Footer ${link('acme/web#1')} #wf #now #top3 📅 2026-12-14\n- [ ] Bread #now\n`;
  const s = await setup(t, note, { nodes: { 'acme/web#1': pr() }, tokens: one().tokens });
  await s.act('Header', 'start', '2026-12-22');
  await s.act('Footer', 'start', '2026-12-22');
  await s.act('Bread', 'activate');
  await s.post('/api/review', { kind: 'daily', step: 'start', view: 'daily' });
  assert.deepEqual([(await s.any('Header')).active, (await s.any('Footer')).top3], [false, false]);
  s.nodes['acme/web#1'] = merged('2026-12-15T09:03:00Z');
  await s.later(5);
  assert.deepEqual([(await s.any('Header')).back, (await s.any('Footer')).back], [null, null]);
});

const TWO = `- [ ] Header ${link('acme/web#1')} #now\n- [ ] Footer ${link('acme/web#2')} #now #git/own\n- [ ] Bread #now\n`;
const READY = '#git/ready-to-merge';

test('the state as a label: shown, filtered, searched and grouped by like a tag, never in the note and never offered as one to give', async (t) => {
  const s = await setup(t, TWO, { nodes: { 'acme/web#1': ready(), 'acme/web#2': pr({ statusCheckRollup: { state: 'FAILURE' } }) }, tokens: one().tokens });
  const shown = async (filter) => (await s.call('GET', '/api/view', null, { view: 'all', ...filter })).body.sections.map((x) => [x.title, x.tasks.map((y) => y.text.split(' ')[0])]);
  const flat = async (filter) => (await shown(filter)).flatMap(([, x]) => x);
  assert.deepEqual([(await s.find('Header')).git, (await s.find('Footer')).git, (await s.find('Bread')).git], [READY, '#git/checks-failed', null]);
  assert.deepEqual((await s.find('Header')).labels, []);
  assert.deepEqual([await flat({ tag: READY }), await flat({ tag: '#git' }), await flat({ tag: '#git/own' })], [['Header'], ['Header', 'Footer'], ['Footer']]);
  assert.deepEqual([await flat({ q: 'ready-to' }), await flat({ q: '#git/checks-failed foot' })], [['Header'], ['Footer']]);
  assert.deepEqual(await shown({ group: 'tag' }), [['#git/checks-failed', ['Footer']], ['#git/own', ['Footer']], [READY, ['Header']], ['No tags', ['Bread']]]);
  const { tags, git } = (await s.call('GET', '/api/facets')).body;
  assert.deepEqual([tags, git], [[['#git/own', 1]], [['#git/checks-failed', 1], [READY, 1]]]);
  await s.act('Header', 'due', '2026-12-20');
  assert.ok(!(await readFile(join(s.dir, 'a.md'), 'utf8')).includes('ready'));
  // Merged: no label any more.
  s.nodes['acme/web#1'] = merged();
  await s.later(5);
  assert.equal((await s.find('Header')).git, null);
  await s.post('/api/settings', { github: { enabled: false } });
  assert.deepEqual([await flat({ tag: '#git' }), (await s.call('GET', '/api/facets')).body.git], [['Footer'], []]);
});

test('a tag of that name in the note is a tag like any other, and shows once', async (t) => {
  const s = await setup(t, `- [ ] Header ${link('acme/web#1')} #now ${READY}\n`, { nodes: { 'acme/web#1': ready() }, tokens: one().tokens });
  const x = await s.find('Header');
  assert.deepEqual([x.labels, x.git], [[READY], null]);
  assert.deepEqual((await s.call('GET', '/api/view', null, { group: 'tag' })).body.sections.map((y) => [y.title, y.tasks.length]), [[READY, 1]]);
});

test('an account that may not ask whether a pull request can be merged still reads its links', async (t) => {
  const s = await setup(t, TWO, { nodes: { 'acme/web#1': ready(), 'acme/web#2': pr() }, tokens: { [PRIYA]: { login: 'priya', repos: ['acme/web'], noMerge: true } } });
  await s.later(5);
  assert.deepEqual([await s.states(), (await s.find('Header')).git, (await s.accounts())[0].state], [['acme/web#1 open', 'acme/web#2 open'], null, 'works']);
});

test('ready to merge counts what any of the accounts may do, and the others are asked for that once an hour', async (t) => {
  const tokens = { [PRIYA]: { login: 'priya', repos: ['acme/web'], may: { 'acme/web': 'READ' } }, [OSKAR]: { login: 'oskar', repos: ['acme/web'], may: { 'acme/web': 'READ' } } };
  const s = await setup(t, TWO, { nodes: { 'acme/web#1': ready(), 'acme/web#2': pr() }, tokens });
  const permissions = () => s.fake.requests.filter((r) => /p0: repository/.test(r.query)).length;
  const label = async () => (await s.find('Header')).git;
  assert.equal(await label(), null);
  s.fake.requests.length = 0;
  await s.later(5);
  assert.equal(permissions(), 0);
  tokens[OSKAR].may['acme/web'] = 'WRITE';
  await s.later(61);
  assert.deepEqual([permissions(), await label()], [1, READY]);
  // The one that may merge can't be reached for a while: that takes nothing away.
  tokens[OSKAR].fail = 'down';
  await s.later(61);
  assert.equal(await label(), READY);
  tokens[OSKAR].fail = null;
  tokens[OSKAR].may['acme/web'] = 'READ';
  await s.later(61);
  assert.equal(await label(), null);
});

test('a review that is asked of the user is no review to wait for', async (t) => {
  const asked = (login) => ready({ reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login } }] } });
  const s = await setup(t, TWO, { nodes: { 'acme/web#1': asked('Priya'), 'acme/web#2': asked('mira') }, tokens: one().tokens });
  assert.deepEqual([(await s.find('Header')).git, (await s.find('Footer')).git], [null, '#git/waiting-for-review']);
});

test('ready to merge brings a waiting task back once it is switched on, and stays while GitHub works it out again', async (t) => {
  const s = await setup(t, waiting, { nodes: { 'acme/web#1': ready() }, tokens: one().tokens });
  await s.later(5);
  assert.equal((await s.find('Header')).back, null);
  await s.post('/api/settings', { github: { back: { ready: true } } });
  assert.equal((await s.find('Header')).back, 'ready to merge');
  s.nodes['acme/web#1'] = ready({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' });
  await s.later(5);
  assert.equal((await s.find('Header')).back, 'ready to merge');
  s.nodes['acme/web#1'] = ready();
  await s.later(5);
  await s.act('Header', 'keep');
  await s.later(5);
  assert.equal((await s.find('Header')).back, null);
  // Not any more, then again: that is new.
  s.nodes['acme/web#1'] = ready({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' });
  await s.later(5);
  assert.equal((await s.find('Header')).back, null);
  s.nodes['acme/web#1'] = ready({ headRefOid: 'c2' });
  await s.later(5);
  assert.equal((await s.find('Header')).back, 'ready to merge');
});

test('while nobody can say whether the user may merge, ready to merge is as it was', async (t) => {
  const tokens = { [PRIYA]: { login: 'priya', repos: ['acme/web'], may: { 'acme/web': 'READ' } }, [OSKAR]: { login: 'oskar', repos: ['acme/web'] } };
  const s = await setup(t, waiting, { nodes: { 'acme/web#1': ready() }, tokens });
  await s.post('/api/settings', { github: { back: { ready: true } } });
  await s.act('Header', 'keep');
  // As after an update: what an account may do was not kept yet.
  const file = join(s.dir, '.github.json');
  const { push, ...old } = JSON.parse(await readFile(file, 'utf8'));
  assert.ok(push['acme/web'].may);
  await writeFile(file, JSON.stringify(old));
  tokens[OSKAR].fail = 'down';
  const later = await setup(t, null, { gh: s.fake, dir: s.dir, tokens, keychain: s.keychain });
  later.clock.now = s.clock.now;
  await later.later(5);
  tokens[OSKAR].fail = null;
  await later.later(61);
  assert.equal((await later.find('Header')).back, null);
});
