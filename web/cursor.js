// The rows the cursor was on, for ⌘←: back to where it was before it last jumped. A jump is any way to another row but a
// single step (↑ ↓) or ⌘← itself: following a task that moved, a new task, ⌘→, a click, the end of a search.
// view: the list it is in, a search or a filter being one of its own.
export function createCursor() {
  const at = new Map();
  const before = new Map();
  let quiet = false;
  let again = false;
  return {
    // The row the list came to rest on.
    settle(view, row) {
      const was = at.get(view);
      if (was !== undefined && was !== row && !quiet) before.set(view, was);
      at.set(view, row);
      quiet = false;
    },
    // The next change is a step, or the list changed by itself.
    step() { quiet = true; },
    changed() { quiet = true; },
    // What was pressed, as its command or its key; ⌘ on its own is on the way to ⌘←.
    key(key) { if (key !== 'before' && key !== 'Meta') again = false; },
    // Where ⌘← goes in a list of so many rows.
    left(view, row, length) {
      const place = Math.min(before.get(view) ?? 0, length - 1);
      const to = again || place === row ? 0 : place;
      again = true;
      quiet = true;
      return Math.max(0, to);
    },
  };
}
