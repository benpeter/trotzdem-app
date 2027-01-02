// Plugins: sources of tasks from repositories on GitHub (the download only). One is installed at a fixed commit after a yes to what it may
// do, and an update needs a yes of its own. It runs in a sandbox (run.js), asks its servers through Trotzdem (broker.js, signin.js) and
// only says what is new and what is over; the tasks are written by server/sources.js. Or it writes the titles of tasks from Slack, or suggests labels.
//
// What its file exports, each async and with { request, ask, settings, allowed: { top3, pins }, now }:
//   news()             { items: [{ id, url, name, title, lead, at, set }] }: all that wants something from the person right now
//   state({ ids })     { gone: [{ id, word }] }: which of these, not in the news any more, are over, and why
//   options({ name })  [{ value, label }]: what a setting can offer that only the plugin knows
//   title({ user, where, messages, prompt })   a title for a task from Slack, as text
//   suggest({ prompt })   the labels for a task: { area, project, tags, waiting }, or text with that as JSON
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { encodeParens } from '../../core/links.js';
import { ymd } from '../../core/dates.js';
import { githubText } from '../../core/mentions.js';
import { whole } from '../finish.js';
import { openAnswers } from './answers.js';
import { createBroker } from './broker.js';
import { FILE, broken, clean, doesOf, fieldsOf, newRights, readManifest, refuse, rightsOf, rowOf, valueOf } from './manifest.js';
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
// A title is waited for this long, then the model on this Mac writes it (server/title.js).
const TITLE = 10_000;
// What a plugin may ask an app, per title and in size.
const QUESTIONS = 5;
const QUESTION = 256 * 1024;
// Suggestions leave room for titles in what an app allows, such as 20 a minute and 500 a day.
const LABELS_DAY = 300;
const LABELS_MINUTE = 15;
const ASKS = ['model', 'system', 'messages', 'max_output_tokens'];
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[\w.-]{1,100}$/;
const NEWER = 'A newer version has come out since you looked. Look again to see what it may do.';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// !1 to !5, as the notes keep them.
const PRIORITY = { 1: '0', 2: '1', 3: '2', 4: '4', 5: '5' };
const hash = (text) => createHash('sha256').update(text).digest('hex');

// github: (path, { accept, most }) => text, or null when nobody may read it (server/github.js); tasks: () => the open ones;
// answers: the file for what was suggested (answers.js); app: the id of this app; run, insecure, home, titleTime: for tests.
export async function createPlugins({ dir, answers = null, github, keychain = null, sources, tasks, complete = () => true, now = Date.now, log = () => {}, onChange = () => {}, run = runPlugin, insecure = false, app = 'trotzdem', home = homedir(), titleTime = TITLE }) {
  const file = join(dir, 'plugins.json');
  const hostOk = insecure ? (h) => /^127\.0\.0\.1:\d+$/.test(h) : undefined;
  const kept = { plugins: {} };
  try { Object.assign(kept, JSON.parse(await readFile(file, 'utf8'))); } catch { /* none yet */ }
  const live = new Map();   // id: { signIn, tried, fails, running, error, looking, lookError, found }
  let pending = null;       // what was looked at and waits for a yes
  let away = false;
  const said = await openAnswers(answers, { now, log });

  let last = Promise.resolve();
  const save = () => {
    last = whole(() => last.catch(() => {}).then(async () => {
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.new`, JSON.stringify(kept), { mode: 0o600 });
      await rename(`${file}.new`, file);
    }));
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
      tried: -Infinity, fails: 0, running: null, error: null, suggestError: null, suggesting: null, times: [], looking: null, lookError: null,
      signIn: createSignIn({ id, manifest, keychain, now, insecure, app, home, log, onChange: () => { live.get(id).error = null; check(id).catch(() => {}); onChange(); } }),
    });
    sources.add(source(id), keysOf);
  }
  for (const id of Object.keys(kept.plugins)) wake(id);

  const settingsOf = (p) => Object.fromEntries(fieldsOf(p.manifest).map((f) => [f.key, valueOf(f, p.settings[f.key]) ?? f.default]));
  const suggester = (p) => doesOf(p.manifest).includes('suggestions');
  // What it asks to be allowed: each has a switch, off at first.
  const mayAsk = (m) => [...m.touches, ...(doesOf(m).includes('suggestions') ? ['suggestions'] : [])];
  const allowedOf = (p) => ({ top3: p.manifest.touches.includes('top3') && p.allowed.top3 === true, pins: p.manifest.touches.includes('pins') && p.allowed.pins === true, ...(suggester(p) && { suggestions: p.allowed.suggestions === true }) });

  // Whether there is something to ask it by itself, every few minutes.
  const rounds = (p) => doesOf(p.manifest).includes('tasks') || fieldsOf(p.manifest).some((f) => f.options?.name);

  async function call(id, name, more = {}, limits = {}) {
    const p = the(id);
    const { manifest } = p;
    const code = await readFile(join(dir, `${id}.js`), 'utf8').catch(() => '');
    if (hash(code) !== p.sha256) throw new Error('Something outside Trotzdem changed this plugin’s file on your Mac, so it won’t run. Remove it and add it again.');
    const { signIn } = live.get(id);
    const request = createBroker({ hosts: manifest.hosts, auth: (url, o) => signIn.headers(url, o), insecure });
    return run({ code, call: name, request, context: { settings: settingsOf(p), allowed: allowedOf(p), now: new Date(now()).toISOString(), ...more }, ...limits });
  }

  // What a plugin wants to ask its app: only what a question has, and the app and the key are none of it.
  function questioner(signIn, signal, most = QUESTIONS) {
    let asked = 0;
    return async (q) => {
      if (!q || typeof q !== 'object' || !Array.isArray(q.messages) || Object.keys(q).some((k) => !ASKS.includes(k))) throw new Error(`A question has ${ASKS.join(', ')}`);
      if (JSON.stringify(q).length > QUESTION) throw new Error('The question is too long');
      if (++asked > most) throw new Error('Too many questions at once');
      return signIn.ask(q, signal);
    };
  }

  // Titles go first: a suggestion waits until those under way are there.
  const writing = new Set();
  function title(input) {
    const p = titleOf(input);
    writing.add(p);
    return p.finally(() => writing.delete(p));
  }

  // A title from the first plugin that has one, or null. What went wrong is on its page.
  async function titleOf(input) {
    const until = Date.now() + titleTime;
    for (const [id, p] of Object.entries(kept.plugins)) {
      const l = live.get(id);
      const time = until - Date.now();
      if (time <= 0 || !p.enabled || !doesOf(p.manifest).includes('titles') || !(await l.signIn.ready().catch(() => false))) continue;
      const over = new AbortController();
      // What the app itself said says more than what the plugin made of it.
      let why = null;
      const ask = questioner(l.signIn, over.signal);
      try {
        const answer = await call(id, 'title', input, { time, ask: (q) => ask(q).catch((e) => { if (e instanceof RangeError) why = e.message; throw e; }) });
        const text = typeof answer === 'string' ? answer.slice(0, 2000).split('\n').map((x) => clean(x, 2000).replaceAll('<', '‹').replaceAll('>', '›')).join('\n') : '';
        if (!text.trim()) throw Object.assign(new Error(), { says: 'It sent no title.' });
        l.error = null;
        return text;
      } catch (e) {
        const reason = why ?? (clean(e.says, 200) || (Date.now() >= until ? 'It took too long.' : clean(e.message, 300)));
        l.error = `${p.manifest.name} didn’t write the last title. The reason: ${reason}`;
        // The reason may have words of the message in it, so it is on the page only.
        log(`${source(id)}: no title`);
      } finally {
        over.abort(new RangeError('It took too long.'));
        onChange();
      }
    }
    return null;
  }

  // The plugin that suggests labels: the first that is on, allowed to and signed in. { id, p, l }, or null.
  const maySuggest = (id, p) => kept.plugins[id] === p && p.enabled && allowedOf(p).suggestions === true;
  async function labeller() {
    for (const [id, p] of Object.entries(kept.plugins)) {
      const l = live.get(id);
      if (maySuggest(id, p) && await l.signIn.ready().catch(() => false) && maySuggest(id, p)) return { id, p, l };
    }
    return null;
  }
  // Whether one can be asked about a task, and what it said before: { name, kept: its picks or null }, or null.
  async function suggests(about) {
    const own = await labeller();
    return own && { name: own.p.manifest.name, kept: said.get(own.id, own.p.sha256, about) };
  }

  // Its picks for a task, as read(answer) gives them, or null. One question at a time; of those that wait, only the last is asked, as
  // nobody looks at the others any more. What went wrong is on its page.
  let turn = 0;
  let asking = Promise.resolve();
  function suggest(input) {
    const mine = ++turn;
    const p = asking.then(async () => {
      while (writing.size) await Promise.allSettled([...writing]);
      return mine === turn ? suggestOnce(input) : null;
    });
    asking = p.catch(() => {});
    return p;
  }

  async function suggestOnce({ about, prompt, read }) {
    const own = await labeller();
    if (!own) return null;
    const { id, p, l } = own;
    // Another page may have asked meanwhile.
    const before = said.get(id, p.sha256, about);
    if (before) return before;
    const until = Date.now() + titleTime;
    const over = new AbortController();
    l.suggesting = over;
    let why = null;
    let model = null;
    try {
      const day = ymd(new Date(now()));
      const count = p.asked?.day === day ? p.asked.count : 0;
      l.times = l.times.filter((x) => now() - x < MINUTE);
      if (count >= LABELS_DAY) why = `Trotzdem asks for labels at most ${LABELS_DAY} times a day. It goes on tomorrow.`;
      else if (l.times.length >= LABELS_MINUTE) why = `Trotzdem asks for labels at most ${LABELS_MINUTE} times a minute.`;
      if (why) throw new Error(why);
      p.asked = { day, count: count + 1 };
      l.times.push(now());
      await save();
      const ask = questioner(l.signIn, over.signal, 1);
      const answer = await call(id, 'suggest', { prompt }, {
        time: titleTime,
        // Turned off since: nothing goes out any more.
        ask: (q) => (maySuggest(id, p) ? ask(q) : Promise.reject(new Error('off'))).then((x) => { model = x.model; return x; }, (e) => { if (e instanceof RangeError) why = e.message; throw e; }),
      });
      const picks = read(answer);
      if (!maySuggest(id, p)) return null;
      if (!picks) throw Object.assign(new Error(), { says: 'Trotzdem couldn’t read its answer.' });
      await said.put(id, { sha256: p.sha256, model }, about, picks);
      l.suggestError = null;
      return picks;
    } catch (e) {
      if (!maySuggest(id, p)) return null;
      const reason = why ?? (clean(e.says, 200) || (Date.now() >= until ? 'It took too long.' : clean(e.message, 300)));
      l.suggestError = `${p.manifest.name} had no suggestions for the last task. The reason: ${reason}`;
      // As with a title: the reason may have words of a task in it.
      log(`${source(id)}: no suggestions`);
      return null;
    } finally {
      l.suggesting = null;
      over.abort(new RangeError('It took too long.'));
      onChange();
    }
  }
  // What it was allowed to is over, and so is what it said.
  function noLabels(id) {
    const l = live.get(id);
    l.suggesting?.abort(new RangeError('It was turned off.'));
    l.suggestError = null;
    return said.forget(id);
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
    // A task in a note that can't be read yet would look deleted.
    if (!complete()) return;
    const p = the(id);
    const l = live.get(id);
    l.tried = now();
    if (!(await l.signIn.ready())) { l.error = null; return; }
    if (doesOf(p.manifest).includes('tasks') && !await tasksOf(id, p)) return;
    const names = [...new Set(fieldsOf(p.manifest).map((f) => f.options?.name).filter(Boolean))];
    for (const name of names) p.options[name] = optionsIn(await call(id, 'options', { name }));
    p.checked = new Date(now()).toISOString();
    l.fails = 0;
    l.error = null;
  }

  // False when it was removed or turned off meanwhile.
  async function tasksOf(id, p) {
    const answer = await call(id, 'news');
    if (!Array.isArray(answer?.items)) throw new Error('Trotzdem couldn’t read what the plugin sent. It tries again by itself.');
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
    if (kept.plugins[id] !== p || !p.enabled) return false;
    await sources.take(source(id), { items, gone });
    return true;
  }

  function check(id) {
    const l = live.get(id);
    if (!l || !kept.plugins[id]?.enabled || !rounds(kept.plugins[id])) return Promise.resolve();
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
    if (!REPO_RE.test(repo) || repo.split('/').some((x) => /^\.+$/.test(x))) refuse('Type its address on GitHub, such as acme/desk-plugin.');
    const commit = (await github(`/repos/${repo}/commits/HEAD`, { accept: 'application/vnd.github.sha', most: 200 }))?.trim();
    if (!/^[0-9a-f]{40}$/.test(commit ?? '')) refuse(`Trotzdem can’t find ${repo} on GitHub. If it is private, first add an account that can read it on the GitHub page.`);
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

  // What it says about the data, when that changed: the new words, or 'gone'.
  const newPrivacy = (before, after) => (JSON.stringify(before.privacy) === JSON.stringify(after.privacy) ? null : after.privacy ?? 'gone');

  // looked: when a look was finished; missed: when one failed after that, so the next is in an hour.
  async function lookOnce(id, p, l) {
    try {
      const found = await fetchRepo(p.repo, p.latest ? [l.found?.commit] : [p.commit]);
      if (found && found.manifest.id !== id) refuse('There is another plugin at this address now. The one you have keeps working, but gets no new versions.');
      if (kept.plugins[id] !== p) return;
      if (found && hash(found.code) === p.sha256 && JSON.stringify(found.manifest) === JSON.stringify(p.manifest)) Object.assign(p, { commit: found.commit, latest: null });
      else if (found) {
        p.latest = { commit: found.commit, version: found.manifest.version, changes: newRights(p.manifest, found.manifest), says: found.manifest.changes ?? [], privacy: newPrivacy(p.manifest, found.manifest) };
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
      const { signIn } = p.manifest;
      // Another way to sign in, or at another server: the old secret is not for that.
      if (JSON.stringify(signIn) !== JSON.stringify(found.manifest.signIn)) await live.get(id).signIn.forget();
      await put(found, { ...p, allowed: Object.fromEntries(Object.entries(p.allowed).filter(([k]) => mayAsk(p.manifest).includes(k) && mayAsk(found.manifest).includes(k))) });
      check(id);
    },
    // { enabled, allowed: { top3, pins, suggestions }, settings: { <key>: value }, row: { key, of, value } }, any of them.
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
      for (const [k, v] of Object.entries(allowed)) if (!mayAsk(p.manifest).includes(k) || typeof v !== 'boolean') refuse('It doesn’t ask for that');
      if (enabled !== undefined && typeof enabled !== 'boolean') refuse('enabled must be true or false');
      Object.assign(p.settings, next);
      Object.assign(p.allowed, allowed);
      if (allowed.suggestions === false) await noLabels(id);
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
      await noLabels(id);
      delete kept.plugins[id];
      live.delete(id);
      await rm(join(dir, `${id}.js`), { force: true });
      await save();
      return { taken };
    },
  };

  return {
    check,
    title,
    suggests,
    suggest,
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
          id, name: p.manifest.name, version: p.manifest.version, about: p.manifest.about, repo: p.repo, commit: p.commit, enabled: p.enabled, does: doesOf(p.manifest), rights: rightsOf(p.manifest), privacy: p.manifest.privacy ?? null,
          signIn: { type: p.manifest.signIn.type, page: p.manifest.signIn.page ?? null, note: p.manifest.signIn.note ?? null, app: p.manifest.signIn.type === 'app' ? p.manifest.signIn.name : null, ready: signed, waiting, error },
          touches: p.manifest.touches, allowed: allowedOf(p), pages: p.manifest.settings, settings: settingsOf(p), options: p.options, error: l.error, suggestError: l.suggestError, running: Boolean(l.running), checked: p.checked,
          skipped: p.skipped.length, untouched: await sources.release(source(id), '', { count: true }),
          update: p.latest, looked: new Date(p.looked).toISOString(), looking: Boolean(l.looking), lookError: l.lookError,
        });
      }
      return { list, pending: pending && { id: pending.manifest.id, repo: pending.repo, commit: pending.commit, name: pending.manifest.name, version: pending.manifest.version, about: pending.manifest.about, rights: rightsOf(pending.manifest), privacy: pending.manifest.privacy ?? null } };
    },
    on: () => Object.values(kept.plugins).some((p) => p.enabled && rounds(p)),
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
