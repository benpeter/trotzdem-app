// The workspaces of Slack's desktop app ({ id, domain } in its sidebar order), so that a Slack link can
// open in the app (core/slack.js slackAppLink). The App Store build keeps them in its container, the
// download from slack.com in Application Support. None when Slack is not there or macOS keeps Trotzdem out.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const STATE = 'Slack/storage/root-state.json';
export const SLACK_STATE = [
  join(homedir(), 'Library/Containers/com.tinyspeck.slackmacgap/Data/Library/Application Support', STATE),
  join(homedir(), 'Library/Application Support', STATE),
];

export async function slackWorkspaces(paths = SLACK_STATE) {
  for (const path of paths) {
    try {
      const { workspaces } = JSON.parse(await readFile(path, 'utf8'));
      if (workspaces) {
        return Object.values(workspaces).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(({ id, domain }) => ({ id, domain }));
      }
    } catch {
      // not there, not readable or not JSON: the next one
    }
  }
  return [];
}
