// A task from text selected in another app (core/links.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstLink, selectionTaskText as task } from '../../core/links.js';
import { githubText } from '../../core/mentions.js';

test('the text on one line, without the mark of a list', () => {
  assert.equal(task({ text: '  Ask Mira\n\n about   the boiler \n' }), 'Ask Mira about the boiler');
  assert.equal(task({ text: '- [ ] Ask Mira' }), 'Ask Mira');
  assert.equal(task({ text: '• Ask Mira' }), 'Ask Mira');
  assert.equal(task({ text: ' \n\t ' }), null);
  assert.equal(task({ text: 7 }), null);
});

test('nothing in it becomes a tag or a link of its own', () => {
  assert.equal(task({ text: '#now or never [x](y)' }), '\\#now or never \\[x\\](y)');
});

test('a long one ends at a word', () => {
  const t = task({ text: 'word '.repeat(200) });
  assert.ok(t.length <= 301 && t.endsWith('word…'), t);
});

test('the page or the document it is from, when the app says', () => {
  assert.equal(task({ text: 'New prices', title: 'Prices | acme', url: 'https://acme.example/p(1)' }), 'New prices [Prices | acme](https://acme.example/p%281%29)');
  assert.equal(task({ text: 'New prices', url: 'https://www.acme.example/prices' }), 'New prices [acme.example](https://www.acme.example/prices)');
  assert.equal(task({ text: 'Sign here', title: 'x', url: 'file:///Users/priya/My%20lease.pdf' }), 'Sign here [My lease.pdf](file:///Users/priya/My%20lease.pdf)');
  assert.equal(task({ text: 'See https://acme.example/a', url: 'https://acme.example/a' }), 'See https://acme.example/a');
  for (const url of ['javascript:alert(1)', 'about:blank', 'x-app://1', '', null]) assert.equal(task({ text: 'Hi', url }), 'Hi');
});

test('a document is a link of the task', () => {
  const description = 'Sign here [My lease.pdf](file:///Users/priya/My%20lease.pdf)';
  assert.equal(firstLink(description), 'file:///Users/priya/My%20lease.pdf');
  assert.equal(githubText({ description }).text, 'Sign here My lease.pdf');
  assert.deepEqual(githubText({ description }).web.map((w) => w.url), ['file:///Users/priya/My%20lease.pdf']);
});
