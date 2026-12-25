// Another app saves a note: it empties the file, writes the first `first` characters of the text and, a moment later, the
// rest. during: what happens in that moment, once the vault had time to look. Resolves when the vault has seen it all.
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export async function halfSaved(vault, path, during, { first = 0, text = null } = {}) {
  const whole = text ?? await readFile(join(vault.root, path), 'utf8');
  // However slow the Mac is, the moment is not over before the rest is there.
  const { pauses } = vault;
  vault.pauses = { shorter: 60_000, gone: 60_000 };
  const file = await open(join(vault.root, path), 'w');
  if (first) await file.write(whole.slice(0, first));
  const looking = vault.refresh(path);
  await sleep(60);
  const result = await during();
  await file.write(whole.slice(first));
  await file.close();
  await looking;
  await vault.refresh(path);
  vault.pauses = pauses;
  return result;
}
