// A question that closes by itself: `after` milliseconds with nothing typed end it (done), any text stops the clock, and
// an empty field starts it anew. An input method at work counts as typing. set, clear, now: a clock, for the tests.
export function createIdle({ after, done, set = (fn, ms) => setTimeout(fn, ms), clear = (t) => clearTimeout(t), now = () => Date.now() }) {
  let open = false;
  let text = '';
  let composes = false;
  let held = false;
  let timer = null;
  let ends = null;

  function halt() {
    if (timer !== null) clear(timer);
    timer = null;
    ends = null;
  }
  function look() {
    if (ends === null || now() < ends) return;
    halt();
    open = false;
    done();
  }
  function again() {
    halt();
    if (!open || held || composes || text.trim()) return;
    ends = now() + after;
    timer = set(look, after);
  }
  return {
    start(value) {
      open = true;
      composes = false;
      text = value;
      again();
    },
    typed(value) {
      text = value;
      again();
    },
    composing(on, value) {
      composes = on;
      text = value;
      again();
    },
    // While VoiceOver is on: it may still be reading the question out.
    hold(on) {
      if (held === on) return;
      held = on;
      again();
    },
    stop() {
      open = false;
      halt();
    },
    // A window out of sight may have its timers held back.
    look,
  };
}
