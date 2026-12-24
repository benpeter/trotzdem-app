import { test } from 'node:test';
import assert from 'node:assert/strict';
import { focusLabel } from '../../web/focus.js';
import { COMMANDS } from '../../web/commands.js';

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
