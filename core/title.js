// A task's title: its text as the list shows it, without tags, dates and other fields, and links by
// their label. A new title goes back onto the line word by word, so tags stay where they are and
// links keep their target; a link goes only when all of its label does.
import { escapeLabel } from './links.js';
import { githubPage, ownReference } from './mentions.js';
import { parseTaskLine, setText, TAG_CHARS } from './task.js';

const SEGMENT_RE = new RegExp(
  `\\[\\[([^\\]|]+)(?:\\|([^\\]]+))?\\]\\]|(?<!\\\\)\\[((?:\\\\.|[^\\]\\\\])+)\\]\\(([^)]*)\\)|(?<=^|\\s)#${TAG_CHARS}+`,
  'g',
);
// In a line, an escaped bracket or # is one word too; the title has it without the backslash.
const RAW_RE = /\\[[\]#]|\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
const TOKEN_RE = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
const isSpace = (s) => /^\s/.test(s);

function mustParse(line) {
  const t = parseTaskLine(line);
  if (!t) throw new Error(`not a task line: ${line}`);
  return t;
}

// The text before the fields as text, links and tags; every word of the text and of the link labels
// is a token, and the title is those tokens with each run of spaces as one.
function model(core) {
  const segs = [];
  let at = 0;
  const text = (raw) => segs.push({ kind: 'text', raw, content: raw });
  for (const m of core.matchAll(SEGMENT_RE)) {
    if (m.index > at) text(core.slice(at, m.index));
    if (m[1] !== undefined) segs.push({ kind: 'wiki', raw: m[0], target: m[1], content: m[2] ?? m[1] });
    else if (m[3] !== undefined) segs.push({ kind: 'link', raw: m[0], url: m[4], label: m[3], content: m[3].replace(/\\([[\]#])/g, '$1') });
    else segs.push({ kind: 'tag', raw: m[0] });
    at = m.index + m[0].length;
  }
  if (at < core.length) text(core.slice(at));
  const words = [];
  for (const seg of segs) {
    seg.tokens = (seg.content?.match(seg.kind === 'text' ? RAW_RE : TOKEN_RE) ?? []).map((t) => ({ seg, raw: t, text: t.length === 2 && t[0] === '\\' ? t[1] : t, del: false, before: '', after: '' }));
    for (const tok of seg.tokens) {
      const last = words.at(-1);
      if (isSpace(tok.text) && last?.space) last.toks.push(tok);
      else words.push({ text: isSpace(tok.text) ? ' ' : tok.text, space: isSpace(tok.text), toks: [tok] });
    }
  }
  while (words[0]?.space) words.shift();
  while (words.at(-1)?.space) words.pop();
  return { segs, words };
}

const tokens = (s) => (s.match(TOKEN_RE) ?? []).map((t) => (isSpace(t) ? ' ' : t)).join('').trim().match(TOKEN_RE) ?? [];

export const taskTitle = (line) => model(mustParse(line).core).words.map((w) => w.text).join('');

// Keep, delete and insert steps that turn a into b, deletions first where both would do.
function diff(a, b) {
  const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const steps = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      steps.push({ keep: i });
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && L[i + 1][j] >= L[i][j + 1])) steps.push({ del: i++ });
    else steps.push({ ins: b[j++] });
  }
  return steps;
}

// Of a title that names the pull request it links to, only the reference stays the link.
function renderLink(seg, label) {
  const page = githubPage(seg.url);
  const [from, to] = (page && ownReference(label, page)) ?? [0, label.length];
  return `${label.slice(0, from)}[${label.slice(from, to)}](${seg.url})${label.slice(to)}`;
}

function render(seg) {
  const content = seg.tokens.map((t) => t.before + (t.del ? '' : t.raw) + t.after).join('');
  if (seg.kind === 'text') return content;
  if (!content.trim()) return '';
  if (seg.kind === 'link') return renderLink(seg, content === seg.content ? seg.label : escapeLabel(content));
  if (content === seg.content) return seg.raw;
  return content === seg.target ? `[[${seg.target}]]` : `[[${seg.target}|${content}]]`;
}

export function setTitle(line, title) {
  const t = mustParse(line);
  const { segs, words } = model(t.core);
  const next = tokens(title);
  if (words.map((w) => w.text).join('') === next.join('')) return line;
  const linkOnly = words.length > 0 && words.every((w) => w.toks.every((tok) => tok.seg.kind !== 'text'));
  const added = new Map(); // a new text segment after a segment (null: at the start)
  let prev = null;
  let hunk = { dels: [], ins: '' };
  const flush = (nextWord) => {
    const { dels, ins } = hunk;
    hunk = { dels: [], ins: '' };
    for (const w of dels) for (const tok of w.toks) tok.del = true;
    if (!ins) return;
    if (dels.length) {
      const toks = dels.flatMap((w) => w.toks);
      const into = toks.find((tok) => tok.seg.kind === 'text') ?? toks[0];
      into.before += ins;
      return;
    }
    const p = prev?.toks.at(-1);
    const n = nextWord?.toks[0];
    if (p && (p.seg === n?.seg || p.seg.kind === 'text' || (linkOnly && !n))) p.after += ins;
    else if (n && (n.seg.kind === 'text' || linkOnly)) n.before = ins + n.before;
    else added.set(p ? p.seg : null, (added.get(p ? p.seg : null) ?? '') + ins);
  };
  for (const step of diff(words.map((w) => w.text), next)) {
    if (step.keep !== undefined) {
      flush(words[step.keep]);
      prev = words[step.keep];
    } else if (step.del !== undefined) hunk.dels.push(words[step.del]);
    else hunk.ins += step.ins;
  }
  flush(null);
  // A tag needs a space on both sides; the spaces it had may have gone with the words around it.
  let core = added.get(null) ?? '';
  let afterTag = false;
  for (const seg of segs) {
    const s = seg.kind === 'tag' ? seg.raw : render(seg);
    core += seg.kind === 'tag' || (afterTag && s && !isSpace(s)) ? ` ${s}` : s;
    afterTag = seg.kind === 'tag' || (afterTag && !s);
    if (added.has(seg)) core += added.get(seg);
  }
  return setText(line, core.replace(/\s+/g, ' ').trim());
}

// The whole line after the checkbox: the text with its tags, dates, fields and block link.
export const taskBody = (line) => mustParse(line).edit.body;

export function setBody(line, body) {
  const { bodyStart, body: old } = mustParse(line).edit;
  return line.slice(0, bodyStart) + body.trim() + line.slice(bodyStart + old.length);
}
