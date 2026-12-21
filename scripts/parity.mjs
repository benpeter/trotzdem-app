// Compare core's view of a vault with the obsidian-tasks cache of a running Obsidian.
// Usage: node scripts/parity.mjs <vault dir> <vault name> [--all]   (read-only; --all: every task, not only open TRO ones)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scanVault } from '../server/vault.js';
import { isTroTask, statusTypesFromSettings } from '../core/rules.js';

const args = process.argv.slice(2);
const all = args.includes('--all');
const [root, name = 'vault'] = args.filter((a) => a !== '--all');
const cli = process.env.OBSIDIAN_BIN ?? '/Applications/Obsidian.app/Contents/MacOS/Obsidian';
const code = `const tasks = app.plugins.plugins['obsidian-tasks-plugin'].cache.tasks.filter(t => { if (${all}) return true;
  const loc = t.taskLocation; const fm = loc._tasksFile._frontmatter;
  if (fm && (fm.doNotTrackTasks === true || fm.doNotTrackTasks === 'true')) return false;
  if (loc.path.includes('Templates/')) return false;
  if (loc.path.includes('copilot/copilot-conversations')) return false;
  if (loc._precedingHeader && /day plan/i.test(loc._precedingHeader)) return false;
  if (t.tags.includes('#ignore')) return false;
  if (t.tags.includes('#l')) return false;
  if ('iInbpScl"'.includes(t.statusCharacter)) return false;
  if (t.status.type !== 'TODO') return false;
  return true; });
JSON.stringify(tasks.map(t => ({ id: t.taskLocation.path + ':' + t.taskLocation.lineNumber, description: t.description,
  tags: t.tags, priority: t.priority, due: t.dueDate ? t.dueDate.format('YYYY-MM-DD') : null,
  start: t.startDate ? t.startDate.format('YYYY-MM-DD') : null, recurrence: t.recurrence ? t.recurrence.toText() : null })))`;
const out = execFileSync(cli, [`vault=${name}`, 'eval', `code=${code}`], { encoding: 'utf8', maxBuffer: 64 << 20 });
const theirs = new Map(JSON.parse(out.replace(/^=> /, '')).map((t) => [t.id, t]));

const settings = JSON.parse(readFileSync(join(root, '.obsidian/plugins/obsidian-tasks-plugin/data.json'), 'utf8'));
const types = statusTypesFromSettings(settings.statusSettings);
const ours = new Map((await scanVault(root)).flatMap((f) => f.tasks).filter((t) => all || isTroTask(t, types)).map((t) => [t.id, t]));

const onlyTheirs = [...theirs.keys()].filter((id) => !ours.has(id));
const onlyOurs = [...ours.keys()].filter((id) => !theirs.has(id));
const diffs = [];
for (const [id, a] of theirs) {
  const b = ours.get(id);
  if (!b) continue;
  for (const k of ['description', 'priority', 'due', 'start']) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) diffs.push({ id, k, theirs: a[k], ours: b[k] });
  }
  if (JSON.stringify(a.tags) !== JSON.stringify(b.tags)) diffs.push({ id, k: 'tags', theirs: a.tags, ours: b.tags });
  if (Boolean(a.recurrence) !== Boolean(b.recurrence)) diffs.push({ id, k: 'recurrence', theirs: a.recurrence, ours: b.recurrence });
}
console.log(JSON.stringify({ theirs: theirs.size, ours: ours.size, onlyTheirs, onlyOurs, diffs: diffs.slice(0, 40), diffCount: diffs.length }, null, 1));
