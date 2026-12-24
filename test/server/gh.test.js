import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findGh, ghCli } from '../../server/gh.js';

// A gh that writes down what it is called with, and whether a token in the environment would mislead it.
async function fakeGh(status, code = 0) {
  const dir = await mkdtemp(join(tmpdir(), 'tro-gh-'));
  await writeFile(join(dir, 'status'), status);
  await writeFile(join(dir, 'gh'), [
    '#!/bin/sh', `echo "$* [$GH_TOKEN$GITHUB_TOKEN$GH_HOST]" >> '${dir}/log'`,
    `if [ "$2" = status ]; then cat '${dir}/status'; exit ${code}; fi`,
    'if [ "$6" = priya ]; then echo gho_priya; else echo "no oauth token found" >&2; exit 1; fi',
  ].join('\n'), { mode: 0o755 });
  return { dir, gh: join(dir, 'gh'), log: () => readFile(join(dir, 'log'), 'utf8') };
}
const hosts = (list) => JSON.stringify({ hosts: { 'github.com': list, 'git.example.com': [{ login: 'priya-work' }] } });

test('GitHub CLI: every account of github.com and its token, without changing which one is active', async (t) => {
  const { gh, log } = await fakeGh(hosts([{ login: 'priya', active: true }, { login: 'oskar', active: false, state: 'timeout' }]), 1);
  process.env.GH_TOKEN = 'from-the-environment';
  t.after(() => { delete process.env.GH_TOKEN; });
  const cli = ghCli(gh);
  assert.deepEqual(await cli.logins(), ['priya', 'oskar']);
  assert.equal(await cli.token('priya'), 'gho_priya');
  await assert.rejects(cli.token('oskar'), /GitHub CLI has no token/);
  assert.equal(await log(), [
    'auth status --hostname github.com --json hosts []', 'auth token --hostname github.com --user priya []', 'auth token --hostname github.com --user oskar []', '',
  ].join('\n'));
});

test('GitHub CLI without an account has none; one too old to list them says so', async () => {
  assert.deepEqual(await ghCli((await fakeGh('{"hosts":{}}')).gh).logins(), []);
  await assert.rejects(ghCli((await fakeGh('unknown flag: --json', 1)).gh).logins(), /GitHub CLI is too old/);
});

test('GitHub CLI is found on the path, or where Homebrew puts it, or not at all', async () => {
  const { dir, gh } = await fakeGh('');
  assert.equal(findGh(`/nowhere:${dir}`, []), gh);
  assert.equal(findGh('', ['/nowhere', dir]), gh);
  assert.equal(findGh('/nowhere', []), null);
});
