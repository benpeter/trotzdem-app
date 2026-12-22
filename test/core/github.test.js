import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backWord, finished, statusOf, statusWords } from '../../core/github.js';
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
    ['acme/web#4', 'Fix #4 [draft] and notes for acme/web#5'], ['acme/web#5', 'acme/web#5'],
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
