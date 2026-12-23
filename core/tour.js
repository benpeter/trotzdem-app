// The first tasks of a new folder: each teaches a key, and doing what it says ticks it off (server/api.js). They are lines
// in the notes like any other, found again by their block id as long as they say what they said.
import { newTaskLine, setBlockLink, setTag } from './task.js';

const STEPS = {
  work: 'Press ⏎ to work on this, then x when it is done',
  top3: 'Press t to put this in today’s top 3',
  due: 'Press d, then 1, to make this due tomorrow',
  new: 'Press n and add a task of your own, for example: Buy bread tomorrow',
  inbox: 'Press i to see the inbox, where new tasks wait to be sorted',
};

export const tourLines = (today) => Object.entries(STEPS).map(([step, text]) => setBlockLink(setTag(newTaskLine(text, today), '#now', true), `tour-${step}`));

// Which of them a task is, or null.
export function tourStep(t) {
  const step = /^tour-(\w+)$/.exec(t.blockId ?? '')?.[1];
  return step && Object.hasOwn(STEPS, step) && t.raw.includes(STEPS[step]) ? step : null;
}
