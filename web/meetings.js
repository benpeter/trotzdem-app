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

// One that only asks who someone is, while that is to be seen outside the window.
export const asking = (meetings) => meetings.find((m) => m.ask) ?? null;

export function inShort(meetings) {
  const m = withThings(meetings);
  if (m) return `${people(m.names)}: ${things(m.count)}`;
  const a = asking(meetings);
  return a && `${a.title || (a.source === 'slack' ? 'Huddle' : 'Meeting')}: who is who?`;
}

// unnamed, unnamedText: what it says in privacy mode, without names and title.
export function notice(m, now) {
  const runs = m.phase === 'now' || m.start <= now;
  if (m.ask) {
    const what = m.title || (m.source === 'slack' ? 'A huddle' : 'A meeting');
    return {
      title: runs ? `Now: ${what}` : `${what} in ${minutes(m, now)} min`, text: 'Do you have tasks for these people?',
      unnamed: `${runs ? 'This' : 'Your next'} meeting`, unnamedText: 'Do you have tasks for the people in it?',
    };
  }
  return {
    title: `${titleOf(m)}: ${things(m.count)}`, text: `${m.phase === 'now' ? 'Now' : `In ${minutes(m, now)} min`} · ${m.names.join(', ')}`,
    unnamed: `${things(m.count)} for ${runs ? 'this' : 'your next'} meeting`,
  };
}
