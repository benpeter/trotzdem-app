import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  firstLink, linkify, mailLink, mailTaskText, pageTaskText, parseTaskUrl, slackLink, taskUrl,
  obsidianUrl,
} from '../../core/links.js';

const gh = (ref) => {
  const [repo, n] = ref.split('#');
  return { text: ref, url: `https://github.com/${repo}/issues/${n}` };
};

test('org/repo#number becomes a link to the issue or pull request on GitHub', () => {
  assert.deepEqual(linkify('chase leo on acme/web-app#1073, acme/api-service#644.'), [
    { text: 'chase leo on ' }, gh('acme/web-app#1073'), { text: ', ' }, gh('acme/api-service#644'), { text: '.' },
  ]);
  assert.deepEqual(linkify('(acme-labs/apps#79)'), [{ text: '(' }, gh('acme-labs/apps#79'), { text: ')' }]);
  assert.deepEqual(linkify('mira/tro.app_2#3'), [gh('mira/tro.app_2#3')]);
});

test('only full org/repo#number references count', () => {
  for (const s of ['api-service#651', 'see https://github.com/acme/x#1', 'a/b#c', 'x/y#12abc', 'mail a.b/c#1', 'plain']) {
    assert.deepEqual(linkify(s), [{ text: s }], s);
  }
  assert.deepEqual(linkify(''), []);
});

test('a task link is tro://task/<block id>?file=<path>, readable, with what a URL needs encoded', () => {
  assert.equal(taskUrl({ path: 'Areas/Home/Tasks.md', blockId: 'tro-1a2b3c' }), 'tro://task/tro-1a2b3c?file=Areas/Home/Tasks.md');
  assert.equal(taskUrl({ path: '_org/Inbox/Für Mira & Co.md', blockId: 'x1' }), 'tro://task/x1?file=_org/Inbox/F%C3%BCr%20Mira%20%26%20Co.md');
  assert.equal(taskUrl({ path: 'a.md', blockId: null }), null);
});

test('reading a task link gives the block id and the file; anything else is not one', () => {
  assert.deepEqual(parseTaskUrl('tro://task/x1?file=_org/Inbox/F%C3%BCr%20Mira%20%26%20Co.md'), { blockId: 'x1', path: '_org/Inbox/Für Mira & Co.md' });
  assert.deepEqual(parseTaskUrl('tro://task/tro-1a2b3c'), { blockId: 'tro-1a2b3c', path: null });
  assert.equal(parseTaskUrl('tro://task/'), null);
  assert.equal(parseTaskUrl('tro://task/bad id'), null);
  assert.equal(parseTaskUrl('https://github.com/acme/web-shop/issues/1'), null);
  assert.equal(parseTaskUrl('not a url'), null);
});

test('a mail link is a Mail message link in the text; the first one counts', () => {
  assert.equal(mailLink('[Re: Budget](message://%3Cabc@x.com%3E) and [b](message://%3Cb@x%3E)'), 'message://%3Cabc@x.com%3E');
  assert.equal(mailLink('see message:%3Cabc@x.com%3E today'), 'message:%3Cabc@x.com%3E');
  assert.equal(mailLink('[Budget](https://outlook.office365.com/mail/0/search?q=Budget%20plan) #now'), null);
  assert.equal(mailLink('[PR](https://github.com/a/b/pull/1) acme/web-shop#1'), null);
  assert.equal(mailLink('commit message: fix the build'), null);
});

test('a task from a mail is its subject linking to the message; brackets and #numbers stay text', () => {
  assert.equal(
    mailTaskText({ subject: 'Re: [acme/web-app] feat(api): pace (PR #1154)', messageId: 'acme/web-app/pull/1154/review/63@github.com' }),
    '[Re: \\[acme/web-app\\] feat(api): pace (PR \\#1154)](message://%3Cacme/web-app/pull/1154/review/63@github.com%3E)',
  );
  assert.equal(mailTaskText({ subject: '  Lunch\n tomorrow ', messageId: 'l@x' }), '[Lunch tomorrow](message://%3Cl@x%3E)');
  assert.equal(mailTaskText({ subject: 'Lunch', url: 'https://outlook.office.com/mail/0/search?q=Lunch' }), null);
  assert.equal(mailTaskText({ subject: '', messageId: 'a(b) c@x' }), '[(no subject)](message://%3Ca%28b%29%20c@x%3E)');
});

test('a task from a web page: its title linking to the page', () => {
  assert.equal(
    pageTaskText({ title: 'Fix the CORS preflight · Pull Request #12 · acme/admin', url: 'https://github.com/acme/admin/pull/12' }),
    '[Fix the CORS preflight · Pull Request \\#12 · acme/admin](https://github.com/acme/admin/pull/12)',
  );
  assert.equal(
    pageTaskText({ title: '  Foo [bar]\n page ', url: 'https://en.wikipedia.org/wiki/Foo_(bar)' }),
    '[Foo \\[bar\\] page](https://en.wikipedia.org/wiki/Foo_%28bar%29)',
  );
  assert.equal(pageTaskText({ title: '', url: 'https://example.com/a?b=1' }), '[example.com/a?b=1](https://example.com/a?b=1)');
  for (const url of ['chrome://newtab/', 'about:blank', 'file:///Users/x.html', '', undefined]) {
    assert.equal(pageTaskText({ title: 'x', url }), null);
  }
});

test('a Slack link is a link to a Slack conversation or message; the first one counts', () => {
  const thread = 'https://sample-team.slack.com/archives/C0SAMPLE2/p1700000000000100?thread_ts=1699999000.000200&cid=C0SAMPLE2';
  assert.equal(slackLink(`[thread](${thread}) #now [b](https://sample-team.slack.com/archives/D1/p2)`), thread);
  assert.equal(slackLink('see https://acme.enterprise.slack.com/archives/C0SAMPLE2/p1700000000000100.'), 'https://acme.enterprise.slack.com/archives/C0SAMPLE2/p1700000000000100');
  assert.equal(slackLink('in https://acme.enterprise.slack.com/archives/C0SAMPLE2'), 'https://acme.enterprise.slack.com/archives/C0SAMPLE2');
  for (const s of ['https://slack.com/intl/en-gb/', 'https://evil.io/x.slack.com/archives/C1/p1', 'https://a.slack.com.evil.io/archives/C1/p1',
    'https://acme.enterprise.slack.com/files/U02/F0B/untitled', 'plain']) {
    assert.equal(slackLink(s), null, s);
  }
});

test('the link of a task: its mail, then its Slack link, then the first web link', () => {
  assert.equal(firstLink('[x](https://a.io) [m](message://%3Ca@b%3E)'), 'message://%3Ca@b%3E');
  assert.equal(firstLink('[doc](https://a.io/x) [t](https://sample-team.slack.com/archives/C1/p1)'), 'https://sample-team.slack.com/archives/C1/p1');
  assert.equal(firstLink('see [the doc](https://docs.io/a?b=1) now'), 'https://docs.io/a?b=1');
  assert.equal(firstLink('check https://github.com/acme/web-app/pull/1 today'), 'https://github.com/acme/web-app/pull/1');
  assert.equal(firstLink('at https://a.io/x.'), 'https://a.io/x');
  for (const s of ['acme/web-app#1 plain', '[[some note]] #now', '']) assert.equal(firstLink(s), null, s);
});

test('a note opens in Obsidian at its line with the Advanced URI plugin, without it at the note, else not there', () => {
  const at = { vault: 'My notes', path: 'Areas/Home & garden.md', line: 4 };
  assert.equal(obsidianUrl('line', at), 'obsidian://adv-uri?vault=My%20notes&filepath=Areas%2FHome%20%26%20garden.md&line=5');
  assert.equal(obsidianUrl('note', at), 'obsidian://open?vault=My%20notes&file=Areas%2FHome%20%26%20garden.md');
  assert.equal(obsidianUrl(null, at), null);
});
