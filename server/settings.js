// This Mac's gateway settings, kept as JSON (main.js: ~/Library/Application Support/TRO): the model
// that finds similar tasks, the bar each kind of label has to clear, harvesting a Reminders list, the
// ids of Slack's workspaces by domain as the Mac app learns them from Slack's window, and the areas the
// vault's folders stand for.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DEFAULT_BARS } from '../core/suggest.js';
import { isAreaName } from '../core/rules.js';
import { MODELS } from './suggest.js';

const DEFAULTS = {
  suggest: { model: 'e5-small', bars: { ...DEFAULT_BARS } },
  reminders: { enabled: false, list: null, after: 'complete' },
  slack: { workspaces: {} },
  areas: {},
};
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
  for (const [domain, id] of Object.entries(patch?.slack?.workspaces ?? {})) {
    if (!SLACK_DOMAIN_RE.test(domain)) throw new RangeError(`not a Slack domain: ${domain}`);
    if (typeof id !== 'string' || !SLACK_TEAM_RE.test(id)) throw new RangeError(`not a Slack workspace id: ${id}`);
  }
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
    },
    slack: { workspaces: { ...base.slack.workspaces, ...patch?.slack?.workspaces } },
    areas: patch?.areas ?? base.areas,
  };
};

export async function openSettings(file) {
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
      current = merge(current, patch);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, `${JSON.stringify(current, null, 2)}\n`);
      return structuredClone(current);
    },
  };
}
