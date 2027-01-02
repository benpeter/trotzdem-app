// Loaded into a gateway before its own code (node --import): a write empties the file, as writeFile does, and the text follows
// SLOW_WRITE ms later, or never for a note with HANG_WRITE. A read of the note HANG_READ has no answer once something was written.
// As on a real disk, what has no answer keeps one of Node's threads: it reads the pipe NO_ANSWER, which nobody writes to.
// Says "writing <file>" when a write begins.
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';

const { SLOW_WRITE = '0', HANG_WRITE, HANG_READ, NO_ANSWER } = process.env;
const { writeFile, readFile, open } = fsp;
const never = () => readFile(NO_ANSWER);
let written = false;
const begin = async (file) => {
  written = true;
  process.stderr.write(`writing ${basename(file)}\n`);
  if (HANG_WRITE && file.endsWith('.md')) return never();
  return new Promise((ok) => { setTimeout(ok, Number(SLOW_WRITE)); });
};
fsp.writeFile = async (file, text, options) => {
  await writeFile(file, '', options);
  await begin(file);
  return writeFile(file, text, options);
};
fsp.readFile = (file, ...more) => (HANG_READ && written && basename(String(file)) === HANG_READ ? never() : readFile(file, ...more));
// Notes are written over (server/write.js): the same wait, then the text.
fsp.open = async (file, ...more) => {
  const handle = await open(file, ...more);
  const { write } = handle;
  handle.write = async (...args) => { await begin(file); return write.apply(handle, args); };
  return handle;
};
syncBuiltinESMExports();
