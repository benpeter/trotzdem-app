// One obsidian-tasks line: parse it the way obsidian-tasks 8.4 does
// (src/Task/Task.ts extractTaskComponents, src/TaskSerializer/DefaultTaskSerializer.ts deserialize)
// and edit it in place, touching as little of the line as possible.

// The text may have a line separator or a lone carriage return in it, which a dot doesn't match.
const TASK_RE = /^([\s\t>]*)([-*+]|[0-9]+[.)]) +\[(.)\] *([^]*)/u;
const STATUS_RE = /^([\s\t>]*(?:[-*+]|[0-9]+[.)]) +\[)./u;
const BLOCK_LINK_RE = / \^[a-zA-Z0-9-]+$/u;
export const TAG_CHARS = '[^ \\r\\u2028\\u2029!@#$%^&*(),.?":{}|<>]';
const HASHTAGS_RE = new RegExp(`(^|\\s)#${TAG_CHARS}+`, 'g');
const HASHTAG_END_RE = new RegExp(`(^|\\s)#${TAG_CHARS}+$`);
const DATE = '(\\d{4}-\\d{2}-\\d{2})';
const ID = '[a-zA-Z0-9-_]+';

const field = (symbols, value) => new RegExp(`${symbols}\\uFE0F?${value ? ` *${value}` : ''}$`);

// Extraction order of one pass of the obsidian-tasks loop.
const FIELDS = [
  ['priority', field('(🔺|⏫|🔼|🔽|⏬)', '')],
  ['done', field('✅', DATE)],
  ['cancelled', field('❌', DATE)],
  ['due', field('(?:📅|📆|🗓)', DATE)],
  ['scheduled', field('(?:⏳|⌛)', DATE)],
  ['start', field('🛫', DATE)],
  ['created', field('➕', DATE)],
  ['recurrence', field('🔁', '([a-zA-Z0-9, !]+)')],
  ['onCompletion', field('🏁', '([a-zA-Z]+)')],
  ['tag', HASHTAG_END_RE],
  ['id', field('🆔', `(${ID})`)],
  ['dependsOn', field('⛔', `(${ID}( *, *${ID} *)*)`)],
];

const PRIORITY_BY_SYMBOL = { '🔺': '0', '⏫': '1', '🔼': '2', '🔽': '4', '⏬': '5' };
const SYMBOL_BY_PRIORITY = { 0: '🔺', 1: '⏫', 2: '🔼', 4: '🔽', 5: '⏬' };
const DATE_SYMBOL = { due: '📅', scheduled: '⏳', start: '🛫', created: '➕', done: '✅', cancelled: '❌' };

export const NO_PRIORITY = '3';

export function parseTaskLine(line) {
  const m = line.match(TASK_RE);
  if (!m) return null;
  const tail = m[4].trimStart();
  const bodyStart = line.length - tail.length;
  const body = m[4].trim();
  const blockLink = body.match(BLOCK_LINK_RE)?.[0] ?? '';
  const fields = blockLink ? body.replace(BLOCK_LINK_RE, '').trim() : body;

  const task = {
    indent: m[1], marker: m[2], status: m[3], blockLink, blockId: blockLink ? blockLink.slice(2) : null,
    priority: NO_PRIORITY, due: null, scheduled: null, start: null, created: null,
    done: null, cancelled: null, recurrence: null, onCompletion: null, id: null, dependsOn: [],
  };
  const spans = [];
  let rest = fields;
  let trailingTags = '';
  let matched;
  let runs = 0;
  do {
    matched = false;
    for (const [name, re] of FIELDS) {
      const fm = rest.match(re);
      if (!fm) continue;
      const next = rest.replace(re, '').trim();
      spans.push({ name, start: next.length, end: rest.length });
      if (name === 'priority') task.priority = PRIORITY_BY_SYMBOL[fm[1]];
      else if (name === 'tag') trailingTags = trailingTags ? `${fm[0].trim()} ${trailingTags}` : fm[0].trim();
      else if (name === 'dependsOn') task.dependsOn = fm[1].replace(/ /g, '').split(',').filter(Boolean);
      else task[name] = fm[1].trim();
      rest = next;
      matched = true;
    }
    runs += 1;
  } while (matched && runs <= 20);

  task.core = rest;
  task.description = trailingTags ? `${rest}${rest ? ' ' : ''}${trailingTags}` : rest;
  task.tags = task.description.match(HASHTAGS_RE)?.map((t) => t.trim()) ?? [];
  Object.defineProperty(task, 'edit', { value: { line, bodyStart, body, fields, spans } });
  return task;
}

// Rebuild a line from new field text, keeping prefix, block link and suffix.
function rebuild(t, fields) {
  const { line, bodyStart, body } = t.edit;
  return line.slice(0, bodyStart) + fields.trim() + t.blockLink + line.slice(bodyStart + body.length);
}

function mustParse(line) {
  const t = parseTaskLine(line);
  if (!t) throw new Error(`not a task line: ${line}`);
  return t;
}

// Where new tags and the priority go: after the description and its tags, before the first field.
function insertionPoint(t) {
  const starts = t.edit.spans.filter((s) => s.name !== 'tag').map((s) => s.start);
  return starts.length ? Math.min(...starts) : t.edit.fields.length;
}

const insertAt = (s, i, text) => s.slice(0, i) + text + s.slice(i);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const tagRe = (pattern) => new RegExp(`(^|\\s)${pattern}(?=[\\s!@#$%^&*(),.?":{}|<>]|$)`, 'g');

function removeTags(line, pattern) {
  const t = mustParse(line);
  return rebuild(t, t.edit.fields.replace(tagRe(pattern), '').replace(/ {2,}/g, ' '));
}

export function setTag(line, tag, on) {
  if (!on) return removeTags(line, escapeRe(tag));
  const t = mustParse(line);
  if (t.tags.includes(tag)) return line;
  const at = insertionPoint(t);
  return rebuild(t, insertAt(t.edit.fields, at, `${at ? ' ' : ''}${tag}`));
}

export function setTier(line, tier) {
  const cleared = removeTags(line, '#(?:now|next|later)');
  return tier ? setTag(cleared, `#${tier}`, true) : cleared;
}

export function setArea(line, area) {
  const cleared = removeTags(line, `#a/${TAG_CHARS}+`);
  return area ? setTag(cleared, `#a/${area}`, true) : cleared;
}

function removeSpans(t, name) {
  let fields = t.edit.fields;
  const spans = t.edit.spans.filter((s) => s.name === name).sort((a, b) => b.start - a.start);
  for (const s of spans) fields = fields.slice(0, s.start) + fields.slice(s.end);
  return fields;
}

// The value obsidian-tasks uses is the leftmost occurrence, which the loop records last.
function effectiveSpan(t, name) {
  return t.edit.spans.filter((s) => s.name === name).at(-1);
}

export function setDate(line, name, value) {
  const symbol = DATE_SYMBOL[name];
  if (!symbol) throw new Error(`unknown date field: ${name}`);
  const t = mustParse(line);
  if (!value) return rebuild(t, removeSpans(t, name));
  const span = effectiveSpan(t, name);
  const { fields } = t.edit;
  if (!span) return rebuild(t, `${fields}${fields ? ' ' : ''}${symbol} ${value}`);
  return rebuild(t, `${fields.slice(0, span.start)}${span.start ? ' ' : ''}${symbol} ${value}${fields.slice(span.end)}`);
}

// Takes a field off the line: id, dependsOn or any other the parser knows.
export function clearField(line, name) {
  const t = mustParse(line);
  return rebuild(t, removeSpans(t, name));
}

export function setPriority(line, priority) {
  const t = mustParse(line);
  if (priority === NO_PRIORITY || !SYMBOL_BY_PRIORITY[priority]) return rebuild(t, removeSpans(t, 'priority'));
  const symbol = SYMBOL_BY_PRIORITY[priority];
  const span = effectiveSpan(t, 'priority');
  const { fields } = t.edit;
  if (span) return rebuild(t, `${fields.slice(0, span.start)}${span.start ? ' ' : ''}${symbol}${fields.slice(span.end)}`);
  const at = insertionPoint(t);
  return rebuild(t, insertAt(fields, at, `${at ? ' ' : ''}${symbol}`));
}

export function setRecurrence(line, rule) {
  const t = mustParse(line);
  if (!rule) return rebuild(t, removeSpans(t, 'recurrence'));
  const span = effectiveSpan(t, 'recurrence');
  const { fields } = t.edit;
  if (!span) return rebuild(t, `${fields}${fields ? ' ' : ''}🔁 ${rule}`);
  return rebuild(t, `${fields.slice(0, span.start)}${span.start ? ' ' : ''}🔁 ${rule}${fields.slice(span.end)}`);
}

export function setProject(line, project) {
  const cleared = removeTags(line, `#p/${TAG_CHARS}+`);
  return project ? setTag(cleared, `#p/${project}`, true) : cleared;
}

export function setStatus(line, symbol) {
  mustParse(line);
  return line.replace(STATUS_RE, (_, prefix) => prefix + symbol);
}

export function setBlockLink(line, id) {
  const t = mustParse(line);
  const { bodyStart, body, fields } = t.edit;
  return line.slice(0, bodyStart) + fields + (id ? ` ^${id}` : '') + line.slice(bodyStart + body.length);
}

// Like Tasks: a done task has no cancelled date.
export const complete = (line, today) => setDate(setDate(setStatus(line, 'x'), 'cancelled', null), 'done', today);
export const cancel = (line, today) => setDate(setStatus(line, '-'), 'cancelled', today);

export function setText(line, text) {
  const t = mustParse(line);
  const rest = t.edit.fields.slice(t.core.length);
  return rebuild(t, text.trim() + (text.trim() && rest && !/^\s/.test(rest) ? ' ' : '') + rest);
}

export function displayText(task) {
  return task.description
    .replace(HASHTAGS_RE, ' ')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/(?<!\\)\[((?:\\.|[^\]\\])+)\]\([^)]*\)/g, '$1')
    .replace(/\\([[\]#])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export const newTaskLine = (text, today) => `- [ ] ${text.trim()} ➕ ${today}`;
