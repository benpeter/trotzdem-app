// The labels at the right of a row (meta in web/app.js) give way to its title when the window is narrow.
// All in CSS pixels; the gaps are those of .meta and .row in web/app.css.
const GAP = 9;
const BETWEEN = 8;

// What a title keeps at least: all of a short one, else a good half of the row, and no more than it needs to be read.
export const readable = (title, room) => Math.round(Math.min(title, room * 0.55, 300));

const NEWS = 9;
// How long a label stays: the higher, the longer. The news of a task that is back always does.
export function keeps(cls, text) {
  const has = (name) => cls.split(' ').includes(name);
  if (has('back') || has('at')) return NEWS;
  if (has('when')) return 8;
  if (has('hub') || has('mail') || has('slack') || text.startsWith('from ')) return 6;
  if (has('subs') || text.startsWith('@')) return 5;
  if (has('waiting') || has('pin') || has('tier') || text.endsWith(' days old')) return 4;
  if (has('git') || text === '↻') return 3;
  return has('tag') ? 2 : 1;
}

// Which labels go, as their places in the list: the least telling first, of equal ones the last.
// room: the width for the title and the labels; title: what it would take on one line; labels: [{ width, keep }].
export function away({ room, title, labels }) {
  const left = room - readable(title, room) - BETWEEN;
  const stay = labels.map((x, i) => ({ ...x, i }));
  const width = () => stay.reduce((sum, x) => sum + x.width, 0) + GAP * (stay.length - 1);
  const gone = [];
  while (stay.length && width() > left) {
    const least = stay.reduce((a, b) => (b.keep <= a.keep ? b : a));
    if (least.keep === NEWS) break;
    stay.splice(stay.indexOf(least), 1);
    gone.push(least.i);
  }
  return gone.sort((a, b) => a - b);
}

// What GitHub's label says, unless the news beside it does.
const SAME = { 'changes requested': 'changes-requested', 'checks failed': 'checks-failed', conflicts: 'has-conflicts', 'ready to merge': 'ready-to-merge' };
export const gitLabel = ({ back, git }) => (git && git !== `#git/${SAME[back]}` ? git : null);
