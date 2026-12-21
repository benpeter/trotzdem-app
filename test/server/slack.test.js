import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { slackWorkspaces } from '../../server/slack.js';

const state = {
  workspaces: {
    E0SAMPLE2: { id: 'E0SAMPLE2', domain: 'acme-support', name: 'Acme Support', order: 1, icon: {} },
    E0SAMPLE1: { id: 'E0SAMPLE1', domain: 'acme', name: 'Acme', order: 0, icon: {} },
  },
  workspacesMeta: { selectedWorkspaceId: 'E0SAMPLE2' },
};

test("Slack's workspaces come from its desktop app's state, in its sidebar order", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tro-slack-'));
  await writeFile(join(dir, 'root-state.json'), JSON.stringify(state));
  assert.deepEqual(await slackWorkspaces([join(dir, 'missing.json'), join(dir, 'root-state.json')]), [
    { id: 'E0SAMPLE1', domain: 'acme' },
    { id: 'E0SAMPLE2', domain: 'acme-support' },
  ]);
});

test('without Slack, or with a state it cannot read, there are no workspaces', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tro-slack-'));
  await writeFile(join(dir, 'broken.json'), '{"workspaces":');
  await writeFile(join(dir, 'other.json'), '{"settings":{}}');
  for (const paths of [[join(dir, 'missing.json')], [join(dir, 'broken.json')], [join(dir, 'other.json')], []]) {
    assert.deepEqual(await slackWorkspaces(paths), []);
  }
});
