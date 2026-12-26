// Checks a built Trotzdem.app and runs it once, hidden, with a vault of its own:
//   APP=mac/build/store/Trotzdem.app npm run test:app
// Build it with a TROTZDEM_ID and TROTZDEM_DATA of its own (mac/build.sh), so a Trotzdem in use is left alone.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fakeGithub, merged, pr } from '../../test/server/fake-github.js';

const app = resolve(process.env.APP ?? 'mac/build/full/Trotzdem.app');
const contents = join(app, 'Contents');
const plist = (key) => execFileSync('plutil', ['-extract', key, 'raw', join(contents, 'Info.plist')], { encoding: 'utf8' }).trim();
const config = JSON.parse(readFileSync(join(contents, 'Resources/config.json'), 'utf8'));
const { store } = config;
const id = plist('CFBundleIdentifier');
// Here and not in before(): after() runs also when that fails, and it takes the build's sign-ins out of the keychain.
assert.ok(config.data !== 'TRO' && id !== 'com.benpeter.tro' && id !== 'com.benpeter.trotzdem', 'a build for tests only');
const files = readdirSync(contents, { recursive: true }).map(String).filter((f) => statSync(join(contents, f)).isFile());
const machO = files.filter((f) => execFileSync('file', ['-b', join(contents, f)], { encoding: 'utf8' }).startsWith('Mach-O'));
const entitlements = (f) => spawnSync('codesign', ['-d', '--entitlements', '-', '--xml', f], { encoding: 'utf8' }).stdout;

test('the bundle holds what it runs, for Apple silicon, signed', () => {
  assert.deepEqual(machO.sort(), [
    'MacOS/Trotzdem', 'MacOS/node', 'MacOS/tro-calendar', 'MacOS/tro-keychain', 'MacOS/tro-reminders',
    'Resources/gateway/node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/libonnxruntime.1.dylib',
    'Resources/gateway/node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/onnxruntime_binding.node',
  ]);
  for (const f of machO) assert.equal(execFileSync('lipo', ['-archs', join(contents, f)], { encoding: 'utf8' }).trim(), 'arm64', f);
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
});

test('it opens links of one kind only, so a build for tests leaves tro:// alone', () => {
  const { CFBundleURLTypes: [{ CFBundleURLSchemes }] } = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', join(contents, 'Info.plist')], { encoding: 'utf8' }));
  assert.equal(CFBundleURLSchemes.length, 1);
});

test('macOS can say what the calendar is for', () => {
  assert.match(plist('NSCalendarsFullAccessUsageDescription'), /only reads your calendar/);
  assert.match(entitlements(app), /personal-information\.calendars/);
});

test('the licences of what ships are in it', () => {
  assert.match(readFileSync(join(contents, 'Resources/LICENSE.txt'), 'utf8'), /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
  const notices = readFileSync(join(contents, 'Resources/NOTICES.txt'), 'utf8');
  for (const name of ['Node.js', 'onnxruntime', '@huggingface/transformers', 'rrule', 'multilingual-e5-small', 'obsidian-tasks', 'Octicons']) {
    assert.ok(notices.includes(name), name);
  }
});

const strings = (table) => JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', join(contents, 'Resources/de.lproj', table)], { encoding: 'utf8' }));

test('System Settings gets the Focus filter, and the Services menu its entry', () => {
  const { NSServices: [service, ...more] } = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', join(contents, 'Info.plist')], { encoding: 'utf8' }));
  assert.deepEqual([service.NSMenuItem.default, service.NSMessage, more.length], ['Add to Trotzdem', 'addToTrotzdem', 0]);
  // Without it, even empty, macOS leaves the entry out until someone ticks it in System Settings.
  assert.deepEqual(service.NSRequiredContext, {});
  const { FocusAreas } = JSON.parse(readFileSync(join(contents, 'Resources/Metadata.appintents/extract.actionsdata'), 'utf8')).actions;
  assert.ok(FocusAreas.systemProtocols.some((p) => /focus/i.test(p)), JSON.stringify(FocusAreas.systemProtocols));
  assert.deepEqual(FocusAreas.parameters.map((p) => p.name).sort(), ['areas', 'except', 'privacy']);
});

test('Shortcuts, Siri and Spotlight get the three intents, in English and German', () => {
  const meta = join(contents, 'Resources/Metadata.appintents');
  const { actions, autoShortcuts } = JSON.parse(readFileSync(join(meta, 'extract.actionsdata'), 'utf8'));
  assert.deepEqual(Object.keys(actions).sort(), ['AddTask', 'CurrentTask', 'FinishTask', 'FocusAreas']);
  assert.deepEqual(autoShortcuts.map((s) => s.actionIdentifier).sort(), ['AddTask', 'CurrentTask', 'FinishTask']);
  for (const a of Object.values(actions)) assert.equal(a.openAppWhenRun, false, a.identifier);
  const phrases = strings('AppShortcuts.strings');
  for (const { key } of autoShortcuts.flatMap((s) => s.phraseTemplates)) {
    assert.ok(key.includes('${applicationName}') && phrases[key]?.includes('${applicationName}'), key);
  }
  const texts = strings('Localizable.strings');
  for (const { key } of [...Object.values(actions).flatMap((a) => [a.title, a.descriptionMetadata.descriptionText]), ...autoShortcuts.map((s) => s.shortTitle)]) {
    assert.ok(texts[key], key);
  }
  assert.ok(readdirSync(meta).some((f) => /nlu|ssu/.test(f)), 'what Siri matches phrases with');
});

test('a plugin runs in its sandbox with the Node of the app, and gets nowhere', { skip: store }, () => {
  const gateway = join(contents, 'Resources/gateway');
  const code = `export async function news({ settings }) {
    const did = [settings.a];
    for (const [k, f] of Object.entries({
      read: async () => (await import('node:fs')).readFileSync('/etc/hosts'),
      own: async () => (await import('node:fs')).readFileSync(${JSON.stringify(join(gateway, 'package.json'))}),
      run: async () => (await import('node:child_process')).execFileSync('/bin/echo'),
      ask: () => fetch('http://127.0.0.1:9', { signal: AbortSignal.timeout(2000) }).catch((e) => { if (e.cause?.code === 'ECONNREFUSED') return 1; throw e; }),
    })) try { await f(); did.push(k); } catch {}
    return did;
  }`;
  const script = `import { runPlugin } from ${JSON.stringify(join(gateway, 'server/plugins/run.js'))};
    console.log(JSON.stringify(await runPlugin({ code: ${JSON.stringify(code)}, call: 'news', context: { settings: { a: 'here' } } })));`;
  assert.deepEqual(JSON.parse(execFileSync(join(contents, 'MacOS/node'), ['--input-type=module', '-e', script], { encoding: 'utf8' })), ['here']);
});

test('the store edition loads no code that is not in it, and has no way to', { skip: !store }, () => {
  const own = files.filter((f) => /\/gateway\/(?:server|core|web)\//.test(f) && !f.includes('node_modules'));
  assert.ok(own.length > 30);
  assert.deepEqual(own.filter((f) => /plugins/.test(f)), []);
  for (const f of own.filter((x) => /\.(?:js|html)$/.test(x))) {
    assert.doesNotMatch(readFileSync(join(contents, f), 'utf8').replace(/\.obsidian\/plugins|(?:Tasks|tasks-)[ -]?plugin|the plugin regex/g, ''), /plugin|\/\/ download only$|\/\/ Download only, from here|\/\/ to here\./im, f);
  }
  assert.doesNotMatch(execFileSync('strings', ['-a', join(contents, 'MacOS/Trotzdem')], { encoding: 'utf8', maxBuffer: 1 << 26 }), /plugin(?:Token|s)/);
});

test('the store edition is sandboxed and has nothing from Slack', { skip: !store }, () => {
  const main = entitlements(app);
  assert.match(main, /com\.apple\.security\.app-sandbox/);
  assert.doesNotMatch(main, /tinyspeck/);
  assert.deepEqual(files.filter((f) => /server\/(?:update|swap)\.js$/.test(f)), [], 'it does not update itself');
  // Without it the sandbox keeps Reminders unreachable: permission granted, and no lists.
  assert.match(main, /mach-lookup\.global-name<\/key>\s*<array>\s*<string>com\.apple\.remindd<\/string>/);
  for (const f of ['node', 'tro-calendar', 'tro-keychain', 'tro-reminders']) assert.match(entitlements(join(contents, 'MacOS', f)), /com\.apple\.security\.inherit/, f);
  const symbols = execFileSync('nm', ['-u', join(contents, 'MacOS/Trotzdem')], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.doesNotMatch(symbols, /_AXIsProcessTrusted|_AXUIElement/);
  assert.doesNotMatch(execFileSync('strings', ['-a', join(contents, 'MacOS/Trotzdem')], { encoding: 'utf8', maxBuffer: 1 << 26 }), /slack/i);
});

const library = store ? join(homedir(), 'Library/Containers', id, 'Data/Library') : join(homedir(), 'Library');
let vault;
let github;
const TOKEN = 'ghp_priya0000000000000000000000000000000';
const cleanups = [];
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
// Whether the login keychain has an item of this build; without its secret, so macOS asks nothing.
const inKeychain = () => spawnSync('security', ['find-generic-password', '-s', `${id}.github`]).status === 0;
// A request to the running gateway. The app keeps its secret to itself; the owner of the process can still read it.
async function call(path, body) {
  const [, port] = await until('the gateway', () => log().match(/http:\/\/127\.0\.0\.1:(\d+) \(vault /));
  const [, secret] = execFileSync('ps', ['-Awwwo', 'command', '-E'], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n').find((l) => l.includes(join(contents, 'MacOS/node'))).match(/TRO_SECRET=(\w+)/);
  return fetch(`http://127.0.0.1:${port}${path}`, {
    headers: { cookie: `tro=${secret}`, 'x-tro': '1', 'content-type': 'application/json' }, ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
}
// Hidden, and without shortcuts, so it takes nothing from whoever uses this Mac.
const quiet = ['-privacy', '1', ...['hotkey', 'privacyHotkey', 'captureHotkey', 'mailHotkey'].flatMap((k) => [`-${k}`, 'none'])];
const start = (...folder) => {
  earlier = wholeLog().length;
  execFileSync('open', ['-g', '-n', ...(github ? ['--env', `TRO_GITHUB_API=${github.api}`] : []), '-a', app, ...folder, '--args', ...quiet]);
};
const quit = async () => {
  spawnSync('osascript', ['-e', `tell application id "${id}" to quit`]);
  await until('the end', () => !running(), 20_000);
};
const until = async (what, look, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`${what} did not happen; the log:\n${log()}`);
};
const wholeLog = () => { try { return readFileSync(join(library, 'Logs', config.data, 'gateway.log'), 'utf8'); } catch { return ''; } };
let earlier = 0;
const log = () => wholeLog().slice(earlier);
const running = () => spawnSync('pgrep', ['-f', join(contents, 'MacOS')], { encoding: 'utf8' }).stdout.trim();

before(async () => {
  vault = join(await realpath(await mkdtemp(join(homedir(), 'trotzdem-test-'))));
  await writeFile(join(vault, 'a.md'), [
    '- [ ] Ask Mira about the boiler #now #a/home', '- [ ] Pay the boiler invoice #next #a/home', '- [ ] Draft the slides for Leo #now #a/work',
  ].join('\n'));
  await rm(join(library, 'Caches', config.data), { recursive: true, force: true });
  for (const f of ['settings.json', 'github.json']) await rm(join(library, 'Application Support', config.data, f), { force: true });
  github = await fakeGithub({ after: (f) => cleanups.push(f) }, { nodes: { 'acme/web#1': merged(), 'acme/web#2': pr() }, tokens: { [TOKEN]: { login: 'priya', repos: ['acme/web'] } } });
  start(vault);
});
after(async () => {
  spawnSync('pkill', ['-f', join(contents, 'MacOS/Trotzdem')]);
  // Once it has run, macOS lists the app's actions in Shortcuts and Spotlight: take this build out again.
  // macOS registers it again while it still runs, so wait for its end and look.
  await until('the end', () => !running(), 20_000);
  const registered = () => execFileSync(LSREGISTER, ['-dump'], { encoding: 'utf8', maxBuffer: 1 << 28 }).includes(`${app} (`);
  await until('the build leaving Spotlight', async () => { spawnSync(LSREGISTER, ['-u', app]); await sleep(1000); return !registered(); }, 20_000);
  spawnSync('security', ['delete-generic-password', '-s', `${id}.github`]);
  for (const f of cleanups) f();
  if (vault) await rm(vault, { recursive: true, force: true });
});

test('it opens a vault it was given, serves it to itself only, and suggests with its own model', { timeout: 180_000 }, async () => {
  const [, port] = await until('the gateway', () => log().match(/http:\/\/127\.0\.0\.1:(\d+) \(vault .*, 3 open TRO tasks\)/));
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 401);
  assert.equal((await call('/api/capture', { text: 'Call Oskar' })).status, 200);
  assert.match(readFileSync(join(vault, '_org/Inbox/_Tasks.md'), 'utf8'), /- \[ \] Call Oskar/);
  await until('the page', () => /page: ready/.test(log()));
  await until('the embeddings', () => readdirSync(join(library, 'Caches', config.data)).some((f) => f.startsWith('embeddings-')), 120_000);
});

test('it leaves nothing running when it quits, and finds the vault again', { timeout: 90_000 }, async () => {
  await quit();
  start();
  await until('the gateway', () => log().includes(`(vault ${vault}, `));
  await until('the page', () => /page: ready/.test(log()));
  await quit();
});

test('a GitHub token is kept in the keychain over a restart, reads a waiting task back, and goes with its account', { timeout: 120_000 }, async () => {
  // The open pull request is asked for at every start, the merged one once an hour.
  await writeFile(join(vault, 'b.md'), '- [ ] Header https://github.com/acme/web/pull/1 #wf\n- [ ] Footer https://github.com/acme/web/pull/2 #now\n');
  start();
  const { github: before } = await (await call('/api/settings', { github: { enabled: true } })).json();
  assert.deepEqual([before.tokens, before.accounts], [true, []]);
  if (store) assert.equal(before.cli, false);
  const added = await call('/api/github/accounts', { token: TOKEN });
  assert.equal(added.status, 200, await added.clone().text());
  assert.ok(inKeychain());
  // Once the page has seen that GitHub is on, the app says whether someone is at the computer.
  await until('whether someone is there', async () => (await (await call('/api/settings')).json()).github.presence);
  await quit();
  github.requests.length = 0;
  start();
  await until('the round at the start', async () => github.requests.length);
  assert.equal(github.requests[0].token, TOKEN);
  await until('the task to be back', async () => (await (await call('/api/view')).json()).sections.some((s) => s.id === 'today' && s.tasks.some((t) => t.back === 'merged')));
  const account = await until('the account to work', async () => (await (await call('/api/settings')).json()).github.accounts.find((a) => a.login === 'priya' && a.state === 'works'));
  assert.equal((await call('/api/github/remove', { id: account.id })).status, 200);
  assert.ok(!inKeychain());
  assert.ok(!wholeLog().includes(TOKEN));
  await quit();
});
