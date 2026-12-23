// The Mac's calendar as a source of meetings (server/meetings.js), when the settings turn it on. The Mac app ships the
// helper that reads it (mac/calendar.swift); the gateway runs it. Titles and people stay here: none of it is logged.
import { execFile, spawn } from 'node:child_process';
import { fromCalendar } from '../core/meetings.js';

const EVERY = 5 * 60e3;
// A round this late means the Mac slept.
const SLEPT = 90e3;
// Read from this long ago, for a meeting that runs, to well past the longest lead time and the next round.
const BACK = 12 * 3600e3;
const AHEAD = 2 * 3600e3;

// The helper prints JSON; on a failure its message (stderr) is the error. The first run may wait for macOS to ask whether
// Trotzdem may read the calendar.
export function calendarBridge(helper) {
  const run = (...args) => new Promise((resolve, reject) => {
    execFile(helper, args.map(String), { timeout: 120_000, maxBuffer: 1 << 26 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr.trim() || 'the calendar did not answer'));
      else resolve(JSON.parse(stdout));
    });
  });
  return {
    calendars: () => run('calendars'),
    events: (from, to) => run('events', from, to),
    // Calls back when the calendar changes; the helper ends when its input closes, so with the gateway at the latest.
    watch(changed) {
      const p = spawn(helper, ['watch'], { stdio: ['pipe', 'pipe', 'ignore'] });
      p.on('error', () => {});
      p.stdin.on('error', () => {});
      p.stdout.on('data', changed);
      return () => p.stdin.end();
    },
  };
}

// settings: () => { enabled, skip: the calendars left out }.
export function createCalendar({ bridge, settings, now = Date.now, log = () => {} }) {
  let meetings = [];
  let asked = -Infinity;
  let last = -Infinity;
  let error = null;

  async function refresh() {
    const { enabled, skip } = settings();
    if (!enabled) {
      meetings = [];
      asked = -Infinity;
      return;
    }
    asked = now();
    try {
      const events = await bridge.events(asked - BACK, asked + AHEAD);
      // Turned off, or calendars left out, while it was asked.
      if (!settings().enabled) return;
      meetings = fromCalendar(events.filter((e) => !skip.includes(e.calendar)));
      error = null;
    } catch (e) {
      if (e.message !== error) log(`calendar: ${e.message}`);
      error = e.message;
    }
  }

  return {
    refresh,
    meetings: () => meetings,
    // Asks again when it is time to, or when the Mac slept.
    async round() {
      const t = now();
      const slept = t - last > SLEPT;
      last = t;
      if (settings().enabled && (slept || t - asked >= EVERY)) await refresh();
    },
    watch: (changed) => bridge.watch(changed),
    // For the settings: the calendars to choose from once it is on (asking macOS the first time).
    async info() {
      if (!settings().enabled) return { available: true, calendars: null, error: null };
      try {
        const calendars = await bridge.calendars();
        return { available: true, calendars, error: calendars.length ? null : 'macOS lets Trotzdem read the calendar, but there is no calendar in it. If the Calendar app shows some, turn this off and on again.' };
      } catch (e) {
        return { available: true, calendars: null, error: e.message };
      }
    },
  };
}
