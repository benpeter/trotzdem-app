import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToPeople, fits, parsePeople, personName, tagName } from '../../core/people.js';

const NOTE = [
  '# Who is who', '',
  '- @tobi: Tobias Example, tobias@example.com',
  '* @nick: Nick Example, NICK@example.com, nick@example.org',
  '- @team: meeting "Team weekly, all"',
  '- nobody: "Room Service", room@example.com',
  '- @mira: slack U0SAMPLE1',
  '- a line of mine', 'and text', '- @broken', '- mira: no at',
].join('\n');

test('the note says who a tag is: names, addresses, Slack ids and meeting titles; what it does not know it leaves', () => {
  assert.deepEqual(parsePeople(NOTE), [
    { tag: 'tobi', line: 2, names: ['Tobias Example'], addresses: ['tobias@example.com'], slack: [], meetings: [] },
    { tag: 'nick', line: 3, names: ['Nick Example'], addresses: ['nick@example.com', 'nick@example.org'], slack: [], meetings: [] },
    { tag: 'team', line: 4, names: [], addresses: [], slack: [], meetings: ['Team weekly, all'] },
    { tag: null, line: 5, names: ['Room Service'], addresses: ['room@example.com'], slack: [], meetings: [] },
    { tag: 'mira', line: 6, names: [], addresses: [], slack: ['U0SAMPLE1'], meetings: [] },
  ]);
  assert.deepEqual(parsePeople(''), []);
});

test('an answer goes to the line of its tag, else to a new one; the rest stays byte for byte', () => {
  const add = (text, tag, who) => addToPeople(text, tag, who);
  assert.deepEqual(add(NOTE, 'tobi', { name: 'Tobias Example', address: 'tobi@example.org' }), {
    line: 2, before: ['- @tobi: Tobias Example, tobias@example.com'], after: ['- @tobi: Tobias Example, tobias@example.com, tobi@example.org'],
  });
  assert.deepEqual(add(NOTE, 'leo', { name: 'Leo Example', address: 'leo@example.com' }), { append: ['- @leo: Leo Example, leo@example.com'] });
  assert.deepEqual(add(NOTE, 'crew', { meeting: 'Crew "A" sync' }), { append: ['- @crew: meeting "Crew \'A\' sync"'] });
  assert.deepEqual(add(NOTE, 'mira', { name: 'Mira Example', slack: 'U0SAMPLE2' }).after, ['- @mira: slack U0SAMPLE1, Mira Example, slack U0SAMPLE2']);
  assert.deepEqual(add(NOTE, null, { name: 'Oskar Example', address: 'oskar@example.com' }), { append: ['- nobody: Oskar Example, oskar@example.com'] });
  // A new note says what it is for.
  const fresh = add('', 'leo', { name: 'Leo Example', address: 'leo@example.com' });
  assert.match(fresh.append[0], /^# /);
  assert.deepEqual(parsePeople(fresh.append.join('\n')).map((p) => p.tag), ['leo']);
  // A comma in a name would split it.
  assert.deepEqual(parsePeople(add('', 'jo', { name: 'Example Co., Jo' }).append.join('\n'))[0].names, ['Example Co., Jo']);
});

test('names as calendars write them', () => {
  assert.equal(personName('Example, Tobias', 't@example.com'), 'Tobias Example');
  assert.equal(personName(' Tobias   Example (Extern) '), 'Tobias Example');
  assert.equal(personName('tobias.example@example.com', 'tobias.example@example.com'), 'Tobias Example');
  assert.equal(personName('', 'tobias@example.com'), '');
  assert.equal(personName(null, null), '');
  assert.equal(tagName('mira'), 'Mira');
  assert.equal(tagName('mira-example'), 'Mira Example');
});

test('a name fits a tag: exact, short or long form, nickname, first-last; never by a letter or two', () => {
  const yes = [['Mira Example', 'mira'], ['Tobias Example', 'tobi'], ['Alex Example', 'alexander'], ['William Example', 'bill'], ['Robert Example', 'bob'],
    ['Mira Example', 'mira-example'], ['Mira Example', 'miraexample'], ['Mira Example', 'mira-e'], ['Jörg Example', 'joerg'], ['Jörg Example', 'jorg'], ['Anna-Lena Example', 'anna'],
    ['Nikolaus Example', 'nick'], ['MIRA EXAMPLE', 'Mira']];
  for (const [name, tag] of yes) assert.ok(fits(name, tag) > 0, `${name} @${tag}`);
  const no = [['Mira Example', 'leo'], ['Jonas Example', 'jo'], ['Tobias Example', 'tom'], ['Mira Example', 'mira-other'], ['Example Mira', 'team'], ['', 'mira'], ['Mira Example', 'example'], ['Maria Example', 'mark']];
  for (const [name, tag] of no) assert.equal(fits(name, tag), 0, `${name} @${tag}`);
  assert.ok(fits('Mira Example', 'mira-example') > fits('Mira Example', 'mira'));
  assert.ok(fits('Tobias Example', 'tobias') > fits('Tobias Example', 'tobi'));
});
