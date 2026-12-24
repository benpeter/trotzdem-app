// Files of a repository on GitHub, for plugins (the download only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGithub, openState } from '../../server/github.js';

test('a file is asked for the way that worked last, first without an account, also after a restart', async (t) => {
  const asked = [];
  // Who may read it: null is anyone.
  let may = 'ghp_oskar';
  let limited = false;
  const server = createServer((req, res) => {
    const who = req.headers.authorization?.replace('Bearer ', '') ?? null;
    asked.push(who);
    const wait = limited && !who;
    res.writeHead(wait ? 403 : who === may || may === null ? 200 : 404, wait ? { 'x-ratelimit-remaining': '0' } : {});
    res.end('text');
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const file = join(await mkdtemp(join(tmpdir(), 'tro-gh-file-')), 'state.json');
  const open = async () => createGithub({
    api: `http://127.0.0.1:${server.address().port}/graphql`, tasks: () => [], repos: () => new Map(), save: async () => {},
    settings: () => ({ enabled: false, cli: false, accounts: [{ id: 'p', login: 'priya' }, { id: 'o', login: 'oskar' }] }),
    state: await openState(file), keychain: { get: async (id) => ({ p: 'ghp_priya', o: 'ghp_oskar' })[id] },
  });
  let github = await open();
  const get = async (repo = 'acme/desk-plugin') => { asked.length = 0; return [await github.file(`/repos/${repo}/commits/HEAD`, { accept: 'x', most: 100 }), ...asked]; };
  assert.deepEqual(await get(), ['text', null, 'ghp_priya', 'ghp_oskar']);
  assert.deepEqual(await get(), ['text', 'ghp_oskar']);
  assert.deepEqual(await get('Acme/Desk-Plugin'), ['text', 'ghp_oskar']);
  github = await open();
  assert.deepEqual(await get(), ['text', 'ghp_oskar']);
  // Another repository is another question.
  assert.equal((await get('acme/other'))[1], null);
  may = 'ghp_priya';
  assert.deepEqual(await get(), ['text', 'ghp_oskar', null, 'ghp_priya']);
  assert.deepEqual(await get(), ['text', 'ghp_priya']);
  may = null;
  limited = true;
  assert.deepEqual(await get('leo/open'), ['text', null, 'ghp_priya']);
  may = 'nobody';
  await assert.rejects(get('leo/open'), /asks to wait/);
});
