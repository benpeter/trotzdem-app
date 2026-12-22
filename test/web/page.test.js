import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
// What the page shows with Slack (the download) and without (the App Store edition), as web/app.css hides it.
const shown = (hidden) => page.replaceAll(new RegExp(`<span class="${hidden}">[^<]*</span>`, 'g'), '').replaceAll(/<\/?span[^>]*>/g, '');

test('the help of the App Store edition says nothing of Slack or a download', () => {
  assert.doesNotMatch(shown('slack-only'), /slack|download/i);
  assert.match(shown('slack-only'), /the mail selected in Mail or the page open in Chrome or Safari, linking to it/);
  assert.match(shown('slack-only'), /open the task's link: its mail \(✉ on the row\) or web page/);
});

test('the help has the keys for the text size', () => {
  assert.match(page, /<dt>⌘\+ ⌘− ⌘0<\/dt><dd>larger text, smaller, back to normal<\/dd>/);
});

// WebKit takes them for zoomed pixels when the page is zoomed, as the app does for ⌘+.
test('no text goes by CSS units of the window or a container', () => {
  const css = readFileSync(new URL('../../web/app.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\d(cq|v)[wh]\b|@container|container-type/);
});

test('the App Store edition and the page say nothing of GitHub CLI unless the gateway has it', () => {
  assert.doesNotMatch(page, /GitHub CLI/);
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /if \(g\.github\.cli\) github\('cli', 'Use the accounts from GitHub CLI'\)/);
});

test('a green check is an approval: passed checks have no symbol in the row and no green word', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /const CHECK_ICONS = \{ failed: \['x', 'closed'\], running: \['dot-fill', 'running'\] \};/);
  const css = readFileSync(new URL('../../web/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.back\.approved \{ color: var\(--gh-open\); \}/);
});

test('every state GitHub can give has an icon', async () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  const { OCTICONS } = await import('../../web/octicons.js');
  const used = [...js.matchAll(/\['([a-z-]+)', '(?:open|grey|done|closed|running|news)'\]/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(used)].sort(), Object.keys(OCTICONS).sort());
});

test('the help of the download names Slack', () => {
  assert.match(shown('store-only'), /the mail selected in Mail, the page open in Chrome or Safari, or the Slack message or thread you're on, linking to it/);
  assert.match(shown('store-only'), /its mail \(✉ on the row\), Slack message \(the bubble\) or web page/);
});
