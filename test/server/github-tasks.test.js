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
import { fakeGithub, issue, pr } from './fake-github.js';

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

async function setup(t, { note = '', make = { enabled: true }, asks = {}, nodes = {}, more = {} } = {}) {
  const tokens = { [PRIYA]: { login: 'priya', repos: ['acme/web'], asks }, ...more };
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
  await settings.set({ github: { enabled: true, accounts: [...items].map(([id, token]) => ({ id, login: tokens[token].login })), make } });
  const sources = createSources({ notes: () => api.notes, tasks: () => vault.tasks(), state: await openOffers(join(root, '.sources.json')), today: () => '2026-12-15', now: () => clock.now });
  const github = createGithub({
    api: fake.api, tasks: () => vault.tasks(), repos: () => vault.repos(), settings: () => settings.get().github, save: (patch) => settings.set({ github: patch }),
    state: await openState(join(root, '.github.json')), keychain: { get: async (id) => items.get(id) }, now: () => clock.now, log: (x) => said.push(x), sources,
  });
  const api = createApi({ vault, settings, today: () => '2026-12-15', inbox: 'Inbox.md', now: () => clock.now, github, sources });
  await github.check({ all: true });
  const s = {
    ...fake, fake, tokens, vault, settings, github, sources, clock, said,
    asks: tokens[PRIYA].asks,
    later: async (minutes = 5) => { clock.now += minutes * 60_000; fake.requests.length = 0; await github.check({ all: true }); },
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
