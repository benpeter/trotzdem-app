// This Mac's gateway settings, kept as JSON (main.js: ~/Library/Application Support/TRO): the model
// that finds similar tasks, the bar each kind of label has to clear, harvesting a Reminders list, the
// top 3 in a list of their own (server/top3.js keeps its id and its reminders here), the
// ids of Slack's workspaces by domain as the Mac app learns them from Slack's window, GitHub's accounts
// without their tokens (server/github.js), the areas the vault's folders stand for,
// since when a waiting task asks again on its start date, and the folders that had or declined the first tasks (core/tour.js).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DEFAULT_BARS } from '../core/suggest.js';
import { isAreaName } from '../core/rules.js';
import { MODELS } from './suggest.js';

const DEFAULTS = {
  suggest: { model: 'e5-small', bars: { ...DEFAULT_BARS } },
  reminders: { enabled: false, list: null, after: 'complete', top3: { enabled: false, list: null, items: {} } },
  slack: { workspaces: {} },
  github: { enabled: false, every: 5, away: 60, cli: false, accounts: [], back: { done: true, approved: true, changes: true, comments: true, commits: false, checks: false, conflicts: false },
    make: { enabled: false, review: true, changes: true, assigned: true, mention: false, team: false, checks: false } },
  areas: {},
  waiting: { since: null },
  // Whether to look for a new version once a day (server/update.js); null until it was asked.
  updates: { check: null },
  tour: { folders: [] },
  // Back at the desk after a longer break, the floater says where one stopped.
  desk: { back: false },
  // The tasks for the people in a meeting (server/meetings.js): minutes before it starts, the notification, calendars left out, huddles in Slack too.
  meetings: { enabled: false, before: 10, notify: true, skip: [], slack: false },
};
// Minutes between two looks at GitHub; 0 looks only when Trotzdem opens.
export const GITHUB_EVERY = [1, 5, 15, 60, 0];
// The same while nobody is at the computer: as often as otherwise, minutes, or 0 for not at all.
export const GITHUB_AWAY = ['same', 30, 60, 120, 240, 0];
export const BEFORE_MEETING = [0, 2, 5, 10, 15, 30];
const SLACK_DOMAIN_RE = /^[a-z0-9-]+$/;
const SLACK_TEAM_RE = /^[ET][A-Z0-9]+$/;

function check(patch) {
  const { model, bars = {} } = patch?.suggest ?? {};
  if (model !== undefined && !MODELS[model]) throw new RangeError(`unknown model ${model}; one of ${Object.keys(MODELS).join(', ')}`);
  for (const [kind, bar] of Object.entries(bars)) {
    if (!(kind in DEFAULT_BARS)) throw new RangeError(`unknown bar ${kind}; one of ${Object.keys(DEFAULT_BARS).join(', ')}`);
    if (typeof bar !== 'number' || !(bar >= 0 && bar <= 1)) throw new RangeError(`the ${kind} bar must be between 0 and 1`);
  }
  const { enabled, list, after } = patch?.reminders ?? {};
  if (enabled !== undefined && typeof enabled !== 'boolean') throw new RangeError('reminders.enabled must be true or false');
  if (list !== undefined && list !== null && typeof list !== 'string') throw new RangeError('reminders.list must be a list id or null');
  if (after !== undefined && !['complete', 'delete'].includes(after)) throw new RangeError('reminders.after must be complete or delete');
  const { top3 = {} } = patch?.reminders ?? {};
  if (top3.enabled !== undefined && typeof top3.enabled !== 'boolean') throw new RangeError('reminders.top3.enabled must be true or false');
  if (top3.list !== undefined && top3.list !== null && typeof top3.list !== 'string') throw new RangeError('reminders.top3.list must be a list id or null');
  if (top3.items !== undefined && !Object.values(top3.items ?? [null]).every((x) => typeof x === 'string')) {
    throw new RangeError('reminders.top3.items must map reminders to links');
  }
  for (const [domain, id] of Object.entries(patch?.slack?.workspaces ?? {})) {
    if (!SLACK_DOMAIN_RE.test(domain)) throw new RangeError(`not a Slack domain: ${domain}`);
    if (typeof id !== 'string' || !SLACK_TEAM_RE.test(id)) throw new RangeError(`not a Slack workspace id: ${id}`);
  }
  const { github = {} } = patch ?? {};
  for (const k of ['enabled', 'cli']) if (github[k] !== undefined && typeof github[k] !== 'boolean') throw new RangeError(`github.${k} must be true or false`);
  if (github.every !== undefined && !GITHUB_EVERY.includes(github.every)) throw new RangeError(`github.every must be one of ${GITHUB_EVERY.join(', ')} minutes`);
  if (github.away !== undefined && !GITHUB_AWAY.includes(github.away)) throw new RangeError(`github.away must be one of ${GITHUB_AWAY.join(', ')}`);
  // What brings a waiting task back (core/news.js).
  // And what makes one (server/github-requests.js).
  for (const part of ['back', 'make']) {
    for (const [k, v] of Object.entries(github[part] ?? {})) {
      if (!(k in DEFAULTS.github[part])) throw new RangeError(`github.${part} has no ${k}`);
      if (typeof v !== 'boolean') throw new RangeError(`github.${part}.${k} must be true or false`);
    }
  }
  // Their tokens are in the keychain (mac/keychain.swift).
  const isAccount = (a) => typeof a?.id === 'string' && typeof a.login === 'string'
    && (a.kind === undefined || ['classic', 'fine-grained'].includes(a.kind)) && Object.keys(a).every((k) => ['id', 'login', 'kind'].includes(k));
  if (github.accounts !== undefined && !(Array.isArray(github.accounts) && github.accounts.every(isAccount))) throw new RangeError('github.accounts must list ids and logins');
  const look = patch?.updates?.check;
  if (look !== undefined && look !== null && typeof look !== 'boolean') throw new RangeError('updates.check must be true or false');
  const since = patch?.waiting?.since;
  if (since !== undefined && since !== null && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new RangeError('waiting.since must be a day');
  const back = patch?.desk?.back;
  if (back !== undefined && typeof back !== 'boolean') throw new RangeError('desk.back must be true or false');
  const folders = patch?.tour?.folders;
  if (folders !== undefined && !(Array.isArray(folders) && folders.every((x) => typeof x === 'string'))) throw new RangeError('tour.folders must list folders');
  const { meetings = {} } = patch ?? {};
  for (const k of ['enabled', 'notify', 'slack']) if (meetings[k] !== undefined && typeof meetings[k] !== 'boolean') throw new RangeError(`meetings.${k} must be true or false`);
  if (meetings.before !== undefined && !BEFORE_MEETING.includes(meetings.before)) throw new RangeError(`meetings.before must be one of ${BEFORE_MEETING.join(', ')} minutes`);
  if (meetings.skip !== undefined && !(Array.isArray(meetings.skip) && meetings.skip.every((x) => typeof x === 'string'))) throw new RangeError('meetings.skip must list calendars');
  const { areas = {} } = patch ?? {};
  if (typeof areas !== 'object' || areas === null || Array.isArray(areas)) throw new RangeError('areas must map folders to areas');
  for (const [folder, area] of Object.entries(areas)) {
    if (!folder || /^\/|\/$/.test(folder)) throw new RangeError(`not a folder of the vault: "${folder}"`);
    if (!isAreaName(area)) throw new RangeError(`an area is one word, not "${area}"`);
  }
}

const merge = (base, patch) => {
  const r = patch?.reminders ?? {};
  return {
    suggest: { model: patch?.suggest?.model ?? base.suggest.model, bars: { ...base.suggest.bars, ...patch?.suggest?.bars } },
    reminders: {
      enabled: r.enabled ?? base.reminders.enabled,
      list: r.list === undefined ? base.reminders.list : r.list,
      after: r.after ?? base.reminders.after,
      top3: { ...base.reminders.top3, ...r.top3 },
    },
    slack: { workspaces: { ...base.slack.workspaces, ...patch?.slack?.workspaces } },
    github: { ...base.github, ...patch?.github, back: { ...base.github.back, ...patch?.github?.back }, make: { ...base.github.make, ...patch?.github?.make } },
    areas: patch?.areas ?? base.areas,
    waiting: { ...base.waiting, ...patch?.waiting },
    updates: { ...base.updates, ...patch?.updates },
    tour: { ...base.tour, ...patch?.tour },
    desk: { ...base.desk, ...patch?.desk },
    meetings: { ...base.meetings, ...patch?.meetings },
  };
};

// The harvest would take the top 3 back into the inbox.
function apart({ reminders: { list, top3 } }) {
  if (list && list === top3.list) throw new RangeError('that list holds the top 3; the harvest needs another one');
}

export async function openSettings(file) {
  let written = Promise.resolve();
  let current = DEFAULTS;
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    check(saved);
    current = merge(DEFAULTS, saved);
  } catch {
    // none yet, or not readable: the defaults
  }
  return {
    get: () => structuredClone(current),
    async set(patch) {
      check(patch);
      const changed = merge(current, patch);
      apart(changed);
      current = changed;
      written = written.catch(() => {}).then(async () => {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, `${JSON.stringify(current, null, 2)}\n`);
      });
      await written;
      return structuredClone(current);
    },
  };
}
