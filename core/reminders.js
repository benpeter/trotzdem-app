// Apple Reminders as inbox tasks: a reminder as the Mac app's helper reads it (mac/reminders.swift)
// becomes a task line, its notes and link in the text.
import { newTaskLine, setDate, setPriority } from './task.js';

// EventKit priorities (1–4 high, 5 medium, 6–9 low, 0 none) as obsidian-tasks codes.
const priorityOf = (p) => (!p ? null : p <= 4 ? '1' : p === 5 ? '2' : '4');
const oneLine = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

// r: { title, notes?, url?, priority?, due?: 'YYYY-MM-DD', created?: 'YYYY-MM-DD' }
export function reminderLine(r, today) {
  const text = [[oneLine(r.title), oneLine(r.notes)].filter(Boolean).join(' · '), r.url].filter(Boolean).join(' ');
  let line = newTaskLine(text, r.created ?? today);
  if (priorityOf(r.priority)) line = setPriority(line, priorityOf(r.priority));
  if (r.due) line = setDate(line, 'due', r.due);
  return line;
}
