// The tokens of GitHub accounts in the Mac's keychain, through the helper the Mac app ships (mac/keychain.swift).
// A token goes to it on its input, because other programs can read the arguments of a process.
import { execFile } from 'node:child_process';

const NOT_THERE = 44;

export function keychainBridge(helper) {
  const run = (args, input = '') => new Promise((resolve, reject) => {
    const p = execFile(helper, args, { timeout: 20_000 }, (err, stdout, stderr) => {
      if (err?.code === NOT_THERE) resolve(null);
      else if (err) reject(new Error(stderr.trim() || 'the keychain did not answer'));
      else resolve(stdout);
    });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
  return {
    get: (id) => run(['get', id]),
    set: (id, token) => run(['set', id], token),
    remove: (id) => run(['remove', id]),
  };
}
