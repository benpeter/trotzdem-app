// The text of a release: node notes.js v1.2.1. The items of "What's new" of all changes since the version before, then how to
// get it. The website reads the first part (docs/release.md, "The contract with the website").
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { SKIP_RELEASE_RE, parseTitle, saysBreaking, whatsNew } from './changes.js';

export const VERSION_RE = /^v\d+\.\d+\.\d+$/;
const INSTALL = 'For Macs with Apple silicon: `Trotzdem.zip`, signed and notarised by Apple. Quit Trotzdem, then replace the app in your Applications folder. Your notes and settings stay as they are.';

// messages: of the commits, newest first. Features first, then the fixes; without a section the title has to do.
export function itemsOf(messages) {
  const changes = messages.flatMap((message) => {
    const [title, ...rest] = message.trim().split('\n');
    const change = parseTitle(title.trim());
    if (!change || SKIP_RELEASE_RE.test(message)) return [];
    const body = rest.join('\n');
    const breaking = change.breaking || saysBreaking(body);
    if (!breaking && !change.releases) return [];
    const { items } = whatsNew(body);
    const text = change.text.replace(/ \(#\d+\)$/, '');
    return [{ first: breaking || change.type === 'feat', items: items.length ? items : [text[0].toUpperCase() + text.slice(1)] }];
  });
  return [true, false].flatMap((first) => changes.filter((c) => c.first === first).flatMap((c) => c.items));
}

export function notesOf({ messages, tag, previous, repo }) {
  const items = itemsOf(messages);
  return [
    '## What\'s new', '', ...(items.length ? items : ['Nothing you would notice.']).map((x) => `- ${x}`), '',
    '## Download', '', INSTALL,
    ...(previous ? ['', `**All changes:** https://github.com/${repo}/compare/${previous}...${tag}`] : []), '',
  ].join('\n');
}

export function notes(tag, repo) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  // By the history, not by the number: a rehearsal is no version.
  const previous = git('tag', '--merged', `${tag}^`, '--sort=-v:refname').split('\n').find((t) => VERSION_RE.test(t)) ?? null;
  return notesOf({ messages: git('log', '-z', '--format=%B', previous ? `${previous}..${tag}` : tag).split('\0').filter((m) => m.trim()), tag, previous, repo });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(notes(process.argv[2], process.env.GITHUB_REPOSITORY ?? 'benpeter/trotzdem-app'));
