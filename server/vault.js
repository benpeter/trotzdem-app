// The vault on disk: an index of task files kept fresh by a watcher, and line edits that
// check the line is still what the caller saw before writing.
import { EventEmitter } from 'node:events';
import { existsSync, watch } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseFile } from '../core/file.js';
import { mergeRepos, reposIn } from '../core/mentions.js';
import { isTroTask, statusTypesFromSettings, DEFAULT_STATUS_TYPES } from '../core/rules.js';

const CHECKBOX_RE = /^[\s>]*(?:[-*+]|\d+[.)]) +\[.\]/mu;
// How long a note must stay shorter, or empty or gone, before that counts (settled), in ms.
const PAUSES = { shorter: 300, gone: 2000 };
const hidden = (path) => path.split('/').some((p) => p.startsWith('.'));

async function* walk(root, dir = root) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(root, p);
    else if (e.isFile() && e.name.endsWith('.md')) yield relative(root, p).split(sep).join('/');
  }
}

export async function scanVault(root) {
  const paths = [];
  for await (const path of walk(root)) paths.push(path);
  return Promise.all(paths.map(async (path) => parseFile(path, await readFile(join(root, path), 'utf8'))));
}

// Lines with their own terminators, so untouched lines are written back byte for byte.
const splitLines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const content = (piece) => piece.replace(/\r?\n$/, '');
const eolOf = (piece, fallback) => piece.match(/\r?\n$/)?.[0] ?? fallback;

function conflict(message) {
  return Object.assign(new Error(message), { code: 'CONFLICT' });
}

function locate(pieces, index, lines) {
  const at = (i) => lines.every((l, k) => pieces[i + k] !== undefined && content(pieces[i + k]) === l);
  if (at(index)) return index;
  const hits = pieces.map((_, i) => i).filter(at);
  if (hits.length !== 1) throw conflict('The task changed since it was shown; refreshed.');
  return hits[0];
}

// Where lines that went come back: between the lines they were between, wherever those are by now, else next to one of
// them, else at the same line.
function placeOf(pieces, { line, around }) {
  if (!around) return line;
  const at = (i) => (i < 0 || i >= pieces.length ? null : content(pieces[i]));
  const spots = pieces.map((_, i) => i).concat(pieces.length);
  for (const fits of [(i) => at(i - 1) === around[0] && at(i) === around[1], (i) => around[0] !== null && at(i - 1) === around[0], (i) => around[1] !== null && at(i) === around[1]]) {
    if (line <= pieces.length && fits(line)) return line;
    const hits = spots.filter(fits);
    if (hits.length === 1) return hits[0];
  }
  return Math.min(line, pieces.length);
}

export class Vault extends EventEmitter {
  constructor(root, { rescanMs = 60_000, folders = {}, pauses = PAUSES } = {}) {
    super();
    this.root = root;
    this.folders = folders;
    this.rescanMs = rescanMs;
    this.pauses = pauses;
    this.looking = new Map();
    this.mtimes = new Map();
    this.files = new Map();
    this.texts = new Map();
    this.named = new Map();
    this.known = null;
    this.statusTypes = DEFAULT_STATUS_TYPES;
    this.recurrence = {};
    this.queue = Promise.resolve();
    this.timers = new Map();
    this.cache = null;
    this.all = null;
  }

  // Null for a plain folder; else whether Obsidian can open a note at a line, or only the note.
  obsidian() {
    if (!existsSync(join(this.root, '.obsidian'))) return null;
    return existsSync(join(this.root, '.obsidian/plugins/obsidian-advanced-uri')) ? 'line' : 'note';
  }

  async load() {
    let settings = {};
    try {
      settings = JSON.parse(await readFile(join(this.root, '.obsidian/plugins/obsidian-tasks-plugin/data.json'), 'utf8'));
    } catch {
      // not an Obsidian vault with the Tasks plugin: its defaults
    }
    this.statusTypes = statusTypesFromSettings(settings.statusSettings);
    // How repeating tasks are written (core/recurrence.js), where the Tasks plugin sets it.
    this.recurrence = Object.fromEntries(['setCreatedDate', 'recurrenceOnNextLine', 'removeScheduledDateOnRecurrence']
      .filter((k) => typeof settings[k] === 'boolean').map((k) => [k, settings[k]]));
    const paths = [];
    for await (const path of walk(this.root)) paths.push(path);
    await Promise.all(paths.map((p) => this.refresh(p, { quiet: true })));
  }

  tasks() {
    this.cache ??= this.allTasks().filter((t) => isTroTask(t, this.statusTypes));
    return this.cache;
  }

  // The folders that name an area (core/rules.js), from the settings.
  setFolders(folders) {
    this.folders = folders;
    for (const [path, text] of this.texts) this.files.set(path, parseFile(path, text, folders, this.statusTypes));
    this.cache = null;
    this.all = null;
    this.emit('change', null);
  }

  // Every task of every file, done and cancelled ones too.
  allTasks() {
    this.all ??= [...this.files.keys()].sort().flatMap((p) => this.files.get(p).tasks);
    return this.all;
  }

  // Any checkbox at all, in a note that is not tracked as well.
  hasTasks() {
    return this.allTasks().length > 0 || [...this.texts.values()].some((text) => CHECKBOX_RE.test(text));
  }

  // The repositories on GitHub that the notes name in full (core/mentions.js).
  repos() {
    for (const [path, text] of this.texts) if (!this.named.has(path)) this.named.set(path, reposIn(text));
    this.known ??= mergeRepos([...this.named.values()]);
    return this.known;
  }

  // The file as it is right now; text and mtime are null when there is none.
  async look(path) {
    try {
      const file = join(this.root, path);
      const { mtimeMs } = await stat(file);
      return { text: await readFile(file, 'utf8'), mtime: mtimeMs };
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      return { text: null, mtime: null };
    }
  }

  // Less than the last time: gone, shorter, or with fewer tasks.
  less(path, text) {
    const known = this.texts.get(path);
    if (known === undefined || text === known) return false;
    return text === null || text.length < known.length || parseFile(path, text, this.folders, this.statusTypes).tasks.length < this.files.get(path).tasks.length;
  }

  // The file once it is all there. Another app that saves a note empties it first, and a sync may take it away for a moment,
  // so less than the last time counts only when it stays that way. A note that is in another place by now has moved.
  async settled(path) {
    let seen = await this.look(path);
    let since = Date.now();
    const moved = () => seen.text === null && [...this.texts].some(([p, text]) => p !== path && text === this.texts.get(path));
    while (this.less(path, seen.text) && !moved()) {
      const left = since + (seen.text?.trim() ? this.pauses.shorter : this.pauses.gone) - Date.now();
      if (left <= 0) break;
      await sleep(Math.min(left, 100));
      const next = await this.look(path);
      if (next.text !== seen.text) since = Date.now();
      seen = next;
    }
    return seen;
  }

  // One look at a note after the other, so an older one never comes last.
  refresh(path, options) {
    const mine = (this.looking.get(path) ?? Promise.resolve()).catch(() => {}).then(async () => {
      let known;
      let seen;
      do {
        known = this.texts.get(path);
        seen = await this.settled(path);
      } while (this.texts.get(path) !== known); // written here meanwhile
      this.take(path, seen, options);
    }).finally(() => { if (this.looking.get(path) === mine) this.looking.delete(path); });
    this.looking.set(path, mine);
    return mine;
  }

  take(path, { text, mtime }, { quiet = false } = {}) {
    if (text === null) this.mtimes.delete(path);
    else this.mtimes.set(path, mtime);
    if (text === (this.texts.get(path) ?? null)) return;
    this.named.delete(path);
    this.known = null;
    if (text === null) {
      this.files.delete(path);
      this.texts.delete(path);
    } else {
      this.files.set(path, parseFile(path, text, this.folders, this.statusTypes));
      this.texts.set(path, text);
    }
    this.cache = null;
    this.all = null;
    if (!quiet) this.emit('change', path);
  }

  // Safety net for file events FSEvents drops (e.g. right after the watch starts).
  async rescan() {
    const seen = new Set();
    const looks = [];
    for await (const path of walk(this.root)) {
      seen.add(path);
      const mtime = await stat(join(this.root, path)).then((s) => s.mtimeMs, () => null);
      if (mtime !== this.mtimes.get(path)) looks.push(this.refresh(path));
    }
    for (const path of this.files.keys()) if (!seen.has(path)) looks.push(this.refresh(path));
    await Promise.all(looks);
  }

  watch() {
    const rescan = () => this.rescan().catch((e) => this.emit('error', e));
    this.rescanTimers = [setTimeout(rescan, 1000), setInterval(rescan, this.rescanMs)];
    this.rescanTimers.forEach((t) => t.unref());
    this.watcher = watch(this.root, { recursive: true }, (_, name) => {
      if (!name) return;
      const path = name.split(sep).join('/');
      if (!path.endsWith('.md') || hidden(path)) return;
      clearTimeout(this.timers.get(path));
      this.timers.set(path, setTimeout(() => {
        this.timers.delete(path);
        this.refresh(path).catch((e) => this.emit('error', e));
      }, 60));
    });
  }

  close() {
    this.watcher?.close();
    for (const t of this.rescanTimers ?? []) clearInterval(t);
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  // Serialize read-modify-write cycles.
  run(fn) {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  async write(path, pieces) {
    const file = join(this.root, path);
    await mkdir(dirname(file), { recursive: true });
    const text = pieces.join('');
    await writeFile(file, text);
    // What was written here counts at once.
    const seen = await this.look(path);
    if (seen.text === text) this.take(path, seen);
    else await this.refresh(path);
  }

  // For a write: never what another app has only half saved.
  async read(path) {
    return (await this.settled(path)).text ?? '';
  }

  // fn(line, {path}) returns the new line, or several lines, or none.
  edit(id, raw, fn) {
    return this.run(async () => {
      const cut = id.lastIndexOf(':');
      const path = id.slice(0, cut);
      const pieces = splitLines(await this.read(path));
      const i = locate(pieces, Number(id.slice(cut + 1)), [raw]);
      const out = await fn(raw, { path });
      const after = Array.isArray(out) ? out : [out];
      const eol = eolOf(pieces[i], '');
      const lineEol = eolOf(pieces[i], eolOf(pieces[0], '\n'));
      pieces.splice(i, 1, ...after.map((l, k) => l + (k === after.length - 1 ? eol : lineEol)));
      await this.write(path, pieces);
      return { path, line: i, before: [raw], after };
    });
  }

  // Swap a block of lines that must still read `before` (else CONFLICT) for `after`.
  replace(path, line, before, after) {
    return this.run(async () => {
      const pieces = splitLines(await this.read(path));
      const i = locate(pieces, line, before);
      const eol = eolOf(pieces[i + before.length - 1], '');
      const lineEol = eolOf(pieces[i], eolOf(pieces[0], '\n'));
      pieces.splice(i, before.length, ...after.map((l, k) => l + (k === after.length - 1 ? eol : lineEol)));
      await this.write(path, pieces);
      // Lines that go leave nothing to find their place by but the ones around them.
      const gone = after.length ? {} : { eol, around: [pieces[i - 1], pieces[i]].map((p) => (p === undefined ? null : content(p))) };
      return { path, line: i, before, after, ...gone };
    });
  }

  append(path, lines) {
    const after = Array.isArray(lines) ? lines : [lines];
    return this.run(async () => {
      const pieces = splitLines(await this.read(path));
      const last = pieces.length - 1;
      if (last >= 0 && !/\n$/.test(pieces[last])) pieces[last] += eolOf(pieces[0], '\n');
      const eol = pieces.length ? eolOf(pieces[0], '\n') : '\n';
      const line = pieces.length;
      pieces.push(...after.map((l) => l + eol));
      await this.write(path, pieces);
      return { path, line, before: [], after };
    });
  }

  // The file text as last read, or null when there is no such file.
  text(path) {
    return this.texts.get(path) ?? null;
  }

  undo(patches) {
    return this.run(async () => {
      for (const p of [...patches].reverse()) {
        const pieces = splitLines(await this.read(p.path));
        const i = p.after.length ? locate(pieces, p.line, p.after) : placeOf(pieces, p);
        const last = pieces[i + p.after.length - 1];
        const eol = eolOf(last ?? pieces[0] ?? '', '\n');
        const endEol = p.after.length ? eolOf(last, '') : i === pieces.length ? p.eol ?? eol : eol;
        if (!p.after.length && i === pieces.length && i && !/\n$/.test(last)) pieces[i - 1] += eol;
        pieces.splice(i, p.after.length, ...p.before.map((l, k) => l + (k === p.before.length - 1 ? endEol : eol)));
        await this.write(p.path, pieces);
      }
    });
  }
}
