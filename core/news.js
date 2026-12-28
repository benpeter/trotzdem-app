// What is new on a pull request or issue, and which of it brings a waiting task back. server/github.js asks GitHub and
// keeps what learn() returns; reasons() says it in words.
import { backWord, finished, isReady, statusOf } from './github.js';

// In the order they count: a task that is back shows the first.
export const KINDS = ['done', 'changes', 'asked', 'ready', 'approved', 'comments', 'conflicts', 'checks', 'commits'];
// The ones that say how things are. They count from the first look on, the others only what comes after it.
export const STANDING = ['done', 'changes', 'ready', 'approved', 'conflicts'];
// "9+" says enough.
const KEEP = 30;

const same = (a, b) => a?.toLowerCase() === b?.toLowerCase();

// known: what the last round learned, or nothing; node: GitHub's answer; time: now, on this Mac's clock; server: when
// GitHub answered, on its own; mine: the user's logins. Returns { known, fresh: the kinds that are new }.
// `found` in it is when Trotzdem learned of a thing: a task is back for what was found since it last waited.
export function learn(before = {}, node, { time, server, mine }) {
  const own = (login) => mine.some((m) => same(m, login));
  const fresh = new Set();
  const known = { ...before, ...statusOf(node, mine), read: time, first: before.first ?? server, cursor: server };
  const found = (kind) => {
    fresh.add(kind);
    return time;
  };
  if (finished(known) && (!finished(before) || before.closedAt !== known.closedAt)) known.done = found('done');

  const timeline = node.timelineItems?.nodes ?? [];
  const sizes = new Map(node.reviews?.nodes.map((r) => [r.id, r.comments]));
  const seen = new Set(before.events?.map((e) => e.id));
  // A reply in a thread is a review of its own to GitHub. A review that approves or asks for changes is no comment.
  const events = timeline.filter((x) => x && (x.__typename === 'IssueComment' || x.state === 'COMMENTED'))
    .map((x) => ({ id: x.id, by: x.author?.login ?? null, bot: x.author?.__typename === 'Bot', at: x.createdAt ?? x.submittedAt, url: sizes.get(x.id)?.nodes[0]?.url ?? x.url, n: Math.max(1, sizes.get(x.id)?.totalCount ?? 1) }))
    .filter((e) => !e.bot && !own(e.by) && !seen.has(e.id) && Date.parse(e.at) >= Date.parse(known.first))
    .map(({ bot, ...e }) => ({ ...e, found: time }));
  if (events.length) found('comments');
  known.events = [...(before.events ?? []), ...events].slice(-KEEP);
  if (events.length && node.timelineItems.pageInfo?.hasPreviousPage) known.more = time;

  if (known.type !== 'pr') return { known, fresh };

  // The first builds of 1.2 took GitHub's word where approvals were missing: that was none, so the real one is news.
  if (before.review === 'approved' && before.approvals === undefined && known.review !== 'approved') delete known.verdict;
  const verdict = ['approved', 'changes'].includes(known.review) ? known.review : null;
  if (verdict) {
    const state = verdict === 'approved' ? 'APPROVED' : 'CHANGES_REQUESTED';
    const all = (node.latestOpinionatedReviews?.nodes ?? []).filter((r) => r?.state === state);
    const last = all.filter((r) => !own(r.author?.login)).sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt)).at(-1);
    const was = before.verdict?.is === verdict && before.verdict.found ? before.verdict : null;
    // Another request for changes is news, an approval given again is not.
    const again = verdict === 'changes' && was?.at && last && Date.parse(last.submittedAt) > Date.parse(was.at);
    const news = all.length && !last ? null : was && !again ? was.found : found(verdict);
    known.verdict = { is: verdict, by: last?.author?.login ?? null, at: last?.submittedAt ?? null, url: last?.url ?? null, found: news };
  }

  if (['passed', 'failed'].includes(known.checks)) {
    const was = before.checked;
    const changed = was?.is !== known.checks || was.head !== node.headRefOid;
    known.checked = changed ? { is: known.checks, head: node.headRefOid, found: before.first ? found('checks') : null } : was;
  }

  // Before what follows fills in what is not known.
  if (known.conflicts === null) known.conflicts = before.conflicts ?? false;
  if (known.conflicts && !(before.conflicts && before.conflicted)) {
    known.conflicted = found('conflicts');
    // GitHub does not say since when; there at the first look, they are older than that.
    known.conflictsOld = !before.first;
  }

  // While GitHub works it out again, or nobody can say who may merge, it is as it was.
  if (isReady(known)) known.ready = before.ready ?? found('ready');
  else if (!(known.may === null && isReady({ ...known, may: true })) && !(known.merge === 'unknown' && before.head === node.headRefOid)) delete known.ready;

  known.head = node.headRefOid;
  const commits = node.commits?.nodes.map((c) => c.commit) ?? [];
  if (before.head && before.head !== known.head && commits.length) {
    const i = commits.findIndex((c) => c.oid === before.head);
    const others = commits.slice(i < 0 ? -1 : i + 1).filter((c) => !own(c.author?.user?.login) && !/\[bot\]$/.test(c.author?.name ?? ''));
    if (others.length) known.pushed = { by: others.at(-1).author?.user?.login ?? others.at(-1).author?.name ?? null, found: found('commits') };
  }
  return { known, fresh };
}

const number = (n) => (n > 9 ? '9+' : String(n));
const comments = (n) => `${number(n)} ${n === 1 ? 'comment' : 'comments'}`;
function people(logins) {
  const names = [...new Set(logins)];
  const [a, b] = names.filter(Boolean);
  if (!a) return '';
  return names.length === 1 ? ` by ${a}` : names.length === 2 && b ? ` by ${a} and ${b}` : ` by ${[a, b].filter(Boolean).join(', ')} and others`;
}

// Why a task is back: entry says since when each kind counts for it, links are its references with what is known of
// each, on the kinds that are switched on; after: only what happened later than that. The most important first; each { kind, word, name, text, at, url, found }
// with the word for the task and the text for this one link.
export function reasons(entry, links, on, after = null) {
  const out = [];
  const counts = (kind, found, happened = found) => Boolean(on[kind] && entry?.[kind] !== undefined && found && found >= entry[kind]
    && (!after || Date.parse(happened) > Date.parse(after)));
  const add = (kind, { ref, known }, x) => out.push({ kind, name: ref.name, key: ref.key, url: ref.url, at: null, ...x });
  const states = links.map((l) => l.known);
  // The first builds of 1.2 kept no time for it.
  const ended = (known) => known.done ?? known.read;
  if (states.length && states.every(finished) && states.some((s) => counts('done', ended(s), s.closedAt))) {
    for (const l of links) add('done', l, { word: backWord(states), text: l.known.state === 'merged' ? 'merged' : 'closed', at: l.known.closedAt, found: ended(l.known) });
  }
  for (const l of links.filter((x) => x.known)) {
    const { known } = l;
    const open = !finished(known);
    const { verdict, checked, pushed, asked } = known;
    if (open && known.ready && counts('ready', known.ready)) add('ready', l, { word: 'ready to merge', text: 'ready to merge', at: known.ready, found: known.ready });
    if (open && verdict && verdict.is === known.review && counts(verdict.is, verdict.found, verdict.at ?? undefined)) {
      const word = verdict.is === 'approved' ? 'approved' : 'changes requested';
      add(verdict.is, l, { word, text: `${word}${people([verdict.by])}`, at: verdict.at, url: verdict.url ?? l.ref.url, found: verdict.found });
    }
    if (open && asked && counts('asked', asked.found, asked.at)) {
      const word = asked.kind === 'assigned' ? 'assigned to you' : 'review requested';
      add('asked', l, { word, text: `${word}${people([asked.by])}`, at: asked.at, found: asked.found });
    }
    const unread = (known.events ?? []).filter((e) => counts('comments', e.found, e.at));
    if (unread.length) {
      const n = counts('comments', known.more) ? Infinity : unread.reduce((sum, e) => sum + e.n, 0);
      add('comments', l, { count: n, text: comments(n) + people(unread.map((e) => e.by)), at: unread.at(-1).at, url: unread[0].url, found: unread.at(-1).found });
    }
    if (open && known.conflicts && counts('conflicts', known.conflicted, known.conflictsOld ? null : undefined)) add('conflicts', l, { word: 'conflicts', text: 'conflicts', found: known.conflicted });
    if (open && checked && counts('checks', checked.found)) add('checks', l, { word: `checks ${checked.is}`, text: `checks ${checked.is}`, at: checked.found, found: checked.found });
    if (open && pushed && counts('commits', pushed.found)) add('commits', l, { word: 'new commits', text: `new commits${people([pushed.by])}`, at: pushed.found, found: pushed.found });
  }
  const total = out.reduce((sum, r) => sum + (r.count ?? 0), 0);
  for (const r of out) if (r.kind === 'comments') Object.assign(r, { word: comments(total), count: number(r.count) });
  return out.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
}
