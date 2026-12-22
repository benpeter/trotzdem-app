// What GitHub says about the pull requests and issues in the open tasks, once the settings turn it on, and the
// waiting tasks that are back because theirs are all merged or closed. It only reads: one GraphQL query per
// account and round, for all the references that account can read. The notes stay as they are.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { backWord, finished, githubRefs, statusOf } from '../core/github.js';
import { WF_TAG } from '../core/views.js';

export const GITHUB = 'https://api.github.com/graphql';
const MINUTE = 60_000;
// A round that is a moment early still counts, so "every minute" is not every other one.
const SLACK = 5000;
// Finished pull requests and issues are asked for this often, in case one is reopened.
const FINISHED_EVERY = 60 * MINUTE;
const FORGET_AFTER = 90 * 24 * 60 * MINUTE;
const BATCH = 100;
// Leaves the rest of an hour's points to the user's other tools.
const SPARE_POINTS = 50;
// What GitHub's tokens look like; also keeps anything else on the clipboard from being sent.
const TOKEN_RE = /^(gh[a-z]_|github_pat_)[A-Za-z0-9_]{20,}$/;

const FIELDS = `fragment s on IssueOrPullRequest {
  __typename
  ... on PullRequest { state isDraft closedAt reviewDecision mergeable statusCheckRollup { state } }
  ... on Issue { state stateReason closedAt }
}`;

// The states read last, which account reads which repository and the tasks that are back, kept in a file.
export async function openState(file) {
  const state = { refs: {}, repos: {}, back: {}, checked: null };
  try {
    Object.assign(state, JSON.parse(await readFile(file, 'utf8')));
  } catch {
    // none yet, or not readable: GitHub is asked again
  }
  state.save = async () => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.new`, JSON.stringify(state));
    await rename(`${file}.new`, file);
  };
  return state;
}

const repoOf = (key) => key.slice(0, key.indexOf('#'));
const ownerOf = (key) => key.slice(0, key.indexOf('/'));
// A task as it was: a block id, which a link or a pin adds, is no change to it.
const lineOf = (t) => t.raw.replace(/ \^[a-zA-Z0-9-]+\s*$/, '');

// tasks: () => the open tasks; settings: () => { enabled, every, cli, accounts: [{ id, login }] }; save: (patch) => kept.
// keychain: { get(id), set(id, token), remove(id) }, or null without the Mac app; cli: the accounts of GitHub CLI
// (server/gh.js), or null. onChange: after a round.
export function createGithub({ api = GITHUB, tasks, settings, save, state, keychain = null, cli = null, now = Date.now, log = () => {}, onChange = () => {} }) {
  // What is known of each account since the start: { state, sso, refusedBy, expires, fails, until, limited }.
  const known = new Map();
  // Why a reference could not be read the last time it was asked for: unreachable or unreadable.
  const missed = new Map();
  let logins = { at: -Infinity, list: [], error: null };
  let tried = -Infinity;
  let running = null;
  let said = null;

  const about = (id) => {
    if (!known.has(id)) known.set(id, { state: null, sso: [], refusedBy: [], expires: null, fails: 0, until: 0, limited: false });
    return known.get(id);
  };

  // The tokens pasted, then GitHub CLI's accounts that have none here.
  async function accounts({ fresh = false } = {}) {
    const { accounts: pasted, cli: useCli } = settings();
    const list = pasted.map((a) => ({ ...a, source: 'token' }));
    if (!useCli || !cli) return list;
    if (fresh || now() - logins.at > FINISHED_EVERY) {
      try {
        logins = { at: now(), list: await cli.logins(), error: null };
      } catch (e) {
        logins = { ...logins, at: now(), error: e.message };
        log(`github: ${e.message}`);
      }
    }
    return [...list, ...logins.list.filter((x) => !pasted.some((a) => a.login === x)).map((login) => ({ id: `gh:${login}`, login, source: 'cli' }))];
  }
  const tokenOf = (a) => (a.source === 'cli' ? cli.token(a.login) : keychain?.get(a.id));

  // One query. Resolves with { data, errors, expires, until }, or throws { state } and when to come back.
  async function ask(token, query) {
    let res;
    let body;
    try {
      res = await fetch(api, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'Trotzdem' },
        body: JSON.stringify({ query }),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      });
      body = await res.json().catch(() => null);
    } catch {
      throw { state: 'unreachable' };
    }
    const header = (name) => res.headers.get(name);
    const left = Number(header('x-ratelimit-remaining') ?? Infinity);
    const reset = Number(header('x-ratelimit-reset') ?? 0) * 1000;
    if (res.status === 401) throw { state: 'refused' };
    const limited = body?.errors?.some((e) => /^RATE_LIMIT/.test(e.type ?? '')) || res.status === 429 || (res.status === 403 && /rate limit/i.test(body?.message ?? ''));
    if (limited) {
      const wait = Number(header('retry-after') ?? 0) * 1000;
      throw { state: 'limited', until: wait ? now() + wait : left === 0 && reset > now() ? reset : now() + MINUTE };
    }
    if (res.status === 403) throw { state: 'refused' };
    if (!res.ok || !body?.data) throw { state: 'unreachable' };
    return { data: body.data, errors: body.errors ?? [], expires: header('github-authentication-token-expiration'), until: left < SPARE_POINTS ? reset : 0 };
  }

  // Asks one account for references. Returns the ones it could not read, by why.
  async function read(a, token, keys, found) {
    const repos = [...new Set(keys.map(repoOf))];
    const query = `query { viewer { login } ${repos.map((repo, i) => {
      const [owner, name] = repo.split('/');
      const numbers = keys.filter((k) => repoOf(k) === repo).map((k) => k.slice(k.indexOf('#') + 1));
      return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${numbers.map((n) => `n${n}: issueOrPullRequest(number: ${n}) { ...s }`).join(' ')} }`;
    }).join(' ')} } ${FIELDS}`;
    const { data, errors, expires, until } = await ask(token, query);
    const notRead = new Map();
    for (const key of keys) {
      const [r, n] = [`r${repos.indexOf(repoOf(key))}`, `n${key.slice(key.indexOf('#') + 1)}`];
      const node = data[r]?.[n];
      if (node) {
        found.set(key, { node, by: a.id });
        continue;
      }
      const error = errors.find((e) => e.path?.[0] === r && (e.path.length < 2 || e.path[1] === n));
      notRead.set(key, error?.extensions?.saml_failure || /\bSAML\b/.test(error?.message ?? '') ? 'sso'
        : error?.type === 'NOT_FOUND' ? 'unreadable' : error?.type === 'FORBIDDEN' ? 'refused' : 'unreachable');
    }
    return { notRead, expires, until };
  }

  async function round({ all = false, force = all } = {}) {
    if (!settings().enabled) return;
    tried = now();
    const wanted = [...new Set(tasks().flatMap((t) => githubRefs(t).map((r) => r.key)))];
    const left = new Set(wanted.filter((key) => all || !finished(state.refs[key]) || now() - Date.parse(state.refs[key].read) > FINISHED_EVERY - SLACK));
    const list = await accounts({ fresh: all });
    const paused = (a) => { const k = about(a.id); return k.until - SLACK > now() && (k.limited || !force); };
    // The accounts whose repositories others may try as well.
    const down = new Set(list.filter((a) => paused(a) || about(a.id).state === 'refused').map((a) => a.id));
    const found = new Map();
    const why = new Map();
    const notes = new Map();
    let answered = false;
    for (const a of list.filter((x) => !paused(x))) {
      const keys = [...left].filter((key) => {
        const by = state.repos[repoOf(key)];
        return !by || by === a.id || down.has(by) || !list.some((x) => x.id === by);
      });
      if (!keys.length) continue;
      const k = about(a.id);
      try {
        let token;
        try {
          token = await tokenOf(a);
        } catch {
          throw { state: a.source === 'cli' ? 'refused' : 'locked' };
        }
        if (!token) throw { state: 'refused' };
        for (let i = 0; i < keys.length; i += BATCH) {
          const r = await read(a, token, keys.slice(i, i + BATCH), found);
          for (const [key, reason] of r.notRead) {
            why.set(key, [...(why.get(key) ?? []), reason]);
            if (reason === 'sso' || reason === 'refused') notes.set(`${a.id} ${key}`, { k, key, reason });
            if (reason !== 'unreachable' && state.repos[repoOf(key)] === a.id) delete state.repos[repoOf(key)];
          }
          Object.assign(k, { state: 'works', fails: 0, until: r.until, limited: r.until > 0, expires: r.expires?.slice(0, 10) ?? null, sso: [], refusedBy: [] });
        }
        answered = true;
        for (const key of keys) if (found.has(key)) left.delete(key);
      } catch (e) {
        if (!e.state) throw e;
        k.state = e.state;
        k.limited = e.state === 'limited';
        k.fails += 1;
        k.until = e.until ?? now() + Math.min(2 ** (k.fails - 1), 60) * MINUTE;
        down.add(a.id);
        for (const key of keys) if (found.has(key)) left.delete(key);
      }
    }
    const fresh = new Set();
    const time = new Date(now()).toISOString();
    for (const [key, { node, by }] of found) {
      const status = statusOf(node);
      if (finished(status) && (!finished(state.refs[key]) || state.refs[key].closedAt !== status.closedAt)) fresh.add(key);
      state.refs[key] = { ...status, read: time };
      state.repos[repoOf(key)] = by;
      missed.delete(key);
    }
    for (const key of left) {
      const reasons = why.get(key) ?? [];
      const by = state.repos[repoOf(key)];
      missed.set(key, !reasons.length || reasons.includes('unreachable') || down.has(by) ? 'unreachable' : 'unreadable');
    }
    for (const { k, key, reason } of notes.values()) {
      const owners = reason === 'sso' ? k.sso : k.refusedBy;
      if (left.has(key) && !owners.includes(ownerOf(key))) owners.push(ownerOf(key));
    }
    // A task comes back once per merge or close: when all its links are finished and one of them is new.
    for (const t of tasks().filter((x) => x.tags.includes(WF_TAG))) {
      const keys = githubRefs(t).map((r) => r.key);
      if (keys.some((key) => fresh.has(key)) && keys.every((key) => finished(state.refs[key]))) state.back[lineOf(t)] = time;
    }
    if (answered) state.checked = time;
    forget(new Set(wanted));
    await state.save();
    const line = `github: ${wanted.length} links, ${wanted.length - wanted.filter((key) => missed.has(key)).length} read; accounts: ${list.map((a) => about(a.id).state ?? 'not asked').join(', ') || 'none'}`;
    if (line !== said) log(line);
    said = line;
  }

  // What no open task has had for a while. Kept that long for undo, and for a task that moves between notes.
  function forget(wanted) {
    const old = (at) => now() - Date.parse(at) > FORGET_AFTER;
    for (const [key, s] of Object.entries(state.refs)) if (!wanted.has(key) && old(s.read)) delete state.refs[key];
    const lines = new Set(tasks().map(lineOf));
    for (const [line, at] of Object.entries(state.back)) if (!lines.has(line) && old(at)) delete state.back[line];
  }

  // One round at a time; asked for by hand while one runs, another follows.
  function check(options) {
    if (!running) {
      running = round(options).catch((e) => log(`github: ${e.message}`)).finally(() => {
        running = null;
        onChange();
      });
      return running;
    }
    return options?.all ? running.then(() => check(options)) : running;
  }

  const on = () => settings().enabled;
  const account = (id) => settings().accounts.find((a) => a.id === id);

  return {
    check: (options) => (on() ? check(options) : Promise.resolve()),
    idle: async () => { while (running) await running; },
    // Once a minute. By the clock, so hours asleep are one round.
    tick() {
      const { every } = settings();
      return on() && every && now() - tried >= every * MINUTE - SLACK ? check() : Promise.resolve();
    },
    // The full window opened: at most once a minute.
    opened: () => (on() && now() - tried >= MINUTE ? check({ force: true }) : Promise.resolve()),

    // The references of a task whose state is known, for the views.
    refs(t) {
      if (!on()) return [];
      return githubRefs(t).filter((r) => state.refs[r.key]).map((r) => {
        const { closedAt, ...status } = state.refs[r.key];
        return { ...r, ...status, missed: missed.get(r.key) ?? null };
      });
    },
    // merged or closed for a waiting task that is back, else null.
    back(t) {
      if (!on() || !t.tags.includes(WF_TAG) || !state.back[lineOf(t)]) return null;
      const statuses = githubRefs(t).map((r) => state.refs[r.key]);
      return statuses.length && statuses.every(finished) ? backWord(statuses) : null;
    },

    // A token of the user's, kept in the keychain. Errors say what to do and never have the token.
    async add(token) {
      if (!on()) throw new RangeError('GitHub is turned off');
      if (!keychain) throw new RangeError('keeping a token needs the Mac app');
      if (typeof token !== 'string' || !TOKEN_RE.test(token.trim())) throw new RangeError('There is no GitHub token on the clipboard. Make one on GitHub, copy it, then try again.');
      const secret = token.trim();
      let login;
      try {
        ({ data: { viewer: { login } } } = await ask(secret, 'query { viewer { login } }'));
      } catch (e) {
        throw new RangeError(e.state === 'refused' ? 'GitHub does not accept this token.' : e.state === 'limited' ? 'GitHub asks to wait. Try again in a few minutes.' : 'GitHub can’t be reached.');
      }
      const same = settings().accounts.filter((a) => a.login === login);
      let id = same.find((a) => about(a.id).state === 'refused')?.id;
      try {
        for (const a of same) if (await keychain.get(a.id) === secret) id = a.id;
        id ??= randomUUID();
        await keychain.set(id, secret);
      } catch (e) {
        throw new RangeError(`The token could not be kept: ${e.message}`);
      }
      known.delete(id);
      if (!account(id)) await save({ accounts: [...settings().accounts, { id, login }] });
      check({ all: true });
      return { id, login };
    },
    async remove(id) {
      if (!account(id)) throw new RangeError('there is no such account');
      await keychain?.remove(id);
      await save({ accounts: settings().accounts.filter((a) => a.id !== id) });
      for (const [repo, by] of Object.entries(state.repos)) if (by === id) delete state.repos[repo];
      known.delete(id);
      check({ all: true });
    },

    // For the settings.
    async info() {
      const base = { tokens: Boolean(keychain), cli: Boolean(cli) };
      if (!on()) return { ...base, accounts: [], links: 0, read: 0, checked: null, running: false };
      const wanted = new Set(tasks().flatMap((t) => githubRefs(t).map((r) => r.key)));
      const list = await accounts();
      return {
        ...base,
        cliError: settings().cli ? logins.error : null,
        accounts: list.map((a) => {
          const { state: is, sso, refusedBy, expires } = about(a.id);
          const owners = [...new Set([...wanted].filter((key) => state.repos[repoOf(key)] === a.id).map(ownerOf))].sort();
          return { ...a, state: is, sso, refusedBy, expires, owners };
        }),
        links: wanted.size,
        read: [...wanted].filter((key) => state.refs[key] && !missed.has(key)).length,
        checked: state.checked,
        running: Boolean(running),
      };
    },
  };
}
