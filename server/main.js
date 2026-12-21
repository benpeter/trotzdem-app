#!/usr/bin/env node
// Trotzdem gateway: owns the vault on this Mac and serves the API and web UI on loopback.
// node server/main.js [--vault ~/vault] [--vault-name vault] [--port 47821] [--inbox _org/Inbox/_Tasks.md]
//   [--settings ~/Library/Application\ Support/TRO/settings.json] [--reminders <the Mac app's tro-reminders helper>]
import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { Vault } from './vault.js';
import { createApi } from './api.js';
import { createServer } from './http.js';
import { loadChat, loadTransformers } from './local-model.js';
import { createHarvester, remindersBridge } from './reminders.js';
import { openSettings } from './settings.js';
import { slackWorkspaces } from './slack.js';
import { createSuggester } from './suggest.js';
import { createTitler } from './title.js';
import { ymd } from '../core/dates.js';
import { facets } from '../core/views.js';

const { values } = parseArgs({
  options: {
    vault: { type: 'string', default: process.env.OBSIDIAN_VAULT ?? `${homedir()}/vault` },
    'vault-name': { type: 'string' },
    port: { type: 'string', default: process.env.TRO_PORT ?? '47821' },
    inbox: { type: 'string', default: '_org/Inbox/_Tasks.md' },
    settings: { type: 'string', default: join(homedir(), 'Library/Application Support/TRO/settings.json') },
    reminders: { type: 'string' },
  },
});

const root = resolve(values.vault);
const vault = new Vault(root);
await vault.load();
vault.watch();
vault.on('error', (e) => console.error('vault:', e.message));

const vaultName = values['vault-name'] ?? basename(root);
// Label suggestions with the model the settings pick (in the gateway by default; models and
// vectors are kept in ~/Library/Caches/TRO). For the Ollama choice OLLAMA_HOST and TRO_EMBED_MODEL
// change the defaults; TRO_CHAT_MODEL adds a chat model in Ollama that picks the labels (none by default).
const settings = await openSettings(values.settings);
const caches = join(homedir(), 'Library/Caches/TRO');
const suggester = createSuggester({
  allTasks: () => vault.allTasks(),
  facets: () => facets(vault.tasks()),
  settings: () => settings.get().suggest,
  loadLocal: (spec, onProgress) => loadTransformers(spec, onProgress, { cacheDir: join(caches, 'models') }),
  cacheFile: (model) => join(caches, `embeddings-${basename(root)}-${model}.json`),
  ...(process.env.OLLAMA_HOST ? { base: process.env.OLLAMA_HOST.replace(/^(?!https?:)/, 'http://') } : {}),
  ...(process.env.TRO_EMBED_MODEL ? { ollamaModel: process.env.TRO_EMBED_MODEL } : {}),
  ...(process.env.TRO_CHAT_MODEL ? { chatModel: process.env.TRO_CHAT_MODEL } : {}),
});
suggester.warm().catch((e) => console.error('suggestions:', e.message));
// The Reminders list the settings name goes to the inbox every minute (and when the full view opens).
const reminders = values.reminders ? createHarvester({
  bridge: remindersBridge(values.reminders),
  settings: () => settings.get().reminders,
  append: (lines) => vault.append(values.inbox, lines),
  today: () => ymd(new Date()),
}) : null;
let lastError = null;
const harvest = () => reminders?.harvest().then(({ added, skipped, error = null }) => {
  if (added) console.log(`reminders: ${added} to the inbox${skipped ? `, ${skipped} repeating left` : ''}`);
  if (error && error !== lastError) console.error('reminders:', error);
  lastError = error;
}, (e) => console.error('reminders:', e.message));
setInterval(harvest, 60_000).unref();
harvest();
// Titles for tasks from Slack, by a chat model in the gateway, kept with the other models.
const titler = createTitler({ load: (spec) => loadChat(spec, { cacheDir: join(caches, 'models') }) });
const api = createApi({
  vault, vaultName, inbox: values.inbox, suggester, settings, reminders, titler, slackWorkspaces,
});
const server = createServer({ api, vault });
server.listen(Number(values.port), '127.0.0.1', () => {
  console.log(`Trotzdem gateway on http://127.0.0.1:${server.address().port} (vault ${root}, ${vault.tasks().length} open TRO tasks)`);
});

const stop = () => {
  vault.close();
  server.closeAllConnections();
  server.close(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
