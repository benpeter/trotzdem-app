// What GitHub says about a pull request or an issue, and that in words.
const CHECKS = { SUCCESS: 'passed', FAILURE: 'failed', ERROR: 'failed', PENDING: 'running', EXPECTED: 'running' };
const REVIEWS = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'required' };
const REASONS = { NOT_PLANNED: 'not_planned', DUPLICATE: 'duplicate' };

// What the branch asks for before a merge, from what GitHub lets the account read of it:
// { required: approvals, or null when it can't be read, owners: a code owner's among them, lastPush: one of the last commit }.
function rulesOf(base) {
  const classic = base?.branchProtectionRule;
  // What the branch asks of this user. Someone who may merge without approvals gets 0 there, so only more says something.
  const mine = base?.refUpdateRule;
  const rules = (base?.rules?.nodes ?? []).filter((r) => r?.repositoryRuleset?.enforcement === 'ACTIVE' && r.parameters?.requiredApprovingReviewCount !== undefined).map((r) => r.parameters);
  const most = Math.max(...[classic, mine, ...rules].map((r) => r?.requiredApprovingReviewCount ?? 0));
  // Without either there is no rule; GitHub leaves the first out, without a word, when the account may not read it.
  const known = most > 0 || Boolean(classic) || rules.length > 0 || Boolean(base && !mine);
  return {
    required: known ? most : null,
    owners: Boolean(classic?.requiresCodeOwnerReviews || mine?.requiresCodeOwnerReviews || rules.some((r) => r.requireCodeOwnerReview)),
    lastPush: Boolean(classic?.requireLastPushApproval || rules.some((r) => r.requireLastPushApproval)),
  };
}

// { review: 'approved', 'changes', 'required' or null, approvals: { given, required } or null }. Approved: the approvals the
// branch asks for are there, at least one. GitHub's own decision is null for someone who may merge without them; then
// the number decides, and without a number nothing is said.
function reviewOf(node) {
  const { required, owners, lastPush } = rulesOf(node.baseRef);
  const last = node.latestOpinionatedReviews?.nodes.filter(Boolean) ?? [];
  const given = last.filter((r) => r.state === 'APPROVED');
  const enough = given.length >= Math.max(required, 1);
  const own = () => {
    if (last.some((r) => r.state === 'CHANGES_REQUESTED')) return 'changes';
    if (required === null || (!required && !enough)) return null;
    if (!enough || (lastPush && !given.some((r) => r.commit?.oid === node.headRefOid))) return 'required';
    return owners ? null : 'approved';
  };
  const decision = REVIEWS[node.reviewDecision] ?? own();
  return {
    review: decision === 'approved' && required !== null && !enough ? 'required' : decision,
    approvals: required === null ? null : { given: given.length, required },
  };
}

// Who may merge.
export const mayPush = (permission) => ['ADMIN', 'MAINTAIN', 'WRITE'].includes(permission);
const isOne = (login, logins) => logins.some((x) => x && x.toLowerCase() === login?.toLowerCase());
// Whether a review is still to come: one that was asked for, or that of someone else who looked and did not approve. A reviewer
// the account may not see is a team.
const owedOf = (node, own) => Boolean(node.reviewRequests?.nodes.some((r) => r?.requestedReviewer?.__typename !== 'Bot')
  || node.latestReviews?.nodes.some((r) => r?.author && r.state !== 'APPROVED' && r.author.__typename !== 'Bot' && !isOne(r.author.login, [node.author?.login, ...own])));

// What a node of GitHub's answer says: { type, state, checks, review, approvals, owed, yours, may, conflicts, closedAt }. Checks,
// review and conflicts only while it is open. own: the logins of the user; yours: a review is asked of them; may: whether the user may merge it, null when that is not known.
export function statusOf(node, own = []) {
  const type = node.__typename === 'PullRequest' ? 'pr' : 'issue';
  const none = { checks: null, review: null, approvals: null, conflicts: false, closedAt: node.closedAt ?? null };
  if (type === 'issue') return { type, state: node.state === 'OPEN' ? 'open' : REASONS[node.stateReason] ?? 'completed', ...none };
  if (node.state !== 'OPEN') return { type, state: node.state === 'MERGED' ? 'merged' : 'closed', ...none };
  return {
    type,
    state: node.isDraft ? 'draft' : 'open',
    checks: CHECKS[node.statusCheckRollup?.state] ?? null,
    ...reviewOf(node),
    owed: owedOf(node, own),
    yours: Boolean(node.reviewRequests?.nodes.some((r) => isOne(r?.requestedReviewer?.login, own))),
    may: node.repository?.viewerPermission ? mayPush(node.repository.viewerPermission) : null,
    // GitHub works this out when asked; until then it is not known.
    conflicts: node.mergeable === 'UNKNOWN' ? null : node.mergeable === 'CONFLICTING',
    // Whether GitHub would merge it now, by all rules of the branch; not known until it worked that out.
    merge: node.mergeStateStatus?.toLowerCase() ?? null,
    closedAt: null,
  };
}

// The reviews that were asked for are still to come, and there is no approval.
export const isOwed = (s) => Boolean(s.owed && s.review !== 'approved');

// The labels a task gets from its pull requests, never written into a note. Ready to merge first: that is done with one
// click. A review comes last: others owe it.
const READY = '#git/ready-to-merge';
const TAGS = [READY, '#git/changes-requested', '#git/checks-failed', '#git/has-conflicts', '#git/waiting-for-review'];

// The one of a pull request, or null: for a draft, a finished one, and while something is not known.
export function gitTagOf(s) {
  if (s?.type !== 'pr' || s.state !== 'open') return null;
  if (s.review === 'changes') return '#git/changes-requested';
  if (s.checks === 'failed') return '#git/checks-failed';
  if (s.conflicts) return '#git/has-conflicts';
  if (s.review === 'required') return '#git/waiting-for-review';
  // Where the branch asks for no approval, the reviews that were asked for count.
  if (isOwed(s)) return s.yours ? null : '#git/waiting-for-review';
  // GitHub also says clean to someone who may merge without the approvals, so those have to be known, and to someone who
  // may not merge at all.
  const approved = s.review === 'approved' || s.approvals?.required === 0;
  return approved && s.may && s.conflicts === false && s.checks !== 'running' && ['clean', 'has_hooks'].includes(s.merge) ? READY : null;
}
export const isReady = (s) => gitTagOf(s) === READY;
// The one of a task, from the states of all it links to.
export function gitTag(statuses) {
  const have = statuses.map(gitTagOf);
  return TAGS.find((x) => have.includes(x)) ?? null;
}

const STATE_WORDS = {
  open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed', completed: 'Closed as completed', not_planned: 'Closed as not planned', duplicate: 'Closed as duplicate',
};
const REVIEW_WORDS = { approved: 'approved', changes: 'changes requested', required: 'review required' };

const reviewWords = ({ review, approvals }) => (review === 'required' && approvals?.given < approvals?.required
  ? `${approvals.given} of ${approvals.required} approvals` : REVIEW_WORDS[review]);
export const statusWords = (s) => [
  STATE_WORDS[s.state], s.checks && `checks ${s.checks}`, reviewWords(s), s.conflicts && 'has conflicts',
].filter(Boolean).join(', ');

export const finished = (s) => Boolean(s) && !['open', 'draft'].includes(s.state);

// The word in front of the labels of a task whose references are all finished.
export function backWord(statuses) {
  const prs = statuses.filter((s) => s.type === 'pr');
  return prs.length && prs.every((s) => s.state === 'merged') ? 'merged' : 'closed';
}
