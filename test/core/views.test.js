import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFile as parse } from '../../core/file.js';
import {
  allView, facets, focusView, groupView, inboxView, letterKeys, movedId, reviewView, reviewsDue, toItem,
} from '../../core/views.js';

const parseFile = (path, text) => parse(path, text, { 'Areas/Home': 'home' });
const today = '2026-12-15';
const vault = parseFile('Tasks.md', [
  '- [ ] A working #now #doing',
  '- [ ] B overdue top3 #now #top3 📅 2026-12-14',
  '- [ ] C top3 #now #top3',
  '- [ ] D due today #next 📅 2026-12-15',
  '- [ ] E overdue #now 📅 2026-12-10',
  '- [ ] F high #now ⏫',
  '- [ ] G plain #now',
  '- [ ] H deferred #now 🛫 2026-12-20',
  '- [ ] I later #later',
  '- [ ] J deferred top3 #now #top3 🛫 2026-12-20',
  '- [ ] K inbox item',
  '- [ ] L waiting #now #wf #a/acme',
].join('\n')).tasks;

const names = (s) => s.tasks.map((t) => t.text[0]);

test('focus view pins the active task and orders the sections', () => {
  const v = focusView(vault, today);
  assert.equal(v.active.text, 'A working');
  assert.deepEqual(v.sections.map((s) => s.id), ['top3', 'overdue', 'today', 'now', 'waiting']);
  assert.deepEqual(v.sections.map(names), [['B', 'C'], ['E'], ['D'], ['F', 'G'], ['L']]);
});

test('empty sections are dropped and a deferred active task still shows', () => {
  const v = focusView(parseFile('a.md', '- [ ] X #now #doing 🛫 2026-12-30\n- [ ] Y #next').tasks, today);
  assert.equal(v.active.text, 'X');
  assert.deepEqual(v.sections, []);
});

test('counts per tier, inbox and waiting', () => {
  assert.deepEqual(focusView(vault, today).counts, { now: 9, next: 1, later: 1, inbox: 1, snoozed: 0, wf: 1 });
});

test('items expose what the UI needs', () => {
  const l = toItem(vault[11], today);
  assert.equal(l.id, 'Tasks.md:11');
  assert.equal(l.tier, 'now');
  assert.equal(l.area, 'acme');
  assert.equal(l.wf, true);
  assert.equal(l.top3, false);
  assert.equal(l.core, 'L waiting');
  const b = toItem(vault[1], today);
  assert.equal(b.dueLabel, 'yesterday');
  assert.equal(b.overdue, true);
});

test('items name the mail, Slack or web link of a task', () => {
  const [m, s, w, n] = parseFile('L.md', [
    '- [ ] [Re: x](message://%3Ca@b%3E) see [doc](https://docs.io/a)',
    '- [ ] [Review the PR (#web-dev)](https://sample-team.slack.com/archives/C1/p1700000000000100)',
    '- [ ] read [the doc](https://docs.io/a)',
    '- [ ] plain acme/web-app#1',
  ].join('\n')).tasks.map((t) => toItem(t, today));
  assert.deepEqual([m.mail, m.slack, m.link], ['message://%3Ca@b%3E', null, 'message://%3Ca@b%3E']);
  assert.deepEqual([s.mail, s.slack, s.link], [null, 'https://sample-team.slack.com/archives/C1/p1700000000000100', 'https://sample-team.slack.com/archives/C1/p1700000000000100']);
  assert.equal(s.text, 'Review the PR (#web-dev)');
  assert.deepEqual([w.mail, w.slack, w.link], [null, null, 'https://docs.io/a']);
  assert.deepEqual([n.mail, n.slack, n.link], [null, null, null]);
});

test('all tasks: every open task by tier, then waiting and inbox, the active and deferred ones too', () => {
  const v = allView(vault, today);
  assert.equal(v.active.text, 'A working');
  assert.deepEqual(v.sections.map((s) => s.id), ['now', 'next', 'later', 'inbox', 'waiting']);
  assert.deepEqual(v.sections.map(names), [['F', 'E', 'B', 'A', 'C', 'G', 'H', 'J'], ['D'], ['I'], ['K'], ['L']]);
});

test('search words narrow any view: every word in the text or the path', () => {
  const texts = (v) => v.sections.flatMap(names);
  assert.deepEqual(texts(allView(vault, today, { filter: { q: 'top3' } })), ['B', 'C', 'J']);
  assert.deepEqual(texts(allView(vault, today, { filter: { q: 'DEFERRED top3' } })), ['J']);
  assert.deepEqual(texts(allView(vault, today, { filter: { q: 'acme' } })), ['L']);
  assert.deepEqual(texts(allView(vault, today, { filter: { q: 'tasks.md inbox' } })), ['K']);
  assert.deepEqual(texts(focusView(vault, today, { filter: { q: 'overdue' } })), ['B', 'E']);
  assert.deepEqual(texts(inboxView(vault, today, { filter: { q: 'inbox' } })), ['K']);
  assert.deepEqual(texts(inboxView(vault, today, { filter: { q: 'overdue' } })), []);
  assert.deepEqual(texts(reviewView('daily', vault, today, { filter: { q: 'overdue' } })), ['E', 'B']);
});

test('pinned tasks get their own section above the top 3, in pin order', () => {
  const tasks = parseFile('Tasks.md', [
    '- [ ] A working #now #doing ^a1',
    '- [ ] P1 pinned top3 #now #top3 ^p1',
    '- [ ] P2 pinned deferred #later 🛫 2026-12-30 ^p2',
    '- [ ] C top3 #now #top3',
    '- [ ] G plain #now',
  ].join('\n')).tasks;
  const pins = [{ path: 'Tasks.md', id: 'p2' }, { path: 'Tasks.md', id: 'p1' }, { path: 'Tasks.md', id: 'a1' }, { path: 'Tasks.md', id: 'gone' }];
  const v = focusView(tasks, today, { pins });
  assert.equal(v.active.text, 'A working');
  assert.equal(v.active.pinned, true);
  assert.deepEqual(v.sections.map((s) => s.id), ['pinned', 'top3', 'now']);
  assert.deepEqual(v.sections.map(names), [['P', 'P'], ['C'], ['G']]);
  assert.deepEqual(v.sections[0].tasks.map((t) => [t.text, t.pinned]), [['P2 pinned deferred', true], ['P1 pinned top3', true]]);
  assert.equal(allView(tasks, today, { pins, filter: { q: 'P1' } }).sections[0].tasks[0].pinned, true);
});

test('waiting for takes a task out of the inbox, like a tier does', () => {
  const tasks = parseFile('a.md', '- [ ] W #wf\n- [ ] I plain\n- [ ] N #next').tasks;
  assert.equal(focusView(tasks, today).counts.inbox, 1);
});

test('the inbox view groups unprocessed tasks by file, oldest file first, in file order', () => {
  const tasks = [
    ...parseFile('_org/Inbox/_Tasks.md', '- [ ] N2 new ➕ 2026-12-14\n- [ ] N1 newer ➕ 2026-12-15\n- [ ] T tiered #now').tasks,
    ...parseFile('Areas/Home/Tasks.md', '- [ ] H home ➕ 2026-11-01\n- [ ] W waiting #wf').tasks,
    ...parseFile('Notes/Old.md', '- [ ] O undated #a/books').tasks,
  ];
  const v = inboxView(tasks, today);
  assert.deepEqual(v.sections.map((s) => [s.id, s.title]), [
    ['Notes/Old.md', 'Old'], ['Areas/Home/Tasks.md', 'Tasks'], ['_org/Inbox/_Tasks.md', '_Tasks'],
  ]);
  assert.deepEqual(v.sections.map((s) => s.tasks.map((t) => t.text)), [['O undated'], ['H home'], ['N2 new', 'N1 newer']]);
  assert.equal(v.counts.inbox, 4);
  assert.equal(v.sections[1].tasks[0].areaGuess, 'home');
  assert.equal(v.sections[0].tasks[0].areaGuess, null);
});

test('waiting for gets its own section below now, by priority, then due date, like now', () => {
  const tasks = parseFile('a.md', [
    '- [ ] N now #now',
    '- [ ] W1 older #wf ➕ 2026-12-01',
    '- [ ] W2 newer high #next #wf ⏫ ➕ 2026-12-10',
    '- [ ] W4 due #wf 📅 2026-12-20',
    '- [ ] W3 snoozed #wf 🛫 2026-12-20',
  ].join('\n')).tasks;
  const v = focusView(tasks, today);
  assert.deepEqual(v.sections.map((s) => [s.id, s.tasks.map((t) => t.text)]), [
    ['now', ['N now']], ['waiting', ['W2 newer high', 'W4 due', 'W1 older']],
  ]);
});

test('items carry their project and their other tags', () => {
  const [t] = parseFile('a.md', '- [ ] X #now #p/talk #ctx/call #agenda/anna #a/home #top3 #wf #doing').tasks;
  const i = toItem(t, today);
  assert.equal(i.project, 'talk');
  assert.deepEqual(i.labels, ['#ctx/call', '#agenda/anna']);
});

test('daily review: #now by due date, deferred ones apart', () => {
  const tasks = parseFile('a.md', [
    '- [ ] O overdue #now 📅 2026-12-14',
    '- [ ] T today #now 📅 2026-12-15',
    '- [ ] W week #now 📅 2026-12-20',
    '- [ ] L later date #now 📅 2027-01-20',
    '- [ ] N no date #now ⏫',
    '- [ ] M no date low #now',
    '- [ ] D deferred #now 🛫 2026-12-18',
    '- [ ] X next #next',
  ].join('\n')).tasks;
  const v = reviewView('daily', tasks, today);
  assert.deepEqual(v.sections.map((s) => s.id), ['overdue', 'today', 'week', 'later', 'nodate', 'deferred']);
  assert.deepEqual(v.sections.map(names), [['O'], ['T'], ['W'], ['L'], ['N', 'M'], ['D']]);
  assert.equal(v.review.kind, 'daily');
});

test('weekly review: #next by area, then #now older than a week without a due date', () => {
  const tasks = [
    ...parseFile('Areas/Home/Tasks.md', '- [ ] H1 #next\n- [ ] H2 #next #a/books').tasks,
    ...parseFile('Inbox.md', [
      '- [ ] A acme #next #a/acme',
      '- [ ] U no area #next',
      '- [ ] F deferred #next 🛫 2026-12-30',
      '- [ ] S stale #now ➕ 2026-12-01',
      '- [ ] R recent #now ➕ 2026-12-10',
      '- [ ] Q stale with due #now ➕ 2026-12-01 📅 2026-12-20',
      '- [ ] B books now #now #a/books',
    ].join('\n')).tasks,
  ];
  const v = reviewView('weekly', tasks, today);
  assert.deepEqual(v.sections.map((s) => s.title), ['acme', 'books', 'home', 'No area', 'On #now for over a week']);
  assert.deepEqual(v.sections.map((s) => s.tasks.map((t) => t.text)), [['A acme'], ['H2'], ['H1'], ['U no area'], ['S stale']]);
  assert.deepEqual(v.review.notes, ['1 #next deferred, not shown', 'No #now in: acme, home']);
});

test('monthly review: every #later task by area, deferred ones too', () => {
  const tasks = parseFile('Areas/Home/x.md', '- [ ] A #later\n- [ ] B #later 🛫 2027-03-01\n- [ ] C #later #a/music\n- [ ] D #next').tasks;
  const v = reviewView('monthly', tasks, today);
  assert.deepEqual(v.sections.map((s) => [s.title, s.tasks.map((t) => t.text)]), [['home', ['A', 'B']], ['music', ['C']]]);
});

test('reviews fall due: daily each day, weekly after 7 days, monthly after 30', () => {
  assert.deepEqual(reviewsDue({ daily: '2026-12-15', weekly: '2026-12-08', monthly: '2026-11-15' }, today), []);
  assert.deepEqual(reviewsDue({ daily: '2026-12-14', weekly: '2026-12-07', monthly: '2026-11-14' }, today), ['daily', 'weekly', 'monthly']);
  assert.deepEqual(reviewsDue({}, today), ['daily', 'weekly', 'monthly']);
});

test('a review falls due once there is something in it; one never done, once a task is as old as its round', () => {
  const due = (last, ...lines) => reviewsDue(last, today, parseFile('a.md', lines.join('\n')).tasks);
  assert.deepEqual(due({}), []);
  assert.deepEqual(due({}, '- [ ] A', '- [ ] B #now ➕ 2026-12-15'), []);
  assert.deepEqual(due({}, '- [ ] B #now ➕ 2026-12-14'), ['daily']);
  assert.deepEqual(due({}, '- [ ] B #next ➕ 2026-12-08', '- [ ] C #later ➕ 2026-11-15'), []);
  assert.deepEqual(due({}, '- [ ] B #next ➕ 2026-12-07', '- [ ] C #later ➕ 2026-11-14'), ['weekly', 'monthly']);
  // No creation date: it may be old.
  assert.deepEqual(due({}, '- [ ] B #next'), ['weekly']);
  const before = { daily: '2026-12-14', weekly: '2026-12-01', monthly: '2026-12-01' };
  assert.deepEqual(due(before, '- [ ] B #now ➕ 2026-12-15'), ['daily']);
  assert.deepEqual(due(before, '- [ ] B #next ➕ 2026-12-15'), ['weekly']);
  assert.deepEqual(due({ ...before, daily: today }, '- [ ] B #now'), []);
});

test('items carry their repeat rule', () => {
  assert.equal(toItem(parseFile('a.md', '- [ ] A #now 🔁 every week 📅 2026-12-15').tasks[0], today).recurrence, 'every week');
});

test('a filter narrows every view to an area, a project or a tag; the active task stays', () => {
  const tasks = [
    ...parseFile('Areas/Home/A.md', '- [ ] H home #now').tasks,
    ...parseFile('B.md', [
      '- [ ] A active #now #doing #a/acme',
      '- [ ] J kitchen #now #p/kitchen #agenda/mira',
      '- [ ] K tiles #next #p/kitchen/tiles',
      '- [ ] I inbox item #p/kitchen',
    ].join('\n')).tasks,
  ];
  const texts = (v) => v.sections.flatMap((s) => s.tasks.map((t) => t.text));
  const byArea = focusView(tasks, today, { filter: { area: 'home' } });
  assert.equal(byArea.active.text, 'A active');
  assert.deepEqual(texts(byArea), ['H home']);
  assert.equal(byArea.counts.now, 1);
  assert.deepEqual(texts(focusView(tasks, today, { filter: { tag: '#agenda' } })), ['J kitchen']);
  assert.deepEqual(texts(reviewView('weekly', tasks, today, { filter: { project: 'kitchen' } })), ['K tiles']);
  assert.deepEqual(texts(inboxView(tasks, today, { filter: { project: 'kitchen' } })), ['I inbox item']);
  assert.deepEqual(texts(inboxView(tasks, today, { filter: { tag: '#agenda' } })), []);
});

test('facets: the areas (tag or folder), projects and free tags in use, most used first', () => {
  const tasks = [
    ...parseFile('Areas/Home/A.md', '- [ ] H1 #now\n- [ ] H2 #next #p/garden').tasks,
    ...parseFile('B.md', [
      '- [ ] A1 #now #a/acme #p/kitchen/tiles #ctx/call',
      '- [ ] A2 #next #a/acme #p/kitchen #ctx/call #agenda/mira #top3',
      '- [ ] X #later',
    ].join('\n')).tasks,
  ];
  assert.deepEqual(facets(tasks), {
    areas: [['acme', 2], ['home', 2]],
    projects: [['garden', 1], ['kitchen', 1], ['kitchen/tiles', 1]],
    tags: [['#ctx/call', 2], ['#agenda/mira', 1]],
  });
});

test('letter keys: each name gets its first letter that is still free, then a digit', () => {
  assert.deepEqual(letterKeys(['acme', 'home', 'hobby', 'math', 'mechanics', 'mo', 'm']), [
    ['a', 'acme'], ['h', 'home'], ['o', 'hobby'], ['m', 'math'], ['e', 'mechanics'], ['1', 'mo'], ['2', 'm'],
  ]);
  assert.deepEqual(letterKeys(['work/side', 'w']), [['w', 'work/side'], ['1', 'w']]);
});

test('waiting tasks stay in their section, at its bottom, in the section\'s order; a pin keeps its place', () => {
  const tasks = parseFile('a.md', [
    '- [ ] T top3 waiting #now #top3 #wf',
    '- [ ] U top3 #now #top3',
    '- [ ] O overdue waiting #now #wf 📅 2026-12-01',
    '- [ ] Q overdue #now 📅 2026-12-10',
    '- [ ] D due today waiting #now #wf 📅 2026-12-15',
    '- [ ] E due today waiting high #now #wf ⏫ 📅 2026-12-15',
    '- [ ] F due today #now 📅 2026-12-15',
    '- [ ] N plain #now',
    '- [ ] W plain waiting #now #wf',
    '- [ ] P pinned waiting #now #wf ^p1',
    '- [ ] X next waiting #next #wf',
    '- [ ] Y next #next',
  ].join('\n')).tasks;
  const v = focusView(tasks, today, { pins: [{ path: 'a.md', id: 'p1' }] });
  assert.deepEqual(v.sections.map((s) => s.id), ['pinned', 'top3', 'overdue', 'today', 'now', 'waiting']);
  assert.deepEqual(v.sections.map(names), [['P'], ['U', 'T'], ['Q', 'O'], ['F', 'E', 'D'], ['N'], ['W', 'X']]);
  const daily = reviewView('daily', tasks, today);
  assert.deepEqual(daily.sections.map((s) => s.id), ['overdue', 'today', 'nodate']);
  assert.deepEqual(daily.sections.map(names), [['Q', 'O'], ['F', 'E', 'D'], ['U', 'N', 'T', 'W', 'P']]);
  const weekly = reviewView('weekly', tasks, today);
  assert.deepEqual(weekly.sections.map(names), [['Y', 'X']]);
});

test('grouping: any view by due date, area, project, tag or person, in the view\'s order; waiting ones last', () => {
  const tasks = [
    ...parseFile('Areas/Home/A.md', '- [ ] H home #now 📅 2026-12-16\n- [ ] U top3 waiting #now #top3 #wf').tasks,
    ...parseFile('B.md', [
      '- [ ] A active #now #doing #a/acme',
      '- [ ] T top3 #now #top3 #a/acme #p/kitchen #agenda/mira 📅 2026-12-20',
      '- [ ] O overdue #now #a/acme #p/hall #agenda/mira #agenda/priya 📅 2026-12-10',
      '- [ ] W waiting #now #wf #a/acme #p/kitchen #ctx/call',
      '- [ ] N plain #now #a/acme',
      '- [ ] M soon #now #a/acme 📅 2026-12-18',
      '- [ ] L later date #now #a/acme 📅 2027-01-30',
    ].join('\n')).tasks,
  ];
  const v = focusView(tasks, today);
  assert.deepEqual(v.sections.flatMap(names), ['T', 'U', 'O', 'H', 'M', 'L', 'N', 'W']);
  const groups = (by) => groupView(v, by, today).sections.map((s) => [s.title, names(s).join('')]);
  assert.deepEqual(groups('due'), [
    ['Overdue', 'O'], ['Tomorrow', 'H'], ['Next 7 days', 'MT'], ['Later', 'L'], ['No due date', 'NUW'],
  ]);
  assert.deepEqual(groups('area'), [['acme', 'TOMLNW'], ['home', 'HU']]);
  assert.deepEqual(groups('project'), [['hall', 'O'], ['kitchen', 'TW'], ['No project', 'HMLNU']]);
  assert.deepEqual(groups('tag'), [['#agenda/mira', 'TO'], ['#agenda/priya', 'O'], ['#ctx/call', 'W'], ['No tags', 'HMLNU']]);
  assert.deepEqual(groups('person'), [['@mira', 'TO'], ['@priya', 'O'], ['No one', 'HMLNUW']]);
  const g = groupView(v, 'area', today);
  assert.equal(g.active.text, 'A active');
  assert.deepEqual(g.counts, v.counts);
  assert.deepEqual(g.group, 'area');
  assert.equal(groupView(v, null, today), v);
  assert.deepEqual(groupView(reviewView('daily', tasks, today), 'person', today).sections.map((s) => s.title), ['@mira', '@priya', 'No one']);
});

test('items carry their mail link', () => {
  const [a, b] = parseFile('a.md', '- [ ] [Budget](message://%3Cabc@x%3E) #now\n- [ ] B #now').tasks;
  assert.equal(toItem(a, today).mail, 'message://%3Cabc@x%3E');
  assert.equal(toItem(b, today).mail, null);
});

test('a row that moved because lines came or went above it is found by its line; one that was changed keeps its id', () => {
  const at = (line, raw) => ({ id: `a.md:${line}`, path: 'a.md', raw });
  const before = [at(0, '- [ ] A'), at(1, '- [ ] B'), at(2, '- [ ] C')];
  const after = [at(0, '- [ ] A'), at(2, '- [ ] B'), at(3, '- [ ] C')];
  assert.equal(movedId('a.md:2', before, after), 'a.md:3');
  assert.equal(movedId('a.md:0', before, after), 'a.md:0');
  assert.equal(movedId('a.md:1', before, [at(1, '- [ ] B #now')]), 'a.md:1');
  assert.equal(movedId('a.md:9', before, after), 'a.md:9');
  assert.equal(movedId(null, before, after), null);
});

// What server/github.js answers for a task: the links it has with their states, and the word when it is back.
const github = (back, refs = {}) => ({ back: (t) => back[t.description[0]] ?? null, refs: (t) => refs[t.description[0]] ?? [], news: () => null });

test('a waiting task that is back sits under Today, at its bottom, sorted like the others; deferred ones come too', () => {
  const tasks = parseFile('a.md', [
    '- [ ] D due today #now 📅 2026-12-15',
    '- [ ] E due waiting #now #wf 📅 2026-12-15',
    '- [ ] F back high #wf ⏫',
    '- [ ] G back deferred #wf 🛫 2026-12-30',
    '- [ ] H still waiting #wf',
    '- [ ] I back but overdue #wf 📅 2026-12-01',
    '- [ ] J back and top3 #now #wf #top3',
  ].join('\n')).tasks;
  const v = focusView(tasks, today, { github: github({ F: 'merged', G: 'closed', I: 'merged', J: 'merged' }) });
  assert.deepEqual(v.sections.map((s) => [s.id, names(s)]), [['top3', ['J']], ['overdue', ['I']], ['today', ['D', 'F', 'E', 'G']], ['waiting', ['H']]]);
  assert.deepEqual(v.sections[2].tasks.map((t) => t.back), [null, 'merged', null, 'closed']);
  assert.deepEqual(focusView(tasks, today).sections.map((s) => s.id), ['top3', 'overdue', 'today', 'waiting']);
  const due = groupView(v, 'due', today);
  assert.deepEqual(due.sections.map((s) => [s.title, names(s)]), [['Overdue', ['I']], ['Today', ['D', 'E', 'J', 'F', 'G']], ['No due date', ['H']]]);
});

test('every view gives its tasks the states of their GitHub links', () => {
  const ref = { key: 'acme/web#1', name: 'acme/web#1', url: 'u', at: 2, state: 'open' };
  const tasks = parseFile('a.md', '- [ ] A x #now #doing\n- [ ] B y').tasks;
  const opts = { github: github({}, { A: [ref], B: [ref] }) };
  assert.deepEqual(focusView(tasks, today, opts).active.refs, [ref]);
  assert.deepEqual(inboxView(tasks, today, opts).sections[0].tasks[0].refs, [ref]);
  assert.deepEqual(allView(tasks, today, opts).sections[0].tasks[0].refs, [ref]);
  assert.deepEqual(reviewView('daily', tasks, today, opts).sections[0].tasks[0].refs, [ref]);
  assert.deepEqual(toItem(tasks[1], today).refs, []);
});

test('a waiting task whose start date came asks again under Today, at its bottom, and stays there', () => {
  const list = parseFile('Tasks.md', [
    '- [ ] A due #now 📅 2026-12-15',
    '- [ ] B asks today #wf 🛫 2026-12-15',
    '- [ ] C asks since two days #now #wf 🛫 2026-12-13',
    '- [ ] D snoozed before the update #wf 🛫 2026-12-09',
    '- [ ] E not yet #wf 🛫 2026-12-16',
    '- [ ] F waits without a date #wf',
    '- [ ] G does not wait #now 🛫 2026-12-15',
    '- [ ] H repeats by its start date #wf 🔁 every week 🛫 2026-12-15',
    '- [ ] I repeats, due later #wf 🔁 every week 🛫 2026-12-15 📅 2026-12-20',
    '- [ ] J asks and is overdue #wf 🛫 2026-12-14 📅 2026-12-14',
  ].join('\n')).tasks;
  const v = focusView(list, today, { asks: '2026-12-10' });
  const of = (id) => names(v.sections.find((s) => s.id === id));
  assert.deepEqual(of('today'), ['A', 'B', 'C', 'I']);
  assert.deepEqual(of('overdue'), ['J']);
  assert.deepEqual(of('waiting').sort(), ['D', 'F', 'H']);
  assert.deepEqual(v.sections.flatMap((s) => s.tasks).filter((t) => t.ask).map((t) => t.text[0]).sort(), ['B', 'C', 'I', 'J']);
  // Before the first start of 1.3 nothing asks.
  assert.ok(!focusView(list, today).sections.flatMap((s) => s.tasks).some((t) => t.ask));
  const all = allView(list, today, { asks: '2026-12-10' });
  assert.deepEqual(all.sections.flatMap((s) => s.tasks).filter((t) => t.ask).length, 4);
  assert.deepEqual(names(groupView(v, 'due', today).sections.find((s) => s.id === 'group:due:today')), ['A', 'I', 'B', 'C']);
});

test('a snoozed inbox task leaves the inbox until its day, and the counts say so', () => {
  const tasks = parseFile('a.md', '- [ ] Bread\n- [ ] Tent 🛫 2026-12-20\n  - [ ] Poles\n- [ ] Lamp 🛫 2026-12-15\n- [ ] Milk\n  - [ ] Oat 🛫 2026-12-20').tasks;
  const v = inboxView(tasks, '2026-12-15');
  assert.deepEqual(v.sections.map((s) => s.tasks.map((t) => t.text)), [['Bread', 'Lamp', 'Milk']]);
  assert.deepEqual([v.counts.inbox, v.counts.snoozed], [3, 1]);
  assert.deepEqual([focusView(tasks, '2026-12-15').counts.inbox, inboxView(tasks, '2026-12-20').counts.snoozed], [3, 0]);
  assert.ok(allView(tasks, '2026-12-15').sections.flatMap((s) => s.tasks).some((t) => t.text === 'Tent'));
});
