// What the page says of a meeting (the view's `meetings`, core/meetings.js): over its tasks, in the small window and the
// menu bar, and in the notification.
const things = (n) => `${n} ${n === 1 ? 'thing' : 'things'}`;
const people = (names) => (names.length > 2 ? `${names[0]} +${names.length - 1}` : names.join(', '));
// A huddle has no title of its own.
const titleOf = (m) => m.title || (m.source === 'slack' ? (m.names.length ? `Huddle with ${people(m.names)}` : 'a huddle') : people(m.names) || 'a meeting');
const minutes = (m, now) => Math.ceil((m.start - now) / 60e3);

// running: another one runs meanwhile; time: how a moment is written.
export function headline(m, { now, running = false, time }) {
  const what = titleOf(m);
  if (m.phase === 'now' || m.start <= now) return `Now: ${what}`;
  return running ? `Next, ${time(m.start)}: ${what}` : `In ${minutes(m, now)} min: ${what}`;
}

export const withThings = (meetings) => meetings.find((m) => m.count) ?? null;

export function inShort(meetings) {
  const m = withThings(meetings);
  return m && `${people(m.names)}: ${things(m.count)}`;
}

// unnamed: the text in privacy mode, which says nothing but how much.
export const notice = (m, now) => ({
  title: `${titleOf(m)}: ${things(m.count)}`, text: `${m.phase === 'now' ? 'Now' : `In ${minutes(m, now)} min`} · ${m.names.join(', ')}`,
  unnamed: `${things(m.count)} for ${m.phase === 'now' || m.start <= now ? 'this' : 'your next'} meeting`,
});
