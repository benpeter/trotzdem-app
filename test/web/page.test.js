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

test('the help of the download names Slack', () => {
  assert.match(shown('store-only'), /the mail selected in Mail, the page open in Chrome or Safari, or the Slack message or thread you're on, linking to it/);
  assert.match(shown('store-only'), /its mail \(✉ on the row\), Slack message \(the bubble\) or web page/);
});
