// A note is written over, never emptied first: whatever stops that, either the old text or the new one is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, link, mkdtemp, open, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { overwrite } from '../../server/write.js';

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'tro-write-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return (name) => join(dir, name);
}
const LINES = Array.from({ length: 200 }, (_, i) => `line ${i} of ordinary text, é and 👩‍👧 too`).join('\n');

test('longer, shorter, the same length, and a note that is new', async (t) => {
  const at = await folder(t);
  for (const text of ['one\n', `${LINES}\n`, 'two\n', 'éin', '']) {
    await overwrite(at('a.md'), text);
    assert.equal(await readFile(at('a.md'), 'utf8'), text);
  }
});

test('the file stays the same one: its birthday, what is attached to it, its other names and a link to it', async (t) => {
  const at = await folder(t);
  await writeFile(at('a.md'), LINES);
  execFileSync('xattr', ['-w', 'com.example.note', 'kept', at('a.md')]);
  await link(at('a.md'), at('b.md'));
  await symlink(at('a.md'), at('c.md'));
  const before = await stat(at('a.md'));
  await overwrite(at('c.md'), 'new');
  const after = await stat(at('a.md'));
  assert.deepEqual([after.ino, after.birthtimeMs, after.mode], [before.ino, before.birthtimeMs, before.mode]);
  assert.equal(execFileSync('xattr', ['-p', 'com.example.note', at('a.md')], { encoding: 'utf8' }).trim(), 'kept');
  for (const name of ['a.md', 'b.md', 'c.md']) assert.equal(await readFile(at(name), 'utf8'), 'new');
});

test('a note that may not be written stays as it is', async (t) => {
  const at = await folder(t);
  await writeFile(at('a.md'), 'old');
  await chmod(at('a.md'), 0o444);
  await assert.rejects(overwrite(at('a.md'), 'new'), { code: 'EACCES', syscall: 'open' });
  assert.equal(await readFile(at('a.md'), 'utf8'), 'old');
});

// A disk that takes `room` bytes and is full then, or takes no more than `bite` at once.
const disk = ({ room = Infinity, bite = Infinity, cut = true, log = [] }) => async (...args) => {
  const file = await open(...args);
  const { write, truncate } = file;
  file.write = async (buffer, offset, length, position) => {
    if (room <= 0) { room = Infinity; throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC', syscall: 'write' }); }
    const n = Math.min(length, room, bite);
    room -= n;
    log.push(['write', n]);
    return write.call(file, buffer, offset, n, position);
  };
  file.truncate = async (size) => { if (!cut) throw Object.assign(new Error('killed here'), { code: 'KILLED' }); log.push(['cut', size]); return truncate.call(file, size); };
  return file;
};

test('a full disk: the old text is put back, all of it', async (t) => {
  const at = await folder(t);
  for (const text of [`${LINES}\n${LINES}`, LINES.toUpperCase(), 'short']) for (const room of [0, 3, 1000]) {
    if (room > text.length) continue;
    await writeFile(at('a.md'), LINES);
    await assert.rejects(overwrite(at('a.md'), text, { open: disk({ room }) }), { code: 'ENOSPC', syscall: 'write' });
    assert.equal(await readFile(at('a.md'), 'utf8'), LINES);
  }
  await assert.rejects(overwrite(at('new.md'), LINES, { open: disk({ room: 5 }) }), { code: 'ENOSPC' });
  await assert.rejects(stat(at('new.md')), { code: 'ENOENT' });
});

test('a disk that takes it in pieces gets all of it', async (t) => {
  const at = await folder(t);
  await writeFile(at('a.md'), 'old');
  await overwrite(at('a.md'), LINES, { open: disk({ bite: 777 }) });
  assert.equal(await readFile(at('a.md'), 'utf8'), LINES);
});

test('a shorter text is written in one go, and until the rest is cut off there are only empty lines after it', async (t) => {
  const at = await folder(t);
  await writeFile(at('a.md'), LINES);
  const log = [];
  await overwrite(at('a.md'), '- [ ] new\n', { open: disk({ cut: false, log }) }).catch(() => {});
  // What another app, or a hard end, finds in that moment.
  await writeFile(at('b.md'), LINES);
  let seen;
  await overwrite(at('b.md'), '- [ ] new\n', { open: async (...args) => {
    const file = await open(...args);
    const { truncate } = file;
    file.truncate = async (size) => { seen ??= await readFile(at('b.md'), 'utf8'); return truncate.call(file, size); };
    return file;
  } });
  assert.match(seen, /^- \[ \] new\n\n+$/);
  assert.equal(log[0][1], Buffer.byteLength(LINES));
  assert.equal(await readFile(at('b.md'), 'utf8'), '- [ ] new\n');
});

test('killed while it writes one note without pause, that note is always whole', { timeout: 60_000 }, async (t) => {
  const at = await folder(t);
  const url = JSON.stringify(new URL('../../server/vault.js', import.meta.url).href);
  await writeFile(at('run.mjs'), `import { Vault } from ${url}; const v = new Vault(process.argv[2]); await v.load(); process.stdout.write('up'); for (let n = 1; ; n += 1) { const t = v.allTasks()[0]; await v.edit(t.id, t.raw, () => '- [ ] task ' + 'n'.repeat(n % 9)); }`);
  const bad = [];
  for (let i = 0; i < 40; i += 1) {
    const notes = await mkdtemp(join(tmpdir(), 'tro-kill-'));
    await writeFile(join(notes, 'a.md'), `- [ ] task\n${LINES}\n`);
    await new Promise((done) => {
      const p = spawn(process.execPath, [at('run.mjs'), notes], { stdio: ['ignore', 'pipe', 'inherit'] });
      p.stdout.once('data', () => setTimeout(() => p.kill('SIGKILL'), 10 + (i * 7) % 40));
      p.on('exit', done);
    });
    const text = await readFile(join(notes, 'a.md'), 'utf8');
    const [first, ...rest] = text.split('\n');
    if (!/^- \[ \] task ?n*$/.test(first) || rest.join('\n').trimEnd() !== LINES) bad.push(text.length);
    await rm(notes, { recursive: true, force: true });
  }
  assert.deepEqual(bad, []);
});
