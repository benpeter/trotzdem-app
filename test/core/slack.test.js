import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanTitle, conversationName, messageLanguage, slackAppLink, slackDomain, slackMessages, slackTaskText, titlePrompt, wordsTitle,
} from '../../core/slack.js';
import { parseTaskLine } from '../../core/task.js';

const permalink = 'https://sample-team.slack.com/archives/C0SAMPLE1/p1700000000000100';

test('the conversation is named from the Slack window or the message list: #channel or the people', () => {
  assert.equal(conversationName('Oskar Lind (DM) - Acme - Slack'), 'Oskar Lind');
  assert.equal(conversationName('Mira Novak, Leo Brandt (DM) - Acme - Slack'), 'Mira Novak, Leo Brandt');
  assert.equal(conversationName('shop-dev (Channel) - Acme - Slack'), '#shop-dev');
  assert.equal(conversationName('#shop-dev (Channel) - Acme - Slack'), '#shop-dev');
  assert.equal(conversationName('shop-team (Private channel) - Acme - Slack'), '#shop-team');
  assert.equal(conversationName('#shop-dev - Acme - Slack'), '#shop-dev');
  assert.equal(conversationName('Oskar Lind (direct message, away)'), 'Oskar Lind');
  assert.equal(conversationName('Thread in #shop-dev (channel)'), '#shop-dev');
  assert.equal(conversationName('Thread with olind (direct message, away)'), 'olind');
  assert.equal(conversationName('new-kitchen (private channel)'), '#new-kitchen');
  assert.equal(conversationName('new-kitchen (Private channel) - Acme - 2 new items - Slack'), '#new-kitchen');
  assert.equal(conversationName('Oskar Lind (DM) - Acme - 1 new item - Slack'), 'Oskar Lind');
});

test('views that are no conversation have no name', () => {
  for (const s of ['Threads - Acme - Slack', 'Activity - Acme - Slack', 'Activity - Acme - 2 new items - Slack', 'Slack', '', undefined]) {
    assert.equal(conversationName(s), null);
  }
});

test('Slack message labels lose their time and counts; empty ones go', () => {
  assert.deepEqual(slackMessages(['Alex Kim: see you! 02:34.']), ['Alex Kim: see you!']);
  assert.deepEqual(slackMessages(['Build Bot: done, all green 10:02. 4 reactions, 1 link.']), ['Build Bot: done, all green']);
  assert.deepEqual(slackMessages(['Sam Lee: meet at 9:30. ok? 2:15 PM.']), ['Sam Lee: meet at 9:30. ok?']);
  assert.deepEqual(slackMessages(['Ana:  one\n two 01:00.', '', '  ']), ['Ana: one two']);
  assert.deepEqual(slackMessages(undefined), []);
});

test('long threads keep the first message and the newest ones, each cut to 500 characters', () => {
  const m = (i) => `P${i}: ${'x'.repeat(396)}`;
  assert.deepEqual(slackMessages([0, 1, 2, 3, 4, 5].map(m)), [m(0), m(4), m(5)]);
  const [long] = slackMessages([`Ana: ${'y '.repeat(400)}`]);
  assert.equal(long.length, 501);
  assert.ok(long.endsWith('…'));
});

test('the language of the messages, from their common words; English by default', () => {
  assert.equal(messageLanguage('Nora: Kannst du mir bis morgen die Rechnung für Dezember schicken? Danke!'), 'German');
  assert.equal(messageLanguage('Priya: could you review the preflight PR before Friday?'), 'English');
  assert.equal(messageLanguage('Léa: peux-tu envoyer la facture pour décembre avant vendredi ?'), 'French');
  assert.equal(messageLanguage('Ana: ¿puedes mandar la factura de diciembre por favor?'), 'Spanish');
  assert.equal(messageLanguage('ok 👍'), 'English');
  assert.equal(messageLanguage(''), 'English');
});

test('the prompt asks for a title for the user, in the language of the messages, with examples in it', () => {
  const p = titlePrompt({ user: 'Ana Lopez', where: '#web-dev', messages: ['Priya: @Ana Lopez could you review the PR?'] });
  assert.equal(p[0].role, 'system');
  assert.match(p[0].content, /to-do titles for Ana Lopez/);
  assert.match(p[0].content, /Write the title in English\./);
  assert.match(p[1].content, /@Ana Lopez can you update the changelog/);
  assert.deepEqual(p.slice(1, -1).map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
  assert.deepEqual(p.at(-1), { role: 'user', content: 'In #web-dev:\nPriya: @Ana Lopez could you review the PR?' });
  const de = titlePrompt({ user: 'Ana Lopez', where: 'Nora (DM)', messages: ['Nora: Kannst du mir die Rechnung schicken? Danke!'] });
  assert.match(de[0].content, /Write the title in German\./);
  assert.match(de[2].content, /Changelog vor dem Release/);
  const fr = titlePrompt({ user: 'Léa', messages: ['Marc: peux-tu envoyer la facture pour lundi ?'] });
  assert.match(fr[0].content, /Write the title in French\./);
  assert.match(fr[2].content, /Update the changelog/);
  assert.equal(fr.at(-1).content, 'In Slack:\nMarc: peux-tu envoyer la facture pour lundi ?');
});

test('a model reply becomes a clean title', () => {
  assert.equal(cleanTitle('"Review the preflight PR."'), 'Review the preflight PR');
  assert.equal(cleanTitle('Title: Send Oskar the deck\nThis is because…'), 'Send Oskar the deck');
  assert.equal(cleanTitle('<think>\n\n</think>\n\nSend the invoice'), 'Send the invoice');
  assert.equal(cleanTitle('**Check the loc merge fix**'), 'Check the loc merge fix');
  assert.equal(cleanTitle('check_loc_merge_fix_is_in'), 'check loc merge fix is in');
  assert.equal(cleanTitle(`Plan ${'the rollout '.repeat(12)}`).length <= 100, true);
  for (const s of ['', '  ', '<think>', '""', null, undefined]) assert.equal(cleanTitle(s), null);
});

test('without a model the title is the first words of the first message, without its author and the @mention', () => {
  assert.equal(
    wordsTitle(['Priya Shah: @Alex Kim could you review the preflight PR before Friday? it fixes the 429s on the admin api'], 'Alex Kim'),
    'could you review the preflight PR before Friday? it fixes…',
  );
  assert.equal(wordsTitle(['Nora: Rechnung?', 'Alex Kim: klar']), 'Rechnung?');
  assert.equal(wordsTitle([]), 'Slack message');
});

test('a task from Slack: the title and where it was, linking to the message', () => {
  assert.equal(slackTaskText({ title: 'Review the preflight PR', where: '#web-dev', permalink }), `[Review the preflight PR (#web-dev)](${permalink})`);
  assert.equal(slackTaskText({ title: 'Send the deck', permalink }), `[Send the deck](${permalink})`);
  assert.equal(slackTaskText({ title: 'Fix PR #12 [docs]', where: 'Oskar Lind', permalink }), `[Fix PR \\#12 \\[docs\\] (Oskar Lind)](${permalink})`);
  const thread = `${permalink}?thread_ts=1699999000.000200&cid=C0SAMPLE1`;
  assert.equal(slackTaskText({ title: 'Reply', where: '#shop-dev', permalink: thread }), `[Reply (#shop-dev)](${thread})`);
  for (const p of ['https://sample-team.slack.com/archives/C0SAMPLE1', 'https://example.com/archives/C1/p1', '', undefined]) {
    assert.equal(slackTaskText({ title: 'x', permalink: p }), null);
  }
});

test('the channel stays text in the task, not a tag', () => {
  const t = parseTaskLine(`- [ ] ${slackTaskText({ title: 'Review the PR', where: '#web-dev', permalink })}`);
  assert.deepEqual(t.tags, []);
});

test('a Slack link opens in the Slack app as a slack:// link to the workspace of its domain', () => {
  const workspaces = [{ id: 'E0SAMPLE1', domain: 'acme' }, { id: 'E0SAMPLE2', domain: 'acme-support' }];
  assert.equal(
    slackAppLink('https://acme.enterprise.slack.com/archives/C0SAMPLE2/p1700000000000100', workspaces),
    'slack://channel?team=E0SAMPLE1&id=C0SAMPLE2&message=1700000000.000100',
  );
  assert.equal(
    slackAppLink('https://acme-support.slack.com/archives/C0SAMPLE4/p1700000500000300?thread_ts=1700000400.000400&cid=C0SAMPLE4', workspaces),
    'slack://channel?team=E0SAMPLE2&id=C0SAMPLE4&message=1700000500.000300&thread_ts=1700000400.000400',
  );
  assert.equal(slackAppLink('https://acme.slack.com/archives/D0SAMPLE3', workspaces), 'slack://channel?team=E0SAMPLE1&id=D0SAMPLE3');
  for (const [url, ws] of [[permalink, []], [permalink, undefined], ['https://example.com/archives/C1/p1', workspaces], ['', workspaces]]) {
    assert.equal(slackAppLink(url, ws), null);
  }
});

test('a Slack link of a domain without a workspace id does not open in the app, rather than in a workspace it may not be in', () => {
  assert.equal(slackAppLink(permalink, [{ id: 'E0SAMPLE1', domain: 'acme' }]), null);
  assert.equal(slackAppLink(permalink, [{ id: 'E0SAMPLE1', domain: 'acme' }, { id: 'E0SAMPLE1', domain: 'sample-team' }]), 'slack://channel?team=E0SAMPLE1&id=C0SAMPLE1&message=1700000000.000100');
  assert.equal(slackAppLink('https://acme.slack.com/archives/C1', [{ id: 'T0ACME', domain: 'acme' }]), 'slack://channel?team=T0ACME&id=C1');
});

test("a Slack link's domain is its workspace's, with or without .enterprise", () => {
  assert.equal(slackDomain(permalink), 'sample-team');
  assert.equal(slackDomain('https://acme-support.enterprise.slack.com/archives/C0SAMPLE4/p1700000500000300?thread_ts=1700000400.000400'), 'acme-support');
  assert.equal(slackDomain('https://acme.slack.com/archives/D0SAMPLE3'), 'acme');
  for (const url of ['https://example.com/archives/C1/p1', 'https://slack.com/intl/en-gb/', '', undefined]) assert.equal(slackDomain(url), null);
});
