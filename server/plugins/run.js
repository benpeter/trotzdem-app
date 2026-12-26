// Runs one call of a plugin in a process of its own, which can do nothing but talk to this one: no files, network, programs,
// other processes or environment. macOS's sandbox keeps it so, in the kernel. Node's permission model is on as well, but alone it
// would not do: Node 24 leaves the network open under it, and lets a process signal others.
// A plugin asks for requests (broker.js) and for answers of an app (app.js) here. It gets TIME, MEMORY and OUTPUT, and what goes wrong is its error, not ours.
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

// What there is to say when it doesn't work. Trotzdem asks again by itself (index.js).
const LONG = 'The check took too long, so Trotzdem stopped it. It tries again by itself.';
const MUCH = 'The check used too much memory or data, so Trotzdem stopped it. It tries again by itself.';
const UNCLEAR = 'Trotzdem couldn’t read what the plugin sent. It tries again by itself.';
const unprotected = (detail) => `macOS couldn’t keep the plugin apart from your notes and files, so Trotzdem didn’t start it. The reason: ${detail}`;
const failed = (detail) => `Something went wrong in the plugin. Trotzdem tries again by itself. The plugin says: ${detail}`;

const memoryOf = (pid) => new Promise((done) => {
  execFile('/bin/ps', ['-o', 'rss=', '-p', String(pid)], (err, out) => done(err ? 0 : Number(out) / 1024));
});

// request: ({ url, method, headers, body }) => { status, headers, body }, or throws. Resolves with what the function returned, or
// undefined when the plugin has no such function. ask: (question) => the answer of the app, or throws. An error that is the plugin's own
// has what it said in `says`.
export function runPlugin({ code, call, context = {}, request, ask = async () => { throw new Error('This plugin names no app to ask'); }, time = TIME, memory = MEMORY, node = realpathSync(process.execPath), sandbox = SANDBOX }) {
  const host = realpathSync(fileURLToPath(new URL('./host.mjs', import.meta.url)));
  return new Promise((resolve, reject) => {
    const child = spawn(sandbox, ['-D', `NODE=${node}`, '-D', `HOST=${host}`, '-p', PROFILE,
      node, '--permission', `--allow-fs-read=${host}`, `--max-old-space-size=${HEAP}`, '--preserve-symlinks-main', host], { cwd: '/', env: {}, stdio: ['pipe', 'pipe', 'pipe'] });
    let over = false;
    let rest = '';
    let size = 0;
    let complaint = '';
    let up = false;
    const end = (error, value, says) => {
      if (over) return;
      over = true;
      clearTimeout(clock);
      clearInterval(scale);
      child.kill('SIGKILL');
      if (error) reject(Object.assign(new Error(error), { says }));
      else resolve(value);
    };
    const clock = setTimeout(() => end(LONG), time);
    const scale = setInterval(async () => { if (await memoryOf(child.pid) > memory) end(MUCH); }, 500);
    const tell = (x) => { if (!over) child.stdin.write(`${JSON.stringify(x)}\n`); };
    child.on('error', () => end(unprotected('sandbox-exec did not start')));
    // What macOS or Node said when it died, for the log and whoever writes a plugin.
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text) => { if (complaint.length < 2000) complaint += text; });
    child.on('close', (status, signal) => {
      if (/heap out of memory/.test(complaint)) return end(MUCH);
      // With what it says at the start it can only have been stopped before.
      return end(up ? UNCLEAR : unprotected(complaint.match(/^.*(?:error|denied|not permitted|not loaded|abort).*$/im)?.[0].trim().slice(0, 150) ?? signal ?? `code ${status}`));
    });
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      size += text.length;
      if (size > OUTPUT) return end(MUCH);
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        let x;
        try { x = JSON.parse(line); } catch { return end(UNCLEAR); }
        if (x?.up) up = true;
        else if ((x?.request || x?.ask) && Number.isInteger(x.id)) {
          Promise.resolve().then(() => (x.ask ? ask(x.ask) : request(x.request))).then((answer) => tell({ id: x.id, answer }), (e) => tell({ id: x.id, error: e.message }));
        } else if (x?.missing) return end(null, undefined);
        else if (typeof x?.error === 'string') return end(failed(x.error.slice(0, 200) || 'none'), undefined, x.error.slice(0, 200));
        else if (x && 'result' in x) return end(null, x.result);
        else return end(UNCLEAR);
      }
    });
    tell({ code: Buffer.from(code).toString('base64'), call, context });
  });
}
