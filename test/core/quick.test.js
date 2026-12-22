import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quick, tokenAt } from '../../core/quick.js';

// Tuesday.
const today = '2026-12-15';
const known = { people: ['mira', 'leo', 'priya', 'anna-lena'], projects: ['kitchen', 'web-shop', 'move/boxes'], tags: ['#ctx/call', '#errand', '#agenda/mira'], areas: ['home', 'work'] };
const read = (text, more = {}) => quick(text, { today, ...known, ...more });
const line = (text, more) => {
  const r = read(text, more);
  return [r.text, ...r.found.map((f) => f.label)];
};
const plain = (text, more) => assert.deepEqual(line(text, more), [text]);

test('a day as the last word is the due date', () => {
  assert.deepEqual(line('Buy bread fri'), ['Buy bread', 'due Fri 18 Dec']);
  assert.equal(read('Buy bread fri').found[0].value, '2026-12-18');
  assert.deepEqual(line('Buy bread Friday'), ['Buy bread', 'due Fri 18 Dec']);
  assert.deepEqual(line('Brot kaufen morgen'), ['Brot kaufen', 'due Wed 16 Dec']);
  assert.deepEqual(line('Brot kaufen heute'), ['Brot kaufen', 'due Tue 15 Dec']);
  assert.deepEqual(line('Brot kaufen freitag'), ['Brot kaufen', 'due Fri 18 Dec']);
  assert.deepEqual(line('Buy bread tomorrow'), ['Buy bread', 'due Wed 16 Dec']);
  assert.deepEqual(line('Send the invoice 2w'), ['Send the invoice', 'due Tue 29 Dec']);
  assert.deepEqual(line('Geschenke einpacken 24.12.'), ['Geschenke einpacken', 'due Thu 24 Dec']);
  assert.deepEqual(line('Renew the pass 2027-01-05'), ['Renew the pass', 'due Tue 5 Jan']);
});

test('by, on, due, bis and am go with the day', () => {
  assert.deepEqual(line('Call Mira by fri'), ['Call Mira', 'due Fri 18 Dec']);
  assert.deepEqual(line('Call Mira on Monday'), ['Call Mira', 'due Mon 21 Dec']);
  assert.deepEqual(line('Mira anrufen bis freitag'), ['Mira anrufen', 'due Fri 18 Dec']);
  assert.deepEqual(line('Mira anrufen bis zum 24.12.'), ['Mira anrufen', 'due Thu 24 Dec']);
  assert.deepEqual(line('Mira anrufen am Montag'), ['Mira anrufen', 'due Mon 21 Dec']);
});

test('ordinary sentences stay as they are, in English and German', () => {
  for (const s of [
    'Buch 3', 'Buch 3 lesen', 'Kapitel 2 lesen', 'Read chapter 3', 'Order 12 chairs', 'Buy an iPhone 17', 'Meet at 5', 'Room 24',
    'Find out what to do', 'Tell Leo so', 'Ask who I am', 'Ist das so', 'Plan next week', 'Plan for tomorrow', 'Slides for today',
    'Buy cream for the sun', 'Buch über den Mond', 'Fahrt zum Mond', 'Foto vom Mond', 'Kaffee am Morgen', 'Guten Morgen', 'Notes from Friday', 'Notizen von Montag',
    'Der Bericht vom Freitag', 'Black Friday', 'Update to version 1.2.', 'Kapitel 1.2.', 'Fix the 3D', 'Buy a lamp with 5W', 'Work with Tom', 'Fri', 'tomorrow', '3',
    'Friday drinks with Leo', 'Fri sort the photos', 'Write mira@example.com', 'Learn C#', 'Call +49 170 1234567', 'Call +49', 'Learn C++', 'Meet @ 5', 'Rate is 2+2',
    'Ask @nina about it', 'Paint the +garage', 'Meeting um 14.30', 'Costs 24.12', 'Wow!', 'Do it now!1', 'E = mc2', '1.', 'a - b', 'Say hi to @', 'Read “Friday”',
    'Ask Leo and sat', 'Freitag und Montag', 'The day after tomorrow', 'Bis morgen', 'Gestern und heute', 'Seit heute', 'Until fri',
  ]) plain(s);
});

test('what is only offered: a number, short days, days after for or the', () => {
  const offer = (text) => read(text).offer && [read(text).offer.src, read(text).offer.label];
  assert.deepEqual(offer('Buch 3'), ['3', 'due Fri 18 Dec']);
  assert.deepEqual(offer('Plan next week'), ['next week', 'due Mon 21 Dec']);
  assert.deepEqual(offer('Buy bread fr'), ['fr', 'due Fri 18 Dec']);
  assert.deepEqual(offer('Buy bread tom'), ['tom', 'due Wed 16 Dec']);
  assert.deepEqual(offer('Plan for tomorrow'), ['tomorrow', 'due Wed 16 Dec']);
  for (const s of ['Buy bread', 'Read the', 'Do we', 'Order 120', 'Buy bread fri', '3', 'Find out what to do']) assert.equal(offer(s), null, s);
  assert.deepEqual(line('Water the plants 3', { taken: ['3'] }), ['Water the plants', 'due Fri 18 Dec']);
  assert.deepEqual(line('Plan the trip next week', { taken: ['next week'] }), ['Plan the trip', 'due Mon 21 Dec']);
});

test('people and projects in use: at the end they leave the text, inside they stay as a word', () => {
  assert.deepEqual(line('Send the numbers @mira'), ['Send the numbers', '@mira']);
  assert.deepEqual(line('Ask @mira about the venue'), ['Ask Mira about the venue', '@mira']);
  assert.deepEqual(line('Ask @Mira, then @leo'), ['Ask Mira, then', '@mira', '@leo']);
  assert.deepEqual(line('Order tiles +kitchen'), ['Order tiles', '+kitchen']);
  assert.deepEqual(line('Paint the +kitchen walls'), ['Paint the kitchen walls', '+kitchen']);
  assert.deepEqual(line('Pack +move/boxes'), ['Pack', '+move/boxes']);
  assert.deepEqual(read('Ask @mira').found[0], { kind: 'person', value: 'mira', src: '@mira', label: '@mira' });
  // Without the name nothing sensible would be left.
  assert.deepEqual(line('Call @mira'), ['Call Mira', '@mira']);
  assert.deepEqual(line('Call @anna-lena tomorrow'), ['Call Anna-Lena', '@anna-lena', 'due Wed 16 Dec']);
  assert.deepEqual(line('Reply to @mira by fri'), ['Reply to Mira', '@mira', 'due Fri 18 Dec']);
  assert.deepEqual(line('Termin mit @leo'), ['Termin mit Leo', '@leo']);
  // One project at most: the last one.
  assert.deepEqual(line('Plan +kitchen +web-shop'), ['Plan +kitchen', '+web-shop']);
});

test('tags stay where they are typed, as notes write them; those in use, new ones and tiers say what they are', () => {
  assert.deepEqual(line('Buy bread #errand'), ['Buy bread #errand', '#errand']);
  assert.deepEqual(line('Buy bread #now #a/home'), ['Buy bread #now #a/home', 'now', 'home']);
  assert.deepEqual(line('Buy bread #garden'), ['Buy bread #garden', '#garden (new)']);
  assert.deepEqual(line('Buy bread #a/garden'), ['Buy bread #a/garden', 'garden (new area)']);
  plain('Rebase #12');
  plain('Close acme/web#12');
});

test('a priority as !1 to !5', () => {
  assert.deepEqual(line('Pay the rent !1'), ['Pay the rent', 'highest priority']);
  assert.deepEqual(read('Pay the rent !2 fri').found.map((f) => [f.kind, f.value]), [['priority', '1'], ['due', '2026-12-18']]);
  plain('Say hi !6');
});

test('all together, in any order at the end', () => {
  assert.deepEqual(line('Order the tiles fri @mira +kitchen #a/home'), ['Order the tiles #a/home', 'due Fri 18 Dec', '@mira', '+kitchen', 'home']);
  assert.deepEqual(line('Order the tiles @mira +kitchen by fri'), ['Order the tiles', '@mira', '+kitchen', 'due Fri 18 Dec']);
});

test('back to plain text, one by one; new people and projects only when asked for', () => {
  assert.deepEqual(line('Order the tiles @mira fri', { plain: ['fri'] }), ['Order the tiles Mira fri', '@mira']);
  assert.deepEqual(line('Order the tiles @mira fri', { plain: ['fri', '@mira'] }), ['Order the tiles @mira fri']);
  assert.deepEqual(read('Ask @nina').unknown, { kind: 'person', src: '@nina', value: 'nina' });
  assert.deepEqual(read('Paint +garage fri').unknown, { kind: 'project', src: '+garage', value: 'garage' });
  assert.equal(read('Call +49').unknown, null);
  assert.deepEqual(line('Ask @nina about it', { fresh: ['@nina'] }), ['Ask Nina about it', '@nina (new)']);
  assert.equal(read('Ask @nina about it', { fresh: ['@nina'] }).found[0].create, true);
});

test('the word at the cursor that starts with @, # or +', () => {
  assert.deepEqual(tokenAt('Ask @mi about', 7), { from: 4, to: 7, sign: '@', typed: 'mi' });
  assert.deepEqual(tokenAt('Ask @', 5), { from: 4, to: 5, sign: '@', typed: '' });
  assert.deepEqual(tokenAt('Buy #a/ho', 9), { from: 4, to: 9, sign: '#', typed: 'a/ho' });
  assert.equal(tokenAt('mira@ex', 7), null);
  assert.equal(tokenAt('C#', 2), null);
  assert.equal(tokenAt('Ask @mira ', 10), null);
  assert.equal(tokenAt('Call +49', 8), null);
});
