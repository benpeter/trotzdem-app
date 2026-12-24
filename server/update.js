// Updates of the download: once a day it asks GitHub, without an account, for the latest release, and with a yes it puts that
// in the place of the app. Before anything is replaced the new one has to be Trotzdem, a higher version, signed by the same
// team as the app in use and notarised by Apple. The App Store edition doesn't have this file.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, open, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// A release says itself what it is, in ABOUT (scripts/release/publish.js). GitHub's API is only for the ones that don't: without
// an account it answers 60 times an hour for everyone behind one address.
export const SITE = 'https://github.com/benpeter/trotzdem-app/releases';
export const LATEST = 'https://api.github.com/repos/benpeter/trotzdem-app/releases/latest';
const ABOUT = 'Trotzdem.json';
const HOUR = 60 * 60_000;
const EVERY = 24 * HOUR;
const SLACK = 5000;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const NAME = 'Trotzdem.app';
// The file, what is unpacked from it, and some room to spare.
const ROOM = 4;
const STALLED = 60_000;

const numbers = (v) => v.split('.').map(Number);
export function isNewer(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

const run = (file, ...args) => new Promise((resolve) => {
  execFile(file, args, { timeout: 120_000, maxBuffer: 1 << 24 }, (err, stdout, stderr) => resolve({ ok: !err, out: stdout.trim(), all: stdout + stderr }));
});
// A Developer ID, which only Apple gives out, by the marks in its certificates.
const DEVELOPER_ID = 'anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
const plist = (app, key) => run('/usr/bin/plutil', '-extract', key, 'raw', join(app, 'Contents/Info.plist')).then(({ ok, out }) => (ok ? out : null));

// What macOS says of an app.
export const macTools = {
  id: (app) => plist(app, 'CFBundleIdentifier'),
  version: (app) => plist(app, 'CFBundleShortVersionString'),
  // The team that signed it, when the whole of it is as signed and by a Developer ID; else null.
  async team(app) {
    if (!(await run('/usr/bin/codesign', '--verify', '--deep', '--strict', '-R', `=${DEVELOPER_ID}`, app)).ok) return null;
    return (await run('/usr/bin/codesign', '-d', '--verbose=2', app)).all.match(/^TeamIdentifier=([A-Z0-9]{10})$/m)?.[1] ?? null;
  },
  async notarised(app) {
    const { ok, all } = await run('/usr/sbin/spctl', '--assess', '--type', 'execute', '--verbose=2', app);
    return ok && /^source=Notarized Developer ID$/m.test(all) && (await run('/usr/bin/codesign', '--verify', '-R', '=notarized', app)).ok;
  },
  async unzip(zip, dir) {
    const { ok } = await run('/usr/bin/ditto', '-x', '-k', zip, dir);
    if (!ok) throw new Error('not a zip');
  },
  async free(dir) {
    const { bavail, bsize } = await statfs(dir);
    return bavail * bsize;
  },
  // Its folder can be written to, and the new one can move there in one step. Opened from Downloads, macOS runs an app from
  // a place of its own that can't.
  async replaceable(app, dir) {
    try {
      for (const x of [app, dirname(app)]) await access(x, constants.W_OK);
      return !app.includes('/AppTranslocation/') && (await stat(dirname(app))).dev === (await stat(dir)).dev;
    } catch {
      return false;
    }
  },
};

const WHY = 'This copy isn’t signed for release, so updates are off.';
const refused = (message) => Object.assign(new Error(message), { refused: true });

// app: the one in use; dir: a folder of its own in Caches; settings: () => { check: null until it was asked }; save: (patch)
// => kept; swapper: starts swap.js, which outlives the app; insecure: http, for tests.
export function createUpdates({ app, dir, settings, save, api = LATEST, site = SITE, tools = macTools, now = Date.now, log = () => {}, onChange = () => {}, swapper = startSwap, insecure = false, write = (file, chunk) => file.write(chunk) }) {
  const at = { state: join(dir, 'state.json'), zip: join(dir, 'Trotzdem.zip'), fresh: join(dir, 'new'), old: join(dir, 'old'), started: join(dir, 'started'), failed: join(dir, 'failed') };
  // checked: when GitHub last said what is out; latest: { version, url, zip, size, digest }; hidden: a version that was put away.
  const kept = { checked: null, latest: null, hidden: null };
  let mine = { version: null, team: null, replaceable: false };
  let tried = -Infinity;
  let state = null;
  let progress = null;
  let error = null;
  // Why the last look had no answer, or null.
  let trouble = null;
  let swapped = false;

  const keep = async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(`${at.state}.new`, JSON.stringify(kept));
    await rename(`${at.state}.new`, at.state);
  };
  const clear = () => Promise.all([at.zip, at.fresh].map((x) => rm(x, { recursive: true, force: true })));
  const is = (next, more = null) => {
    [state, progress] = [next, more];
    onChange();
  };

  const ready = (async () => {
    Object.assign(kept, await readFile(at.state, 'utf8').then(JSON.parse).catch(() => ({})));
    await mkdir(dir, { recursive: true });
    const [version, team, replaceable] = await Promise.all([tools.version(app), tools.team(app), tools.replaceable(app, dir)]);
    mine = { version, team, replaceable };
    swapped = (await readdir(dir)).includes('old');
    const failed = await readFile(at.failed, 'utf8').then(JSON.parse).catch(() => null);
    if (failed) {
      if (failed.version === kept.latest?.version) error = `${failed.version} didn’t start; ${version} is back.`;
      await rm(at.failed, { force: true });
      swapped = false;
    }
    await clear();
    onChange();
  })().catch((e) => log(`update: ${e.message}`));

  const available = () => Boolean(mine.team && mine.version);
  const news = () => (available() && kept.latest && isNewer(kept.latest.version, mine.version) ? kept.latest : null);
  const secure = (url) => insecure || String(url).startsWith('https://');

  // The latest release as { version, url, zip, size, digest }, or null when the answer is none.
  const usable = (r) => (typeof r.version === 'string' && VERSION_RE.test(r.version) && Number.isInteger(r.size) && r.size > 0 && /^[0-9a-f]{64}$/.test(r.digest ?? '') ? r : null);
  const ways = [
    { url: `${site}/latest/download/${ABOUT}`, read: ({ version, size, sha256 }) => usable({ version, url: `${site}/tag/v${version}`, zip: `${site}/download/v${version}/Trotzdem.zip`, size, digest: sha256 }) },
    { url: api, read: (r) => {
      const file = r.assets?.find((a) => a.name === 'Trotzdem.zip');
      return r.draft || r.prerelease || !file ? null : usable({ version: r.tag_name?.replace(/^v/, ''), url: r.html_url, zip: file.browser_download_url, size: file.size, digest: file.digest?.replace(/^sha256:/, '') });
    } },
  ];
  async function ask() {
    const said = [];
    for (const { url, read } of ways) {
      if (!secure(url)) throw new Error('not https');
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Trotzdem' }, signal: AbortSignal.timeout(20_000) });
      const body = await res.text();
      if (res.ok && secure(res.url)) {
        try {
          const latest = read(JSON.parse(body));
          if (latest) return latest;
        } catch {
          // not what it should be
        }
      }
      said.push(`${new URL(url).host} ${res.status}`);
    }
    log(`update: GitHub did not say what is out (${said.join(', ')})`);
    return null;
  }

  // Only an answer that says what is out counts as the look of the day.
  async function check() {
    if (!available()) return;
    tried = now();
    let latest;
    try {
      latest = await ask();
      trouble = latest ? null : 'GitHub couldn’t confirm the latest version';
    } catch (e) {
      log(`update: GitHub was not reached (${e.name})`);
      trouble = 'Can’t reach GitHub';
    }
    if (!latest) return void onChange();
    kept.checked = new Date(now()).toISOString();
    if (latest.version !== kept.latest?.version) error = null;
    kept.latest = latest;
    log(`update: ${mine.version} here, ${latest.version} out`);
    await keep();
    onChange();
  }

  async function download({ zip, size, digest }) {
    if (!secure(zip)) throw refused('The download link isn’t usable. Get it from trotzdem.dev.');
    if (await tools.free(dir) < size * ROOM) throw refused('Not enough disk space.');
    const abort = new AbortController();
    const res = await fetch(zip, { headers: { 'user-agent': 'Trotzdem' }, signal: abort.signal });
    if (!res.ok || !secure(res.url)) throw new Error(`GitHub answered ${res.status}`);
    const hash = createHash('sha256');
    const file = await open(at.zip, 'w');
    let got = 0;
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(), STALLED);
    };
    try {
      alive();
      for await (const chunk of res.body) {
        alive();
        got += chunk.length;
        if (got > size) break;
        hash.update(chunk);
        await write(file, chunk);
        const done = Math.floor((got / size) * 20) * 5;
        if (done !== progress) is('getting', done);
      }
    } finally {
      clearTimeout(timer);
      abort.abort();
      await file.close();
    }
    if (got !== size || hash.digest('hex') !== digest) throw refused('The download is damaged. Try again.');
  }

  // Whether the new one may take the place of the app in use.
  async function inspect(fresh, wanted) {
    if (await tools.id(fresh) !== await tools.id(app)) throw refused('The download can’t be trusted. Get it from trotzdem.dev.');
    const version = await tools.version(fresh);
    if (version !== wanted || !isNewer(version, mine.version)) throw refused(`Expected version ${wanted}, got ${version}.`);
    if (await tools.team(fresh) !== mine.team) throw refused('The download can’t be trusted. Get it from trotzdem.dev.');
    if (!await tools.notarised(fresh)) throw refused('The download can’t be trusted. Get it from trotzdem.dev.');
  }

  let getting = null;
  async function fetchIt(next) {
    error = null;
    is('getting', 0);
    try {
      await clear();
      await mkdir(at.fresh, { recursive: true });
      await download(next);
      is('checking');
      await tools.unzip(at.zip, at.fresh).catch((e) => { throw e.code === 'ENOSPC' ? e : refused('The download is damaged. Try again.'); });
      const [name, ...rest] = (await readdir(at.fresh)).filter((f) => f !== '__MACOSX');
      if (name !== NAME || rest.length) throw refused('The download can’t be trusted. Get it from trotzdem.dev.');
      await inspect(join(at.fresh, NAME), next.version);
      await rm(at.zip, { force: true });
      log(`update: ${next.version} is ready`);
      is('ready');
    } catch (e) {
      await clear().catch(() => {});
      error = e.refused ? e.message : e.code === 'ENOSPC' ? 'Not enough disk space.' : 'The download stopped. Try again.';
      log(`update: refused ${next.version}: ${error}${e.refused ? '' : ` (${e.code ?? e.message})`}`);
      is(null);
    }
  }

  return {
    ready,
    check,
    // Up to 1.5.0 an answer that said nothing counted too: then there is no latest one.
    tick: () => (settings().check === true && now() - ((kept.latest && Date.parse(kept.checked)) || -Infinity) >= EVERY - SLACK && now() - tried >= HOUR - SLACK ? check() : Promise.resolve()),
    // The answer to the question, and the switch in the settings.
    async answer(yes) {
      await save({ check: yes });
      if (yes) await this.tick();
      onChange();
    },
    async hide() {
      kept.hidden = news()?.version ?? kept.hidden;
      error = null;
      await keep();
      onChange();
    },
    // Gets and checks it; install() then swaps. With an app that can't be replaced there is only the page of the download.
    get() {
      const next = news();
      if (!next || !mine.replaceable || state === 'ready') return Promise.resolve();
      getting ??= fetchIt(next).finally(() => { getting = null; });
      return getting;
    },
    // pid: of the app, which quits next. swap.js waits for that.
    async install(pid) {
      const next = news();
      if (state !== 'ready' || !next) throw new RangeError('there is no update to install');
      const fresh = join(at.fresh, NAME);
      try {
        await inspect(fresh, next.version);
      } catch (e) {
        error = e.message;
        log(`update: refused ${next.version}: ${error}`);
        await clear();
        is(null);
        throw new RangeError(e.message);
      }
      await rm(at.started, { force: true });
      swapper({ app, fresh, aside: join(at.old, NAME), started: at.started, failed: at.failed, version: next.version, pid });
      is('installing');
    },
    // The page is there: after a swap that is the word swap.js waits for.
    async started() {
      if (!swapped) return;
      swapped = false;
      await writeFile(at.started, mine.version);
    },
    // The line in the list: the question, or what is out; null for nothing. link: it has to be fetched by hand.
    line() {
      if (!available()) return null;
      if (settings().check === null) return { ask: true };
      const next = news();
      if (!next || (next.version === kept.hidden && !state)) return null;
      return { version: next.version, url: next.url, state: state ?? (mine.replaceable ? 'out' : 'link'), progress, error };
    },
    info: () => ({ available: available(), why: available() ? null : WHY, version: mine.version, checked: kept.checked, trouble, latest: news() && { version: news().version, url: news().url }, error }),
  };
}

function startSwap(job) {
  spawn(process.execPath, [fileURLToPath(new URL('./swap.js', import.meta.url)), JSON.stringify(job)], { detached: true, stdio: 'ignore', cwd: '/' }).unref();
}
