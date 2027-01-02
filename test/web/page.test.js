import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
// WebKit takes them for zoomed pixels when the page is zoomed, as the app does for ⌘+.
test('no text goes by CSS units of the window or a container', () => {
  const css = readFileSync(new URL('../../web/app.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\d(cq|v)[wh]\b|@container|container-type/);
});

test('the App Store edition and the page say nothing of GitHub CLI unless the gateway has it', () => {
  assert.doesNotMatch(page, /GitHub CLI/);
  const js = readFileSync(new URL('../../web/settings.js', import.meta.url), 'utf8');
  assert.match(js, /if \(cli\) github\('cli', 'Use the accounts from GitHub CLI', \{/);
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
  const used = [...js.matchAll(/\['([a-z-]+)', '(?:open|grey|done|closed|running|news|)'\]/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(used)].sort(), Object.keys(OCTICONS).sort());
});

test('every switch in the settings shows a box, ticked or empty, and says so to VoiceOver', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  const [, render] = js.match(/^function renderSettings\(\) \{(.*?)^\}/ms);
  // One place draws them, for the rows that are switches and no others.
  assert.match(render, /const isSwitch = \(row\) => \(row\.does \? row\.check !== undefined : row\.kind === 'toggle' \|\| switches\.includes\(row\.key\)\);/);
  // A row that brings its own words comes before what is said by key: a plugin's “top3” is not that of Reminders.
  assert.ok(render.indexOf('if (row.does) return') > 0 && render.indexOf('if (row.does) return') < render.indexOf("if (row.key === 'top3')"));
  assert.match(render, /role="checkbox" aria-checked="\$\{checked\(row\)\}"/);
  assert.match(render, /<span class="box" aria-hidden="true">/);
  assert.doesNotMatch(render, /'✓' : ''/);
  // The box itself is the same in both states; ticked, it is filled and has a tick.
  const css = readFileSync(new URL('../../web/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.settings \.box \{[^}]*border: 1\.5px solid/);
  assert.match(css, /\[aria-checked=true\] \.box \{ border-color: var\(--accent\); background: var\(--accent\); \}/);
});

test('⌫ deletes only when it was asked for the same tasks, by a new press, and not right after something closed', async () => {
  const { createDelete } = await import('../../web/delete.js');
  let time = 10_000;
  const d = createDelete(() => time);
  const press = (key, repeat = false) => d.press(key, repeat);
  assert.equal(press('a'), 'ask');
  assert.equal(d.asked('a'), true);
  assert.equal(press('a', true), null, 'held down');
  assert.equal(press('a'), 'delete');
  assert.equal(d.asked('a'), false);
  // Another task, or another line of it, is a new question.
  assert.equal(press('a'), 'ask');
  assert.equal(press('b'), 'ask');
  d.cancel();
  assert.equal(press('b'), 'ask');
  d.cancel();
  // A prompt or a second step closed a moment before: presses that go on are not meant for the task.
  d.closed();
  time += 200;
  assert.equal(press('a'), null);
  time += 600;
  assert.equal(press('a', true), null);
  time += 600;
  assert.equal(press('a'), null);
  time += 800;
  assert.equal(press('a'), 'ask');
  // From the menu it asks at once, and ⌫ then confirms.
  d.cancel();
  d.closed();
  d.ask('a');
  assert.equal(press('a'), 'delete');
});

test('every key but ⌫, a click and a change of the view end the question', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /if \(deleting\.asked\(\) && id !== asksTo\) \{\n {4}deleting\.cancel\(\);/);
  assert.match(js, /if \(deleting\.asked\(\) && !deleting\.asked\(deleteKey\(\)\)\) deleting\.cancel\(\);/);
});

test('a token is made for the owner that needs it, and the page says what GitHub can not fill in', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /const readOnlyToken = \(owner\) => .*personal-access-tokens\/new\?name=Trotzdem/);
  assert.match(js, /&target_name=\$\{encodeURIComponent\(owner\)\}/);
  const settings = readFileSync(new URL('../../web/settings.js', import.meta.url), 'utf8');
  assert.match(settings, /`Create an access key for \$\{owner\}`/);
  assert.match(settings, /pick repositories under “Repository access”/);
  assert.match(js, /No account can read \$\{repo\}\. Create an access key for it under GitHub in the settings\./);
});

test('what an empty home view says is on the home view only, not under the one task of the inbox', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /else if \(!onScreen\(\) && list\.length === \(v\.active \? 1 : 0\) && !v\.unread\) html \+= offered\(\) \? '' : `<div class="empty-list">\$\{emptyHome\(v\.counts, homeCounts\(list, v\)\)\}/);
});

test('the counters of the main view count its rows, and a click on them opens the inbox', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /homeLine\(homeCounts\(rows\(\), v\), c\.inbox\)/);
  assert.match(js, /el\.counts\.addEventListener\('click', \(\) => setScreen\(inInbox\(\) \? 'focus' : 'inbox'\)\);/);
});

test('installing from the settings gets the new version, also when its line was put off or another line is in its place', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /else if \(row\.key === 'install'\) \{\n {6}state\.settings = null;\n {6}if \(state\.view\.update\?\.version\) updateYes\(\);\n {6}else update\(\{ step: 'get' \}\);/);
});

test('the settings are gone at once when the window shrinks: the floater draws only itself', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  const [, setMode] = js.match(/^function setMode\(mode\) \{(.*?)^\}/ms);
  const [, floater] = setMode.match(/if \(mode === 'floater'\) \{(.*?)^ {2}\} else/ms);
  assert.match(floater, /state\.settings = null;\n {4}el\.settings\.hidden = true;/);
});

test('GitHub’s logo is in front of a task it made or brought back, else among the labels, and never twice', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(js, /const byGithub = \(t\) => Boolean\(t\.hub && \(t\.made === 'github' \|\| t\.news\)\);/);
  assert.match(js, /if \(t\.hub && !byGithub\(t\)\) out\.push\(/);
  assert.equal([...js.matchAll(/\$\{podium\(t\)\}\$\{hubFirst\(t\)\}/g)].length, 2);
});

test('a blocked undo stays to be read: ⌘Z held down does not skip the step, and in the settings the next ⌘Z does', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  const [, undo] = js.match(/^async function undo\(e\) \{(.*?)^\}/ms) ?? [];
  assert.match(undo ?? '', /^\s*if \(e\?\.repeat && undoing\) return;\n\s*undoing = true;/);
  assert.ok(undo.indexOf('undoing = false') > undo.indexOf("'/api/undo'") && undo.indexOf('undoing = false') < undo.indexOf('catch'));
  assert.match(js, /undo\(\)\.then\(\(done\) => \{\n\s*if \(state\.settings\) state\.settings\.confirmed = !done;/);
});
