// The windows of a built Trotzdem.app as macOS shows them, with Calculator as the other app. It takes the screen and the
// keyboard, so it runs in CI only: APP=mac/build/full/Trotzdem.app npm run test:window
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const app = resolve(process.env.APP ?? 'mac/build/full/Trotzdem.app');
const read = (...args) => execFileSync(...args, { encoding: 'utf8' }).trim();
const OTHER = 'com.apple.calculator';
const ESC = 53;
const T = 17;
const skip = process.env.CI ? false : 'it would take the screen of whoever is at this Mac';
const id = skip ? '' : read('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(app, 'Contents/Info.plist')]);
let dir;
let vault;

const { data, store } = JSON.parse(skip ? '{}' : readFileSync(join(app, 'Contents/Resources/config.json'), 'utf8'));
const library = store ? join(homedir(), 'Library/Containers', id, 'Data/Library') : join(homedir(), 'Library');
const log = () => { try { return readFileSync(join(library, 'Logs', data, 'gateway.log'), 'utf8').split('\n').slice(-12).join('\n'); } catch { return 'none'; } };
const tool = (...args) => read(join(dir, 'look'), args.map(String));
const look = () => {
  const { windows, ...rest } = JSON.parse(tool('look'));
  const ours = windows.findIndex((w) => w.app === id);
  const other = windows.findIndex((w) => w.app === OTHER);
  return { ...rest, ours: windows[ours], above: ours >= 0 && (other < 0 || ours < other), windows };
};
const until = async (what, ok, ms = 20_000) => {
  let seen;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    seen = look();
    if (ok(seen)) return seen;
  }
  throw new Error(`not seen: ${what}; instead ${JSON.stringify(seen)}; the log:\n${log()}`);
};
const isFull = (s) => s.ours?.layer === 0 && s.ours.w >= 360 && s.ours.h >= 300;
const isFloater = (s) => s.ours?.layer === 3 && s.ours.h < 200;
const open = (what) => execFileSync('open', what === OTHER ? ['-b', OTHER] : ['-a', app]);
const shrinkAfter = (s) => execFileSync('defaults', ['write', id, 'collapseDelay', '-float', String(s)]);
const inFront = () => until('the full view in front', (s) => s.front === id && isFull(s) && s.above);
const isCovered = (s) => s.front === OTHER && isFull(s) && !s.above;
// It stays there, too: what Trotzdem asked macOS for when it opened must not bring it back.
const covered = async () => {
  await until('the other app in front of the full view', isCovered);
  await sleep(1500);
  return until('the other app still in front of the full view', isCovered, 500);
};

before(async () => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), 'tro-window-'));
  execFileSync('swiftc', ['-swift-version', '5', join(import.meta.dirname, 'window-look.swift'), '-o', join(dir, 'look')]);
  vault = realpathSync(mkdtempSync(join(homedir(), 'trotzdem-test-')));
  writeFileSync(join(vault, 'a.md'), '- [ ] Ask Mira about the boiler #now\n');
  open(OTHER);
  await until('the other app', (s) => s.front === OTHER && s.windows.some((w) => w.app === OTHER));
  execFileSync('open', ['-g', '-n', '-a', app, vault]);
  await until('the floater, with the other app in front', (s) => isFloater(s) && s.front === OTHER, 60_000);
  // For the first 2 seconds becoming the active app does not open it.
  await sleep(3000);
});

after(() => {
  if (skip) return;
  spawnSync('pkill', ['-f', join(app, 'Contents/MacOS/Trotzdem')]);
  spawnSync('pkill', ['-x', 'Calculator']);
  spawnSync('defaults', ['delete', id, 'collapseDelay']);
  for (const f of [dir, vault]) if (f) rmSync(f, { recursive: true, force: true });
});

test('the full view is an ordinary window: in front when it opens, behind another app that is opened, and back', { skip, timeout: 90_000 }, async () => {
  open();
  await inFront();
  open(OTHER);
  await covered();
  open();
  await inFront();
});

test('keys and clicks', { skip, timeout: 120_000 }, async (t) => {
  if (!look().events) return t.skip('this Mac lets no program press keys');
  // esc: the floater, and the keyboard goes back.
  tool('key', ESC);
  await until('the floater with the other app in front', (s) => isFloater(s) && s.front === OTHER);
  // ⌥⌘T opens it in front, brings it back when it is covered, and shrinks it when it is in front.
  tool('key', T, 'cmd', 'opt');
  await inFront();
  open(OTHER);
  await covered();
  tool('key', T, 'cmd', 'opt');
  await inFront();
  tool('key', T, 'cmd', 'opt');
  await until('the floater again', (s) => isFloater(s) && s.front === OTHER);
  // A click on the floater opens it, a click on the covered full view brings it to the front.
  const { ours: f } = look();
  tool('click', f.x + f.w / 2, f.y + f.h / 2);
  await inFront();
  open(OTHER);
  const { ours, windows } = await covered();
  const c = windows.find((w) => w.app === OTHER);
  // A corner that the other window leaves free, in the page and not in the strip that drags.
  const at = [[ours.x + 12, ours.y + ours.h - 60], [ours.x + ours.w - 12, ours.y + ours.h - 60]].find(([x, y]) => x < c.x || x > c.x + c.w || y < c.y || y > c.y + c.h);
  assert.ok(at, 'nothing of the full view to click on');
  tool('click', ...at);
  await inFront();
});

test('what is typed in the settings leaves the keyboard on its row, with return and with esc', { skip, timeout: 90_000 }, async (t) => {
  if (!look().events) return t.skip('this Mac lets no program press keys');
  const [A, B, C, D, ONE, COMMA, EQUALS, X, RETURN, DOWN] = [0, 11, 8, 2, 18, 43, 24, 7, 36, 125];
  const press = async (...keys) => { for (const k of keys) { tool('key', ...[k].flat()); await sleep(250); } };
  const areas = () => JSON.parse(readFileSync(join(library, 'Application Support', data, 'settings.json'), 'utf8')).areas;
  const are = async (want) => {
    let seen;
    for (const end = Date.now() + 10_000; Date.now() < end; await sleep(200)) {
      try { seen = areas(); } catch { continue; }
      if (JSON.stringify(seen) === JSON.stringify(want)) return;
    }
    assert.deepEqual(seen, want, log());
  };
  open();
  await inFront();
  // General: the folder, then the areas by folder. No click from here on.
  await press([COMMA, 'cmd'], [ONE, 'cmd']);
  await sleep(1000);
  await press(DOWN, DOWN, RETURN, A, EQUALS, B, RETURN);
  await are({ a: 'b' });
  await press(RETURN, COMMA, C, EQUALS, B, RETURN);
  await are({ a: 'b', c: 'b' });
  await press(RETURN, X, ESC, RETURN, COMMA, D, EQUALS, B, RETURN);
  await are({ a: 'b', c: 'b', d: 'b' });
  await press(ESC);
});

test('it shrinks after the time that is set, or never', { skip: skip || (store && 'the sandbox keeps its settings elsewhere'), timeout: 120_000 }, async () => {
  shrinkAfter(-1);
  open();
  await inFront();
  open(OTHER);
  await covered();
  await sleep(8000);
  assert.ok(isFull(look()), 'never');
  open();
  await inFront();
  shrinkAfter(5);
  open(OTHER);
  await covered();
  await until('the floater, with the other app still in front', (s) => isFloater(s) && s.front === OTHER);
});
