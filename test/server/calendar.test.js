import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApi } from '../../server/api.js';
import { calendarBridge, createCalendar } from '../../server/calendar.js';
import { createMeetings } from '../../server/meetings.js';
import { openSettings } from '../../server/settings.js';
import { Vault } from '../../server/vault.js';

const today = '2026-12-15';
const at = (hm) => Date.parse(`2026-12-15T${hm}:00Z`);
const priya = { name: 'Priya Example', address: 'priya@example.com', me: true };
const mira = { name: 'Mira Example', address: 'mira@example.com' };
const leo = { name: 'Leo Example', address: 'leo@example.com' };
const event = (x) => ({ id: 'e1', title: 'Weekly with Mira', start: at('10:00'), end: at('10:30'), allDay: false, cancelled: false, declined: false, calendar: 'work', people: [priya, mira], ...x });
const temp = (x) => mkdtemp(join(tmpdir(), `tro-${x}-`));

const NOTE = '- [ ] Ask Mira about the oven #now #top3 #agenda/mira\n- [ ] Mira sends the plan #wf #agenda/mira\n- [ ] Leo #now #agenda/leo\n- [ ] Buy bread #now';
const PEOPLE = '_org/tro-people.md';
const KNOWN = '- @mira: Mira Example, mira@example.com\n- @leo: Leo Example, leo@example.com\n';

async function setup({ events = [event()], people = KNOWN, note = NOTE, meetings: on = {}, now = '09:55' } = {}) {
  const root = await temp('meet');
  await writeFile(join(root, 'a.md'), note);
  if (people !== null) {
    await mkdir(join(root, '_org'), { recursive: true });
    await writeFile(join(root, PEOPLE), people);
  }
  const vault = new Vault(root);
  await vault.load();
  const settings = await openSettings(join(await temp('meet-settings'), 'settings.json'));
  await settings.set({ meetings: { enabled: true, ...on } });
  const clock = { now: at(now) };
  const mac = { events, asked: [], error: null, calendars: [{ id: 'work', title: 'Work', account: 'Example' }, { id: 'home', title: 'Home', account: 'iCloud' }] };
  const bridge = {
    calendars: async () => { if (mac.error) throw new Error(mac.error); return mac.calendars; },
    events: async (from, to) => { mac.asked.push([from, to]); if (mac.error) throw new Error(mac.error); return mac.events.filter((e) => e.start < to && e.end > from); },
    watch: () => () => {},
  };
  const changes = [];
  const calendar = createCalendar({ bridge, settings: () => settings.get().meetings, now: () => clock.now });
  const meetings = createMeetings({ calendar, settings: () => settings.get().meetings, now: () => clock.now, onChange: () => changes.push(clock.now) });
  const api = createApi({ vault, today: () => today, inbox: 'Inbox.md', settings, meetings });
  const call = async (method, path, body, query = {}) => (await api.handle({ method, path, query, body }));
  const view = async (query) => (await call('GET', '/api/view', null, query)).body;
  await meetings.tick();
  changes.length = 0;
  return { root, vault, settings, clock, mac, calendar, meetings, changes, call, view, people: () => readFile(join(root, PEOPLE), 'utf8') };
}
const sections = (v) => v.sections.map((s) => [s.title, s.tasks.map((t) => t.text)]);

test('off by default: the calendar is not asked, and the view says nothing', async () => {
  assert.deepEqual((await openSettings(join(await temp('s'), 'settings.json'))).get().meetings, { enabled: false, before: 10, notify: true, skip: [], slack: false });
  const t = await setup({ meetings: { enabled: false } });
  assert.deepEqual(t.mac.asked, []);
  assert.deepEqual((await t.view()).meetings, []);
  const s = (await t.call('GET', '/api/settings')).body;
  assert.deepEqual(s.meetings, { available: true, calendars: null, error: null, people: PEOPLE });
});

test('the lead time is one of the choices, 10 minutes by default', async () => {
  const t = await setup();
  for (const before of [0, 2, 5, 10, 15, 30]) assert.equal((await t.call('POST', '/api/settings', { meetings: { before } })).status, 200, before);
  for (const meetings of [{ before: 7 }, { before: '10' }, { enabled: 1 }, { notify: 'yes' }, { skip: 'work' }]) assert.equal((await t.call('POST', '/api/settings', { meetings })).status, 400, JSON.stringify(meetings));
});

test('the tasks for the people come first and leave their usual place; the view says what the small window needs', async () => {
  const t = await setup();
  const v = await t.view();
  assert.deepEqual(sections(v), [['Mira', ['Ask Mira about the oven', 'Mira sends the plan']], ['Now', ['Leo', 'Buy bread']]]);
  const [m] = v.meetings;
  assert.equal(v.sections[0].meeting, m.id);
  assert.deepEqual({ ...m, id: null }, { id: null, source: 'calendar', title: 'Weekly with Mira', start: at('10:00'), end: at('10:30'), phase: 'soon', count: 2, names: ['Mira'], ask: false, notify: true, questions: [] });
  // Other views keep their own order, but know of it.
  const all = await t.view({ view: 'all' });
  assert.equal(all.meetings.length, 1);
  assert.ok(all.sections.every((s) => !s.meeting));
});

test('it comes and goes with the time, and says so', async () => {
  const t = await setup({ now: '09:40' });
  assert.deepEqual((await t.view()).meetings, []);
  t.clock.now = at('09:50');
  await t.meetings.tick();
  assert.equal(t.changes.length, 1);
  await t.meetings.tick();
  assert.equal(t.changes.length, 1, 'nothing new');
  t.clock.now = at('10:00');
  await t.meetings.tick();
  assert.equal((await t.view()).meetings[0].phase, 'now');
  t.clock.now = at('10:30');
  await t.meetings.tick();
  assert.deepEqual([(await t.view()).meetings, t.changes.length], [[], 3]);
});

test('another lead time counts at once, for a meeting about to start too', async () => {
  const t = await setup({ now: '09:40' });
  await t.call('POST', '/api/settings', { meetings: { before: 30 } });
  assert.equal((await t.view()).meetings.length, 1);
  await t.call('POST', '/api/settings', { meetings: { before: 2 } });
  assert.equal((await t.view()).meetings.length, 0);
});

test('one notification per meeting, while it has not started; at the start when that is the choice', async () => {
  const t = await setup();
  const { id } = (await t.view()).meetings[0];
  await t.call('POST', '/api/meetings', { step: 'notified', id });
  assert.equal((await t.view()).meetings[0].notify, false);
  t.clock.now = at('10:01');
  assert.equal((await t.view()).meetings[0].notify, false);
  // Woken or started within the window: only before the start.
  assert.equal((await (await setup({ now: '09:59' })).view()).meetings[0].notify, true);
  assert.equal((await (await setup({ now: '10:05' })).view()).meetings[0].notify, false);
  assert.equal((await (await setup({ meetings: { before: 0 }, now: '10:00' })).view()).meetings[0].notify, true);
  assert.equal((await (await setup({ meetings: { before: 0 }, now: '10:05' })).view()).meetings[0].notify, false);
  assert.equal((await (await setup({ meetings: { notify: false } })).view()).meetings[0].notify, false);
});

test('a meeting that only has a question says so outside the window too: in the lead time, with one notification', async () => {
  const t = await setup({ people: null });
  const now = async () => { const [m] = (await t.view()).meetings; return [m.ask, m.notify]; };
  assert.deepEqual(await now(), [true, true]);
  await t.call('POST', '/api/meetings', { step: 'notified', id: (await t.view()).meetings[0].id });
  assert.deepEqual(await now(), [true, false]);
  t.clock.now = at('10:01');
  assert.deepEqual(await now(), [false, false], 'it runs');
  // Without a lead time, while it runs.
  const late = (await (await setup({ people: null, meetings: { before: 0 }, now: '10:05' })).view()).meetings[0];
  assert.deepEqual([late.ask, late.notify], [true, false]);
  // Some are known: how much there is for them is all it says.
  const some = (await (await setup({ people: '- @leo: Leo Example, leo@example.com', events: [event({ people: [priya, mira, leo] })] })).view()).meetings[0];
  assert.deepEqual([some.count, some.questions.length, some.ask], [1, 1, false]);
  assert.equal((await (await setup({ people: null, meetings: { notify: false } })).view()).meetings[0].notify, false);
});

test('one answer after the other; both addresses of one person go to the note; put away silences the rest', async () => {
  const nick = [{ name: 'Nicholas Example', address: 'nick@example.com' }, { name: 'Nicholas Example', address: 'nick@example.org' }];
  const t = await setup({ people: null, events: [event({ title: 'Sync', people: [priya, leo, ...nick, mira] })], note: `${NOTE}\n- [ ] N #now #agenda/nick\n- [ ] N2 #now #agenda/nick\n- [ ] N3 #now #agenda/nick` });
  let [m] = (await t.view()).meetings;
  const tags = () => m.questions.map((q) => q.tag);
  const answer = async (tag) => { [m] = (await t.call('POST', '/api/meetings', { step: 'answer', id: m.id, question: m.questions[0], tag })).body.meetings; };
  assert.deepEqual(tags(), ['nick', 'mira']);
  await answer('nick');
  assert.match(await t.people(), /^- @nick: Nicholas Example, nick@example\.com, nick@example\.org$/m);
  assert.deepEqual([m.names, m.count, m.ask, tags()], [['Nick'], 3, false, ['mira', 'leo']]);
  await answer(null);
  assert.deepEqual(tags(), ['leo']);
  await answer('leo');
  assert.deepEqual([tags(), m.count], [[], 4]);
  const other = await setup({ people: null });
  const { id } = (await other.view()).meetings[0];
  assert.deepEqual((await other.call('POST', '/api/meetings', { step: 'away', id })).body.meetings, []);
});

test('the notification for the next meeting comes on time while one runs', async () => {
  const t = await setup({ events: [event(), event({ id: 'e2', title: 'Leo', start: at('10:30'), end: at('11:00'), people: [priya, leo] })], now: '10:20' });
  assert.deepEqual((await t.view()).meetings.map((m) => [m.title, m.phase, m.notify]), [['Weekly with Mira', 'now', false], ['Leo', 'soon', true]]);
  assert.deepEqual(sections(await t.view()).map(([title]) => title), ['Mira', 'Leo', 'Now']);
});

test('put away for this meeting, until undone; the next one shows', async () => {
  const t = await setup({ events: [event(), event({ start: at('12:00'), end: at('12:30') })] });
  const { id } = (await t.view()).meetings[0];
  const r = await t.call('POST', '/api/meetings', { step: 'away', id });
  assert.deepEqual([r.body.meetings, sections(r.body)[0][0]], [[], 'Top 3']);
  assert.equal((await t.call('POST', '/api/undo', {})).body.meetings.length, 1);
  await t.call('POST', '/api/meetings', { step: 'away', id });
  t.clock.now = at('11:55');
  await t.meetings.tick();
  assert.equal((await t.view()).meetings.length, 1);
});

test('an answer goes to the note: yes, another tag, nobody; undo takes it back', async () => {
  const t = await setup({ people: null });
  const [{ id, questions, count }] = (await t.view()).meetings;
  assert.deepEqual([count, questions], [0, [{ name: 'Mira Example', address: 'mira@example.com', tag: 'mira' }]]);
  const answer = (tag) => t.call('POST', '/api/meetings', { step: 'answer', id, question: questions[0], tag });
  let r = await answer('mira');
  assert.deepEqual([r.body.meetings[0].count, r.body.meetings[0].questions, r.body.meetings[0].notify], [2, [], false]);
  assert.match(await t.people(), /^- @mira: Mira Example, mira@example\.com$/m);
  r = await t.call('POST', '/api/undo', {});
  assert.equal(r.body.meetings[0].questions.length, 1);
  r = await answer('leo');
  assert.deepEqual(r.body.meetings[0].names, ['Leo']);
  await t.call('POST', '/api/undo', {});
  r = await answer(null);
  assert.deepEqual(r.body.meetings, []);
  assert.match(await t.people(), /^- nobody: Mira Example/m);
  assert.equal((await answer('no spaces')).status, 400);
  assert.equal((await t.call('POST', '/api/meetings', { step: 'answer', id, question: { name: 'Someone', tag: 'x' }, tag: 'x' })).status, 409, 'only what was asked');
});

test('calendars can be left out, and what goes wrong is said without a word from the calendar', async () => {
  const t = await setup();
  let s = (await t.call('GET', '/api/settings')).body.meetings;
  assert.deepEqual(s, { available: true, error: null, calendars: t.mac.calendars, people: PEOPLE });
  await t.call('POST', '/api/settings', { meetings: { skip: ['work'] } });
  assert.deepEqual((await t.view()).meetings, []);
  await t.call('POST', '/api/settings', { meetings: { skip: [] } });
  assert.equal((await t.view()).meetings.length, 1);
  t.mac.error = 'Trotzdem may not use the calendar';
  s = (await t.call('GET', '/api/settings')).body.meetings;
  assert.deepEqual(s, { available: true, error: 'Trotzdem may not use the calendar', calendars: null, people: PEOPLE });
  // What it had stays for a moment that fails.
  await t.calendar.refresh();
  assert.equal((await t.view()).meetings.length, 1);
  await t.call('POST', '/api/settings', { meetings: { enabled: false } });
  assert.deepEqual((await t.view()).meetings, []);
});

test('access without a calendar in it is said, not kept quiet', async () => {
  const t = await setup();
  t.mac.calendars = [];
  const s = (await t.call('GET', '/api/settings')).body.meetings;
  assert.deepEqual(s.calendars, []);
  assert.match(s.error, /no calendar/);
});

test('it asks every five minutes, and at once after a sleep, a change or a moved meeting', async () => {
  const t = await setup({ now: '08:00' });
  assert.equal(t.mac.asked.length, 1);
  for (const [hm, n] of [['08:01', 1], ['08:02', 1], ['08:03', 1], ['08:04', 1], ['08:05', 2]]) {
    t.clock.now = at(hm);
    await t.meetings.tick();
    assert.equal(t.mac.asked.length, n, hm);
  }
  t.clock.now = at('09:58');
  await t.meetings.tick();
  assert.equal(t.mac.asked.length, 3, 'woke up');
  assert.equal((await t.view()).meetings.length, 1);
  t.mac.events = [event({ start: at('11:00'), end: at('11:30') })];
  await t.meetings.changed();
  assert.deepEqual((await t.view()).meetings, []);
});

test('the bridge runs the helper, passes its errors on, and hears of changes until it is stopped', async () => {
  const file = join(await temp('helper'), 'fake');
  await writeFile(file, `#!/bin/bash
case "$1" in
  calendars) echo '[{"id":"work","title":"Work","account":"Example"}]' ;;
  events) echo "[{\\"id\\":\\"$2-$3\\"}]" ;;
  watch) echo changed; cat >/dev/null ;;
  *) echo "not allowed" >&2; exit 2 ;;
esac
`);
  await chmod(file, 0o755);
  const bridge = calendarBridge(file);
  assert.deepEqual(await bridge.calendars(), [{ id: 'work', title: 'Work', account: 'Example' }]);
  assert.deepEqual(await bridge.events(1, 2), [{ id: '1-2' }]);
  let n = 0;
  const stop = bridge.watch(() => { n += 1; });
  for (let i = 0; i < 40 && !n; i += 1) await sleep(50);
  assert.equal(n, 1);
  stop();
});

test('a huddle, as the Mac app tells it: its own switch, no lead time, whoever joins is added, gone when it ends', async () => {
  const people = '- @mira: Mira Example, slack U0SAMPLE1\n- @leo: slack U0SAMPLE2\n';
  const t = await setup({ events: [], people, now: '10:00' });
  const say = async (body) => (await t.call('POST', '/api/meetings/huddle', body)).status;
  const one = { name: 'Mira Example', slack: 'U0SAMPLE1' };
  assert.equal(await say({ people: [one] }), 200);
  assert.deepEqual((await t.view()).meetings, [], 'off');
  assert.equal((await t.view()).huddles, false);
  await t.call('POST', '/api/settings', { meetings: { slack: true } });
  assert.equal((await t.view()).huddles, true);
  t.changes.length = 0;
  await say({ people: [] });
  assert.deepEqual([(await t.view()).meetings, t.changes.length], [[], 1]);
  await say({ people: [one] });
  let [m] = (await t.view()).meetings;
  assert.deepEqual([m.source, m.phase, m.end, m.names, m.notify], ['slack', 'now', null, ['Mira'], true]);
  t.clock.now += 20e3;
  await say({ people: [one] });
  assert.equal(t.changes.length, 2, 'nothing new');
  // Someone joins; one who left stays, a large huddle shows only some.
  await say({ people: [{ name: '', slack: 'U0SAMPLE2' }] });
  assert.deepEqual((await t.view()).meetings[0].names, ['Mira', 'Leo']);
  // Put away, for this huddle.
  await t.call('POST', '/api/meetings', { step: 'away', id: m.id });
  assert.deepEqual((await t.view()).meetings, []);
  await say({ people: null });
  t.clock.now += 60e3;
  await say({ people: [one] });
  assert.equal((await t.view()).meetings.length, 1, 'the next one');
  // The Mac app went quiet, say asleep.
  t.clock.now += 61e3;
  await t.meetings.tick();
  assert.deepEqual((await t.view()).meetings, []);
  for (const bad of [{}, { people: 'x' }, { people: [{ name: 1, slack: 'U0SAMPLE1' }] }, { people: [{ name: '', slack: 'x' }] }]) assert.equal(await say(bad), 400, JSON.stringify(bad));
  assert.equal((await t.call('POST', '/api/settings', { meetings: { slack: 'yes' } })).status, 400);
  assert.equal(await t.people(), people, 'nothing is written unless answered');
});

test('a huddle of the meeting in the calendar is put away with it', async () => {
  const t = await setup({ people: '- @mira: Mira Example, mira@example.com, slack U0SAMPLE1\n', meetings: { slack: true }, now: '10:05' });
  await t.call('POST', '/api/meetings/huddle', { people: [{ name: 'Mira Example', slack: 'U0SAMPLE1' }] });
  const v = await t.view();
  assert.deepEqual(v.meetings.map((m) => m.source), ['calendar']);
  assert.deepEqual((await t.call('POST', '/api/meetings', { step: 'away', id: v.meetings[0].id })).body.meetings, []);
  assert.equal((await t.call('POST', '/api/undo', {})).body.meetings.length, 1);
});
