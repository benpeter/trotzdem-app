// Plugins: sources of tasks from repositories on GitHub (the download only). One is installed at a fixed commit after a yes to what it may
// do, and an update needs a yes of its own. It runs in a sandbox (run.js), asks its servers through Trotzdem (broker.js, signin.js) and
// only says what is new and what is over; the tasks are written by server/sources.js.
//
// What its file exports, each async and with { request, settings, allowed: { top3, pins }, now }:
//   news()             { items: [{ id, url, name, title, lead, at, set }] }: all that wants something from the person right now
//   state({ ids })     { gone: [{ id, word }] }: which of these, not in the news any more, are over, and why
//   options({ name })  [{ value, label }]: what a setting can offer that only the plugin knows
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { encodeParens } from '../../core/links.js';
import { githubText } from '../../core/mentions.js';
import { createBroker } from './broker.js';
import { FILE, broken, clean, fieldsOf, newRights, readManifest, refuse, rightsOf, rowOf, valueOf } from './manifest.js';
import { runPlugin } from './run.js';
import { createSignIn } from './signin.js';

const MINUTE = 60_000;
const EVERY = 5;
const AWAY = 60;
const SLACK = 5000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// The page looks for new versions when it opens, unless that was just done.
const JUST = 5 * MINUTE;
const MANIFEST = 128 * 1024;
const CODE = 1024 * 1024;
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[\w.-]{1,100}$/;
const NEWER = 'A newer version was published while you were deciding. Try again to review the latest one.';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// !1 to !5, as the notes keep them.
const PRIORITY = { 1: '0', 2: '1', 3: '2', 4: '4', 5: '5' };
const hash = (text) => createHash('sha256').update(text).digest('hex');

// github: (path, { accept, most }) => text, or null when nobody may read it (server/github.js); tasks: () => the open ones;
// run, insecure: for tests.
export async function createPlugins({ dir, github, keychain = null, sources, tasks, now = Date.now, log = () => {}, onChange = () => {}, run = runPlugin, insecure = false }) {
  const file = join(dir, 'plugins.json');
  const hostOk = insecure ? (h) => /^127\.0\.0\.1:\d+$/.test(h) : undefined;
  const kept = { plugins: {} };
  try { Object.assign(kept, JSON.parse(await readFile(file, 'utf8'))); } catch { /* none yet */ }
  const live = new Map();   // id: { signIn, tried, fails, running, error, looking, lookError, found }
  let pending = null;       // what was looked at and waits for a yes
  let away = false;

  let last = Promise.resolve();
  const save = () => {
    last = last.catch(() => {}).then(async () => {
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.new`, JSON.stringify(kept), { mode: 0o600 });
      await rename(`${file}.new`, file);
    });
    return last;
  };

  const urlKey = (url) => (URL.canParse(url) ? encodeParens(new URL(url).href) : null);
  const keysOf = (t) => githubText(t).web.map((w) => urlKey(w.url)).filter(Boolean);
  const source = (id) => `plugin:${id}`;
  const the = (id) => kept.plugins[id] ?? refuse('This plugin isn’t here any more.');

  function wake(id) {
    const { manifest } = kept.plugins[id];
    live.get(id)?.signIn.cancel();
    live.set(id, {
      tried: -Infinity, fails: 0, running: null, error: null, looking: null, lookError: null,
      signIn: createSignIn({ id, manifest, keychain, now, insecure, log, onChange: () => { check(id).catch(() => {}); onChange(); } }),
    });
    sources.add(source(id), keysOf);
  }
  for (const id of Object.keys(kept.plugins)) wake(id);

  const settingsOf = (p) => Object.fromEntries(fieldsOf(p.manifest).map((f) => [f.key, valueOf(f, p.settings[f.key]) ?? f.default]));
  const allowedOf = (p) => ({ top3: p.manifest.touches.includes('top3') && p.allowed.top3 === true, pins: p.manifest.touches.includes('pins') && p.allowed.pins === true });

  async function call(id, name, more = {}) {
    const p = the(id);
    const { manifest } = p;
    const code = await readFile(join(dir, `${id}.js`), 'utf8').catch(() => '');
    if (hash(code) !== p.sha256) throw new Error('Something outside Trotzdem changed this plugin’s file on your Mac, so it won’t run. Remove it and add it again.');
    const { signIn } = live.get(id);
    const request = createBroker({ hosts: manifest.hosts, auth: (url, o) => signIn.headers(url, o), insecure });
    return run({ code, call: name, request, context: { settings: settingsOf(p), allowed: allowedOf(p), now: new Date(now()).toISOString(), ...more } });
  }

  // An item as Trotzdem takes it: the words cleaned, and only what the manifest says it sets. Null for one that has no id or address.
  function itemOf(p, x) {
    const id = clean(x?.id, 300);
    const key = typeof x?.url === 'string' && /^https:\/\/\S+$/.test(x.url) ? urlKey(x.url) : null;
    const title = clean(x?.title, 500);
    if (!id || !key || !title) return null;
    const plain = (s, most) => clean(s, most).replace(/[[\]<>#`*_|\\]/g, '');
    const { sets } = p.manifest;
    const may = allowedOf(p);
    const said = x.set ?? {};
    const row = rowOf(Object.fromEntries(['project', 'area', 'tags', 'person', 'priority'].filter((k) => sets.includes(k)).map((k) => [k, said[k]]))) ?? {};
    const set = { ...row, ...(row.priority && { priority: PRIORITY[row.priority] }) };
    for (const k of ['due', 'start']) if (sets.includes(k) && DAY_RE.test(said[k] ?? '')) set[k] = said[k];
    if (sets.includes('waiting') && said.waiting === true) set.waiting = true;
    if (may.top3 && said.top3 === true) set.top3 = true;
    if (may.pins && said.pin === true) set.pin = true;
    const at = Date.parse(x.at ?? '');
    return { id, kind: null, key, url: key, name: plain(x.name, 40) || new URL(key).host, title, lead: plain(x.lead, 40) || null, at: Number.isNaN(at) ? null : at, set };
  }

  const optionsIn = (list) => (Array.isArray(list) ? list.slice(0, 1000) : []).map((o) => ({ value: clean(o?.value ?? o, 200), label: clean(o?.label ?? o?.value ?? o, 100) })).filter((o) => o.value && o.label);

  async function round(id) {
    const p = the(id);
    const l = live.get(id);
    l.tried = now();
    if (!(await l.signIn.ready())) { l.error = null; return; }
    const answer = await call(id, 'news');
    if (!Array.isArray(answer?.items)) throw new Error('Trotzdem couldn’t understand the plugin’s response. It will try again automatically.');
    const items = [...new Map(answer.items.slice(0, 500).map((x) => itemOf(p, x)).filter(Boolean).map((x) => [x.id, x])).values()];
    // What was there before it was turned on makes no task by itself.
    if (p.first) {
      const old = items.filter((x) => x.at === null || x.at < p.since);
      await sources.skip(source(id), old.map((x) => x.id));
      p.skipped = old.map((x) => x.id);
      p.first = false;
    }
    p.skipped = p.skipped.filter((x) => items.some((i) => i.id === x));
    const there = new Set(items.map((x) => x.id));
    const left = sources.live(source(id)).map((x) => x.id).filter((x) => !there.has(x));
    const over = left.length ? await call(id, 'state', { ids: left }) : null;
    const gone = (Array.isArray(over?.gone) ? over.gone : []).filter((g) => left.includes(g?.id)).map((g) => ({ id: g.id, word: clean(g.word, 60) || 'over' }));
    // It may have been removed or turned off meanwhile.
    if (kept.plugins[id] !== p || !p.enabled) return;
    await sources.take(source(id), { items, gone });
    const names = [...new Set(fieldsOf(p.manifest).map((f) => f.options?.name).filter(Boolean))];
    for (const name of names) p.options[name] = optionsIn(await call(id, 'options', { name }));
    p.checked = new Date(now()).toISOString();
    l.fails = 0;
    l.error = null;
  }

  function check(id) {
    const l = live.get(id);
    if (!l || !kept.plugins[id]?.enabled) return Promise.resolve();
    l.running ??= round(id).catch((e) => {
      l.fails += 1;
      l.error = clean(e.message, 400) || 'It failed.';
      log(`${source(id)}: ${l.error}`);
    }).finally(async () => {
      l.running = null;
      if (kept.plugins[id]) await save().catch((e) => log(`plugins: ${e.message}`));
      onChange();
    });
    return l.running;
  }

  // What a repository holds at its newest commit, or null when that is one of `known`.
  async function fetchRepo(repo, known = []) {
    if (!REPO_RE.test(repo) || repo.split('/').some((x) => /^\.+$/.test(x))) refuse('Enter a GitHub address in the form owner/name, such as acme/desk-plugin.');
    const commit = (await github(`/repos/${repo}/commits/HEAD`, { accept: 'application/vnd.github.sha', most: 200 }))?.trim();
    if (!/^[0-9a-f]{40}$/.test(commit ?? '')) refuse(`Trotzdem couldn’t find ${repo} on GitHub, or none of your GitHub accounts in Trotzdem can see it.`);
    if (known.includes(commit)) return null;
    const get = (path, most) => github(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${commit}`, { accept: 'application/vnd.github.raw+json', most });
    const manifest = readManifest(await get(FILE, MANIFEST) ?? refuse(`${repo} is on GitHub, but it isn’t a Trotzdem plugin.`), { hostOk });
    const code = await get(manifest.main, CODE) ?? broken(`${manifest.main} is missing`);
    return { repo, commit, manifest, code };
  }

  async function put({ repo, commit, manifest, code }, more) {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${manifest.id}.js`), code, { mode: 0o600 });
    kept.plugins[manifest.id] = { ...more, repo, commit, manifest, sha256: hash(code), latest: null };
    await save();
    wake(manifest.id);
  }

  // looked: when a look was finished; missed: when one failed after that, so the next is in an hour.
  async function lookOnce(id, p, l) {
    try {
      const found = await fetchRepo(p.repo, p.latest ? [l.found?.commit] : [p.commit]);
      if (found && found.manifest.id !== id) refuse('A different plugin is now at that GitHub address. Remove this one and add it again.');
      if (kept.plugins[id] !== p) return;
      if (found && hash(found.code) === p.sha256 && JSON.stringify(found.manifest) === JSON.stringify(p.manifest)) Object.assign(p, { commit: found.commit, latest: null });
      else if (found) {
        p.latest = { commit: found.commit, version: found.manifest.version, changes: newRights(p.manifest, found.manifest), says: found.manifest.changes ?? [] };
        l.found = found;
      }
      Object.assign(p, { looked: now(), missed: null });
      l.lookError = null;
    } catch (e) {
      p.missed = now();
      l.lookError = clean(e.message, 400);
      throw e;
    } finally { if (kept.plugins[id] === p) await save(); }
  }
  function lookForUpdate(id) {
    const [p, l] = [the(id), live.get(id)];
    l.looking ??= lookOnce(id, p, l).finally(() => { l.looking = null; onChange(); });
    onChange();
    return l.looking;
  }
  // As lookForUpdate, for when nobody waits for it; the row says what went wrong.
  const looks = (id) => lookForUpdate(id).catch((e) => log(`${source(id)}: ${e.message}`));
  const lastLook = (p) => Math.max(p.looked, p.missed ?? 0);

  const steps = {
    // { repo }: what it is and may do, before anything of it is kept or run.
    async look({ repo }) {
      const found = await fetchRepo(clean(repo, 200).replace(/^https:\/\/github\.com\//, '').replace(/(?:\.git)?\/?$/, ''));
      if (kept.plugins[found.manifest.id]) refuse(`${kept.plugins[found.manifest.id].manifest.name} is already added.`);
      pending = found;
    },
    no() { pending = null; },
    // { commit }: yes to exactly what was shown.
    async install({ commit }) {
      if (!pending || pending.commit !== commit) refuse(NEWER);
      const found = pending;
      pending = null;
      await put(found, { enabled: true, allowed: {}, settings: {}, options: {}, skipped: [], first: true, since: now(), looked: now(), checked: null });
      check(found.manifest.id);
    },
    async lookForUpdate({ id }) { await looks(id); },
    // The page is there.
    opened() { for (const [id, p] of Object.entries(kept.plugins)) if (now() - lastLook(p) >= JUST) looks(id); },
    // Not this version; the settings still offer it.
    async later({ id, commit }) {
      const p = the(id);
      if (p.latest?.commit !== commit) return;
      p.hidden = p.latest.version;
      await save();
    },
    async update({ id, commit }) {
      const p = the(id);
      if (live.get(id).found?.commit !== commit) await lookForUpdate(id);
      const { found } = live.get(id);
      if (found?.commit !== commit) refuse(NEWER);
      const { signIn, touches } = p.manifest;
      // Another way to sign in, or at another server: the old secret is not for that.
      if (JSON.stringify(signIn) !== JSON.stringify(found.manifest.signIn)) await live.get(id).signIn.forget();
      await put(found, { ...p, allowed: Object.fromEntries(Object.entries(p.allowed).filter(([k]) => touches.includes(k) && found.manifest.touches.includes(k))) });
      check(id);
    },
    // { enabled, allowed: { top3, pins }, settings: { <key>: value }, row: { key, of, value } }, any of them.
    async set({ id, enabled, allowed = {}, settings = {}, row = null }) {
      const p = the(id);
      const fields = fieldsOf(p.manifest);
      const change = { ...settings };
      if (row) {
        const f = fields.find((x) => x.key === row.key && x.type === 'table') ?? refuse('There is no such table');
        change[f.key] = { ...settingsOf(p)[f.key], [row.of]: row.value ?? {} };
      }
      const next = {};
      for (const [k, v] of Object.entries(change)) {
        const f = fields.find((x) => x.key === k) ?? refuse(`There is no setting ${clean(k, 40)}`);
        next[k] = valueOf(f, v);
        if (next[k] === undefined) refuse(`What you entered isn’t allowed for “${f.label}”.`);
      }
      for (const [k, v] of Object.entries(allowed)) if (!p.manifest.touches.includes(k) || typeof v !== 'boolean') refuse('It doesn’t ask for that');
      if (enabled !== undefined && typeof enabled !== 'boolean') refuse('enabled must be true or false');
      Object.assign(p.settings, next);
      Object.assign(p.allowed, allowed);
      if (enabled !== undefined && enabled !== p.enabled) Object.assign(p, { enabled, ...(enabled && { first: true, since: now() }) });
      await save();
      // Asked again once the running round is over, with the new settings.
      if (enabled !== false) Promise.resolve(live.get(id).running).then(() => check(id));
    },
    async check({ id }) {
      the(id);
      await live.get(id).running;
      await check(id);
    },
    // What was there before it was turned on, too.
    async all({ id }) {
      const p = the(id);
      await live.get(id).running;
      await sources.again(source(id), p.skipped);
      p.skipped = [];
      await check(id);
    },
    async signIn({ id }) { the(id); return { open: await live.get(id).signIn.start() }; },
    async token({ id, token }) { the(id); await live.get(id).signIn.paste(token); check(id); },
    async signOut({ id }) { the(id); await live.get(id).signIn.forget(); },
    // { tasks: 'keep' or 'take' }: those nobody touched.
    async remove({ id, tasks: what }) {
      const p = the(id);
      if (!['keep', 'take'].includes(what)) refuse('tasks must be keep or take');
      p.enabled = false;
      await live.get(id).running;
      // First, so that a locked keychain leaves all as it is.
      await live.get(id).signIn.forget();
      const taken = what === 'take' ? await sources.release(source(id), `${p.manifest.name} was removed`) : 0;
      await sources.forget(source(id));
      delete kept.plugins[id];
      live.delete(id);
      await rm(join(dir, `${id}.js`), { force: true });
      await save();
      return { taken };
    },
  };

  return {
    check,
    async step({ step, ...body } = {}) {
      if (!Object.hasOwn(steps, step)) refuse(`step must be one of ${Object.keys(steps).join(', ')}`);
      try {
        return await steps[step](body) ?? {};
      } finally { onChange(); }
    },
    async info() {
      const list = [];
      for (const [id, p] of Object.entries(kept.plugins)) {
        const l = live.get(id);
        const signed = await l.signIn.ready().catch(() => false);
        const { waiting, error } = l.signIn.state();
        list.push({
          id, name: p.manifest.name, version: p.manifest.version, about: p.manifest.about, repo: p.repo, commit: p.commit, enabled: p.enabled, rights: rightsOf(p.manifest).map((r) => r.text),
          signIn: { type: p.manifest.signIn.type, page: p.manifest.signIn.page ?? null, note: p.manifest.signIn.note ?? null, ready: signed, waiting, error },
          touches: p.manifest.touches, allowed: allowedOf(p), pages: p.manifest.settings, settings: settingsOf(p), options: p.options, error: l.error, running: Boolean(l.running), checked: p.checked,
          skipped: p.skipped.length, untouched: await sources.release(source(id), '', { count: true }),
          update: p.latest, looked: new Date(p.looked).toISOString(), looking: Boolean(l.looking), lookError: l.lookError,
        });
      }
      return { list, pending: pending && { id: pending.manifest.id, repo: pending.repo, commit: pending.commit, name: pending.manifest.name, version: pending.manifest.version, about: pending.manifest.about, rights: rightsOf(pending.manifest).map((r) => r.text) } };
    },
    on: () => Object.values(kept.plugins).some((p) => p.enabled),
    // The line over the list: { state: 'plugin', id, name, next: its version, commit, says: whether it says what is new }, or null.
    line() {
      const [id, p] = Object.entries(kept.plugins).find(([, x]) => x.enabled && x.latest && ![x.manifest.version, x.hidden].includes(x.latest.version)) ?? [];
      return id ? { state: 'plugin', id, name: p.manifest.name, next: p.latest.version, commit: p.latest.commit, says: Boolean(p.latest.says?.length) } : null;
    },
    presence(gone) { away = gone; },
    // Once a minute.
    async tick() {
      for (const [id, p] of Object.entries(kept.plugins)) {
        const l = live.get(id);
        if (!p.enabled) continue;
        const pause = Math.max(away ? AWAY : EVERY, Math.min(EVERY * 2 ** l.fails, 60)) * MINUTE;
        if (now() - l.tried >= pause - SLACK) await check(id);
        if (kept.plugins[id] === p && now() - p.looked >= DAY && now() - lastLook(p) >= HOUR - SLACK) await looks(id);
      }
    },
    idle: async () => { for (const l of live.values()) { await l.running; await l.looking?.catch(() => {}); } await last; },
  };
}
