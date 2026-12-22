// Pull requests and issues on GitHub that a task links to, what GitHub says about them, and that in words.
import { REF } from './links.js';
import { displayText } from './task.js';

const PAGE = String.raw`https?:\/\/(?:www\.)?github\.com\/([\w-]+)\/([\w.-]+)\/(pull|issues)\/(\d+)(?!\w)`;
const URL_RE = new RegExp(`^${PAGE}`);
const PLAIN_RE = new RegExp(`${PAGE}|${REF}`, 'g');
// A markdown link, or a link to a note, which is no reference whatever it reads.
const LINK_RE = /\[\[[^\]]+\]\]|\[((?:\\.|[^\]\\])+)\]\(([^)]*)\)/g;
// In front of each reference while the text turns into what the list shows; no text has this character.
const MARK = '\uFDD0';

// The references of a task, each once: { key, name: 'acme/web-shop#12', url, at: where it starts in the shown text }.
export function githubRefs({ description }) {
  const refs = new Map();
  const mark = (owner, repo, kind, number) => {
    const name = `${owner}/${repo}#${number}`;
    const key = name.toLowerCase();
    if (refs.has(key)) return '';
    refs.set(key, { key, name, url: `https://github.com/${owner}/${repo}/${kind}/${number}` });
    return MARK;
  };
  const plain = (text) => text.replace(PLAIN_RE, (m, o1, r1, kind, n1, o2, r2, n2) => (o1 ? mark(o1, r1, kind, n1) : mark(o2, r2, 'issues', n2)) + m);
  let marked = '';
  let from = 0;
  for (const m of description.matchAll(LINK_RE)) {
    marked += plain(description.slice(from, m.index));
    const [, label, target] = m;
    const hit = target?.match(URL_RE);
    marked += label === undefined ? m[0] : `${hit ? mark(...hit.slice(1)) : ''}[${plain(label)}](${target})`;
    from = m.index + m[0].length;
  }
  marked += plain(description.slice(from));
  if (!refs.size) return [];
  const parts = displayText({ description: marked }).split(MARK);
  let at = 0;
  return [...refs.values()].map((r, i) => {
    at += parts[i].length;
    return { ...r, at };
  });
}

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
