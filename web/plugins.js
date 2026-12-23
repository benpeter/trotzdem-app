// The page of the settings for plugins (server/plugins/), in the download only: its rows, with what each shows and does.
// app.js draws them like the others. A plugin only describes its settings, so nothing here takes HTML from one.

// A row of a table as it is typed: "+bakery #a/work #shop @mira !2".
export function setText(x = {}) {
  return [x.project && `+${x.project}`, x.area && `#a/${x.area}`, ...(x.tags ?? []), x.person && `@${x.person}`, x.priority && `!${x.priority}`].filter(Boolean).join(' ');
}
const COLUMN = { project: '+project', area: '#a/area', tags: '#tag', person: '@person', priority: '!1 to !5' };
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
    if (!ok) return { error: `“${w}” doesn’t fit here. Write ${orList(columns.map((c) => COLUMN[c]))}` };
  }
  return { value };
}

// s: as for settingRows (settings.js), with facets: the names in use. A row: { check } for a switch, else { shows }; says and
// warn, below it; does(ui, step), what ⏎, space and the arrows do. ui is app.js.
export function pluginRows(s) {
  const { list, pending } = s.gateway.plugins;
  const rows = [];
  const add = (key, of, label, more) => rows.push({ id: ['plugin', key, of].filter(Boolean).join(':'), page: 'plugins', kind: 'plugin', key, label, ...more });

  add('add', null, 'Add a plugin from GitHub', {
    act: true, shows: 'owner/repository',
    says: 'A plugin makes tasks from another service. It runs by itself, without your files, your notes or the network: Trotzdem asks its servers for it. It does get what you choose in its own settings, including names of projects, areas, tags and people, and could send that to its servers. You see what it may do before it is added.',
    does: (ui) => ui.type({ label: 'Plugin', placeholder: 'owner/repository on GitHub', done: async (value) => { await ui.step({ step: 'look', repo: value }); ui.on('plugin:add'); } }),
    asking: Boolean(pending),
    question: pending && {
      title: `${pending.name} ${pending.version}, from ${pending.repo} at ${pending.commit.slice(0, 7)}`, lines: [pending.about, ...pending.rights].filter(Boolean),
      Enter: ['Add it', (ui) => ui.step({ step: 'install', commit: pending.commit }).then(() => ui.on(`plugin:on:${pending.id}`))], Escape: ['Leave it', (ui) => ui.step({ step: 'no' })],
    },
  });

  for (const p of list) {
    const { id, name } = p;
    const section = name;
    const step = (body) => (ui) => ui.step({ id, ...body });
    const own = (key, label, more) => add(key, id, label, { section, ...more });
    own('on', `Make tasks from ${name}`, { check: p.enabled, warn: p.enabled && p.error ? `${name}: ${p.error}` : null, says: [p.about, `Version ${p.version} from ${p.repo}.`, 'Only what comes up from now on makes a task.'].filter(Boolean).join(' '), does: step({ step: 'set', enabled: !p.enabled }) });
    if (p.enabled) {
      const { type, ready, waiting, error, page, note } = p.signIn;
      if (type === 'oauth' && !ready) own('sign', 'Sign in', { act: true, shows: waiting ? 'waiting for the browser…' : 'opens the browser', warn: error, says: 'You sign in there. The plugin sees neither your password nor what the sign-in gives Trotzdem, which stays in this Mac’s keychain.', does: step({ step: 'signIn' }) });
      if (type === 'token') {
        if (page && !ready) own('page', 'Make a token', { act: true, shows: 'opens the browser', does: (ui) => ui.open(page) });
        if (s.native) own('sign', ready ? 'Take another token' : 'Add the token', { act: true, shows: '⏎ takes the token you copied', warn: error, says: [note, 'It is kept in this Mac’s keychain. The plugin never sees it.'].filter(Boolean).join(' '), does: (ui) => ui.token(id) });
      }
      if (type !== 'none' && ready) own('out', 'Sign out', { act: true, shows: 'signed in', does: step({ step: 'signOut' }) });
      if (p.touches.includes('top3')) own('top3', 'It may put tasks in the top 3', { check: p.allowed.top3, does: step({ step: 'set', allowed: { top3: !p.allowed.top3 } }) });
      if (p.touches.includes('pins')) own('pins', 'It may pin tasks', { check: p.allowed.pins, does: step({ step: 'set', allowed: { pins: !p.allowed.pins } }) });
      if (p.touches.length) rows.at(-1).says = 'Without this it makes the same tasks and leaves the top 3 and pins alone.';
      if (p.skipped) own('all', p.skipped === 1 ? 'Also make a task for the one from before' : `Also make tasks for the ${p.skipped} from before`, { act: true, shows: 'to the inbox', does: step({ step: 'all' }) });
      own('check', 'Check now', { act: true, shows: p.running ? 'checking…' : p.checked ? { time: p.checked } : 'not checked yet', does: step({ step: 'check' }) });
    }
    own('update', p.update ? `Install version ${p.update.version}` : 'Look for a new version', {
      act: true, shows: p.update ? 'asks first' : `has ${p.version}`,
      does: async (ui) => {
        if (p.update) return ui.ask(`plugin:update:${id}`);
        await ui.step({ id, step: 'lookForUpdate' });
        return ui.toast(ui.plugin(id)?.update ? `Version ${ui.plugin(id).update.version} is there` : `${name} is up to date`);
      },
      question: p.update && {
        title: `${name} ${p.update.version}, at ${p.update.commit.slice(0, 7)}`, lines: p.update.changes.length ? ['New in what it may do:', ...p.update.changes] : ['It may do the same as before.'],
        Enter: ['Install it', step({ step: 'update', commit: p.update.commit })], Escape: [`Keep ${p.version}`, null],
      },
    });
    own('remove', `Remove ${name}`, {
      act: true, shows: 'asks first', does: (ui) => ui.ask(`plugin:remove:${id}`),
      question: {
        title: `Remove ${name}, its settings and its sign-in?`,
        lines: [p.untouched ? `You haven’t changed ${p.untouched} of its open tasks. Those you changed stay in any case.` : 'Your tasks stay.'],
        Enter: [p.untouched ? 'Remove, keep the tasks' : 'Remove', step({ step: 'remove', tasks: 'keep' })],
        ...(p.untouched && { t: ['Take the tasks out, too', step({ step: 'remove', tasks: 'take' })] }), Escape: ['Keep it', null],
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
    const empty = () => add('field', of, f.label, { ...plain, act: true, shows: 'known after the first check', does: () => {} });
    if (f.type === 'switch') add('field', of, f.label, { ...plain, check: now, does: save(!now) });
    if (f.type === 'text') add('field', of, f.label, { ...plain, act: true, shows: now || 'empty', does: (ui) => ui.type({ label: f.label, value: now, done: (value) => save(value.trim())(ui) }) });
    if (f.type === 'choice') {
      const list = all(now === null ? [] : [now]);
      if (!list.length) return empty();
      const i = list.findIndex((o) => o.value === now);
      add('field', of, f.label, { ...plain, shows: `‹ ${list[i]?.label ?? 'pick one'} ›`, does: (ui, by) => save(list[Math.max(0, Math.min(i + by, list.length - 1))].value)(ui) });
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
        ...many, act: true, shows: setText(now[o.value]) || 'nothing', says: i === list.length - 1 ? f.note : null,
        does: (ui) => ui.type({
          label: o.label, value: setText(now[o.value]), placeholder: f.columns.map((c) => COLUMN[c]).join(' '),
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
