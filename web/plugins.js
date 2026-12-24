// The page of the settings for plugins (server/plugins/), in the download only: its rows, with what each shows and does.
// app.js draws them like the others. A plugin only describes its settings, so nothing here takes HTML from one.

import { tokenAt } from '../core/quick.js';
import { ranked } from './commands.js';

// A row of a table as it is typed: "+bakery #a/work #shop @mira !2".
export function setText(x = {}) {
  return [x.project && `+${x.project}`, x.area && `#a/${x.area}`, ...(x.tags ?? []), x.person && `@${x.person}`, x.priority && `!${x.priority}`].filter(Boolean).join(' ');
}
const COLUMN = { project: '+project', area: '#a/area', tags: '#tag', person: '@person', priority: '!1 to !5' };
const may = (name) => ({ top3: `Let ${name} put tasks in your top 3`, pins: `Let ${name} pin tasks` });
const orList = (xs) => new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(xs);

// What was typed, as { value } or { error }. #home is the area when there is one of that name.
export function parseSet(text, columns, areas = []) {
  const value = {};
  const put = (k, x) => (!columns.includes(k) || (k !== 'tags' && value[k]) ? false : Boolean(value[k] = k === 'tags' ? [...new Set([...(value.tags ?? []), x])] : x));
  for (const w of text.trim().split(/\s+/).filter(Boolean)) {
    const [sign, name] = [w[0], w.slice(1)];
    const area = sign === '#' && (name.match(/^a\/(.+)$/)?.[1] ?? (areas.includes(name) ? name : null));
    const project = sign === '#' && name.match(/^p\/(.+)$/)?.[1];
    const fine = /^[^\s!@#$%^&*(),.?":{}|<>]*[^\s!@#$%^&*(),.?":{}|<>/]$/.test(name);
    const ok = fine && (area ? put('area', area.toLowerCase()) : sign === '+' || project ? put('project', (project || name).toLowerCase()) : sign === '@' ? put('person', name.toLowerCase())
      : sign === '!' ? /^[1-5]$/.test(name) && put('priority', name) : sign === '#' && put('tags', w));
    if (!ok) return { error: `“${w}” doesn’t work here. Use ${orList(columns.map((c) => COLUMN[c]))}.` };
  }
  return { value };
}

// What a row that is typed offers at the cursor, of the names in use: { from, to, list: [{ name, at, label }] }. names: { projects, areas, tags, people }.
const PRIORITIES = ['highest', 'high', 'medium', 'low', 'lowest'].map((label, i) => ({ name: `!${i + 1}`, at: [], label }));
export function offersFor(text, at, columns, names) {
  const has = (k) => columns.includes(k);
  if (has('priority') && /(^|\s)!$/.test(text.slice(0, at))) return { from: at - 1, to: at, list: PRIORITIES };
  const token = tokenAt(text, at);
  if (!token) return { list: [] };
  const known = {
    '+': () => (has('project') ? names.projects.map((x) => `+${x}`) : []), '@': () => (has('person') ? names.people.map((x) => `@${x}`) : []),
    '#': () => [...(has('area') ? names.areas.map((x) => `#a/${x}`) : []), ...(has('tags') ? names.tags.filter((x) => !x.startsWith('#agenda/')) : [])],
  }[token.sign]();
  return { ...token, list: ranked(known, token.typed).filter((x) => x.name !== token.sign + token.typed).slice(0, 6) };
}

// Each has a page of its own inside this one.
const pageOf = (id) => `plugins:${id}`;
// Where one goes on once it is there: to the sign-in, if it needs one.
const toStart = (ui, id) => {
  const { ready, page } = ui.plugin(id)?.signIn ?? {};
  ui.go(pageOf(id), `plugin:${ready ? 'on' : page ? 'page' : 'sign'}:${id}`);
};

// What matters most about it, for the list: { shows, alert: whether someone has to do something }.
function stateOf({ update, version, enabled, signIn, error, lookError, looking, running }) {
  if (looking || running) return { shows: looking ? 'looking…' : 'checking…' };
  if (update) return { shows: update.version === version ? 'changed since you installed it' : `${update.version} is out` };
  const wrong = enabled && !signIn.ready ? 'sign in' : enabled && error ? 'couldn’t check for tasks' : lookError ? 'couldn’t look for a new version' : null;
  return { shows: wrong ?? (enabled ? 'on' : 'off'), alert: Boolean(wrong) };
}

// s: as for settingRows (settings.js), with facets: the names in use. A row: { check } for a switch, else { shows }; says and
// warn, below it; does(ui, step), what ⏎, space and the arrows do. ui is app.js.
export function pluginRows(s) {
  const { list, pending } = s.gateway.plugins;
  const rows = [];
  const add = (key, of, label, more) => rows.push({ id: ['plugin', key, of].filter(Boolean).join(':'), page: 'plugins', kind: 'plugin', key, label, ...more });

  for (const p of list) add('open', p.id, p.name, { act: true, opens: pageOf(p.id), ...stateOf(p), does: (ui) => ui.go(pageOf(p.id)) });
  add('add', null, 'Add a plugin', {
    act: true, shows: 'from GitHub', busy: 'adding…',
    says: list.length ? null : 'A plugin creates tasks from another service. Before you add one, you see what it may do.',
    does: (ui) => ui.type({ label: 'Address of the plugin on GitHub', placeholder: 'Its address on GitHub, such as acme/desk-plugin', waits: 'looking it up…', done: (value) => ui.step({ step: 'look', repo: value }) }),
    asking: Boolean(pending),
    question: pending && {
      title: `Add ${pending.name} from ${pending.repo}?`, lines: [pending.about, ...pending.rights, 'Only add plugins from people you trust.'].filter(Boolean),
      Enter: ['Add plugin', (ui) => ui.step({ step: 'install', commit: pending.commit }).then(() => toStart(ui, pending.id))], Escape: ['Cancel', (ui) => ui.step({ step: 'no' })],
    },
  });

  for (const p of list) {
    const { id, name } = p;
    const { type, ready, waiting, error, page, note } = p.signIn;
    const about = 'About';
    const step = (body) => (ui) => ui.step({ id, ...body });
    const own = (key, label, more) => add(key, id, label, { page: pageOf(id), place: name, ...more });
    const signedOut = p.enabled && !ready;
    if (signedOut) {
      if (type === 'oauth') own('sign', `Sign in to ${name}`, { act: true, shows: waiting ? 'finish in your browser, ⏎ opens it again' : 'opens your browser', warn: error, says: `You sign in on ${name}’s own page. Trotzdem keeps the access key it gets in this Mac’s keychain. The plugin sees neither the key nor your password.`, does: step({ step: 'signIn' }) });
      if (type === 'token') {
        const key = ['An access key lets Trotzdem in without your password. Some services call it a “token”. It is kept in this Mac’s keychain, and the plugin never sees it.', note].filter(Boolean).join(' ');
        if (page) own('page', 'Create an access key', { act: true, shows: 'opens your browser', says: key, does: (ui) => ui.open(page) });
        if (s.native) own('sign', 'Add the key you copied', { act: true, shows: 'from the clipboard', warn: error, says: page ? null : key, does: (ui) => ui.token(id) });
      }
    }
    // One place for both: what is pressed here is answered here.
    if (p.update) {
      const same = p.update.version === p.version;
      const what = same ? `the latest ${name} ${p.version}` : `${name} ${p.update.version}`;
      own('update', `Install ${what}`, {
        act: true, find: 'update', shows: same ? 'changed since you installed it' : `you have ${p.version}`, busy: 'installing…', does: (ui) => ui.ask(`plugin:update:${id}`),
        question: {
          title: `Install ${what}?`, lines: [
            ...(p.update.says?.length ? [`${name} says what’s new:`, ...p.update.says.map((x) => `“${x}”`)] : []),
            ...(p.update.changes.length ? ['New in what it may do:', ...p.update.changes] : ['What it may do stays the same.']),
          ],
          Enter: ['Install', step({ step: 'update', commit: p.update.commit })], Escape: [same ? 'Not now' : `Keep ${p.version}`, step({ step: 'later', commit: p.update.commit })],
        },
      });
    } else {
      own('update', 'Look for a new version', {
        act: true, find: 'update', shows: p.looking ? 'looking…' : { time: p.looked, first: p.lookError ? `you have ${p.version}` : `${p.version} is the newest` }, busy: 'looking…',
        warn: p.lookError, says: p.enabled ? 'Trotzdem also looks once a day, and when you open this page.' : 'Trotzdem also looks when you open this page.', does: step({ step: 'lookForUpdate' }),
      });
    }
    if (!signedOut) {
      own('on', `Create tasks from ${name}`, { check: p.enabled, warn: p.enabled ? p.error : null, says: [p.about, 'Only what comes in after you turn this on counts. Once a task no longer needs you, it is removed, unless you have changed it.'].filter(Boolean).join(' '), does: step({ step: 'set', enabled: !p.enabled }) });
      if (p.enabled) {
        if (type === 'token' && p.error && s.native) own('sign', 'Replace the access key', { act: true, shows: 'with the one you copied', does: (ui) => ui.token(id) });
        if (p.skipped) own('all', p.skipped === 1 ? 'Also create a task for 1 older item' : `Also create tasks for ${p.skipped} older items`, { act: true, shows: 'in your inbox', busy: 'creating…', does: step({ step: 'all' }) });
        own('check', 'Check for new tasks now', { act: true, shows: p.running ? 'checking…' : p.checked ? { time: p.checked } : 'not checked yet', busy: 'checking…', says: 'Trotzdem does this every 5 minutes, and once an hour while you’re away.', does: step({ step: 'check' }) });
        for (const part of p.pages) for (const f of part.fields) field(p, f, part.title);
        for (const k of p.touches) own(k, may(name)[k], { section: about, check: p.allowed[k], does: step({ step: 'set', allowed: { [k]: !p.allowed[k] } }) });
        if (type !== 'none') own('out', 'Sign out', { section: about, act: true, shows: 'signed in', does: (ui) => step({ step: 'signOut' })(ui).then(() => toStart(ui, id)) });
      }
    }
    own('remove', `Remove ${name}`, {
      section: signedOut ? null : about, act: true, shows: 'asks first', busy: 'removing…', does: (ui) => ui.ask(`plugin:remove:${id}`),
      question: {
        title: `Remove ${name}?`,
        lines: [type !== 'none' && ready ? 'Its settings are deleted, and you are signed out.' : 'Its settings are deleted.', p.untouched ? `You haven’t changed ${p.untouched} of its open tasks. Keep ${p.untouched === 1 ? 'it, or remove it' : 'them, or remove them'} too? The ones you changed stay.` : 'Its tasks stay.'],
        Enter: [p.untouched ? `Remove, keep the ${p.untouched === 1 ? 'task' : 'tasks'}` : 'Remove', step({ step: 'remove', tasks: 'keep' })],
        ...(p.untouched && { t: [p.untouched === 1 ? 'Remove with that task' : 'Remove with those tasks', step({ step: 'remove', tasks: 'take' })] }), Escape: ['Cancel', null],
      },
    });
  }

  function field(p, f, title) {
    const now = p.settings[f.key];
    const save = (value) => (ui) => ui.step({ id: p.id, step: 'set', settings: { [f.key]: value } });
    const of = `${p.id}:${f.key}`;
    const facets = s.facets ?? {};
    const named = { areas: (facets.areas ?? []).map(([a]) => a), projects: (facets.projects ?? []).map(([a]) => a), tags: (facets.tags ?? []).map(([a]) => a), people: facets.people ?? [] };
    const known = Array.isArray(f.options) ? f.options : f.options && (named[f.options.from]?.map((x) => ({ value: x, label: x })) ?? p.options[f.options.name] ?? []);
    // What is set stays to be seen, also when the service doesn't have it any more.
    const all = (used) => [...known, ...used.filter((x) => !known.some((o) => o.value === x)).map((x) => ({ value: x, label: x }))];
    const plain = { page: pageOf(p.id), section: title, place: p.name, says: f.note };
    const many = { page: pageOf(p.id), section: f.label, place: p.name, lead: f.note };
    if (f.type === 'switch') add('field', of, f.label, { ...plain, check: now, does: save(!now) });
    if (f.type === 'text') add('field', of, f.label, { ...plain, act: true, shows: now || 'empty', does: (ui) => ui.type({ label: f.label, value: now, done: (value) => save(value.trim())(ui) }) });
    if (f.type === 'choice') {
      const list = all(now === null ? [] : [now]);
      if (!list.length) return;
      const i = list.findIndex((o) => o.value === now);
      const { needs } = list[i] ?? {};
      const off = needs && !p.allowed[needs];
      add('field', of, f.label, {
        ...plain, warn: off ? `This works once you turn on “${may(p.name)[needs]}” below.` : null, shows: `‹ ${list[i]?.label ?? 'choose one'} ›`,
        does: (ui, by) => {
          const next = list[Math.max(0, Math.min(i + by, list.length - 1))];
          return save(next.value)(ui).then(() => next.needs && !p.allowed[next.needs] && ui.ask(`plugin:field:${of}`));
        },
        question: off && { title: `${may(p.name)[needs]}?`, lines: [], Enter: ['Allow', (ui) => ui.step({ id: p.id, step: 'set', allowed: { [needs]: true } })], Escape: ['Not now', null] },
      });
    }
    if (f.type === 'list') {
      const list = all(now);
      if (!list.length) return;
      list.forEach((o) => add('field', `${of}:${o.value}`, o.label, { ...many, check: now.includes(o.value), does: save(now.includes(o.value) ? now.filter((x) => x !== o.value) : [...now, o.value]) }));
    }
    if (f.type === 'table') {
      const list = all(Object.keys(now));
      if (!list.length) return;
      list.forEach((o) => add('field', `${of}:${o.value}`, o.label, {
        ...many, act: true, shows: setText(now[o.value]) || 'nothing set',
        does: (ui) => ui.type({
          label: o.label, value: setText(now[o.value]), placeholder: `Use ${f.columns.map((c) => COLUMN[c]).join(' ')}`, offers: (text, at) => offersFor(text, at, f.columns, named),
          done: (text) => {
            const { value, error } = parseSet(text, f.columns, named.areas);
            if (error) throw new Error(error);
            return ui.step({ id: p.id, step: 'set', row: { key: f.key, of: o.value, value } });
          },
        }),
      }));
    }
  }
  return rows;
}
