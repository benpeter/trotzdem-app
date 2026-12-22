import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keychainBridge } from '../../server/keychain.js';

test('the keychain helper gets a token on its input, never as an argument; without an item there is none', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tro-keychain-'));
  const helper = join(dir, 'tro-keychain');
  await writeFile(helper, [
    '#!/bin/sh', `echo "$*" >> '${dir}/log'`,
    'case "$1:$2" in', `  set:a1) cat > '${dir}/a1';;`, `  get:a1) cat '${dir}/a1';;`, '  get:a2) exit 44;;', '  *) echo "the keychain is locked" >&2; exit 1;;', 'esac',
  ].join('\n'), { mode: 0o755 });
  const k = keychainBridge(helper);
  await k.set('a1', 'ghp_secret');
  assert.equal(await k.get('a1'), 'ghp_secret');
  assert.equal(await k.get('a2'), null);
  await assert.rejects(k.remove('a1'), /^Error: the keychain is locked$/);
  assert.equal(await readFile(join(dir, 'log'), 'utf8'), 'set a1\nget a1\nget a2\nremove a1\n');
});
