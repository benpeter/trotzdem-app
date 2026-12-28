import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backWord, finished, gitTag, statusOf, statusWords } from '../../core/github.js';
import { githubRefs } from '../../core/mentions.js';
import { parseTaskLine, displayText } from '../../core/task.js';

const refs = (text) => githubRefs(parseTaskLine(`- [ ] ${text}`));
const at = (text) => {
  const shown = displayText(parseTaskLine(`- [ ] ${text}`));
  return refs(text).map((r) => [r.name, shown.slice(r.at)]);
};

test('references: links and addresses of pull requests and issues, and org/repo#123, where the list shows them', () => {
  assert.deepEqual(refs('Ask Priya about [the header](https://github.com/acme/web-shop/pull/12) #wf 📅 2026-12-20'), [
    { key: 'acme/web-shop#12', name: 'acme/web-shop#12', url: 'https://github.com/acme/web-shop/pull/12', at: 16 },
  ]);
  assert.deepEqual(at('Wait for https://github.com/Acme/api/issues/7#issuecomment-1, then acme/web.site#3.'), [
    ['Acme/api#7', 'https://github.com/Acme/api/issues/7#issuecomment-1, then acme/web.site#3.'], ['acme/web.site#3', 'acme/web.site#3.'],
  ]);
  assert.deepEqual(at('#now   [Fix \\#4 \\[draft\\]](https://github.com/acme/web/pull/4/files?w=1) and  [notes](https://example.com) for acme/web#5'), [
    ['acme/web#4', '#4 [draft] and notes for acme/web#5'], ['acme/web#5', 'acme/web#5'],
  ]);
});

test('references: each once, whatever its spelling, and nothing that only looks like one', () => {
  assert.deepEqual(at('[acme/web#4](https://github.com/acme/web/pull/4) again: Acme/Web#4'), [['acme/web#4', 'acme/web#4 again: Acme/Web#4']]);
  for (const s of [
    'https://github.com/acme/web', 'https://github.com/acme/web/pull/new', 'https://github.com/acme/web/pull/12x', 'web#4', 'plain',
    'https://github.example.com/acme/web/pull/4', 'https://example.com/?u=https:x', '[[acme/web#4|the header]]', '[x](notes/acme/web#4)',
  ]) assert.deepEqual(refs(s), [], s);
});

const pr = (x) => ({ __typename: 'PullRequest', state: 'OPEN', isDraft: false, closedAt: null, reviewDecision: null, mergeable: 'MERGEABLE', statusCheckRollup: null, ...x });
const words = (node) => statusWords(statusOf(node));

test('states in GitHub\'s meaning, in words', () => {
  assert.equal(words(pr()), 'Open');
  assert.equal(words(pr({ statusCheckRollup: { state: 'SUCCESS' }, reviewDecision: 'APPROVED' })), 'Open, checks passed, approved');
  assert.equal(words(pr({ statusCheckRollup: { state: 'FAILURE' }, reviewDecision: 'CHANGES_REQUESTED' })), 'Open, checks failed, changes requested');
  assert.equal(words(pr({ statusCheckRollup: { state: 'ERROR' } })), 'Open, checks failed');
  assert.equal(words(pr({ statusCheckRollup: { state: 'PENDING' }, reviewDecision: 'REVIEW_REQUIRED', mergeable: 'CONFLICTING' })), 'Open, checks running, review required, has conflicts');
  assert.equal(words(pr({ statusCheckRollup: { state: 'EXPECTED' }, isDraft: true })), 'Draft, checks running');
  // What the checks and the review said last is history once it is merged.
  assert.equal(words(pr({ state: 'MERGED', statusCheckRollup: { state: 'FAILURE' }, reviewDecision: 'APPROVED', mergeable: 'CONFLICTING' })), 'Merged');
  assert.equal(words(pr({ state: 'CLOSED', isDraft: true })), 'Closed');
  const issue = (x) => words({ __typename: 'Issue', state: 'CLOSED', stateReason: null, closedAt: 'x', ...x });
  assert.equal(issue({ state: 'OPEN', stateReason: 'REOPENED' }), 'Open');
  assert.equal(issue(), 'Closed as completed');
  assert.equal(issue({ stateReason: 'NOT_PLANNED' }), 'Closed as not planned');
  assert.equal(issue({ stateReason: 'DUPLICATE' }), 'Closed as duplicate');
});

// base: what GitHub lets the account read of the rules of the branch; by: the last review of each, with the commit it was for.
const reviews = (...states) => ({ latestOpinionatedReviews: { nodes: states.map((x) => { const [state, oid = 'c1'] = x.split('@'); return { state, commit: { oid } }; }) } });
const base = ({ classic = null, mine = null, rules = [] } = {}) => ({ baseRef: { branchProtectionRule: classic, refUpdateRule: mine, rules: { nodes: rules } } });
const count = (n, more) => ({ requiredApprovingReviewCount: n, ...more });
const rule = (n, more, enforcement = 'ACTIVE') => ({ repositoryRuleset: { enforcement }, parameters: count(n, more) });
const review = (...x) => { const s = statusOf(pr({ headRefOid: 'c1', ...Object.assign({}, ...x) })); return [s.review, statusWords(s)]; };
const APPROVED = { reviewDecision: 'APPROVED' };

test('approved: the approvals the branch asks for are there, whoever may merge without them', () => {
  // The user may merge without: GitHub gives no decision, and says 0 for them.
  const bypass = base({ classic: count(1), mine: count(0) });
  assert.deepEqual(review(bypass), ['required', 'Open, 0 of 1 approvals']);
  assert.deepEqual(review(bypass, reviews('APPROVED')), ['approved', 'Open, approved']);
  assert.deepEqual(review(bypass, { statusCheckRollup: { state: 'SUCCESS' }, mergeStateStatus: 'CLEAN' }), ['required', 'Open, checks passed, 0 of 1 approvals']);
  // Two, by the rules of the branch, and one given.
  const two = base({ classic: count(1), rules: [rule(2), rule(1), rule(4, {}, 'EVALUATE'), { repositoryRuleset: { enforcement: 'ACTIVE' }, parameters: {} }, { parameters: null }] });
  assert.deepEqual(review(two, reviews('APPROVED')), ['required', 'Open, 1 of 2 approvals']);
  assert.deepEqual(review(two, reviews('APPROVED', 'APPROVED')), ['approved', 'Open, approved']);
  assert.deepEqual(review(two, reviews('APPROVED'), APPROVED), ['required', 'Open, 1 of 2 approvals']);
  // A dismissed approval is none, and a request for changes stands in the way.
  assert.deepEqual(review(bypass, reviews('DISMISSED')), ['required', 'Open, 0 of 1 approvals']);
  assert.deepEqual(review(bypass, reviews('APPROVED', 'CHANGES_REQUESTED')), ['changes', 'Open, changes requested']);
});

test('approved: a branch without a rule takes one approval, one with unknown rules only GitHub\'s own word', () => {
  assert.deepEqual(review(base()), [null, 'Open']);
  assert.deepEqual(review(base(), reviews('APPROVED')), ['approved', 'Open, approved']);
  assert.deepEqual(review(base({ classic: count(null) }), reviews('APPROVED')), ['approved', 'Open, approved']);
  // Rules the account may not read: 0 is only what they ask of the user.
  const hidden = base({ mine: count(0) });
  assert.deepEqual(review(hidden, reviews('APPROVED')), [null, 'Open']);
  assert.deepEqual(review(hidden, APPROVED, reviews('APPROVED')), ['approved', 'Open, approved']);
  assert.deepEqual(review({ baseRef: null }, reviews('APPROVED')), [null, 'Open']);
  assert.deepEqual(review(base({ mine: count(2) }), { reviewDecision: 'REVIEW_REQUIRED' }, reviews('APPROVED')), ['required', 'Open, 1 of 2 approvals']);
  assert.deepEqual(review(hidden, { reviewDecision: 'REVIEW_REQUIRED' }), ['required', 'Open, review required']);
  // Enough, but not from the ones it takes.
  assert.deepEqual(review(base({ mine: count(1) }), { reviewDecision: 'REVIEW_REQUIRED' }, reviews('APPROVED')), ['required', 'Open, review required']);
});

test('approved: whether a code owner approved is GitHub\'s to say; an approval of the last push is one of the last commit', () => {
  for (const owners of [base({ classic: count(1, { requiresCodeOwnerReviews: true }) }), base({ rules: [rule(1, { requireCodeOwnerReview: true })] })]) {
    assert.deepEqual(review(owners, reviews('APPROVED')), [null, 'Open']);
    assert.deepEqual(review(owners, reviews('APPROVED'), APPROVED), ['approved', 'Open, approved']);
  }
  const last = base({ rules: [rule(1, { requireLastPushApproval: true })] });
  assert.deepEqual(review(last, reviews('APPROVED@c0')), ['required', 'Open, review required']);
  assert.deepEqual(review(last, reviews('APPROVED@c1')), ['approved', 'Open, approved']);
});

test('finished: merged or closed, whatever the reason', () => {
  const s = (state) => ({ state });
  assert.deepEqual(['open', 'draft', 'merged', 'closed', 'completed', 'not_planned', 'duplicate'].filter((x) => finished(s(x))), ['merged', 'closed', 'completed', 'not_planned', 'duplicate']);
  assert.equal(finished(undefined), false);
});

test('the word for a task whose links are all finished: merged when every pull request is, else closed', () => {
  const s = (type, state) => ({ type, state });
  assert.equal(backWord([s('pr', 'merged')]), 'merged');
  assert.equal(backWord([s('pr', 'merged'), s('issue', 'completed')]), 'merged');
  assert.equal(backWord([s('pr', 'merged'), s('pr', 'closed')]), 'closed');
  assert.equal(backWord([s('issue', 'completed')]), 'closed');
});

const free = { ...base(), repository: { viewerPermission: 'WRITE' } };
const tag = (...x) => gitTag([statusOf(pr({ headRefOid: 'c1', mergeStateStatus: 'CLEAN', ...free, ...Object.assign({}, ...x) }))]);

test('the label of a pull request: ready to merge only when GitHub says so and the approvals are there', () => {
  assert.equal(tag(), '#git/ready-to-merge');
  assert.equal(tag({ statusCheckRollup: { state: 'SUCCESS' }, reviewDecision: 'APPROVED' }, reviews('APPROVED')), '#git/ready-to-merge');
  assert.equal(tag({ mergeStateStatus: 'HAS_HOOKS' }), '#git/ready-to-merge');
  // Not known, or something is missing that GitHub names no better.
  for (const mergeStateStatus of ['UNKNOWN', 'BLOCKED', 'BEHIND', 'UNSTABLE', 'DRAFT', undefined]) assert.equal(tag({ mergeStateStatus }), null, mergeStateStatus);
  assert.equal(tag({ statusCheckRollup: { state: 'PENDING' } }), null);
  assert.equal(tag({ mergeable: 'UNKNOWN' }), null);
  // The rules can't be read, and GitHub gives no decision: someone who may merge without approvals sees CLEAN too.
  assert.equal(tag({ baseRef: null }), null);
  assert.equal(tag({ baseRef: null, reviewDecision: 'APPROVED' }), '#git/ready-to-merge');
  assert.equal(tag(base({ classic: count(1) })), '#git/waiting-for-review');
});

// Reviews that were asked for and not given, and what each person said last.
const requested = (...who) => ({ reviewRequests: { nodes: who.map((x) => ({ requestedReviewer: x && { __typename: x } })) } });
const said = (state, login = 'mira', type = 'User') => ({ author: { login: 'priya' }, latestReviews: { nodes: [{ state, author: { __typename: type, login } }] } });

test('ready to merge only for someone who may merge it', () => {
  for (const [viewerPermission, label] of [['ADMIN', '#git/ready-to-merge'], ['MAINTAIN', '#git/ready-to-merge'], ['TRIAGE', null], ['READ', null], [null, null]]) {
    assert.equal(tag({ repository: { viewerPermission } }), label, viewerPermission);
    assert.equal(tag({ repository: { viewerPermission } }, reviews('APPROVED')), label, viewerPermission);
  }
  assert.equal(tag({ repository: undefined }), null);
});

test('where the branch asks for no approval, a review someone was asked for still has to come, or one approval', () => {
  assert.equal(tag(requested('User')), '#git/waiting-for-review');
  // A team the token may not see is null.
  assert.equal(tag(requested(null)), '#git/waiting-for-review');
  assert.equal(tag(requested('User', 'Team'), reviews('APPROVED')), '#git/ready-to-merge');
  assert.equal(tag(requested('Bot')), '#git/ready-to-merge');
  // The one who was asked waits for nobody, and it is not ready either.
  const forPriya = statusOf(pr({ mergeStateStatus: 'CLEAN', ...free, reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'Priya' } }] } }), ['priya', null]);
  assert.equal(gitTag([forPriya]), null);
  // Someone looked and did not approve, or the approval was taken back.
  for (const state of ['COMMENTED', 'DISMISSED']) assert.equal(tag(said(state)), '#git/waiting-for-review', state);
  assert.equal(tag(said('COMMENTED', 'priya')), '#git/ready-to-merge', 'an answer of its author');
  assert.equal(tag(said('COMMENTED', 'copilot', 'Bot')), '#git/ready-to-merge');
  // With another account of one's own, or by someone who is gone from GitHub.
  assert.equal(gitTag([statusOf(pr({ mergeStateStatus: 'CLEAN', ...free, ...said('COMMENTED', 'priya-work') }), ['priya', 'priya-work'])]), '#git/ready-to-merge');
  assert.equal(tag({ latestReviews: { nodes: [{ state: 'COMMENTED', author: null }] } }), '#git/ready-to-merge');
  assert.equal(tag(requested('User'), { statusCheckRollup: { state: 'FAILURE' } }), '#git/checks-failed');
});

test('the label of a pull request that is not ready says what matters most, and none for drafts, finished ones and issues', () => {
  const asked = { reviewDecision: 'CHANGES_REQUESTED' };
  const failed = { statusCheckRollup: { state: 'FAILURE' } };
  const conflicts = { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' };
  const required = { reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED' };
  assert.equal(tag(conflicts, failed, asked), '#git/changes-requested');
  assert.equal(tag(required, conflicts, failed), '#git/checks-failed');
  assert.equal(tag(required, conflicts), '#git/has-conflicts');
  assert.equal(tag(required), '#git/waiting-for-review');
  for (const x of [{ isDraft: true }, { isDraft: true, ...failed }, { state: 'MERGED' }, { state: 'CLOSED' }]) assert.equal(tag(x), null);
  assert.equal(gitTag([statusOf({ __typename: 'Issue', state: 'OPEN' })]), null);
});

test('with several links the task has one label: ready to merge first, a review others owe last', () => {
  const of = (x) => statusOf(pr({ mergeStateStatus: 'BLOCKED', ...free, ...x }));
  const clean = of({ mergeStateStatus: 'CLEAN' });
  const failed = of({ statusCheckRollup: { state: 'FAILURE' } });
  const required = of({ reviewDecision: 'REVIEW_REQUIRED' });
  assert.equal(gitTag([failed, required, clean]), '#git/ready-to-merge');
  assert.equal(gitTag([required, failed]), '#git/checks-failed');
  assert.equal(gitTag([statusOf(pr({ state: 'MERGED' })), required]), '#git/waiting-for-review');
  assert.equal(gitTag([]), null);
});
