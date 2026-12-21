// Compare core/recurrence.js with the Tasks plugin of a running Obsidian: done on every repeating
// task of the vault (done ones reopened first) and on made-up ones, a set of rules times a set of
// dates. Field order and the wording of the rule are not compared; Tasks rewrites both.
// Usage: node scripts/recurrence-parity.mjs <vault dir> <vault name>   (read-only: the plugin only
// returns the lines; nothing is written)
import { execFileSync } from 'node:child_process';
import rrule from 'rrule';
import { Vault } from '../server/vault.js';
import { completeRepeating, parseRule } from '../core/recurrence.js';
import { parseTaskLine, setStatus } from '../core/task.js';
import { ymd } from '../core/dates.js';

const [root, name = 'vault'] = process.argv.slice(2);
const cli = process.env.OBSIDIAN_BIN ?? '/Applications/Obsidian.app/Contents/MacOS/Obsidian';
const vault = new Vault(root);
await vault.load();

const RULES = [
  'every day', 'every 2 days', 'every weekday', 'every week', 'every 2 weeks', 'every week on Tuesday, Friday', 'every Monday',
  'every month', 'every 3 months', 'every month on the 1st', 'every month on the 31st', 'every month on the last',
  'every month on the 2nd last', 'every year', 'every 2 years', 'every Friday when done', 'every week when done', 'every month when done',
];
const DATES = ['📅 2026-12-15', '📅 2027-01-31', '📅 2028-02-29', '⏳ 2026-12-10 🛫 2026-12-09', '🛫 2026-12-20', '', '🛫 2026-11-28 📅 2026-11-30'];
const made = RULES.flatMap((r) => DATES.map((d) => `- [ ] Made up #now 🔁 ${r} ${d}`.trim()));
const extras = [
  '- [ ] Ids 🆔 w1 ⛔ s2 🔁 every week 📅 2026-12-15 ^tro-ab12',
  '- [ ] Created ⏫ 🔁 every month ➕ 2026-11-01 📅 2026-12-01',
  '- [ ] Delete 🔁 every week 📅 2026-12-15 🏁 delete',
  '- [ ] Keep 🔁 every week 📅 2026-12-15 🏁 keep',
  '- [ ] One-off 📅 2026-12-15 🏁 delete',
];
const cases = [
  ...vault.allTasks().filter((t) => t.recurrence).map((t) => [setStatus(t.raw, ' '), t.path]),
  ...[...made, ...extras].map((l) => [l, 'Made up.md']),
];

const code = `const api = app.plugins.plugins['obsidian-tasks-plugin'].apiV1;
JSON.stringify(${JSON.stringify(cases)}.map(([l, p]) => api.executeToggleTaskDoneCommand(l, p)))`;
const out = execFileSync(cli, [`vault=${name}`, 'eval', `code=${code}`], { encoding: 'utf8', maxBuffer: 64 << 20 });
const theirs = JSON.parse(out.replace(/^=> /, ''));

const ruleOf = (r) => {
  const p = parseRule(r);
  return p ? new rrule.RRule(p.options).toText() + (p.whenDone ? ' when done' : '') : r;
};
const FIELDS = ['status', 'priority', 'due', 'scheduled', 'start', 'created', 'done', 'cancelled', 'onCompletion', 'id', 'blockId'];
const shape = (line) => {
  const t = parseTaskLine(line);
  return {
    ...Object.fromEntries(FIELDS.map((k) => [k, t[k] ?? null])),
    text: t.description.replace(/\s+/g, ' ').trim(), dependsOn: t.dependsOn.join(','), recurrence: t.recurrence && ruleOf(t.recurrence),
  };
};

const today = ymd(new Date());
let same = 0;
const diffs = [];
cases.forEach(([line], i) => {
  let ours;
  try {
    ours = completeRepeating(line, today, vault.recurrence);
  } catch (e) {
    ours = [`(refused: ${e.message})`];
  }
  const them = theirs[i].split('\n').filter((l) => l.trim());
  const a = them.map((l) => JSON.stringify(shape(l)));
  const b = ours.map((l) => (l.startsWith('(') ? l : JSON.stringify(shape(l))));
  if (JSON.stringify(a) === JSON.stringify(b)) same += 1;
  else diffs.push({ line, theirs: them, ours });
});
console.log(`${cases.length} lines (${vault.allTasks().filter((t) => t.recurrence).length} from the vault), ${same} the same, ${diffs.length} different`);
for (const d of diffs.slice(0, 15)) console.log(JSON.stringify(d, null, 1));
