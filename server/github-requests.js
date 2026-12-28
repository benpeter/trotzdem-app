// What someone on GitHub wants from the person: the searches for it, what counts in their answers, and whether a request
// is over. server/github.js asks and hands the result to server/sources.js.
import { finished, isOwed, isReady, statusOf } from '../core/github.js';

// The switches (settings.github.make) and what each task says to do.
export const MAKES = ['review', 'changes', 'assigned', 'mention', 'team', 'checks', 'ready'];
const LEAD = { review: 'Review', team: 'Review', changes: 'Address the changes', assigned: null, mention: 'Reply', checks: 'Fix the checks', ready: 'Merge' };

const WHO = '__typename login';
// A team needs no name here: a token that may not see teams gets null for it.
const REVIEWER = 'requestedReviewer { __typename ... on User { login } }';
const REVIEWS = `latestOpinionatedReviews(last: 10, writersOnly: true) { nodes { id state submittedAt author { ${WHO} } } }`;
// What a branch asks for before a merge.
export const RULES = `baseRef {
      branchProtectionRule { requiredApprovingReviewCount requiresCodeOwnerReviews requireLastPushApproval }
      refUpdateRule { requiredApprovingReviewCount requiresCodeOwnerReviews }
      rules(first: 30) { nodes { repositoryRuleset { enforcement } parameters { ... on PullRequestParameters { requiredApprovingReviewCount requireCodeOwnerReview requireLastPushApproval } } } }
    }`;
// The reviews that were asked for, and the last one of each person.
export const OWED = 'reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } } } } latestReviews(first: 20) { nodes { state author { __typename login } } }';
const BASE = `number title url repository { nameWithOwner viewerPermission } author { ${WHO} }`;
// What tells whether one can be merged now; the rules of its branch as in server/github.js.
const MERGE = `state isDraft reviewDecision mergeable mergeStateStatus headRefOid statusCheckRollup { state }
  latestOpinionatedReviews(last: 10, writersOnly: true) { nodes { state commit { oid } } } ${OWED} ${RULES}`;
const FAILED = ['FAILURE', 'ERROR'];

// One search per kind that is on, by name; a team's reviews come with one's own.
export function searches(on, since) {
  const find = (name, words, fields) => [name, `${name}: search(type: ISSUE, first: 50, query: ${JSON.stringify(`is:open archived:false ${words} sort:updated-desc`)}) { nodes { ${fields} } }`];
  const mention = `${BASE} id createdAt body comments(last: 50) { nodes { id createdAt body author { ${WHO} } } }`;
  return Object.fromEntries([
    (on.review || on.team) && find('review', 'is:pr review-requested:@me', `... on PullRequest { ${BASE} reviewRequests(first: 50) { nodes { ${REVIEWER} } } asked: timelineItems(last: 50, itemTypes: [REVIEW_REQUESTED_EVENT]) { nodes { ... on ReviewRequestedEvent { id createdAt actor { ${WHO} } ${REVIEWER} } } } }`),
    on.changes && find('changes', 'is:pr author:@me review:changes_requested', `... on PullRequest { ${BASE} reviewDecision ${REVIEWS} }`),
    on.assigned && find('assigned', 'is:issue assignee:@me', `... on Issue { ${BASE} asked: timelineItems(last: 50, itemTypes: [ASSIGNED_EVENT]) { nodes { ... on AssignedEvent { id createdAt actor { ${WHO} } assignee { ... on User { login } } } } } }`),
    on.mention && find('mention', `mentions:@me updated:>=${since.slice(0, 10)}`, `... on PullRequest { ${mention} } ... on Issue { ${mention} }`),
    on.checks && find('checks', 'is:pr author:@me status:failure', `... on PullRequest { ${BASE} headRefOid statusCheckRollup { state } }`),
    on.ready && find('ready', 'is:pr author:@me draft:false -status:failure -review:changes_requested -review:required', `... on PullRequest { __typename ${BASE} ${MERGE} }`),
  ].filter(Boolean));
}

const NOT_ALLOWED = (e) => e.type === 'FORBIDDEN' || e.type === 'INSUFFICIENT_SCOPES' || /not accessible by/i.test(e.message ?? '');
// Why a kind can't be asked for: sso, a right the token lacks, or an error of GitHub's.
export const lackOf = (errors) => (errors.some((e) => e.extensions?.saml_failure || /\bSAML\b/.test(e.message ?? '')) ? 'sso' : errors.some(NOT_ALLOWED) ? 'right' : 'failed');

// What stands beside the answers to searches(): { <search>: why } for what the token may not see and Trotzdem needs. A
// reviewer it may not see is a team, which is all there is to know.
export function lacksIn(errors) {
  const mine = errors.filter((e) => NOT_ALLOWED(e) && e.path?.length && !e.path.includes('requestedReviewer'));
  return Object.fromEntries(mine.map((e) => [e.path[0], lackOf(mine.filter((x) => x.path[0] === e.path[0]))]));
}

// The kinds a search is for.
export const kindsOf = (search) => (search === 'review' ? ['review', 'team'] : [search]);

const same = (a, b) => a?.toLowerCase() === b?.toLowerCase();
const byTime = (a, b) => Date.parse(a.at) - Date.parse(b.at);

// The requests in the answer to searches(): [{ id, kind, key, url, name, title, lead, by, at }]; at is null for failed
// checks and ready to merge, which GitHub gives no time; unsure: ready unless GitHub, still working it out, says no. login: whose account it was; mine: all of the person's;
// may: what the person may do in a repository with any of them, by its name.
export function requestsIn(data, on, { login, mine, may = new Map() }) {
  const counts = (who) => who?.__typename !== 'Bot' && !mine.some((m) => same(m, who?.login));
  const out = [];
  const add = (kind, node, { id, by = null, at, unsure = false }) => {
    const name = `${node.repository.nameWithOwner}#${node.number}`;
    out.push({ id, kind, key: name.toLowerCase(), url: node.url, name, title: node.title, lead: LEAD[kind], by: by?.login ?? null, at, unsure });
  };
  const of = (name) => (data[name]?.nodes ?? []).filter((n) => n?.number);
  const last = (list) => list.sort(byTime).at(-1);

  for (const node of of('review')) {
    const direct = node.reviewRequests?.nodes.some((r) => same(r?.requestedReviewer?.login, login));
    const asked = node.asked.nodes.filter((e) => e?.id && (direct ? same(e.requestedReviewer?.login, login) : e.requestedReviewer?.__typename !== 'User'));
    const e = last(asked.map((x) => ({ id: x.id, by: x.actor, at: x.createdAt })));
    const kind = direct ? 'review' : 'team';
    if (e && on[kind] && counts(e.by)) add(kind, node, e);
  }
  for (const node of of('changes')) {
    const e = last((node.latestOpinionatedReviews?.nodes ?? []).filter((r) => r?.state === 'CHANGES_REQUESTED' && counts(r.author)).map((r) => ({ id: r.id, by: r.author, at: r.submittedAt })));
    if (e) add('changes', node, e);
  }
  for (const node of of('assigned')) {
    const e = last(node.asked.nodes.filter((x) => x?.id && same(x.assignee?.login, login)).map((x) => ({ id: x.id, by: x.actor, at: x.createdAt })));
    if (e && counts(e.by)) add('assigned', node, e);
  }
  const named = new RegExp(`(?<![\\w@/.-])@${login}(?![\\w-])`, 'i');
  for (const node of of('mention')) {
    const e = last([node, ...(node.comments?.nodes ?? [])].filter((x) => x?.id && counts(x.author) && named.test(x.body ?? '')).map((x) => ({ id: x.id, by: x.author, at: x.createdAt })));
    if (e) add('mention', node, e);
  }
  for (const node of of('checks')) if (FAILED.includes(node.statusCheckRollup?.state)) add('checks', node, { id: `checks ${node.repository.nameWithOwner}#${node.number} ${node.headRefOid}`, at: null });
  for (const node of of('ready')) {
    const repo = node.repository.nameWithOwner.toLowerCase();
    const status = statusOf(may.has(repo) ? { ...node, repository: { viewerPermission: may.get(repo) } } : node, mine);
    // GitHub works it out when asked. Until it has, or while nobody can say who may merge, it may have been ready all along.
    const unsure = !isReady(status) && isReady({ ...status, may: status.may ?? true, conflicts: status.conflicts ?? false, merge: status.merge === 'unknown' ? 'clean' : status.merge });
    if (unsure || isReady(status)) add('ready', node, { id: `ready ${node.repository.nameWithOwner}#${node.number}`, at: null, unsure });
  }
  return out;
}

// What says whether a request still stands: a search leaves out, without a word, what a token may not see.
export function lookup(keys) {
  const repos = [...new Set(keys.map((k) => k.slice(0, k.indexOf('#'))))];
  const fields = `... on PullRequest { state isDraft reviewDecision headRefOid statusCheckRollup { state } author { login } reviewRequests(first: 50) { nodes { ${REVIEWER} } } latestReviews(first: 50) { nodes { state author { ${WHO} } } } ${REVIEWS} } `
    + '... on Issue { state stateReason assignees(first: 50) { nodes { login } } }';
  const query = repos.map((repo, i) => {
    const [owner, name] = repo.split('/');
    const numbers = keys.filter((k) => k.startsWith(`${repo}#`)).map((k) => k.slice(repo.length + 1));
    return `o${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${numbers.map((n) => `n${n}: issueOrPullRequest(number: ${n}) { __typename ${fields} }`).join(' ')} }`;
  }).join(' ');
  return { query, node: (data, key) => data[`o${repos.indexOf(key.slice(0, key.indexOf('#')))}`]?.[`n${key.slice(key.indexOf('#') + 1)}`] ?? null };
}

// The word for a request that is over for now, and comes again: a review was asked for after all. The rules of the branch are not
// known here, so one approval is enough to leave it.
export function laterWord(kind, node, { mine }) {
  const approved = node.reviewDecision === 'APPROVED' || node.latestOpinionatedReviews?.nodes.some((r) => r?.state === 'APPROVED');
  return kind === 'ready' && !approved && isOwed(statusOf(node, mine)) ? 'waits for a review' : null;
}

// The word for a request that is over, or null while it stands.
export function overWord(kind, node, { mine }) {
  const isMine = (login) => mine.some((m) => same(m, login));
  // A question stays one, whatever becomes of the pull request.
  if (kind === 'mention') return null;
  const status = statusOf(node);
  if (finished(status)) return status.state === 'merged' ? 'merged' : 'closed';
  const asked = node.reviewRequests?.nodes ?? [];
  if (kind === 'review') {
    if (asked.some((r) => isMine(r.requestedReviewer?.login))) return null;
    return node.latestReviews?.nodes.some((r) => isMine(r.author?.login)) ? 'you reviewed it' : 'no longer asked for';
  }
  if (kind === 'team') return asked.some((r) => r.requestedReviewer?.__typename !== 'User') ? null : 'no longer asked for';
  if (kind === 'assigned') return node.assignees?.nodes.some((a) => isMine(a.login)) ? null : 'no longer yours';
  if (kind === 'changes') {
    if (node.reviewDecision === 'APPROVED') return 'approved';
    return node.reviewDecision === 'CHANGES_REQUESTED' || node.latestOpinionatedReviews?.nodes.some((r) => r?.state === 'CHANGES_REQUESTED') ? null : 'changes no longer asked for';
  }
  // Only merged or closed ends it, or a review that is still to come (laterWord): with new commits it is not ready for a while, and still to be merged.
  if (kind === 'ready') return null;
  // Running again is not over yet.
  return node.statusCheckRollup?.state === 'SUCCESS' ? 'checks passed' : null;
}
