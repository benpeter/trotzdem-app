import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reminderLine } from '../../core/reminders.js';

const today = '2026-12-17';

test('a reminder becomes an inbox task: title and notes, its link, priority, due date and the day it was made', () => {
  assert.equal(reminderLine({ title: 'Call the plumber' }, today), '- [ ] Call the plumber ➕ 2026-12-17');
  assert.equal(
    reminderLine({
      title: ' Buy  milk ', notes: 'oat\nnot soy', url: 'https://example.com/x', priority: 1, due: '2026-12-20', created: '2026-12-10',
    }, today),
    '- [ ] Buy milk · oat not soy https://example.com/x ⏫ ➕ 2026-12-10 📅 2026-12-20',
  );
  assert.equal(reminderLine({ title: 'A', priority: 5 }, today), '- [ ] A 🔼 ➕ 2026-12-17');
  assert.equal(reminderLine({ title: 'A', priority: 9 }, today), '- [ ] A 🔽 ➕ 2026-12-17');
  assert.equal(reminderLine({ title: 'A', priority: 0 }, today), '- [ ] A ➕ 2026-12-17');
  assert.equal(reminderLine({ title: '', notes: 'only notes' }, today), '- [ ] only notes ➕ 2026-12-17');
  assert.equal(reminderLine({ title: 'Plan #now #a/home' }, today), '- [ ] Plan #now #a/home ➕ 2026-12-17');
});
