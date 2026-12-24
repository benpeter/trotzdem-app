import { githubPage } from './mentions.js';

// Links in task text: to tasks, mails, Slack and web pages.
// A link to a task: tro://task/<block id>?file=<path>. The block id (^id at the end of the line,
// what Obsidian links to as well) names the task; the file is a hint, so a link still finds a task
// that moved to another note as long as its id is the only one of its kind. A surface on the web
// can use the same path and query: https://<host>/task/<block id>?file=<path>.
const BLOCK_ID_RE = /^[a-zA-Z0-9-]+$/;

export function taskUrl({ path, blockId }) {
  if (!blockId) return null;
  return `tro://task/${blockId}?file=${path.split('/').map(encodeURIComponent).join('/')}`;
}

export function parseTaskUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'tro:' || url.host !== 'task') return null;
  const blockId = decodeURIComponent(url.pathname.slice(1));
  if (!BLOCK_ID_RE.test(blockId)) return null;
  return { blockId, path: url.searchParams.get('file') };
}

// Links to a mail: Mail's message: URLs (message://%3C<Message-ID>%3E).
const MAIL_RE = /\b(message:(?:\/\/)?%3C[^\s)\]]+)/i;

export const mailLink = (text) => text.match(MAIL_RE)?.[1] ?? null;

// Links to Slack: a conversation (/archives/<id>) or a message in it (/p<ts>; a reply in a thread
// adds ?thread_ts=…).
const SLACK_RE = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)?\.slack\.com\/archives\/[A-Z0-9]+(?:\/p\d+(?:\?[^\s)\]]*)?)?/;

export const slackLink = (text) => text.match(SLACK_RE)?.[0] ?? null;

// The link a task opens: its mail, its Slack link, else its first web link (a markdown link or a
// bare URL, without the punctuation after it).
const WEB_RE = /\]\(((?:https?|file):\/\/[^\s)]+)\)|(?<![(\w])(https?:\/\/[^\s)\]>]+)/;

export function firstLink(text) {
  const web = text.match(WEB_RE);
  return mailLink(text) ?? slackLink(text) ?? (web ? web[1] ?? web[2].replace(/[.,;:!?]+$/, '') : null);
}

// A task text for a mail: its subject linking to the message by its Message-ID. Brackets and
// #numbers ("PR #12") are escaped so they stay text, not tags.
export const escapeLabel = (s) => s.replace(/[[\]]/g, '\\$&').replace(/(^|\s)#/g, '$1\\#');
export const encodeParens = (url) => url.replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encodeId = (id) => encodeParens(encodeURI(id));

export function mailTaskText({ subject = '', messageId }) {
  if (!messageId) return null;
  const label = subject.replace(/\s+/g, ' ').trim() || '(no subject)';
  return `[${escapeLabel(label)}](message://%3C${encodeId(messageId)}%3E)`;
}

// What GitHub writes behind the title of a pull request, an issue or a discussion, in either order, also as a browser
// translates it.
const REPO = String.raw` · [\w.-]+\/[\w.-]+`;
const added = (number) => new RegExp(String.raw`^(.*?)(?:${REPO})? · (Pull[ -]Request|Pull-Anfrage|Issue|Problem|Discussion|Diskussion) (?:#|Nr\. ?)${number}(?:${REPO})?(?: · GitHub)?$`, 'i');
const AUTHOR_RE = / (?:by|von) [\w-]+(?:\[bot\])?$/;

// In plain text brackets matter to Markdown only where a link could begin.
export const escapeText = (s) => (/[[\]]/.test(s.replace(/\[[^[\]^][^[\]]*\](?!\()/g, '')) ? escapeLabel(s) : s.replace(/(^|\s)#/g, '$1\\#'));

// Its title, and the reference as the link: Fix the header [acme/web#12](https://github.com/acme/web/pull/12).
function githubTaskText(title, url, { owner, name, kind, number }) {
  const all = title.replace(/\s+/g, ' ').trim();
  const m = all.match(added(number));
  const own = m ? (kind === 'pull' ? m[1].replace(AUTHOR_RE, '') : m[1]) : all;
  const at = new URL(url);
  at.searchParams.delete('notification_referrer_id');
  const link = `[${owner}/${name}#${number}](${encodeParens(at.href.replace(/\/$/, ''))})`;
  return `${escapeText(own.trim())} ${link}`.trim();
}

// A task text for a web page (the Mac app's shortcut in a browser): its title linking to it, else its
// address without the scheme. Only web pages count, not a browser's own pages or files.
const PAGE_RE = /^https?:\/\/\S+$/i;

export function pageTaskText({ title = '', url }) {
  if (typeof url !== 'string' || !PAGE_RE.test(url)) return null;
  const page = githubPage(url);
  if (page) return githubTaskText(title, url, page);
  const label = title.replace(/\s+/g, ' ').trim() || url.replace(/^https?:\/\//i, '');
  return `[${escapeLabel(label)}](${encodeParens(url)})`;
}

// A task text for what is selected in an app: on one line, up to a word near LONGEST, linking to the page or the document it is in
// when the app says which (url, with the page's title).
const LONGEST = 300;
const MARK_RE = /^(?:[-*+•‣◦]|\d+[.)])\s+(?:\[.\]\s+)?/;
export function selectionTaskText({ text, title = '', url } = {}) {
  if (typeof text !== 'string') return null;
  let words = text.replace(/\s+/g, ' ').trim().replace(MARK_RE, '');
  if (!words) return null;
  if (words.length > LONGEST) words = `${words.slice(0, LONGEST + 1).replace(/\s+\S*$/, '').slice(0, LONGEST)}…`;
  const from = typeof url === 'string' && !words.includes(url) ? sourceLink(title, url) : null;
  return [escapeText(words), from].filter(Boolean).join(' ');
}

function sourceLink(title, url) {
  const isFile = /^file:\/\/\/?\S+$/i.test(url);
  if ((!isFile && !PAGE_RE.test(url)) || !URL.canParse(url)) return null;
  const { host, pathname } = new URL(url);
  const page = githubPage(url);
  if (page) return `[${page.owner}/${page.name}#${page.number}](${encodeParens(url)})`;
  let label = title.replace(/\s+/g, ' ').trim() || host.replace(/^www\./, '');
  if (isFile) {
    const last = pathname.split('/').filter(Boolean).pop();
    if (!last) return null;
    try { label = decodeURIComponent(last); } catch { label = last; }
  }
  return `[${escapeLabel(label)}](${encodeParens(url)})`;
}

// Where o opens a task's note in Obsidian, by what the vault has (Vault.obsidian); null without Obsidian.
export function obsidianUrl(kind, { vault, path, line }) {
  const [v, file] = [vault, path].map(encodeURIComponent);
  if (kind === 'line') return `obsidian://adv-uri?vault=${v}&filepath=${file}&line=${line + 1}`;
  return kind === 'note' ? `obsidian://open?vault=${v}&file=${file}` : null;
}
