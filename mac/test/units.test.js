// The parts of the Mac app that run without a window: each Swift file with its checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mac = fileURLToPath(new URL('..', import.meta.url));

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
