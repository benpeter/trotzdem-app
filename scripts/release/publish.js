// Puts the download on GitHub: node publish.js <tag> <zip>. Repeated, it completes what is missing and changes nothing else. A
// tag with a suffix is a rehearsal and stays a draft.
import { pathToFileURL } from 'node:url';
import { gh as github, isOut, release } from './gh.js';
import { VERSION_RE, notes as notesOfTag } from './notes.js';

const byVersion = (a, b) => {
  const [x, y] = [a, b].map((v) => v.slice(1).split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

export function publish({ tag, zip, notes, gh, log }) {
  const isVersion = VERSION_RE.test(tag);
  const published = () => JSON.parse(gh('release', 'list', '--exclude-drafts', '--exclude-pre-releases', '--limit', '100', '--json', 'tagName,isLatest')).filter((r) => VERSION_RE.test(r.tagName));
  const highest = (list) => list.map((r) => r.tagName).sort(byVersion).at(-1);
  const there = release(gh, tag);
  if (isOut(there)) log(`${tag} is out already.`);
  else if (there) {
    gh('release', 'upload', tag, zip, '--clobber');
    if (isVersion && there.isDraft) gh('release', 'edit', tag, '--draft=false', '--latest=false');
  } else {
    const kind = isVersion ? [`--latest=${highest([...published(), { tagName: tag }]) === tag}`] : ['--draft', '--prerelease'];
    gh('release', 'create', tag, zip, '--verify-tag', '--title', `Trotzdem ${tag.slice(1)}`, '--notes', notes(), ...kind);
  }
  // Another version may come out at the same moment: whoever looks last sets it right.
  for (let i = 0; isVersion && i < 3; i += 1) {
    const list = published();
    const top = highest(list);
    if (!top || list.find((r) => r.tagName === top).isLatest) return;
    gh('release', 'edit', top, '--latest');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [tag, zip] = process.argv.slice(2);
  publish({ tag, zip, notes: () => notesOfTag(tag, process.env.GITHUB_REPOSITORY), gh: github, log: console.log });
}
