// Puts a new Trotzdem in the place of the old one, in a process of its own (server/update.js starts it with the job as JSON):
// waits for the app to quit, swaps the two and opens the new one. The old one goes only after the new one said that it has
// started; if it doesn't, the old one is back. Runs on the app's own Node, so to macOS it is Trotzdem that changes Trotzdem.
import { execFile, execFileSync } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const STEP = 250;
const QUIT = 60_000;
const START = 120_000;

const real = {
  sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
  alive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  },
  open: (app) => new Promise((resolve) => { execFile('/usr/bin/open', [app], () => resolve()); }),
  // What still runs of an app that did not get as far as its page.
  async stop(app) {
    for (const signal of ['SIGTERM', 'SIGKILL']) {
      const pids = execFileSync('/bin/ps', ['-axo', 'pid=,comm='], { encoding: 'utf8', maxBuffer: 1 << 24 }).split('\n').map((l) => l.trim().match(/^(\d+) (.*)$/))
        .filter((m) => m?.[2].startsWith(`${app}/`) && Number(m[1]) !== process.pid).map((m) => Number(m[1]));
      if (!pids.length) return;
      for (const pid of pids) {
        try {
          process.kill(pid, signal);
        } catch {
          // gone already
        }
      }
      await real.sleep(2000);
    }
  },
};

export async function swap({ app, fresh, aside, started, failed, version, pid }, { sleep, alive, open, stop } = real) {
  const until = async (ok, ms) => {
    for (let t = 0; t < ms; t += STEP) {
      if (await ok()) return true;
      await sleep(STEP);
    }
    return ok();
  };
  if (!await until(() => !alive(pid), QUIT)) return;
  const didNot = () => writeFile(failed, JSON.stringify({ version })).catch(() => {});
  await mkdir(dirname(aside), { recursive: true });
  await rm(aside, { recursive: true, force: true });
  try {
    await rename(app, aside);
    try {
      await rename(fresh, app);
    } catch (e) {
      await rename(aside, app);
      throw e;
    }
  } catch {
    await didNot();
    await rm(dirname(aside), { recursive: true, force: true });
    await open(app);
    return;
  }
  await open(app);
  const runs = await until(async () => await readFile(started, 'utf8').catch(() => null) === version, START);
  if (!runs) {
    await stop(app);
    await rename(app, fresh);
    await rename(aside, app);
    await didNot();
    await open(app);
  }
  await rm(dirname(aside), { recursive: true, force: true });
  await rm(dirname(fresh), { recursive: true, force: true });
  await rm(started, { force: true });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await swap(JSON.parse(process.argv[2]));
