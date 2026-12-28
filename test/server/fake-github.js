// GitHub as Trotzdem asks it, on this Mac: who a token belongs to, what it may read, and what goes wrong.
import { createServer } from 'node:http';

export const pr = (x) => ({ __typename: 'PullRequest', state: 'OPEN', isDraft: false, closedAt: null, reviewDecision: null, mergeable: 'MERGEABLE', statusCheckRollup: null, headRefOid: 'c1', ...x });
// The branch asks for nothing, which GitHub lets the account read.
export const FREE = { baseRef: { branchProtectionRule: null, refUpdateRule: null, rules: { nodes: [] } } };
export const ready = (x) => pr({ mergeStateStatus: 'CLEAN', ...FREE, ...x });
export const issue = (x) => ({ __typename: 'Issue', state: 'OPEN', stateReason: null, closedAt: null, ...x });
// hidden: the rules of its branch can not be read, which is an error beside the rest.
// news: comments and reviews, given as a node's `news`; the answer has those since the time asked for.
export const comment = (id, login, at, more) => ({ __typename: 'IssueComment', id, createdAt: at, url: `https://github.com/x#${id}`, author: { login, __typename: 'User' }, ...more });
export const merged = (closedAt = '2026-12-14T10:00:00Z') => pr({ state: 'MERGED', closedAt });

// nodes: { 'acme/web#1': node }; tokens: { <token>: { login, repos: ['acme/web'], saml: ['corp'], refuses: ['strict'], fail: <what> } }.
// may: what it is allowed in a repository, { 'acme/web': 'READ' }; WRITE where it says nothing.
// asks: what searches find for a token, by name: { review: [node], changes: [], assigned: [], mention: [], checks: [] }.
// breaks: searches that fail, by name, with GitHub's error: { checks: { type, message } }, { checks: { status: 502 } } or { checks: 'slow' };
// `over` is asking whether requests still stand. A search may not be null, so one that fails takes the whole answer with it.
// noMerge: an account that may not ask for mergeStateStatus, which can't be null.
// beside: errors that come with the data: [{ type, path, message }].
// requests: per request the token and the references it asked for. now: the time on GitHub's clock;
// most: how many references it can answer at once.
export async function fakeGithub(t, { nodes, tokens, now = Date.now }) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { query } = JSON.parse(body);
    const token = req.headers.authorization.replace(/^bearer /i, '');
    const who = tokens[token];
    const asked = [];
    const searched = [];
    requests.push({ token, asked, searched, query });
    const answer = (status, data, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'x-ratelimit-remaining': '4990', date: new Date(github.now()).toUTCString(), ...headers });
      res.end(JSON.stringify(data));
    };
    const data = { viewer: { login: who?.login } };
    const errors = [];
    for (const [, r, owner, name, fields] of query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)(.*?)(?=r\d+: repository|fragment|$)/gs)) {
      const repo = `${owner}/${name}`.toLowerCase();
      const numbers = [...fields.matchAll(/(n\d+): issueOrPullRequest\(number: (\d+)\).*?since: "([^"]+)"/g)];
      for (const [, , n] of numbers) asked.push(`${repo}#${n}`);
      data[r] = null;
      if (who?.saml?.includes(owner)) errors.push({ type: 'FORBIDDEN', path: [r], extensions: { saml_failure: true }, message: 'Resource protected by organization SAML enforcement.' });
      else if (who?.refuses?.includes(owner)) errors.push({ type: 'FORBIDDEN', path: [r], message: `\`${owner}\` forbids access via a personal access token (classic).` });
      else if (!who?.repos?.includes(repo)) errors.push({ type: 'NOT_FOUND', path: [r], message: 'Could not resolve to a Repository' });
      else {
        data[r] = { viewerPermission: who.may?.[repo] ?? 'WRITE' };
        for (const [, alias, n, since] of numbers) {
          const { news = [], hidden = false, ...node } = nodes[`${repo}#${n}`] ?? {};
          if (!/mergeStateStatus/.test(query)) delete node.mergeStateStatus;
          const nodesSince = news.filter((x) => Date.parse(x.createdAt ?? x.submittedAt) >= Date.parse(since));
          data[r][alias] = node.__typename ? { ...node, timelineItems: { pageInfo: { hasPreviousPage: false }, nodes: nodesSince } } : null;
          if (hidden) errors.push({ type: 'FORBIDDEN', path: [r, alias, 'baseRef', 'branchProtectionRule'], message: 'Resource not accessible by personal access token' });
          if (!data[r][alias]) errors.push({ type: 'NOT_FOUND', path: [r, alias], message: 'Could not resolve to an issue or pull request' });
        }
      }
    }
    for (const [, p, owner, name] of query.matchAll(/(p\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)) {
      const repo = `${owner}/${name}`.toLowerCase();
      data[p] = who?.repos?.includes(repo) ? { viewerPermission: who.may?.[repo] ?? 'WRITE' } : null;
      if (!data[p]) errors.push({ type: 'NOT_FOUND', path: [p], message: 'Could not resolve to a Repository' });
    }
    for (const [, name, fields] of query.matchAll(/(\w+): search\((.*?)(?=\w+: search\(|$)/gs)) {
      searched.push(name);
      // Its type comes only when asked for, as `... on PullRequest { __typename`.
      const allowed = (x) => ({ ...x, ...(x.repository && { repository: { ...x.repository, viewerPermission: who.may?.[x.repository.nameWithOwner.toLowerCase()] ?? 'WRITE' } }) });
      data[name] = { nodes: (who?.asks?.[name] ?? []).map(allowed).map(({ __typename, ...x }) => (/on (PullRequest|Issue) \{ __typename/.test(fields) ? { __typename, ...x } : x)) };
    }
    const broken = [...searched, ...(/\bo0: /.test(query) ? ['over'] : [])].filter((name) => who?.breaks?.[name]).map((name) => [name, who.breaks[name]]);
    errors.push(...(who?.beside ?? []).filter((e) => searched.includes(e.path[0])));
    for (const [, r, owner, name, fields] of query.matchAll(/(o\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)(.*?)(?=o\d+: repository|fragment|$)/gs)) {
      const repo = `${owner}/${name}`.toLowerCase();
      data[r] = who?.repos?.includes(repo) ? {} : null;
      if (data[r]) for (const [, alias, n] of fields.matchAll(/(n\d+): issueOrPullRequest\(number: (\d+)\)/g)) data[r][alias] = nodes[`${repo}#${n}`] ?? null;
      else errors.push({ type: 'NOT_FOUND', path: [r], message: 'Could not resolve to a Repository' });
    }
    if (who?.fail === 'down') return void req.socket.destroy();
    if (who?.fail === 'error' || asked.length > github.most) return answer(502, {});
    if (who?.fail === 'limit') return answer(200, { errors: [{ type: 'RATE_LIMIT', message: 'API rate limit exceeded' }] }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(who.reset) });
    if (who?.fail === 'slow down') return answer(403, { message: 'You have exceeded a secondary rate limit' }, { 'retry-after': '120' });
    if (who?.fail === 'redirect') return answer(307, {}, { location: '/elsewhere' });
    if (!who || who.fail === 'expired') return answer(401, { message: 'Bad credentials' });
    if (who.noMerge && /mergeStateStatus/.test(query)) return answer(200, { data: null, errors: [{ type: 'FORBIDDEN', path: ['r0', 'n1', 'mergeStateStatus'], message: 'Resource not accessible by personal access token' }] });
    if (broken.some(([, x]) => x === 'slow')) return undefined;
    if (broken.some(([, x]) => x.status)) return answer(502, {});
    if (broken.length) return answer(200, { data: null, errors: broken.map(([name, x]) => ({ ...x, path: [name] })) });
    return answer(200, { data, ...(errors.length ? { errors } : {}) }, who.expires ? { 'github-authentication-token-expiration': who.expires } : {});
  });
  const github = { requests, nodes, tokens, now, most: Infinity };
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return Object.assign(github, { api: `http://127.0.0.1:${server.address().port}/graphql` });
}
