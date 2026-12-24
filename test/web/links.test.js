import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkStep, linkStops, linkWords } from '../../web/links.js';
import { parseFile } from '../../core/file.js';
import { toItem } from '../../core/views.js';
import { githubRefs, mergeRepos } from '../../core/mentions.js';

const read = (file) => readFileSync(new URL(`../../web/${file}`, import.meta.url), 'utf8');
const js = read('app.js');
const repos = mergeRepos([['acme/web-shop', 'acme/api']]);
const PR = 'https://github.com/acme/web-shop/pull/12';
const MAIL = 'message://%3Cabc@example.com%3E';
const SLACK = 'https://acme.slack.com/archives/C012ABC/p1700000000000100';

// A task as the gateway sends it; states: { 'acme/web-shop#12': news } for the references GitHub was asked about.
function item(text, states = {}) {
  const [t] = parseFile('a.md', `- [ ] ${text} #now`).tasks;
  const github = {
    refs: () => githubRefs(t, repos).filter((r) => r.name in states).map((r) => ({ ...r, type: 'pr', state: 'open', news: states[r.name] })),
    back: () => null, news: () => null,
  };
  return toItem(t, '2026-12-15', { repos, github });
}
const stops = (text, { states, gh = true } = {}) => linkStops(item(text, states), { gh });
const urls = (...args) => stops(...args).map((s) => s.url);

test('the links of a task in the order they are on screen: references, web pages, then the mail or Slack icon', () => {
  const text = `Ask about [the oven](https://example.com/oven), acme/api#7 and [acme/web-shop#12](${PR}), see https://example.org/plan. [Re: oven](${MAIL})`;
  assert.deepEqual(stops(text).map((s) => [s.kind, s.url, s.name]), [
    ['web', 'https://example.com/oven', 'example.com'],
    ['gh', 'https://github.com/acme/api/issues/7', 'api#7'],
    ['gh', PR, 'web-shop#12'],
    ['web', 'https://example.org/plan', 'example.org'],
    ['mail', MAIL, 'mail'],
  ]);
  assert.deepEqual(stops(`[Oven](${SLACK}) and [acme/web-shop#12](${PR})`).map((s) => s.name), ['web-shop#12', 'Slack']);
  assert.deepEqual(stops('Buy bread'), []);
});

test('short mentions are links of their own', () => {
  const found = stops(`Review [acme/web-shop#12](${PR}), once PR 12 is ready`);
  assert.deepEqual(found.map((s) => s.url), [PR, PR]);
  assert.equal(new Set(found.map((s) => s.key)).size, 2);
});

test('a state icon and the reference behind it are one link, which opens the first new comment if there is one', () => {
  const text = `Fix the header [acme/web-shop#12](${PR}/files)`;
  assert.deepEqual(urls(text, { states: { 'acme/web-shop#12': null } }), [`${PR}/files`]);
  const news = { comments: '2', url: `${PR}#issuecomment-5` };
  const [one, ...more] = stops(text, { states: { 'acme/web-shop#12': news } });
  assert.deepEqual([one.url, more.length], [news.url, 0]);
  // The same link before and after GitHub said something.
  assert.equal(one.key, stops(text)[0].key);
});

test('with mentions as links turned off: what has an address in the note, and the state icons', () => {
  const text = `Fix acme/api#7 and [acme/web-shop#12](${PR})`;
  assert.deepEqual(urls(text, { gh: false }), [PR]);
  assert.deepEqual(urls(text, { gh: false, states: { 'acme/api#7': null, 'acme/web-shop#12': null } }), ['https://github.com/acme/api/issues/7', PR]);
});

test('a reference inside the title of a web page is a link too, after the page', () => {
  assert.deepEqual(urls('[Notes on acme/api#7 today](https://example.com/n)'), ['https://example.com/n', 'https://github.com/acme/api/issues/7']);
});

test('a title that is one link counts once, whatever else it names', () => {
  const found = stops(`[Notes on acme/api#7 today](${PR})`);
  assert.deepEqual(found.map((s) => s.url), [PR, 'https://github.com/acme/api/issues/7']);
});

test('only one icon is on the row, so the other address is a link in the text', () => {
  assert.deepEqual(stops(`[Mail](${MAIL}) and [chat](${SLACK})`).map((s) => [s.kind, s.icon ?? null]), [['slack', null], ['mail', 'mail']]);
});

test('→ goes to the next link and stays at the last, ← goes back and from the first to the task', () => {
  const s = stops('[a](https://a.example) [b](https://b.example) [c](https://c.example)');
  const walk = (keys) => {
    let at = null;
    return keys.map((d) => { at = linkStep(s, at, d); return s.findIndex((x) => x.key === at); });
  };
  assert.deepEqual(walk([1, 1, 1, 1, -1, -1, -1, -1, 1]), [0, 1, 2, 2, 1, 0, -1, -1, 0]);
  assert.equal(linkStep([], null, 1), null);
  assert.equal(linkStep(s, 'gone', 1), s[0].key);
});

test('a link keeps its key when the text around it changes, and is gone with its address', () => {
  const key = stops('Ask [a](https://a.example)')[0].key;
  assert.equal(stops('Ask again [b](https://b.example) and [a](https://a.example)')[1].key, key);
  assert.ok(!stops('Ask [a](https://a.example/other)').some((s) => s.key === key));
});

test('long names are shortened, a reference keeps its number; VoiceOver hears the whole name and which one it is', () => {
  const long = 'a-repository-with-a-very-long-name';
  const s = stops(`acme/${long}#1234 [the plan for spring](https://a-very-long-host-name.example.com/x)`);
  assert.match(s[0].name, /^a-repository.*…#1234$/);
  for (const x of s) assert.ok(x.name.length <= 24, x.name);
  assert.equal(linkWords(s, s[0].key), `acme/${long}#1234, link 1 of 2`);
  assert.equal(linkWords(s, s[1].key), 'the plan for spring, a-very-long-host-name.example.com, link 2 of 2');
  const icons = stops(`[Re: oven](${MAIL})`);
  assert.equal(linkWords(icons, icons[0].key), 'mail, link 1 of 1');
});

test('the App Store edition does not say Slack', () => {
  const s = linkStops(item(`[Oven](${SLACK})`), { gh: true, slack: false });
  assert.equal(s[0].name, 'link');
  assert.equal(linkWords(s, s[0].key), 'link 1 of 1');
});

test('o, ⌘⏎ and ⏎ open the link that is highlighted, once per press; without one they do what they did', () => {
  assert.match(js, /note: \(e\) => \(linkAt\(\) \? openAt\(e\) : selected\(\) && openNote\(selected\(\)\)\),/);
  assert.match(js, /if \(e\.key === 'Enter' && linkAt\(\)\) return openAt\(e\);/);
  assert.match(js, /const openAt = \(e\) => \(e\.repeat \? null : openUrl\(linkAt\(\)\.url\)\);/);
  // ⌘⏎ finishes a review; everywhere else it is o.
  assert.match(js, /if \(id === 'finish' && !inReview\(\)\) return 'note';/);
  assert.match(js, /link: \(\) => \(onUpdate\(\) \? openNews\(\) : linkOf\(selected\(\)\) \? openUrl\(linkOf\(selected\(\)\)\) : toast\('No link in this task'\)\),/);
});

test('the highlight is a frame and an underline, not a colour alone, and stays in forced colours', () => {
  const css = read('app.css');
  const [, rule] = css.match(/^\.at \{([^}]*)\}/m);
  assert.match(rule, /outline: 2px solid/);
  assert.match(rule, /text-decoration: underline/);
  assert.match(css, /@media \(prefers-contrast: more\) \{ \.at \{ outline: 3px solid var\(--fg\)/);
  assert.match(read('index.html'), /<div class="said" role="status"><\/div>/);
});

test('an address that is none gives its text to nobody as a name', () => {
  assert.deepEqual(stops('See https://<b>x</b>/a').map((s) => s.name), ['link']);
});
