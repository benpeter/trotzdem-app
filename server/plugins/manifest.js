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
// What it is for: tasks from a service, the titles of tasks from Slack, labels for the selected task, or several of them.
export const DOES = ['tasks', 'titles', 'suggestions'];
// An app on this Mac (app.js), by a socket in the home folder.
const SOCKET_RE = /^~(?:\/(?!\.\.?\/)[\w .@+-]+)+\.sock$/;
// Short enough that all of it is seen before the yes.
const PRIVACY = { consent: 120, sends: 200, to: 200, keeps: 200 };
export const COLUMNS = ['project', 'area', 'tags', 'person', 'priority'];
const TYPES = ['switch', 'choice', 'text', 'list', 'table'];
const FROM = ['areas', 'projects', 'tags', 'people', 'plugin'];

export const refuse = (message) => { throw new RangeError(message); };
export const broken = (detail) => refuse(`The newest version of this plugin has a mistake, so Trotzdem can’t use it. For its maker: ${detail}`);
const need = (ok, detail) => ok || broken(detail);
const newer = (detail) => refuse(`The newest version of this plugin needs a newer Trotzdem. Look for one on the General page, then try again. If there is none, the plugin has a mistake. For its maker: ${detail}`);
const only = (x, keys, what) => {
  need(x && typeof x === 'object' && !Array.isArray(x), `${what} is missing`);
  for (const k of Object.keys(x)) if (!keys.includes(k)) newer(`${what} has “${String(k).slice(0, 40)}”, which this version doesn’t know`);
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

function field(f, seen, touches) {
  only(f, ['key', 'type', 'label', 'note', 'default', 'options', 'columns'], 'a setting');
  need(KEY_RE.test(f.key ?? '') && !seen.has(f.key), 'a setting has no key of its own');
  seen.add(f.key);
  need(TYPES.includes(f.type), `a setting is one of ${TYPES.join(', ')}`);
  const out = { key: f.key, type: f.type, label: words(f.label, 80, 'the label of a setting'), note: clean(f.note, 300) || null };
  if (['choice', 'list', 'table'].includes(f.type)) {
    if (Array.isArray(f.options)) {
      need(f.options.length && f.options.length <= 200, 'a setting has no options');
      out.options = f.options.map((o) => {
        only(o, ['value', 'label', 'needs'], 'an option');
        need(o.needs === undefined || (f.type === 'choice' && touches.includes(o.needs)), 'an option needs something the plugin doesn’t ask for');
        return { value: words(o.value, 100, 'an option'), label: words(o.label ?? o.value, 100, 'an option'), ...(o.needs && { needs: o.needs }) };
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
  only(m, ['trotzdem', 'id', 'name', 'version', 'about', 'main', 'hosts', 'signIn', 'sets', 'touches', 'settings', 'changes', 'does', 'privacy'], FILE);
  if (m.trotzdem > API) newer(`it is made for another version of Trotzdem (${clean(String(m.trotzdem), 10)}, not ${API})`);
  need(m.trotzdem === API, `it is made for another version of Trotzdem (${clean(String(m.trotzdem), 10)}, not ${API})`);
  need(ID_RE.test(m.id ?? '') && m.id !== 'github', 'it has no id of its own');
  need(VERSION_RE.test(m.version ?? ''), 'its version isn’t like 1.2.3');
  need(MAIN_RE.test(m.main ?? '') && !m.main.includes('..'), 'it doesn’t name its JavaScript file');
  need(m.does === undefined || m.does?.length, 'it does nothing');
  const does = some(m.does ?? ['tasks'], DOES, 'what it does');
  const s = m.signIn ?? { type: 'none' };
  // One that asks an app needs no server.
  const hosts = m.hosts ?? (s?.type === 'app' ? [] : null);
  need(Array.isArray(hosts) && (hosts.length || s?.type === 'app') && hosts.length <= 10 && hosts.every((h) => typeof h === 'string' && ((HOST_RE.test(h) && !LOCAL_RE.test(h)) || hostOk(h))), 'it doesn’t name its servers');
  only(s, { app: ['type', 'name', 'socket'], oauth: ['type', 'resource', 'scope'], token: ['type', 'host', 'scheme', 'page', 'note'] }[s?.type] ?? ['type'], 'the sign-in');
  need(['none', 'oauth', 'token', 'app'].includes(s.type), 'its sign-in is none of oauth, token, app and none');
  const signIn = { type: s.type };
  const hostOf = (url) => (URL.canParse(url) && !new URL(url).username && (new URL(url).protocol === 'https:' || hostOk(new URL(url).host)) ? new URL(url).host : null);
  if (s.type === 'oauth') {
    need(hosts.includes(hostOf(s.resource)), 'the sign-in is for a server it doesn’t name');
    Object.assign(signIn, { resource: s.resource, scope: clean(s.scope, 200) || null });
  }
  if (s.type === 'token') {
    need(hosts.includes(s.host), 'the token is for a server it doesn’t name');
    need(s.scheme === undefined || /^[A-Za-z-]{1,20}$/.test(s.scheme), 'the token’s scheme doesn’t fit');
    need(s.page === undefined || hostOf(s.page), 'the page for a token isn’t a web page');
    Object.assign(signIn, { host: s.host, scheme: s.scheme ?? 'Bearer', page: s.page ?? null, note: clean(s.note, 300) || null });
  }
  if (s.type === 'app') {
    need(SOCKET_RE.test(s.socket ?? ''), 'the app’s socket isn’t like ~/Library/Application Support/Acme/apps.sock');
    Object.assign(signIn, { name: words(s.name, 40, 'the name of the app'), socket: s.socket });
  }
  // What happens to the data, in its own words. Messages and tasks leave Trotzdem for a title or a label, so there it has to say.
  need(m.privacy !== undefined || !(does.includes('titles') || does.includes('suggestions')), 'it writes titles or suggests labels, so “privacy” has to say what happens to the data');
  let privacy;
  if (m.privacy !== undefined) {
    only(m.privacy, [...Object.keys(PRIVACY), 'page'], 'what it says about privacy');
    privacy = Object.fromEntries(Object.entries(PRIVACY).map(([k, most]) => [k, words(m.privacy[k], most, `“${k}” of its privacy`)]));
    need(m.privacy.page === undefined || (typeof m.privacy.page === 'string' && hostOf(m.privacy.page)), 'its page about privacy isn’t a web page');
    if (m.privacy.page) privacy.page = new URL(m.privacy.page).href;
  }
  need(does.includes('tasks') || !(m.sets?.length || m.touches?.length), 'it makes no tasks, so it can’t set or touch any');
  need(m.settings === undefined || (Array.isArray(m.settings) && m.settings.length <= 10), 'it has too many settings');
  // Its own words about this version: a few lines, or none.
  need(m.changes === undefined || (Array.isArray(m.changes) && m.changes.length && m.changes.length <= 5), 'what changed is a list of one to five lines');
  const seen = new Set();
  const touches = some(m.touches, TOUCHES, 'what it touches');
  const settings = (m.settings ?? []).map((p) => {
    only(p, ['title', 'fields'], 'a group of settings');
    need(Array.isArray(p.fields) && p.fields.length && p.fields.length <= 40, 'a group of settings is empty or too long');
    return { title: words(p.title, 60, 'the title of settings'), fields: p.fields.map((f) => field(f, seen, touches)) };
  });
  return {
    id: m.id, name: words(m.name, 40, 'its name'), version: m.version, about: clean(m.about, 300) || null, main: m.main, hosts: [...new Set(hosts)], signIn,
    sets: some(m.sets, SETS, 'what it sets'), touches, settings, ...(m.changes && { changes: m.changes.map((x) => words(x, 160, 'a line about what changed')) }),
    // Left out where it is as it always was, so a manifest kept by an older version is still the same.
    ...((does.length > 1 || does[0] !== 'tasks') && { does }), ...(privacy && { privacy }),
  };
}

export const doesOf = (manifest) => manifest.does ?? ['tasks'];
export const fieldsOf = (manifest) => manifest.settings.flatMap((p) => p.fields);

const list = (xs) => new Intl.ListFormat('en-GB').format(xs);
const SAY = { area: 'area', project: 'project', tags: 'tags', person: 'person', priority: 'priority', due: 'due date', start: 'start date', waiting: '“waiting for”' };
// The server it signs in at, if any.
const homeOf = ({ signIn: { type, host, resource, name } }) => (type === 'none' ? null : type === 'app' ? name : host ?? new URL(resource).host);
// Each right on its own, to compare by. rightsOf puts several into a sentence.
function keysOf(m) {
  const { type, scope, socket } = m.signIn;
  return ['runs', ...(m.settings.length ? ['settings'] : []), ...doesOf(m).map((k) => `does ${k}`), ...m.hosts.map((h) => `host ${h}`), ...(type === 'none' ? [] : [`sign-in ${type} ${homeOf(m)} ${scope ?? socket ?? ''}`]), ...m.sets.map((k) => `sets ${k}`), ...m.touches.map((k) => `touches ${k}`)];
}
// What it may do, in sentences. had: keys of what it may do already, which is left out.
export function rightsOf(m, had = []) {
  const fresh = keysOf(m).filter((k) => !had.includes(k));
  const some = (what, all) => all.filter((x) => fresh.includes(`${what} ${x}`));
  const { type } = m.signIn;
  const home = homeOf(m);
  const others = some('host', m.hosts.filter((h) => h !== home));
  const sets = some('sets', m.sets).map((k) => SAY[k]);
  const touches = some('touches', m.touches).map((k) => ({ top3: 'to put tasks in your top 3', pins: 'to pin tasks' })[k]);
  const chosen = `what you choose in its settings, and could send that to ${list([...(type === 'app' ? [home] : []), ...m.hosts])}.`;
  const how = { oauth: 'You sign in with your browser; the plugin never sees your password.', token: 'You give Trotzdem an access key (“token”) for it, which the plugin never sees.' }[type];
  return [
    fresh.some((k) => k.startsWith('sign-in ')) && (type === 'app' ? `It asks ${home}, an app on your Mac that has to allow Trotzdem first. Trotzdem can’t see what that app does with it.` : `It uses your account at ${home} and can do there whatever you can. ${how}`),
    others.length && (home ? `It also exchanges data with ${list(others)}.` : `It exchanges data with ${list(others)}, without an account.`),
    fresh.includes('runs') ? `It runs apart from your notes and files.${m.settings.length ? ` It does get ${chosen}` : ''}` : fresh.includes('settings') && `It gets ${chosen}`,
    fresh.includes('does titles') && 'It writes the titles of tasks you make from Slack, and gets the text of the message or thread for it, where it was written and your name.',
    fresh.includes('does suggestions') && 'It can suggest labels. Off until you turn it on; then it gets the selected task, up to eight similar tasks with their labels and the names of their notes, and the names of all areas, projects, tags and people in use.',
    fresh.includes('does tasks') ? `It creates tasks in your inbox${sets.length ? ` and can fill in their ${list(sets)}` : ''}. Once a task no longer needs you, it is removed, unless you have changed it.`
      : sets.length && `It can also fill in the ${list(sets)} of its tasks.`,
    touches.length && `It asks ${list(touches)}. ${touches.length > 1 ? 'Both are off until you allow them.' : 'That is off until you allow it.'}`,
  ].filter(Boolean);
}
export const newRights = (before, after) => rightsOf(after, keysOf(before));
