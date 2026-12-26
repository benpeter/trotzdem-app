// Runs inside the sandbox (run.js), one call per process: reads { code, call, context } on its input, runs that function of the
// plugin, and writes requests and the result on its output, one JSON per line. A request is answered on the input.
import { createInterface } from 'node:readline';

const out = process.stdout;
const say = (x) => new Promise((done) => out.write(`${JSON.stringify(x)}\n`, done));
// What a plugin prints would be taken for an answer.
for (const k of ['log', 'info', 'debug', 'warn', 'error', 'trace', 'dir', 'table']) console[k] = () => {};

const waiting = new Map();
let asked = 0;
const send = (what, shape) => new Promise((resolve, reject) => {
  const id = ++asked;
  waiting.set(id, { resolve: (x) => resolve(shape(x)), reject });
  say({ id, ...what });
});
const request = (url, { method = 'GET', headers = {}, body = null } = {}) => send(
  { request: { url: String(url), method, headers, body: body === null || typeof body === 'string' ? body : JSON.stringify(body) } },
  (answer) => ({ ...answer, ok: answer.status >= 200 && answer.status < 300, json: () => JSON.parse(answer.body) }),
);
// To the app on this Mac that the plugin named.
const ask = (question) => send({ ask: question ?? {} }, (answer) => answer);

// Before anything of the plugin runs.
await say({ up: true });

const lines = createInterface({ input: process.stdin });
let started = false;
lines.on('line', async (line) => {
  const x = JSON.parse(line);
  if (started) {
    const w = waiting.get(x.id);
    waiting.delete(x.id);
    if (x.error) w?.reject(new Error(x.error));
    else w?.resolve(x.answer);
    return;
  }
  started = true;
  try {
    const plugin = await import(`data:text/javascript;base64,${x.code}`);
    if (typeof plugin[x.call] !== 'function') await say({ missing: true });
    else await say({ result: await plugin[x.call]({ ...x.context, request, ask }) ?? null });
  } catch (e) {
    await say({ error: String(e?.message ?? e).slice(0, 300) });
  }
  process.exit(0);
});
lines.on('close', () => process.exit(0));
