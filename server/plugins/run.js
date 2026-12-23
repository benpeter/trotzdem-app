// Runs one call of a plugin in a process of its own, which can do nothing but talk to this one: no files, network, programs,
// other processes or environment. macOS's sandbox keeps it so, in the kernel. Node's permission model is on as well, but alone it
// would not do: Node 24 leaves the network open under it, and lets a process signal others.
// A plugin asks for requests here (broker.js). It gets TIME, MEMORY and OUTPUT, and what goes wrong is its error, not ours.
import { execFile, spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SANDBOX = '/usr/bin/sandbox-exec';
const PROFILE = `(version 1)
(deny default)
(allow process-exec (literal (param "NODE")))
(allow file-read* (literal (param "NODE")) (literal (param "HOST")) (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes")
  (literal "/") (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom"))
(allow sysctl-read)
(allow signal (target self))`;
const TIME = 60_000;
const MEMORY = 300;   // MB, all of it; Node alone takes about 45
const HEAP = 128;
const OUTPUT = 4 * 1024 * 1024;

const memoryOf = (pid) => new Promise((done) => {
  execFile('/bin/ps', ['-o', 'rss=', '-p', String(pid)], (err, out) => done(err ? 0 : Number(out) / 1024));
});

// request: ({ url, method, headers, body }) => { status, headers, body }, or throws. Resolves with what the function returned, or
// undefined when the plugin has no such function.
export function runPlugin({ code, call, context = {}, request, time = TIME, memory = MEMORY, node = realpathSync(process.execPath), sandbox = SANDBOX }) {
  const host = realpathSync(fileURLToPath(new URL('./host.mjs', import.meta.url)));
  return new Promise((resolve, reject) => {
    const child = spawn(sandbox, ['-D', `NODE=${node}`, '-D', `HOST=${host}`, '-p', PROFILE,
      node, '--permission', `--allow-fs-read=${host}`, `--max-old-space-size=${HEAP}`, '--preserve-symlinks-main', host], { cwd: '/', env: {}, stdio: ['pipe', 'pipe', 'ignore'] });
    let over = false;
    let rest = '';
    let size = 0;
    const end = (error, value) => {
      if (over) return;
      over = true;
      clearTimeout(clock);
      clearInterval(scale);
      child.kill('SIGKILL');
      if (error) reject(new Error(error));
      else resolve(value);
    };
    const clock = setTimeout(() => end('it took too long'), time);
    const scale = setInterval(async () => { if (await memoryOf(child.pid) > memory) end('it used too much memory'); }, 500);
    const tell = (x) => { if (!over) child.stdin.write(`${JSON.stringify(x)}\n`); };
    child.on('error', () => end('macOS did not start it'));
    child.on('exit', () => setImmediate(() => end('it stopped without an answer')));
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      size += text.length;
      if (size > OUTPUT) return end('it said too much');
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        let x;
        try { x = JSON.parse(line); } catch { return end('it gave no answer Trotzdem understands'); }
        if (x?.request && Number.isInteger(x.id)) {
          Promise.resolve().then(() => request(x.request)).then((answer) => tell({ id: x.id, answer }), (e) => tell({ id: x.id, error: e.message }));
        } else if (x?.missing) return end(null, undefined);
        else if (typeof x?.error === 'string') return end(x.error.slice(0, 300) || 'it failed');
        else if (x && 'result' in x) return end(null, x.result);
        else return end('it gave no answer Trotzdem understands');
      }
    });
    tell({ code: Buffer.from(code).toString('base64'), call, context });
  });
}
