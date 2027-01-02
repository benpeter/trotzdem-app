// What GitHub says about the pull requests and issues in the open tasks, once the settings turn it on, and the
// waiting tasks that are back because of it: theirs are all merged or closed, one was approved, has new comments…
// (core/news.js). It only reads: one GraphQL query per account and round, for all the references that account can
// read. The notes stay as they are.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ymd } from '../core/dates.js';
import { finished, gitTag, mayPush, statusOf } from '../core/github.js';
import { githubRefs } from '../core/mentions.js';
import { KINDS, STANDING, learn, reasons } from '../core/news.js';
import { WF_TAG } from '../core/views.js';
import { whole } from './finish.js';
import { withoutCommits } from './sources.js';
import { MAKES, OWED, RULES, kindsOf, lackOf, lacksIn, laterWord, lookup, overWord, requestsIn, searches } from './github-requests.js';

export const GITHUB = 'https://api.github.com/graphql';
const SECOND = 1000;
const MINUTE = 60 * SECOND;
// A round that is a moment early still counts, so "every minute" is not every other one.
const SLACK = 5000;
// Finished pull requests and issues are asked for this often, in case one is reopened.
const FINISHED_EVERY = 60 * MINUTE;
const FORGET_AFTER = 90 * 24 * 60 * MINUTE;
// GitHub gives up on a query after 10 s; 35 pull requests take 3 to 6. One it gave up on is asked again in halves.
const BATCH = 50;
const SMALLEST = 10;
// How far before the last answer comments are asked for again, so none falls in between; known ones count once.
const OVERLAP = 2 * MINUTE;
// Leaves the rest of an hour's points to the user's other tools.
const SPARE_POINTS = 50;
// What GitHub's tokens look like; also keeps anything else on the clipboard from being sent.
const TOKEN_RE = /^(gh[a-z]_|github_pat_)[A-Za-z0-9_]{20,}$/;

const FIELDS = (merge) => `fragment s on IssueOrPullRequest {
  __typename
  ... on PullRequest {
    state isDraft closedAt reviewDecision mergeable${merge ? ' mergeStateStatus' : ''} headRefOid statusCheckRollup { state }
    latestOpinionatedReviews(last: 10, writersOnly: true) { nodes { state submittedAt url commit { oid } author { login } } }
    author { login } ${OWED}
    ${RULES}
    reviews(last: 10, states: [COMMENTED]) { nodes { id comments(first: 1) { totalCount nodes { url } } } }
  }
  ... on Issue { state stateReason closedAt }
}
fragment c on IssueComment { __typename id createdAt url author { __typename login } }
fragment v on PullRequestReview { __typename id state submittedAt url author { __typename login } }`;
// Comments and reviews since a time: of a busy one only what is new travels.
const newsOf = (since) => {
  const list = (types, fragments) => `timelineItems(last: 100, since: ${JSON.stringify(since)}, itemTypes: [${types}]) { pageInfo { hasPreviousPage } nodes { ${fragments} } }`;
  return `... on PullRequest { ${list('ISSUE_COMMENT, PULL_REQUEST_REVIEW', '...c ...v')} } ... on Issue { ${list('ISSUE_COMMENT', '...c')} }`;
};
// Takes GitHub a second for 35, so only when new commits bring tasks back.
const COMMITS = '... on PullRequest { commits(last: 10) { nodes { commit { oid author { name user { login } } } } } }';

// What was read last (refs), which account reads which repository, and per waiting task since when each kind of news
// brings it back (back), kept in a file.
// push: per repository whether one of the accounts may merge there, and since when that is known. asleep: since when a waiting task has a start date to come; hushed: those that were snoozed, which nothing brings back before that date. on: the kinds that were switched on in the last round.
// make: since when each kind of request makes a task, and which failing checks and ready pull requests were there before.
// quiet: the accounts whose key no longer works, which the person has put off hearing about.
export async function openState(file) {
  const state = { refs: {}, repos: {}, push: {}, back: {}, asleep: {}, hushed: {}, on: ['done'], make: {}, quiet: [], checked: null };
  try {
    Object.assign(state, JSON.parse(await readFile(file, 'utf8')));
  } catch {
    // none yet, or not readable: GitHub is asked again
  }
  // The first builds of 1.2 knew merged and closed only.
  for (const [line, x] of Object.entries(state.back)) if (typeof x === 'string') state.back[line] = { done: x };
  // Up to 1.7 with the indentation.
  for (const part of ['back', 'asleep']) state[part] = Object.fromEntries(Object.entries(state[part]).map(([line, x]) => [line.trimStart(), x]));
  const { ready } = state.make;
  for (const [id, before] of Object.entries(ready?.before ?? {})) ready.before[id] = withoutCommits(before);
  const write = async () => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.new`, JSON.stringify(state));
    await rename(`${file}.new`, file);
  };
  // One after the other: a round and a key can both save.
  let last = Promise.resolve();
  state.save = () => {
    last = whole(() => last.catch(() => {}).then(write));
    return last;
  };
  return state;
}

const repoOf = (key) => key.slice(0, key.indexOf('#'));
const ownerOf = (key) => key.slice(0, key.indexOf('/'));
// A task as it was: a block id, which a link or a pin adds, is no change to it, nor is another place among the tasks.
const lineOf = (t) => t.raw.trimStart().replace(/ \^[a-zA-Z0-9-]+\s*$/, '');

// tasks: () => the open tasks; settings: () => { enabled, every, away, cli, accounts: [{ id, login }] }; save: (patch) => kept.
// keychain: { get(id), set(id, token), remove(id) }, or null without the Mac app; cli: the accounts of GitHub CLI
// (server/gh.js), or null. sources: where what someone wants becomes a task (server/sources.js). onChange: after a round.
export function createGithub({ api = GITHUB, tasks, repos, settings, save, state, keychain = null, cli = null, sources = null, complete = () => true, patience = 20_000, now = Date.now, log = () => {}, onChange = () => {} }) {
  const refsOf = (t) => githubRefs(t, repos());
  sources?.add('github', (t) => refsOf(t).map((r) => r.key), () => on() && settings().make.enabled);
  // What is known of each account since the start: { state, sso, refusedBy, expires, fails, until, limited }; of its
  // searches for requests: { apart: one by one, fails, until }; lacks: which kinds it can't ask for, and why.
  const known = new Map();
  // Why a reference could not be read the last time it was asked for: unreachable, unreadable (by any account), or absent
  // from a repository that can be read.
  const missed = new Map();
  let logins = { at: -Infinity, list: [], error: null };
  let tried = -Infinity;
  let running = null;
  // What the Mac app said last: 'active', 'away', or null for nothing, which counts as active.
  let presence = null;
  // Someone just came back: a Mac that wakes up may have no network yet, so that is tried once more.
  let returned = false;
  let said = null;
  // What the token added last can see of the links.
  let added = null;
  // The logins the accounts say they are, on top of their names here.
  const own = [];

  const about = (id) => {
    if (!known.has(id)) known.set(id, { state: null, sso: [], refusedBy: [], expires: null, fails: 0, until: 0, limited: false, search: { apart: false, fails: 0, until: 0 }, lacks: {} });
    return known.get(id);
  };

  // Which accounts GitHub CLI has.
  async function askCli(fresh) {
    if (!fresh && now() - logins.at <= FINISHED_EVERY) return;
    try {
      logins = { at: now(), list: await cli.logins(), error: null };
    } catch (e) {
      logins = { ...logins, at: now(), error: e.message };
      log(`github: ${e.message}`);
    }
  }

  // The tokens pasted, then GitHub CLI's accounts that have none here.
  async function accounts({ fresh = false } = {}) {
    if (settings().cli && cli) await askCli(fresh);
    return listed();
  }
  // The same, as far as GitHub CLI has said.
  function listed() {
    const { accounts: pasted, cli: useCli } = settings();
    const list = pasted.map((a) => ({ ...a, source: 'token' }));
    if (!useCli || !cli) return list;
    return [...list, ...logins.list.filter((x) => !pasted.some((a) => a.login === x)).map((login) => ({ id: `gh:${login}`, login, source: 'cli' }))];
  }
  const tokenOf = (a) => (a.source === 'cli' ? cli.token(a.login) : keychain?.get(a.id));

  async function mustToken(a) {
    let token;
    try {
      token = await tokenOf(a);
    } catch {
      throw { state: a.source === 'cli' ? 'refused' : 'locked', reason: 'its token can’t be read' };
    }
    if (!token) throw { state: 'refused', reason: 'it has no token' };
    return token;
  }
  // What went wrong with an account, and until when it waits.
  function failed(k, e) {
    if (!e.state) throw e;
    k.state = e.state;
    k.limited = e.state === 'limited';
    k.fails += 1;
    k.until = e.until ?? now() + Math.min(2 ** (k.fails - 1), 60) * MINUTE;
  }

  // The searches for requests failed: the account waits with those only, but for a rate limit, which is one for all it
  // asks. read: its links were read just now, so that is how it is.
  function searchFailed(k, e, read) {
    if (!e.state) throw e;
    if (e.state === 'limited') return failed(k, e);
    if (!read) k.state = e.state;
    k.search.fails += 1;
    k.search.until = now() + Math.min(2 ** (k.search.fails - 1), 60) * MINUTE;
    return undefined;
  }

  // GitHub's reason for the log, without what is quoted in it, addresses, tokens, or a name from the notes and accounts.
  function reasonOf(status, body) {
    const e = body?.errors?.[0] ?? body ?? {};
    const names = [...own, ...settings().accounts.map((a) => a.login), ...logins.list, ...tasks().flatMap((t) => refsOf(t).flatMap((r) => repoOf(r.key).split('/')))];
    const text = names.filter(Boolean).reduce((s, name) => s.replace(new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'gi'), '…'), String(e.message ?? 'no reason given')
      .replace(/`[^`]*`|"[^"]*"|“[^”]*”|(?<!\w)'[^']*'(?!\w)|https?:\S+|\b(gh[a-z]_|github_pat_)\w+|[\w.-]+\/[\w./-]+|\b\d+(\.\d+){3}\b|\b[0-9a-f]*:[0-9a-f:]+\b/gi, '…'));
    return `${status} ${e.type ?? 'no type'}, ${text.replace(/\s+/g, ' ').slice(0, 160)}`;
  }
  // Why something could not be asked, once until it works again or the reason is another one.
  const told = new Map();
  function tell(list, a, what, reason) {
    const key = `${a.id} ${what}`;
    if (!reason) return void told.delete(key);
    if (told.get(key) === reason) return undefined;
    told.set(key, reason);
    return log(`github: account ${list.indexOf(a) + 1} (${a.source === 'cli' ? 'GitHub CLI' : 'token'}), ${what}: ${reason}`);
  }

  // One query. Resolves with { data, errors, expires, until }, or throws { state, reason } and when to come back; big when
  // GitHub is there and less may work, slow when it took too long.
  async function ask(token, query) {
    let res;
    let body;
    const start = performance.now();
    try {
      res = await fetch(api, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'Trotzdem' },
        body: JSON.stringify({ query }),
        redirect: 'error',
        signal: AbortSignal.timeout(patience),
      });
      body = await res.json().catch((e) => { if (e.name === 'TimeoutError') throw e; return null; });
    } catch (e) {
      const slow = e.name === 'TimeoutError';
      throw { state: 'unreachable', slow, reason: slow ? `no answer in ${patience / 1000} seconds` : `no connection${e.cause?.code ? `, ${e.cause.code}` : ''}` };
    }
    const reason = res.ok && body?.data ? null : reasonOf(res.status, body);
    const header = (name) => res.headers.get(name);
    const left = Number(header('x-ratelimit-remaining') ?? Infinity);
    const reset = Number(header('x-ratelimit-reset') ?? 0) * 1000;
    if (res.status === 401) throw { state: 'refused', reason };
    const limited = body?.errors?.some((e) => /^RATE_LIMIT/.test(e.type ?? '')) || res.status === 429 || (res.status === 403 && /rate limit/i.test(body?.message ?? ''));
    if (limited) {
      const wait = Number(header('retry-after') ?? 0) * 1000;
      throw { state: 'limited', reason, until: wait ? now() + wait : left === 0 && reset > now() ? reset : now() + MINUTE };
    }
    if (res.status === 403) throw { state: 'refused', reason };
    if (!res.ok || !body?.data) throw { state: 'unreachable', reason, big: res.ok || res.status >= 500, errors: body?.errors ?? [] };
    // The time on GitHub's clock when it was asked.
    const server = new Date((Date.parse(header('date')) || now()) - (performance.now() - start) - 1000).toISOString();
    return { data: body.data, server, errors: body.errors ?? [], expires: header('github-authentication-token-expiration'), until: left < SPARE_POINTS ? reset : 0 };
  }

  const sinceOf = (key) => new Date((Date.parse(state.refs[key]?.cursor) || now()) - OVERLAP).toISOString();

  // The keys that may not ask whether a pull request can be merged now.
  const noMerge = new Set();

  // Asks one account for references. Returns the ones it could not read, by why.
  async function read(a, token, keys, found) {
    // It can't be null, so for an account that may not ask for it, it would take the pull request with it.
    const refused = (errors) => !noMerge.has(token) && errors?.some((e) => e.path?.at(-1) === 'mergeStateStatus');
    const again = () => { noMerge.add(token); return readOnce(token, keys); };
    let answer;
    try {
      answer = await readOnce(token, keys);
      if (refused(answer.errors)) answer = await again();
    } catch (e) {
      if (!refused(e.errors)) throw e;
      answer = await again();
    }
    return sorted(a, keys, found, answer);
  }
  async function readOnce(token, keys) {
    const repos = [...new Set(keys.map(repoOf))];
    const query = `query { viewer { login } ${repos.map((repo, i) => {
      const [owner, name] = repo.split('/');
      const numbers = keys.filter((k) => repoOf(k) === repo).map((k) => k.slice(k.indexOf('#') + 1));
      return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { viewerPermission ${numbers.map((n) => `n${n}: issueOrPullRequest(number: ${n}) { ...s ${newsOf(sinceOf(`${repo}#${n}`))}${settings().back.commits ? ` ${COMMITS}` : ''} }`).join(' ')} }`;
    }).join(' ')} } ${FIELDS(!noMerge.has(token))}`;
    return ask(token, query);
  }
  function sorted(a, keys, found, { data, server, errors, expires, until }) {
    const repos = [...new Set(keys.map(repoOf))];
    if (data.viewer?.login && !own.includes(data.viewer.login)) own.push(data.viewer.login);
    const notRead = new Map();
    for (const key of keys) {
      const [r, n] = [`r${repos.indexOf(repoOf(key))}`, `n${key.slice(key.indexOf('#') + 1)}`];
      const node = data[r]?.[n];
      if (node) {
        // Rules it may not read are not "none".
        if (errors.some((e) => e.path?.[0] === r && e.path[1] === n && e.path[2] === 'baseRef')) node.baseRef = null;
        node.repository = { viewerPermission: data[r].viewerPermission };
        found.set(key, { node, by: a.id, server });
        continue;
      }
      const error = errors.find((e) => e.path?.[0] === r && (e.path.length < 2 || e.path[1] === n));
      notRead.set(key, error?.extensions?.saml_failure || /\bSAML\b/.test(error?.message ?? '') ? 'sso'
        : error?.type === 'NOT_FOUND' ? (data[r] ? 'absent' : 'unreadable') : error?.type === 'FORBIDDEN' ? 'refused' : 'unreachable');
    }
    return { notRead, expires, until };
  }

  // What the person may do in repositories, by the best of the accounts: repo -> permission, null for not known. told:
  // [[repo, permission, account id]], what GitHub said to the ones that read them. Where that is not enough to merge, the
  // others are asked, once an hour. While one of them can't be asked, what was known stays.
  async function permissions(list, told) {
    const may = new Map();
    for (const [repo, permission] of told) if (!mayPush(may.get(repo))) may.set(repo, permission);
    const at = new Date(now()).toISOString();
    const late = (repo) => !(now() - Date.parse(state.push[repo]?.at) <= FINISHED_EVERY - SLACK);
    const others = new Map();
    for (const [repo, permission] of may) {
      if (mayPush(permission)) state.push[repo] = { may: true, at };
      else if (late(repo)) others.set(repo, false);
    }
    for (const a of others.size ? list : []) {
      const repos = [...others.keys()].filter((repo) => !others.get(repo) && !told.some(([r, , id]) => r === repo && id === a.id));
      if (!repos.length) continue;
      try {
        const k = about(a.id);
        if (k.until - SLACK > now()) throw { state: k.state };
        const { data } = await ask(await mustToken(a), `query { ${repos.map((repo, i) => {
          const [owner, name] = repo.split('/');
          return `p${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { viewerPermission }`;
        }).join(' ')} }`);
        repos.forEach((repo, i) => { if (mayPush(data[`p${i}`]?.viewerPermission)) others.set(repo, true); });
      } catch (e) {
        if (!e.state) throw e;
        // A key that no longer works is no reason to ask in every round.
        for (const repo of repos) others.set(repo, e.state === 'refused' ? state.push[repo]?.may ?? false : null);
      }
    }
    for (const [repo, is] of others) if (is !== null) state.push[repo] = { may: is, at };
    for (const [repo, permission] of may) if (!mayPush(permission)) may.set(repo, !state.push[repo] ? null : state.push[repo].may ? 'WRITE' : permission);
    return may;
  }

  async function round({ all = false, force = all } = {}) {
    // A task in a note that can't be read yet would look deleted.
    if (!settings().enabled || !complete()) return;
    tried = now();
    noticed();
    const wanted = [...new Set(tasks().flatMap((t) => refsOf(t).map((r) => r.key)))];
    const left = new Set(wanted.filter((key) => all || !finished(state.refs[key]) || now() - Date.parse(state.refs[key].read) > FINISHED_EVERY - SLACK));
    const list = await accounts({ fresh: all });
    // No account: the settings offer GitHub CLI's by name. Their tokens stay where they are.
    if (!list.length && cli && !settings().cli) await askCli(all);
    const paused = (a) => { const k = about(a.id); return k.until - SLACK > now() && (k.limited || !force); };
    // The accounts whose repositories others may try as well.
    const down = new Set(list.filter((a) => paused(a) || about(a.id).state === 'refused').map((a) => a.id));
    const found = new Map();
    const why = new Map();
    const notes = new Map();
    let answered = false;
    const works = new Set();
    for (const a of list.filter((x) => !paused(x))) {
      const keys = [...left].filter((key) => {
        const by = state.repos[repoOf(key)];
        return !by || by === a.id || down.has(by) || !list.some((x) => x.id === by);
      });
      if (!keys.length) continue;
      const k = about(a.id);
      try {
        const token = await mustToken(a);
        const batches = [];
        for (let i = 0; i < keys.length; i += BATCH) batches.push(keys.slice(i, i + BATCH));
        while (batches.length) {
          const batch = batches.shift();
          let r;
          try {
            r = await read(a, token, batch, found);
          } catch (e) {
            if (!e.big || batch.length < SMALLEST) throw e;
            const half = Math.ceil(batch.length / 2);
            batches.unshift(batch.slice(0, half), batch.slice(half));
            continue;
          }
          for (const [key, reason] of r.notRead) {
            why.set(key, [...(why.get(key) ?? []), reason]);
            if (reason === 'sso' || reason === 'refused') notes.set(`${a.id} ${key}`, { k, key, reason });
            if (!['unreachable', 'absent'].includes(reason) && state.repos[repoOf(key)] === a.id) delete state.repos[repoOf(key)];
          }
          Object.assign(k, { state: 'works', fails: 0, until: r.until, limited: r.until > 0, expires: r.expires?.slice(0, 10) ?? null, sso: [], refusedBy: [] });
        }
        answered = true;
        works.add(a.id);
        tell(list, a, 'links');
        for (const key of keys) if (found.has(key)) left.delete(key);
      } catch (e) {
        failed(k, e);
        tell(list, a, 'links', e.reason);
        down.add(a.id);
        for (const key of keys) if (found.has(key)) left.delete(key);
      }
    }
    const fresh = new Map();
    const time = new Date(now()).toISOString();
    const mine = [...own, ...list.map((a) => a.login)];
    const may = await permissions(list, [...found].map(([key, { node, by }]) => [repoOf(key), node.repository.viewerPermission, by]));
    for (const [key, { node, by, server }] of found) {
      node.repository.viewerPermission = may.get(repoOf(key));
      const r = learn(state.refs[key], node, { time, server, mine });
      state.refs[key] = r.known;
      fresh.set(key, r.fresh);
      state.repos[repoOf(key)] = by;
      missed.delete(key);
    }
    for (const key of left) {
      const reasons = why.get(key) ?? [];
      const by = state.repos[repoOf(key)];
      missed.set(key, reasons.includes('absent') ? 'absent' : !reasons.length || reasons.includes('unreachable') || down.has(by) ? 'unreachable' : 'unreadable');
    }
    for (const { k, key, reason } of notes.values()) {
      const owners = reason === 'sso' ? k.sso : k.refusedBy;
      if (left.has(key) && !owners.includes(ownerOf(key))) owners.push(ownerOf(key));
    }
    // From here on these count for a waiting task. Merged or closed takes all of its links.
    for (const { line, keys } of waiting()) {
      for (const kind of kindsOn()) {
        if (keys.some((key) => fresh.get(key)?.has(kind)) && (kind !== 'done' || keys.every((key) => finished(state.refs[key])))) (state.back[line] ??= {})[kind] ??= time;
      }
    }
    switched();
    if (await requests(list, list.filter((a) => !paused(a) && (force || about(a.id).search.until - SLACK <= now())), { mine, works })) answered = true;
    if (answered) state.checked = time;
    // One that works again may be spoken of the next time it doesn't.
    state.quiet = state.quiet.filter((id) => list.some((a) => a.id === id) && about(id).state !== 'works');
    forget(new Set(wanted));
    await state.save();
    const line = `github: ${wanted.length} links, ${wanted.length - wanted.filter((key) => missed.has(key)).length} read; accounts: ${list.map((a) => about(a.id).state ?? 'not asked').join(', ') || 'none'}`;
    if (line !== said) log(line);
    said = line;
  }

  // Which requests make tasks, since when: only what came after its switch, and nothing while the first one is off.
  function making() {
    const { make } = settings();
    const kinds = sources && on() && make.enabled ? MAKES.filter((k) => make[k]) : [];
    const time = new Date(now()).toISOString();
    state.make = Object.fromEntries(kinds.map((k) => [k, state.make[k] ?? { since: time }]));
    return Object.fromEntries(kinds.map((k) => [k, true]));
  }

  // The searches of one account. A search GitHub gives an error for takes the whole answer with it, so after that they are
  // asked for one by one. Resolves with { data, server, expires, until, lacks }.
  async function search(list, a, token, kinds) {
    const { search: s } = about(a.id);
    const all = searches(kinds, state.make.mention?.since ?? '');
    let r = null;
    if (!s.apart) {
      try {
        r = await ask(token, `query { viewer { login } ${Object.values(all).join(' ')} }`);
      } catch (e) {
        if (!e.big && !e.slow) throw e;
        s.apart = true;
      }
    }
    const lacks = {};
    if (!r) {
      // Without this one nothing is there to ask.
      r = await ask(token, 'query { viewer { login } }');
      for (const [name, query] of Object.entries(all)) {
        try {
          const one = await ask(token, `query { ${query} }`);
          Object.assign(r.data, one.data);
          r.errors.push(...one.errors);
          r.until = Math.max(r.until, one.until);
        } catch (e) {
          if (!e.big && !e.slow) throw e;
          lacks[name] = lackOf(e.errors ?? []);
          tell(list, a, name, e.reason);
        }
      }
    }
    Object.assign(lacks, lacksIn(r.errors));
    for (const name of Object.keys(all)) {
      const beside = r.errors.find((e) => e.path?.[0] === name);
      if (r.data[name]) tell(list, a, name, beside && reasonOf(200, { errors: [beside] }));
    }
    return { ...r, lacks: Object.fromEntries(Object.entries(lacks).flatMap(([name, why]) => kindsOf(name).filter((k) => kinds[k]).map((k) => [k, why]))) };
  }

  // What people want from the person, by the accounts `from` of the list, to the sources. works: whose links were read just
  // now. True when an account answered.
  async function requests(list, from, { mine, works }) {
    const kinds = making();
    if (!Object.keys(kinds).length) return false;
    const items = [];
    const standing = new Set();
    const asked = [];
    for (const a of from) {
      const k = about(a.id);
      try {
        const token = await mustToken(a);
        const r = await search(list, a, token, kinds);
        const { login } = r.data.viewer;
        if (!mine.includes(login)) mine.push(login);
        asked.push({ a, k, token });
        tell(list, a, 'requests');
        k.lacks = r.lacks;
        Object.assign(k.search, { fails: 0, until: 0 });
        Object.assign(k, { state: 'works', fails: 0, until: r.until, limited: r.until > 0, expires: r.expires?.slice(0, 10) ?? null });
        // GitHub's clock against this one, by which the switches were set.
        const skew = now() - Date.parse(r.server);
        const first = {};
        const may = await permissions(list, (r.data.ready?.nodes ?? []).filter((n) => n?.repository).map(({ repository: x }) => [x.nameWithOwner.toLowerCase(), x.viewerPermission, a.id]));
        for (const x of requestsIn(r.data, kinds, { login, mine, may })) {
          standing.add(x.id);
          const { since, before } = state.make[x.kind];
          if (x.at === null) (first[x.kind] ??= []).push(x.id);
          const old = x.at === null ? x.unsure || !before?.[a.id] || before[a.id].includes(x.id) : Date.parse(x.at) + skew < Date.parse(since) - SECOND;
          if (!old) items.push(x);
        }
        // These have no time: what was so at the first look was before. One without them is no look.
        for (const kind of ['checks', 'ready']) {
          const m = state.make[kind];
          if (m && !r.lacks[kind] && !m.before?.[a.id]) (m.before ??= {})[a.id] = first[kind] ?? [];
          // One that is no longer ready is news when it is again.
          else if (kind === 'ready' && m && !r.lacks[kind]) {
            const seen = withoutCommits(r.data.ready.nodes.filter((n) => n?.number).map((n) => `ready ${n.repository.nameWithOwner}#${n.number}`));
            const left = m.before[a.id].filter((id) => !first[kind]?.includes(id) && !seen.includes(id));
            const not = [...seen, ...await notReady(left, token)];
            m.before[a.id] = m.before[a.id].filter((id) => first[kind]?.includes(id) || !not.includes(id));
          }
        }
      } catch (e) {
        searchFailed(k, e, works.has(a.id));
        tell(list, a, 'requests', e.reason);
      }
    }
    if (!asked.length) return false;
    const gone = await over(sources.live('github').filter((x) => !standing.has(x.id)), asked, { list, mine });
    const { met } = await sources.take('github', { items, gone });
    // One that waits already is back for it.
    const time = new Date(now()).toISOString();
    for (const { item, task } of met) {
      if (!['review', 'team', 'assigned'].includes(item.kind) || !task.tags.includes(WF_TAG)) continue;
      (state.refs[item.key] ??= { read: time }).asked = { kind: item.kind, by: item.by, at: item.at, found: time };
      (state.back[lineOf(task)] ??= {}).asked ??= time;
    }
    return true;
  }

  // Which of these pull requests, by the ids of their requests, are not ready to merge, as far as GitHub says so: the search
  // leaves out some of them, and now and then one that is.
  async function notReady(ids, token) {
    if (!ids.length) return [];
    const keyOf = (id) => id.slice(id.indexOf(' ') + 1).toLowerCase();
    const { query, node } = lookup([...new Set(ids.map(keyOf))]);
    try {
      const { data } = await ask(token, `query { ${query} }`);
      return ids.filter((id) => {
        const is = node(data, keyOf(id));
        const s = is && statusOf(is);
        return s && (s.state !== 'open' || s.checks === 'failed' || ['changes', 'required'].includes(s.review));
      });
    } catch (e) {
      if (!e.state) throw e;
      return [];
    }
  }

  // Which of the open requests are over: only when GitHub says so of the pull request or issue itself.
  async function over(live, asked, { list, mine }) {
    const gone = [];
    let left = live;
    for (const { a, k, token } of asked) {
      for (let i = 0; i < left.length; i += BATCH) {
        const batch = left.slice(i, i + BATCH);
        const { query, node } = lookup([...new Set(batch.map((x) => x.key))]);
        try {
          const { data } = await ask(token, `query { ${query} }`);
          tell(list, a, 'whether requests still stand');
          for (const x of batch) {
            const is = node(data, x.key);
            if (!is) continue;
            x.read = true;
            const word = overWord(x.kind, is, { mine });
            const later = laterWord(x.kind, is, { mine });
            if (word) gone.push({ id: x.id, word });
            else if (later) gone.push({ id: x.id, word: later, again: true });
          }
        } catch (e) {
          searchFailed(k, e, true);
          tell(list, a, 'whether requests still stand', e.reason);
          break;
        }
      }
      left = left.filter((x) => !x.read);
    }
    return gone;
  }

  const kindsOn = () => KINDS.filter((k) => backOn()[k]);
  // Being asked again has no switch of its own: it comes with the tasks.
  const backOn = () => ({ ...settings().back, asked: true });
  const waiting = () => tasks().filter((t) => t.tags.includes(WF_TAG)).map((t) => ({ line: lineOf(t), keys: refsOf(t).map((r) => r.key) })).filter((x) => x.keys.length);

  // A kind that was switched on: how things are counts at once, unless the task was sent back to waiting with it.
  // Comments, checks and commits count from the next one.
  function switched() {
    const on = kindsOn();
    const added = on.filter((k) => STANDING.includes(k) && !state.on.includes(k));
    for (const { line, keys } of added.length ? waiting() : []) {
      const always = Object.fromEntries(added.map((k) => [k, '']));
      for (const r of reasons(always, keys.map((key) => ({ ref: { key }, known: state.refs[key] ?? null })), backOn())) {
        if (r.found > (state.back[line]?.kept ?? '')) (state.back[line] ??= {})[r.kind] ??= r.found;
      }
    }
    state.on = on;
  }

  // A start date to come says "not before then". Notes since when a task has one, by its line; what happened before
  // that brings it back on the day.
  const starts = (t) => Boolean(t.start && t.start > ymd(new Date(now())));
  function noticed() {
    if (!on() || !complete()) return;
    const time = new Date(now()).toISOString();
    const lines = tasks().filter((t) => t.tags.includes(WF_TAG) && starts(t) && refsOf(t).length).map(lineOf);
    const asleep = Object.fromEntries(lines.map((line) => [line, state.asleep[line] ?? time]));
    if (Object.keys(asleep).join('\n') === Object.keys(state.asleep).join('\n')) return;
    state.asleep = asleep;
    state.save().catch((e) => log(`github: ${e.message}`));
  }

  const hushed = (t) => starts(t) && state.hushed[lineOf(t)] === t.start;

  // Why a waiting task is back, or an empty list.
  function newsFor(t) {
    const entry = on() && !hushed(t) && t.tags.includes(WF_TAG) && state.back[lineOf(t)];
    if (!entry) return [];
    return reasons(entry, refsOf(t).map((ref) => ({ ref, known: state.refs[ref.key] ?? null })), backOn(), starts(t) ? state.asleep[lineOf(t)] : null);
  }

  // What no open task has had for a while. Kept that long for undo, and for a task that moves between notes.
  function forget(wanted) {
    const old = (at) => now() - Date.parse(at) > FORGET_AFTER;
    for (const [key, s] of Object.entries(state.refs)) if (!wanted.has(key) && old(s.read)) delete state.refs[key];
    const lines = new Set(tasks().map(lineOf));
    for (const [line, day] of Object.entries(state.hushed)) if (day < ymd(new Date(now()))) delete state.hushed[line];
    for (const [line, entry] of Object.entries(state.back)) if (!lines.has(line) && old(Object.values(entry).sort().at(-1))) delete state.back[line];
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

  // The references of the open tasks: key -> their name as the notes have it.
  const named = () => new Map(tasks().flatMap((t) => refsOf(t).map((r) => [r.key, r.name])));
  const reposOf = (keys, names) => [...new Set([...keys].map((key) => repoOf(names.get(key))))].sort();

  // What a token can read of them, asked once: { read, not }, or { state } when it can't be asked.
  async function probe(token, keys) {
    const found = new Map();
    const not = [];
    try {
      for (let i = 0; i < keys.length; i += BATCH) {
        const { notRead } = await read({ id: null }, token, keys.slice(i, i + BATCH), found);
        for (const [key, reason] of notRead) if (reason !== 'absent') not.push(key);
      }
    } catch (e) {
      if (!e.state) throw e;
      return { state: e.state };
    }
    return { read: new Set(found.keys()), not };
  }

  const on = () => settings().enabled;
  // Minutes until the next round, Infinity for none. Away never more often than otherwise.
  function pause() {
    const { every, away } = settings();
    const [here, gone] = [every || Infinity, away === 'same' ? 0 : away || Infinity];
    return presence === 'away' ? Math.max(here, gone) : here;
  }
  const due = () => on() && now() - tried >= pause() * MINUTE - SLACK;
  const account = (id) => settings().accounts.find((a) => a.id === id);

  return {
    on,
    check: (options) => (on() ? check(options) : Promise.resolve()),
    noticed,
    // On, with links in the tasks and nobody to ask as.
    noAccount: () => Boolean(on() && !settings().accounts.length && !(settings().cli && cli && (logins.list.length || logins.at === -Infinity)) && tasks().some((t) => refsOf(t).length)),
    idle: async () => { while (running) await running; },
    // Once a minute. By the clock, so hours asleep are one round.
    tick() {
      if (returned && now() - tried >= MINUTE - SLACK) {
        returned = false;
        if (on() && pause() < Infinity && [...known.values()].some((k) => k.state === 'unreachable')) return check();
      }
      return due() ? check() : Promise.resolve();
    },
    // Someone left the computer, or is back at it: then at once if it is time.
    presence(away) {
      returned = !away && presence === 'away';
      presence = away ? 'away' : 'active';
      return returned && due() ? check() : Promise.resolve();
    },
    // The full window opened: at most once a minute.
    opened: () => (on() && now() - tried >= MINUTE ? check({ force: true }) : Promise.resolve()),

    // The label a task gets from the state of its pull requests, else null. A tag of that name in its note is that already.
    tag(t) {
      const tag = on() ? gitTag(refsOf(t).map((r) => state.refs[r.key])) : null;
      return t.tags.includes(tag) ? null : tag;
    },
    // The references of a task whose state is known, for the views.
    refs(t) {
      if (!on()) return [];
      const news = newsFor(t);
      const shown = (r) => state.refs[r.key] || ['unreadable', 'absent'].includes(missed.get(r.key));
      return refsOf(t).filter(shown).map((r) => {
        if (!state.refs[r.key]) return { ...r, state: null, missed: missed.get(r.key), news: null };
        const { type, state: is, checks, review, approvals = null, conflicts, read } = state.refs[r.key];
        const comments = news.find((x) => x.key === r.key && x.kind === 'comments');
        const commits = news.some((x) => x.key === r.key && x.kind === 'commits');
        return {
          ...r, type, state: is, checks, review, approvals, conflicts, read, missed: missed.get(r.key) ?? null,
          news: comments || commits ? { ...(comments && { comments: comments.count, url: comments.url }), ...(commits && { commits }) } : null,
        };
      });
    },
    // The word for a waiting task that is back, else null.
    back: (t) => newsFor(t)[0]?.word ?? null,
    // Why it is back: { kind, url, at: the last of it Trotzdem learned of, reasons: [{ name, text, at }] }, or null.
    news(t) {
      const list = newsFor(t);
      return list.length ? { kind: list[0].kind, url: list[0].url, at: list.map((r) => r.found).sort().at(-1), reasons: list.map(({ name, text, at }) => ({ name, text, at })) } : null;
    },
    // Sends a task that is back to waiting again, with all that was found up to a time (news.at, what the user saw).
    // Resolves with what undoes it, or null when it is not back.
    async keep(t, at = new Date(now()).toISOString()) {
      if (!newsFor(t).length) return null;
      const line = lineOf(t);
      const before = state.back[line];
      const later = new Date(Date.parse(at) + 1).toISOString();
      const rest = Object.fromEntries(Object.keys(before).filter((k) => KINDS.includes(k)).map((k) => [k, before[k] > later ? before[k] : later]));
      state.back[line] = rest;
      const left = newsFor(t).map((r) => r.kind);
      state.back[line] = { ...Object.fromEntries(Object.entries(rest).filter(([k]) => left.includes(k))), kept: at };
      await state.save();
      return async () => {
        state.back[line] = before;
        await state.save();
      };
    },
    // A waiting task was changed. quiet: it was snoozed, so nothing brings it back before its start date; false: it waits until
    // then or until something happens; else that is as it was. What brought it back says so again on that day.
    // Resolves with what undoes it, or null when there is nothing to do.
    async changed(before, after, quiet = null) {
      const [from, to] = [lineOf(before), lineOf(after)];
      const hush = (quiet ?? hushed(before)) && starts(after) && after.tags.includes(WF_TAG) && refsOf(after).length > 0;
      const was = [state.hushed[to], state.back[to]];
      if (from === to) {
        // The same line: only whether it is hushed can have changed.
        if (Boolean(was[0]) === hush) return null;
        const mark = (day) => { if (day) state.hushed[to] = day; else delete state.hushed[to]; return state.save(); };
        await mark(hush && after.start);
        return () => mark(was[0]);
      }
      if (!hush && !was[0] && !hushed(before)) return null;
      const put = async (day, entry) => {
        if (day) state.hushed[to] = day;
        else delete state.hushed[to];
        if (entry) state.back[to] = entry;
        else delete state.back[to];
        await state.save();
      };
      // News of a task is kept by its line: they go along, and back with undo.
      const take = (a, b) => (state.back[a] || state.back[b] ? { ...state.back[a], ...state.back[b] } : undefined);
      await put(hush ? after.start : null, take(to, from));
      return async () => {
        const late = take(to, from);
        await put(...was);
        if (late) state.back[from] = { ...late, ...state.back[from] };
        await state.save();
      };
    },
    // Another set of switches: no need to ask GitHub.
    async switched() {
      making();
      if (!on()) return void await state.save();
      switched();
      await state.save();
    },

    // A token of the user's, kept in the keychain. Errors say what to do and never have the token.
    async add(token) {
      if (!on()) throw new RangeError('GitHub is turned off');
      if (!keychain) throw new RangeError('Add the key in the Mac app.');
      if (typeof token !== 'string' || !TOKEN_RE.test(token.trim())) throw new RangeError('There is no access key for GitHub on the clipboard. Copy it first, then press ⏎ again.');
      const secret = token.trim();
      let login;
      try {
        ({ data: { viewer: { login } } } = await ask(secret, 'query { viewer { login } }'));
      } catch (e) {
        throw new RangeError(e.state === 'refused' ? 'GitHub doesn’t accept this key. Create a new one.' : e.state === 'limited' ? 'GitHub asks to wait. Try again in a few minutes.' : 'GitHub can’t be reached.');
      }
      const kind = secret.startsWith('github_pat_') ? 'fine-grained' : 'classic';
      const names = named();
      const keys = [...names.keys()];
      const mine = await probe(secret, keys);
      // The tokens of this login that read nothing the new one doesn't. One that can't be asked now stays.
      const over = [];
      let id;
      try {
        for (const a of settings().accounts.filter((x) => x.login === login)) {
          const old = await keychain.get(a.id);
          if (old === secret) {
            id = a.id;
            continue;
          }
          const theirs = old ? await probe(old, keys) : { state: 'refused' };
          if (theirs.state === 'refused' || (keys.length ? theirs.read && mine.read && [...theirs.read].every((key) => mine.read.has(key)) : kind === 'classic')) over.push(a.id);
        }
        id ??= over[0] ?? randomUUID();
        await keychain.set(id, secret);
        for (const other of over.filter((x) => x !== id)) await keychain.remove(other);
      } catch (e) {
        throw new RangeError(`The key couldn’t be saved in this Mac’s keychain: ${e.message}`);
      }
      const gone = over.filter((x) => x !== id);
      for (const x of over) known.delete(x);
      known.delete(id);
      for (const [repo, by] of Object.entries(state.repos)) if (gone.includes(by)) delete state.repos[repo];
      state.push = {};
      const entry = { id, login, kind };
      const rest = settings().accounts.filter((a) => !gone.includes(a.id));
      await save({ accounts: rest.some((a) => a.id === id) ? rest.map((a) => (a.id === id ? entry : a)) : [...rest, entry] });
      added = { login, replaced: over.length > 0, links: keys.length, read: mine.read?.size ?? null, unreadable: reposOf(mine.not ?? [], names) };
      check({ all: true });
      return { id, login };
    },
    // A key that GitHub refuses, or that is gone, for the line over the list. What passes by itself is not said.
    line() {
      const a = on() && listed().find((x) => about(x.id).state === 'refused' && !state.quiet.includes(x.id));
      return a ? { state: 'key', id: a.id, login: a.login, source: a.source } : null;
    },
    // Not now: until it has worked again.
    async later(id) {
      if (!listed().some((a) => a.id === id)) throw new RangeError('there is no such account');
      state.quiet = [...new Set([...state.quiet, id])];
      await state.save();
    },
    async remove(id) {
      if (!account(id)) throw new RangeError('there is no such account');
      await keychain?.remove(id);
      added = null;
      await save({ accounts: settings().accounts.filter((a) => a.id !== id) });
      for (const [repo, by] of Object.entries(state.repos)) if (by === id) delete state.repos[repo];
      state.push = {};
      known.delete(id);
      check({ all: true });
    },

    // Download only, from here
    // A file or a word about a repository, as text: without an account, then by each of them. Null when nobody may read it.
    async file(path, { accept, most }) {
      const say = (message) => { throw new RangeError(message); };
      const tokens = [null, ...await accounts()];
      // For a repository that was read before, the way that worked is first: null for without an account, else its id.
      const repo = path.match(/^\/repos\/([^/]+\/[^/]+)\//)[1].toLowerCase();
      const way = tokens.findIndex((a) => (a?.id ?? null) === state.ways?.[repo]);
      if (way > 0) tokens.unshift(...tokens.splice(way, 1));
      let limited = false;
      for (const a of tokens) {
        const token = a && await tokenOf(a).catch(() => null);
        if (a && !token) continue;
        let res;
        try {
          res = await fetch(`${api.replace(/\/graphql$/, '')}${path}`, { headers: { accept, 'user-agent': 'Trotzdem', ...(token && { authorization: `Bearer ${token}` }) }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
        } catch { say('GitHub can’t be reached'); }
        if (res.status >= 300 && res.status < 400) say('The repository has another name now');
        if (res.status !== 200) {
          limited ||= res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0';
          await res.body?.cancel();
          continue;
        }
        const chunks = [];
        let size = 0;
        for await (const c of res.body) {
          size += c.length;
          if (size > most) say('A file of it is too large');
          chunks.push(c);
        }
        if (state.ways?.[repo] !== (a?.id ?? null)) {
          (state.ways ??= {})[repo] = a?.id ?? null;
          await state.save();
        }
        return Buffer.concat(chunks).toString('utf8');
      }
      return limited ? say('GitHub asks to wait. Try again in a few minutes.') : null;
    },
    // to here.

    // For the settings.
    async info() {
      const base = { tokens: Boolean(keychain), cli: Boolean(cli), presence };
      if (!on()) return { ...base, offer: [], accounts: [], links: 0, read: 0, unreadable: [], absent: [], missing: [], added: null, checked: null, running: false };
      const names = named();
      const wanted = new Set(names.keys());
      const list = await accounts();
      const why = (reason) => [...wanted].filter((key) => missed.get(key) === reason);
      // The owners that need a token, the one with the most links first; without an account that is all of them.
      const links = new Map();
      for (const key of list.length ? why('unreadable') : wanted) {
        const owner = ownerOf(names.get(key));
        links.set(owner, (links.get(owner) ?? 0) + 1);
      }
      return {
        ...base,
        // Accounts of GitHub CLI that are there and not used.
        offer: list.length || settings().cli ? [] : logins.list,
        cliError: settings().cli ? logins.error : null,
        accounts: list.map((a) => {
          const { state: is, sso, refusedBy, expires, lacks } = about(a.id);
          const owners = [...new Set([...wanted].filter((key) => state.repos[repoOf(key)] === a.id).map(ownerOf))].sort();
          const { make } = settings();
          return { ...a, state: is, sso, refusedBy, expires, owners, lacks: Object.fromEntries(Object.entries(lacks).filter(([kind]) => make.enabled && make[kind])) };
        }),
        links: wanted.size,
        read: [...wanted].filter((key) => state.refs[key] && !missed.has(key)).length,
        unreadable: reposOf(why('unreadable'), names),
        absent: why('absent').map((key) => names.get(key)).sort(),
        missing: [...links].sort((a, b) => b[1] - a[1]).map(([owner]) => owner),
        added,
        checked: state.checked,
        running: Boolean(running),
      };
    },
  };
}
