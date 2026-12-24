// The sign-in of a plugin: OAuth in the browser with PKCE and a client registered for it, a token pasted from the clipboard, or
// none. What comes of it is kept in the Mac's keychain and only ever added to requests (broker.js).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const TIME = 20_000;
const MOST = 256 * 1024;
const PATIENCE = 10 * 60_000;
// Renewed so long before it ends.
const EARLY = 60_000;
const url64 = (bytes) => bytes.toString('base64url');
const stop = (message) => { throw new RangeError(message); };

const unreachable = (host) => `Trotzdem couldn’t reach ${host} to sign in. Your Mac may be offline, or the service may be down. Try again later.`;
const unusable = (name, detail) => `Sign-in for ${name} isn’t set up in a way Trotzdem can use, so it can’t sign you in. For its maker: ${detail}`;
const page = (text) => `<!doctype html><meta charset="utf-8"><title>Trotzdem</title><meta name="color-scheme" content="light dark"><body style="font:17px system-ui;max-width:26em;margin:20vh auto;padding:0 1em"><p>${text}</p>`;

// keychain: { get, set, remove }; onChange: after a sign-in in the browser came to an end; insecure: http, for tests.
export function createSignIn({ id, manifest, keychain, now = Date.now, insecure = false, onChange = () => {}, log = () => {} }) {
  const { signIn: { type, resource, scope, host, scheme }, hosts, name } = manifest;
  const key = `plugin:${id}`;
  let kept;          // the secret, once it was read
  let open = null;   // a sign-in under way in the browser: { server, timer }
  let renewing = null;
  let error = null;

  const read = async () => {
    if (kept === undefined) kept = JSON.parse(await keychain?.get(key) ?? 'null');
    return kept;
  };
  const NO_MAC = 'To sign in, open Settings › Plugins in the Trotzdem Mac app.';
  const unfit = (detail) => stop(unusable(name, detail));
  const keep = async (secret) => {
    if (!keychain) stop(NO_MAC);
    await keychain.set(key, JSON.stringify(secret));
    kept = secret;
  };

  const ours = (url) => {
    const u = URL.canParse(url) ? new URL(url) : unfit('no address to sign in at');
    if ((u.protocol !== 'https:' && !insecure) || !hosts.includes(u.host)) stop(`The plugin tried to sign you in at ${u.host}, an address it hadn’t listed, so Trotzdem stopped it.`);
    return u.href;
  };
  async function ask(url, options = {}) {
    let res;
    try {
      res = await fetch(ours(url), { redirect: 'error', signal: AbortSignal.timeout(TIME), ...options, headers: { accept: 'application/json', 'user-agent': 'Trotzdem', ...options.headers } });
    } catch {
      return stop(unreachable(new URL(url).host));
    }
    const text = await res.text();
    if (text.length > MOST) unfit('the answer is too large');
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, body, header: (h) => res.headers.get(h) };
  }
  const wellKnown = (url, what) => {
    const u = new URL(url);
    return `${u.origin}/.well-known/${what}${u.pathname === '/' ? '' : u.pathname}`;
  };

  // Where to sign in, from the server itself.
  async function discover() {
    const first = await ask(resource);
    const named = first.header('www-authenticate')?.match(/resource_metadata="?([^",\s]+)/)?.[1];
    const about = await ask(named ?? wellKnown(resource, 'oauth-protected-resource'));
    const [issuer] = about.body?.authorization_servers ?? [];
    if (about.body?.resource !== resource || !issuer) unfit('oauth-protected-resource names no server for it');
    const { body: at } = await ask(wellKnown(ours(issuer), 'oauth-authorization-server'));
    if (!at || at.issuer?.replace(/\/$/, '') !== issuer.replace(/\/$/, '')) unfit('oauth-authorization-server is missing or names another issuer');
    if (!at.code_challenge_methods_supported?.includes('S256')) stop(`Trotzdem stopped sign-in for ${name} because it lacks a required security step (PKCE, for the plugin’s maker).`);
    return { authorize: ours(at.authorization_endpoint), token: ours(at.token_endpoint), register: ours(at.registration_endpoint) };
  }

  async function exchange(at, client, form) {
    const { status, body } = await ask(at, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...form, client_id: client, resource }) });
    if (status !== 200 || typeof body?.access_token !== 'string') throw Object.assign(new RangeError(`${name} turned down your sign-in.`), { refused: status >= 400 && status < 500 });
    return { access: body.access_token, refresh: body.refresh_token ?? form.refresh_token ?? null, until: Number(body.expires_in) > 0 ? now() + body.expires_in * 1000 : null, client, token: at };
  }

  function close() {
    if (!open) return;
    clearTimeout(open.timer);
    open.server.close();
    open.server.closeAllConnections();
    open = null;
  }

  // Resolves with the address to open. The browser comes back to a port of its own, once, within PATIENCE.
  async function start() {
    if (type !== 'oauth') unfit('it isn’t in the browser');
    if (!keychain) stop(NO_MAC);
    close();
    error = null;
    const at = await discover();
    const state = url64(randomBytes(24));
    const verifier = url64(randomBytes(48));
    const server = createServer();
    await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
    const { port } = server.address();
    const back = `http://127.0.0.1:${port}/callback`;
    const mine = { server, timer: setTimeout(() => { close(); onChange(); }, PATIENCE) };
    mine.timer.unref();
    open = mine;
    try {
      const { status, body } = await ask(at.register, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_name: 'Trotzdem', redirect_uris: [back], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', ...(scope && { scope }) }),
      });
      if (![200, 201].includes(status) || typeof body?.client_id !== 'string') unfit('the server didn’t register a client');
      const client = body.client_id;
      server.on('request', async (req, res) => {
        const answer = (code, text) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'referrer-policy': 'no-referrer', connection: 'close' }); res.end(page(text)); };
        const u = new URL(req.url, back);
        const [given, wanted] = [u.searchParams.get('state') ?? '', state].map((x) => createHash('sha256').update(x).digest());
        if (req.headers.host !== `127.0.0.1:${port}` || u.pathname !== '/callback' || !timingSafeEqual(given, wanted)) return answer(404, 'Nothing here.');
        if (open !== mine) return answer(410, 'This sign-in has expired. Start it again from Trotzdem.');
        open = null;
        clearTimeout(mine.timer);
        try {
          if (!u.searchParams.get('code')) stop('The sign-in was cancelled.');
          await keep(await exchange(at.token, client, { grant_type: 'authorization_code', code: u.searchParams.get('code'), redirect_uri: back, code_verifier: verifier }));
          answer(200, 'You’re signed in. You can close this tab and return to Trotzdem.');
        } catch (e) {
          error = e instanceof RangeError ? e.message : 'Sign-in worked, but your Mac’s keychain couldn’t save it. Try signing in again.';
          answer(200, 'Sign-in didn’t work. Go back to Trotzdem’s settings to see why.');
        }
        server.close();
        log(`${key}: ${error ? 'sign-in failed' : 'signed in'}`);
        return onChange();
      });
      const to = new URL(at.authorize);
      for (const [k, v] of Object.entries({ response_type: 'code', client_id: client, redirect_uri: back, state, code_challenge: url64(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', resource, ...(scope && { scope }) })) to.searchParams.set(k, v);
      return to.href;
    } catch (e) {
      close();
      throw e;
    }
  }

  // One at a time: a refresh token may work only once.
  function renew(secret) {
    renewing ??= (async () => {
      try {
        if (!secret.refresh) throw Object.assign(new RangeError('over'), { refused: true });
        await keep(await exchange(secret.token, secret.client, { grant_type: 'refresh_token', refresh_token: secret.refresh }));
      } catch (e) {
        if (!e.refused) throw e;
        await keep(null);
        error = `Your sign-in to ${name} has expired. Sign in again.`;
      } finally { renewing = null; }
    })();
    return renewing;
  }

  return {
    start,
    cancel: close,
    // From the clipboard, by way of the Mac app.
    async paste(text) {
      if (type !== 'token') unfit('it takes no token');
      const token = typeof text === 'string' ? text.trim() : '';
      if (!/^[\x21-\x7e]{8,4096}$/.test(token)) stop('There’s no access key (“token”) on your clipboard. Copy it from the service, then try again.');
      await keep({ access: token });
      error = null;
    },
    async ready() { return type === 'none' || Boolean(await read()); },
    state: () => ({ waiting: Boolean(open), error }),
    // The headers for an address: only for the server the sign-in is for.
    async headers(url, { renew: fresh = false } = {}) {
      if (type === 'none' || url.host !== (host ?? new URL(resource).host)) return null;
      let secret = await read();
      if (type === 'oauth' && secret && (fresh || (secret.until && secret.until - EARLY < now()))) {
        await renew(secret);
        secret = await read();
      }
      if (!secret) stop(`You aren’t signed in to ${name}. Sign in first.`);
      return { authorization: `${type === 'token' ? scheme : 'Bearer'} ${secret.access}` };
    },
    async forget() {
      close();
      kept = null;
      await keychain?.remove(key);
    },
  };
}
