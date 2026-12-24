// The page of the settings for plugins (server/plugins/), in the download only: its rows, with what each shows and does.
// app.js draws them like the others. A plugin only describes its settings, so nothing here takes HTML from one.

import { tokenAt } from '../core/quick.js';
import { ranked } from './commands.js';

// A row of a table as it is typed: "+bakery #a/work #shop @mira !2".
export function setText(x = {}) {
  return [x.project && `+${x.project}`, x.area && `#a/${x.area}`, ...(x.tags ?? []), x.person && `@${x.person}`, x.priority && `!${x.priority}`].filter(Boolean).join(' ');
}
const COLUMN = { project: '+project', area: '#a/area', tags: '#tag', person: '@person', priority: '!1 to !5' };
const MAY = { top3: 'Allow tasks in your top 3', pins: 'Allow pinning tasks' };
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

// s: as for settingRows (settings.js), with facets: the names in use. A row: { check } for a switch, else { shows }; says and
// warn, below it; does(ui, step), what ⏎, space and the arrows do. ui is app.js.
export function pluginRows(s) {
  const { list, pending } = s.gateway.plugins;
  const rows = [];
  const add = (key, of, label, more) => rows.push({ id: ['plugin', key, of].filter(Boolean).join(':'), page: 'plugins', kind: 'plugin', key, label, ...more });

  add('add', null, 'Add a plugin from GitHub', {
    act: true, shows: 'owner/name',
    says: 'A plugin creates tasks from another service. It runs on its own and can’t see your notes or files. It does get what you choose in its settings, including names of projects, areas, tags and people, and could send that to its service. You’ll see what it can do before you add it.',
    does: (ui) => ui.type({ label: 'GitHub plugin address', placeholder: 'owner/name, e.g. acme/desk-plugin', waits: 'looking it up…', done: (value) => ui.step({ step: 'look', repo: value }) }),
    asking: Boolean(pending),
    question: pending && {
      title: `Add ${pending.name} ${pending.version} from ${pending.repo}?`, lines: [pending.about, ...pending.rights].filter(Boolean),
      Enter: ['Add plugin', (ui) => ui.step({ step: 'install', commit: pending.commit }).then(() => ui.on(`plugin:on:${pending.id}`))], Escape: ['Cancel', (ui) => ui.step({ step: 'no' })],
    },
  });

  for (const p of list) {
    const { id, name } = p;
    const section = name;
    const step = (body) => (ui) => ui.step({ id, ...body });
    const own = (key, label, more) => add(key, id, label, { section, ...more });
    own('on', `Create tasks from ${name}`, { check: p.enabled, warn: p.enabled && p.error ? `${name}: ${p.error}` : null, says: [p.about, `Only new items from now on become tasks. Version ${p.version} from ${p.repo}.`].filter(Boolean).join(' '), does: step({ step: 'set', enabled: !p.enabled }) });
    if (p.enabled) {
      const { type, ready, waiting, error, page, note } = p.signIn;
      if (type === 'oauth' && !ready) own('sign', 'Sign in', { act: true, shows: waiting ? 'waiting for sign-in…' : 'opens your browser', warn: error, says: 'You sign in on the service’s own page. The plugin never sees your password or sign-in key, which is saved in this Mac’s keychain.', does: step({ step: 'signIn' }) });
      if (type === 'token') {
        if (page && !ready) own('page', 'Create an access key', { act: true, shows: 'opens your browser', does: (ui) => ui.open(page) });
        if (s.native) own('sign', ready ? 'Replace access key' : 'Add access key', { act: true, shows: 'copy it first, then ⏎ to paste', warn: error, says: [note, 'Copy the key (sometimes called a “token”) from the service, then press ⏎ above. It is saved in this Mac’s keychain, and the plugin never sees it.'].filter(Boolean).join(' '), does: (ui) => ui.token(id) });
      }
      if (type !== 'none' && ready) own('out', 'Sign out', { act: true, shows: 'signed in', does: step({ step: 'signOut' }) });
      if (p.touches.includes('top3')) own('top3', MAY.top3, { check: p.allowed.top3, does: step({ step: 'set', allowed: { top3: !p.allowed.top3 } }) });
      if (p.touches.includes('pins')) own('pins', MAY.pins, { check: p.allowed.pins, does: step({ step: 'set', allowed: { pins: !p.allowed.pins } }) });
      if (p.touches.length) rows.at(-1).says = 'When these are off, the plugin still creates the same tasks, leaving your top 3 and pins alone.';
      if (p.skipped) own('all', p.skipped === 1 ? 'Also add 1 item already waiting' : `Also add ${p.skipped} items already waiting`, { act: true, shows: 'to your inbox', does: step({ step: 'all' }) });
      own('check', 'Check now', { act: true, shows: p.running ? 'checking…' : p.checked ? { time: p.checked } : 'not checked yet', does: step({ step: 'check' }) });
    }
    own('update', p.update ? `Update to version ${p.update.version}` : 'Check for updates', {
      act: true, shows: p.looking ? 'checking…' : p.update ? 'asks first' : { time: p.looked, ...(!p.lookError && { first: 'up to date' }) }, warn: p.lookError,
      does: (ui) => (p.update ? ui.ask(`plugin:update:${id}`) : ui.step({ id, step: 'lookForUpdate' })),
      question: p.update && {
        title: `Update ${name} to version ${p.update.version}?`, lines: [
          ...(p.update.says?.length ? [`What’s new, in ${name}’s own words:`, ...p.update.says.map((x) => `“${x}”`)] : []),
          ...(p.update.changes.length ? ['New things it can do:', ...p.update.changes] : ['What it can do hasn’t changed.']),
        ],
        Enter: ['Update', step({ step: 'update', commit: p.update.commit })], Escape: [`Keep ${p.version}`, step({ step: 'later', commit: p.update.commit })],
      },
    });
    own('remove', `Remove ${name}`, {
      act: true, shows: 'asks first', does: (ui) => ui.ask(`plugin:remove:${id}`),
      question: {
        title: `Remove ${name}, delete its settings and sign out?`,
        lines: [p.untouched ? `You haven’t edited ${p.untouched} of its open tasks, which you can keep or remove too. Any tasks you edited stay.` : 'Your tasks stay as they are.'],
        Enter: [p.untouched ? 'Remove, keep tasks' : 'Remove', step({ step: 'remove', tasks: 'keep' })],
        ...(p.untouched && { t: ['Remove plugin and tasks', step({ step: 'remove', tasks: 'take' })] }), Escape: ['Cancel', null],
      },
    });
    if (p.enabled) for (const part of p.pages) for (const f of part.fields) field(p, f, part.title);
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
    const plain = { section: `${p.name}: ${title}`, says: f.note };
    const many = { section: `${p.name}: ${f.label}` };
    const empty = () => add('field', of, f.label, { ...plain, act: true, shows: 'appears after first check', does: () => {} });
    if (f.type === 'switch') add('field', of, f.label, { ...plain, check: now, does: save(!now) });
    if (f.type === 'text') add('field', of, f.label, { ...plain, act: true, shows: now || 'empty', does: (ui) => ui.type({ label: f.label, value: now, done: (value) => save(value.trim())(ui) }) });
    if (f.type === 'choice') {
      const list = all(now === null ? [] : [now]);
      if (!list.length) return empty();
      const i = list.findIndex((o) => o.value === now);
      const off = list[i]?.needs && !p.allowed[list[i].needs];
      add('field', of, f.label, { ...plain, warn: off ? `Tasks won’t ${{ top3: 'go into your top 3', pins: 'be pinned' }[list[i].needs]} until you turn on “${MAY[list[i].needs]}” further up.` : null, shows: `‹ ${list[i]?.label ?? 'choose one'} ›`, does: (ui, by) => save(list[Math.max(0, Math.min(i + by, list.length - 1))].value)(ui) });
    }
    if (f.type === 'list') {
      const list = all(now);
      if (!list.length) return empty();
      list.forEach((o, i) => add('field', `${of}:${o.value}`, o.label, { ...many, says: i === list.length - 1 ? f.note : null, check: now.includes(o.value), does: save(now.includes(o.value) ? now.filter((x) => x !== o.value) : [...now, o.value]) }));
    }
    if (f.type === 'table') {
      const list = all(Object.keys(now));
      if (!list.length) return empty();
      list.forEach((o, i) => add('field', `${of}:${o.value}`, o.label, {
        ...many, act: true, shows: setText(now[o.value]) || 'nothing set', says: i === list.length - 1 ? f.note : null,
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
    return undefined;
  }
  return rows;
}
