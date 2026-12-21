import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hotkeyFromEvent, hotkeyLabel } from '../../core/hotkeys.js';

test('a shortcut as macOS writes it; several are joined with or', () => {
  assert.equal(hotkeyLabel('cmd+opt+]'), '⌥⌘]');
  assert.equal(hotkeyLabel('ctrl+opt+t'), '⌃⌥T');
  assert.equal(hotkeyLabel('shift+cmd+space'), '⇧⌘Space');
  assert.equal(hotkeyLabel('ctrl+opt+t, cmd+opt+t'), '⌃⌥T or ⌥⌘T');
});

test('a pressed key as a shortcut: the key where it sits and the modifiers; it needs ⌘, ⌥ or ⌃', () => {
  assert.equal(hotkeyFromEvent({ code: 'BracketRight', metaKey: true, altKey: true }), 'cmd+opt+]');
  assert.equal(hotkeyFromEvent({ code: 'KeyT', ctrlKey: true, altKey: true }), 'ctrl+opt+t');
  assert.equal(hotkeyFromEvent({ code: 'Digit5', metaKey: true, shiftKey: true }), 'cmd+shift+5');
  assert.equal(hotkeyFromEvent({ code: 'Space', metaKey: true, ctrlKey: true }), 'cmd+ctrl+space');
  assert.equal(hotkeyFromEvent({ code: 'Slash', altKey: true, metaKey: true }), 'cmd+opt+/');
  assert.equal(hotkeyFromEvent({ code: 'KeyA', shiftKey: true }), null);
  assert.equal(hotkeyFromEvent({ code: 'MetaLeft', metaKey: true }), null);
  assert.equal(hotkeyFromEvent({ code: 'F13', metaKey: true }), null);
});
