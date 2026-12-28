// Every command of the full window: its key, its name, when it makes sense, and what the key list says. The key handler,
// the hint bar, the key list (?) and the command palette (⌘K) read it here; web/app.js runs them (RUN) and gives the context:
// { items: the tasks the keys change, item: the selected one, marked: several, screen, filter, group, active, link, undo,
//   links: how many the selected task has, at: the one highlighted ({ name }),
//   slack, obsidian, native, github, floaterTop3, today, areas: [[key, name]], suggestions: [{ key, label }], hotkeys, reviewsDue,
//   tour: the first tasks of a new folder ('offer', or { left, lines }), meeting: the id of the one whose task is selected, or that shows,
//   question: whom it asks about ({ name or meeting, tag }), back: what esc does, old: on an old task the weekly review asks
//   about, doneToday: what is finished shows too }.
import { dayDiff, dayKeyLabels, resolveDate } from '../core/dates.js';
import { hotkeyLabel } from '../core/hotkeys.js';
import { ON_DONE, PERIOD_KEYS, PERIOD_LABELS } from './done.js';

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
// Finished ones: they can be opened again and looked at.
const over = (c) => all(c, (t) => t.done);
// The first tasks of a new folder.
export const ofTour = (t) => /^tour-/.test(t.blockId ?? '');
const isBack = (t) => Boolean(t?.news || t?.ask);
const inReview = (c) => Object.values(REVIEW_KEYS).includes(c.screen);

// keys: what the page listens to (e.key, with ⌘ and ⇧⌘ in front); key: how it is written; name: in the command palette, where a name
// with … asks for more; hint: in the hint bar; words: what else people type for it; when: it makes sense now; one: for
// one task, not several; menu: false: not in the command palette; native: the Mac app does it.
export const COMMANDS = [
  { id: 'activate', group: 'task', keys: ['Enter'], key: (c) => (c.at ? null : '⏎'), name: 'Work on this', hint: (c) => (!c.marked && c.item?.active ? 'pause' : 'work on'), words: 'start active begin', one: true, when: (c) => one(c) && !c.item.active },
  { id: 'pause', group: 'task', keys: ['.'], key: (c) => (one(c) && c.item.active && !c.at ? '⏎ .' : '.'), also: ['⏎', '.'], name: 'Pause', hint: 'pause', words: 'stop break', when: (c) => Boolean(c.active) },
  { id: 'done', group: 'task', keys: ['x'], key: 'x', name: (c) => (over(c) ? 'Open again' : 'Done'), hint: (c) => (over(c) ? 'open again' : 'done'), words: 'finish complete tick reopen', when: some },
  { id: 'stay', group: 'task', key: 'j', name: 'Keep it', hint: 'keep', words: 'old review stay', when: (c) => Boolean(c.old) },
  { id: 'firstStep', group: 'task', name: 'First small step…', words: 'start begin stuck snooze', one: true, when: one },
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
  { id: 'priority', group: 'task', keys: ['!'], key: '!', name: 'Priority…', hint: 'priority', words: 'urgent', when: some },
  { id: 'area', group: 'task', keys: ['a'], key: 'a', name: 'Area…', hint: 'area', words: 'context', when: some },
  { id: 'project', group: 'task', keys: ['+'], key: '+', name: 'Project…', hint: 'project', when: some },
  { id: 'tags', group: 'task', keys: ['#'], key: '#', name: 'Tags…', hint: 'tags', words: 'labels', when: some },
  { id: 'person', group: 'task', keys: ['@'], key: '@', name: 'Person…', hint: 'person', words: 'agenda who', when: some },
  { id: 'wait', group: 'task', keys: ['w'], key: 'w', name: (c) => (c.items.some(isBack) ? 'Keep waiting' : all(c, (t) => t.wf) ? 'No longer waiting for' : 'Waiting for'), hint: (c) => (c.items.some(isBack) ? 'keep waiting' : 'waiting'), words: 'wf delegate', when: some },
  { id: 'pin', group: 'task', keys: ['p'], key: 'p', name: (c) => (all(c, (t) => t.pinned) ? 'Unpin' : 'Pin'), hint: (c) => (!c.marked && c.item?.pinned ? 'unpin' : 'pin'), words: 'keep in view', when: some },
  { id: 'pinUp', group: 'task', keys: ['O'], key: '⇧O', name: 'Move the pin up', one: true, when: (c) => one(c) && c.item.pinned },
  { id: 'pinDown', group: 'task', keys: ['P'], key: '⇧P', name: 'Move the pin down', one: true, when: (c) => one(c) && c.item.pinned },
  { id: 'edit', group: 'task', keys: ['e'], key: 'e', name: 'Edit…', hint: 'edit', words: 'rename title text change', one: true, when: one },
  { id: 'breakDown', group: 'task', keys: ['b'], key: 'b', name: 'Break down into subtasks…', hint: 'break down', words: 'subtask add split child nested', one: true, when: one },
  { id: 'move', group: 'task', keys: ['m'], key: 'm', name: 'Move under another task…', hint: 'move', words: 'subtask parent top level nest note', when: some },
  { id: 'link', group: 'task', after: (c) => Boolean(c.at), keys: ['l'], key: 'l', name: 'Open the link', hint: 'link', words: 'mail web url PR pull request issue', one: true, when: (c) => one(c) && Boolean(c.link) },
  { id: 'note', group: 'task', keys: ['o'], key: (c) => (inReview(c) ? 'o' : 'o ⌘⏎'), also: ['o', '⌘⏎'], name: (c) => (c.at ? `Open ${c.at.name}` : c.obsidian ? 'Open in Obsidian' : 'Open the note'), hint: (c) => (c.obsidian ? 'Obsidian' : 'note'), words: 'file markdown', one: true, when: one },
  { id: 'linkNext', group: 'task', keys: ['ArrowRight'], key: '→', name: (c) => (c.at ? 'Next link' : 'First link'), words: 'highlight', when: (c) => one(c) && c.links > 0 },
  { id: 'linkBack', group: 'task', keys: ['ArrowLeft'], key: '←', name: 'Back one link', words: 'highlight previous', when: (c) => one(c) && Boolean(c.at) },
  { id: 'copy', group: 'task', keys: ['⌘c'], key: '⌘C', name: 'Copy the text', hint: 'copy', when: some },
  { id: 'copyLink', group: 'task', keys: ['⇧⌘c'], key: '⇧⌘C', name: 'Copy a link to the task', words: 'url tro', when: some },
  { id: 'duplicate', group: 'task', keys: ['⌘d'], key: '⌘D', name: (c) => (c.marked ? 'Duplicate the tasks' : 'Duplicate the task'), words: 'copy clone again template', when: (c) => some(c) && !c.items.every(ofTour) },
  { id: 'undo', group: 'task', keys: ['⌘z'], key: '⌘Z', name: 'Undo', hint: 'undo', words: 'back revert', when: (c) => c.undo },
  { id: 'down', keys: ['ArrowDown', 'j', 'J', 'Tab'], key: '↓', menu: false },
  { id: 'up', keys: ['ArrowUp', 'k', 'K', '⇧Tab'], key: '↑', menu: false },
  { id: 'first', keys: ['Home'], key: '↖', menu: false },
  { id: 'last', keys: ['End', '⌘ArrowRight'], key: '⌘→', menu: false },
  { id: 'before', keys: ['⌘ArrowLeft'], key: '⌘←', menu: false },

  { id: 'new', group: 'find', keys: ['n'], key: 'n', name: 'New task…', hint: 'new', words: 'add create capture', when: () => true },
  { id: 'find', group: 'find', keys: ['/'], key: '/', name: 'Search…', hint: 'search', words: 'find', when: () => true },
  { id: 'filter', group: 'find', keys: ['⌘f'], key: '⌘F', name: 'Filter…', hint: 'filter', words: 'show only narrow', when: () => true },
  { id: 'readyToMerge', group: 'find', name: 'PRs ready to merge', words: 'pull request github git filter merge', when: (c) => c.github },
  { id: 'group', group: 'find', keys: ['g'], key: 'g', name: 'Group by…', hint: 'group', words: 'sort', when: () => true },

  { id: 'tour', group: 'views', name: 'Show me how it works', words: 'tutorial welcome help start', when: (c) => c.tour === 'offer' },
  { id: 'tourEnd', group: 'views', name: 'Remove the first tasks', words: 'tutorial welcome tour delete', when: (c) => Boolean(c.tour?.lines) },
  { id: 'personYes', group: 'views', keys: ['y'], key: 'y', name: (c) => (c.question?.meeting ? `Yes, the meeting is @${c.question.tag}` : `Yes, that is @${c.question?.tag}`), words: 'who person meeting', when: (c) => Boolean(c.question) },
  { id: 'personOther', group: 'views', keys: ['Y'], key: '⇧Y', name: (c) => `Another tag for ${c.question?.name ?? c.question?.meeting}…`, words: 'who person meeting', when: (c) => Boolean(c.question) },
  { id: 'personNone', group: 'views', keys: ['N'], key: '⇧N', name: 'Nobody I have a tag for', words: 'who person meeting no', when: (c) => Boolean(c.question) },
  { id: 'meetingAway', group: 'views', name: 'Put the meeting away', words: 'hide calendar dismiss', when: (c) => Boolean(c.meeting) },
  { id: 'macFocus', group: 'views', name: (c) => (c.focus?.lifted ? 'Show only the areas of the Focus again' : 'Show all areas until the Focus changes'), words: 'macos focus filter lift area', when: (c) => Boolean(c.focus) },
  { id: 'home', group: 'views', name: 'Home', words: 'today focus', when: (c) => c.screen !== 'focus' },
  { id: 'inbox', group: 'views', keys: ['i'], key: 'i', name: 'Inbox', hint: (c) => (c.screen === 'inbox' ? 'home' : 'inbox'), words: 'process triage', when: (c) => c.screen !== 'inbox' },
  { id: 'all', group: 'views', keys: ['⌘/'], key: '⌘/', name: 'All tasks', hint: 'all tasks', words: 'everything', when: (c) => c.screen !== 'all' },
  { id: 'review', group: 'views', keys: ['r'], key: 'r', name: 'Review…', hint: (c) => (c.reviewsDue.length ? '<span class="due">review</span>' : 'review'), words: 'daily weekly monthly', when: () => true },
  { id: 'gotDone', group: 'views', key: 'r x', name: 'What did I get done?', words: 'finished report log history week completed', when: (c) => c.screen !== 'done' },
  { id: 'showDone', group: 'views', keys: ['X'], key: '⇧X', name: (c) => (c.doneToday ? 'Hide what is done today' : 'Show what is done today'), words: 'finished completed', when: (c) => c.screen !== 'done' },
  { id: 'finish', group: 'views', keys: ['⌘Enter'], key: '⌘⏎', name: 'Finish the review', hint: 'review done', words: 'done', when: inReview },
  { id: 'floaterTop3', group: 'views', keys: ['F'], key: '⇧F', name: (c) => (c.floaterTop3 ? 'Show only the active task in the floater' : 'Show pins and top 3 in the floater'), words: 'small window', when: () => true },

  { id: 'settings', group: 'app', keys: ['⌘,'], key: '⌘,', name: 'Settings', hint: 'settings', words: 'preferences options', when: () => true },
  { id: 'github', group: 'app', name: 'Check GitHub now', words: 'PR pull request issue refresh sync', when: (c) => c.github },
  { id: 'update', group: 'app', name: (c) => (c.update?.state === 'link' ? `Get Trotzdem ${c.update.version}` : `Install Trotzdem ${c.update?.version}`), words: 'update upgrade new version', when: (c) => ['out', 'link'].includes(c.update?.state) },
  { id: 'updateCheck', group: 'app', name: 'Look for a new version of Trotzdem', words: 'check for updates upgrade', when: (c) => Boolean(c.updates) },
  { id: 'larger', group: 'app', key: '⌘+', name: 'Larger text', words: 'font size zoom in bigger text', native: true },
  { id: 'smaller', group: 'app', key: '⌘−', name: 'Smaller text', words: 'font size zoom out', native: true },
  { id: 'normal', group: 'app', key: '⌘0', name: 'Normal text size', words: 'font zoom reset', native: true },
  { id: 'privacy', group: 'app', hotkey: 'privacy', name: 'Privacy: hide the floater and the task in the menu bar', words: 'private presentation screen sharing', native: true },
  { id: 'folder', group: 'app', name: 'Choose the notes folder…', words: 'vault directory', native: true },
  { id: 'keys', group: 'app', keys: ['?'], key: '?', name: 'All keys', hint: 'keys', words: 'help shortcuts keyboard', when: () => true },
  { id: 'commands', keys: ['⌘k'], key: '⌘K', hint: 'command palette', menu: false },
  { id: 'changelog', group: 'app', name: 'What’s new', words: 'whats new changelog release notes version history changes', when: (c) => Boolean(c.updates) },
  { id: 'policy', group: 'app', name: 'Privacy policy', when: () => true },
  { id: 'settingsGeneral', group: 'app', after: true, name: 'Settings: General', words: 'folder areas window', when: () => true },
  { id: 'settingsTasks', group: 'app', after: true, name: 'Settings: Tasks', words: 'suggestions model', when: () => true },
  { id: 'settingsMeetings', group: 'app', after: true, name: 'Settings: Meetings', words: 'calendar people who', when: () => true },
  { id: 'settingsReminders', group: 'app', after: true, name: 'Settings: Reminders', words: 'iphone list', when: () => true },
  { id: 'settingsGitHub', group: 'app', after: true, name: 'Settings: GitHub', words: 'accounts tokens pull requests', when: () => true },
  { id: 'settingsPlugins', group: 'app', after: true, name: 'Settings: Plugins', words: 'sources services repository', when: () => true }, // download only
  { id: 'settingsShortcuts', group: 'app', after: true, name: 'Settings: Shortcuts', words: 'hotkeys keys', when: () => true },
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
  return COMMANDS.filter((x) => x.menu !== false && (x.native ? c.native : x.when(c)) && !(x.one && c.marked) && !(over(c) && x.group === 'task' && !ON_DONE.includes(x.id))).map((x) => ({
    id: x.id, group: x.group, name: text(x.name, c), key: x.hotkey ? c.hotkeys?.[x.hotkey] && hotkeyLabel(c.hotkeys[x.hotkey].spec) : text(x.key, c) ?? null, words: x.words ?? '',
    // Each of several keys finds it too.
    ...(x.also && text(x.key, c) === x.also.join(' ') ? { also: x.also } : {}),
    ...(text(x.after, c) ? { after: true } : {}),
  }));
}

const fourWeeks = (name) => name.replace('until in', 'for');
// The second steps with fixed choices, found once something is typed: { id: 'due:t', of: 'due', press: 't', group, name, key }.
export function choicesFor(c) {
  const out = [];
  const add = (of, press, name, words = '') => out.push({ id: `${of}:${press}`, of, press, group: BY_ID.get(of).group, name, key: `${BY_ID.get(of).key} ${press === 'Backspace' ? '⌫' : press === 'Escape' ? 'esc' : press}`, words });
  if (some(c) && !over(c)) {
    const days = dayKeyLabels(c.today).map((label, i) => [String(i + 1), i ? WEEKDAYS[label] : 'tomorrow']);
    for (const [of, name, words] of [['due', 'Due', ''], ['start', 'Snooze until', 'defer postpone']]) {
      for (const [press, day] of [['t', 'today'], ...days, ['w', 'next week'], ['m', 'in 4 weeks']]) add(of, press, fourWeeks(`${name} ${day}`), press === 'm' ? `${words} ${name} next month` : words);
    }
    // After w another w is w, so next Monday has its number.
    const monday = dayDiff(resolveDate('w', c.today), c.today);
    if (c.items.some(isBack) || !all(c, (t) => t.wf)) for (const [press, day] of [...days, ...(monday > 4 ? [[String(monday), 'next week']] : []), ['m', 'in 4 weeks']]) add('wait', press, fourWeeks(`Wait until ${day}`), 'waiting ask again');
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

// Names that hold what was typed, best first, with the letters that matched; without anything typed the most used.
export function ranked(list, typed) {
  const q = typed.trim().replace(/^#/, '');
  if (!q) return list.map((name) => ({ name, at: [] }));
  return list.map((name) => ({ name, hit: match(q, name) })).filter((x) => x.hit && x.name.replace(/^#/, '') !== q).sort((a, b) => b.hit.score - a.hit.score)
    .map(({ name, hit }) => ({ name, at: hit.at }));
}

const plainKey = (key) => key.toLowerCase().replace(/\bcmd\b|\bcommand\b/g, '⌘').replace(/\bshift\b/g, '⇧').replace(/\bctrl\b|\bcontrol\b/g, '⌃').replace(/\b(?:alt|opt|option)\b/g, '⌥').replace(/\benter\b|\breturn\b/g, '⏎').replace(/−/g, '-').replace(/\s+/g, '');

// How well a command fits what was typed: by name, by its key, by other words for it. { score, at }, or null.
export function rate(typed, r) {
  const word = typed.trim().toLowerCase();
  const hit = match(typed, r.name);
  const byKey = r.key && [r.key, ...(r.also ?? [])].some((key) => plainKey(key) === plainKey(typed)) ? 110 : 0;
  const byWord = word.length > 1 && ` ${r.words.toLowerCase()}`.includes(` ${word}`) ? 50 : 0;
  if (!hit && !byKey && !byWord) return null;
  // after: behind what fits as well, the pages of the settings.
  return { score: Math.max(byKey, byWord, r.of ? Math.floor(hit?.score ?? 0) - 5 : hit?.score ?? 0) - (r.after ? 5 : 0), at: hit?.at ?? [] };
}

// What the command palette lists for what was typed, best first, each with `at`: the letters that matched. Without anything typed: the
// last used that make sense now, then the others in their groups.
export function find(typed, c, recent = []) {
  const commands = commandsFor(c);
  if (!typed.trim()) {
    const known = [...commands, ...choicesFor(c)];
    const last = recent.map((id) => known.find((r) => r.id === id)).filter(Boolean);
    const groups = Object.keys(GROUPS);
    return [...last.map((r) => ({ ...r, group: 'recent', at: [] })), ...commands.filter((r) => !last.includes(r)).map((r) => ({ ...r, at: [] })).sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group))];
  }
  return [...commands, ...choicesFor(c)].map((r) => ({ ...r, ...(rate(typed, r) ?? { score: null }) })).filter((r) => r.score !== null)
    .map((r) => ({ ...r, score: r.score + (recent.includes(r.id) ? 0.5 : 0) })).sort((a, b) => b.score - a.score);
}

// The open subtasks that are not selected themselves, however deep.
const outer = (tasks) => tasks.filter((t) => !t.parents?.some((id) => tasks.some((x) => x.id === id)));
const openUnder = (tasks) => outer(tasks).reduce((n, t) => n + (t.subs?.open ?? 0), 0) - (tasks.length - outer(tasks).length);
const openWords = (n) => (n > 1 ? `${n} open subtasks` : 'open subtask');
// What x or - again does, after "x again": null when nothing is open under them, so nothing is asked.
export function endQuestion(action, tasks) {
  const n = openUnder(tasks);
  return n > 0 ? `${action === 'done' ? 'finishes' : 'cancels'} ${tasks.length > 1 ? 'their' : 'its'} ${openWords(n)} too` : null;
}

// What ⌫ again does, after "⌫ again".
export function deleteQuestion(tasks) {
  const several = tasks.length > 1;
  const repeats = tasks.filter((t) => t.recurring).length;
  const under = outer(tasks).reduce((n, t) => n + (t.under ?? 0) - (t.subs?.lines ?? 0), 0);
  const subs = openUnder(tasks);
  const what = [several ? `${tasks.length} tasks` : 'this task', ...(subs ? [`${several ? 'their' : 'its'} ${openWords(subs)}`] : []), ...(tasks.some((t) => t.where) ? ['where you stopped'] : [])];
  return `deletes ${what.slice(0, -1).join(', ')}${what.length > 1 ? ' and ' : ''}${what.at(-1)}`
    + (repeats ? `, also ${several ? `the repeats of ${repeats}` : 'its repeats'}` : '')
    + (under ? `; the ${under > 1 ? `${under} lines` : 'line'} under ${several ? 'them' : 'it'} ${under > 1 ? 'stay' : 'stays'}, one level up` : '');
}

// The key list (?): what a command does, or keys that are none; in the order it is read.
export const HELP = [
  { group: 'task', ids: ['down', 'up', 'first'], keys: '↑ ↓  j k  tab', text: 'Move up or down' },
  { group: 'task', id: 'linkNext', text: 'Highlight next link in task' },
  { group: 'task', id: 'linkBack', text: 'Highlight previous link' },
  { group: 'task', id: 'before', text: 'Jump back to previous row' },
  { group: 'task', id: 'last', text: 'Jump to last row' },
  { group: 'task', keys: '⇧↑ ⇧↓  ⇧J ⇧K', text: 'Select several tasks' },
  { group: 'task', id: 'activate', keys: '⏎', text: 'Work on task, pause, or open link' },
  { group: 'task', id: 'pause', keys: '.', text: 'Pause current task and note progress' },
  { group: 'task', id: 'pin', text: 'Pin or unpin task' },
  { group: 'task', id: 'pinUp', text: 'Move pinned task up' },
  { group: 'task', id: 'pinDown', text: 'Move pinned task down' },
  { group: 'task', id: 'done', text: 'Mark task done' },
  { group: 'task', id: 'firstStep', keys: '⌘K', text: 'Note a first small step' },
  { group: 'task', id: 'cancel', keys: '−', text: 'Cancel task, keep its line in the note' },
  { group: 'task', id: 'delete', text: 'Delete task and its line in the note' },
  { group: 'task', id: 'top3', text: 'Put in or remove from top 3' },
  { group: 'task', id: 'now', text: 'Move to now' },
  { group: 'task', id: 'next', text: 'Move to next' },
  { group: 'task', id: 'later', text: 'Move to later' },
  { group: 'task', id: 'suggestion', text: 'Accept suggested label' },
  { group: 'task', id: 'due', text: 'Set due date' },
  { group: 'task', id: 'start', text: 'Snooze until a date' },
  { group: 'task', id: 'repeat', text: 'Set repeat rule' },
  { group: 'task', id: 'priority', text: 'Set priority' },
  { group: 'task', id: 'area', text: 'Set area' },
  { group: 'task', id: 'project', text: 'Set project' },
  { group: 'task', id: 'tags', text: 'Add or edit tags' },
  { group: 'task', id: 'person', text: 'Add a person' },
  { group: 'task', keys: '⌘N', text: 'Create new area, project, tag or person' },
  { group: 'task', id: 'wait', text: 'Mark waiting for, optionally until a date' },
  { group: 'task', id: 'edit', text: 'Edit task title' },
  { group: 'task', id: 'breakDown', text: 'Break task down into subtasks' },
  { group: 'task', id: 'move', text: 'Move task under another, or to the top level' },
  { group: 'task', id: 'copy', text: 'Copy task text' },
  { group: 'task', id: 'copyLink', text: 'Copy link to task' },
  { group: 'task', id: 'duplicate', text: 'Duplicate task with its subtasks' },
  { group: 'task', id: 'undo', text: 'Undo last change' },
  { group: 'task', id: 'note', keys: 'o ⌘⏎', text: 'Open task note or highlighted link' },
  { group: 'task', id: 'link', text: ({ slack }) => `Open mail, ${slack ? 'Slack, ' : ''}web or GitHub link` },
  { group: 'task', keys: 'merged approved 2 comments', text: 'Waiting task returned after a GitHub update' },
  { group: 'task', keys: '⌫', text: 'Clear value in date, repeat, priority or area' },
  { group: 'find', id: 'commands', text: 'Open the command palette to find any command or setting' },
  { group: 'find', id: 'new', text: 'Add new task' },
  { group: 'find', id: 'find', text: 'Search current list' },
  { group: 'find', id: 'filter', text: 'Filter by area, project, tag or person' },
  { group: 'find', id: 'group', text: 'Group by date, area, project, tag or person' },
  { group: 'views', id: 'inbox', text: 'Open inbox' },
  { group: 'views', id: 'review', text: 'Start daily, weekly or monthly review' },
  { group: 'views', id: 'stay', text: 'Keep old task in weekly review' },
  { group: 'views', id: 'finish', text: 'Finish current review' },
  { group: 'views', id: 'gotDone', text: 'Show completed tasks' },
  { group: 'views', id: 'showDone', text: 'Show or hide today’s finished tasks' },
  { group: 'views', id: 'all', text: 'Show all tasks' },
  { group: 'views', keys: 'Now: Weekly', text: 'Meeting with tasks for its attendees' },
  { group: 'views', id: 'personYes', text: 'Confirm suggested person tag' },
  { group: 'views', id: 'personOther', text: 'Pick another person tag' },
  { group: 'views', id: 'personNone', text: 'Skip unknown meeting attendee' },
  { group: 'views', keys: 'Focus: work', text: 'Mac Focus hides other areas (esc shows all)' },
  { group: 'views', id: 'floaterTop3', text: 'Show or hide pins and top 3 in floater' },
  { group: 'views', id: 'back', text: 'Go back one step' },
  { group: 'app', id: 'settings', text: 'Open settings' },
  { group: 'app', id: 'keys', text: 'Show this key list' },
  { group: 'app', id: 'larger', text: 'Make text larger' },
  { group: 'app', id: 'smaller', text: 'Make text smaller' },
  { group: 'app', id: 'normal', text: 'Reset text size' },
  { group: 'app', id: 'reload', text: 'Reload page' },
  { group: 'app', id: 'quit', text: 'Quit Trotzdem' },
  { group: 'app', hotkey: 'capture', keys: '⌥⌘[', text: 'Add task from anywhere using clipboard' },
  { group: 'app', hotkey: 'mail', keys: '⌥⌘]', text: ({ slack }) => `Save task from Mail${slack ? ', Slack' : ''} or browser` },
  { group: 'app', keys: 'Services', text: 'Add selected text via Services menu' },
  { group: 'app', keys: 'Shortcuts', text: 'Use actions in Shortcuts and Spotlight' },
  { group: 'app', id: 'privacy', hotkey: 'privacy', keys: '⌥⌘P', text: 'Hide floater and menu bar title' },
  { group: 'window', id: 'minimize', keys: '⌘M ⌘W', text: 'Minimise to floater' },
  { group: 'window', id: 'hide', text: 'Hide Trotzdem' },
  { group: 'window', id: 'fill', text: 'Fill screen' },
  { group: 'window', id: 'center', text: 'Centre window' },
  { group: 'window', id: 'left', text: 'Move window to left half' },
  { group: 'window', id: 'right', text: 'Move window to right half' },
  { group: 'window', id: 'top', text: 'Move window to top half' },
  { group: 'window', id: 'bottom', text: 'Move window to bottom half' },
  { group: 'window', id: 'return', text: 'Restore previous window size' },
];

// The rows of the key list: all in their groups, or those that fit what was typed, best first. id: the command ⏎ runs, null
// for one that makes no sense now and for a row that only explains.
export function keyList(typed, c) {
  const now = new Set(commandsFor(c).map((r) => r.id));
  const rows = HELP.map((r) => {
    const x = BY_ID.get(r.id);
    const set = r.hotkey && c.hotkeys?.[r.hotkey];
    return {
      // ⏎ on the active task pauses it.
      id: r.id === 'activate' && c.item?.active && now.has('pause') ? 'pause' : now.has(r.id) && r.id !== 'keys' ? r.id : null, group: r.group, key: set ? hotkeyLabel(set.spec) : r.keys ?? text(x.key, c), text: text(r.text, c),
      name: x?.name ? text(x.name, c) : '', words: x?.words ?? '', at: [],
    };
  });
  const word = typed.trim().toLowerCase();
  if (!word) return rows;
  return rows.map((r) => {
    const s = r.text.toLowerCase();
    const i = [...s.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m.index).find((n) => s.startsWith(word, n)) ?? -1;
    const score = Math.max(rate(typed, r)?.score ?? 0, i === 0 ? 90 : i > 0 ? 45 : 0);
    return { ...r, score, at: i < 0 ? [] : Array.from(word, (_, n) => i + n) };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
}

// The hint bar: { key, label } of what one does here, the most used first (as many show as fit, web/app.css), then how to get
// back, and last the command palette, which has all of them, as the key list does.
export const hintBar = (c) => [
  ...keysFor(c).filter((x, i, list) => x.key && list.findIndex((y) => y.key === x.key) === i), ...(c.marked ? [{ key: 'esc', label: 'just one' }] : wayBack(c)),
  { key: BY_ID.get('commands').key, label: hintOf('commands', c) },
];
const wayBack = (c) => (c.tour === 'offer' && c.screen === 'focus' ? [{ key: 'esc', label: 'start empty' }] : c.back ? [{ key: 'esc', label: c.back }] : []);
const TIER_KEYS = [['now', '1'], ['next', '2'], ['later', '3']];
function keysFor(c) {
  // Of two keys for the note the shorter one is enough here.
  const h = (id) => (typeof id === 'string' ? { key: id === 'note' ? 'o' : text(BY_ID.get(id).key, c), label: hintOf(id, c) } : id);
  // The tiers a task can go to: in a review all but its own.
  const tiers = (own = null) => {
    const to = TIER_KEYS.filter(([name]) => name !== own);
    return { key: to.map(([, key]) => key).join(' '), label: to.map(([name]) => name).join(', ') };
  };
  if (c.tour === 'offer' && c.screen === 'focus') return [{ key: '⏎', label: 'show me how it works' }, h('new')];
  if (c.marked && !over(c)) return ['done', 'due', 'start', 'wait', tiers(), 'area', 'top3', 'project', 'tags', 'priority', 'move', 'cancel', 'delete'].map(h);
  const t = c.item;
  if (c.screen === 'done') {
    return [...Object.entries(PERIOD_KEYS).map(([key, period]) => ({ key, label: PERIOD_LABELS[period] })), h('group'), ...(t ? [{ key: '⌘C', label: 'copy the list' }, h('done')] : []), h('find')];
  }
  if (t?.done) return [h('done'), h('new'), { key: '⇧X', label: 'hide what is done' }, h('copy'), h('find')];
  if (c.old) return ['stay', tiers(), { key: '-', label: 'let go' }, 'done', 'finish', 'due', 'start', 'wait', 'edit'].map(h);
  if (c.question && !c.at) {
    return [{ key: 'y', label: 'yes' }, { key: '⇧Y', label: 'another tag' }, { key: '⇧N', label: c.question.meeting ? 'no' : 'nobody' }, ...(t ? ['activate', 'done', 'start', 'new'] : ['new']).map(h)];
  }
  if (c.onUpdate) {
    if (c.update.state === 'key') return [{ key: '⏎', label: 'show it' }, { key: '↓', label: 'to the tasks' }];
    if (c.update.state === 'plugin') return [{ key: '⏎', label: 'show it' }, { key: '↓', label: 'to the tasks' }]; // download only
    const yes = c.updateBusy ? [] : [{ key: '⏎', label: c.update.ask ? 'yes' : c.update.state === 'link' ? 'open its page' : 'install' }];
    const news = ['out', 'link'].includes(c.update.state) ? [{ key: 'l', label: 'what’s new' }] : [];
    return [...yes, ...news, { key: '↓', label: 'to the tasks' }];
  }
  const review = c.reviewsDue.length && !inReview(c) ? ['review'] : [];
  const elsewhere = ['inbox', 'all', 'find', 'review', 'group', 'filter'].filter((id) => id !== c.screen);
  if (!t) return [...(inReview(c) ? ['finish'] : []), 'new', ...review, ...elsewhere].map(h);
  // The name of a link has only letters, digits and signs of an address.
  if (c.at) return [{ key: '⏎ o', label: `open ${c.at.name}` }, 'done', 'new', ...(c.links > 1 ? [{ key: '← →', label: 'links' }] : []), 'due', 'start', 'wait'].map(h);
  const link = c.link ? ['link'] : [];
  const more = ['edit', 'breakDown', 'move', 'area', 'project', 'tags', 'person', 'priority', 'repeat', 'pin', 'note', 'cancel', 'delete'];
  const byScreen = {
    inbox: [tiers(), 'area', ...link, 'due', 'start', 'wait', 'top3', 'done', 'delete', 'activate', 'project', 'tags', 'person', 'edit', 'breakDown', 'move', 'new'],
    all: ['activate', 'done', ...link, 'note', tiers(), 'top3', 'start', 'due', 'wait', 'find', 'filter', 'group', 'new', ...more],
    daily: [{ key: 'j', label: 'keep' }, 'top3', 'start', 'due', 'done', tiers(t.tier), 'finish', 'wait', ...link, ...more],
    weekly: [{ key: 'j', label: 'keep' }, tiers(t.tier), 'done', 'due', 'start', 'finish', 'cancel', 'wait', ...link, ...more],
  };
  byScreen.monthly = byScreen.weekly;
  if (isBack(t) && !inReview(c)) return ['wait', 'start', ...link, 'activate', 'done', 'new', 'due', ...more].map(h);
  if (byScreen[c.screen]) return byScreen[c.screen].map(h);
  return ['activate', 'done', ...(c.query ? ['all', 'find'] : []), ...(t.overdue ? ['due', 'start'] : []), ...(!t.tier && !t.wf ? [tiers(), 'area'] : []), ...link, 'new', ...review,
    'top3', 'start', 'due', 'wait', tiers(), ...more, ...elsewhere].map(h);
}
