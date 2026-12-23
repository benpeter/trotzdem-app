// What a plugin says of itself (trotzdem.json in its repository), checked, and what it may do in words for the question before
// it is installed. Nothing it says is taken as it is: what isn't known here is refused, so a right can't come in unseen.
import { isAreaName } from '../../core/rules.js';

export const FILE = 'trotzdem.json';
// The version of what plugins and Trotzdem say to each other.
export const API = 1;
const ID_RE = /^[a-z][a-z0-9-]{1,30}$/;
const KEY_RE = /^[a-z][a-zA-Z0-9]{0,30}$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const MAIN_RE = /^[\w.-]+(?:\/[\w.-]+)*\.m?js$/;
// A name with a dot, so no address and nothing of this Mac's own network by a bare name.
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const LOCAL_RE = /\.(?:local|localhost|internal|lan|home|arpa)$/;
export const SETS = ['area', 'project', 'tags', 'person', 'priority', 'due', 'start', 'waiting'];
export const TOUCHES = ['top3', 'pins'];
export const COLUMNS = ['project', 'area', 'tags', 'person', 'priority'];
const TYPES = ['switch', 'choice', 'text', 'list', 'table'];
const FROM = ['areas', 'projects', 'tags', 'people', 'plugin'];

export const refuse = (message) => { throw new RangeError(message); };
const need = (ok, message) => ok || refuse(`This isn’t a plugin Trotzdem can use: ${message}`);
const only = (x, keys, what) => {
  need(x && typeof x === 'object' && !Array.isArray(x), `${what} is missing`);
  for (const k of Object.keys(x)) need(keys.includes(k), `${what} has “${String(k).slice(0, 40)}”, which this version doesn’t know`);
};
export const clean = (s, most) => (typeof s === 'string' ? s.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, most) : '');
const words = (x, most, what) => {
  const text = clean(x, most + 1);
  need(text && text.length <= most, `${what} is missing or too long`);
  return text;
};
const some = (x, of, what) => {
  need(x === undefined || (Array.isArray(x) && x.every((k) => of.includes(k))), `${what} can only name ${of.join(', ')}`);
  return [...new Set(x ?? [])];
};

function field(f, seen) {
  only(f, ['key', 'type', 'label', 'note', 'default', 'options', 'columns'], 'a setting');
  need(KEY_RE.test(f.key ?? '') && !seen.has(f.key), 'a setting has no key of its own');
  seen.add(f.key);
  need(TYPES.includes(f.type), `a setting is one of ${TYPES.join(', ')}`);
  const out = { key: f.key, type: f.type, label: words(f.label, 80, 'the label of a setting'), note: clean(f.note, 300) || null };
  if (['choice', 'list', 'table'].includes(f.type)) {
    if (Array.isArray(f.options)) {
      need(f.options.length && f.options.length <= 200, 'a setting has no options');
      out.options = f.options.map((o) => {
        only(o, ['value', 'label'], 'an option');
        return { value: words(o.value, 100, 'an option'), label: words(o.label ?? o.value, 100, 'an option') };
      });
    } else {
      only(f.options, ['from', 'name'], 'where options come from');
      need(FROM.includes(f.options.from), `options come from ${FROM.join(', ')}`);
      need((f.options.from === 'plugin') === KEY_RE.test(f.options.name ?? ''), 'options from the plugin need a name');
      out.options = { from: f.options.from, ...(f.options.name && { name: f.options.name }) };
    }
  } else need(f.options === undefined, `a ${f.type} has no options`);
  if (f.type === 'table') out.columns = some(f.columns ?? COLUMNS, COLUMNS, 'a table');
  else need(f.columns === undefined, 'only a table has columns');
  out.default = valueOf(out, f.default ?? empty(out));
  need(out.default !== undefined, `the default of “${out.label}” doesn’t fit`);
  return out;
}
const empty = ({ type, options }) => ({ switch: false, text: '', list: [], table: {} }[type] ?? (Array.isArray(options) ? options[0].value : null));

// What a row of a table sets on a task.
const TAG_RE = /^#[^\s!@#$%^&*(),.?":{}|<>]+$/;
export function rowOf(x, columns = COLUMNS) {
  const out = {};
  for (const k of columns) {
    const v = x?.[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'tags' ? Array.isArray(v) && v.length <= 20 && v.every((t) => TAG_RE.test(t)) : k === 'priority' ? /^[1-5]$/.test(String(v)) : isAreaName(v)) out[k] = k === 'priority' ? String(v) : v;
    else return undefined;
  }
  return out;
}

// A value as the setting takes it, or undefined when it doesn't fit.
export function valueOf(f, x) {
  const fixed = Array.isArray(f.options) ? f.options.map((o) => o.value) : null;
  const known = (v) => typeof v === 'string' && v.length <= 200 && (!fixed || fixed.includes(v));
  if (f.type === 'switch') return typeof x === 'boolean' ? x : undefined;
  if (f.type === 'text') return typeof x === 'string' && x.length <= 500 && !/[\n\r]/.test(x) ? x : undefined;
  if (f.type === 'choice') return x === null && !fixed ? null : known(x) ? x : undefined;
  if (f.type === 'list') return Array.isArray(x) && x.length <= 500 && x.every(known) ? [...new Set(x)] : undefined;
  if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
  const rows = Object.entries(x).map(([k, v]) => [k, known(k) ? rowOf(v, f.columns) : undefined]);
  return rows.length <= 1000 && rows.every(([, v]) => v !== undefined) ? Object.fromEntries(rows.filter(([, v]) => Object.keys(v).length)) : undefined;
}

// hostOk: for tests, which hosts besides public names.
export function readManifest(text, { hostOk = () => false } = {}) {
  let m;
  try { m = JSON.parse(text); } catch { need(false, `${FILE} isn’t JSON`); }
  only(m, ['trotzdem', 'id', 'name', 'version', 'about', 'main', 'hosts', 'signIn', 'sets', 'touches', 'settings'], FILE);
  need(m.trotzdem === API, `it is made for another version of Trotzdem (${clean(String(m.trotzdem), 10)}, not ${API})`);
  need(ID_RE.test(m.id ?? '') && m.id !== 'github', 'it has no id of its own');
  need(VERSION_RE.test(m.version ?? ''), 'its version isn’t like 1.2.3');
  need(MAIN_RE.test(m.main ?? '') && !m.main.includes('..'), 'it doesn’t name its JavaScript file');
  need(Array.isArray(m.hosts) && m.hosts.length && m.hosts.length <= 10 && m.hosts.every((h) => typeof h === 'string' && ((HOST_RE.test(h) && !LOCAL_RE.test(h)) || hostOk(h))), 'it doesn’t name its servers');
  const s = m.signIn ?? { type: 'none' };
  only(s, { oauth: ['type', 'resource', 'scope'], token: ['type', 'host', 'scheme', 'page', 'note'] }[s?.type] ?? ['type'], 'the sign-in');
  need(['none', 'oauth', 'token'].includes(s.type), 'its sign-in is none of oauth, token and none');
  const signIn = { type: s.type };
  const hostOf = (url) => (URL.canParse(url) && !new URL(url).username && (new URL(url).protocol === 'https:' || hostOk(new URL(url).host)) ? new URL(url).host : null);
  if (s.type === 'oauth') {
    need(m.hosts.includes(hostOf(s.resource)), 'the sign-in is for a server it doesn’t name');
    Object.assign(signIn, { resource: s.resource, scope: clean(s.scope, 200) || null });
  }
  if (s.type === 'token') {
    need(m.hosts.includes(s.host), 'the token is for a server it doesn’t name');
    need(s.scheme === undefined || /^[A-Za-z-]{1,20}$/.test(s.scheme), 'the token’s scheme doesn’t fit');
    need(s.page === undefined || hostOf(s.page), 'the page for a token isn’t a web page');
    Object.assign(signIn, { host: s.host, scheme: s.scheme ?? 'Bearer', page: s.page ?? null, note: clean(s.note, 300) || null });
  }
  need(m.settings === undefined || (Array.isArray(m.settings) && m.settings.length <= 10), 'it has too many settings');
  const seen = new Set();
  const settings = (m.settings ?? []).map((p) => {
    only(p, ['title', 'fields'], 'a group of settings');
    need(Array.isArray(p.fields) && p.fields.length && p.fields.length <= 40, 'a group of settings is empty or too long');
    return { title: words(p.title, 60, 'the title of settings'), fields: p.fields.map((f) => field(f, seen)) };
  });
  return {
    id: m.id, name: words(m.name, 40, 'its name'), version: m.version, about: clean(m.about, 300) || null, main: m.main, hosts: [...new Set(m.hosts)], signIn,
    sets: some(m.sets, SETS, 'what it sets'), touches: some(m.touches, TOUCHES, 'what it touches'), settings,
  };
}

export const fieldsOf = (manifest) => manifest.settings.flatMap((p) => p.fields);

const list = (xs) => new Intl.ListFormat('en-GB').format(xs);
const SAY = { area: 'area', project: 'project', tags: 'tags', person: 'person', priority: 'priority', due: 'due date', start: 'start date', waiting: 'waiting for' };
// What it may do, one line each, with a key to compare by.
export function rightsOf(m) {
  return [
    ...m.hosts.map((h) => ({ key: `host ${h}`, text: `Asks ${h}${m.signIn.type !== 'none' && (m.signIn.host ?? new URL(m.signIn.resource).host) === h ? ', signed in as you. It can do there what your account can' : ''}` })),
    { key: `sign-in ${m.signIn.type} ${m.signIn.scope ?? ''}`, text: { none: 'Needs no sign-in', token: 'Needs a token, which it never sees', oauth: 'You sign in in the browser. It never sees the password or the token' }[m.signIn.type] },
    { key: 'tasks', text: 'Makes tasks in your inbox, and takes out those you haven’t changed when nobody waits for them any more' },
    ...(m.sets.length ? [{ key: `sets ${m.sets.join()}`, text: `Sets on its tasks: ${list(m.sets.map((k) => SAY[k]))}` }] : []),
    ...m.touches.map((k) => ({ key: `touches ${k}`, text: k === 'top3' ? 'Wants to put tasks in your top 3. You allow that with a switch of its own' : 'Wants to pin tasks. You allow that with a switch of its own' })),
  ];
}
export const newRights = (before, after) => {
  const had = rightsOf(before).map((r) => r.key);
  return rightsOf(after).filter((r) => !had.includes(r.key)).map((r) => r.text);
};
