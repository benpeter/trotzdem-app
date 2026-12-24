// The accounts GitHub CLI is logged in to. Their tokens stay with it: each is read when it is needed and not kept,
// and which account is the active one stays as it is.
import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

// An app starts without the shell's path.
const PLACES = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin', join(homedir(), '.local/bin'), join(homedir(), 'bin')];
const HOST = 'github.com';

export function findGh(path = process.env.PATH ?? '', places = PLACES) {
  return [...path.split(delimiter).filter(Boolean), ...places].map((dir) => join(dir, 'gh')).find((file) => {
    try {
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }) ?? null;
}

export function ghCli(gh) {
  // A token in the environment would stand in for every account.
  const { GH_TOKEN, GITHUB_TOKEN, GH_HOST, ...env } = process.env;
  const run = (...args) => new Promise((resolve) => {
    execFile(gh, args, { env, timeout: 20_000 }, (err, stdout) => resolve({ ok: !err, out: stdout.trim() }));
  });
  return {
    async logins() {
      const { ok, out } = await run('auth', 'status', '--hostname', HOST, '--json', 'hosts');
      let hosts;
      try {
        ({ hosts } = JSON.parse(out));
      } catch {
        if (ok || !out) return [];
        throw new Error('GitHub CLI is too old to list its accounts. Update it, then check GitHub again.');
      }
      return (hosts[HOST] ?? []).map((a) => a.login).filter(Boolean);
    },
    async token(login) {
      const { ok, out } = await run('auth', 'token', '--hostname', HOST, '--user', login);
      if (!ok || !out) throw new Error('GitHub CLI has no token for this account');
      return out;
    },
  };
}
