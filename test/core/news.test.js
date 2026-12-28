import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learn, reasons } from '../../core/news.js';

const pr = (x) => ({ __typename: 'PullRequest', state: 'OPEN', isDraft: false, closedAt: null, reviewDecision: null, mergeable: 'MERGEABLE', statusCheckRollup: null, headRefOid: 'c1', ...x });
const by = (login, kind = 'User') => ({ login, __typename: kind });
const comment = (id, login, at, kind) => ({ __typename: 'IssueComment', id, createdAt: at, url: `u#${id}`, author: login && by(login, kind) });
const review = (id, login, at, state = 'COMMENTED') => ({ __typename: 'PullRequestReview', id, state, submittedAt: at, url: `u#${id}`, author: by(login) });
const at = (n) => `2026-12-15T09:${String(n).padStart(2, '0')}:00.000Z`;
const ref = { key: 'acme/web#1', name: 'acme/web#1', url: 'https://github.com/acme/web/pull/1' };
const all = { done: true, approved: true, changes: true, comments: true, commits: true, checks: true, conflicts: true };

// Rounds at minutes 0, 5, 10…: what is new in each, and what a task back since `from` says.
function rounds(...nodes) {
  let known;
  const fresh = [];
  nodes.forEach((node, i) => {
    const r = learn(known, node, { time: at(i * 5), server: at(i * 5), mine: ['me'] });
    known = r.known;
    fresh.push([...r.fresh].sort());
  });
  return { known, fresh };
}
const say = (known, entry, on = all) => reasons(entry, [{ ref, known }], on).map((r) => r.word);
const since = (from) => Object.fromEntries(Object.keys(all).map((k) => [k, from]));

test('the first look: a review that is there is news, and so are a merge and conflicts; comments, commits and checks are not', () => {
  const { fresh } = rounds(pr({ reviewDecision: 'APPROVED', mergeable: 'CONFLICTING', statusCheckRollup: { state: 'SUCCESS' }, timelineItems: { nodes: [comment('a', 'leo', '2026-12-14T10:00:00Z')] } }));
  assert.deepEqual(fresh, [['approved', 'conflicts']]);
  assert.deepEqual(rounds(pr({ state: 'MERGED', closedAt: 'x' })).fresh, [['done']]);
  assert.deepEqual(rounds(pr({ reviewDecision: 'CHANGES_REQUESTED' })).fresh, [['changes']]);
});

test('comments: conversation, reviews that comment and replies count; one\'s own, bots\' and those that decide do not; each once', () => {
  const nodes = [
    comment('a', 'leo', at(1)), comment('b', 'ME', at(2)), comment('c', 'ci', at(2), 'Bot'), review('d', 'mira', at(3)), review('e', 'priya', at(3), 'APPROVED'), comment('f', null, at(4)),
  ];
  const reviews = { nodes: [{ id: 'd', comments: { totalCount: 3, nodes: [{ url: 'u#d1' }] } }] };
  const { known, fresh } = rounds(pr(), pr({ timelineItems: { nodes }, reviews }), pr({ timelineItems: { nodes }, reviews }));
  assert.deepEqual(fresh, [[], ['comments'], []]);
  const [r] = reasons(since(at(5)), [{ ref, known }], all);
  assert.deepEqual([r.word, r.count, r.url, r.text, r.at], ['5 comments', '5', 'u#a', '5 comments by leo, mira and others', at(4)]);
});

test('comments: one is one, more than nine and a list GitHub cut are 9+', () => {
  const some = (n, more) => rounds(pr(), pr({ timelineItems: { pageInfo: { hasPreviousPage: more }, nodes: Array.from({ length: n }, (_, i) => comment(`x${i}`, 'leo', at(3))) } })).known;
  assert.deepEqual(say(some(1), since(at(5))), ['1 comment']);
  assert.deepEqual(say(some(9), since(at(5))), ['9 comments']);
  assert.deepEqual(say(some(40), since(at(5))), ['9+ comments']);
  assert.deepEqual(say(some(2, true), since(at(5))), ['9+ comments']);
  assert.deepEqual(say(some(3), since(at(6))), []);
});

test('an approval taken back is none any more; given again it is not new, but a second request for changes is', () => {
  const approved = pr({ reviewDecision: 'APPROVED', latestOpinionatedReviews: { nodes: [review('r', 'priya', at(1), 'APPROVED')] } });
  const { known, fresh } = rounds(approved, pr({ reviewDecision: 'REVIEW_REQUIRED' }), approved);
  assert.deepEqual(fresh, [['approved'], [], []]);
  assert.deepEqual(say(known, since(at(0))), ['approved']);
  assert.deepEqual(say(rounds(approved, pr({ reviewDecision: 'REVIEW_REQUIRED' })).known, since(at(0))), []);
  const changes = (id, t) => pr({ reviewDecision: 'CHANGES_REQUESTED', latestOpinionatedReviews: { nodes: [review(id, 'leo', t, 'CHANGES_REQUESTED')] } });
  assert.deepEqual(rounds(changes('a', at(1)), changes('a', at(1)), changes('b', at(9)), approved).fresh, [['changes'], [], ['changes'], ['approved']]);
});

test('one\'s own review is no news, until someone else\'s joins it', () => {
  const by1 = (...logins) => pr({ reviewDecision: 'APPROVED', latestOpinionatedReviews: { nodes: logins.map((l, i) => review(l, l, at(i), 'APPROVED')) } });
  assert.deepEqual(rounds(by1('me'), by1('me', 'leo')).fresh, [[], ['approved']]);
});

test('checks: finished ones are new after the first look; a rerun with the same result on the same commit is not, and leaves no gap', () => {
  const run = (state, headRefOid = 'c1') => pr({ headRefOid, statusCheckRollup: state && { state } });
  assert.deepEqual(rounds(run('PENDING'), run('SUCCESS'), run('PENDING'), run('SUCCESS'), run('FAILURE'), run('PENDING', 'c2'), run('FAILURE', 'c2')).fresh, [[], ['checks'], [], [], ['checks'], [], ['checks']]);
  assert.deepEqual(say(rounds(run('PENDING'), run('FAILURE'), run('PENDING')).known, since(at(5))), ['checks failed']);
  assert.deepEqual(rounds(run('SUCCESS'), run('SUCCESS')).fresh, [[], []]);
});

test('conflicts: new each time they appear; while GitHub works it out, the last answer stays', () => {
  const is = (mergeable) => pr({ mergeable });
  const { fresh, known } = rounds(is('MERGEABLE'), is('CONFLICTING'), is('UNKNOWN'), is('CONFLICTING'), is('MERGEABLE'), is('CONFLICTING'), is('UNKNOWN'));
  assert.deepEqual(fresh, [[], ['conflicts'], [], [], [], ['conflicts'], []]);
  assert.deepEqual([known.conflicts, say(known, since(at(5)))], [true, ['conflicts']]);
});

test('commits: new ones by others; one\'s own on top do not hide them; a forced push goes by its last commit', () => {
  const push = (...list) => pr({ headRefOid: list.at(-1)[0], commits: { nodes: list.map(([oid, login, name = login]) => ({ commit: { oid, author: { name, user: login && { login } } } })) } });
  const first = ['c1', 'leo'];
  assert.deepEqual(rounds(push(first), push(first, ['c2', 'me'])).fresh, [[], []]);
  assert.deepEqual(rounds(push(first), push(first, ['c2', 'leo'], ['c3', 'me'])).fresh, [[], ['commits']]);
  assert.deepEqual(rounds(push(first), push(first, ['c2', null, 'renovate[bot]'])).fresh, [[], []]);
  assert.deepEqual(rounds(push(first), push(['d1', 'me'], ['d2', 'leo'])).fresh, [[], ['commits']]);
  // Without the list (its switch is off) a push is noted, not told.
  assert.deepEqual(rounds(pr(), pr({ headRefOid: 'c2' })).fresh, [[], []]);
});

test('issues have comments and an end, nothing else', () => {
  const issue = (x) => ({ __typename: 'Issue', state: 'OPEN', stateReason: null, closedAt: null, ...x });
  assert.deepEqual(rounds(issue(), issue({ timelineItems: { nodes: [comment('a', 'leo', at(2))] } }), issue({ state: 'CLOSED', closedAt: 'x' })).fresh, [[], ['comments'], ['done']]);
});

test('states kept by 1.2\'s first builds: the review counts as not seen, comments from now on', () => {
  const old = { type: 'pr', state: 'open', checks: 'passed', review: 'approved', conflicts: false, closedAt: null, read: at(0) };
  const { fresh } = learn(old, pr({ reviewDecision: 'APPROVED', statusCheckRollup: { state: 'SUCCESS' }, timelineItems: { nodes: [comment('a', 'leo', at(1))] } }), { time: at(5), server: at(5), mine: [] });
  assert.deepEqual([...fresh], ['approved']);
});

test('several at once: the most important first, over all links; done needs all of them, and switches count', () => {
  const a = rounds(pr(), pr({ reviewDecision: 'APPROVED', mergeable: 'CONFLICTING', statusCheckRollup: { state: 'FAILURE' }, timelineItems: { nodes: [comment('a', 'leo', at(2))] } })).known;
  const b = rounds(pr(), pr({ reviewDecision: 'CHANGES_REQUESTED' })).known;
  const m = rounds(pr({ state: 'MERGED', closedAt: at(1) })).known;
  const two = { ...ref, key: 'acme/web#2', name: 'acme/web#2' };
  const both = [{ ref, known: a }, { ref: two, known: b }];
  assert.deepEqual(reasons(since(at(5)), both, all).map((r) => [r.kind, r.name]), [
    ['changes', 'acme/web#2'], ['approved', 'acme/web#1'], ['comments', 'acme/web#1'], ['conflicts', 'acme/web#1'], ['checks', 'acme/web#1'],
  ]);
  assert.deepEqual(reasons(since(at(5)), both, { comments: true }).map((r) => r.word), ['1 comment']);
  assert.deepEqual(reasons(since(at(0)), [{ ref, known: m }, { ref: two, known: b }], { done: true }), []);
  assert.deepEqual(reasons(since(at(0)), [{ ref, known: m }, { ref: two, known: m }], all).map((r) => r.word), ['merged', 'merged']);
  // Comments on several links add up in the word.
  assert.deepEqual(reasons(since(at(5)), [{ ref, known: a }, { ref: two, known: a }], { comments: true }).map((r) => [r.word, r.text]), [['2 comments', '1 comment by leo'], ['2 comments', '1 comment by leo']]);
});

test('back as approved under the first rule of 1.2 with too few approvals: it waits again, and the real approval is news', () => {
  const few = (n) => pr({ reviewDecision: 'APPROVED', baseRef: { branchProtectionRule: { requiredApprovingReviewCount: 2 } }, latestOpinionatedReviews: { nodes: ['leo', 'mira'].slice(0, n).map((l, i) => review(l, l, at(1 + i * 9), 'APPROVED')) } });
  const old = { ...rounds(few(2)).known, verdict: { is: 'approved', by: 'leo', at: at(1), url: null, found: at(1) } };
  delete old.approvals;
  const next = learn(old, few(1), { time: at(5), server: at(5), mine: [] });
  assert.deepEqual([[...next.fresh], next.known.review, next.known.verdict], [[], 'required', undefined]);
  assert.deepEqual([...learn(next.known, few(2), { time: at(11), server: at(11), mine: [] }).fresh], ['approved']);
});

test('ready to merge stays while only who may merge is not known, and goes with anything else that stands in the way', () => {
  const free = { mergeStateStatus: 'CLEAN', baseRef: { branchProtectionRule: null, refUpdateRule: null, rules: { nodes: [] } } };
  const mine = pr({ ...free, repository: { viewerPermission: 'WRITE' } });
  const kept = (x) => rounds(mine, pr({ ...free, ...x })).known.ready;
  assert.equal(kept({}), at(0));
  assert.equal(kept({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }), undefined);
  assert.equal(kept({ statusCheckRollup: { state: 'FAILURE' }, headRefOid: 'c2' }), undefined);
  assert.equal(kept({ repository: { viewerPermission: 'READ' } }), undefined);
});
