// A copy of a task with all that is nested under it: open, from today, and without what is of the original only, which are ids, the top 3,
// being active, where one stopped, and that it was finished or cancelled. Cancelled subtasks stay out.
import { DEFAULT_STATUS_TYPES } from './rules.js';
import { clearField, parseTaskLine, setBlockLink, setDate, setStatus, setTag } from './task.js';
import { ACTIVE_TAG, TOP3_TAG } from './views.js';
import { nested } from './where.js';

const FENCE_RE = /^[\s>]*(`{3,}|~{3,})/;
const BLOCK_ID_RE = /(^|\s)\^[a-zA-Z0-9-]+\s*$/;

function copyTask(t, { today, types, inside }) {
  let line = ['TODO', 'NON_TASK'].includes(types.get(t.status) ?? 'TODO') ? t.raw : setStatus(t.raw, ' ');
  for (const name of ['done', 'cancelled']) line = setDate(line, name, null);
  line = setBlockLink(clearField(line, 'id'), null);
  // What waits for another task of the copy would wait for the original of that.
  if (t.dependsOn.some((id) => inside.has(id))) line = clearField(line, 'dependsOn');
  for (const tag of [ACTIVE_TAG, TOP3_TAG]) line = setTag(line, tag, false);
  return setDate(line, 'created', today);
}

// lines: the note; t: the task; tasks: all of the note (core/file.js). Returns [{ line, from: the task it is a copy of, or null }].
export function copyOf(lines, t, tasks, { today, types = DEFAULT_STATUS_TYPES }) {
  const end = t.line + nested(lines, t.line);
  const block = tasks.filter((x) => x.line >= t.line && x.line <= end);
  const at = new Map(block.map((x) => [x.line, x]));
  const stops = new Set(block.map((x) => x.where?.line));
  // 🆔, not the id a task has here.
  const inside = new Set(block.map((x) => parseTaskLine(x.raw).id).filter(Boolean));
  const out = [];
  let fence = null;
  for (let i = t.line; i <= end; i += 1) {
    const task = at.get(i);
    if (!fence && (stops.has(i) || (task && task !== t && types.get(task.status) === 'CANCELLED'))) {
      i += nested(lines, i);
      continue;
    }
    if (task) {
      out.push({ line: copyTask(task, { today, types, inside }), from: task });
      continue;
    }
    const mark = lines[i].match(FENCE_RE)?.[1];
    const code = fence || mark;
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence ? null : mark;
    const line = code ? lines[i] : lines[i].replace(BLOCK_ID_RE, '');
    if (line.trim() || !lines[i].trim()) out.push({ line, from: null });
  }
  while (!out.at(-1).line.trim()) out.pop();
  return out;
}
