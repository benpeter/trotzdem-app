// Tasks of one markdown file, with what the TRO filter needs: line, heading, frontmatter flag, and the
// area its folder stands for (folders, core/rules.js), and where you stopped (core/where.js).
import { areaFromPath } from './rules.js';
import { parseTaskLine } from './task.js';
import { columns, listItem, nested, parseWhere } from './where.js';

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
// Obsidian only flags a list item as a task when text follows the checkbox (unlike the plugin regex).
const TASK_ITEM_RE = /^[\s\t>]*(?:[-*+]|[0-9]+[.)]) +\[.\]\s+\S/u;
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

function readFrontmatter(lines) {
  if (lines[0] !== '---') return { end: 0, doNotTrackTasks: false };
  const close = lines.indexOf('---', 1);
  if (close < 0) return { end: 0, doNotTrackTasks: false };
  let doNotTrackTasks = false;
  for (const l of lines.slice(1, close)) {
    const m = l.match(/^doNotTrackTasks:\s*(.*?)\s*$/);
    if (m) doNotTrackTasks = ['true', "'true'", '"true"'].includes(m[1]);
  }
  return { end: close + 1, doNotTrackTasks };
}

export function parseFile(path, text, folders = {}) {
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const { end, doNotTrackTasks } = readFrontmatter(lines);
  const folderArea = areaFromPath(path, folders);
  const tasks = [];
  let fence = null;
  let header = null;
  // The list items the line is under, outermost first: { width, task }.
  let above = [];
  for (let i = end; i < lines.length; i += 1) {
    const line = lines[i];
    const f = line.match(FENCE_RE);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.slice(f[0].length).trim()) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const h = line.match(HEADING_RE);
    if (h) {
      header = h[2];
      above = [];
      continue;
    }
    const t = TASK_ITEM_RE.test(line) && parseTaskLine(line);
    if (t) tasks.push(Object.assign(t, { path, line: i, raw: line, header, id: `${path}:${i}`, fileDoNotTrack: doNotTrackTasks, folderArea, where: null }));
    const item = listItem(line);
    if (!item) continue;
    const width = columns(item.indent);
    above = above.filter((x) => x.width < width);
    const parent = above.at(-1)?.task;
    const where = parent && !parent.where && parseWhere(line);
    if (where) parent.where = { line: i, raw: line, text: where.text, ...(where.step ? { step: true } : {}) };
    above.push({ width, task: t || null });
  }
  // The lines under a task, without where you stopped.
  for (const t of tasks) t.under = lines.slice(t.line + 1, t.line + 1 + nested(lines, t.line)).filter((l) => l.trim()).length - (t.where ? 1 : 0);
  return { path, doNotTrackTasks, tasks };
}
