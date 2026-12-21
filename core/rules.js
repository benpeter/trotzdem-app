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

// Area of a task file, from its folder: folders maps them ({ 'Areas/Home': 'home' }, a setting), and the
// deepest one that holds the file counts.
export const areaFromPath = (path, folders = {}) => Object.entries(folders)
  .filter(([dir]) => path.startsWith(`${dir}/`))
  .sort(([a], [b]) => b.length - a.length)[0]?.[1] ?? null;

// The folder map as the settings show it, "Areas/Home = home, Areas/Work = work", and back; null when
// it can't be read.
const AREA_NAME_RE = /^[^\s!@#$%^&*(),.?":{}|<>=]+$/;
export const isAreaName = (name) => typeof name === 'string' && AREA_NAME_RE.test(name);
export const foldersText = (folders) => Object.entries(folders).map(([dir, area]) => `${dir} = ${area}`).join(', ');

export function parseFolders(text) {
  const folders = {};
  for (const part of text.split(',').map((x) => x.trim()).filter(Boolean)) {
    const [dir, area, ...rest] = part.split('=').map((x) => x.trim());
    const name = area?.replace(/^#?(a\/)?/, '');
    const folder = dir.replace(/^\/+|\/+$/g, '');
    if (!folder || !isAreaName(name) || rest.length) return null;
    folders[folder] = name;
  }
  return folders;
}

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
