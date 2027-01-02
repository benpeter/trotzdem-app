// Writes a note over the old one. Nothing empties it first, so an end at any moment leaves the old text or the new one, and the
// file stays the same one: its creation date, its other names, what is attached to it. A rename over it would lose those.
import { open as openFile, rm } from 'node:fs/promises';
import { basename } from 'node:path';

const all = async (file, bytes) => {
  for (let at = 0; at < bytes.length;) at += (await file.write(bytes, at, bytes.length - at, at)).bytesWritten;
};

// open: for tests.
export async function overwrite(path, text, { open = openFile } = {}) {
  const now = Buffer.from(text);
  let file;
  let old = null;
  try {
    file = await open(path, 'r+');
    old = await file.readFile();
  } catch (e) {
    await file?.close();
    if (file || e.code !== 'ENOENT') throw e;
    file = await open(path, 'wx');
  }
  try {
    // In one go, as macOS doesn't end a process in the middle of that. Where the old text was longer there are empty lines until
    // the cut: cutting first could lose text, and cutting last would leave the old end there a second time.
    await all(file, old?.length > now.length ? Buffer.concat([now, Buffer.alloc(old.length - now.length, '\n')]) : now);
    if (old?.length > now.length) await file.truncate(now.length);
  } catch (e) {
    // A full disk, for one.
    if (old) {
      await all(file, old).then(() => file.truncate(old.length)).catch(() => {
        throw new Error(`“${basename(path, '.md')}” was written only in part (${e.code}), and its old text could not be put back. Please look at it.`);
      });
    }
    else await rm(path, { force: true });
    throw e;
  } finally {
    await file.close();
  }
}
