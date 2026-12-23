import { test } from 'node:test';
import assert from 'node:assert/strict';
import { githubRefs, githubText, mergeRepos, reposIn } from '../../core/mentions.js';
import { displayText, parseTaskLine } from '../../core/task.js';

const repos = mergeRepos([reposIn(`
  https://github.com/acme/web-shop/pull/1 https://github.com/acme/web/issues/3 https://github.com/Acme/API/tree/main
  https://github.com/leo/tools https://github.com/mira/tools/pull/2 https://github.com/acme/test/pull/4 https://github.com/orgs/acme/sso acme/sheets#9`)]);
const task = (text) => parseTaskLine(`- [ ] ${text}`);
// The links of a task as the list shows it: [the words, where they go without https://github.com/].
const links = (text, known = repos) => {
  const g = githubText(task(text), known);
  return g.links.map((l) => [g.text.slice(l.at, l.end), l.url.replace('https://github.com/', '')]);
};
const refs = (text) => githubRefs(task(text), repos).map((r) => r.key);
const PR = (n, title = 'Header') => `[${title}](https://github.com/acme/web/pull/${n})`;

test('the repositories the notes name: from addresses on GitHub and org/repo#123, not its own pages', () => {
  assert.deepEqual(reposIn('https://github.com/acme/web.site/pull/1, (https://github.com/Leo/app.git) http://www.github.com/a/b) acme/api#3 https://github.com/orgs/acme/people https://github.com/settings/tokens https://github.com/acme https://example.com/x/y'),
    ['acme/web.site', 'Leo/app', 'a/b', 'acme/api']);
});

test('the title of a link to a pull request or issue is the link, to where it goes; so are addresses and org/repo#123', () => {
  assert.deepEqual(links(`Ask Leo about ${PR(12, 'the \\[new\\] header, \\#12')} #wf`), [['#12', 'acme/web/pull/12']]);
  assert.equal(githubText(task(`Ask Leo about ${PR(12, 'the \\[new\\] header, \\#12')} #wf`), repos).text, 'Ask Leo about the [new] header, #12');
  assert.deepEqual(links('[Header](https://github.com/acme/web/pull/12/files#r3) and https://github.com/acme/web/issues/3#issuecomment-1.'), [
    ['Header', 'acme/web/pull/12/files#r3'], ['https://github.com/acme/web/issues/3#issuecomment-1', 'acme/web/issues/3#issuecomment-1'],
  ]);
  assert.deepEqual(links('[Header](https://github.com/acme/web/pull/12 "Leo\'s")'), [['Header', 'acme/web/pull/12']]);
  assert.deepEqual(links('chase leo on (acme/web-app#1073), x'), [['acme/web-app#1073', 'acme/web-app/issues/1073']]);
  assert.deepEqual(links(PR(12, 'Header, after acme/api#5 lands')), [['Header, after ', 'acme/web/pull/12'], ['acme/api#5', 'acme/api/issues/5'], [' lands', 'acme/web/pull/12']]);
  assert.deepEqual(links('[plan](https://example.com) and [repo](https://github.com/acme/web) and [[acme/web#4|note]]'), []);
});

test('of a title that names its own reference only that is the link, with the symbol in front of it', () => {
  for (const [title, shown] of [
    ['Fix the header acme/web#12', 'acme/web#12'], ['acme/web#12: fix the header', 'acme/web#12'], ['Fix (Acme/Web#12) soon', 'Acme/Web#12'], ['Fix the header web#12', 'web#12'],
    ['Fix the header acme/web PR \\#12', 'acme/web PR #12'], ['Fix the header (PR \\#12)', 'PR #12'], ['Fix the header PR 12', 'PR 12'], ['Fix it \\#12', '#12'],
    ['\\[one\\] fix by Someone · Pull Request \\#12 · acme/web', 'Pull Request #12 · acme/web'], ['acme/web#12', 'acme/web#12'],
    ['Fix the header', 'Fix the header'], ['Fix 12 headers', 'Fix 12 headers'], ['Fix acme/web#123', null], ['Fix 3.12', 'Fix 3.12'],
  ]) {
    const g = githubText(task(PR(12, title)), repos);
    const own = g.links.filter((l) => l.url.endsWith('/pull/12')).map((l) => g.text.slice(l.at, l.end));
    if (shown) assert.deepEqual(own, [shown], title);
    assert.equal(g.text, title.replace(/\\/g, ''), title);
    assert.equal(g.refs.find((r) => r.key === 'acme/web#12').at, g.links.find((l) => l.url.endsWith('/pull/12')).at, title);
  }
  // The link's own address, also where it says more.
  assert.deepEqual(links('Fix it [acme/web#12](https://github.com/acme/web/pull/12/files)'), [['acme/web#12', 'acme/web/pull/12/files']]);
});

test('escaped brackets and # show without the backslash, and take no link with them', () => {
  for (const [line, text, found] of [
    ['\\[a\\] Fix \\#7 [acme/web#12](https://github.com/acme/web/pull/12)', '[a] Fix #7 acme/web#12', ['acme/web#12']],
    ['[a] Fix [acme/web#12](https://github.com/acme/web/pull/12) after \\#12', '[a] Fix acme/web#12 after #12', ['acme/web#12', '#12']],
    ['Buy \\#7 \\[big\\]', 'Buy #7 [big]', []],
  ]) {
    const g = githubText(task(line), repos);
    assert.deepEqual([g.text, g.links.map((l) => g.text.slice(l.at, l.end))], [text, found], line);
    assert.equal(displayText(task(line)), text);
  }
});

test('a discussion is a link, but nothing GitHub is asked about', () => {
  const line = 'Answer Leo [acme/web#12](https://github.com/acme/web/discussions/12)';
  assert.deepEqual([links(line), refs(line)], [[['acme/web#12', 'acme/web/discussions/12']], []]);
  assert.deepEqual(refs('https://github.com/acme/web/discussions/12'), []);
});

test('a repository without its owner: linked when the notes know one owner, with a symbol of its own', () => {
  for (const [text, shown, url] of [
    ['Review web-shop#12 today', 'web-shop#12', 'acme/web-shop/issues/12'],
    ['Review web-shop PR 12 today', 'web-shop PR 12', 'acme/web-shop/issues/12'],
    ['Review Web-Shop pull request #12.', 'Web-Shop pull request #12', 'acme/web-shop/issues/12'],
    ['web-shop issue 12: antworten', 'web-shop issue 12', 'acme/web-shop/issues/12'],
    ['api PR #7 mergen', 'api PR #7', 'Acme/API/issues/7'],
    ['sheets PR 7', 'sheets PR 7', 'acme/sheets/issues/7'],
    ['Look at acme/web-shop PR #12 again', 'acme/web-shop PR #12', 'acme/web-shop/issues/12'],
    ['Look at acme/new-thing PR 12', 'acme/new-thing PR 12', 'acme/new-thing/issues/12'],
    ['test#12 is red', 'test#12', 'acme/test/issues/12'],
  ]) {
    assert.deepEqual(links(text), [[shown, url]], text);
    assert.equal(refs(text).length, 1, text);
  }
});

test('two owners, none, or words that only look like a repository: plain text', () => {
  for (const text of [
    'tools#12', 'tools PR 12', 'other-repo#12', 'other-repo PR 12', 'and/or PR 12', 'Leo/Mira issue 12', 'please test PR 12', 'web-shop 12', 'web-shop #12', 'web-shop PRs',
    'see https://github.com/acme/x#1', 'a/b#c', 'x/y#12abc', 'mail a.b/c#1', '#acme/web#4',
    'web-shop PR 12 days old', 'web-shop PR 12.5', 'web-shop PR v12', 'my-web-shop#12', 'web-shop-old PR 12', '#p/web-shop PR 12', '#web-shop PR 12', '`web-shop PR 12`',
    '[Re: web-shop PR 12](message://%3Cx@y%3E)', 'https://example.com/web-shop#12', '#12', 'PR 12', 'PR #12', 'issue 12', 'web-shop PR 0',
  ]) assert.deepEqual([links(text), refs(text)], [[], []], text);
  assert.deepEqual(links('web-shop PR 12', mergeRepos([])), []);
});

test('a short mention of what the task links to in full is a link to it, without a second symbol', () => {
  for (const [text, ...shown] of [
    ['once acme/web#1154 is up to date, mark 1154 ready', 'acme/web#1154', '1154'],
    ['once acme/web#1154 is up to date, mark #1154 ready', 'acme/web#1154', '#1154'],
    ['once acme/web#1154 is up to date, merge PR 1154', 'acme/web#1154', 'PR 1154'],
    ['once acme/web#1154 is up to date, merge PR #1154 #now', 'acme/web#1154', 'PR #1154'],
    ['acme/web#1154: wait until 1154 is merged, then rebase', 'acme/web#1154', '1154'],
    ['acme/web#1154 prüfen, dann 1154 mergen', 'acme/web#1154', '1154'],
    ['acme/web#1154 ansehen; sobald 1154 fertig ist, Leo Bescheid geben', 'acme/web#1154', '1154'],
    ['acme/web#83 merged? then close 83.', 'acme/web#83', '83'],
    ['acme/web#83: Priya wartet, bis PR 83 durch ist', 'acme/web#83', 'PR 83'],
    ['web-shop PR 1154 first, then rebase on 1154', 'web-shop PR 1154', '1154'],
  ]) {
    assert.deepEqual(links(text).map((l) => l[0]), shown, text);
    assert.equal(new Set(links(text).map((l) => l[1].replace('/pull/', '/issues/'))).size, 1, text);
    assert.equal(refs(text).length, 1, text);
  }
  const two = `83's conflict with 82’s branch: ${PR(82, 'Cart')}, ${PR(83, 'Checkout')}`;
  assert.deepEqual(links(two), [["83", 'acme/web/pull/83'], ['82', 'acme/web/pull/82'], ['Cart', 'acme/web/pull/82'], ['Checkout', 'acme/web/pull/83']]);
  // The symbol stays in front of the full link.
  const shown = githubText(task(two), repos);
  assert.deepEqual(shown.refs.map((r) => [r.key, shown.text.slice(r.at).split(/[ ,]/)[0]]), [['acme/web#82', 'Cart'], ['acme/web#83', 'Checkout']]);
  assert.deepEqual(links(`${PR(82, 'Cart')} ${PR(83, 'Checkout')}: rebase PRs 82 and 83`).slice(2).map((l) => l[0]), ['PRs 82', '83']);
});

test('three digits or more need no words around them, unless they look like a year; fewer do', () => {
  for (const [text, ...shown] of [
    ['asks him to look at 113 again', '113'], ['merges right after 1154, since Leo waits', '1154'],
    ['the `getLimiter` that 1154 removes', '1154'], ['(57 has to be released before 1154 merges)', '57', '1154'], ['57 must be merged', '57'], ['57 needs to be reviewed first', '57'],
    ['57 muss erst gemergt werden', '57'], ['113 blockiert Leo', '113'], ['schau dir 113 nochmal an', '113'], ['Mira fragt nach 1154', '1154'], ['what 113 and 1154 change', '113', '1154'],
    ['1154 am Montag mergen', '1154'], ['57, 1154', '1154'], ['once 2026 is merged', '2026'], ['mark 2026 ready', '2026'], ['ask about 2026', null], ['look at 57 again', null], ['113er', null], ['57 people must be invited', null],
  ]) {
    const all = [57, 113, 1154, 2026].map((n) => PR(n, `T${n}`)).join(' ');
    assert.deepEqual(links(`${all} ${text}`).slice(4).map((l) => l[0]), shown.filter(Boolean), text);
  }
});

test('an owner the notes know is enough where it is given', () => {
  assert.deepEqual(links('suggestion on acme/tool PR #3'), [['acme/tool PR #3', 'acme/tool/issues/3']]);
  assert.deepEqual(links('suggestion on acme/tool PR 3, then 3 again'), [['acme/tool PR 3', 'acme/tool/issues/3']]);
  assert.deepEqual([links('suggestion on other/tool PR #3'), links('and/or PR 3')], [[], []]);
});

test('a number two links share, or none has, stays plain', () => {
  assert.deepEqual(links('acme/web#12 and acme/api#12: merge PR 12, mark #12 ready').map((l) => l[0]), ['acme/web#12', 'acme/api#12']);
  assert.deepEqual(links('acme/web#12: see #13 and PR 14').map((l) => l[0]), ['acme/web#12']);
  for (const other of ['tools PR 12', 'tools#12', 'other-repo PR 12', 'other-repo#12', 'other-repo #12', 'acme/api #12', 'leo/x #12']) {
    assert.deepEqual(links(`acme/web#12 after ${other}`).map((l) => l[0]), ['acme/web#12'], other);
  }
});

// The number of the linked pull request in sentences where it is none.
const ORDINARY = {
  12: [
    'call Mira at 12', 'call Mira at 12:30', 'before 12, call Leo', 'after 12 call Leo', 'after 12, call Leo', 'by 12 today', 'on 2026-12-12', 'on 12/12', 'on 12.12.', 'on Dec 12', 'on December 12, call', 'on 12 December',
    '12 people are coming', 'invite 12, maybe 14', 'review 12 pages', 'merge 12 branches', 'close 12 tickets', 'mark 12 tests as slow', 'needs 12 reviews', '12 is enough', '12 of 14 are done', 'for 12 €', 'for €12', '$12 each', '12%', '12 percent', '12k',
    'macOS 12', 'node 12.1', 'v12', 'version 12', 'v1.12', '1.12.3', 'iPhone 12', 'week 12', 'step 12', 'step #12', 'option #12', 'page 12', 'room 12', 'chapter 12', 'in 12 days', '12 days left', '12h', '12 h', '12x', '3 x 12', '12-15 people', '12–15', '10-12', '12th', 'top 12',
    'commit 12ab34f', 'commit a12', 'sheet_12', 'https://example.com/12', 'https://example.com/PR 12a', '[12 ideas](https://example.com)', '`merge 12`', 'the 12’s', "in the 12's", '#q12', '#p/12', '12, 13 and 14 apples', 'PR 12 days old', 'issue 12/2026', 'PR 12.5', 'PR12', 'have 12 ready by Friday', '(12)', '12)', '1 12', '+12', '-12', '~12', '=12',
    'um 12 anrufen', 'um 12 mergen wir', 'um 12 schließen wir', 'um 12 Uhr', 'gegen 12', 'bis 12 fertig', 'ab 12', 'am 12.', 'am 12. Dezember', 'am 12.12.', '12 Uhr', '12 Gäste einladen', 'für 12 Personen', '12 Euro', '12,50 €', 'KW 12', 'Seite 12', 'Punkt 12', 'Hausnummer 12', 'Bahnhofstraße 12', 'Nr. 12', 'Raum 12', 'Klasse 12', 'die 12 ist fertig', 'nach 12 Tagen', 'zwischen 10 und 12', '12 Stück bestellen', 'alle 12 prüfen', 'mit 12 Leuten', 'vor 12 Jahren',
  ],
  1154: [
    'invoice 1154', 'Rechnung 1154', 'pay 1154 €', 'pay 1154 francs', 'about 1154 lines', '1154 lines', '1154 Zeilen', 'port 1154', 'error 1154', 'at 1154 m', 'Total: 1154', 'Total 1154', 'house 1154', 'Bahnhofstrasse 1154, Bern', 'PLZ 1154', '1,154', '1.154', '1154.50', '1 1154', 'line 1154', 'order 1154.', 'ticket 1154', 'from 1154 to 1200', '1154 people', 'after 1154 days', 'mark 1154 rows', '0x1154', 'ab1154', '1154ab', 'für 1154 Franken', 'nach 1154 Metern', 'Ticket 1154, dann heim', 'Konto 1154', '1154/2', '1154-1160', '41 1154 22', 'um 1154', 'gegen 1154 los', 'meet at 1154', 'at 1154 Uhr', 'ca. 1154', 'nur 1154', 'fast 1154', 'Bahnhofweg 1154', 'src/1154/a', '1154/src', '1154-fix', 'fix-1154', 'v1154', 'other-repo 1154', 'Jira 1154', 'Tel. 1154', '1154 tests fail', '1154 files', '1154 Dateien', '1154 Euro', 'CHF 1154', 'EUR 1154', '1154 KB', '1154 px', 'PIN 1154', 'room 1154', 'commit 1154', '1154 mal', '1154 times', '1154 of 2000', '1154, 1155 and 1156 rows',  'over 1154', '1154 kWh',
  ],
  2026: ['by 2026', 'in 2026', 'after 2026', 'after 2026, maybe', 'and 2026', 'mit 2026', 'Budget 2026', '2026 is a good year', 'until 2026', 'before 2026.', 'plan 2025 and 2026', 'nach 2026'],
  1: ['#1 priority', 'the 1 thing', '1 is enough', 'plan #1', 'idea #1', 'Punkt #1', 'part 1', 'Q1', '1. call Leo', 'day 1', 'team 1', '1 PR', '1 issue', '1 of 2', 'one PR, 1 day', 'top #1'],
};

test('ordinary numbers stay text, even the one of the linked pull request, in English and German', () => {
  let n = 0;
  for (const [number, sentences] of Object.entries(ORDINARY)) {
    for (const s of sentences) {
      for (const text of [`acme/web#${number}: ${s}`, `${s} acme/web#${number}`, `${PR(number)} ${s}`, `${s}, ${PR(number)}`, `${s} for acme/web#${number} #now`]) {
        assert.deepEqual(links(text).filter((l) => !['Header', `acme/web#${number}`].includes(l[0])), [], text);
        n += 1;
      }
    }
  }
  assert.ok(n > 800);
});

test('a second number behind a mention, another tracker and a verb do not make links', () => {
  const both = `${PR(12, 'Cart')} ${PR(30, 'Checkout')}: `;
  const short = (text) => links(both + text).slice(2).map((l) => l[0]);
  for (const [text, ...shown] of [
    ['PR 12 and 30 are ready', 'PR 12', '30'], ['PR 12 und 30 mergen', 'PR 12', '30'], ['merge PR 12, 30.', 'PR 12', '30'], ['PRs 12, 30 and 14 are ready', 'PRs 12', '30'],
    ['PR 12 and 30 people', 'PR 12'], ['Issue 12 und 30 Minuten Zeit', 'Issue 12'], ['PR 12, 30 Minuten', 'PR 12'],
    ['Jira issue 12'], ['GitLab issue #12'], ['um 12 oder 30 mergen'], ['Zimmer #12'], ['seat #30'], ['merge 12 and 30 branches'], ['review 12 before 30 June'],
  ]) assert.deepEqual(short(text), shown, text);
  assert.deepEqual(links('the api issue 5 people reported'), []);
  assert.deepEqual(links('api issue 5: slow'), [['api issue 5', 'Acme/API/issues/5']]);
});

test('a #number that is a tag stays one; it shows in the text only where it is a link', () => {
  const t = task('once acme/web#1154 is up to date, mark #1154 ready #now');
  assert.deepEqual(t.tags, ['#1154', '#now']);
  assert.equal(githubText(t, repos).text, 'once acme/web#1154 is up to date, mark #1154 ready');
  const plain = task('look at #12 and PR 13 #now');
  assert.deepEqual([githubText(plain, repos).text, plain.tags], [displayText(plain), ['#12', '#now']]);
});

test('web: the addresses a task links to and where they are in the shown text', () => {
  const of = (text) => {
    const g = githubText(task(text), repos);
    return g.web.map((w) => [g.text.slice(w.at, w.end), w.url]);
  };
  assert.deepEqual(of('Oven: [oven](https://example.com/oven) or https://example.org/a. #wf'), [['oven', 'https://example.com/oven'], ['https://example.org/a', 'https://example.org/a']]);
  assert.deepEqual(of('[Re: \\[new\\] oven](message://%3Ca@b%3E)'), [['Re: [new] oven', 'message://%3Ca@b%3E']]);
  assert.deepEqual(of(`Fix it ${PR(12, 'acme/web#12')} and acme/api#7`), [['acme/web#12', 'https://github.com/acme/web/pull/12']]);
  assert.deepEqual(of('[[Kitchen]] and [task](tro://task/x) and acme/web#12'), []);
  // The text is the same with and without them.
  for (const text of ['[#now stuff](https://a.example) x', 'a [ b ](https://a.example)  c', '[x](https://a.example)']) assert.equal(githubText(task(text), repos).text, displayText(task(text)));
});
