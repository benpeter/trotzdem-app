// What a plugin suggested for a task (index.js), so an unchanged one is not asked for again. A file for this user only, with the labels it
// picked; which task they are for is a hash of its text and note.
//
// about: what the answer is for; its: { sha256, model }, the plugin's code and the model it asked. Another of either starts anew.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const MOST = 2000;
const OLD = 30 * 24 * 60 * 60_000;
const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 40);

export async function openAnswers(file, { now = Date.now, log = () => {} } = {}) {
  let kept = {};
  try { kept = JSON.parse(await readFile(file, 'utf8')) ?? {}; } catch { /* none yet */ }
  let last = Promise.resolve();
  const save = () => {
    if (!file) return last;
    last = last.then(async () => {
      if (!Object.keys(kept).length) return rm(file, { force: true });
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.new`, JSON.stringify(kept), { mode: 0o600 });
      return rename(`${file}.new`, file);
    }).catch((e) => log(`plugins: answers: ${e.code ?? 'not saved'}`));
    return last;
  };
  return {
    get(id, sha256, about) {
      const mine = kept[id];
      const x = mine?.sha256 === sha256 ? mine.answers[hash(about)] : null;
      return x && now() - x.at < OLD ? x.picks : null;
    },
    put(id, { sha256, model }, about, picks) {
      if (kept[id]?.sha256 !== sha256 || kept[id].model !== model) kept[id] = { sha256, model, answers: {} };
      const mine = kept[id];
      const list = Object.entries({ ...mine.answers, [hash(about)]: { at: now(), picks } }).filter(([, x]) => now() - x.at < OLD);
      // The one just given is in, whatever the clock said before.
      mine.answers = Object.fromEntries(list.length > MOST ? list.sort(([, a], [, b]) => a.at - b.at).slice(-MOST) : list);
      return save();
    },
    forget(id) {
      if (!kept[id]) return last;
      delete kept[id];
      return save();
    },
  };
}
