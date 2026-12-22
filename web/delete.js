// ⌫ on a task asks, and ⌫ again deletes. key: the tasks asked about, so another selection or a changed line is a new question.
// Presses that go on after a prompt or a second step closed, or that come from a key held down, are not meant for the task.
const QUIET_MS = 700;

export function createDelete(now = () => performance.now()) {
  let asking = null;
  let quiet = -Infinity;
  return {
    // Asked about these tasks, or about any.
    asked: (key) => (key === undefined ? asking !== null : asking === key),
    ask(key) { asking = key; },
    cancel() { asking = null; },
    closed() { quiet = now(); },
    // 'ask', 'delete', or null for a press that does nothing.
    press(key, repeat) {
      if (asking === null && now() - quiet < QUIET_MS) {
        quiet = now();
        return null;
      }
      if (repeat) return null;
      if (asking === key) {
        asking = null;
        return 'delete';
      }
      asking = key;
      return 'ask';
    },
  };
}
