// Pull requests and issues on GitHub that a task's text names, and where the shown text links to them.
// A wrong link is worse than none: what could be something else stays text.
import { displayText } from './task.js';

const REF = String.raw`(?<![\w./#-])([A-Za-z0-9][A-Za-z0-9-]*)\/([\w.-]+)#(\d+)(?!\w)`;
const PAGE = String.raw`https?:\/\/(?:www\.)?github\.com\/([\w-]+)\/([\w.-]+)\/(pull|issues|discussions)\/(\d+)(?!\w)`;
const URL_RE = new RegExp(`^${PAGE}`);
const PLAIN_RE = new RegExp(`${PAGE}[^\\s)\\]>]*|${REF}`, 'g');
// A markdown link, or a link to a note, which is no reference whatever it reads.
const LINK_RE = /\[\[[^\]]+\]\]|(?<!\\)\[((?:\\.|[^\]\\])+)\]\(([^)]*)\)/g;
// Where a short mention is none: in code, an address or a tag (but #12 can be both).
const OPAQUE_RE = /`[^`]*`|\b(?:https?|message|tro):\S+|(?<!\S)#(?!\d+(?![\p{L}\p{N}_/-]))\S+/gu;
// The pull request, issue or discussion a page of GitHub is about, or null.
export function githubPage(url) {
  const [, owner, name, kind, number] = url.match(URL_RE) ?? [];
  return number ? { owner, name, kind, number } : null;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Where the label of a link to it names it (acme/web#12, web#12, PR #12, #12), as [from, to]; null when it does not.
export function ownReference(label, { owner, name, number }) {
  const [o, n] = [owner, name].map(escapeRe);
  const end = String.raw`${number}(?!\w)`;
  const called = String.raw`(?:#| ${KIND} \\?#?| \\?#)${end}`;
  for (const re of [
    `(?<![\\w./#-])${o}/${n}${called}`,
    `(?<![\\w./#-])${n}${called}`,
    String.raw`(?<![\w./#-])(?:${KIND}|discussion) \\?#?${end}(?: · ${o}/${n}(?![\w./-]))?`,
    String.raw`(?<![\w./#-])(?:\\#|(?<!\s)#)${end}`,
  ]) {
    const m = [...label.matchAll(new RegExp(re, 'giu'))].at(-1);
    if (m) return [m.index, m.index + m[0].length];
  }
  return null;
}

// Addresses in plain text: web pages and mails.
const ADDRESS_RE = /(?<![(\w])(?:https?:\/\/|message:)[^\s)\]>]+/gi;

// Stand in the text while it turns into what the list shows; no text has these characters.
const [OPEN, CLOSE, HASH, HOLE] = ['\uFDD0', '\uFDD1', '\uFDD2', '\uFDD3'];

const REPO_RE = new RegExp(String.raw`https?:\/\/(?:www\.)?github\.com\/([\w-]+)\/([\w.-]*\w)|${REF}`, 'g');
// First parts of GitHub's own addresses, which are no owners.
const PAGES = new Set(['about', 'apps', 'collections', 'enterprise', 'features', 'login', 'marketplace', 'notifications', 'orgs', 'search', 'settings', 'sponsors', 'topics', 'user-attachments', 'users']);

// The repositories a note names in full, as owner/name.
export function reposIn(text) {
  const found = new Set();
  for (const [, o1, r1, o2, r2] of text.matchAll(REPO_RE)) {
    const owner = o1 ?? o2;
    if (!PAGES.has(owner.toLowerCase())) found.add(`${owner}/${(r1 ?? r2).replace(/\.git$/, '')}`);
  }
  return [...found];
}

// Those of all notes, for looking up the owner of a repository: { owners, names: name -> Map(owner -> owner/name) }.
export function mergeRepos(lists) {
  const known = { owners: new Set(), names: new Map() };
  for (const full of lists.flat()) {
    const [owner, name] = full.toLowerCase().split('/');
    known.owners.add(owner);
    if (!known.names.has(name)) known.names.set(name, new Map());
    if (!known.names.get(name).has(owner)) known.names.get(name).set(owner, full);
  }
  return known;
}
const NONE = mergeRepos([]);

const KIND = String.raw`(?:PR|pull request|issue)s?`;
// Behind a number that is a mention: not more of a number, a word or a date, nor a count of days.
const END = String.raw`(?![\p{L}\p{N}_%]|[.,:/–-]\d| (?:days?|weeks?|months?|hours?|minutes?|Tage?n?|Wochen?|Stunden?)(?!\p{L}))`;
const NAMED_RE = new RegExp(String.raw`(?<![\p{L}\p{N}_./#@-])(?:([A-Za-z0-9][A-Za-z0-9-]*)\/)?([\w.-]*\w)(#| ${KIND} #?| #)([1-9]\d*)${END}`, 'giu');
const LIST = String.raw`[1-9]\d*(?:(?:, | and | und | or | oder | & )#?[1-9]\d*)*`;
const START = String.raw`(?<![\p{L}\p{N}_/#&.,:+~=$€£-])`;
const MARKED_RE = new RegExp(`${START}(${KIND} #?|#)(${LIST})${END}`, 'giu');
// Words that go with a number of their own, and what a first place is followed by.
const LABEL_RE = /(?<!\p{L})(?:step|option|plan|idea|point|part|phase|top|number|no|nr|day|room|seat|table|gate|page|team|item|question|rule|schritt|punkt|teil|idee|frage|regel|platz|raum|zimmer|tisch|seite)\.? $/iu;
const FIRST_RE = /^ (?:priority|choice|reason|thing|goal|problem|spot|priorität|grund|ziel)(?!\p{L})/iu;

// Trackers with numbers of their own.
const ELSEWHERE_RE = /(?<!\p{L})(?:jira|gitlab|bitbucket|linear) $/iu;

// A number alone is a mention only where the words around it speak of a pull request.
const DONE = String.raw`(?:merged|up to date|ready|green|approved|closed|done|in|through|live|fixed|gemergt|gemerged|fertig|durch|grün|drin|geschlossen)`;
const AFTER = String.raw`(?=$|\s*${HOLE}|[.;:!?)](?!\d)|,(?!\d)| (?:ready|as|first|again|then|now|today|once|when|if|after|before|until|into|onto|and|und|oder|or|zuerst|dann|sobald|wenn|bevor|erst)(?!\p{L}| \d))`;
const VERB = String.raw`(?:mergen|rebasen|reviewen|approven)(?!\p{L})`;
const AFTER_RE = new RegExp(`^(?:${AFTER}| (?:are|is|sind|ist|${VERB})(?!\\p{L}))`, 'iu');
const BARE_RES = [
  String.raw`(?<!(?:the|die|der) )()(${LIST})(?=['’]s(?!\p{L}))`,
  String.raw`((?:merge|rebase|mark|close|reopen|approve|land|review|unblock|revert|(?:rebased?|stacked|based|depends?|blocked|conflicts?) (?:on|onto|by|with)) )(${LIST})${AFTER}`,
  String.raw`((?:once|until|when|if|after|before|while|unless|sobald|wenn|falls|solange) )(${LIST})(?= (?:(?:is|are|gets|has been|ist|sind|wird) (?:not |nicht )?${DONE}|${DONE} (?:ist|sind)|lands?|merges)(?!\p{L}))`,
  String.raw`(?<!(?:um|at|gegen|ab|bis|vor|nach|am) )()(${LIST})(?= ${VERB})`,
  String.raw`()(${LIST})(?= (?:(?:(?:has|have|needs?) to|must|should) (?:first )?be (?:released|merged|reviewed|approved|closed|rebased|fixed)|(?:muss|müssen|sollte) (?:erst |zuerst |noch |vorher )?(?:released|gemergt|gemerged|gereviewt|reviewt|approved|rebased|geschlossen) werden)(?!\p{L}))`,
].map((x) => new RegExp(String.raw`(?<!\d(?:, | and | und | or | oder | & ))${START}${x}`, 'giu'));

// A number of three digits or more is hardly that of a link by chance, so it needs none of these words, only no sign that
// it counts, names or dates something else.
const LONG_RE = new RegExp(String.raw`${START}([1-9]\d{2,})${END}(?![/_-]\S)`, 'gu');
// "1154, 1155 and 1156 rows"
const MORE_RE = /^(?:(?:, | and | und | or | oder )\d+)+/;
const YEAR_RE = /^(?:19|20)\d\d$/;
const COUNTED = ['about', 'over', 'around', 'approx', 'nearly', 'almost', 'only', 'ca', 'circa', 'etwa', 'rund', 'über', 'fast', 'nur', 'um', 'gegen', '(?<!look(?:s|ed|ing)? )at', 'page', 'line', 'port', 'error', 'code', 'invoice', 'order',
  'ticket', 'case', 'total', 'sum', 'house', 'account', 'phone', 'tel', 'pin', 'commit', 'build', 'version', 'jira', 'gitlab', 'bitbucket', 'linear', 'zeile', 'fehler', 'rechnung', 'bestellung', 'auftrag', 'summe', 'konto', 'plz', 'haus', 'hausnummer', 'chf', 'eur', 'usd',
  '\\p{L}*(?:stra(?:ss|ß)e|weg|gasse|allee)', '\\p{L}+[-_.][\\p{L}\\d._-]+', '\\d[\\d.:]*'].join('|');
const COUNTED_RE = new RegExp(`(?:^|[^\\p{L}\\p{N}_-])(?:${COUNTED})[.:]? $`, 'iu');
const UNIT_RE = new RegExp(String.raw`^ ?(?:[€$£%]|(?:euros?|francs?|franken|dollars?|chf|eur|usd|k?wh|k?m|cm|mm|k?g|[kmg]b|px|ms|s|h|uhr|people|persons?|users?|lines?|rows?|files?|tests?|commits?|branches|issues?|prs?|pages?|items?|pieces?|times|metres?|meters?|miles?|seconds?|years?|leute|personen|gäste|zeilen|dateien|seiten|stück|mal|metern?|sekunden|minuten|jahren?)(?!\p{L})|(?:of|to|von|bis) \d)`, 'iu');

// Verbs in front of "PR 12" that are also names of repositories.
const VERBS = new Set(['build', 'check', 'close', 'deploy', 'fix', 'merge', 'open', 'release', 'review', 'start', 'test', 'update', 'watch']);
const looksLikeRepo = (owner, name) => Boolean(owner) || /[\d._-]/.test(name);

// A task's text as the list shows it, with
// links: [{ at, end, url, how }], not overlapping; how: 'full', 'repo' (web-shop PR 12) or 'short' (PR 12, 12);
// refs: each reference once, { key, name: 'acme/web-shop#12', url, at };
// web: every address the task links to, of GitHub or not, a mail's too, with its place in the text: [{ at, end, url }].
// known: the repositories of all notes (mergeRepos).
export function githubText(task, known = NONE) {
  const { description } = task;
  const refs = new Map();
  const spans = [];
  const pages = [];
  // Same length as the description, with holes where no short mention can be.
  let open = description;
  const hide = (from, to) => { open = open.slice(0, from) + HOLE.repeat(to - from) + open.slice(to); };
  const add = (from, to, full, kind, number, { url, how = 'full' } = {}) => {
    const name = `${full}#${number}`;
    const key = name.toLowerCase();
    if (!refs.has(key)) refs.set(key, { key, name, number, kind, url: `https://github.com/${full}/${kind}/${number}`, from });
    spans.push({ from, to, key, how, url: url ?? refs.get(key).url, page: Boolean(url) });
  };
  const plain = (from, to) => {
    for (const m of description.slice(from, to).matchAll(PLAIN_RE)) {
      const [, o1, r1, kind, n1, o2, r2, n2] = m;
      const text = o1 ? m[0].replace(/[.,;:!?]+$/, '') : m[0];
      const start = from + m.index;
      if (o1) add(start, start + text.length, `${o1}/${r1}`, kind, n1, { url: text });
      else add(start, start + text.length, `${o2}/${r2}`, 'issues', n2);
      hide(start, start + text.length);
    }
  };
  // Addresses that are no reference.
  const bare = (from, to) => {
    for (const m of description.slice(from, to).matchAll(ADDRESS_RE)) {
      const url = m[0].replace(/[.,;:!?]+$/, '');
      if (!URL_RE.test(url)) pages.push({ from: from + m.index, to: from + m.index + url.length, how: 'web', url, page: true });
    }
  };

  let from = 0;
  for (const m of description.matchAll(LINK_RE)) {
    plain(from, m.index);
    bare(from, m.index);
    const [all, label, target] = m;
    const hit = target?.match(URL_RE);
    from = m.index + all.length;
    const [start, end] = [m.index + 1, m.index + 1 + (label?.length ?? 0)];
    // Of a title that names it, only that part is the link.
    const own = hit && ownReference(label, githubPage(target));
    if (hit) add(own ? start + own[0] : m.index, own ? start + own[1] : from, `${hit[1]}/${hit[2]}`, hit[3], hit[4], { url: target.split(/\s/)[0] });
    else if (/^(?:https?|message|file):/i.test(target ?? '')) pages.push({ from: m.index, to: from, how: 'web', url: target.split(/\s/)[0], page: true });
    if (label !== undefined) {
      plain(start, own ? start + own[0] : end);
      if (own) plain(start + own[1], end);
    }
    hide(m.index, from);
  }
  plain(from, description.length);
  bare(from, description.length);
  for (const m of [...open.matchAll(OPAQUE_RE)]) hide(m.index, m.index + m[0].length);

  // A repository with "PR 12" or "#12": the owner is the only one the notes know for it.
  for (const m of [...open.matchAll(NAMED_RE)]) {
    const [all, owner, name, between, number] = m;
    if (!owner && between !== '#' && VERBS.has(name.toLowerCase())) continue;
    // "the app issue 5 people reported"
    const wordy = !owner && !/[\d._-]/.test(name) && / issues? $/i.test(between);
    if (wordy && !AFTER_RE.test(open.slice(m.index + all.length))) continue;
    const owners = known.names.get(name.toLowerCase());
    let full = owner ? owners?.get(owner.toLowerCase()) : owners?.size === 1 && [...owners.values()][0];
    if (!full && owner && (/pr|pull/i.test(between) || /[\d._-]/.test(name)) && known.owners.has(owner.toLowerCase())) full = `${owner}/${name}`;
    // "web-shop #12" can be a repository's number or a tag: only what the task links to anyway.
    if (full && between === ' #' && !refs.has(`${full}#${number}`.toLowerCase())) full = null;
    if (full) add(m.index, m.index + all.length, full, 'issues', number, { how: 'repo' });
    if (full || owners || between === '#' || looksLikeRepo(owner, name)) hide(m.index, m.index + all.length);
  }

  // A number that is that of exactly one of these.
  const target = (number) => {
    const hits = [...refs.values()].filter((r) => r.number === number);
    return hits.length === 1 ? hits[0] : null;
  };
  const short = (re, bare) => {
    for (const m of [...open.matchAll(re)]) {
      const [all, head, list] = m;
      if (head === '#' && (LABEL_RE.test(open.slice(0, m.index)) || FIRST_RE.test(open.slice(m.index + all.length)))) continue;
      if (!bare && head !== '#' && ELSEWHERE_RE.test(open.slice(0, m.index))) continue;
      const numbers = [...list.matchAll(/#?(\d+)/g)];
      const hits = numbers.map((n) => target(n[1]));
      if (bare && hits.includes(null)) continue;
      const start = m.index + head.length;
      // "PR 12 and 30 people": the second number is a mention only like one alone.
      const follows = AFTER_RE.test(open.slice(m.index + all.length));
      for (const [i, n] of numbers.entries()) {
        if (!hits[i] || (i && !bare && !follows)) break;
        const at = i || bare ? start + n.index : m.index;
        const end = start + n.index + n[0].length;
        spans.push({ from: at, to: end, key: hits[i].key, how: 'short', url: hits[i].url });
        hide(at, end);
      }
    }
  };
  if (refs.size) {
    short(MARKED_RE, false);
    for (const re of BARE_RES) short(re, true);
    for (const m of [...open.matchAll(LONG_RE)]) {
      const [number] = m;
      const end = m.index + number.length;
      const hit = target(number);
      if (!hit || YEAR_RE.test(number) || LABEL_RE.test(open.slice(0, m.index)) || COUNTED_RE.test(open.slice(0, m.index)) || UNIT_RE.test(open.slice(end).replace(MORE_RE, ''))) continue;
      spans.push({ from: m.index, to: end, key: hit.key, how: 'short', url: hit.url });
      hide(m.index, end);
    }
  }
  const { text, links, starts, web } = place(description, spans);
  // Where the marks of the others would change what the list shows, it goes without them.
  const all = pages.length ? place(description, [...spans, ...pages].sort((a, b) => a.from - b.from || b.to - a.to)) : { text, web };
  const listed = [...refs.values()].filter((r) => r.kind !== 'discussions').map(({ key, name, url }) => ({ key, name, url, at: starts.get(key) }));
  return { text, links, refs: listed.sort((a, b) => a.at - b.at), web: all.text === text ? all.web : web };
}

// The text the list shows, with where the spans of the description are in it.
function place(description, spans) {
  // The text with a mark at both ends of each link; one inside a title comes after the title's own.
  const marks = spans.flatMap((s, i) => [{ at: s.from, i, mark: OPEN }, { at: s.to, i, mark: CLOSE }]);
  const order = (a, b) => a.at - b.at || (a.mark === b.mark ? (a.mark === OPEN ? 1 : -1) * (a.i - b.i) : a.mark === CLOSE ? -1 : 1);
  marks.sort(order);
  let marked = '';
  let done = 0;
  const opened = [];
  for (const { at, i, mark } of marks) {
    // #12 in a mention is no tag to leave out.
    const piece = mark === OPEN && description[at] === '#' ? description.slice(done, at).replace(/\\$/, '') : description.slice(done, at);
    marked += ['full', 'web'].includes(spans[opened.at(-1)]?.how ?? 'full') ? piece : piece.replace('#', HASH);
    marked += mark;
    if (mark === OPEN) opened.push(i);
    else opened.pop();
    done = at;
  }
  marked += description.slice(done);

  let text = '';
  const links = [];
  const web = [];
  const starts = new Map();
  const inside = [];
  const sequence = marks.filter((x) => x.mark === OPEN).map((x) => spans[x.i]);
  const put = (part) => {
    const span = inside.at(-1);
    const at = text.length;
    text += part.replaceAll(HASH, '#');
    if (span && span.how !== 'web' && part) links.push({ at, end: text.length, url: span.url, how: span.how });
  };
  for (const part of displayText({ description: marked }).split(new RegExp(`([${OPEN}${CLOSE}])`))) {
    if (part === OPEN) {
      const span = sequence.shift();
      if (span.how !== 'short' && !starts.has(span.key)) starts.set(span.key, text.length);
      inside.push({ ...span, at: text.length });
    } else if (part === CLOSE) {
      const { page, at, url } = inside.pop();
      if (page && text.length > at) web.push({ at, end: text.length, url });
    } else put(part);
  }
  return { text, links, starts, web: web.sort((a, b) => a.at - b.at || b.end - a.end) };
}

export const githubRefs = (task, known) => githubText(task, known).refs;
