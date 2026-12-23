// GitHub CLI, without a shell in between. What it says about an error goes to the log.
import { execFileSync } from 'node:child_process';

export const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'] });

// A release as { isDraft, assets }, or null when there is none.
export function release(run, tag) {
  try {
    return JSON.parse(run('release', 'view', tag, '--json', 'isDraft,assets'));
  } catch {
    return null;
  }
}
export const isOut = (r) => Boolean(r && !r.isDraft && r.assets.some((a) => a.name === 'Trotzdem.zip'));
