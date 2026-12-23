// After semantic-release: starts the release of the version it tagged this commit with. A tag that a workflow pushes starts
// none. Repeated, it starts nothing twice; only ever the download, never the App Store edition.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { gh as github, isOut, release } from './gh.js';
import { VERSION_RE } from './notes.js';

export function start({ tags, gh, log }) {
  const tag = tags.find((t) => VERSION_RE.test(t));
  if (!tag) return log('No new version.');
  if (isOut(release(gh, tag))) return log(`${tag} is out already.`);
  if (JSON.parse(gh('run', 'list', '--workflow', 'release.yml', '--branch', tag, '--json', 'databaseId')).length) return log(`${tag} has a run already; repeat that one if it failed.`);
  gh('workflow', 'run', 'release.yml', '--ref', tag, '-f', 'edition=download');
  return log(`Started the release of ${tag}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  start({ tags: execFileSync('git', ['tag', '--points-at', 'HEAD'], { encoding: 'utf8' }).split('\n'), gh: github, log: console.log });
}
