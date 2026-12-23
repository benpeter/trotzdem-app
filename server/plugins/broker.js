// The requests of a plugin, made by Trotzdem: only to the servers its manifest names, over https, with the sign-in added here
// and never shown to it. A redirect to another server is refused.
const HEADERS = ['content-type', 'etag', 'last-modified', 'link', 'retry-after', 'mcp-session-id', 'mcp-protocol-version', 'x-ratelimit-remaining', 'x-ratelimit-reset'];
const REFUSED = /^(?:authorization|proxy-.*|cookie2?|host|connection|content-length|transfer-encoding|upgrade|origin|referer|x-forwarded-.*|forwarded)$/i;
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const MOST = 60;
const TIME = 20_000;
const SENT = 256 * 1024;
const GOT = 2 * 1024 * 1024;

const no = (message) => { throw new Error(message); };

async function bodyOf(res) {
  const chunks = [];
  let size = 0;
  for await (const c of res.body ?? []) {
    size += c.length;
    if (size > GOT) no('The answer is too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// hosts: as in the manifest; auth: (url, { renew }) => the headers of the sign-in for this address, or null; insecure: http, for
// tests. One broker per run, which counts its requests.
export function createBroker({ hosts, auth = async () => null, insecure = false, most = MOST }) {
  let made = 0;
  const allowed = (url) => {
    if (!URL.canParse(url)) no('That is no address');
    const u = new URL(url);
    if (u.protocol !== 'https:' && !(insecure && u.protocol === 'http:')) no('Only https');
    if (u.username || u.password) no('No password in an address');
    if (!hosts.includes(u.host)) no(`${u.host} isn’t among the servers of this plugin`);
    return u;
  };
  return async ({ url, method = 'GET', headers = {}, body = null }) => {
    if (!METHODS.includes(method)) no('No such method');
    if (typeof body === 'string' && body.length > SENT) no('The request is too large');
    const own = {};
    for (const [k, v] of Object.entries(headers ?? {})) {
      if (REFUSED.test(k)) no(`Trotzdem sets the header ${k} itself`);
      own[k.toLowerCase()] = String(v);
    }
    let at = allowed(url);
    let renewed = false;
    for (let hops = 0; hops < 5;) {
      if (++made > most) no('Too many requests at once');
      const signed = await auth(at, { renew: renewed });
      let res;
      try {
        res = await fetch(at, { method, headers: { ...own, ...signed, 'user-agent': 'Trotzdem' }, body: ['GET', 'HEAD'].includes(method) ? undefined : body, redirect: 'manual', signal: AbortSignal.timeout(TIME) });
      } catch {
        no(`${at.host} can’t be reached`);
      }
      // Once with a fresh sign-in.
      if (res.status === 401 && signed && !renewed) {
        renewed = true;
        await res.body?.cancel();
        continue;
      }
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        await res.body?.cancel();
        const to = allowed(new URL(res.headers.get('location') ?? no('A redirect to nowhere'), at).href);
        if (!['GET', 'HEAD'].includes(method)) no('A redirect of what was sent');
        at = to;
        hops += 1;
        continue;
      }
      return { status: res.status, headers: Object.fromEntries(HEADERS.map((k) => [k, res.headers.get(k)]).filter(([, v]) => v !== null)), body: await bodyOf(res) };
    }
    return no('Too many redirects');
  };
}
