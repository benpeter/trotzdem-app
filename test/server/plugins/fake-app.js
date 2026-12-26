// Acme Writer, the made-up app of examples/titles, on this Mac: its socket, and someone who answers its question.
import { createServer } from 'node:net';

export async function fakeApp(t, path) {
  const app = {
    path, heard: [], tokens: new Map(), models: [{ id: 'acme-1', name: 'Acme 1' }], answer: 'Review the prices', fail: null, protocol: 1, silent: false,
    waiting: null,
    async asked() {
      for (let i = 0; !app.waiting; i += 1) {
        if (i > 200) throw new Error('nobody asked the app');
        await new Promise((ok) => { setTimeout(ok, 5); });
      }
    },
    // The person's answer to the question about an app.
    async say(allow) {
      await app.asked();
      const { id, reply } = app.waiting;
      app.waiting = null;
      if (!allow) return reply({ result: { access: 'denied' } });
      const token = `secret-${app.tokens.size + 1}`;
      app.tokens.set(id, token);
      return reply({ result: { access: 'allowed', token } });
    },
  };
  const server = createServer((socket) => {
    let rest = '';
    socket.on('error', () => {});
    socket.on('close', () => { if (app.waiting?.socket === socket) app.waiting = null; });
    socket.setEncoding('utf8').on('data', (text) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        const { id, method, params } = JSON.parse(line);
        app.heard.push({ method, params });
        if (app.silent) continue;
        const reply = (x) => socket.write(`${JSON.stringify({ id, ...x })}\n`);
        const known = params.token && app.tokens.get(params.app) === params.token;
        if (method === 'hello') reply({ result: { protocol: app.protocol, models: app.models, access: known ? 'allowed' : 'none' } });
        else if (method === 'access.request') app.waiting = { id: params.app, reply, socket };
        else if (!known) reply({ error: { code: 'not_allowed', message: 'Not allowed.' } });
        else if (app.fail) reply({ error: app.fail });
        else {
          // In pieces, as it comes from a model.
          const half = Math.ceil(app.answer.length / 2);
          for (const text of [app.answer.slice(0, half), app.answer.slice(half)]) reply({ event: 'text', text });
          reply({ result: { stop: 'end' } });
        }
      }
    });
  });
  await new Promise((done) => { server.listen(path, done); });
  app.close = () => new Promise((done) => { server.close(done); });
  t.after(() => { server.close(); });
  return app;
}
