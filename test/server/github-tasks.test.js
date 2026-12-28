// GitHub as a source of tasks: what someone wants from you there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { createGithub, openState } from '../../server/github.js';
import { openSettings } from '../../server/settings.js';
import { createSources, openOffers } from '../../server/sources.js';
import { fakeGithub, issue, pr, ready } from './fake-github.js';

const PRIYA = 'ghp_priya0000000000000000000000000000000';
const OSKAR = 'ghp_oskar0000000000000000000000000000000';
const BEFORE = '2026-12-15T08:00:00Z';
const AFTER = '2026-12-15T09:03:00Z';
const user = (login) => ({ __typename: 'User', login });
const bot = (login) => ({ __typename: 'Bot', login });
const about = (n, x) => ({ number: n, title: `Title ${n}`, url: `https://github.com/acme/web/${x.__typename === 'Issue' ? 'issues' : 'pull'}/${n}`, repository: { nameWithOwner: 'acme/web' }, author: user('mira'), ...x });
// A pull request that waits for a review of `who`, asked by `by`.
const review = (n, { who = user('priya'), by = user('mira'), at = AFTER, id = `rr${n}`, ...x } = {}) => about(n, pr({
  reviewRequests: { nodes: [{ requestedReviewer: who }] }, asked: { nodes: [{ id, createdAt: at, actor: by, requestedReviewer: who }] }, ...x,
}));
const changes = (n, { by = user('mira'), at = AFTER, id = `cr${n}`, ...x } = {}) => about(n, pr({
  reviewDecision: 'CHANGES_REQUESTED', latestOpinionatedReviews: { nodes: [{ id, state: 'CHANGES_REQUESTED', submittedAt: at, url: 'https://github.com/x', author: by }] }, ...x,
}));
const assigned = (n, { who = user('priya'), by = user('mira'), at = AFTER, id = `as${n}`, ...x } = {}) => about(n, issue({
  assignees: { nodes: [{ login: who.login }] }, asked: { nodes: [{ id, createdAt: at, actor: by, assignee: who }] }, ...x,
}));

async function setup(t, { note = '', make = { enabled: true }, asks = {}, nodes = {}, more = {}, patience, account = {}, may = {} } = {}) {
  const tokens = { [PRIYA]: { login: 'priya', repos: ['acme/web'], asks, may }, ...more };
  const fake = await fakeGithub(t, { nodes, tokens });
  const root = await mkdtemp(join(tmpdir(), 'tro-gh-tasks-'));
  await writeFile(join(root, 'Inbox.md'), note);
  const vault = new Vault(root);
  await vault.load();
  const settings = await openSettings(join(root, '.settings.json'));
  const clock = { now: Date.parse('2026-12-15T09:00:00Z') };
  fake.now = () => clock.now;
  const said = [];
  const items = new Map(Object.keys(tokens).map((token, i) => [`a${i}`, token]));
  await settings.set({ github: { enabled: true, accounts: [...items].map(([id, token]) => ({ id, login: tokens[token].login, ...account })), make } });
  const sources = createSources({ notes: () => api.notes, tasks: () => vault.tasks(), state: await openOffers(join(root, '.sources.json')), today: () => '2026-12-15', now: () => clock.now });
  const github = createGithub({
    api: fake.api, tasks: () => vault.tasks(), repos: () => vault.repos(), settings: () => settings.get().github, save: (patch) => settings.set({ github: patch }),
    state: await openState(join(root, '.github.json')), keychain: { get: async (id) => items.get(id) }, now: () => clock.now, log: (x) => said.push(x), sources, ...(patience && { patience }),
  });
  const api = createApi({ vault, settings, today: () => '2026-12-15', inbox: 'Inbox.md', now: () => clock.now, github, sources });
  await github.check({ all: true });
  const s = {
    ...fake, fake, tokens, vault, settings, github, sources, clock, said,
    asks: tokens[PRIYA].asks,
    later: async (minutes = 5) => { clock.now += minutes * 60_000; fake.requests.length = 0; await github.check({ all: true }); },
    // A round as the clock starts it, not one asked for by hand.
    next: async (minutes = 5) => { clock.now += minutes * 60_000; fake.requests.length = 0; await github.check(); },
    account: async (i = 0) => (await github.info()).accounts[i],
    lines: async () => (await readFile(join(root, 'Inbox.md'), 'utf8')).split('\n').filter(Boolean),
    texts: () => vault.tasks().map((x) => x.description.replace(/ \[.*/, '')),
    call: (method, path, body = {}) => api.handle({ method, path, body, query: {} }),
  };
  return s;
}

test('off, nothing is searched for and no task is made', async (t) => {
  const s = await setup(t, { make: {}, asks: { review: [review(1)] } });
  await s.later();
  assert.deepEqual([s.fake.requests.flatMap((r) => r.searched), s.texts()], [[], []]);
});

test('a review asked for by name, changes on your pull request and an issue assigned to you become tasks', async (t) => {
  const s = await setup(t);
  Object.assign(s.asks, { review: [review(1)], changes: [changes(2)], assigned: [assigned(3)] });
  await s.later();
  assert.deepEqual(await s.lines(), [
    '- [ ] Review: Title 1 [acme/web#1](https://github.com/acme/web/pull/1) ➕ 2026-12-15',
    '- [ ] Address the changes: Title 2 [acme/web#2](https://github.com/acme/web/pull/2) ➕ 2026-12-15',
    '- [ ] Title 3 [acme/web#3](https://github.com/acme/web/issues/3) ➕ 2026-12-15',
  ]);
  assert.doesNotMatch(s.fake.requests.map((r) => r.query).join(), /mutation/);
  await s.later();
  assert.equal((await s.lines()).length, 3);
  assert.ok(!s.said.join().includes('acme'), 'the log names nothing');
});

test('only what happened after it was turned on', async (t) => {
  const s = await setup(t, { asks: { review: [review(1, { at: BEFORE })], checks: [about(4, pr({ headRefOid: 'c1', statusCheckRollup: { state: 'FAILURE' } }))] }, make: { enabled: true, checks: true } });
  s.asks.changes = [changes(2, { at: BEFORE })];
  await s.later();
  assert.deepEqual(s.texts(), []);
  // Each kind from its own switch on.
  s.asks.mention = [about(5, pr({ body: '', comments: { nodes: [{ id: 'm1', createdAt: AFTER, author: user('mira'), body: 'What do you say, @priya?', url: 'https://github.com/x' }] } }))];
  s.clock.now += 10 * 60_000;
  await s.settings.set({ github: { make: { mention: true } } });
  await s.later();
  assert.deepEqual(s.texts(), []);
});

test('bots, and what you ask of yourself, also with your other account, make no tasks', async (t) => {
  const s = await setup(t, { make: { enabled: true, mention: true }, more: { [OSKAR]: { login: 'oskar', repos: ['acme/web'], asks: {} } } });
  const says = (id, by, body) => ({ id, createdAt: AFTER, author: by, body, url: 'https://github.com/x' });
  Object.assign(s.asks, {
    review: [review(1, { by: bot('renovate') }), review(2, { by: user('priya') }), review(3, { by: user('Oskar') })],
    changes: [changes(4, { by: bot('copilot') })],
    assigned: [assigned(5, { by: user('priya') })],
    mention: [about(6, pr({ body: '', comments: { nodes: [says('m1', bot('ci'), '@priya look'), says('m2', user('oskar'), '@priya look'), says('m3', user('mira'), 'mail@priya.test and @priya-b')] } }))],
  });
  await s.later();
  assert.deepEqual(s.texts(), []);
});

test('two accounts that see one request make one task', async (t) => {
  const s = await setup(t, { more: { [OSKAR]: { login: 'oskar', repos: ['acme/web'], asks: {} } } });
  const both = { ...review(1), reviewRequests: { nodes: [{ requestedReviewer: user('priya') }, { requestedReviewer: user('oskar') }] } };
  both.asked = { nodes: [...both.asked.nodes, { id: 'rr1b', createdAt: AFTER, actor: user('mira'), requestedReviewer: user('oskar') }] };
  s.asks.review = [both];
  s.tokens[OSKAR].asks.review = [both];
  await s.later();
  assert.equal((await s.lines()).length, 1);
});

test('teams, mentions and failed checks only with their switches', async (t) => {
  const found = {
    review: [review(1, { who: { __typename: 'Team', name: 'acme/web-team' } })],
    mention: [about(2, issue({ body: 'Hey @Priya', id: 'I2', createdAt: AFTER, comments: { nodes: [] } }))],
  };
  const failing = [about(3, pr({ headRefOid: 'c2', statusCheckRollup: { state: 'FAILURE' } }))];
  const s = await setup(t);
  Object.assign(s.asks, found, { checks: failing });
  await s.later();
  assert.deepEqual([s.texts(), s.fake.requests.flatMap((r) => r.searched)], [[], ['review', 'changes', 'assigned']]);
  const all = await setup(t, { make: { enabled: true, team: true, mention: true, checks: true } });
  Object.assign(all.asks, found, { checks: failing });
  await all.later();
  assert.deepEqual(all.texts().sort(), ['Fix the checks: Title 3', 'Reply: Title 2', 'Review: Title 1']);
});

test('once you reviewed it the untouched task goes; one you changed stays and says why', async (t) => {
  const nodes = {};
  const s = await setup(t, { nodes });
  s.asks.review = [review(1), review(2)];
  Object.assign(nodes, { 'acme/web#1': review(1), 'acme/web#2': review(2) });
  await s.later();
  const two = s.vault.tasks().find((x) => x.description.includes('/2'));
  await s.vault.edit(two.id, two.raw, (l) => l.replace('Title 2', 'Title 2 with care'));
  s.asks.review = [];
  const done = { reviewRequests: { nodes: [] }, latestReviews: { nodes: [{ author: user('priya') }] } };
  Object.assign(nodes, { 'acme/web#1': about(1, pr(done)), 'acme/web#2': about(2, pr(done)) });
  await s.later();
  assert.deepEqual(s.texts(), ['Review: Title 2 with care']);
  assert.equal(s.sources.gone(s.vault.tasks()[0]), 'you reviewed it');
});

test('not in what a search finds is no answer: a pull request that can not be read keeps its task', async (t) => {
  const nodes = { 'acme/web#1': review(1) };
  const s = await setup(t, { nodes });
  s.asks.review = [review(1)];
  await s.later();
  // Still asked for, only not found; then no longer readable; then GitHub is down.
  s.asks.review = [];
  await s.later();
  assert.equal(s.texts().length, 1);
  s.tokens[PRIYA].repos = [];
  await s.later();
  assert.equal(s.texts().length, 1);
  s.tokens[PRIYA].fail = 'error';
  await s.later();
  assert.equal(s.texts().length, 1);
});

test('merged, closed, approved, unassigned and green again: each request ends with its word', async (t) => {
  const nodes = {};
  const s = await setup(t, { nodes, make: { enabled: true, checks: true } });
  Object.assign(s.asks, { review: [review(1), review(5)], changes: [changes(2)], assigned: [assigned(3)], checks: [about(4, pr({ headRefOid: 'c2', statusCheckRollup: { state: 'FAILURE' } }))] });
  await s.later();
  assert.equal(s.texts().length, 5);
  // Touched, so that they stay and say it.
  for (const x of s.vault.tasks()) await s.vault.edit(x.id, x.raw, (l) => `${l} ⏫`);
  for (const k of Object.keys(s.asks)) s.asks[k] = [];
  Object.assign(nodes, {
    'acme/web#1': about(1, pr({ state: 'MERGED' })), 'acme/web#2': about(2, pr({ reviewDecision: 'APPROVED' })), 'acme/web#3': about(3, issue({ assignees: { nodes: [] } })),
    'acme/web#4': about(4, pr({ statusCheckRollup: { state: 'SUCCESS' } })), 'acme/web#5': about(5, pr({ reviewRequests: { nodes: [] }, latestReviews: { nodes: [] } })),
  });
  await s.later();
  assert.deepEqual(s.vault.tasks().map((x) => s.sources.gone(x)), ['merged', 'no longer asked for', 'approved', 'no longer yours', 'checks passed']);
});

test('a waiting task about it comes back when a review is asked for again, and there is no second one', async (t) => {
  const s = await setup(t, { note: '- [ ] Look at [web 1](https://github.com/acme/web/pull/1) #wf\n', nodes: { 'acme/web#1': pr() } });
  s.asks.review = [review(1)];
  await s.later();
  assert.equal((await s.lines()).length, 1);
  const [x] = s.vault.tasks();
  assert.equal(s.github.back(x), 'review requested');
  assert.match(s.github.news(x).reasons[0].text, /review requested by mira/);
  await s.github.keep(x);
  await s.later();
  assert.equal(s.github.back(s.vault.tasks()[0]), null);
});

const NOT_ALLOWED = { type: 'FORBIDDEN', message: 'Resource not accessible by personal access token' };
const LINKED = '- [ ] Look at [acme/web#9](https://github.com/acme/web/pull/9) #now\n';
const failing = (n, x) => about(n, pr({ headRefOid: 'c2', statusCheckRollup: { state: 'FAILURE' }, ...x }));

test('of a waiting task and its copy both come back when a review is asked for again, and only the copy that waits when the original doesn’t', async (t) => {
  const s = await setup(t, { nodes: { 'acme/web#1': pr() } });
  s.asks.review = [review(1)];
  await s.later();
  const act = async (action, i = 0) => { const { id, raw } = s.vault.tasks()[i]; assert.equal((await s.call('POST', '/api/act', { items: [{ id, raw }], action })).status, 200); };
  await act('wf');
  await act('duplicate');
  const back = () => s.vault.tasks().map((x) => s.github.back(x));
  assert.deepEqual(back(), [null, null]);
  s.asks.review = [review(1, { id: 'rr2', at: '2026-12-15T09:09:00Z' })];
  await s.later();
  assert.deepEqual([back().every(Boolean), s.vault.tasks().length], [true, 2]);
  await act('wf');
  s.asks.review = [review(1, { id: 'rr3', at: '2026-12-15T09:14:00Z' })];
  await s.later();
  assert.deepEqual([back().map(Boolean), s.vault.tasks().length], [[false, true], 2]);
});

test('one kind GitHub refuses takes neither the other kinds nor the links with it, and the settings know which', async (t) => {
  for (const [broken, why] of [[NOT_ALLOWED, 'right'], [{ type: 'FORBIDDEN', message: 'Resource protected by organization SAML enforcement.', extensions: { saml_failure: true } }, 'sso'], [{ message: 'Something went wrong' }, 'failed'], [{ status: 502 }, 'failed'], ['slow', 'failed']]) {
    const nodes = { 'acme/web#9': pr() };
    const s = await setup(t, { note: LINKED, nodes, make: { enabled: true, team: true, checks: true }, patience: broken === 'slow' ? 300 : undefined });
    s.tokens[PRIYA].breaks = { checks: broken };
    Object.assign(s.asks, { review: [review(1)], assigned: [assigned(3)] });
    await s.next();
    assert.deepEqual(s.texts().slice(1).sort(), ['Review: Title 1', 'Title 3'], why);
    assert.deepEqual([(await s.account()).state, (await s.account()).lacks], ['works', { checks: why }]);
    // From then on each is asked for by itself, and the links as before.
    s.asks.changes = [changes(2, { at: '2026-12-15T09:07:00Z' })];
    nodes['acme/web#9'] = pr({ state: 'MERGED', closedAt: '2026-12-15T09:07:00Z' });
    await s.next();
    assert.ok(s.texts().includes('Address the changes: Title 2'));
    assert.ok(s.fake.requests.every((r) => r.searched.length < 2));
    assert.equal(s.github.refs(s.vault.tasks()[0])[0].state, 'merged');
    // Once it may, nothing is lacking any more.
    s.tokens[PRIYA].breaks = {};
    await s.next();
    assert.deepEqual((await s.account()).lacks, {});
  }
});

test('requests that all fail leave the account and its links alone', async (t) => {
  const nodes = { 'acme/web#9': pr() };
  const s = await setup(t, { note: LINKED, nodes });
  for (const broken of [NOT_ALLOWED, { status: 502 }]) {
    s.tokens[PRIYA].breaks = { review: broken, changes: broken, assigned: broken };
    for (const state of ['CLOSED', 'OPEN', 'MERGED']) {
      nodes['acme/web#9'] = pr({ state });
      await s.later(1);
      await s.next(1);
      assert.equal(s.github.refs(s.vault.tasks()[0])[0].state, state.toLowerCase());
      assert.equal(s.github.refs(s.vault.tasks()[0])[0].missed, null);
      const { state: is, lacks } = await s.account();
      assert.deepEqual([is, Object.keys(lacks)], ['works', ['review', 'changes', 'assigned']]);
    }
  }
});

test('asking whether a request still stands may fail too, and the links are read all the same', async (t) => {
  const nodes = { 'acme/web#9': pr(), 'acme/web#1': review(1) };
  const s = await setup(t, { note: LINKED, nodes });
  s.asks.review = [review(1)];
  await s.next();
  s.asks.review = [];
  s.tokens[PRIYA].breaks = { over: { status: 502 } };
  await s.next();
  await s.next(1);
  assert.ok(s.fake.requests.some((r) => r.asked.includes('acme/web#9')));
  assert.equal((await s.account()).state, 'works');
  assert.equal(s.texts().length, 2);
});

test('a used up rate limit is one for the links too', async (t) => {
  const s = await setup(t, { note: LINKED, nodes: { 'acme/web#9': pr() } });
  s.tokens[PRIYA].breaks = { review: { type: 'RATE_LIMIT', message: 'API rate limit exceeded' } };
  await s.next(5);
  assert.equal((await s.account()).state, 'limited');
});

test('checks a token may not see are no checks that passed or failed: that is said, and old ones make no tasks later', async (t) => {
  const s = await setup(t, { make: { enabled: true, checks: true } });
  s.asks.checks = [failing(1, { statusCheckRollup: null })];
  s.tokens[PRIYA].beside = [{ ...NOT_ALLOWED, path: ['checks', 'nodes', 0, 'statusCheckRollup'] }];
  const fresh = await setup(t, { make: { enabled: true, checks: true }, asks: s.asks, more: { [PRIYA]: s.tokens[PRIYA] } });
  assert.deepEqual([fresh.texts(), (await fresh.account()).lacks], [[], { checks: 'right' }]);
  fresh.tokens[PRIYA].beside = [];
  fresh.tokens[PRIYA].asks.checks = [failing(1)];
  await fresh.next();
  assert.deepEqual([fresh.texts(), (await fresh.account()).lacks], [[], {}]);
  fresh.tokens[PRIYA].asks.checks = [failing(1), failing(2)];
  await fresh.next();
  assert.deepEqual(fresh.texts(), ['Fix the checks: Title 2']);
});

test('a team the token may not see still asks for a review', async (t) => {
  const s = await setup(t, { make: { enabled: true, team: true } });
  s.asks.review = [review(1, { who: null })];
  s.tokens[PRIYA].beside = [{ ...NOT_ALLOWED, path: ['review', 'nodes', 0, 'reviewRequests', 'nodes', 0, 'requestedReviewer'] }, { ...NOT_ALLOWED, path: ['review', 'nodes', 0, 'asked', 'nodes', 0, 'requestedReviewer'] }];
  await s.next();
  assert.deepEqual([s.texts(), (await s.account()).lacks], [['Review: Title 1'], {}]);
  assert.doesNotMatch(s.fake.requests.map((r) => r.query).join(), /combinedSlug/);
});

test('the log has GitHub’s own reason, once, and names nobody and nothing', async (t) => {
  const s = await setup(t, { note: LINKED, nodes: { 'acme/web#9': pr() }, make: { enabled: true, checks: true } });
  s.said.length = 0;
  s.tokens[PRIYA].breaks = { checks: { type: 'FORBIDDEN', message: `\`acme\` forbids ${PRIYA} for priya from 203.0.113.7 on acme/web, see https://github.com/acme/web. Title 9 isn’t "Title 9"` } };
  await s.next();
  await s.next();
  const why = s.said.filter((x) => /FORBIDDEN/.test(x));
  assert.equal(why.length, 1, s.said.join('\n'));
  assert.match(why[0], /^github: account 1 \(token\), checks: 200 FORBIDDEN, .*forbids/);
  assert.doesNotMatch(s.said.join(), /acme|priya|ghp_|203\.0|https:|"Title/i);
  s.tokens[PRIYA].fail = 'down';
  await s.next();
  assert.match(s.said.join('\n'), /account 1 \(token\), links: no connection/);
});

const clean = (n, x) => about(n, ready(x));
const LATER = { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' };

test('one of your pull requests is ready to merge: a task from the switch on, once, and until it is merged', async (t) => {
  const nodes = { 'acme/web#2': ready() };
  const s = await setup(t, { nodes, make: { enabled: true, ready: true }, asks: { ready: [clean(1), clean(4, LATER), clean(5, { statusCheckRollup: { state: 'PENDING' } })] } });
  assert.deepEqual(s.texts(), [], 'ready before');
  // GitHub had not worked out 4 yet: it was ready then.
  s.asks.ready = [clean(1), clean(2), clean(3, LATER), clean(4), clean(6, { mergeStateStatus: 'BLOCKED' })];
  await s.later();
  assert.deepEqual(await s.lines(), ['- [ ] Merge: Title 2 [acme/web#2](https://github.com/acme/web/pull/2) ➕ 2026-12-15']);
  // Checks run again: it stays, and stays one.
  s.asks.ready = [clean(1)];
  nodes['acme/web#2'] = ready({ headRefOid: 'c2', statusCheckRollup: { state: 'PENDING' } });
  await s.later();
  s.asks.ready = [clean(1), clean(2, { headRefOid: 'c2' })];
  await s.later();
  assert.equal((await s.lines()).length, 1);
  s.asks.ready = [];
  nodes['acme/web#2'] = pr({ state: 'MERGED', closedAt: AFTER });
  await s.later();
  assert.deepEqual(await s.lines(), []);
});

test('ready to merge is off at first, asks for your own pull requests only, and makes no task where an open one has the link', async (t) => {
  const s = await setup(t);
  assert.equal(s.settings.get().github.make.ready, false);
  assert.ok(!s.fake.requests.flatMap((r) => r.searched).includes('ready'));
  const LINK = '- [ ] Mine [acme/web#1](https://github.com/acme/web/pull/1)\n';
  const on = await setup(t, { note: LINK, nodes: { 'acme/web#1': ready() }, make: { enabled: true, ready: true } });
  on.asks.ready = [clean(1)];
  await on.later();
  assert.deepEqual(on.texts(), ['Mine']);
  assert.match(on.fake.requests.map((r) => r.query).join(), /ready: search\([^)]*is:pr author:@me/);
});

test('no task to merge what you may not merge, nor before a review that was asked for', async (t) => {
  const asked = { reviewRequests: { nodes: [{ requestedReviewer: user('mira') }] } };
  const s = await setup(t, { make: { enabled: true, ready: true } });
  s.tokens[PRIYA].may = { 'acme/web': 'READ' };
  s.asks.ready = [clean(1)];
  await s.later();
  assert.deepEqual(s.texts(), []);
  s.tokens[PRIYA].may = {};
  s.asks.ready = [clean(2, asked), clean(3, { ...asked, latestOpinionatedReviews: { nodes: [{ state: 'APPROVED', commit: { oid: 'c1' } }] } })];
  await s.later(61);
  assert.deepEqual(s.texts(), ['Merge: Title 3']);
});

test('ready to merge where only another account may merge', async (t) => {
  const s = await setup(t, { make: { enabled: true, ready: true }, more: { [OSKAR]: { login: 'oskar', repos: ['acme/web'], asks: {} } } });
  s.tokens[PRIYA].may = { 'acme/web': 'READ' };
  s.asks.ready = [clean(1)];
  await s.later();
  assert.deepEqual(s.texts(), ['Merge: Title 1']);
});

test('a task to merge that was deleted is not made again when commits come', async (t) => {
  const s = await setup(t, { make: { enabled: true, ready: true } });
  s.asks.ready = [clean(1)];
  await s.later();
  const [x] = s.vault.tasks();
  await s.call('POST', '/api/act', { id: x.id, raw: x.raw, action: 'delete' });
  s.asks.ready = [clean(1, { headRefOid: 'c2' })];
  await s.later();
  assert.deepEqual(s.texts(), []);
});

test('a task to merge goes when a review is asked for after all, and comes again with the approval', async (t) => {
  const nodes = { 'acme/web#1': clean(1) };
  const s = await setup(t, { nodes, make: { enabled: true, ready: true } });
  s.asks.ready = [clean(1)];
  await s.later();
  assert.deepEqual(s.texts(), ['Merge: Title 1']);
  const asked = { reviewRequests: { nodes: [{ requestedReviewer: user('mira') }] } };
  nodes['acme/web#1'] = clean(1, asked);
  s.asks.ready = [clean(1, asked)];
  await s.later();
  assert.deepEqual(s.texts(), []);
  const approved = { latestOpinionatedReviews: { nodes: [{ state: 'APPROVED', commit: { oid: 'c1' }, author: user('mira') }] } };
  nodes['acme/web#1'] = clean(1, approved);
  s.asks.ready = [clean(1, approved)];
  await s.later();
  assert.deepEqual(s.texts(), ['Merge: Title 1']);
});

test('ready before the switch, then not, then ready again: that is new', async (t) => {
  const s = await setup(t, { make: { enabled: true, ready: true }, asks: { ready: [clean(1), clean(2)] } });
  s.asks.ready = [clean(1, { statusCheckRollup: { state: 'PENDING' } }), clean(2, LATER)];
  await s.later();
  s.asks.ready = [clean(1), clean(2)];
  await s.later();
  assert.deepEqual(s.texts(), ['Merge: Title 1']);
});

test('what earlier versions kept of tasks to merge, with the commit, still counts', async (t) => {
  const { mkdtemp: dir } = await import('node:fs/promises');
  const at = await dir(join(tmpdir(), 'tro-old-'));
  const id = 'ready acme/web#1 0a1b2c3d';
  await writeFile(join(at, 's.json'), JSON.stringify({ sources: { github: { offered: { [id]: 5, 'ready acme/web#1 ffff': 7, r2: 3 }, made: { 'acme/web#1': { line: 'x', ids: [id, 'ready acme/web#1 ffff'], kinds: { [id]: 'ready', 'ready acme/web#1 ffff': 'ready' }, gone: null } } } } }));
  await writeFile(join(at, 'g.json'), JSON.stringify({ make: { ready: { since: AFTER, before: { a0: [id] } }, checks: { since: AFTER, before: { a0: ['checks acme/web#1 0a1b'] } } } }));
  const offers = (await openOffers(join(at, 's.json'))).sources.github;
  assert.deepEqual([offers.offered, offers.made['acme/web#1'].ids, offers.made['acme/web#1'].kinds], [{ 'ready acme/web#1': 7, r2: 3 }, ['ready acme/web#1'], { 'ready acme/web#1': 'ready' }]);
  const { make } = await openState(join(at, 'g.json'));
  assert.deepEqual([make.ready.before.a0, make.checks.before.a0], [['ready acme/web#1'], ['checks acme/web#1 0a1b']]);
});

test('a task of GitHub’s says so to the page, a copy of it and one’s own do not', async (t) => {
  const s = await setup(t);
  s.asks.review = [review(1)];
  await s.later();
  const [x] = s.vault.tasks();
  await s.call('POST', '/api/act', { id: x.id, raw: x.raw, action: 'duplicate' });
  await s.vault.append('Inbox.md', '- [ ] Mine');
  const made = async () => (await s.call('POST', '/api/view', { view: 'inbox' })).body.sections[0].tasks.map((y) => y.made);
  assert.deepEqual(await made(), ['github', null, null]);
  await s.call('POST', '/api/act', { id: x.id, raw: x.raw, action: 'tier', value: 'now' });
  assert.equal((await s.call('POST', '/api/view', { view: 'focus' })).body.sections[0].tasks[0].made, null);
});

test('snoozing a task of GitHub’s neither counts nor asks for a first small step', async (t) => {
  const s = await setup(t);
  s.asks.review = [review(1)];
  await s.later();
  for (const day of ['2026-12-20', '2026-12-21', '2026-12-22']) {
    const [x] = s.vault.tasks();
    const { body } = await s.call('POST', '/api/act', { id: x.id, raw: x.raw, action: 'start', value: day, steps: true });
    assert.equal(body.step, null);
  }
  assert.doesNotMatch((await s.lines())[0], /\^/);
});

test('ready before the switch, though it was not known yet who may merge: no task for it later', async (t) => {
  const more = { [OSKAR]: { login: 'oskar', repos: ['acme/web'], asks: {}, fail: 'down' } };
  const s = await setup(t, { make: { enabled: true, ready: true }, may: { 'acme/web': 'READ' }, more, asks: { ready: [clean(1)] } });
  s.tokens[OSKAR].fail = null;
  await s.later(61);
  assert.deepEqual(s.texts(), []);
});

test('approved, with another reviewer still asked: checks that run again take no task to merge away', async (t) => {
  const approved = { reviewRequests: { nodes: [{ requestedReviewer: user('leo') }] }, latestOpinionatedReviews: { nodes: [{ state: 'APPROVED', commit: { oid: 'c1' }, author: user('mira') }] } };
  const nodes = {};
  const s = await setup(t, { nodes, make: { enabled: true, ready: true } });
  s.asks.ready = [clean(1, approved)];
  await s.later();
  s.asks.ready = [];
  // Rules of the branch are not asked for here.
  nodes['acme/web#1'] = about(1, pr({ ...approved, statusCheckRollup: { state: 'PENDING' }, baseRef: undefined }));
  await s.later();
  assert.deepEqual(s.texts(), ['Merge: Title 1']);
});

test('a search that leaves a pull request out does not make it new', async (t) => {
  const s = await setup(t, { make: { enabled: true, ready: true }, asks: { ready: [clean(1)] } });
  s.asks.ready = [];
  await s.later();
  s.asks.ready = [clean(1)];
  await s.later();
  assert.deepEqual(s.texts(), []);
});

test('ready before the switch, then with changes to make, which the search leaves out: ready again is new', async (t) => {
  const nodes = {};
  const s = await setup(t, { nodes, make: { enabled: true, ready: true }, asks: { ready: [clean(1), clean(2)] } });
  s.asks.ready = [];
  nodes['acme/web#1'] = clean(1, { reviewDecision: 'CHANGES_REQUESTED' });
  nodes['acme/web#2'] = clean(2);
  await s.later();
  s.asks.ready = [clean(1), clean(2)];
  await s.later();
  assert.deepEqual(s.texts(), ['Merge: Title 1']);
});

test('snoozed while the switch for tasks is off, it still goes once that is on again', async (t) => {
  const nodes = { 'acme/web#1': review(1) };
  const s = await setup(t, { nodes });
  s.asks.review = [review(1)];
  await s.later();
  await s.settings.set({ github: { make: { enabled: false } } });
  const [x] = s.vault.tasks();
  await s.call('POST', '/api/act', { id: x.id, raw: x.raw, action: 'start', value: '2026-12-22' });
  await s.settings.set({ github: { make: { enabled: true } } });
  s.asks.review = [];
  nodes['acme/web#1'] = about(1, pr({ state: 'MERGED', closedAt: AFTER }));
  await s.later();
  assert.deepEqual(s.texts(), []);
});

test('with the switch for tasks off nothing is taken out any more, so none counts as GitHub’s', async (t) => {
  const s = await setup(t);
  s.asks.review = [review(1)];
  await s.later();
  await s.settings.set({ github: { make: { enabled: false } } });
  assert.equal((await s.call('POST', '/api/view', { view: 'inbox' })).body.sections[0].tasks[0].made, null);
});
