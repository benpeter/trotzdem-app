// An app on this Mac that answers prompts, over the socket a plugin named (docs/plugins.md, "An app on this Mac"): one JSON per line,
// { id, method, params } out, { id, event, text } and { id, result } or { id, error } back. Trotzdem talks to it, never the plugin, and
// what the plugin wants to ask goes there only after the app has said that it speaks this.
import { lstat } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { clean } from './manifest.js';

const PROTOCOL = 1;
const HELLO = 5000;
const MOST = 4 * 1024 * 1024;
const TOKEN_RE = /^[\x21-\x7e]{8,200}$/;
const stop = (message, code = null) => { throw Object.assign(new RangeError(message), { code }); };

// name, socket: as in the manifest; app: what this asks as; home: for tests.
export function appOnMac({ name, socket, app, home }) {
  const path = join(home, socket.slice(2));
  const closed = `${name} isn’t open, or too old for this. Open it and try again.`;

  // The connection of one conversation: ask(method, params) resolves with the result, and the text that came before it as `text`.
  async function open(signal) {
    signal?.throwIfAborted();
    // Only a socket of this person's.
    const s = await lstat(path).catch(() => null);
    if (!s?.isSocket() || s.uid !== process.getuid()) stop(closed);
    const c = connect(path);
    const waiting = new Map();
    let last = 0;
    let rest = '';
    let size = 0;
    const end = (error) => {
      c.destroy();
      for (const w of waiting.values()) w.reject(error);
      waiting.clear();
    };
    const abort = () => end(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    c.on('error', () => end(new RangeError(closed)));
    c.on('close', () => { signal?.removeEventListener('abort', abort); end(new RangeError(`${name} ended the connection.`)); });
    c.setEncoding('utf8').on('data', (text) => {
      size += text.length;
      if (size > MOST) return end(new RangeError(`${name} sent too much.`));
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        let x;
        try { x = JSON.parse(line); } catch { return end(new RangeError(`Trotzdem couldn’t read what ${name} sent.`)); }
        const w = waiting.get(x?.id);
        if (!w) continue;
        if (x.event) {
          if (x.event === 'text' && typeof x.text === 'string') w.text += x.text;
          continue;
        }
        waiting.delete(x.id);
        if (x.error) w.reject(Object.assign(new RangeError(clean(x.error.message, 300) || `${name} couldn’t do it.`), { code: x.error.code }));
        else w.resolve({ ...x.result, text: w.text });
      }
      return undefined;
    });
    const ask = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++last;
      waiting.set(id, { resolve, reject, text: '' });
      c.write(`${JSON.stringify({ id, method, params: { ...params, app } })}\n`);
    });
    return { ask, close: () => c.destroy() };
  }

  // Who is there, before anything else is said.
  async function meet(line, token) {
    let late;
    const hello = await Promise.race([
      line.ask('hello', token ? { token } : {}),
      new Promise((ok, no) => { late = setTimeout(no, HELLO, new RangeError(`${name} doesn’t answer.`)); }),
    ]).finally(() => clearTimeout(late));
    if (hello.protocol !== PROTOCOL) stop(`${name} speaks another version than this Trotzdem. One of them needs an update.`);
    return hello;
  }

  async function talk(signal, fn) {
    const line = await open(signal);
    try { return await fn(line); } finally { line.close(); }
  }

  return {
    // The person answers in the app, which takes as long as it takes. Resolves with the key.
    allow: (signal) => talk(signal, async (line) => {
      await meet(line);
      const { access, token } = await line.ask('access.request', { name: 'Trotzdem' });
      if (access !== 'allowed' || !TOKEN_RE.test(token ?? '')) stop(`${name} didn’t allow it.`);
      return token;
    }),
    // question: { system, messages, model, max_output_tokens }; without a model, the first one the app has.
    ask: (token, question, signal) => talk(signal, async (line) => {
      const { access, models } = await meet(line, token);
      if (access !== 'allowed') stop(`${name} no longer allows Trotzdem.`, 'not_allowed');
      const model = question.model ?? models?.[0]?.id ?? stop(`${name} offers no model right now. Look there whether you’re signed in.`);
      const { text, stop: ended = 'end' } = await line.ask('ask', { ...question, model, token });
      return { text, stop: clean(ended, 20), model: clean(model, 100) };
    }),
  };
}
