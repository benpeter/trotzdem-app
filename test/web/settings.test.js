import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGES, noteOf, pageRows, search, settingRows, delayLabel, nextDelay } from '../../web/settings.js';
import { COMMANDS } from '../../web/commands.js';

const account = { id: 'k1', login: 'priya-example', source: 'token' };
// The Mac app with all it has turned on; the App Store edition has no huddles and no GitHub CLI.
const on = (x = {}, g = {}) => ({
  hotkeys: { show: {}, capture: {}, mail: {}, privacy: {} }, collapseDelay: 60, vault: 'Notes', huddles: { allowed: true }, slack: true, native: true,
  gateway: {
    settings: { reminders: { enabled: true, top3: { enabled: true } }, meetings: { enabled: true }, github: { enabled: true } },
    reminders: { available: true, lists: [{ id: 'a', title: 'Inbox' }] },
    meetings: { available: true, calendars: [{ id: 'w', title: 'Work', account: 'Example' }, { id: 'h', title: 'Home', account: 'Home' }], people: '_org/tro-people.md' },
    github: { cli: true, tokens: true, accounts: [account], missing: ['acme'] }, ...g,
  }, ...x,
});
const off = (x = {}) => {
  const s = on(x);
  s.gateway.settings = { reminders: { enabled: false, top3: { enabled: false } }, meetings: { enabled: false }, github: { enabled: false } };
  s.gateway.reminders.lists = null;
  s.gateway.meetings.calendars = null;
  s.gateway.github = { cli: s.gateway.github.cli, tokens: true, accounts: [], missing: [] };
  return s;
};
const store = (s) => { s.huddles = null; s.slack = false; s.gateway.github.cli = false; return s; };
const NEW = ['While you’re away'];
const labels = (list) => list.map((r) => r.label);

// Every row the settings had as one long page, up to 35dc903.
const BEFORE = [
  'Link pull requests and issues on GitHub in the text of tasks', 'Suggest an area, project, tags and waiting for from similar tasks', 'Ask where you stopped when you pause or switch tasks', 'Ask for a first small step when you snooze a task for the third time',
  'Show or hide Trotzdem', 'New task from the clipboard', 'Task from Mail, Slack or the browser', 'Privacy', 'Shrink to the floater', 'Folder', 'Areas by folder',
  'Model', 'Area', 'Project', 'Tags', 'Waiting for',
  'Show today’s top 3 in Reminders, on iPhone and Watch too', 'Move a Reminders list into the inbox', 'List', 'In Reminders',
  'Show what I have for the people in a meeting', 'Show it before the meeting', 'Send a notification then', 'Also for Slack huddles', 'Work (Example)', 'Home', 'Who is who',
  'Show the state of GitHub pull requests and issues', 'Use the accounts from GitHub CLI', 'priya-example', 'Add an account', 'Make a token for acme', 'Make a classic token', 'Check GitHub', 'Check now',
  'everything it links to is merged or closed', 'a pull request is approved', 'changes are requested', 'someone comments', 'someone pushes commits', 'the checks finish', 'there are conflicts',
];

test('nothing is lost: every setting of the long page is on one of the pages, once', () => {
  const all = PAGES.flatMap((p) => pageRows(on(), p.id));
  assert.deepEqual(labels(all).filter((l) => !['Privacy policy', 'Source code', 'Licences'].includes(l)).sort(), [...BEFORE, ...NEW].sort());
  assert.deepEqual(['Privacy policy', 'Source code', 'Licences'].filter((l) => !labels(all).includes(l)), []);
  assert.equal(all.length, settingRows(on()).length);
  assert.equal(new Set(all.map((r) => r.id)).size, all.length, 'each has an id of its own');
  const none = on({}, { github: { cli: false, tokens: true, accounts: [], missing: [] } });
  assert.ok(labels(settingRows(none)).includes('Make a token that only reads'));
});

test('the pages, in their order, and what is on them', () => {
  assert.deepEqual(PAGES.map((p) => p.name), ['General', 'Tasks', 'Meetings', 'Reminders', 'GitHub', 'Shortcuts']);
  const page = (id) => labels(pageRows(on(), id));
  assert.deepEqual(page('general'), ['Folder', 'Areas by folder', 'Shrink to the floater', 'Privacy policy', 'Source code', 'Licences']);
  assert.deepEqual(page('shortcuts'), ['Show or hide Trotzdem', 'New task from the clipboard', 'Task from Mail, Slack or the browser', 'Privacy']);
  assert.deepEqual(page('meetings').slice(0, 5), ['Show what I have for the people in a meeting', 'Show it before the meeting', 'Send a notification then', 'Also for Slack huddles', 'Who is who']);
  // Off, a page has the switch.
  assert.deepEqual(['meetings', 'reminders', 'github'].map((id) => pageRows(off(), id).length), [1, 2, 1]);
  // Before the gateway and the app answered, and in a browser without the app.
  assert.deepEqual(labels(settingRows({ ...off(), gateway: null, hotkeys: null, collapseDelay: null, vault: null })), [...BEFORE.slice(0, 4), 'Privacy policy', 'Source code', 'Licences']);
});

test('the search finds a setting by its name, its page, its section and what is said about it', () => {
  const found = (typed, s = on()) => search(typed, s).map((r) => r.label);
  assert.deepEqual(search('comm', on()).slice(0, 2).map((r) => [r.label, r.page, r.at.length]), [['someone comments', 'github', 4], ['someone pushes commits', 'github', 4]]);
  assert.equal(found('floater')[0], 'Shrink to the floater');
  assert.ok(found('github').length >= 10, 'the page');
  assert.equal(found('github')[0].includes('GitHub'), true, 'the name first');
  assert.ok(found('waiting task').includes('the checks finish'), 'the section');
  assert.ok(found('keychain').includes('Make a classic token'), 'the description');
  assert.ok(found('mail address').includes('Who is who'));
  assert.ok(found('KEYCHAIN').length);
  assert.deepEqual(found('zzz'), []);
  assert.equal(search('keychain', on())[0].by, 'note');
  assert.equal(search('comm', on())[0].by, 'label');
  assert.deepEqual(search('  ', on()), []);
});

test('how often GitHub is asked: two rows together, found by what one would type', () => {
  const page = labels(pageRows(on(), 'github'));
  assert.equal(page[page.indexOf('Check GitHub') + 1], 'While you’re away');
  for (const typed of ['away', 'idle', 'interval']) assert.ok(search(typed, on()).some((r) => r.label === 'While you’re away'), typed);
  assert.equal(search('away', on())[0].label, 'While you’re away');
  assert.ok(search('interval', on()).some((r) => r.label === 'Check GitHub'));
  assert.equal(search('away', off())[0].first, 'github:github');
  // Only the Mac app knows whether someone is there.
  assert.ok(!labels(settingRows(on({ native: false }))).includes('While you’re away'));
});

test('what shows only once a feature is on is found too, with what to turn on first', () => {
  const one = (typed, label, s = off()) => search(typed, s).find((r) => r.label === label);
  const r = one('before the meeting', 'Show it before the meeting');
  assert.deepEqual([r.page, r.needs, r.first], ['meetings', 'Turn on “Show what I have for the people in a meeting” first', 'meetings:meetings']);
  assert.equal(one('classic', 'Make a classic token').needs, 'Turn on “Show the state of GitHub pull requests and issues” first');
  assert.equal(one('conflicts', 'there are conflicts').first, 'github:github');
  assert.equal(one('in reminders', 'In Reminders').needs, 'Turn on “Move a Reminders list into the inbox” first');
  assert.ok(one('huddle', 'Also for Slack huddles').needs);
  assert.ok(one('calendars to look', 'Calendars to look in').needs);
  assert.match(one('who is who', 'Who is who').needs, /^Turn on/);
  // On, but macOS gave no list, or nobody was asked about yet.
  const asked = on();
  asked.gateway.meetings.people = null;
  assert.equal(one('who is who', 'Who is who', asked).needs, 'Comes with the first answer to who someone is');
  // On, nothing is said twice.
  const all = search('meeting', on());
  assert.equal(new Set(all.map((x) => x.id)).size, all.length);
  assert.ok(search('e', on()).every((x) => !x.needs));
  // Each needs a row that is there.
  for (const typed of ['github', 'meeting', 'reminders']) for (const x of search(typed, off()).filter((y) => y.needs)) assert.ok(settingRows(off()).some((y) => y.id === x.first), x.label);
});

test('the App Store edition says nothing of what it does not have, in the search neither', () => {
  for (const s of [store(on()), store(off())]) {
    for (const typed of ['slack', 'huddle', 'cli', 'github cli']) {
      const said = search(typed, s).map((r) => `${r.label} ${r.needs ?? ''} ${noteOf(r, s) ?? ''}`).join('\n');
      assert.doesNotMatch(said, /slack|huddle|GitHub CLI/i, typed);
    }
    assert.ok(settingRows(s).every((r) => !/slack|huddle|GitHub CLI/i.test(`${r.label} ${noteOf(r, s) ?? ''}`)));
  }
});

test('⌘K opens each page', () => {
  for (const p of PAGES) assert.equal(COMMANDS.find((c) => c.id === `settings${p.name}`)?.name, `Settings: ${p.name}`);
});

test('the page list says to VoiceOver what it is', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
  assert.match(html, /<nav role="tablist" aria-label="Pages of the settings"/);
  assert.match(js, /role="tab" aria-selected="\$\{/);
  assert.match(html, /class="options" id="setting-rows" role="tabpanel"/);
});

test('the full view shrinks right away, later or never; never is the last choice', () => {
  const seen = [0];
  for (let i = 0; i < 9; i += 1) seen.push(nextDelay(seen.at(-1), 1));
  assert.deepEqual(seen.map(delayLabel), ['right away', 'after 5 s', 'after 10 s', 'after 30 s', 'after 1 min', 'after 2 min', 'after 5 min', 'never', 'never', 'never']);
  assert.equal(nextDelay(-1, -1), 300);
  assert.equal(nextDelay(300, -1), 120);
  assert.equal(nextDelay(0, -1), 0);
  // Set by hand in the defaults.
  assert.equal(nextDelay(45, 1), 120);
  assert.equal(nextDelay(900, 1), -1);
  assert.ok(search('never', on()).some((r) => r.label === 'Shrink to the floater'));
});
