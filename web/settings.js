// The settings: which there are, on which page, what is said about each, and the search over all of them. app.js draws them
// and changes their values.
import { rate } from './commands.js';
import { pluginRows } from './plugins.js'; // download only

export const PAGES = [
  { id: 'general', name: 'General' }, { id: 'tasks', name: 'Tasks' }, { id: 'meetings', name: 'Meetings' }, { id: 'reminders', name: 'Reminders' },
  { id: 'github', name: 'GitHub' }, { id: 'shortcuts', name: 'Shortcuts' },
];
PAGES.push({ id: 'plugins', name: 'Plugins' }); // download only

// Kept in the page: [key, label, default].
export const OPTIONS = [
  ['ghLinks', 'Link pull requests and issues on GitHub in the text of tasks', true],
  ['suggest', 'Suggest an area, project, tags and waiting for from similar tasks', true],
  ['where', 'Ask where you stopped when you pause or switch tasks', true],
  ['steps', 'Ask for a first small step when you snooze a task for the third time', true],
];
// How long the Mac app keeps the full view after another app came to the front, in seconds; -1 is never (mac/window.swift).
const DELAYS = [0, 5, 10, 30, 60, 120, 300, -1];
export const delayLabel = (s) => (s < 0 ? 'never' : s === 0 ? 'right away' : s < 60 ? `after ${s} s` : `after ${s / 60} min`);
export function nextDelay(now, step) {
  const longest = DELAYS.length - 2;
  const i = now < 0 ? longest + 1 : DELAYS.findIndex((d) => d >= now);
  return DELAYS[Math.max(0, Math.min((i < 0 ? longest : i) + step, longest + 1))];
}
// The gateway's suggestion settings: the bar each kind of label has to clear.
const BARS = [['area', 'Area'], ['project', 'Project'], ['tag', 'Tags'], ['wf', 'Waiting for']];
// The Mac app's global shortcuts: what each does, by the name main.swift keeps it under.
const HOTKEYS = [
  ['show', 'Show or hide Trotzdem'], ['capture', 'New task from the clipboard'], ['mail', 'Task from Mail or the browser'],
  ['privacy', 'Privacy'],
];
// What brings a waiting task back (core/news.js).
const BACK = [
  ['done', 'Waiting task comes back when all linked items are merged or closed'], ['approved', 'Waiting task comes back when a pull request is approved'],
  ['changes', 'Waiting task comes back when changes are requested'], ['comments', 'Waiting task comes back when someone comments'],
  ['commits', 'Waiting task comes back when someone pushes commits'], ['checks', 'Waiting task comes back when checks finish'],
  ['conflicts', 'Waiting task comes back when there are conflicts'],
];
// What someone on GitHub wants from you, as a task (server/github-requests.js).
const MAKE = [
  ['review', 'New task when someone asks you for a review'], ['changes', 'New task when changes are requested on your pull request'], ['assigned', 'New task when an issue is assigned to you'],
  ['mention', 'New task when someone mentions you'], ['team', 'New task when your team is asked for a review'], ['checks', 'New task when checks fail on your pull request'],
];
const EVERYTHING = 'Create one key for everything';
// So many owners that need a token get a row; the page of each lets one choose another.
const OWNER_ROWS = 3;
export const LINKS = {
  privacy: ['Privacy policy', 'https://trotzdem.dev/privacy'], source: ['Source code', 'https://github.com/benpeter/trotzdem-app'],
  licences: ['Licences', 'https://github.com/benpeter/trotzdem-app#licence'],
};

// Switches that others wait for, by the id of their row.
const SWITCHES = {
  'meetings:meetings': 'Show what I have for the people in a meeting', 'reminders:enabled': 'Move a Reminders list into the inbox',
  'github:github': 'Connect to GitHub', 'github:make:enabled': 'Create new tasks when someone on GitHub needs you',
};

// What is said about a row, by its `note`; rows after each other with the same one share it.
const NOTES = {
  updates: (github, updates) => updates.why ?? `This is ${updates.version}. Trotzdem asks GitHub for the latest release, without an account. ⏎ installs it: only one that is signed by the same developer and checked by Apple, and the old one stays until the new one runs.`,
  delay: 'After you go to another app. Coming back in time keeps the full view; esc shrinks it at once. With never it stays, behind the windows of other apps, until you shrink it.',
  desk: 'After 15 minutes or more away, the floater says for 15 seconds where you stopped, or the first small step. Trotzdem looks only at how long ago the last input was, not at what you type. Not in privacy mode.',
  areas: 'The tasks of a folder belong to its area, without a tag of their own.',
  bars: 'A label is offered when the similar tasks that have it carry this share of their weight. Lower offers more, and more wrong ones.',
  hotkeys: '⏎ records a new one, ⌫ puts the default back.',
  top3: 'In a list of its own, through your iCloud. Ticked there, a task is done here too.',
  harvest: 'Every minute and when this window opens, the open reminders of the list you confirmed move to the inbox. Repeating ones stay in Reminders. ← → only look through the lists; ⏎ asks before anything moves.',
  meetings: 'Your open tasks for the people in it, on top of the list and as “Mira: 3 things” in the small window and the menu bar. It only reads the calendar, on this Mac. '
    + 'In privacy mode, only the notification says how much there is, without names.',
  huddles: 'Reads who is in it from the huddle’s window in the Slack app, while Slack uses the microphone. It reads no messages and hears nothing.',
  who: 'Which tag is which person, by mail address. Trotzdem asks once and writes it there.',
  github: 'Shows how the pull requests and issues in your tasks stand, can create new tasks and brings waiting ones back. Trotzdem only reads on GitHub.',
  readOnly: ({ missing }) => 'On GitHub’s page, pick the repositories under “Repository access”, press “Generate token” and copy the key. '
    + `${missing.length === 1 ? missing[0] : 'An organisation'} may have to approve the key before it can read private ones.${missing.length ? ` If the page doesn’t offer ${missing.length === 1 ? missing[0] : 'the right owner'}, use “${EVERYTHING}”.` : ''}`,
  everything: 'It covers everything your account can read, checks included; an organisation may have to allow it first. It could also make changes, but Trotzdem only reads.',
  away: 'Away means the Mac has been idle for 5 minutes, or is locked or asleep. When you’re back, Trotzdem catches up.',
  make: 'Only what comes in after you turn this on counts. Requests from yourself or from bots don’t. '
    + 'Once a task no longer needs you, it is removed, unless you have changed it; ⌘Z brings it back.',
  back: 'It comes back under Today and says why. Press w to let it wait again until something new happens. Comments and commits from you or from bots don’t count.',
};
// What GitHub lets a token look for, in its own words, by kind; and why it doesn't (server/github-requests.js).
const RIGHTS = { assigned: 'Issues', mention: 'Pull requests and Issues' };
const LACKS = {
  right: (login, rights) => `The access key of ${login} doesn’t cover this. Press ⏎ on ${login} above, and give the key read access to ${rights} on GitHub.`,
  other: (login) => `The access key of ${login} doesn’t cover this. Create another one above.`,
  checks: (login) => `GitHub doesn’t show all checks to the access key of ${login}, so some failures can be missed. “${EVERYTHING}” above covers them.`,
  sso: (login) => `An organisation wants you to approve the access key of ${login} first. Press ⏎ on ${login} above.`,
  failed: (login) => `GitHub had a problem when asked about this for ${login}. Trotzdem tries again by itself.`,
};
export const lacksOf = (kind, accounts) => accounts.filter((a) => a.lacks?.[kind]).map((a) => {
  const why = a.lacks[kind] !== 'right' ? a.lacks[kind] : a.kind !== 'fine-grained' ? 'other' : kind === 'checks' ? 'checks' : 'right';
  return LACKS[why](a.login, RIGHTS[kind] ?? 'Pull requests');
});
export function noteOf(row, s) {
  if (row.says) return row.says;
  const note = NOTES[row.note];
  return typeof note === 'function' ? note(s.gateway.github, s.gateway.updates) : note ?? null;
}

// s: what the app and the gateway said so far, null where they didn't: { hotkeys, collapseDelay, vault, huddles, gateway: the
// answer of /api/settings, slack, native }. all: also what waits for a switch, with `needs` (what to do first) and `first`
// (the id of the row for that). lead: what stands under the heading of its section. A row can bring what it shows and does itself: { check or shows (alert: in red), says, warn, does(ui, step), question }.
// opens: the page inside this one that it leads to; place: whose row it is, for the search and as the heading of such a page.
export function settingRows(s, { all = false } = {}) {
  const rows = [];
  const add = (page, kind, key, label, more = {}) => rows.push({ id: [kind, key, more.of].filter(Boolean).join(':'), page, kind, key, label, ...more });
  const g = s.gateway;
  // Rows that wait for a switch: there when it is on and `there` too, else only for the search.
  const behind = (first, isOn, there, why, make) => {
    if (isOn && there) make({});
    else if (all) make({ first, needs: isOn ? why : `Turn on “${SWITCHES[first]}” first` });
  };

  if (s.vault !== null) add('general', 'vault', 'vault', 'Folder');
  if (g) add('general', 'areas', 'areas', 'Areas by folder', { note: 'areas' });
  // The download only: the App Store updates its own.
  if (g?.updates?.available) {
    const section = 'Updates';
    add('general', 'update', 'look', 'Look for a new version of Trotzdem once a day', { section, note: 'updates' });
    if (g.updates.latest) add('general', 'update', 'install', `Install Trotzdem ${g.updates.latest.version}`, { section, act: true, note: 'updates' });
    else add('general', 'update', 'now', 'Look for a new version of Trotzdem now', { section, act: true, note: 'updates' });
  } else if (g?.updates) add('general', 'update', 'version', 'Version', { section: 'Updates', act: true, note: 'updates' });
  if (s.collapseDelay !== null) add('general', 'delay', 'collapseDelay', 'Shrink to the floater', { section: 'Window', note: 'delay' });
  if (g && s.native) add('general', 'desk', 'desk', 'Say where I stopped when I’m back at my desk', { section: 'Window', note: 'desk' });

  for (const [key, label] of OPTIONS) add('tasks', 'toggle', key, label);
  if (g) {
    const section = 'Suggestions from similar tasks';
    add('tasks', 'model', 'model', 'Model', { section });
    for (const [key, label] of BARS) add('tasks', 'bar', key, label, { section, note: 'bars' });
  }

  if (g?.meetings?.available) {
    const isOn = g.settings.meetings.enabled;
    const { calendars, people } = g.meetings;
    const met = (key, label, more) => add('meetings', 'meetings', key, label, more);
    met('meetings', SWITCHES['meetings:meetings'], { note: 'meetings' });
    behind('meetings:meetings', isOn, true, null, (more) => {
      met('before', 'Show it before the meeting', more);
      met('meetingNotice', 'Send a notification then', more);
      if (s.huddles) met('huddles', 'Also for Slack huddles', { note: 'huddles', ...more });
    });
    behind('meetings:meetings', isOn, people, 'Comes with the first answer to who someone is', (more) => met('who', 'Who is who', { act: true, note: 'who', ...more }));
    behind('meetings:meetings', isOn, calendars?.length, 'macOS has to allow the calendar first', (more) => {
      if (more.needs) met('calendar', 'Calendars to look in', more);
      else for (const c of calendars) met('calendar', c.account && c.account !== c.title ? `${c.title} (${c.account})` : c.title, { of: c.id, section: 'Calendars to look in' });
    });
  }

  // Reminders: only where the Mac app gives the gateway its helper; the list once macOS let Trotzdem in.
  if (g?.reminders?.available) {
    const rem = (key, label, more) => add('reminders', 'reminders', key, label, more);
    rem('top3', 'Show today’s top 3 in Reminders, on iPhone and Watch too', { note: 'top3' });
    rem('enabled', SWITCHES['reminders:enabled'], { note: 'harvest' });
    behind('reminders:enabled', g.settings.reminders.enabled, g.reminders.lists, 'macOS has to allow Reminders first', (more) => {
      rem('list', 'List', { note: 'harvest', ...more });
      rem('after', 'In Reminders', { note: 'harvest', ...more });
    });
  }

  if (g?.github) {
    const github = (key, label, more) => add('github', 'github', key, label, more);
    const { cli, accounts, tokens, missing } = g.github;
    github('github', SWITCHES['github:github'], { note: 'github', find: 'state' });
    behind('github:github', g.settings.github.enabled, true, null, (more) => {
      const section = 'Accounts';
      const lead = 'An access key lets Trotzdem read GitHub without your password. GitHub calls it a “token”. It is kept in this Mac’s keychain.';
      if (cli) github('cli', 'Use the accounts from GitHub CLI', { section, lead, ...more });
      for (const a of accounts) github('account', a.login, { find: 'token SSO', section, lead, account: a, of: a.id, act: true, ...more });
      if (tokens && s.native) {
        const owners = missing.slice(0, OWNER_ROWS);
        for (const owner of owners) github('readOnly', `Create an access key for ${owner}`, { section, lead, act: true, owner, of: owner, note: 'readOnly', ...more });
        if (!owners.length) github('readOnly', accounts.length ? 'Create another access key' : 'Create an access key', { section, lead, act: true, note: 'readOnly', ...more });
        if (owners.length || accounts.some((a) => a.lacks?.checks)) github('classic', EVERYTHING, { find: 'classic', section, lead, act: true, note: 'everything', ...more });
        github('add', 'Add the key you copied', { section, lead, act: true, ...more });
      }
    });
    // Without an account nothing of this can work.
    behind('github:github', g.settings.github.enabled, accounts.length, 'Add a GitHub account first', (more) => {
      const made = { section: 'Create new tasks from GitHub', lead: 'You get one task in your inbox for each pull request or issue.', note: 'make' };
      github('make', SWITCHES['github:make:enabled'], { news: 'enabled', of: 'enabled', ...made, ...more });
      behind('github:make:enabled', !more.needs && g.settings.github.make.enabled, true, null, (also) => {
        for (const [key, label] of MAKE) github('make', label, { news: key, of: key, ...made, ...also, ...more });
      });
      for (const [key, label] of BACK) github('back', label, { news: key, of: key, section: 'Bring back existing waiting tasks', lead: 'Only affects tasks you already marked as waiting (w) that link to GitHub. Never creates new tasks.', note: 'back', ...more });
      const section = 'How often to check';
      github('every', 'Check GitHub', { find: 'interval', section, ...(s.native && { note: 'away' }), ...more });
      if (s.native) github('away', 'While you’re away', { find: 'interval', section, note: 'away', ...more });
      github('check', 'Check GitHub now', { section, act: true, ...more });
    });
  }

  if (g?.plugins) rows.push(...pluginRows(s)); // download only
  if (s.hotkeys) for (const [key, label] of HOTKEYS) add('shortcuts', 'hotkey', key, key === 'mail' && s.slack ? 'Task from Mail, Slack or the browser' : label, { section: 'From any app', note: 'hotkeys' });
  for (const [key, [label]] of Object.entries(LINKS)) add('general', 'link', key, label, { section: 'About Trotzdem', act: true });
  return rows;
}

export const pageRows = (s, page) => settingRows(s).filter((r) => r.page === page);
// A page inside another has the id of that one, a colon and its own; it has no tab.
export const tabOf = (page) => page.split(':')[0];
export const pageName = (id) => PAGES.find((p) => p.id === tabOf(id)).name;
// Where one goes back to from a page inside another: { page, on: the row that opens it, null when that is gone }, else null.
export const above = (page, s) => (tabOf(page) === page ? null : { page: tabOf(page), on: pageRows(s, tabOf(page)).find((r) => r.opens === page)?.id ?? null });

const words = (text) => (text ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ');

// The settings that fit what was typed, best first, matched as in the menu of commands: by the label, else by the words of
// the page, the section and what is said about it. at: the letters of the label; by: what matched (label, place or note).
export function search(typed, s) {
  if (!typed.trim()) return [];
  return settingRows(s, { all: true }).flatMap((r) => {
    const place = words(`${pageName(r.page)} | ${r.section ?? ''} | ${r.place ?? ''} | ${r.find ?? ''}`);
    const note = words(`${r.lead ?? ''} ${noteOf(r, s) ?? ''}`);
    const hit = rate(typed, { name: r.label, words: `${place} ${note}` });
    if (!hit) return [];
    return [{ ...r, ...hit, by: hit.at.length ? 'label' : rate(typed, { name: '', words: place }) ? 'place' : 'note' }];
  }).sort((a, b) => b.score - a.score);
}
