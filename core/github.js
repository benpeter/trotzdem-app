// What GitHub says about a pull request or an issue, and that in words.
const CHECKS = { SUCCESS: 'passed', FAILURE: 'failed', ERROR: 'failed', PENDING: 'running', EXPECTED: 'running' };
const REVIEWS = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'required' };
const REASONS = { NOT_PLANNED: 'not_planned', DUPLICATE: 'duplicate' };

// What a node of GitHub's answer says: { type, state, checks, review, conflicts, closedAt }. Checks, review and
// conflicts only while it is open.
export function statusOf(node) {
  const type = node.__typename === 'PullRequest' ? 'pr' : 'issue';
  const none = { checks: null, review: null, conflicts: false, closedAt: node.closedAt ?? null };
  if (type === 'issue') return { type, state: node.state === 'OPEN' ? 'open' : REASONS[node.stateReason] ?? 'completed', ...none };
  if (node.state !== 'OPEN') return { type, state: node.state === 'MERGED' ? 'merged' : 'closed', ...none };
  return {
    type,
    state: node.isDraft ? 'draft' : 'open',
    checks: CHECKS[node.statusCheckRollup?.state] ?? null,
    review: REVIEWS[node.reviewDecision] ?? null,
    // GitHub works this out when asked; until then it is not known.
    conflicts: node.mergeable === 'UNKNOWN' ? null : node.mergeable === 'CONFLICTING',
    closedAt: null,
  };
}

const STATE_WORDS = {
  open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed', completed: 'Closed as completed', not_planned: 'Closed as not planned', duplicate: 'Closed as duplicate',
};
const REVIEW_WORDS = { approved: 'approved', changes: 'changes requested', required: 'review required' };

export const statusWords = (s) => [
  STATE_WORDS[s.state], s.checks && `checks ${s.checks}`, REVIEW_WORDS[s.review], s.conflicts && 'has conflicts',
].filter(Boolean).join(', ');

export const finished = (s) => Boolean(s) && !['open', 'draft'].includes(s.state);

// The word in front of the labels of a task whose references are all finished.
export function backWord(statuses) {
  const prs = statuses.filter((s) => s.type === 'pr');
  return prs.length && prs.every((s) => s.state === 'merged') ? 'merged' : 'closed';
}
