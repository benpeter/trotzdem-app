// Every command of the full window: its key, its name, when it makes sense, and what the help says. The key handler,
// the hint bar, the help (?) and the menu (⌘K) read it here; web/app.js runs them (RUN) and gives the context:
// { items: the tasks the keys change, item: the selected one, marked: several, screen, filter, group, active, link, undo,
//   slack, obsidian, native, github, floaterTop3, today, areas: [[key, name]], suggestions: [{ key, label }], hotkeys, reviewsDue }.
import { dayKeyLabels } from '../core/dates.js';
import { hotkeyLabel } from '../core/hotkeys.js';

export const GROUPS = { recent: 'Last used', task: 'Task', find: 'Find and sort', views: 'Views', app: 'Trotzdem', window: 'Window' };
export const REVIEW_KEYS = { d: 'daily', w: 'weekly', m: 'monthly' };
// The same period letters in every chord: d day, w week, m month, y year.
export const REPEAT_KEYS = { d: 'every day', b: 'every weekday', w: 'every week', m: 'every month', y: 'every year' };
// g then one of these groups the view; the same key again, or esc, ungroups it.
export const GROUP_KEYS = { d: 'due', a: 'area', '+': 'project', '#': 'tag', '@': 'person' };
export const GROUP_LABELS = { due: 'due date', area: 'area', project: 'project', tag: 'tag', person: 'person' };
const FILTERS = { a: 'area', '+': 'project', '#': 'tag', '@': 'person' };
const PRIORITIES = { 1: 'highest', 2: 'high', 3: 'medium', 4: 'low', 5: 'lowest', 0: 'none' };
const WEEKDAYS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

const some = (c) => c.items.length > 0;
const one = (c) => c.items.length === 1;
const all = (c, has) => some(c) && c.items.every(has);
const inReview = (c) => Object.values(REVIEW_KEYS).includes(c.screen);

// keys: what the page listens to (e.key, with ⌘ and ⇧⌘ in front); key: how it is written; name: in the menu, where a name
// with … asks for more; hint: in the hint bar; words: what else people type for it; when: it makes sense now; one: for
// one task, not several; menu: false: not in the menu; native: the Mac app does it.
export const COMMANDS = [
  { id: 'activate', group: 'task', keys: ['Enter'], key: '⏎', name: 'Work on this', hint: 'work on', words: 'start active begin', one: true, when: (c) => one(c) && !c.item.active },
  { id: 'pause', group: 'task', keys: ['.'], key: '.', name: 'Pause', hint: 'pause', words: 'stop break', when: (c) => Boolean(c.active) },
  { id: 'done', group: 'task', keys: ['x'], key: 'x', name: 'Done', hint: 'done', words: 'finish complete tick', when: some },
  { id: 'cancel', group: 'task', keys: ['-'], key: '-', name: 'Cancel the task', hint: 'cancel', words: 'delete drop remove', when: some },
  { id: 'delete', group: 'task', keys: ['Backspace'], key: '⌫', name: (c) => (c.marked ? 'Delete the tasks…' : 'Delete the task…'), hint: 'delete', words: 'remove trash erase', when: some },
  { id: 'top3', group: 'task', keys: ['t'], key: 't', name: (c) => (all(c, (t) => t.top3) ? 'Take out of the top 3' : 'Put in the top 3'), hint: 'top 3', words: 'important star', when: some },
  { id: 'now', group: 'task', keys: ['1'], key: '1', name: 'Move to Now', words: 'tier', when: some },
  { id: 'next', group: 'task', keys: ['2'], key: '2', name: 'Move to Next', words: 'tier', when: some },
  { id: 'later', group: 'task', keys: ['3'], key: '3', name: 'Move to Later', words: 'tier someday', when: some },
  { id: 'suggestion', group: 'task', keys: ['4', '5', '6', '7', '8', '9', '0'], key: '4–0', hint: 'take a suggestion', one: true, menu: false },
  { id: 'due', group: 'task', keys: ['d'], key: 'd', name: 'Due date…', hint: 'due', words: 'deadline', when: some },
  { id: 'start', group: 'task', keys: ['s'], key: 's', name: 'Snooze…', hint: 'snooze', words: 'defer postpone hide start date', when: some },
  { id: 'repeat', group: 'task', keys: ['R'], key: '⇧R', name: 'Repeat…', hint: 'repeat', words: 'recurring every', when: some },
  { id: 'priority', group: 'task', keys: ['u'], key: 'u', name: 'Priority…', hint: 'priority', words: 'urgent', when: some },
  { id: 'area', group: 'task', keys: ['a'], key: 'a', name: 'Area…', hint: 'area', words: 'context', when: some },
  { id: 'project', group: 'task', keys: ['+'], key: '+', name: 'Project…', hint: 'project', when: some },
  { id: 'tags', group: 'task', keys: ['#'], key: '#', name: 'Tags…', hint: 'tags', words: 'labels', when: some },
  { id: 'person', group: 'task', keys: ['@'], key: '@', name: 'Person…', hint: 'person', words: 'agenda who', when: some },
  { id: 'wait', group: 'task', keys: ['w'], key: 'w', name: (c) => (c.items.some((t) => t.news) ? 'Keep waiting' : all(c, (t) => t.wf) ? 'No longer waiting for' : 'Waiting for'), hint: (c) => (c.items.some((t) => t.news) ? 'keep waiting' : 'waiting'), words: 'wf delegate', when: some },
  { id: 'pin', group: 'task', keys: ['p'], key: 'p', name: (c) => (all(c, (t) => t.pinned) ? 'Unpin' : 'Pin'), hint: (c) => (!c.marked && c.item?.pinned ? 'unpin' : 'pin'), words: 'keep in view', when: some },
  { id: 'pinUp', group: 'task', keys: ['O'], key: '⇧O', name: 'Move the pin up', one: true, when: (c) => one(c) && c.item.pinned },
  { id: 'pinDown', group: 'task', keys: ['P'], key: '⇧P', name: 'Move the pin down', one: true, when: (c) => one(c) && c.item.pinned },
  { id: 'edit', group: 'task', keys: ['e'], key: 'e', name: 'Edit…', hint: 'edit', words: 'rename title text change', one: true, when: one },
  { id: 'link', group: 'task', keys: ['l'], key: 'l', name: 'Open the link', hint: 'link', words: 'mail web url PR pull request issue', one: true, when: (c) => one(c) && Boolean(c.link) },
  { id: 'note', group: 'task', keys: ['o'], key: 'o', name: (c) => (c.obsidian ? 'Open in Obsidian' : 'Open the note'), hint: (c) => (c.obsidian ? 'Obsidian' : 'note'), words: 'file markdown', one: true, when: one },
  { id: 'copy', group: 'task', keys: ['⌘c'], key: '⌘C', name: 'Copy the text', hint: 'copy', when: some },
  { id: 'copyLink', group: 'task', keys: ['⇧⌘c'], key: '⇧⌘C', name: 'Copy a link to the task', words: 'url tro', when: some },
  { id: 'undo', group: 'task', keys: ['⌘z'], key: '⌘Z', name: 'Undo', hint: 'undo', words: 'back revert', when: (c) => c.undo },
  { id: 'down', keys: ['ArrowDown', 'j', 'J'], key: '↓', menu: false },
  { id: 'up', keys: ['ArrowUp', 'k', 'K'], key: '↑', menu: false },
  { id: 'first', keys: ['Home'], key: '↖', menu: false },
  { id: 'last', keys: ['End'], key: '↘', menu: false },

  { id: 'new', group: 'find', keys: ['n'], key: 'n', name: 'New task…', hint: 'new', words: 'add create capture', when: () => true },
  { id: 'find', group: 'find', keys: ['/'], key: '/', name: 'Search…', hint: 'search', words: 'find', when: () => true },
  { id: 'filter', group: 'find', keys: ['⌘f'], key: '⌘F', name: 'Filter…', hint: 'filter', words: 'show only narrow', when: () => true },
  { id: 'group', group: 'find', keys: ['g'], key: 'g', name: 'Group by…', hint: 'group', words: 'sort', when: () => true },

  { id: 'home', group: 'views', name: 'Home', words: 'today focus', when: (c) => c.screen !== 'focus' },
  { id: 'inbox', group: 'views', keys: ['i'], key: 'i', name: 'Inbox', hint: (c) => (c.screen === 'inbox' ? 'home' : 'inbox'), words: 'process triage', when: (c) => c.screen !== 'inbox' },
  { id: 'all', group: 'views', keys: ['⌘/'], key: '⌘/', name: 'All tasks', hint: 'all tasks', words: 'everything', when: (c) => c.screen !== 'all' },
  { id: 'review', group: 'views', keys: ['r'], key: 'r', name: 'Review…', hint: (c) => (c.reviewsDue.length ? '<span class="due">review</span>' : 'review'), words: 'daily weekly monthly', when: () => true },
  { id: 'finish', group: 'views', keys: ['⌘Enter'], key: '⌘⏎', name: 'Finish the review', hint: 'review done', words: 'done', when: inReview },
  { id: 'floaterTop3', group: 'views', keys: ['F'], key: '⇧F', name: (c) => (c.floaterTop3 ? 'Show only the active task in the floater' : 'Show pins and top 3 in the floater'), words: 'small window', when: () => true },

  { id: 'settings', group: 'app', keys: ['⌘,'], key: '⌘,', name: 'Settings', hint: 'settings', words: 'preferences options', when: () => true },
  { id: 'github', group: 'app', name: 'Check GitHub now', words: 'PR pull request issue refresh sync', when: (c) => c.github },
  { id: 'larger', group: 'app', key: '⌘+', name: 'Larger text', words: 'font size zoom in bigger', native: true },
  { id: 'smaller', group: 'app', key: '⌘−', name: 'Smaller text', words: 'font size zoom out', native: true },
  { id: 'normal', group: 'app', key: '⌘0', name: 'Normal text size', words: 'font zoom reset', native: true },
  { id: 'privacy', group: 'app', hotkey: 'privacy', name: 'Privacy: hide the floater and the task in the menu bar', words: 'private presentation screen sharing', native: true },
  { id: 'folder', group: 'app', name: 'Choose the notes folder…', words: 'vault directory', native: true },
  { id: 'keys', group: 'app', keys: ['?'], key: '?', name: 'All keys', hint: 'keys', words: 'help shortcuts keyboard', when: () => true },
  { id: 'commands', keys: ['⌘k'], key: '⌘K', hint: 'commands', menu: false },
  { id: 'policy', group: 'app', name: 'Privacy policy', when: () => true },
  { id: 'licences', group: 'app', name: 'Licences', words: 'open source notices license', when: () => true },
  { id: 'reload', group: 'app', key: '⌘R', name: 'Reload', words: 'refresh', native: true },
  { id: 'quit', group: 'app', key: '⌘Q', name: 'Quit Trotzdem', words: 'exit close', native: true },

  { id: 'minimize', group: 'window', key: '⌘M', name: 'Minimize to the floater', words: 'shrink small collapse', native: true },
  { id: 'hide', group: 'window', key: '⌘H', name: 'Hide Trotzdem', native: true },
  { id: 'fill', group: 'window', key: '⌃🌐F', name: 'Fill the screen', words: 'full maximize window', native: true },
  { id: 'center', group: 'window', key: '⌃🌐C', name: 'Center the window', words: 'middle', native: true },
  { id: 'left', group: 'window', key: '⌃🌐←', name: 'Left half of the screen', words: 'window', native: true },
  { id: 'right', group: 'window', key: '⌃🌐→', name: 'Right half of the screen', words: 'window', native: true },
  { id: 'top', group: 'window', key: '⌃🌐↑', name: 'Top half of the screen', words: 'window', native: true },
  { id: 'bottom', group: 'window', key: '⌃🌐↓', name: 'Bottom half of the screen', words: 'window', native: true },
  { id: 'return', group: 'window', key: '⌃🌐R', name: 'Window back to its previous size', words: 'restore', native: true },
  { id: 'back', keys: ['Escape'], key: 'esc', menu: false },
];
const BY_ID = new Map(COMMANDS.map((c) => [c.id, c]));
export const command = (id) => BY_ID.get(id);
// The key as the page hears it -> the command.
export const BY_KEY = new Map(COMMANDS.flatMap((c) => (c.keys ?? []).map((key) => [key, c.id])));

const text = (x, c) => (typeof x === 'function' ? x(c) : x);
export const hintOf = (id, c) => text(BY_ID.get(id).hint, c);

// The commands that make sense now: { id, group, name, key, words }.
export function commandsFor(c) {
  return COMMANDS.filter((x) => x.menu !== false && (x.native ? c.native : x.when(c)) && !(x.one && c.marked)).map((x) => ({
    id: x.id, group: x.group, name: text(x.name, c), key: x.hotkey ? c.hotkeys?.[x.hotkey] && hotkeyLabel(c.hotkeys[x.hotkey].spec) : x.key ?? null, words: x.words ?? '',
  }));
}

// The second steps with fixed choices, found once something is typed: { id: 'due:t', of: 'due', press: 't', group, name, key }.
export function choicesFor(c) {
  const out = [];
  const add = (of, press, name, words = '') => out.push({ id: `${of}:${press}`, of, press, group: BY_ID.get(of).group, name, key: `${BY_ID.get(of).key} ${press === 'Backspace' ? '⌫' : press === 'Escape' ? 'esc' : press}`, words });
  if (some(c)) {
    const days = dayKeyLabels(c.today).map((label, i) => [String(i + 1), i ? WEEKDAYS[label] : 'tomorrow']);
    for (const [of, name, words] of [['due', 'Due', ''], ['start', 'Snooze until', 'defer postpone']]) {
      for (const [press, day] of [['t', 'today'], ...days, ['w', 'next week'], ['m', 'next month']]) add(of, press, `${name} ${day}`, words);
    }
    if (c.items.some((t) => t.due)) add('due', 'Backspace', 'No due date', 'clear remove');
    if (c.items.some((t) => t.start)) add('start', 'Backspace', 'No longer snoozed', 'clear remove');
    for (const [press, rule] of Object.entries(REPEAT_KEYS)) add('repeat', press, `Repeat ${rule}`, 'recurring');
    if (c.items.some((t) => t.recurrence)) add('repeat', 'Backspace', 'No longer repeat', 'clear remove');
    for (const [press, name] of Object.entries(PRIORITIES)) add('priority', press, `Priority ${name}`);
    for (const [press, name] of c.areas) add('area', press, `Area ${name}`);
    if (!c.marked) for (const { key, label } of c.suggestions) out.push({ id: `suggestion:${key}`, of: 'suggestion', press: key, group: 'task', name: `Add ${label}`, key, words: 'suggestion' });
  }
  for (const [press, by] of Object.entries(FILTERS)) add('filter', press, `Filter by ${by}…`);
  if (c.filter) add('filter', 'Escape', 'Clear the filter', 'remove show all');
  for (const [press, by] of Object.entries(GROUP_KEYS)) if (by !== c.group) add('group', press, `Group by ${GROUP_LABELS[by]}`);
  if (c.group) add('group', 'Escape', 'Ungroup', 'clear remove');
  for (const [press, kind] of Object.entries(REVIEW_KEYS)) add('review', press, `${kind[0].toUpperCase()}${kind.slice(1)} review`);
  return out;
}

// The letters typed in their order, each run of them at the start of a word, or all together anywhere:
// { score, at: the places that matched }, or null.
export function match(typed, name) {
  const q = typed.toLowerCase().replace(/\s+/g, '');
  const s = name.toLowerCase();
  if (!q) return { score: 0, at: [] };
  const starts = [...s.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m.index);
  const run = (i) => Array.from({ length: q.length }, (_, n) => i + n);
  const together = s.indexOf(q);
  const word = starts.find((i) => s.startsWith(q, i));
  if (together === 0) return { score: 100 - s.length / 100, at: run(0) };
  if (word !== undefined) return { score: 80 - s.length / 100, at: run(word) };
  // The longest run at each word first; fewer runs are better.
  const from = (n, w) => {
    if (n === q.length) return [];
    for (let i = w; i < starts.length; i += 1) {
      let length = 0;
      while (n + length < q.length && s[starts[i] + length] === q[n + length] && starts[i] + length < (starts[i + 1] ?? Infinity)) length += 1;
      for (; length > 0; length -= 1) {
        const rest = from(n + length, i + 1);
        if (rest) return [[starts[i], length], ...rest];
      }
    }
    return null;
  };
  const runs = from(0, 0);
  if (runs) return { score: (runs[0][0] === 0 ? 70 : 60) - runs.length - s.length / 100, at: runs.flatMap(([i, n]) => Array.from({ length: n }, (_, x) => i + x)) };
  return together > 0 && q.length > 1 ? { score: 40 - s.length / 100, at: run(together) } : null;
}

const plainKey = (key) => key.toLowerCase().replace(/\bcmd\b|\bcommand\b/g, '⌘').replace(/\bshift\b/g, '⇧').replace(/\bctrl\b|\bcontrol\b/g, '⌃').replace(/\b(?:alt|opt|option)\b/g, '⌥').replace(/\benter\b|\breturn\b/g, '⏎').replace(/−/g, '-').replace(/\s+/g, '');

// What the menu lists for what was typed, best first, each with `at`: the letters that matched. Without anything typed: the
// last used that make sense now, then the others in their groups.
export function find(typed, c, recent = []) {
  const commands = commandsFor(c);
  if (!typed.trim()) {
    const known = [...commands, ...choicesFor(c)];
    const last = recent.map((id) => known.find((r) => r.id === id)).filter(Boolean);
    const groups = Object.keys(GROUPS);
    return [...last.map((r) => ({ ...r, group: 'recent', at: [] })), ...commands.filter((r) => !last.includes(r)).map((r) => ({ ...r, at: [] })).sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group))];
  }
  const key = plainKey(typed);
  const word = typed.trim().toLowerCase();
  const out = [];
  for (const r of [...commands, ...choicesFor(c)]) {
    const hit = match(typed, r.name);
    const byKey = r.key && plainKey(r.key) === key ? 110 : 0;
    const byWord = word.length > 1 && ` ${r.words.toLowerCase()}`.includes(` ${word}`) ? 50 : 0;
    const score = Math.max(byKey, byWord, r.of ? Math.floor(hit?.score ?? 0) - 5 : hit?.score ?? 0) + (recent.includes(r.id) ? 0.5 : 0);
    if (hit || byKey || byWord) out.push({ ...r, at: hit?.at ?? [], score });
  }
  return out.sort((a, b) => b.score - a.score);
}

// What ⌫ again does, after "⌫ again".
export function deleteQuestion(tasks) {
  const several = tasks.length > 1;
  const repeats = tasks.filter((t) => t.recurring).length;
  const under = tasks.reduce((n, t) => n + (t.under ?? 0), 0);
  return `deletes ${several ? `${tasks.length} tasks` : 'this task'}${tasks.some((t) => t.where) ? ' and where you stopped' : ''}`
    + (repeats ? `, also ${several ? `the repeats of ${repeats}` : 'its repeats'}` : '')
    + (under ? `; the ${under > 1 ? `${under} lines` : 'line'} under ${several ? 'them' : 'it'} ${under > 1 ? 'stay' : 'stays'}, one level up` : '');
}

// The key list (?): the commands of a row, or its own keys, and what they do.
export const HELP = [
  { group: 'task' },
  { ids: ['down', 'up', 'first', 'last'], keys: '↑ ↓ &nbsp;j k', text: 'move' },
  { keys: '⇧↑ ⇧↓ &nbsp;⇧J ⇧K', text: 'select several tasks (⇧-click too); the keys then change all of them, esc goes back to one' },
  { ids: ['activate'], text: 'work on this (it becomes the active task)' },
  { ids: ['pause'], text: 'pause: no active task. After . or ⏎ on another task you can note where you stopped (⏎ saves, esc skips); the line shows when you come back' },
  { ids: ['pin'], text: 'pin on/off: pinned tasks sit above the top 3' },
  { ids: ['pinUp', 'pinDown'], text: 'move a pin up, down' },
  { ids: ['done'], text: 'done' },
  { ids: ['cancel'], keys: '−', text: 'cancel: the line stays in the note, marked as cancelled' },
  { ids: ['delete'], text: 'delete: the line goes from the note. It asks first, ⌫ again does it' },
  { ids: ['top3'], text: 'top 3 on/off (⌘, can show them in Reminders, on iPhone and Watch too)' },
  { ids: ['now', 'next', 'later'], text: 'tier: now, next, later' },
  { ids: ['suggestion'], text: 'take one of the suggestions shown under the task' },
  { ids: ['due'], text: 'due date: t today, 1–9 days, w next week, m next month, e type it' },
  { ids: ['start'], text: 'snooze (start date), same keys as due' },
  { ids: ['repeat'], text: 'repeat: d day, b weekday, w week, m month, y year, e type it' },
  { ids: ['priority'], text: 'priority: 1 highest to 5 lowest, 0 none' },
  { ids: ['area'], text: 'area: the letter of one in use' },
  { ids: ['project'], text: 'project: one in use (#p/…; tab completes)' },
  { ids: ['tags'], text: 'tags: ones in use (tab completes)' },
  { ids: ['person'], text: 'person: the tags with #agenda/ typed (tab completes)' },
  { keys: '⌘N', text: 'in a, +, # or @: a new area, project, tag or person' },
  { ids: ['wait'], text: 'waiting for on/off; on a task that is back: keep waiting' },
  { ids: ['edit'], text: 'edit the title; tab: the whole line' },
  { ids: ['copy'], text: 'copy the text' },
  { ids: ['copyLink'], text: 'copy a link to the task (tro://…)' },
  { ids: ['undo'], text: 'undo' },
  { ids: ['note'], text: 'open the note the task is in, in Obsidian if you use it' },
  { ids: ['link'], text: (slack) => `open the task's link: its mail (✉ on the row)${slack ? ', Slack message (the bubble)' : ''} or web page, else its first pull request or issue on GitHub` },
  { keys: 'merged approved 2 comments', text: 'why a waiting task is back under Today: something happened on GitHub (⌘, turns this on and says for what)' },
  { keys: '⌫', text: 'in d, s, ⇧R, u, a: clear the value' },
  { group: 'find' },
  { ids: ['commands'], text: 'all commands: type part of a name, or its first letters, and ⏎ runs it' },
  { ids: ['new'], text: 'new task (⌘⏎ adds and starts it)' },
  { ids: ['find'], text: 'search the list you see (⌘⏎ makes what you typed a new task)' },
  { ids: ['filter'], text: 'filter any view: a area, + project, # tag, @ person (⌘F esc clears)' },
  { ids: ['group'], text: 'group any view: d due date, a area, + project, # tag, @ person (the same key or g esc ungroups)' },
  { group: 'views' },
  { ids: ['inbox'], text: 'inbox: process tasks without a tier' },
  { ids: ['review'], text: 'review: d daily, w weekly, m monthly' },
  { ids: ['finish'], text: 'in a review: it is done' },
  { ids: ['all'], text: 'all tasks, with the search field and the words you typed' },
  { ids: ['floaterTop3'], text: 'show pins and top 3 in the floater' },
  { ids: ['back'], text: 'back one step: clear the search, the filter, the grouping, then home, then the floater' },
  { group: 'app' },
  { ids: ['settings'], text: 'settings' },
  { ids: ['keys'], text: 'this list' },
  { ids: ['larger', 'smaller', 'normal'], text: 'larger text, smaller, back to normal' },
  { ids: ['reload'], text: 'reload the page' },
  { ids: ['quit'], text: 'quit Trotzdem' },
  { keys: '⌥⌘[', text: 'new task from anywhere, filled with the clipboard' },
  { keys: '⌥⌘]', text: (slack) => `a task from the mail selected in Mail${slack ? ', the page open in Chrome or Safari, or the Slack message or thread you\'re on' : ' or the page open in Chrome or Safari'}, linking to it` },
  { keys: 'Shortcuts', text: 'Add a Task, What Am I On? and Finish the Current Task, also in Spotlight, without opening the window' },
  { keys: '⌥⌘P', text: 'privacy, from anywhere: no floater, only “Trotzdem” in the menu bar' },
  { group: 'window' },
  { ids: ['minimize'], keys: '⌘M ⌘W', text: 'minimize to the floater' },
  { ids: ['hide'], text: 'hide Trotzdem' },
  { ids: ['fill', 'center'], text: 'fill the screen, center' },
  { ids: ['left', 'right', 'top', 'bottom', 'return'], keys: '⌃🌐← → ↑ ↓', text: 'left, right, top, bottom half (⌃🌐R back); the Window menu has the quarters and Move to another display' },
];

export const helpHtml = (slack) => HELP.map((r) => (!r.text ? `<dt class="group">${GROUPS[r.group]}</dt><dd></dd>`
  : `<dt>${r.keys ?? r.ids.map((id) => BY_ID.get(id).key).join(' ')}</dt><dd>${typeof r.text === 'function' ? r.text(slack) : r.text}</dd>`)).join('');
