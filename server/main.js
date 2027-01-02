#!/usr/bin/env node
// Trotzdem gateway: owns the vault on this Mac and serves the API and web UI on loopback.
// node server/main.js [--vault ~/vault] [--vault-name vault] [--port 47821] [--inbox _org/Inbox/_Tasks.md]
//   [--data TRO: the folder in ~/Library/Application Support and ~/Library/Caches] [--settings <file>]
//   [--reminders <the Mac app's tro-reminders helper>]
//   [--calendar <the Mac app's tro-calendar helper>]
//   [--keychain <the Mac app's tro-keychain helper, for GitHub tokens>]
//   [--app <the Mac app itself, which updates then replace; the download only>] [--id <its bundle id, by which other apps know it>]
//   [--models <folder with models that ship with the app>] [--no-suggest]
//   [--store: the App Store edition, with the shipped model only, nothing from Slack and no GitHub CLI]
//   [--with-parent: end when stdin closes, so the gateway never outlives the app that started it]
// TRO_SECRET is what every request then has to bring in the tro cookie (server/http.js).
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { Vault } from './vault.js';
import { createApi } from './api.js';
import { createServer } from './http.js';
import { ending, finish } from './finish.js';
import { findGh, ghCli } from './gh.js';
import { createGithub, GITHUB, openState } from './github.js';
import { keychainBridge } from './keychain.js';
import { loadChat, loadTransformers } from './local-model.js';
import { calendarBridge, createCalendar } from './calendar.js';
import { openMemory } from './memory.js';
import { createMeetings } from './meetings.js';
import { createHarvester, remindersBridge } from './reminders.js';
import { openSettings } from './settings.js';
import { slackWorkspaces } from './slack.js';
import { createSources, openOffers } from './sources.js';
import { createSuggester, MODELS } from './suggest.js';
import { createTitler } from './title.js';
import { ymd } from '../core/dates.js';
import { facets } from '../core/views.js';

const { values } = parseArgs({
  options: {
    vault: { type: 'string', default: process.env.OBSIDIAN_VAULT ?? `${homedir()}/vault` },
    'vault-name': { type: 'string' },
    port: { type: 'string', default: process.env.TRO_PORT ?? '47821' },
    inbox: { type: 'string', default: '_org/Inbox/_Tasks.md' },
    data: { type: 'string', default: 'TRO' },
    settings: { type: 'string' },
    reminders: { type: 'string' },
    calendar: { type: 'string' },
    keychain: { type: 'string' },
    app: { type: 'string' },
    id: { type: 'string' },
    models: { type: 'string' },
    'no-suggest': { type: 'boolean', default: false },
    store: { type: 'boolean', default: false },
    'with-parent': { type: 'boolean', default: false },
  },
});

const secret = process.env.TRO_SECRET || null;
delete process.env.TRO_SECRET;
const { store } = values;

const settingsFile = values.settings ?? join(homedir(), 'Library/Application Support', values.data, 'settings.json');
const settings = await openSettings(settingsFile);
// Start dates from today on make a waiting task ask again; the older ones came before Trotzdem did that.
if (!settings.get().waiting.since) await settings.set({ waiting: { since: ymd(new Date()) } }).catch((e) => console.error('settings:', e.message));
const root = resolve(values.vault);
const vault = new Vault(root, { folders: settings.get().areas });
vault.on('error', (e) => console.error('vault:', e.message));
vault.on('unread', (path, why) => console.error(`vault: ${path || root} ${why ? `can't be read (${why}), it is tried again` : 'can be read again'}`));
await vault.load();
vault.watch();

const vaultName = values['vault-name'] ?? basename(root);
// Label suggestions with the model the settings pick (in the gateway by default; models and
// vectors are kept in ~/Library/Caches/TRO). For the Ollama choice OLLAMA_HOST and TRO_EMBED_MODEL
// change the defaults; TRO_CHAT_MODEL adds a chat model in Ollama that picks the labels (none by default).
const caches = join(homedir(), 'Library/Caches', values.data);
const where = { cacheDir: join(caches, 'models'), bundled: values.models, remote: !store };
const suggester = values['no-suggest'] ? null : createSuggester({
  allTasks: () => vault.allTasks(),
  facets: () => facets(vault.tasks()),
  settings: () => settings.get().suggest,
  loadLocal: (spec, onProgress) => loadTransformers(spec, onProgress, where),
  cacheFile: (model) => join(caches, `embeddings-${basename(root)}-${model}.json`),
  ...(process.env.OLLAMA_HOST ? { base: process.env.OLLAMA_HOST.replace(/^(?!https?:)/, 'http://') } : {}),
  ...(process.env.TRO_EMBED_MODEL ? { ollamaModel: process.env.TRO_EMBED_MODEL } : {}),
  ...(process.env.TRO_CHAT_MODEL ? { chatModel: process.env.TRO_CHAT_MODEL } : {}),
});
suggester?.warm().catch((e) => console.error('suggestions:', e.message));
// The Reminders list that was confirmed in the settings goes to the inbox every minute (and when the full view opens).
const bridge = values.reminders ? remindersBridge(values.reminders) : null;
const reminders = bridge ? createHarvester({
  bridge,
  settings: () => settings.get().reminders,
  append: (lines) => vault.append(values.inbox, lines),
  today: () => ymd(new Date()),
  log: (line) => console.log(line),
  warn: (line) => console.error(line),
}) : null;
const harvest = () => reminders?.harvest('every minute').catch((e) => console.error('reminders:', e.message));
// GitHub (server/github.js), when the settings turn it on. TRO_GITHUB_API is a stand-in for tests, on this Mac only:
// tokens go nowhere else.
const gh = store ? null : findGh();
const standIn = process.env.TRO_GITHUB_API;
// What sources find becomes tasks (server/sources.js); the API below has the notes.
const sources = createSources({
  notes: () => api.notes,
  tasks: () => vault.tasks(),
  state: await openOffers(join(dirname(settingsFile), 'sources.json')),
  today: () => ymd(new Date()),
  log: (line) => console.log(line),
});
const github = createGithub({
  ...(/^http:\/\/127\.0\.0\.1:\d+\//.test(standIn ?? '') ? { api: standIn } : { api: GITHUB }),
  tasks: () => vault.tasks(),
  repos: () => vault.repos(),
  settings: () => settings.get().github,
  save: (patch) => settings.set({ github: patch }),
  state: await openState(join(dirname(settingsFile), 'github.json')),
  keychain: values.keychain ? keychainBridge(values.keychain) : null,
  cli: gh ? ghCli(gh) : null,
  sources,
  complete: () => vault.complete(),
  log: (line) => console.log(line),
  onChange: () => vault.emit('change', null),
});
// Whom one meets now (server/meetings.js), from the Mac's calendar when the settings turn it on.
const meetings = values.calendar ? createMeetings({
  calendar: createCalendar({ bridge: calendarBridge(values.calendar), settings: () => settings.get().meetings, log: (line) => console.error(line) }),
  settings: () => settings.get().meetings,
  onChange: () => vault.emit('change', null),
}) : null;
meetings?.start();
// Updates (server/update.js), which the App Store edition doesn't ship.
const updates = values.app && !store ? (await import('./update.js')).createUpdates({
  app: values.app,
  dir: join(caches, 'update'),
  settings: () => settings.get().updates,
  save: (patch) => settings.set({ updates: patch }),
  log: (line) => console.log(line),
  onChange: () => vault.emit('change', null),
}) : null;
// Download only, from here
// Plugins (server/plugins/), which need macOS's sandbox for themselves.
const plugins = store ? null : await (await import('./plugins/index.js')).createPlugins({
  dir: join(dirname(settingsFile), 'plugins'),
  answers: join(caches, 'plugin-suggestions.json'),
  github: github.file,
  keychain: values.keychain ? keychainBridge(values.keychain) : null,
  sources,
  tasks: () => vault.tasks(),
  complete: () => vault.complete(),
  ...(values.id ? { app: values.id } : {}),
  log: (line) => console.log(line),
  onChange: () => vault.emit('change', null),
});
// to here.
// Titles for tasks from Slack, by a chat model in the gateway, kept with the other models.
const titler = store ? null : createTitler({ load: (spec) => loadChat(spec, where) });
const api = createApi({
  vault, vaultName, inbox: values.inbox, suggester, settings, reminders, remindersBridge: bridge, titler, github, sources, meetings, updates,
  plugins, // download only
  memory: await openMemory(join(dirname(settingsFile), 'memory.json'), () => ymd(new Date())),
  slack: !store,
  slackWorkspaces: store ? null : slackWorkspaces,
  ...(values.models ? { builtin: ['e5-small'] } : {}),
  models: store ? ['e5-small'] : Object.keys(MODELS),
});
// The top 3 in Reminders (server/top3.js): in the same round, and right after they change here.
let lastTop3Error = null;
const syncTop3 = () => api.top3?.sync().then(({ done, error = null }) => {
  if (done) console.log(`reminders: ${done} of the top 3 done there`);
  if (error && error !== lastTop3Error) console.error('reminders, top 3:', error);
  lastTop3Error = error;
});
let top3Timer;
vault.on('change', () => {
  github.noticed();
  if (!api.top3?.changed()) return;
  clearTimeout(top3Timer);
  top3Timer = setTimeout(syncTop3, 300);
});
const round = () => {
  harvest();
  syncTop3();
  github.tick();
  updates?.tick();
  plugins?.tick(); // download only
};
setInterval(round, 60_000).unref();
round();
github.opened();
const server = createServer({ api, vault, secret });
server.on('listening', () => {
  console.log(`Trotzdem gateway on http://127.0.0.1:${server.address().port} (vault ${root}, ${vault.tasks().length} open TRO tasks)`);
});
// A port something else has: any free one; the line above says which.
server.once('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  server.listen(0, '127.0.0.1');
});
server.listen(Number(values.port), '127.0.0.1');

const stop = async () => {
  if (ending()) return;
  vault.close();
  meetings?.stop();
  server.close();
  await finish(() => vault.hurry());
  // exit waits for Node's threads, and one that reads a note macOS doesn't have may never come back.
  if (process.getActiveResourcesInfo().some((x) => /^(FSReq|GetAddrInfo)/.test(x))) process.kill(process.pid, 'SIGKILL');
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
if (values['with-parent']) {
  process.stdin.on('end', stop).resume();
  // Nobody reads along any more when the app is gone, and the rest still has to be finished.
  for (const out of [process.stdout, process.stderr]) out.on('error', () => {});
}
