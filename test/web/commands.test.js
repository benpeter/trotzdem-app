import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BY_KEY, COMMANDS, HELP, choicesFor, commandsFor, deleteQuestion, find, helpHtml, match } from '../../web/commands.js';

const task = (x) => ({ id: 'a:1', text: 'Buy bread', labels: [], tags: [], top3: false, pinned: false, wf: false, active: false, news: null, ...x });
// What the page tells of itself, for one selected task.
const ctx = (x = {}) => {
  const items = x.items ?? [task(x.item)];
  return {
    items, item: items[0] ?? null, marked: items.length > 1, screen: 'focus', filter: null, group: null, active: null, link: null, undo: false, slack: true, obsidian: null,
    native: true, github: false, floaterTop3: true, today: '2026-12-15', areas: [['h', 'home'], ['w', 'work']], suggestions: [], hotkeys: null, reviewsDue: [], ...x,
  };
};
const ids = (x) => commandsFor(ctx(x)).map((r) => r.id);
const names = (x) => Object.fromEntries(commandsFor(ctx(x)).map((r) => [r.id, r.name]));
const found = (typed, x, recent) => find(typed, ctx(x), recent).map((r) => r.name);

test('every key of the page is a command, in the menu or left out on purpose, and in the help', () => {
  assert.deepEqual(COMMANDS.filter((c) => c.key && c.menu === false).map((c) => c.id), ['suggestion', 'down', 'up', 'first', 'last', 'commands', 'back']);
  assert.equal(new Set(COMMANDS.map((c) => c.id)).size, COMMANDS.length);
  const keys = COMMANDS.flatMap((c) => c.keys ?? []);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(BY_KEY.get('x'), 'done');
  const helped = new Set(HELP.flatMap((r) => r.ids ?? []));
  assert.deepEqual(COMMANDS.filter((c) => c.key && !helped.has(c.id)).map((c) => c.id), []);
  assert.deepEqual([...helped].filter((id) => !COMMANDS.some((c) => c.id === id)), []);
});

test('the page runs each command, and takes no key that is not in the table', () => {
  const js = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  const run = js.match(/^const RUN = \{\n(.*?)^\};/ms)[1];
  const has = new Set([...run.matchAll(/^ {2}(\w+)(?:,|:|\()/gm)].map((m) => m[1]));
  assert.deepEqual(COMMANDS.filter((c) => !c.native && !has.has(c.id)).map((c) => c.id), []);
  assert.deepEqual([...has].filter((id) => !COMMANDS.some((c) => c.id === id)), []);
  assert.doesNotMatch(js, /const keys = \{/);
  // What the Mac app does itself.
  const swift = readFileSync(new URL('../../mac/main.swift', import.meta.url), 'utf8');
  const handled = swift.match(/func command\(_ name: String\) \{(.*?)\n {4}\}/s)[1];
  for (const c of COMMANDS.filter((x) => x.native)) assert.match(handled, new RegExp(`"${c.id}"`), c.id);
});

test('delete is next to cancel, and both say what becomes of the line', () => {
  const all = commandsFor(ctx()).map((r) => r.id);
  assert.equal(all.indexOf('delete'), all.indexOf('cancel') + 1);
  assert.equal(BY_KEY.get('Backspace'), 'delete');
  assert.equal(found('delete')[0], 'Delete the task…');
  assert.equal(found('delete', { items: [task(), task({ id: 'a:2' })] })[0], 'Delete the tasks…');
  assert.ok(!ids({ items: [] }).includes('delete'));
  assert.match(helpHtml(true), /<dd>cancel: the line stays in the note, marked as cancelled<\/dd>/);
  assert.match(helpHtml(true), /<dt>⌫<\/dt><dd>delete: the line goes from the note\. It asks first, ⌫ again does it<\/dd>/);
});

test('what the question before a delete says', () => {
  const ask = (...items) => deleteQuestion(items.map((x) => task(x)));
  assert.equal(ask({}), 'deletes this task');
  assert.equal(ask({ where: 'page 4' }), 'deletes this task and where you stopped');
  assert.equal(ask({ recurring: true }), 'deletes this task, also its repeats');
  assert.equal(ask({ under: 1 }), 'deletes this task; the line under it stays, one level up');
  assert.equal(ask({ where: 'page 4', recurring: true, under: 3 }), 'deletes this task and where you stopped, also its repeats; the 3 lines under it stay, one level up');
  assert.equal(ask({}, {}, {}), 'deletes 3 tasks');
  assert.equal(ask({ recurring: true, under: 2 }, { recurring: true, under: 1, where: 'x' }), 'deletes 2 tasks and where you stopped, also the repeats of 2; the 3 lines under them stay, one level up');
});

test('only what makes sense now: undo, a link, pausing, one task or several, none', () => {
  assert.ok(!ids().includes('undo') && ids({ undo: true }).includes('undo'));
  assert.ok(!ids().includes('link') && ids({ link: 'https://x' }).includes('link'));
  assert.ok(!ids().includes('pause') && ids({ active: task() }).includes('pause'));
  assert.ok(!ids({ item: { active: true } }).includes('activate'));
  assert.ok(!ids().includes('github') && ids({ github: true }).includes('github'));
  assert.ok(!ids().includes('finish') && ids({ screen: 'daily' }).includes('finish'));
  const several = ids({ items: [task(), task({ id: 'a:2' })] });
  assert.ok(several.includes('done') && several.includes('copy') && !several.includes('edit') && !several.includes('activate') && !several.includes('note'));
  const none = ids({ items: [] });
  assert.deepEqual(commandsFor(ctx({ items: [] })).filter((r) => r.group === 'task').map((r) => r.id), []);
  assert.ok(none.includes('new') && none.includes('settings'));
  for (const id of ['quit', 'reload', 'larger', 'folder', 'minimize']) assert.ok(ids().includes(id) && !ids({ native: false }).includes(id), id);
});

test('names follow the state', () => {
  assert.deepEqual([names().pin, names({ item: { pinned: true } }).pin], ['Pin', 'Unpin']);
  assert.equal(names({ item: { news: { at: 'x' }, wf: true } }).wait, 'Keep waiting');
  assert.deepEqual([names().wait, names({ item: { wf: true } }).wait], ['Waiting for', 'No longer waiting for']);
  assert.deepEqual([names().top3, names({ item: { top3: true } }).top3], ['Put in the top 3', 'Take out of the top 3']);
  assert.deepEqual([names().note, names({ obsidian: 'line' }).note], ['Open the note', 'Open in Obsidian']);
  assert.deepEqual([names().inbox, names({ screen: 'inbox' }).inbox], ['Inbox', undefined]);
  assert.equal(commandsFor(ctx({ hotkeys: { privacy: { spec: 'cmd+alt+p' } } })).find((r) => r.id === 'privacy').key, '⌥⌘P');
});

test('parts of words and first letters in their order; the letters that matched', () => {
  assert.deepEqual(match('kw', 'Keep waiting')?.at, [0, 5]);
  assert.deepEqual(match('keep w', 'Keep waiting')?.at, [0, 1, 2, 3, 5]);
  assert.deepEqual(match('duetom', 'Due tomorrow')?.at, [0, 1, 2, 4, 5, 6]);
  assert.deepEqual(match('ait', 'Keep waiting')?.at, [6, 7, 8]);
  assert.deepEqual(match('waiting keep', 'Keep waiting'), null);
  assert.equal(match('kg', 'Keep waiting'), null);
  assert.ok(match('pin', 'Pin').score > match('pin', 'Move the pin up').score);
  assert.ok(match('set', 'Settings').score > match('set', 'Snooze until tomorrow'));
});

test('the best match first: by name, by shortcut, by other words', () => {
  assert.equal(found('kw', { item: { news: { at: 'x' }, wf: true } })[0], 'Keep waiting');
  for (const word of ['snooze', 'defer', 'postpone', 'sno']) assert.equal(found(word)[0], 'Snooze…', word);
  assert.equal(found('⌘z', { undo: true })[0], 'Undo');
  assert.equal(found('cmd z', { undo: true })[0], 'Undo');
  assert.equal(found('x')[0], 'Done');
  assert.equal(found('shift r')[0], 'Repeat…');
  assert.ok(found('font').includes('Larger text') && found('font').includes('Normal text size'));
  assert.deepEqual(found('PR', { github: true, link: 'x' }).filter((n) => /GitHub/.test(n)), ['Check GitHub now']);
  assert.deepEqual(found('qqq'), []);
  const [first] = find('kw', ctx({ item: { news: { at: 'x' } } }));
  assert.deepEqual(first.at, [0, 5]);
});

test('the second step is found directly, only once something is typed', () => {
  assert.ok(!find('', ctx()).some((r) => r.of));
  assert.equal(found('due tom')[0], 'Due tomorrow');
  assert.equal(found('duetoday')[0], 'Due today');
  assert.equal(find('due tomorrow', ctx())[0].key, 'd 1');
  assert.equal(found('snooze next week')[0], 'Snooze until next week');
  assert.equal(found('weekly')[0], 'Weekly review');
  assert.equal(found('group by project')[0], 'Group by project');
  assert.equal(found('highest')[0], 'Priority highest');
  assert.equal(found('every month')[0], 'Repeat every month');
  assert.equal(found('area work')[0], 'Area work');
  assert.ok(found('ungroup', { group: 'area' }).includes('Ungroup') && !found('ungroup').includes('Ungroup'));
  assert.ok(!choicesFor(ctx({ items: [] })).some((r) => ['due', 'start', 'area', 'repeat', 'priority'].includes(r.of)));
  // The command itself comes before its choices, and those keep their order.
  assert.deepEqual(found('due').slice(0, 5), ['Due date…', 'Due today', 'Due tomorrow', 'Due Thursday', 'Due Friday']);
});

test('without typing: the last used on top, those that make sense now, each once', () => {
  const list = find('', ctx(), ['undo', 'settings', 'due:t', 'gone', 'done']);
  assert.deepEqual(list.slice(0, 3).map((r) => [r.id, r.group]), [['settings', 'recent'], ['due:t', 'recent'], ['done', 'recent']]);
  assert.equal(new Set(list.map((r) => r.id)).size, list.length);
  const groups = list.map((r) => r.group);
  assert.deepEqual([...new Set(groups)], ['recent', 'task', 'find', 'views', 'app', 'window']);
});

test('the App Store edition says nothing of Slack or GitHub CLI', () => {
  const all = ctx({ slack: false, github: true, link: 'x', undo: true, active: task(), group: 'area', filter: { area: 'home' }, screen: 'daily' });
  const text = JSON.stringify([commandsFor(all), choicesFor(all)]) + helpHtml(false);
  assert.doesNotMatch(text, /slack|GitHub CLI|\bgh\b|download/i);
  assert.match(helpHtml(false), /the mail selected in Mail or the page open in Chrome or Safari, linking to it/);
  assert.match(helpHtml(false), /open the task's link: its mail \(✉ on the row\) or web page/);
  assert.match(helpHtml(true), /the mail selected in Mail, the page open in Chrome or Safari, or the Slack message or thread you're on, linking to it/);
  assert.match(helpHtml(true), /its mail \(✉ on the row\), Slack message \(the bubble\) or web page/);
});

test('the help has the keys for the text size and for the menu', () => {
  assert.match(helpHtml(true), /<dt>⌘\+ ⌘− ⌘0<\/dt><dd>larger text, smaller, back to normal<\/dd>/);
  assert.match(helpHtml(true), /<dt>⌘K<\/dt>/);
});
