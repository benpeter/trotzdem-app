// The meetings one is in now or in a moment (core/meetings.js), from the calendar and from huddles in Slack; when they
// come and go, which were put away, and which were notified about. It keeps that in memory only.
import { inWindow, meetingViews, nextChange } from '../core/meetings.js';

const ROUND = 30e3;
// With no lead time the notification comes at the start; later than this it is too late for one.
const JUST = 60e3;
// The Mac app says every few seconds who is in the huddle; without a word for this long, it is over.
const QUIET = 60e3;

// settings: () => { enabled, before: minutes, notify, skip, slack }; onChange: what the views show is another now.
export function createMeetings({ calendar, settings, now = Date.now, onChange }) {
  const away = new Set();
  const notified = new Set();
  let shown = '';
  let timer = null;
  let stopWatch = null;
  let huddle = null;

  const all = () => {
    if (!settings().enabled) return [];
    if (huddle && (!settings().slack || now() - huddle.heard > QUIET)) huddle = null;
    return [...calendar.meetings(), ...(huddle ? [huddle.meeting] : [])];
  };
  const current = () => inWindow(all(), { now: now(), before: settings().before }).filter((m) => !away.has(m.id));
  function settle() {
    const is = JSON.stringify(current());
    if (is === shown) return;
    shown = is;
    onChange();
  }

  // Hears of changes while it is on.
  function listen() {
    if (settings().enabled === Boolean(stopWatch)) return;
    stopWatch?.();
    let wait;
    stopWatch = stopWatch ? null : calendar.watch(() => {
      clearTimeout(wait);
      wait = setTimeout(changed, 1000);
    });
  }

  async function tick() {
    listen();
    await calendar.round();
    settle();
  }
  async function changed() {
    listen();
    await calendar.refresh();
    settle();
  }

  const self = {
    tick,
    changed,
    // Who is in a huddle in Slack, as the Mac app reads it (mac/huddle.swift); null: it is over. Those who left stay: of
    // a large one Slack shows only some.
    huddle(people) {
      if (!people || !settings().enabled || !settings().slack) huddle = null;
      else {
        huddle ??= { meeting: { source: 'slack', id: `slack:${now()}`, title: '', start: now(), end: null, size: 1, people: [] } };
        huddle.heard = now();
        for (const p of people) {
          const was = huddle.meeting.people.find((x) => x.slack === p.slack);
          if (!was) huddle.meeting.people.push({ name: p.name, slack: p.slack });
          else was.name ||= p.name;
        }
        huddle.meeting.size = huddle.meeting.people.length + 1;
      }
      settle();
    },
    info: () => calendar.info(),
    start() {
      const next = () => {
        const at = nextChange(all(), { now: now(), before: settings().before });
        timer = setTimeout(round, Math.max(50, Math.min(ROUND, (at ?? Infinity) - now() + 20)));
        timer.unref();
      };
      const round = () => tick().catch(() => {}).then(next);
      round();
    },
    stop() {
      clearTimeout(timer);
      stopWatch?.();
      stopWatch = null;
    },
    // What they have for one, whether it is to say outside the window that it asks something (ask), as long as nobody in it has
    // anything: before it starts, or while it runs where there is no time before; and whether the notification is due.
    views({ tasks, people, today }) {
      const { notify } = settings();
      const soon = (m) => m.phase === 'soon' || (now() - m.start < JUST && (m.source !== 'calendar' || !settings().before));
      return meetingViews(current(), { tasks, people, today, own: [...new Set(calendar.meetings().map((m) => m.me))] }).map((m) => {
        const ask = !m.count && m.questions.length > 0 && (m.phase === 'soon' || m.source !== 'calendar' || !settings().before);
        return { ...m, ask, notify: Boolean(notify && (m.count || ask) && soon(m) && !notified.has(m.id)) };
      });
    },
    // ids: a meeting's, and that of the huddle it is held in.
    notified: (ids) => ids.forEach((id) => notified.add(id)),
    putAway(ids) {
      ids.forEach((id) => away.add(id));
      shown = JSON.stringify(current());
      return () => ids.forEach((id) => away.delete(id));
    },
  };
  return self;
}
