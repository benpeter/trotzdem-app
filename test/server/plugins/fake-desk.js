// Acme Desk, the made-up service of examples/plugin, on this Mac: its sign-in as OAuth servers do it, and its tickets.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

export async function fakeDesk(t) {
  const desk = { tickets: [], requests: [], clients: new Map(), codes: new Map(), access: new Set(), refresh: new Map(), pkce: ['S256'], life: 3600, extra: null };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const u = new URL(req.url, desk.origin);
    const answer = (status, data, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(data)); };
    desk.requests.push({ method: req.method, path: u.pathname + u.search, headers: req.headers, body });
    if (desk.extra?.(req, res, u)) return;
    if (u.pathname === '/.well-known/oauth-protected-resource/api') return answer(200, { resource: `${desk.origin}/api`, authorization_servers: [desk.origin] });
    if (u.pathname === '/.well-known/oauth-authorization-server') return answer(200, { issuer: desk.origin, authorization_endpoint: `${desk.origin}/authorize`, token_endpoint: `${desk.origin}/token`, registration_endpoint: desk.register ?? `${desk.origin}/register`, code_challenge_methods_supported: desk.pkce });
    if (u.pathname === '/register') {
      const id = randomUUID();
      desk.clients.set(id, JSON.parse(body));
      return answer(201, { client_id: id });
    }
    if (u.pathname === '/authorize') {
      const q = Object.fromEntries(u.searchParams);
      if (!desk.clients.get(q.client_id)?.redirect_uris.includes(q.redirect_uri)) return answer(400, {});
      const code = randomUUID();
      desk.codes.set(code, q);
      res.writeHead(302, { location: `${q.redirect_uri}?${new URLSearchParams({ code, state: q.state })}` });
      return res.end();
    }
    if (u.pathname === '/token') {
      const f = Object.fromEntries(new URLSearchParams(body));
      const give = () => {
        const [a, r] = [`access-${randomUUID()}`, `refresh-${randomUUID()}`];
        desk.access.add(a);
        desk.refresh.set(r, f.client_id);
        return answer(200, { access_token: a, refresh_token: r, expires_in: desk.life, token_type: 'Bearer' });
      };
      if (f.grant_type === 'refresh_token') return desk.refresh.delete(f.refresh_token) ? give() : answer(400, { error: 'invalid_grant' });
      const q = desk.codes.get(f.code);
      desk.codes.delete(f.code);
      const proved = q && createHash('sha256').update(f.code_verifier).digest('base64url') === q.code_challenge;
      return proved && q.redirect_uri === f.redirect_uri && q.client_id === f.client_id ? give() : answer(400, { error: 'invalid_grant' });
    }
    if (!desk.access.has((req.headers.authorization ?? '').replace('Bearer ', ''))) return answer(401, {}, { 'www-authenticate': `Bearer resource_metadata="${desk.origin}/.well-known/oauth-protected-resource/api"` });
    if (u.pathname === '/api/tickets') return answer(200, { tickets: desk.tickets.filter((x) => !x.closed && x.waiting_for === 'me') });
    if (u.pathname.startsWith('/api/tickets/')) return answer(200, desk.tickets.find((x) => String(x.number) === u.pathname.slice(13)));
    if (u.pathname === '/api/teams') return answer(200, [{ id: 'web', name: 'Web team' }]);
    if (u.pathname === '/api/customers') return answer(200, [{ id: 'bakery', name: 'Bakery & Sons' }, { id: 'florist', name: 'Florist' }]);
    return answer(404, {});
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  desk.host = `127.0.0.1:${server.address().port}`;
  desk.origin = `http://${desk.host}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  return desk;
}
export const ticket = (number, x) => ({ number, title: 'The prices are wrong', url: `https://desk.acme.example/t/${number}`, team: 'web', kind: 'problem', customer: 'bakery', urgency: 'high', waiting_for: 'me', waiting_since: '2026-12-15T10:00:00Z', closed: false, ...x });
