// The TRO base filter: which tasks of the vault count, applied to tasks from core/file.js.

export const DEFAULT_STATUS_TYPES = new Map([[' ', 'TODO'], ['x', 'DONE'], ['/', 'IN_PROGRESS'], ['-', 'CANCELLED']]);

// obsidian-tasks registers core then custom statuses; the first registration of a symbol wins.
export function statusTypesFromSettings(statusSettings) {
  const types = new Map();
  for (const s of [...(statusSettings?.coreStatuses ?? []), ...(statusSettings?.customStatuses ?? [])]) {
    if (!types.has(s.symbol)) types.set(s.symbol, s.type);
  }
  return types.size ? types : DEFAULT_STATUS_TYPES;
}

// Area of a task file, from the folder (TRO process ceremony: file-path inference).
const AREA_DIRS = [
  ['Areas/Home/', 'home'], ['Areas/Music/', 'music'], ['Areas/Volunteering/', 'club'],
  ['Areas/Work/Bakery/', 'bakery'], ['Areas/Work/Acme/', 'acme'], ['Areas/Books/', 'books'],
];

export const areaFromPath = (path) => AREA_DIRS.find(([dir]) => path.startsWith(dir))?.[1] ?? null;

// Where TRO tasks can be, whatever their status.
export function inTroScope(task) {
  if (task.fileDoNotTrack) return false;
  if (task.path.includes('Templates/') || task.path.includes('copilot/copilot-conversations')) return false;
  if (task.header && /day plan/i.test(task.header)) return false;
  return !task.tags.includes('#ignore') && !task.tags.includes('#l');
}

export function isTroTask(task, statusTypes = DEFAULT_STATUS_TYPES) {
  if (!inTroScope(task)) return false;
  if ('iInbpScl"'.includes(task.status)) return false;
  return (statusTypes.get(task.status) ?? 'TODO') === 'TODO';
}
