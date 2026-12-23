// The meetings one is in now or in a moment (core/meetings.js), from the calendar; when they come and go, which were put
// away, and which were notified about. It keeps that in memory only.
import { inWindow, meetingViews, nextChange } from '../core/meetings.js';

const ROUND = 30e3;
// With no lead time the notification comes at the start; later than this it is too late for one.
const JUST = 60e3;

// settings: () => { enabled, before: minutes, notify, skip }; onChange: what the views show is another now.
export function createMeetings({ calendar, settings, now = Date.now, onChange }) {
  const away = new Set();
  const notified = new Set();
  let shown = '';
  let timer = null;
  let stopWatch = null;

  const all = () => (settings().enabled ? calendar.meetings() : []);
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
    // What they have for one, and whether the notification for it is due.
    views({ tasks, people, today }) {
      const { notify } = settings();
      const soon = (m) => m.phase === 'soon' || now() - m.start < JUST && !settings().before;
      return meetingViews(current(), { tasks, people, today }).map((m) => ({ ...m, notify: Boolean(notify && m.count && soon(m) && !notified.has(m.id)) }));
    },
    notified: (id) => { notified.add(id); },
    putAway(id) {
      away.add(id);
      shown = JSON.stringify(current());
      return () => { away.delete(id); };
    },
  };
  return self;
}
