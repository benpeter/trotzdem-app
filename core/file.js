// Tasks of one markdown file, with what the TRO filter needs: line, heading, frontmatter flag, and the
// area its folder stands for (folders, core/rules.js), where you stopped (core/where.js), and its subtasks: the tasks nested
// under it. A subtask has parents (the ids, nearest first), parent ({ id, text }) and inherited: the { tier, area, project } it
// lacks, from the nearest that has one, and wf: that one waits. A task with subtasks has subs: { done, all: of those right
// under it, without cancelled ones, open: the ids of all open ones however deep, lines: they take with where one stopped }.
import { areaFromPath, inTroScope, isTroTask, DEFAULT_STATUS_TYPES } from './rules.js';
import { displayText, parseTaskLine } from './task.js';
import { INDENT_RE, columns, listItem, nested, parseWhere } from './where.js';

const TIER_RE = /^#(now|next|later)$/;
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

const own = (t) => ({
  tier: t.tags.map((x) => x.match(TIER_RE)?.[1]).find(Boolean) ?? null,
  area: t.tags.find((x) => x.startsWith('#a/'))?.slice(3) ?? null,
  project: t.tags.find((x) => x.startsWith('#p/'))?.slice(3) ?? null,
  wf: t.tags.includes('#wf'),
});

// What a task takes from the ones it is under, nearest first.
function inherit(t, above) {
  const mine = own(t);
  const theirs = above.map(own);
  const from = (key) => (mine[key] ? null : theirs.map((x) => x[key]).find(Boolean) ?? null);
  // The nearest that says whether it waits or has a tier decides.
  const settles = [mine, ...theirs].find((x) => x.wf || x.tier);
  return { tier: from('tier'), area: from('area'), project: from('project'), wf: Boolean(settles && settles !== mine && settles.wf) };
}

// types: what each status symbol stands for (core/rules.js).
export function parseFile(path, text, folders = {}, types = DEFAULT_STATUS_TYPES) {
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
    const [indent] = line.match(INDENT_RE);
    // What is no list item ends those it is not under.
    if (indent.length < line.length && !listItem(line)) above = above.filter((x) => x.width < columns(indent));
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
    if (t) tasks.push(Object.assign(t, { parents: [], parent: null, inherited: null, subs: null, path, line: i, raw: line, header, id: `${path}:${i}`, fileDoNotTrack: doNotTrackTasks, folderArea, where: null }));
    const item = listItem(line);
    if (!item) continue;
    const width = columns(item.indent);
    above = above.filter((x) => x.width < width);
    const parent = above.at(-1)?.task;
    const over = t ? above.map((x) => x.task).filter(Boolean).reverse() : [];
    if (over.length) Object.assign(t, { parents: over.map((x) => x.id), parent: { id: over[0].id, text: displayText(over[0]) }, inherited: inherit(t, over) });
    const where = parent && !parent.where && parseWhere(line);
    if (where) parent.where = { line: i, raw: line, text: where.text, ...(where.step ? { step: true } : {}) };
    above.push({ width, task: t || null });
  }
  // The lines under a task, without where you stopped.
  for (const t of tasks) t.under = lines.slice(t.line + 1, t.line + 1 + nested(lines, t.line)).filter((l) => l.trim()).length - (t.where ? 1 : 0);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const t of tasks.filter((x) => x.parents.length && inTroScope(x))) {
    const type = types.get(t.status) ?? 'TODO';
    if (type === 'NON_TASK' || type === 'CANCELLED') continue;
    t.parents.forEach((id, i) => {
      const subs = (byId.get(id).subs ??= { done: 0, all: 0, open: [], lines: 0 });
      if (!i) {
        subs.all += 1;
        subs.done += type === 'DONE' ? 1 : 0;
      }
      if (!isTroTask(t, types)) return;
      subs.open.push(t.id);
      subs.lines += t.where ? 2 : 1;
    });
  }
  return { path, doNotTrackTasks, tasks };
}
