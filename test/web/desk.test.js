import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deskLines, focusLabel } from '../../web/desk.js';
import { COMMANDS } from '../../web/commands.js';

test('back at the desk: where one stopped or the first step, and the task', () => {
  assert.deepEqual(deskLines({ text: 'Write the offer', where: 'page 2', step: false }), { said: 'You were at: page 2', task: 'Write the offer' });
  assert.equal(deskLines({ text: 'Photos', where: 'open the box', step: true }).said, 'First: open the box');
});

test('the areas of a Focus, short', () => {
  assert.equal(focusLabel({ areas: ['work'], except: false }), 'Focus: work');
  assert.equal(focusLabel({ areas: ['work'], except: true }), 'Focus: all but work');
  assert.equal(focusLabel({ areas: ['home', 'garden', 'club', 'kids'], except: false }), 'Focus: home, garden +2');
});

test('the menu of commands lifts the Focus and brings it back', () => {
  const c = COMMANDS.find((x) => x.id === 'macFocus');
  assert.equal(c.when({ focus: null }), false);
  assert.equal(c.name({ focus: { lifted: false } }), 'Show all areas until the Focus changes');
  assert.equal(c.name({ focus: { lifted: true } }), 'Show only the areas of the Focus again');
});
