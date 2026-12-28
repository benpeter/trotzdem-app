import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BY_KEY, COMMANDS, HELP, choicesFor, commandsFor, deleteQuestion, find, hintBar, keyList, match, ranked } from '../../web/commands.js';

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const task = (x) => ({ id: 'a:1', text: 'Buy bread', labels: [], tags: [], tier: 'now', overdue: false, top3: false, pinned: false, wf: false, active: false, news: null, ...x });
// What the page tells of itself, for one selected task.
const ctx = (x = {}) => {
  const items = x.items ?? [task(x.item)];
  return {
    items, item: items[0] ?? null, marked: items.length > 1, screen: 'focus', filter: null, group: null, active: null, link: null, at: null, links: 0, undo: false, slack: true, obsidian: null,
    native: true, github: false, floaterTop3: true, today: '2026-12-15', areas: [['h', 'home'], ['w', 'work']], suggestions: [], hotkeys: null, reviewsDue: [], tour: null, meeting: null, question: null, ...x,
  };
};
const ids = (x) => commandsFor(ctx(x)).map((r) => r.id);
const names = (x) => Object.fromEntries(commandsFor(ctx(x)).map((r) => [r.id, r.name]));
const found = (typed, x, recent) => find(typed, ctx(x), recent).map((r) => r.name);

test('every key of the page is a command, in the menu or left out on purpose, and in the help', () => {
  assert.deepEqual(COMMANDS.filter((c) => c.key && c.menu === false).map((c) => c.id), ['suggestion', 'down', 'up', 'first', 'last', 'before', 'commands', 'back']);
  assert.equal(new Set(COMMANDS.map((c) => c.id)).size, COMMANDS.length);
  const keys = COMMANDS.flatMap((c) => c.keys ?? []);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(BY_KEY.get('x'), 'done');
  const helped = new Set(HELP.flatMap((r) => [r.id, ...(r.ids ?? [])]).filter(Boolean));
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
  const text = (id) => HELP.find((r) => r.id === id).text;
  assert.equal(text('cancel'), 'Cancel task, keep its line in the note');
  assert.equal(text('delete'), 'Delete task and its line in the note');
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
  assert.equal(names({ item: { ask: true, wf: true } }).wait, 'Keep waiting');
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
  assert.equal(found('bigger text')[0], 'Larger text');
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
  assert.deepEqual(found('wait').slice(0, 3), ['Waiting for', 'Wait until tomorrow', 'Wait until Thursday']);
  // Next Monday by its number: w after w is w.
  assert.deepEqual(find('wait until next week', ctx()).map((r) => [r.name, r.key])[0], ['Wait until next week', 'w 6']);
  assert.ok(!found('wait until', { item: { wf: true } }).length && found('wait until', { item: { wf: true, ask: true } }).length);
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

// The key list as text, to look for words in it.
const list = (x) => keyList('', ctx(x)).map((r) => `${r.key} ${r.text}`).join('\n');

test('the App Store edition says nothing of Slack or GitHub CLI', () => {
  const all = { slack: false, github: true, link: 'x', undo: true, active: task(), group: 'area', filter: { area: 'home' }, screen: 'daily' };
  const text = JSON.stringify([commandsFor(ctx(all)), choicesFor(ctx(all))]) + list(all);
  assert.doesNotMatch(text, /slack|GitHub CLI|\bgh\b|download/i);
  assert.match(list(all), /Save task from Mail or browser/);
  assert.match(list(all), /Open mail, web or GitHub link/);
  assert.match(list(), /Save task from Mail, Slack or browser/);
  assert.match(list(), /Open mail, Slack, web or GitHub link/);
});

test('the key list has every key once, in its groups, each command on a line of its own', () => {
  const rows = keyList('', ctx());
  assert.deepEqual([...new Set(rows.map((r) => r.group))], ['task', 'find', 'views', 'app', 'window']);
  assert.match(list(), /^⌘\+ Make text larger$/m);
  assert.match(list(), /^2 Move to next$/m);
  assert.match(list(), /^⌘K Open the command palette to find any command or setting$/m);
  // Short enough to scan.
  for (const r of rows) assert.ok(r.text.split(' ').length <= 10, r.text);
  const run = rows.map((r) => r.id).filter(Boolean);
  assert.equal(new Set(run).size, run.length);
  // The shortcuts the person changed, not the ones it came with.
  assert.match(list(), /^⌥⌘\[ Add task from anywhere/m);
  assert.match(list({ hotkeys: { capture: { spec: 'cmd+opt+n' } } }), /^⌥⌘N Add task from anywhere/m);
});

test('the key list narrows as the menu does; what cannot run now is there to read, not to choose', () => {
  const keys = (typed, x) => keyList(typed, ctx(x));
  assert.deepEqual([keys('repeat')[0].key, keys('repeat')[0].id], ['⇧R', 'repeat']);
  assert.equal(keys('⇧r')[0].id, 'repeat');
  assert.equal(keys('kw', { item: { news: { at: 'x' }, wf: true } })[0].id, 'wait');
  assert.equal(keys('defer')[0].id, 'start');
  assert.equal(keys('clipboard')[0].id, null);
  assert.deepEqual(keys('qqq'), []);
  const [undo] = keys('undo');
  assert.deepEqual([undo.text, undo.id], ['Undo last change', null]);
  assert.equal(keys('undo', { undo: true })[0].id, 'undo');
  assert.equal(keys('several')[0].id, null);
  // The letters that matched are those of the line shown.
  const [first] = keys('repeat');
  assert.deepEqual(first.at.map((i) => first.text[i]).join(''), 'repeat');
  assert.ok(keys('search').length < 12);
});

const bar = (x) => hintBar(ctx(x)).map((r) => `${r.key} ${r.label}`);
const MENU = '⌘K command palette';

// The first n keys of a state.
const first = (n, x) => bar(x).slice(0, n);

test('the hint bar has the keys of each screen in the order they are used, as many as fit', () => {
  assert.deepEqual(first(8), ['⏎ work on', 'x done', 'n new', 't top 3', 's snooze', 'd due', 'w waiting', '1 2 3 now, next, later']);
  assert.deepEqual(first(7, { screen: 'all', back: 'home' }), ['⏎ work on', 'x done', 'o note', '1 2 3 now, next, later', 't top 3', 's snooze', 'd due']);
  assert.deepEqual(first(8, { screen: 'inbox', item: { tier: null }, back: 'home' }), ['1 2 3 now, next, later', 'a area', 'd due', 's snooze', 'w waiting', 't top 3', 'x done', '⌫ delete']);
  assert.deepEqual(first(8, { screen: 'daily', back: 'home' }), ['j keep', 't top 3', 's snooze', 'd due', 'x done', '2 3 next, later', '⌘⏎ review done', 'w waiting']);
  assert.deepEqual(first(6, { screen: 'weekly', item: { tier: 'next' }, back: 'home' }), ['j keep', '1 3 now, later', 'x done', 'd due', 's snooze', '⌘⏎ review done']);
  assert.deepEqual(first(3, { screen: 'monthly', item: { tier: 'later' }, back: 'home' }), ['j keep', '1 2 now, next', 'x done']);
  assert.deepEqual(first(2, { screen: 'daily', items: [], back: 'home' }), ['⌘⏎ review done', 'n new']);
  // What is under the cursor comes first.
  assert.deepEqual(first(5, { item: { wf: true, news: { at: 'x' } }, link: 'x' }), ['w keep waiting', 's snooze', 'l link', '⏎ work on', 'x done']);
  assert.deepEqual(first(5, { item: { overdue: true, tier: 'now' } }), ['⏎ work on', 'x done', 'd due', 's snooze', 'n new']);
  assert.deepEqual(first(4, { link: 'x' }), ['⏎ work on', 'x done', 'l link', 'n new']);
  assert.deepEqual(first(5, { item: { tier: null } }), ['⏎ work on', 'x done', '1 2 3 now, next, later', 'a area', 'n new']);
  assert.deepEqual(first(3, { query: 'bread', back: 'clear search' }), ['⏎ work on', 'x done', '⌘/ all tasks']);
  assert.deepEqual(first(6, { items: [task(), task({ id: 'a:2' })] }), ['x done', 'd due', 's snooze', 'w waiting', '1 2 3 now, next, later', 'a area']);
  assert.deepEqual(first(5, { screen: 'weekly', old: true }), ['j keep', '1 2 3 now, next, later', '- let go', 'x done', '⌘⏎ review done']);
});

test('no key is in the bar twice, and each says in a word or two what it does', () => {
  for (const screen of ['focus', 'inbox', 'all', 'daily', 'weekly', 'monthly', 'done']) {
    for (const x of [{}, { items: [] }, { item: { tier: null, overdue: true } }, { item: { wf: true, ask: true }, link: 'x' }, { item: { done: true } }, { old: true }, { reviewsDue: ['daily'] }]) {
      const keys = hintBar(ctx({ ...x, screen, back: 'home' }));
      assert.equal(new Set(keys.map((r) => r.key)).size, keys.length, `${screen} ${JSON.stringify(x)}: ${keys.map((r) => r.key)}`);
      for (const r of keys) assert.ok(r.key && r.label && r.label !== 'undefined', JSON.stringify(r));
      assert.deepEqual(keys.slice(-2).map((r) => r.key), ['esc', '⌘K'], screen);
      assert.ok(!keys.some((r) => r.key === '?'));
    }
  }
});

test('the hint bar says how to get back, and that a review is due', () => {
  assert.deepEqual(bar({ back: 'clear filter' }).slice(-2), ['esc clear filter', MENU]);
  assert.match(bar({ reviewsDue: ['daily'] })[3], /^r .*review/);
  assert.doesNotMatch(bar({ reviewsDue: ['daily'], screen: 'daily' }).join('\n'), /^r /m);
  assert.deepEqual(bar({ items: [task(), task({ id: 'a:2' })] }).slice(-2), ['esc just one', MENU]);
  assert.deepEqual(first(4, { items: [] }), ['n new', 'i inbox', '⌘/ all tasks', '/ search']);
  assert.deepEqual(first(3, { items: [], screen: 'inbox', back: 'home' }), ['n new', '⌘/ all tasks', '/ search']);
});

test('the command palette is the last key wherever the bar has it, and looks like the others', () => {
  const states = [
    {}, { item: null, items: [] }, { back: 'home' }, { tour: 'offer' }, { items: [task(), task({ id: 'a:2' })] }, { screen: 'done', back: 'home' }, { item: { done: true }, back: 'home' },
    { old: true, screen: 'weekly', back: 'home' }, { question: { tag: 'mira' }, back: 'put away' }, { onUpdate: true, update: { state: 'out' }, back: 'not now' }, { onUpdate: true, updateBusy: true, update: { state: 'loading' } },
    { reviewsDue: ['daily'], back: 'clear filter' },
  ];
  for (const x of states) {
    const keys = bar(x);
    assert.equal(keys.at(-1), MENU, JSON.stringify(x));
    assert.equal(keys.filter((r) => r.startsWith('⌘K')).length, 1, JSON.stringify(x));
  }
  const css = read('web/app.css');
  const js = read('web/app.js');
  const [, looks] = css.match(/\.hints \.menu \{([^}]*)\}/);
  assert.match(looks, /padding: 0; border: 0; background: none; color: inherit; font: inherit;/);
  assert.doesNotMatch(css, /\.hints \.menu b/);
  // One line of the same height always: the keys that don't fit wrap out of sight, esc and the palette stand beside them.
  assert.match(css.match(/\.hints \.keys \{([^}]*)\}/)[1], /flex-wrap: wrap;.*overflow: hidden/);
  assert.match(css.match(/\.hints \.ways \{([^}]*)\}/)[1], /flex: none/);
  // A menu shows all its choices: they hang over the list where one line is too short.
  assert.match(css, /\.hints\.menu-open \.keys \{ height: auto; \}/);
  // The date menus, the questions and the fields have the same two at the end.
  assert.equal(js.match(/class="menu"/g).length, 1);
});

test('m is in 4 weeks in the date menus, not the 1st of a month', () => {
  const m = (of) => choicesFor(ctx()).find((r) => r.id === `${of}:m`);
  assert.deepEqual(['due', 'start', 'wait'].map((of) => m(of).name), ['Due in 4 weeks', 'Snooze until in 4 weeks', 'Wait until in 4 weeks'].map((x) => x.replace('until in', 'for')));
  for (const typed of ['due 4 weeks', 'due next month']) assert.equal(find(typed, ctx())[0].id, 'due:m', typed);
  const js = read('web/app.js');
  assert.doesNotMatch(js + read('web/commands.js') + read('README.md'), /firstOfNextMonth|k\('m', 'next month'\)|1st of next month/);
  assert.match(js, /key === 'm' \? addDays\(state\.view\.today, 28\)/);
});

test('the top 3 has a podium at the left of the task in every list, not a word at the right', () => {
  const js = read('web/app.js');
  assert.match(js, /const PODIUM = '<span class="podium" role="img" aria-label="Top 3" title="Top 3">/);
  assert.equal(js.match(/podium\(t\)/g).length, 3, 'row, card and floater');
  assert.match(js, /const podium = \(t\) => \(t\.top3 \? PODIUM : ''\);/, 'a finished one too, in "What did I get done?"');
  assert.doesNotMatch(js, />top 3<\/span>/);
  assert.match(read('web/app.css'), /\.podium \{[^}]*color: var\(--accent\)/);
});

test('it is called the command palette everywhere', () => {
  for (const file of ['web/index.html', 'web/app.js', 'web/commands.js', 'web/settings.js', 'mac/main.swift', 'README.md', 'docs/architecture.md', 'fastlane/metadata/en-US/description.txt']) {
    assert.doesNotMatch(read(file), /find anything|finds everything|menu of (all )?commands|menu of `⌘K`|"Commands…"|aria-label="Commands"/i, file);
    assert.doesNotMatch(read(file), /'Commands'/, file);
    // Named each time, not only by its key.
    for (const line of read(file).split('\n')) assert.doesNotMatch(line, /in `⌘K`/, file);
  }
  assert.match(read('web/index.html'), /role="dialog" aria-modal="true" aria-label="Command palette"/);
  assert.match(read('mac/main.swift'), /withTitle: "Command Palette…", action: #selector\(openCommands\)/);
});

test('names in use for a field: best match first with its letters, all of them without anything typed', () => {
  const tags = ['#agenda/mira', '#ctx/call', '#agenda/miranda', '#mint', '#3'];
  const of = (typed, list = tags) => ranked(list, typed).map((x) => x.name);
  assert.deepEqual(of('mi'), ['#agenda/mira', '#mint', '#agenda/miranda'].sort((a, b) => of('mi').indexOf(a) - of('mi').indexOf(b)));
  assert.equal(of('mi')[0], '#mint');
  assert.deepEqual(of('#mi'), of('mi'));
  assert.deepEqual(of('RA'), ['#agenda/mira', '#agenda/miranda']);
  assert.deepEqual(of(''), tags);
  assert.deepEqual(of('json', ['hall', 'kitchen', 'pantry-json']), ['pantry-json']);
  assert.deepEqual(of('ko', ['kitchen', 'kick-off']), ['kick-off']);
  assert.deepEqual(of('mint'), []);
  assert.deepEqual(ranked(['@mira'], 'mi')[0].at, [1, 2]);
});

test('⏎ says pause on the active task, in the hint bar, the menu and the key list', () => {
  const on = { item: { active: true }, active: task({ active: true }) };
  assert.deepEqual(hintBar(ctx(on))[0], { key: '⏎', label: 'pause' });
  assert.deepEqual(hintBar(ctx())[0], { key: '⏎', label: 'work on' });
  assert.equal(hintBar(ctx(on)).filter((x) => x.label === 'pause').length, 1);
  const row = (x) => commandsFor(ctx(x)).filter((r) => ['activate', 'pause'].includes(r.id)).map((r) => [r.name, r.key]);
  assert.deepEqual(row(on), [['Pause', '⏎ .']]);
  assert.deepEqual(row({ active: task({ active: true }) }), [['Work on this', '⏎'], ['Pause', '.']]);
  assert.equal(found('.', on)[0], 'Pause');
  assert.equal(found('enter', on)[0], 'Pause');
  assert.equal(keyList('', ctx(on)).find((r) => r.key === '⏎').id, 'pause');
});

test('! is the key for priority, u is free', () => {
  assert.equal(BY_KEY.get('!'), 'priority');
  assert.equal(BY_KEY.get('u'), undefined);
  assert.equal(find('priority high', ctx())[0].key, '! 1');
  assert.doesNotMatch(list(), /\bu\b/);
});

test('← → stay in the task and go through its links; with ⌘ they are the jumps in the list', () => {
  assert.deepEqual(['ArrowRight', 'ArrowLeft', '⌘ArrowRight', '⌘ArrowLeft', 'End', 'Home'].map((k) => BY_KEY.get(k)), ['linkNext', 'linkBack', 'last', 'before', 'last', 'first']);
  assert.match(list(), /^→ Highlight next link in task/m);
  assert.match(list(), /^← Highlight previous link$/m);
  assert.match(list(), /^⌘← Jump back to previous row$/m);
  assert.match(list(), /^⌘→ Jump to last row$/m);
  assert.match(list(), /^o ⌘⏎ Open task note or highlighted link$/m);
});

test('with a link highlighted the hint bar and the menu name what opens', () => {
  const on = { link: 'x', links: 3, at: { name: 'web-shop#12' }, back: 'back to the task' };
  assert.deepEqual(bar(on).slice(0, 3), ['⏎ o open web-shop#12', 'x done', 'n new']);
  assert.ok(bar(on).includes('← → links') && bar(on).includes('esc back to the task'));
  assert.ok(!bar({ ...on, links: 1 }).includes('← → links'));
  assert.deepEqual(bar({ ...on, item: { active: true }, active: task({ active: true }) })[0], '⏎ o open web-shop#12');
  assert.equal(names(on).note, 'Open web-shop#12');
  assert.deepEqual(commandsFor(ctx(on)).find((r) => r.id === 'note').key, 'o ⌘⏎');
  assert.equal(found('open', on)[0], 'Open web-shop#12');
  // ⏎ opens the link then, so it is not what works on the task.
  assert.equal(commandsFor(ctx(on)).find((r) => r.id === 'activate').key, null);
  assert.ok(ids(on).includes('linkNext') && ids(on).includes('linkBack'));
  assert.ok(ids({ links: 2 }).includes('linkNext') && !ids({ links: 2 }).includes('linkBack') && !ids().includes('linkNext'));
});

test('⌘⏎ is o, but finishes a review where one is open', () => {
  const key = (x) => commandsFor(ctx(x)).find((r) => r.id === 'note').key;
  assert.equal(key(), 'o ⌘⏎');
  assert.equal(key({ screen: 'daily' }), 'o');
  assert.equal(BY_KEY.get('⌘Enter'), 'finish');
  assert.equal(found('⌘⏎')[0], 'Open the note');
  assert.equal(found('⌘⏎', { screen: 'daily' })[0], 'Finish the review');
});

test('a folder without tasks offers the first tasks, and they can go again in one step', () => {
  const offer = { items: [], tour: 'offer' };
  assert.deepEqual(bar(offer), ['⏎ show me how it works', 'n new', 'esc start empty', MENU]);
  assert.ok(ids(offer).includes('tour') && !ids(offer).includes('tourEnd'));
  assert.ok(!bar({ ...offer, screen: 'inbox' }).includes('esc start empty'));
  const on = { tour: { left: ['due'], lines: 5 } };
  assert.equal(found('remove the first', on)[0], 'Remove the first tasks');
  assert.equal(found('tutorial', on)[0], 'Remove the first tasks');
  assert.ok(!ids(on).includes('tour'));
  assert.ok(ids({ tour: { left: [], lines: 5 } }).includes('tourEnd'));
  assert.ok(!ids({ tour: null }).some((id) => /^tour/.test(id)));
});

test('a question about someone in a meeting is answered with one key, and the meeting is put away with esc', () => {
  const none = ids();
  assert.ok(!none.some((id) => /^(person(Yes|Other|None)|meetingAway)$/.test(id)));
  const q = { question: { name: 'Tobias Example', tag: 'tobi' }, meeting: 'calendar:1' };
  assert.deepEqual(['y', 'Y', 'N'].map((k) => BY_KEY.get(k)), ['personYes', 'personOther', 'personNone']);
  assert.equal(names(q).personYes, 'Yes, that is @tobi');
  assert.deepEqual(['personOther', 'personNone', 'meetingAway'].map((id) => names(q)[id]), ['Another tag for Tobias Example…', 'Nobody I have a tag for', 'Put the meeting away']);
  assert.equal(names({ question: { meeting: 'Team weekly', tag: 'team' } }).personYes, 'Yes, the meeting is @team');
  assert.equal(found('meeting', q)[0], 'Put the meeting away');
  assert.equal(bar({ back: 'put away' }).at(-2), 'esc put away');
  assert.deepEqual(bar(q).slice(0, 3), ['y yes', '⇧Y another tag', '⇧N nobody']);
  assert.deepEqual(bar({ question: { meeting: 'Team weekly', tag: 'team' } }).slice(0, 3), ['y yes', '⇧Y another tag', '⇧N no']);
  assert.deepEqual(bar({ ...q, item: null, items: [], back: 'put away' }).slice(3), ['n new', 'esc put away', MENU]);
});

test('what came with each version is found in the menu of the download', () => {
  for (const typed of ['changelog', 'what’s new', 'whats new', 'release notes']) assert.ok(found(typed, { updates: true }).includes('What’s new'), typed);
  assert.equal(names().changelog, undefined, 'not in the App Store edition');
});

test('on the line about a new version the hint bar says what ⏎ does, and nothing while it is being fetched', () => {
  const line = (update, updateBusy = false) => bar({ onUpdate: true, updateBusy, update, back: updateBusy ? null : 'not now' }).slice(0, -2);
  assert.deepEqual(line({ ask: true }), ['⏎ yes', '↓ to the tasks']);
  assert.deepEqual(line({ state: 'out' }), ['⏎ install', 'l what’s new', '↓ to the tasks']);
  assert.deepEqual(line({ state: 'link' }), ['⏎ open its page', 'l what’s new', '↓ to the tasks']);
  assert.deepEqual(line({ state: 'plugin', says: true }), ['⏎ show it', '↓ to the tasks']);
  assert.deepEqual(line({ state: 'plugin', says: false }), ['⏎ show it', '↓ to the tasks']);
  assert.deepEqual(line({ state: 'key', login: 'priya' }), ['⏎ show it', '↓ to the tasks']);
  assert.ok(!bar({ onUpdate: true, updateBusy: true, update: { state: 'getting' }, back: null }).some((x) => /install|not now/.test(x)));
});

test('PRs ready to merge: in the menu with GitHub on, found by its words', () => {
  assert.ok(!ids().includes('readyToMerge') && ids({ github: true }).includes('readyToMerge'));
  assert.equal(found('merge', { github: true })[0], 'PRs ready to merge');
  assert.ok(found('pull request', { github: true }).includes('PRs ready to merge'));
});

test('⌘D duplicates: in the command palette and the list of keys, for finished tasks too, not for the first tasks', () => {
  assert.equal(BY_KEY.get('⌘d'), 'duplicate');
  assert.equal(names().duplicate, 'Duplicate the task');
  assert.equal(names({ items: [task(), task({ id: 'a:2' })] }).duplicate, 'Duplicate the tasks');
  assert.equal(names({ item: { done: true } }).duplicate, 'Duplicate the task');
  assert.equal(names({ items: [] }).duplicate, undefined);
  assert.equal(names({ item: { blockId: 'tour-new' } }).duplicate, undefined);
  assert.match(read('README.md'), /\| `⌘D` \|/);
});
