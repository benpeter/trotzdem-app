// What the page says of a meeting (the view's `meetings`, core/meetings.js): over its tasks, in the small window and the
// menu bar, and in the notification.
const things = (n) => `${n} ${n === 1 ? 'thing' : 'things'}`;
const people = (names) => (names.length > 2 ? `${names[0]} +${names.length - 1}` : names.join(', '));
const minutes = (m, now) => Math.ceil((m.start - now) / 60e3);

// running: another one runs meanwhile; time: how a moment is written.
export function headline(m, { now, running = false, time }) {
  const what = m.title || people(m.names) || 'a meeting';
  if (m.phase === 'now' || m.start <= now) return `Now: ${what}`;
  return running ? `Next, ${time(m.start)}: ${what}` : `In ${minutes(m, now)} min: ${what}`;
}

export const withThings = (meetings) => meetings.find((m) => m.count) ?? null;

export function inShort(meetings) {
  const m = withThings(meetings);
  return m && `${people(m.names)}: ${things(m.count)}`;
}

export const notice = (m, now) => ({
  title: `${m.title || people(m.names)}: ${things(m.count)}`, text: `${m.phase === 'now' ? 'Now' : `In ${minutes(m, now)} min`} · ${m.names.join(', ')}`,
});
