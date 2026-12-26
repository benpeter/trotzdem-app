// The download's own updates: what is offered, what is refused, and the swap of the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSettings } from '../../server/settings.js';
import { createUpdates, isNewer, macTools } from '../../server/update.js';
import { swap } from '../../server/swap.js';

const DAY = 24 * 60 * 60_000;
const ZIP = Buffer.from('the new app, zipped');

const SUM = createHash('sha256').update(ZIP).digest('hex');
const LIMIT = JSON.stringify({ message: 'API rate limit exceeded for 203.0.113.7.' });
// GitHub: the file of the latest release that says what it is, its API, and the download. tag, size, digest and body can be wrong.
// file: false for a release without that file, or what it says instead; fileStatus, status: how the file and the API answer.
async function hub(t, x = {}) {
  const asked = [];
  const server = createServer((req, res) => {
    asked.push({ url: req.url, auth: req.headers.authorization, agent: req.headers['user-agent'] });
    if (h.down) return void req.socket.destroy();
    if (req.url === '/releases/latest/download/Trotzdem.json') {
      const status = h.fileStatus ?? (h.file === false ? 404 : 200);
      res.writeHead(status);
      return void res.end(status !== 200 ? 'Not Found' : typeof h.file === 'string' ? h.file : JSON.stringify({ version: (h.tag ?? 'v1.3.1').slice(1), size: h.size ?? ZIP.length, sha256: h.digest ?? SUM, ...h.file }));
    }
    if (req.url === '/latest') {
      const body = { tag_name: h.tag ?? 'v1.3.1', draft: false, prerelease: h.prerelease ?? false, html_url: 'https://github.com/benpeter/trotzdem-app/releases/tag/v1.3.1',
        assets: [{ name: 'Trotzdem.zip', size: h.size ?? ZIP.length, digest: `sha256:${h.digest ?? SUM}`, browser_download_url: `${h.base}/zip` }] };
      res.writeHead(h.status ?? 200, { 'content-type': 'application/json' });
      return void res.end([403, 429].includes(h.status) ? LIMIT : JSON.stringify(body));
    }
    if (h.cut) {
      res.writeHead(200, { 'content-length': ZIP.length });
      res.write(ZIP.subarray(0, 5));
      return void setTimeout(() => req.socket.destroy(), 20);
    }
    res.writeHead(200);
    return void res.end(h.body ?? ZIP);
  });
  const h = { asked, ...x };
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  h.base = `http://127.0.0.1:${server.address().port}`;
  return h;
}

// tools: what macOS would say, of the app in use and of the new one.
async function setup(t, { is = {}, fresh = {}, own = 'TEAM', ...x } = {}) {
  const h = await hub(t, x);
  const root = await mkdtemp(join(tmpdir(), 'tro-update-'));
  const app = join(root, 'Applications', 'Trotzdem.app');
  await mkdir(join(app, 'Contents'), { recursive: true });
  const settings = await openSettings(join(root, 'settings.json'));
  const clock = { now: Date.parse('2026-12-24T09:00:00Z') };
  const said = [];
  const swaps = [];
  const facts = { id: 'com.benpeter.tro', version: '1.3.1', team: 'TEAM', notarised: true, ...fresh };
  const tools = {
    version: async (at) => (at === app ? '1.3.0' : facts.version), id: async (at) => (at === app ? 'com.benpeter.tro' : facts.id),
    team: async (at) => (at === app ? own : facts.team), notarised: async () => facts.notarised,
    free: async () => is.free ?? 1e12, replaceable: async () => is.replaceable ?? true,
    unzip: async (zip, dir) => { if (is.unzip) throw is.unzip; await mkdir(join(dir, facts.folder ?? 'Trotzdem.app'), { recursive: true }); },
  };
  const make = () => createUpdates({
    app, dir: join(root, 'update'), api: `${h.base}/latest`, site: `${h.base}/releases`, tools, settings: () => settings.get().updates, save: (updates) => settings.set({ updates }), now: () => clock.now,
    log: (line) => said.push(line), swapper: (job) => swaps.push(job), insecure: true, ...(is.write && { write: is.write }),
  });
  const updates = make();
  await updates.ready;
  return { h, root, app, updates, make, settings, clock, said, swaps, facts, left: async () => (existsSync(join(root, 'update')) ? (await readdir(join(root, 'update'))).filter((f) => f !== 'state.json') : []) };
}

test('it asks first, once, and until then nothing goes online', async (t) => {
  const s = await setup(t);
  assert.deepEqual(s.updates.line(), { ask: true });
  await s.updates.tick();
  assert.deepEqual(s.h.asked, []);
  await s.updates.answer(false);
  assert.equal(s.updates.line(), null);
  s.clock.now += 3 * DAY;
  await s.updates.tick();
  assert.deepEqual(s.h.asked, []);
  // By hand it looks all the same.
  await s.updates.check();
  assert.equal(s.updates.info().latest.version, '1.3.1');
});

test('on, it looks at once and then once a day, without an account, and says what is out', async (t) => {
  const s = await setup(t);
  await s.updates.answer(true);
  assert.equal(s.h.asked.length, 1);
  assert.deepEqual([s.h.asked[0].auth, s.h.asked[0].agent], [undefined, 'Trotzdem']);
  assert.deepEqual(s.updates.line(), { version: '1.3.1', url: `${s.h.base}/releases/tag/v1.3.1`, state: 'out', progress: null, error: null });
  s.clock.now += DAY - 60_000;
  await s.updates.tick();
  assert.equal(s.h.asked.length, 1);
  // Also not after a restart.
  const again = s.make();
  await again.ready;
  await again.tick();
  assert.equal(s.h.asked.length, 1);
  assert.equal(again.line().version, '1.3.1');
  s.clock.now += 60_000;
  await again.tick();
  assert.equal(s.h.asked.length, 2);
});

test('GitHub not reached is no look: again after an hour, and nothing is said', async (t) => {
  const s = await setup(t, { down: true });
  await s.updates.answer(true);
  assert.equal(s.updates.line(), null);
  await s.updates.tick();
  assert.equal(s.h.asked.length, 1);
  s.h.down = false;
  s.clock.now += 60 * 60_000;
  await s.updates.tick();
  assert.equal(s.updates.line().version, '1.3.1');
});

test('the release says itself what it is, so the API and its limit are not needed', async (t) => {
  const s = await setup(t, { status: 403 });
  await s.updates.answer(true);
  assert.deepEqual(s.h.asked.map((x) => x.url), ['/releases/latest/download/Trotzdem.json']);
  assert.equal(s.updates.line().version, '1.3.1');
  assert.equal(s.updates.info().trouble, null);
  await s.updates.get();
  assert.equal(s.updates.line().state, 'ready');
  assert.equal(s.h.asked.at(-1).url, '/releases/download/v1.3.1/Trotzdem.zip');
});

test('a release without that file, or with one that says nothing usable: the API says what is out', async (t) => {
  for (const x of [{ file: false }, { fileStatus: 503 }, { file: 'no JSON' }, { file: 'null' }, { file: { version: '../../x' } }, { file: { version: 7 } }, { file: { size: '16' } }, { file: { size: -1 } }, { file: { sha256: 'abc' } }]) {
    const s = await setup(t, x);
    await s.updates.answer(true);
    assert.deepEqual(s.h.asked.map((r) => r.url), ['/releases/latest/download/Trotzdem.json', '/latest'], JSON.stringify(x));
    assert.equal(s.updates.line()?.version, '1.3.1', JSON.stringify(x));
    await s.updates.get();
    assert.equal(s.updates.line().state, 'ready');
  }
});

test('an answer that is none is no look of the day: again after an hour, and until then it says so', async (t) => {
  for (const x of [{ status: 403 }, { status: 429 }, { status: 500 }, { status: 503 }, { status: 404 }, { tag: 'nightly' }, { prerelease: true }]) {
    const s = await setup(t, { file: false, ...x });
    await s.updates.answer(true);
    const what = JSON.stringify(x);
    assert.equal(s.updates.info().checked, null, what);
    assert.match(s.updates.info().trouble, /couldn’t confirm/, what);
    s.clock.now += 59 * 60_000;
    await s.updates.tick();
    assert.equal(s.h.asked.length, 2, what);
    Object.assign(s.h, { status: 200, tag: 'v1.3.1', prerelease: false });
    s.clock.now += 60_000;
    await s.updates.tick();
    assert.equal(s.updates.line()?.version, '1.3.1', what);
    assert.deepEqual([s.updates.info().trouble, s.updates.info().checked !== null], [null, true], what);
  }
});

test('asked by hand, it says when GitHub can not answer, and keeps what it knew', async (t) => {
  const s = await setup(t);
  await s.updates.answer(true);
  const { checked } = s.updates.info();
  Object.assign(s.h, { file: false, status: 403 });
  s.clock.now += 60_000;
  await s.updates.check();
  assert.match(s.updates.info().trouble, /couldn’t confirm/);
  assert.deepEqual([s.updates.info().checked, s.updates.line().version], [checked, '1.3.1']);
  s.h.down = true;
  await s.updates.check();
  assert.match(s.updates.info().trouble, /Can’t reach GitHub/);
  Object.assign(s.h, { down: false, file: undefined });
  await s.updates.check();
  assert.equal(s.updates.info().trouble, null);
});

test('a look that an older version counted without an answer does not hold up the next one', async (t) => {
  const s = await setup(t);
  await writeFile(join(s.root, 'update', 'state.json'), JSON.stringify({ checked: new Date(s.clock.now - 60_000).toISOString(), latest: null, hidden: null }));
  const again = s.make();
  await again.ready;
  await s.settings.set({ updates: { check: true } });
  await again.tick();
  assert.equal(again.line().version, '1.3.1');
});

test('the same version, an older one, a prerelease or a tag of another kind is no news', async (t) => {
  for (const x of [{ tag: 'v1.3.0' }, { tag: 'v1.2.9' }, { tag: 'v2.0.0-beta.1' }, { tag: 'nightly' }, { file: false, prerelease: true }, { file: false, tag: 'v2.0.0-beta.1' }, { file: false, status: 404 }]) {
    const s = await setup(t, x);
    await s.updates.answer(true);
    assert.equal(s.updates.line(), null, JSON.stringify(x));
  }
  assert.ok(isNewer('1.10.0', '1.9.9') && isNewer('2.0.0', '1.99.99') && !isNewer('1.3.0', '1.3.0') && !isNewer('1.2.10', '1.3.0'));
});

test('put away, it stays away until the next version', async (t) => {
  const s = await setup(t);
  await s.updates.answer(true);
  await s.updates.hide();
  assert.equal(s.updates.line(), null);
  s.h.tag = 'v1.3.2';
  s.clock.now += DAY;
  await s.updates.tick();
  assert.equal(s.updates.line().version, '1.3.2');
});

test('put away, it can still be installed from the settings', async (t) => {
  const s = await setup(t);
  await s.updates.answer(true);
  await s.updates.hide();
  await s.updates.get();
  assert.equal(s.updates.line().state, 'ready');
});

test('installing: the file is checked, unpacked and handed to the swap, with the old one kept', async (t) => {
  const s = await setup(t);
  await s.updates.answer(true);
  await s.updates.get();
  assert.equal(s.updates.line().state, 'ready');
  assert.deepEqual(await s.left(), ['new']);
  await s.updates.install(4242);
  const [job] = s.swaps;
  assert.deepEqual([job.app, job.version, job.pid], [s.app, '1.3.1', 4242]);
  assert.ok(job.fresh.endsWith('/new/Trotzdem.app') && job.aside.endsWith('/old/Trotzdem.app'));
});

const refusals = {
  'another bundle id': { fresh: { id: 'com.evil.tro' }, says: /can’t be trusted/ },
  'a version that is not higher': { fresh: { version: '1.3.0' }, says: /1\.3\.0/ },
  'another version than was offered': { fresh: { version: '9.9.9' }, says: /9\.9\.9/ },
  'no valid signature': { fresh: { team: null }, says: /can’t be trusted/ },
  'the signature of someone else': { fresh: { team: 'OTHER' }, says: /can’t be trusted/ },
  'not notarised': { fresh: { notarised: false }, says: /can’t be trusted/ },
  'something else in the file': { fresh: { folder: 'Other.app' }, says: /can’t be trusted/ },
  'a file with another checksum': { body: Buffer.from('the new app, zipbed'), says: /damaged/ },
  'a file of another size': { body: Buffer.from('short'), says: /damaged/ },
  'a file that is larger than announced': { body: Buffer.concat([ZIP, ZIP]), says: /damaged/ },
  'a download that breaks off': { cut: true, says: /stopped/ },
  'a file that can not be unpacked': { is: { unzip: new Error('bad zip') }, says: /damaged/ },
  'no room on the disk': { is: { free: 10 }, says: /disk space/ },
  'a disk that fills up meanwhile': { is: { write: async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } }, says: /disk space/ },
};
for (const [what, { says, ...x }] of Object.entries(refusals)) {
  test(`refused, logged and cleared away: ${what}`, async (t) => {
    const s = await setup(t, x);
    await s.updates.answer(true);
    await s.updates.get();
    const { state, error } = s.updates.line();
    assert.equal(state, 'out');
    assert.match(error, says);
    assert.deepEqual(await s.left(), []);
    assert.ok(s.said.some((l) => l.startsWith('update: refused')), s.said.join());
    await assert.rejects(s.updates.install(1), /no update/);
    assert.deepEqual(s.swaps, []);
  });
}

test('what changed between the check and the swap is refused too', async (t) => {
  const s = await setup(t);
  await s.updates.answer(true);
  await s.updates.get();
  s.facts.team = 'OTHER';
  await assert.rejects(s.updates.install(1), /can’t be trusted/);
  assert.deepEqual(s.swaps, []);
});

test('a copy that is not signed for the public never looks and never installs, and says why', async (t) => {
  const s = await setup(t, { own: null });
  assert.equal(s.updates.line(), null);
  await s.updates.answer(true);
  await s.updates.tick();
  assert.deepEqual(s.h.asked, []);
  assert.equal(s.updates.info().available, false);
  assert.match(s.updates.info().why, /updates are off/);
});

test('an app that can not be replaced gets the page of the download instead', async (t) => {
  const s = await setup(t, { is: { replaceable: false } });
  await s.updates.answer(true);
  assert.equal(s.updates.line().state, 'link');
  await s.updates.get();
  assert.equal(s.h.asked.length, 1, 'nothing is downloaded');
});

test('only https, but for tests', async (t) => {
  const s = await setup(t);
  const strict = createUpdates({ app: s.app, dir: join(s.root, 'u2'), api: `${s.h.base}/latest`, site: `${s.h.base}/releases`, tools: { team: async () => 'TEAM', version: async () => '1.3.0', replaceable: async () => true }, settings: () => ({ check: true }), save: async () => {}, log: () => {} });
  await strict.ready;
  await strict.check();
  assert.equal(strict.line(), null);
  assert.deepEqual(s.h.asked, []);
});

// The swap itself, with folders for apps.
async function apps() {
  const root = await mkdtemp(join(tmpdir(), 'tro-swap-'));
  const at = (...p) => join(root, ...p);
  for (const [dir, text] of [['Applications/Trotzdem.app', 'old'], ['update/new/Trotzdem.app', 'new']]) {
    await mkdir(at(dir), { recursive: true });
    await writeFile(at(dir, 'which'), text);
  }
  const job = { app: at('Applications/Trotzdem.app'), fresh: at('update/new/Trotzdem.app'), aside: at('update/old/Trotzdem.app'), started: at('update/started'), failed: at('update/failed'), version: '1.3.1', pid: 7 };
  return { job, root, which: () => readFile(join(job.app, 'which'), 'utf8') };
}
const quick = { sleep: async () => {}, alive: () => false, stop: async () => {} };

test('the swap: the old one goes only after the new one has started', async () => {
  const { job, which } = await apps();
  const seen = [];
  await swap(job, { ...quick, open: async (app) => { seen.push(app, existsSync(job.aside)); await writeFile(job.started, '1.3.1'); } });
  assert.deepEqual([await which(), seen, existsSync(job.aside), existsSync(job.failed)], ['new', [job.app, true], false, false]);
});

test('the swap: a new one that does not start is taken back, and the old one opens again', async () => {
  const { job, which } = await apps();
  const seen = [];
  await swap(job, { ...quick, open: async () => { seen.push(await which()); } });
  assert.deepEqual([await which(), seen], ['old', ['new', 'old']]);
  assert.equal(JSON.parse(await readFile(job.failed, 'utf8')).version, '1.3.1');
});

test('the swap: while the old app still runs nothing moves', async () => {
  const { job, which } = await apps();
  await swap(job, { ...quick, alive: () => true, open: async () => assert.fail('opened') });
  assert.equal(await which(), 'old');
});

test('the swap: a folder that can not be written to keeps the old one', { skip: process.getuid?.() === 0 }, async () => {
  const { job, root, which } = await apps();
  await chmod(join(root, 'Applications'), 0o555);
  const seen = [];
  await swap(job, { ...quick, open: async () => { seen.push(await which()); } });
  await chmod(join(root, 'Applications'), 0o755);
  assert.deepEqual([await which(), seen], ['old', ['old']]);
});

test('after a swap that was taken back the same version is not offered again by itself, and it says so', async (t) => {
  const s = await setup(t);
  await s.updates.answer(true);
  await mkdir(join(s.root, 'update'), { recursive: true });
  await writeFile(join(s.root, 'update', 'failed'), JSON.stringify({ version: '1.3.1' }));
  const again = s.make();
  await again.ready;
  assert.match(again.line().error, /didn’t start/);
  await again.hide();
  assert.equal(again.line(), null);
});

test('the first page of the new version says that it started', async (t) => {
  const s = await setup(t);
  await s.updates.started();
  assert.equal(await readFile(join(s.root, 'update', 'started'), 'utf8').catch(() => null), null);
  await mkdir(join(s.root, 'update', 'old'), { recursive: true });
  const fresh = s.make();
  await fresh.ready;
  await fresh.started();
  assert.equal(await readFile(join(s.root, 'update', 'started'), 'utf8'), '1.3.0');
});

test('macOS itself refuses an app without a Developer ID', { skip: process.platform !== 'darwin' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'tro-sign-'));
  const app = join(root, 'Trotzdem.app');
  await mkdir(join(app, 'Contents/MacOS'), { recursive: true });
  await copyFile('/usr/bin/true', join(app, 'Contents/MacOS/Trotzdem'));
  await writeFile(join(app, 'Contents/Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.benpeter.tro</string><key>CFBundleShortVersionString</key><string>1.3.1</string><key>CFBundleExecutable</key><string>Trotzdem</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>');
  execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' });
  assert.deepEqual([await macTools.id(app), await macTools.version(app), await macTools.team(app), await macTools.notarised(app)], ['com.benpeter.tro', '1.3.1', null, false]);
  assert.equal(await macTools.replaceable(app, root), true);
  assert.ok(await macTools.free(root) > 0);
});
