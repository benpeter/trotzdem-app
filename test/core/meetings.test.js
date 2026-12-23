import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile } from '../../core/file.js';
import { fromCalendar, inWindow, meetingViews, nextChange } from '../../core/meetings.js';
import { parsePeople } from '../../core/people.js';

const today = '2026-12-15';
const at = (hm) => Date.parse(`2026-12-15T${hm}:00Z`);
const person = (name, address, more = {}) => ({ name, address, ...more });
const me = person('Priya Example', 'priya@example.com', { me: true });
const mira = person('Mira Example', 'mira@example.com');
const leo = person('Leo Example', 'leo@example.com');
const event = (x) => ({ id: 'e1', title: 'Weekly with Mira', start: at('10:00'), end: at('10:30'), allDay: false, cancelled: false, declined: false, calendar: 'work', people: [me, mira], ...x });
const cal = (...events) => fromCalendar(events.map(event));
const tasks = parseFile('a.md', [
  '- [ ] Ask Mira about the oven #now #agenda/mira', '- [ ] Mira sends the plan #wf #agenda/mira 🛫 2027-01-04', '- [ ] Later with Mira #now #agenda/mira 🛫 2027-01-04',
  '- [ ] Both #next #agenda/leo #agenda/mira', '- [ ] Leo #agenda/leo', '- [ ] Team lunch #now #agenda/team', '- [ ] Nothing #now', '- [ ] Working #now #doing #agenda/mira',
].join('\n')).tasks;
const known = parsePeople('- @mira: Mira Example, mira@example.com\n- @leo: Leo Example, leo@example.com');
const views = (meetings, x = {}) => meetingViews(inWindow(meetings, { now: at('09:55'), before: 10, ...x }), { tasks, people: known, today, ...x });
const brief = (v) => v.map((m) => [m.title, m.phase, m.groups.map((g) => [g.name, g.tasks.map((t) => t.description.split(' #')[0])])]);

test('what counts as a meeting: not all day, declined, cancelled or alone; rooms and oneself are no people', () => {
  assert.equal(cal({}).length, 1);
  assert.deepEqual(cal({})[0], { source: 'calendar', id: `calendar:e1:${at('10:00')}`, title: 'Weekly with Mira', start: at('10:00'), end: at('10:30'), size: 2, me: 'Priya Example', people: [{ name: 'Mira Example', address: 'mira@example.com' }] });
  for (const x of [{ allDay: true }, { declined: true }, { cancelled: true }, { end: at('10:00') + 13 * 3600e3 }]) assert.deepEqual(cal(x), [], JSON.stringify(x));
  assert.deepEqual(cal({ people: [me, mira, person('Room 4', 'room@example.com', { room: true })] })[0].people.length, 1);
  assert.deepEqual(cal({ people: [mira, { ...mira, name: '' }] })[0].people, [{ name: 'Mira Example', address: 'mira@example.com' }]);
});

test('a forwarded copy and the original are one meeting, others at the same time are two', () => {
  const one = cal({}, { id: 'e2', title: 'FW: Weekly with Mira', people: [me, leo] });
  assert.deepEqual(one.map((m) => [m.title, m.people.map((p) => p.name)]), [['Weekly with Mira', ['Mira Example', 'Leo Example']]]);
  assert.equal(cal({}, { id: 'e2', title: 'WG: weekly with mira ' }).length, 1);
  assert.equal(cal({}, { id: 'e2', title: 'Another name' }).length, 1, 'the same people');
  assert.equal(cal({}, { id: 'e2', title: 'Lunch', people: [me, leo] }).length, 2);
  assert.equal(cal({}, { id: 'e1', start: at('12:00'), end: at('12:30') }).length, 2, 'the next of a series');
});

test('from the lead time before the start until the end, for each choice', () => {
  for (const before of [0, 2, 5, 10, 15, 30]) {
    const phase = (now) => inWindow(cal({}), { now, before })[0]?.phase ?? null;
    assert.equal(phase(at('10:00') - before * 60e3 - 1), null, `${before}: too early`);
    assert.equal(phase(at('10:00') - before * 60e3), before ? 'soon' : 'now', `${before}: lead`);
    assert.equal(phase(at('10:00')), 'now');
    assert.equal(phase(at('10:30') - 1), 'now');
    assert.equal(phase(at('10:30')), null);
  }
  // A huddle has no end and no lead.
  assert.equal(inWindow([{ source: 'slack', id: 's', title: '', start: at('10:00'), end: null, size: 2, people: [] }], { now: at('18:00'), before: 10 })[0].phase, 'now');
});

test('when it changes next: lead, start and end', () => {
  const next = (now) => nextChange(cal({}), { now, before: 10 });
  assert.equal(next(at('09:00')), at('09:50'));
  assert.equal(next(at('09:50')), at('10:00'));
  assert.equal(next(at('10:00')), at('10:30'));
  assert.equal(next(at('10:30')), null);
});

test('the open tasks for the people, by person, waiting ones too; what sleeps stays asleep unless it waits', () => {
  const [m] = views(cal({ people: [me, mira, leo] }));
  assert.deepEqual(brief([m]), [['Weekly with Mira', 'soon', [['Mira', ['Ask Mira about the oven', 'Both', 'Mira sends the plan']], ['Leo', ['Leo']]]]]);
  assert.equal(m.count, 4);
  assert.deepEqual(m.questions, []);
});

test('nothing for a meeting without anything for its people', () => {
  assert.deepEqual(views(cal({ people: [me, person('Oskar Example', 'oskar@example.com')] })), []);
  assert.deepEqual(views(cal({ people: [me, mira] }), { tasks: [] }), []);
});

test('back to back and overlapping: the running one first, then the next; two at once, the one with things first', () => {
  const two = cal({}, { id: 'e2', title: 'Leo', start: at('10:30'), end: at('11:00'), people: [me, leo] });
  assert.deepEqual(brief(views(two, { now: at('10:25') })).map((x) => x.slice(0, 2)), [['Weekly with Mira', 'now'], ['Leo', 'soon']]);
  assert.deepEqual(brief(views(two, { now: at('10:30') })).map((x) => x.slice(0, 2)), [['Leo', 'now']]);
  const same = cal({ id: 'a', title: 'A', people: [me, leo] }, { id: 'b', title: 'B', people: [me, mira] });
  assert.deepEqual(views(same, { now: at('10:05') }).map((m) => m.title), ['B', 'A'], 'more for Mira');
  const over = cal({ people: [me, leo] }, { id: 'e2', title: 'Late', start: at('10:15'), people: [me, mira] });
  assert.deepEqual(views(over, { now: at('10:10') }).map((m) => [m.title, m.phase]), [['Weekly with Mira', 'now'], ['Late', 'soon']]);
  assert.deepEqual(views(over, { now: at('10:20') }).map((m) => m.title), ['Late', 'Weekly with Mira'], 'started last');
  // A task shows once.
  const all = views(cal({ people: [me, mira] }, { id: 'e2', title: 'Late', start: at('10:15'), people: [me, mira, leo] }), { now: at('10:20') });
  assert.equal(new Set(all.flatMap((m) => m.groups.flatMap((g) => g.tasks))).size, all.reduce((n, m) => n + m.count, 0));
});

test('only the address decides; a name that fits a tag with open tasks is asked about, at most two', () => {
  const asks = (people, note = '', more = {}) => views(cal({ people: [me, ...people], ...more }), { people: parsePeople(note) }).flatMap((m) => m.questions.map((q) => [q.name ?? q.meeting, q.tag]));
  assert.deepEqual(asks([mira]), [['Mira Example', 'mira']]);
  assert.deepEqual(asks([mira, leo, person('Team Example', 't@example.com')]), [['Mira Example', 'mira'], ['Leo Example', 'leo']]);
  assert.deepEqual(asks([person('Oskar Example', 'oskar@example.com')], '', { title: 'Sync' }), []);
  // Someone else has that tag already; the same person with another address is asked once more.
  assert.deepEqual(asks([person('Mira Other', 'mira@example.org')], '- @mira: Mira Example, mira@example.com', { title: 'Sync' }), []);
  assert.deepEqual(asks([person('Mira Example', 'mira@example.org')], '- @mira: Mira Example, mira@example.com'), [['Mira Example', 'mira']]);
  // Answered with nobody.
  assert.deepEqual(asks([mira], '- nobody: Mira Example, mira@example.com', { title: 'Sync' }), []);
  // The best tag for one person; a tag for one of two people that fit is asked for each.
  const v = views(cal({ people: [me, mira] }), { people: [] });
  assert.deepEqual([v[0].count, v[0].groups], [0, []]);
  assert.deepEqual(v[0].questions[0], { name: 'Mira Example', address: 'mira@example.com', tag: 'mira' });
});

test('a tag can be a meeting: by its title, also asked about', () => {
  const team = { title: 'Team weekly', people: [me, person('Oskar Example', 'oskar@example.com')] };
  assert.deepEqual(brief(views(cal(team), { people: parsePeople('- @team: meeting "team  Weekly"') })), [['Team weekly', 'soon', [['Team', ['Team lunch']]]]]);
  assert.deepEqual(views(cal(team))[0].questions, [{ meeting: 'Team weekly', tag: 'team' }]);
  assert.deepEqual(views(cal(team), { people: [...known, ...parsePeople('- nobody: meeting "Team weekly"')] }), []);
  assert.deepEqual(views(cal({ ...team, title: 'Teamwork' })), [], 'whole words only');
  // An event of one's own is no meeting to ask about, unless the note names it.
  assert.deepEqual(views(cal({ ...team, people: [] })), []);
  assert.equal(views(cal({ ...team, people: [] }), { people: parsePeople('- @team: meeting "Team weekly"') }).length, 1);
});

test('a tag that fits one\'s own name is offered for nobody, and for no title', () => {
  const mine = parseFile('c.md', '- [ ] Own #now #agenda/priya\n- [ ] Oven #now #agenda/mira').tasks;
  const asks = (x, own) => meetingViews(inWindow(cal(x), { now: at('10:05'), before: 10 }), { tasks: mine, people: [], today, own }).flatMap((m) => m.questions.map((q) => q.tag));
  assert.deepEqual(asks({ title: 'Priya + Mira 1:1' }), ['mira']);
  assert.deepEqual(asks({ title: 'Priya + Oskar 1:1', people: [me, person('Oskar Example', 'oskar@example.com')] }), []);
  assert.deepEqual(asks({ title: 'Sync', people: [me, person('Priya Other', 'priya@example.org')] }), []);
  // Known from other meetings, where this one doesn't say who one is, as a huddle doesn't.
  assert.deepEqual(asks({ title: 'Priya + Oskar', people: [person('Oskar Example', 'oskar@example.com')] }, ['Priya Example']), []);
  assert.deepEqual(asks({ title: 'Priya + Oskar', people: [person('Oskar Example', 'oskar@example.com')] }), ['priya']);
});

test('above fifteen invited only those known by address count, without questions', () => {
  const crowd = Array.from({ length: 15 }, (_, i) => person(`Guest${i} Example`, `g${i}@example.com`));
  const v = views(cal({ people: [me, leo, mira, ...crowd] }), { people: parsePeople('- @mira: mira@example.com') });
  assert.deepEqual(brief(v), [['Weekly with Mira', 'soon', [['Mira', ['Ask Mira about the oven', 'Both', 'Mira sends the plan']]]]]);
  assert.deepEqual(v[0].questions, []);
});

test('someone from Slack counts by the id, not by the name', () => {
  const huddle = [{ source: 'slack', id: 'slack:1', title: 'Huddle', start: at('09:00'), end: null, size: 2, people: [{ name: 'Mira Example', slack: 'U0SAMPLE1' }] }];
  assert.deepEqual(brief(views(huddle, { people: parsePeople('- @mira: slack U0SAMPLE1') }))[0][2][0][0], 'Mira');
  const v = views(huddle);
  assert.deepEqual([v[0].groups, v[0].questions], [[], [{ name: 'Mira Example', slack: 'U0SAMPLE1', tag: 'mira' }]]);
});

const huddle = (people, x = {}) => ({ source: 'slack', id: 'slack:1', title: '', start: at('10:05'), end: null, size: people.length + 1, people, ...x });
const inSlack = (name, slack) => ({ name, slack });

test('a huddle of people the calendar has a meeting with now is that meeting', () => {
  const ids = parsePeople('- @mira: Mira Example, mira@example.com, slack U0SAMPLE1\n- @leo: Leo Example, leo@example.com, slack U0SAMPLE2');
  const both = (people, calendar, x = {}) => views([...cal(calendar), huddle(people)], { now: at('10:06'), people: ids, ...x });
  let v = both([inSlack('Mira Example', 'U0SAMPLE1')], { people: [me, mira, leo] });
  assert.deepEqual(v.map((m) => [m.source, m.title, m.count, m.with]), [['calendar', 'Weekly with Mira', 4, 'slack:1']]);
  // More came to the huddle than were invited.
  v = both([inSlack('Mira Example', 'U0SAMPLE1'), inSlack('Leo Example', 'U0SAMPLE2')], {});
  assert.deepEqual(v.map((m) => m.groups.map((g) => g.tag)), [['mira', 'leo']]);
  // By the full name where the note knows neither.
  v = both([inSlack('Mira Example', 'U0SAMPLE9')], {}, { people: [] });
  assert.deepEqual(v.map((m) => [m.source, m.questions.length]), [['calendar', 1]]);
  // Others: two.
  v = both([inSlack('Leo Example', 'U0SAMPLE2')], {});
  assert.deepEqual(v.map((m) => m.source).sort(), ['calendar', 'slack']);
  // Talking before the meeting starts: it is now.
  v = views([...cal({ start: at('10:10'), end: at('10:40') }), huddle([inSlack('Mira Example', 'U0SAMPLE1')])], { now: at('10:06'), people: ids });
  assert.deepEqual(v.map((m) => [m.source, m.phase]), [['calendar', 'now']]);
});

test('someone known by address is asked about once before the id from Slack counts for them', () => {
  const note = parsePeople('- @boss: Mira Example, mira@example.com');
  const boss = parseFile('b.md', '- [ ] Ask for the budget #now #agenda/boss').tasks;
  const ask = (p) => views([huddle([p])], { now: at('10:06'), people: note, tasks: boss }).flatMap((m) => m.questions.map((q) => q.tag));
  assert.deepEqual(ask(inSlack('Mira Example', 'U0SAMPLE1')), ['boss']);
  assert.deepEqual(ask(inSlack('Mira Other', 'U0SAMPLE1')), []);
  assert.deepEqual(ask(inSlack('', 'U0SAMPLE1')), [], 'only the id');
});

test('those with the most open tasks are asked about first, whatever order they were invited in; the third after an answer', () => {
  const some = parseFile('d.md', [...Array(5).fill('- [ ] N #now #agenda/nick'), ...Array(3).fill('- [ ] A #now #agenda/anna'), '- [ ] M #now #agenda/mike'].join('\n')).tasks;
  const invited = [person('Anna Example', 'anna@example.com'), person('Michael Example', 'mike@example.com'), person('Nicholas Example', 'nick@example.com')];
  const asks = (people, note = '') => views(cal({ title: 'Sync', people: [me, ...people] }), { tasks: some, people: parsePeople(note) }).flatMap((m) => m.questions.map((q) => q.tag));
  for (const [a, b, c] of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0]]) assert.deepEqual(asks([invited[a], invited[b], invited[c]]), ['nick', 'anna']);
  assert.deepEqual(asks(invited, '- @nick: Nicholas Example, nick@example.com'), ['anna', 'mike']);
  assert.deepEqual(asks(invited, '- nobody: Nicholas Example, nick@example.com'), ['anna', 'mike']);
});

test('a tag goes to the name that fits it best, not to the first', () => {
  const asks = (people) => views(cal({ title: 'Sync', people: [me, ...people] }), { people: [] })[0].questions.map((q) => [q.name, q.tag]);
  const [exact, near] = [person('Mira Example', 'mira@example.com'), person('Mirabel Other', 'mirabel@example.com')];
  assert.deepEqual(asks([near, exact]), [['Mira Example', 'mira']]);
  assert.deepEqual(asks([exact, near]), [['Mira Example', 'mira']]);
});

test('one person with two addresses in a meeting is one question, with both', () => {
  const twice = cal({ title: 'Sync', people: [me, mira, person('Example, Mira', 'mira@example.org')] });
  const [m] = views(twice, { people: [] });
  assert.deepEqual(m.questions, [{ name: 'Mira Example', address: 'mira@example.com', also: ['mira@example.org'], tag: 'mira' }]);
  // Never by a first name alone.
  assert.equal(views(cal({ title: 'Sync', people: [me, person('Mira', 'mira@example.com'), person('Mira', 'mira@example.org')] }), { people: [] })[0].questions[0].also, undefined);
});
