// Pinned tasks live in one vault note, one block link per task, in pin order:
//   - [[Areas/Home/Tasks#^tro-k3f9]]
// Obsidian keeps the links clickable, and Tasks skips the file (doNotTrackTasks).

export const PINS_HEADER = [
  '---',
  'doNotTrackTasks: true',
  '---',
  'Pinned tasks, in order. The Trotzdem app keeps this list; editing it by hand is fine.',
  '',
];

const PIN_RE = /^\s*[-*+] +\[\[([^\]|#]+)#\^([a-zA-Z0-9-]+)(?:\|[^\]]*)?\]\]\s*$/;

export const pinLine = (path, id) => `- [[${path.replace(/\.md$/, '')}#^${id}]]`;

export function parsePins(text) {
  const pins = [];
  text.split('\n').forEach((l, line) => {
    const raw = l.endsWith('\r') ? l.slice(0, -1) : l;
    const m = raw.match(PIN_RE);
    if (!m) return;
    const path = m[1].trim();
    pins.push({ path: /\.md$/.test(path) ? path : `${path}.md`, id: m[2], line, raw });
  });
  return pins;
}

// A link names a file by its full path or, as Obsidian allows, by a shorter unique tail.
export const pinMatches = (pin, task) => task.blockId === pin.id
  && (task.path === pin.path || task.path.endsWith(`/${pin.path}`));

// The pinned tasks, in pin order; pins whose task is gone or no longer open drop out.
export function resolvePins(pins, tasks) {
  const out = [];
  for (const pin of pins) {
    const hits = tasks.filter((t) => pinMatches(pin, t));
    const t = hits.find((x) => x.path === pin.path) ?? hits[0];
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}
