import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LINKS, PAGES, asCommands, lacksOf, noteOf, pageRows, search, settingRows, delayLabel, nextDelay } from '../../web/settings.js';
import { COMMANDS } from '../../web/commands.js';

const account = { id: 'k1', login: 'priya-example', source: 'token' };
// The Mac app with all it has turned on; the App Store edition has no huddles and no GitHub CLI.
const on = (x = {}, g = {}) => ({
  hotkeys: { show: {}, capture: {}, mail: {}, privacy: {} }, collapseDelay: 60, vault: 'Notes', huddles: { allowed: true }, slack: true, native: true,
  gateway: {
    settings: { reminders: { enabled: true, top3: { enabled: true } }, meetings: { enabled: true }, github: { enabled: true, make: { enabled: true } } },
    reminders: { available: true, lists: [{ id: 'a', title: 'Inbox' }] },
    meetings: { available: true, calendars: [{ id: 'w', title: 'Work', account: 'Example' }, { id: 'h', title: 'Home', account: 'Home' }], people: '_org/tro-people.md' },
    github: { cli: true, tokens: true, accounts: [account], missing: ['acme'] },
    updates: { available: true, why: null, version: '1.3.0', checked: null, latest: null }, ...g,
  }, ...x,
});
const off = (x = {}) => {
  const s = on(x);
  s.gateway.settings = { reminders: { enabled: false, top3: { enabled: false } }, meetings: { enabled: false }, github: { enabled: false, make: { enabled: false } } };
  s.gateway.reminders.lists = null;
  s.gateway.meetings.calendars = null;
  s.gateway.github = { cli: s.gateway.github.cli, tokens: true, accounts: [], missing: [] };
  return s;
};
const store = (s) => { s.huddles = null; s.slack = false; s.gateway.github.cli = false; s.gateway.updates = null; return s; };
const MADE = ['someone asks you for a review', 'changes are requested on your pull request', 'an issue is assigned to you', 'someone mentions you', 'your team is asked for a review', 'checks fail on your pull request', 'your pull request is ready to merge'].map((x) => `New task when ${x}`);
const NEW = ['Waiting task comes back when a pull request is ready to merge', 'Bar with the keys', 'While you’re away', 'Create new tasks when someone on GitHub needs you', ...MADE, 'Look for a new version of Trotzdem once a day', 'Look for a new version of Trotzdem now'];
const labels = (list) => list.map((r) => r.label);

// Every row the settings had as one long page, up to 35dc903.
const BEFORE = [
  'Link GitHub pull requests and issues in tasks', 'Suggest labels from similar tasks', 'Ask where you stopped when pausing or switching', 'Ask for a first step on a third snooze',
  'Show or hide Trotzdem', 'New task from the clipboard', 'Task from Mail, Slack or the browser', 'Privacy', 'Shrink to the floater', 'Folder', 'Areas by folder',
  'Model', 'Area', 'Project', 'Tags', 'Waiting for',
  'Show today’s top 3 in Reminders, on iPhone and Watch too', 'Move a Reminders list into the inbox', 'List', 'In Reminders',
  'Show what I have for the people in a meeting', 'Show it before the meeting', 'Send a notification then', 'Also for Slack huddles', 'Work (Example)', 'Home', 'Who is who',
  'Connect to GitHub', 'Use the accounts from GitHub CLI', 'priya-example', 'Create an access key for acme', 'Create one key for everything', 'Add the key you copied', 'Check GitHub', 'Check GitHub now',
  ...['all linked items are merged or closed', 'a pull request is approved', 'changes are requested', 'someone comments', 'someone pushes commits', 'checks finish', 'there are conflicts'].map((x) => `Waiting task comes back when ${x}`),
];

test('nothing is lost: every setting of the long page is on one of the pages, once', () => {
  const all = PAGES.flatMap((p) => pageRows(on(), p.id));
  assert.deepEqual(labels(all).filter((l) => !['What’s new', 'Privacy policy', 'Source code', 'Licences'].includes(l)).sort(), [...BEFORE, ...NEW].sort());
  assert.deepEqual(['What’s new', 'Privacy policy', 'Source code', 'Licences'].filter((l) => !labels(all).includes(l)), []);
  assert.equal(all.length, settingRows(on()).length);
  assert.equal(new Set(all.map((r) => r.id)).size, all.length, 'each has an id of its own');
  const none = on({}, { github: { cli: false, tokens: true, accounts: [], missing: [] } });
  assert.ok(labels(settingRows(none)).includes('Create an access key'));
});

test('the pages, in their order, and what is on them', () => {
  assert.deepEqual(PAGES.map((p) => p.name), ['General', 'Tasks', 'Meetings', 'Reminders', 'GitHub', 'Shortcuts', 'Plugins']);
  const page = (id) => labels(pageRows(on(), id));
  assert.deepEqual(page('general'), ['Folder', 'Areas by folder', 'Look for a new version of Trotzdem once a day', 'Look for a new version of Trotzdem now', 'Shrink to the floater', 'Bar with the keys', 'What’s new', 'Privacy policy', 'Source code', 'Licences']);
  assert.deepEqual(page('shortcuts'), ['Show or hide Trotzdem', 'New task from the clipboard', 'Task from Mail, Slack or the browser', 'Privacy']);
  assert.deepEqual(page('meetings').slice(0, 5), ['Show what I have for the people in a meeting', 'Show it before the meeting', 'Send a notification then', 'Also for Slack huddles', 'Who is who']);
  // Off, a page has the switch.
  assert.deepEqual(['meetings', 'reminders', 'github'].map((id) => pageRows(off(), id).length), [1, 2, 1]);
  // Before the gateway and the app answered, and in a browser without the app.
  assert.deepEqual(labels(settingRows({ ...off(), gateway: null, hotkeys: null, collapseDelay: null, vault: null })), ['Bar with the keys', ...BEFORE.slice(0, 4), 'Privacy policy', 'Source code', 'Licences']);
});

test('the search finds a setting by its name, its page, its section and what is said about it', () => {
  const found = (typed, s = on()) => search(typed, s).map((r) => r.label);
  assert.deepEqual(search('comm', on()).slice(0, 2).map((r) => [r.label, r.page, r.at.length]), [['Waiting task comes back when someone comments', 'github', 4], ['Waiting task comes back when someone pushes commits', 'github', 4]]);
  assert.equal(found('floater')[0], 'Shrink to the floater');
  assert.ok(found('github').length >= 10, 'the page');
  assert.equal(found('github')[0].includes('GitHub'), true, 'the name first');
  assert.ok(found('waiting task').includes('Waiting task comes back when checks finish'), 'the section');
  assert.ok(found('keychain').includes('Add the key you copied'), 'the description');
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
  assert.equal(one('token', 'Add the key you copied').needs, 'Turn on “Connect to GitHub” first');
  assert.equal(one('conflicts', 'Waiting task comes back when there are conflicts').first, 'github:github');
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

test('tasks from GitHub: one switch, and what counts once it is on', () => {
  const s = on();
  assert.deepEqual(labels(pageRows(s, 'github').filter((r) => r.section === 'Create new tasks from GitHub')), ['Create new tasks when someone on GitHub needs you', ...MADE]);
  s.gateway.settings.github.make.enabled = false;
  assert.deepEqual(labels(pageRows(s, 'github').filter((r) => r.section === 'Create new tasks from GitHub')), ['Create new tasks when someone on GitHub needs you']);
  const found = search('mentions', s).find((r) => r.label === 'New task when someone mentions you');
  assert.deepEqual([found.needs, found.first], ['Turn on “Create new tasks when someone on GitHub needs you” first', 'github:make:enabled']);
  assert.ok(settingRows(s).some((r) => r.id === found.first));
  // With GitHub off, that is what comes first.
  assert.equal(search('mentions', off()).find((r) => r.label === 'New task when someone mentions you').first, 'github:github');
});

test('⌘K finds single settings too, and leads to the row, or to the switch it waits for', () => {
  const of = (typed, s = on()) => asCommands(typed, s).map(({ name, page, on: row }) => [name, page, row]);
  assert.deepEqual(of('shrink'), [['Settings: Shrink to the floater', 'general', 'delay:collapseDelay']]);
  assert.deepEqual(of('someone mentions', off()), [['Settings: New task when someone mentions you', 'github', 'github:github']]);
  const [first] = asCommands('shrink', on());
  assert.equal(first.at.map((i) => first.name[i]).join(''), 'Shrink');
  // What the menu has as a command isn't there twice, and it stays short.
  for (const x of ['privacy policy', 'licences', 'check github now', 'look for a new version of trotzdem now']) assert.deepEqual(of(x), [], x);
  assert.equal(asCommands('waiting', on()).length, 5);
  assert.deepEqual(asCommands('shrink', { ...on(), gateway: null, collapseDelay: null }), []);
});

test('updates: only in the download; a copy that can not take them says why', () => {
  const rows = (updates) => settingRows(on({}, { updates })).filter((r) => r.section === 'Updates');
  assert.deepEqual(labels(rows({ available: true, version: '1.3.0', latest: { version: '1.3.1' } })), ['Look for a new version of Trotzdem once a day', 'Install Trotzdem 1.3.1']);
  const none = { available: false, why: 'Not signed for the public.', version: '1.3.0', latest: null };
  assert.deepEqual(labels(rows(none)), ['Version']);
  assert.equal(noteOf(rows(none)[0], on({}, { updates: none })), 'Not signed for the public.');
  assert.deepEqual(settingRows(store(on())).filter((r) => r.section === 'Updates'), []);
  assert.deepEqual([on(), store(on())].map((s) => settingRows(s).some((r) => r.id === 'link:changelog')), [true, false]);
  assert.equal(LINKS.changelog[1], 'https://trotzdem.dev/changelog');
});

test('new tasks from GitHub and tasks that come back can’t be mixed up: each row says which it is, and each group starts with what it does', () => {
  const list = pageRows(on(), 'github');
  const of = (key) => list.filter((r) => r.key === key && r.news !== 'enabled');
  assert.ok(of('make').length && of('make').every((r) => r.label.startsWith('New task when ')));
  assert.ok(of('back').length && of('back').every((r) => r.label.startsWith('Waiting task comes back when ')));
  const [made, back] = ['make', 'back'].map((key) => list.findIndex((r) => r.key === key));
  assert.ok(made < back);
  assert.ok(list[made].lead && list[back].lead && list[made].lead !== list[back].lead);
});

test('what an account can’t ask for stands at the kind, with what to do about it', () => {
  const a = (kind, lacks, source = 'token') => ({ login: 'priya-example', source, kind, lacks });
  const only = a('fine-grained', { review: 'right', assigned: 'right', mention: 'right', checks: 'right' });
  assert.deepEqual(lacksOf('review', [only]), ['priya-example’s key needs read access to Pull requests. Press ⏎ on priya-example above.']);
  assert.match(lacksOf('assigned', [only])[0], /read access to Issues\. Press ⏎ on priya-example above\.$/);
  assert.match(lacksOf('mention', [only])[0], /read access to Pull requests and Issues\. Press ⏎/);
  assert.match(lacksOf('checks', [only])[0], /misses some checks.*“Create one key for everything” above/);
  assert.deepEqual(lacksOf('changes', [only]), []);
  assert.match(lacksOf('checks', [a('classic', { checks: 'right' }), a(undefined, { checks: 'sso' }, 'cli')]).join('|'), /^priya-example’s key doesn’t cover this\. Create another.*\|priya-example’s key needs organisation approval/);
  assert.match(lacksOf('team', [a('classic', { team: 'failed' })])[0], /^GitHub couldn’t answer for/);
  assert.deepEqual(lacksOf('team', [a('classic', undefined)]), []);
});

test('GitHub without an account shows only how to get one, creating a key before adding it; the rest is found and says what it needs', () => {
  const none = (missing, x = {}) => on(x, { github: { cli: true, tokens: true, accounts: [], missing } });
  assert.deepEqual(labels(pageRows(none(['acme', 'mira', 'oskar']), 'github')), ['Connect to GitHub', 'Use the accounts from GitHub CLI', 'Create an access key for acme', 'Create an access key for mira', 'Create an access key for oskar', 'Create one key for everything', 'Add the key you copied']);
  assert.equal(search('mentions', none([])).find((r) => r.label === 'New task when someone mentions you').needs, 'Add a GitHub account first');
  // One key for everything only where the others don't do.
  const with_ = (missing, lacks) => labels(pageRows(on({}, { github: { cli: false, tokens: true, accounts: [{ ...account, lacks }], missing } }), 'github'));
  assert.equal(with_([], {}).includes('Create one key for everything'), false);
  for (const list of [with_(['acme'], {}), with_([], { checks: 'right' })]) assert.ok(list.includes('Create one key for everything'));
  assert.ok(with_([], {}).includes('Create another access key'));
});

test('no text says what the App Store edition can’t do, and each “above” it speaks of is there', () => {
  const s = store(on({}, { github: { cli: false, tokens: true, accounts: [{ ...account, kind: 'fine-grained', lacks: { checks: 'right' } }], missing: [] } }));
  const list = settingRows(s);
  const text = list.map((r) => `${r.label} ${r.lead ?? ''} ${noteOf(r, s) ?? ''}`).join('\n');
  assert.doesNotMatch(text, /GitHub CLI|plugin|Slack|new version/i);
  assert.ok(lacksOf('checks', s.gateway.github.accounts)[0].includes(`“${list.find((r) => r.key === 'classic').label}”`));
});

test('the bar with the keys stands at the top, or at the bottom if one likes, in the App Store edition and in a browser too', () => {
  for (const s of [on(), store(on()), on({ collapseDelay: null })]) {
    const row = pageRows(s, 'general').find((r) => r.kind === 'keysAt');
    assert.deepEqual([row.label, row.section], ['Bar with the keys', 'Window']);
  }
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /keysAt: saved\.keysAt === 'bottom' \? 'bottom' : 'top'/);
  const page = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
  assert.ok(page.indexOf('class="hints"') < page.indexOf('class="prompt"'), 'at the top from the first moment');
});

test('ready to merge has a switch in both groups on the GitHub page', () => {
  const all = labels(pageRows(on(), 'github'));
  for (const x of ['New task when your pull request is ready to merge', 'Waiting task comes back when a pull request is ready to merge']) assert.ok(all.includes(x), x);
});
