// The parts of the Mac app that run without a window: each Swift file with its checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mac = fileURLToPath(new URL('..', import.meta.url));

// The intents as macOS runs them, against a gateway with made-up notes. They sit in an app of their own that is
// never opened, for its German texts.
async function intents(t, notes) {
  const dir = mkdtempSync(join(tmpdir(), 'tro-intents-'));
  const vault = join(dir, 'notes');
  mkdirSync(vault);
  writeFileSync(join(vault, 'a.md'), notes);
  const contents = join(dir, 'Checks.app/Contents');
  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  cpSync(join(mac, 'strings'), join(contents, 'Resources'), { recursive: true });
  writeFileSync(join(contents, 'Info.plist'), '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.benpeter.trotzdem.test.checks</string>'
    + '<key>CFBundleDevelopmentRegion</key><string>en</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>');
  const program = join(contents, 'MacOS/checks');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'intents.swift'), join(mac, 'test/intents-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const gateway = spawn('node', [join(mac, '../server/main.js'), '--vault', vault, '--port', '0', '--settings', join(dir, 's.json'), '--no-suggest'], { env: { ...process.env, TRO_SECRET: 'x' } });
  t.after(() => {
    gateway.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  const port = await new Promise((done) => { gateway.stdout.on('data', (d) => { const m = String(d).match(/127\.0\.0\.1:(\d+)/); if (m) done(m[1]); }); });
  // <state of the app> <intent> [text]: what the intent returns and what Siri says, or what is in the way.
  const run = (state, ...args) => JSON.parse(spawnSync(program, [state, port, ...args], { encoding: 'utf8' }).stdout);
  return { run, note: () => readFileSync(join(vault, 'a.md'), 'utf8'), inbox: () => readFileSync(join(vault, '_org/Inbox/_Tasks.md'), 'utf8') };
}

test('the intents: add a task, what am I on, done', async (t) => {
  const { run, note, inbox } = await intents(t, '- [ ] Call Leo back #now #doing\n- [ ] Sort the photos #now');
  assert.deepEqual(run('ready', 'current'), { value: 'Call Leo back', said: 'You’re on: Call Leo back' });
  assert.deepEqual(run('ready', 'add', 'Ask Mira\nabout the boiler'), { value: 'Ask Mira about the boiler', said: 'Added to the inbox: Ask Mira about the boiler' });
  assert.match(inbox(), /^- \[ \] Ask Mira about the boiler ➕/m);
  assert.deepEqual(run('ready', 'done'), { value: 'Call Leo back', said: 'Done: Call Leo back' });
  assert.match(note(), /^- \[x\] Call Leo back #now ✅/);
  const after = note();
  assert.deepEqual(run('ready', 'done'), { value: null, said: 'You’re not working on a task, so nothing changed.' });
  assert.deepEqual(run('ready', 'current'), { value: null, said: 'You’re not working on a task right now.' });
  assert.equal(note(), after);
  assert.deepEqual(run('ready', 'add', '  '), { problem: 'There is no text for the task.' });
});

test('the intents say what is in the way, wait for a gateway that is starting, and speak German', async (t) => {
  const { run } = await intents(t, '- [ ] Call Leo back #now #doing');
  assert.deepEqual(run('no-folder', 'current'), { problem: 'Choose your notes folder in Trotzdem first.' });
  assert.deepEqual(run('never-ready', 'done'), { problem: 'Trotzdem is still starting. Try again in a moment.' });
  assert.deepEqual(run('nothing-listens', 'add', 'x'), { problem: 'Trotzdem is still starting. Try again in a moment.' });
  assert.deepEqual(run('ready-soon', 'current'), { value: 'Call Leo back', said: 'You’re on: Call Leo back' });
  assert.deepEqual(run('ready', 'current', '-AppleLanguages', '(de)'), { value: 'Call Leo back', said: 'Du bist an: Call Leo back' });
  assert.deepEqual(run('no-folder', 'done', '-AppleLanguages', '(de)'), { problem: 'Wähle zuerst in Trotzdem den Ordner mit deinen Notizen.' });
});

test('text size: the keys on German, US and other keyboards, the steps, and the frames', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'text-size');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'text-size.swift'), join(mac, 'test/text-size-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(program, { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0);
});

test('who is in a huddle: from the small tree of its window, never from the messages', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'huddle');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'huddle.swift'), join(mac, 'slack.swift'), join(mac, 'test/huddle-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(program, { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0);
});

test('the notification of a meeting: in privacy mode nothing in it names anyone', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'notice');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'notice.swift'), join(mac, 'test/notice-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(program, { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0);
  // The app makes it nowhere else, and turning privacy mode on takes back those that are there.
  const main = readFileSync(join(mac, 'main.swift'), 'utf8');
  assert.match(main, /func togglePrivacy\(\) \{[^}]*if privacy \{\n\s+MeetingNotice\.takeBack\(\)\n/);
  assert.match(main, /case "meeting":\n\s+send\(MeetingNotice\.content\(body, privacy: privacy\)\)\n/);
});

test('the list of the top 3 goes to the iCloud that has reminders, never to another account', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'places');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'places.swift'), join(mac, 'test/places-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(program, { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0);
});

test('someone at the computer or not: five minutes without input, locked, dark or asleep', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'presence');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'presence.swift'), join(mac, 'test/presence-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(program, { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0);
  // It asks how long ago the last input was, and never listens to it.
  const source = readFileSync(join(mac, 'presence.swift'), 'utf8') + readFileSync(join(mac, 'main.swift'), 'utf8');
  assert.match(source, /secondsSinceLastEventType/);
  assert.doesNotMatch(source, /CGEvent\.tapCreate|addGlobalMonitorForEvents|CGRequestListenEventAccess/);
});

test('the full view is an ordinary window, the floater floats, and it can stay for good', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'window');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'window.swift'), join(mac, 'test/window-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(program, { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0);
});

test('the text selected in another app: with its page or document, and never from a password field', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'selection');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'selection.swift'), join(mac, 'test/selection-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(program, { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0);
});

test('a Focus of the Mac: its areas reach the app, and privacy mode ends with it unless someone set it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'focus');
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', join(mac, 'intents.swift'), join(mac, 'focus.swift'), join(mac, 'test/focus-checks.swift'), '-o', program], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(program, { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0);
});

test('back at the desk: only the floater says it, and not in privacy mode', () => {
  const main = readFileSync(join(mac, 'main.swift'), 'utf8');
  assert.match(main, /if let back, !self\.privacy, self\.mode == "floater" \{ self\.js\("tro\.back\(/);
});
