import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneText, nothingIn } from '../../web/done.js';
import { commandsFor, choicesFor, hintBar } from '../../web/commands.js';

const task = (x) => ({ id: 'a:1', text: 'Buy bread', labels: [], tags: [], tier: 'now', overdue: false, top3: false, pinned: false, wf: false, active: false, news: null, done: false, ...x });
const ctx = (x = {}) => ({
  items: x.item === null ? [] : [task(x.item)], marked: false, screen: 'focus', filter: null, group: null, active: null, link: null, at: null, links: 0, undo: false, slack: true, obsidian: null,
  native: true, github: false, floaterTop3: true, today: '2026-12-15', areas: [], suggestions: [], hotkeys: null, reviewsDue: [], tour: null, meeting: null, question: null, ...x, item: x.item === null ? null : task(x.item),
});
const names = (x) => commandsFor(ctx(x)).filter((r) => r.group === 'task').map((r) => r.name);
const bar = (x) => hintBar(ctx(x)).map((r) => `${r.key} ${r.label}`);

test('⌘C copies the list as plain text, its titles over the tasks', () => {
  assert.equal(doneText([{ title: 'Today, Tue 15 Dec', tasks: [{ text: 'Buy bread' }, { text: 'Call Mira' }] }, { title: 'Yesterday, Mon 14 Dec', tasks: [{ text: 'Read' }] }]),
    'Today, Tue 15 Dec\n- Buy bread\n- Call Mira\n\nYesterday, Mon 14 Dec\n- Read');
  assert.equal(nothingIn('month'), 'Nothing finished in the last 30 days.');
});

test('a finished task is opened again, looked at and copied, and nothing else', () => {
  assert.deepEqual(names({ item: { done: true } }), ['Open again', 'Open the note', 'Copy the text', 'Duplicate the task']);
  assert.ok(!choicesFor(ctx({ item: { done: true } })).some((r) => ['due', 'start', 'wait', 'priority'].includes(r.of)));
  assert.deepEqual(bar({ item: { done: true } }).slice(0, 2), ['x open again', 'n new']);
});

test('the bar of Done names the periods, of an old task its three answers', () => {
  assert.deepEqual(bar({ screen: 'done', item: { done: true } }).slice(0, 4), ['1 today', '2 this week', '3 last week', '4 30 days']);
  assert.deepEqual(bar({ screen: 'weekly', old: true }).slice(0, 3), ['j keep', '1 2 3 now, next, later', '- let go']);
});
