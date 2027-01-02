// The gateway ends when the app quits, opens another folder or is replaced. What has begun to change something by then is
// finished, the whole of it, and nothing new begins.
import { setTimeout as sleep } from 'node:timers/promises';

// From when on nothing waits for a note that can't be read, and when it ends whatever is left, in ms. Who ends it with SIGKILL
// may wait for a second only, so what waits has to be taken back by then.
const HURRY = 400;
const LIMIT = 5000;

const begun = new Set();
let over = false;

export const ending = () => over;

// Runs fn, which has to be finished once it has begun.
export function whole(fn) {
  const mine = fn();
  begun.add(mine);
  const done = () => begun.delete(mine);
  mine.then(done, done);
  return mine;
}

// Resolves once all of it is done, or the time is up. hurry: tells what waits that it has to give up.
export async function finish(hurry) {
  over = true;
  const late = setTimeout(hurry, HURRY);
  const all = async () => {
    while (begun.size) {
      await Promise.allSettled([...begun]);
      // What came after it may have something to keep as well.
      await new Promise(setImmediate);
    }
  };
  await Promise.race([all(), sleep(LIMIT)]);
  clearTimeout(late);
}
