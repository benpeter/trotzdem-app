// Where you stopped on a task, as one bullet under its line: "- ⏸️ page 4, the table". Without a
// checkbox it is no task, and any Markdown app shows it as a note on the task. The first small step of a task that was put
// off again and again stands in the same place: "- 👣 find the key".
const WHERE_RE = /^([\s>]*)[-*+] +(⏸\uFE0F?|👣)(?: +(.*?))?\s*$/u;
const ITEM_RE = /^([\s>]*)([-*+]|[0-9]+[.)])(?: |$)/;

// { indent, marker } of a list item, else null.
export function listItem(line) {
  const m = line.match(ITEM_RE);
  return m && { indent: m[1], marker: m[2] };
}

// Columns of an indentation, a tab up to the next fourth one.
export const columns = (indent) => [...indent].reduce((n, c) => (c === '\t' ? n + 4 - (n % 4) : n + 1), 0);

export function parseWhere(line) {
  const m = line.match(WHERE_RE);
  return m && { indent: m[1], text: m[3] ?? '', step: m[2] === '👣' };
}

const inside = (outer, inner) => (inner?.indent.startsWith(outer.indent) && columns(inner.indent) > columns(outer.indent)
  ? inner.indent.slice(outer.indent.length) : null);

// One step of indentation below line i: as the bullets under it have it, else as the first nested
// ones of the note, else a tab.
function step(lines, i) {
  const items = lines.map(listItem);
  const steps = items.map((item, k) => item && inside(item, items[k + 1])).filter(Boolean);
  return inside(items[i], items[i + 1]) ?? steps[0] ?? '\t';
}

// The bullet for the task on line i of a note.
export function whereLine(lines, i, text, { step: first = false } = {}) {
  const { indent, marker } = listItem(lines[i]);
  const by = step(lines, i);
  // Less than the width of the task's own bullet would not be under it.
  const enough = by.includes('\t') ? by : by.padEnd(marker.length + 1);
  return `${indent}${enough}${marker.length > 1 ? '-' : marker} ${first ? '👣' : '⏸️'} ${text}`;
}

const INDENT_RE = /^[\s>]*/;

// How many of the lines after line i are nested under its list item, blank ones between them too.
export function nested(lines, i) {
  const width = columns(listItem(lines[i])?.indent ?? '');
  let count = 0;
  for (let k = i + 1; k < lines.length; k += 1) {
    if (!lines[k].replace(/[\s>]/g, '')) continue;
    if (columns(lines[k].match(INDENT_RE)[0]) <= width) break;
    count = k - i;
  }
  return count;
}

// The lines that were nested under a task with this indentation, one level up.
export function outdent(lines, indent) {
  const first = lines.find((l) => l.trim())?.match(INDENT_RE)[0] ?? '';
  return lines.map((l) => (l.startsWith(first) ? indent + l.slice(first.length) : l.trim() ? indent + l.trimStart() : l));
}
