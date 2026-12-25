import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSettings } from '../../server/settings.js';

test('settings start from the defaults, are kept in a file, and refuse what is not known', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'tro-settings-')), 'TRO', 'settings.json');
  const s = await openSettings(file);
  assert.deepEqual(s.get(), {
    suggest: { model: 'e5-small', bars: { area: 0.5, project: 0.3, tag: 0.5, wf: 0.5 } },
    reminders: { enabled: false, list: null, after: 'complete', top3: { enabled: false, list: null, items: {} } },
    slack: { workspaces: {} },
    github: { enabled: false, every: 5, away: 60, cli: false, accounts: [], back: { done: true, approved: true, changes: true, comments: true, commits: false, checks: false, conflicts: false, ready: false }, make: { enabled: false, review: true, changes: true, assigned: true, mention: false, team: false, checks: false, ready: false } },
    areas: {},
    waiting: { since: null },
    updates: { check: null },
    tour: { folders: [] },
    meetings: { enabled: false, before: 10, notify: true, skip: [], slack: false },
  });
  await s.set({ suggest: { model: 'embeddinggemma', bars: { project: 0.25 } } });
  const again = await openSettings(file);
  assert.deepEqual(again.get().suggest, { model: 'embeddinggemma', bars: { area: 0.5, project: 0.25, tag: 0.5, wf: 0.5 } });
  await assert.rejects(s.set({ suggest: { model: 'gpt' } }), /model/);
  await assert.rejects(s.set({ suggest: { bars: { area: 1.5 } } }), /between 0 and 1/);
  await assert.rejects(s.set({ suggest: { bars: { colour: 0.5 } } }), /colour/);
  assert.equal(s.get().suggest.model, 'embeddinggemma');
});

test('what a build of before kept beside them does no harm, and goes with the next change', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'tro-settings-')), 'settings.json');
  await writeFile(file, JSON.stringify({ desk: { back: true }, tour: { folders: ['a'] } }));
  const s = await openSettings(file);
  assert.deepEqual([s.get().tour, 'desk' in s.get()], [{ folders: ['a'] }, false]);
  await s.set({ updates: { check: true } });
  const kept = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual([kept.tour, kept.updates, 'desk' in kept], [{ folders: ['a'] }, { check: true }, false]);
});

const off = { enabled: false, list: null, items: {} };

test('the Reminders harvest is off and has no list by default; on, its list and complete or delete can be set', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'tro-settings-')), 'settings.json');
  const s = await openSettings(file);
  await s.set({ reminders: { enabled: true, list: 'L1' } });
  assert.deepEqual(s.get().reminders, { enabled: true, list: 'L1', after: 'complete', top3: off });
  await s.set({ reminders: { after: 'delete' } });
  await s.set({ suggest: { model: 'embeddinggemma' } });
  assert.deepEqual((await openSettings(file)).get().reminders, { enabled: true, list: 'L1', after: 'delete', top3: off });
  await assert.rejects(s.set({ reminders: { after: 'archive' } }), /complete or delete/);
  await assert.rejects(s.set({ reminders: { enabled: 'yes' } }), /true or false/);
  await assert.rejects(s.set({ reminders: { list: 5 } }), /list/);
  assert.deepEqual(s.get().reminders, { enabled: true, list: 'L1', after: 'delete', top3: off });
});

test('the top 3 in Reminders are off by default; their list and reminders are kept, and the harvest cannot take that list', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'tro-settings-')), 'settings.json');
  const s = await openSettings(file);
  await s.set({ reminders: { top3: { enabled: true } } });
  await s.set({ reminders: { top3: { list: 'T1', items: { r1: 'tro://task/tro-1?file=a.md' } } } });
  await s.set({ reminders: { enabled: true, list: 'L1' } });
  assert.deepEqual((await openSettings(file)).get().reminders.top3, { enabled: true, list: 'T1', items: { r1: 'tro://task/tro-1?file=a.md' } });
  await s.set({ reminders: { top3: { items: {} } } });
  assert.deepEqual(s.get().reminders.top3.items, {});
  await assert.rejects(s.set({ reminders: { list: 'T1' } }), /top 3/);
  await assert.rejects(s.set({ reminders: { top3: { list: 'L1' } } }), /top 3/);
  await assert.rejects(s.set({ reminders: { top3: { enabled: 'yes' } } }), /true or false/);
  await assert.rejects(s.set({ reminders: { top3: { list: 5 } } }), /list/);
  await assert.rejects(s.set({ reminders: { top3: { items: { r1: 5 } } } }), /items/);
  assert.equal(s.get().reminders.list, 'L1');
});

test("the ids of Slack's workspaces by domain, as TRO learns them, are kept and checked", async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'tro-settings-')), 'settings.json');
  const s = await openSettings(file);
  await s.set({ slack: { workspaces: { 'sample-team': 'E0SAMPLE1' } } });
  await s.set({ slack: { workspaces: { 'acme-support': 'E0SAMPLE2' } } });
  assert.deepEqual((await openSettings(file)).get().slack, { workspaces: { 'sample-team': 'E0SAMPLE1', 'acme-support': 'E0SAMPLE2' } });
  await assert.rejects(s.set({ slack: { workspaces: { 'sample team': 'E0SAMPLE1' } } }), /domain/);
  await assert.rejects(s.set({ slack: { workspaces: { acme: 'x1' } } }), /workspace id/);
  assert.deepEqual(Object.keys(s.get().slack.workspaces), ['sample-team', 'acme-support']);
});

test('areas map folders to area names; setting them replaces the whole map', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'tro-settings-')), 'settings.json');
  const s = await openSettings(file);
  await s.set({ areas: { 'Areas/Home': 'home', 'Areas/Work': 'work' } });
  await s.set({ suggest: { model: 'embeddinggemma' } });
  assert.deepEqual((await openSettings(file)).get().areas, { 'Areas/Home': 'home', 'Areas/Work': 'work' });
  await s.set({ areas: { 'Areas/Work': 'work' } });
  assert.deepEqual(s.get().areas, { 'Areas/Work': 'work' });
  await assert.rejects(s.set({ areas: { 'Areas/Work': 'two words' } }), /area/);
  await assert.rejects(s.set({ areas: { '': 'home' } }), /folder/);
  await assert.rejects(s.set({ areas: 'x' }), /areas/);
});

test('GitHub is off by default; how often, GitHub CLI and the accounts can be set, never a token', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'tro-settings-')), 'settings.json');
  const s = await openSettings(file);
  await s.set({ github: { enabled: true, every: 15, accounts: [{ id: 'a1', login: 'priya', kind: 'classic' }] } });
  await s.set({ github: { cli: true, back: { checks: true, done: false } } });
  assert.deepEqual((await openSettings(file)).get().github, { enabled: true, every: 15, away: 60, cli: true, accounts: [{ id: 'a1', login: 'priya', kind: 'classic' }], back: { done: false, approved: true, changes: true, comments: true, commits: false, checks: true, conflicts: false, ready: false }, make: { enabled: false, review: true, changes: true, assigned: true, mention: false, team: false, checks: false, ready: false } });
  await assert.rejects(s.set({ github: { every: 2 } }), /github.every/);
  for (const away of ['same', 30, 60, 120, 240, 0]) assert.equal((await s.set({ github: { away } })).github.away, away);
  for (const away of [5, 'never', null]) await assert.rejects(s.set({ github: { away } }), /github.away/);
  await assert.rejects(s.set({ github: { enabled: 'yes' } }), /true or false/);
  await assert.rejects(s.set({ github: { back: { likes: true } } }), /likes/);
  await assert.rejects(s.set({ github: { back: { done: 1 } } }), /true or false/);
  await assert.rejects(s.set({ github: { accounts: [{ id: 'a1', login: 'priya', token: 'x' }] } }), /accounts/);
});
