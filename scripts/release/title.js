// The check of a pull request: TITLE and BODY, as they become the commit on main (docs/release.md). It says what is wrong.
import { pathToFileURL } from 'node:url';
import { DOWNLOAD_ONLY, SKIP_CI_RE, SKIP_RELEASE_RE, TYPES, parseTitle, saysBreaking, whatsNew } from './changes.js';

export function problems(title, body) {
  const change = parseTitle(title);
  if (!change) return [`The title has to be a conventional commit, such as "fix: the token is kept". Types: ${TYPES.join(', ')}. To take a change back, use "fix: …".`];
  const { items, other } = whatsNew(body);
  const found = [];
  if (saysBreaking(body) && !change.breaking) found.push(`The description says BREAKING CHANGE, the title doesn't: write "${change.type}!: …", or take it out.`);
  const [word] = `${title}\n${body}`.match(SKIP_CI_RE) ?? `${title}\n${body}`.match(SKIP_RELEASE_RE) ?? [];
  if (word) found.push(`With "${word}" in the text this change would be left out without a word. Take it out; a type like "chore" releases nothing either.`);
  if (change.releases && !items.length) found.push('This releases a version, so the description needs a section "## What\'s new" with a list: one item for each thing a user notices.');
  if (!change.releases && items.length) found.push(`A "${change.type}" change releases nothing, so its "What's new" would never be shown. Take the section out, or change the type.`);
  if (change.releases && other.length) found.push(`In "What's new" only list items are shown. This is none: ${other[0]}`);
  for (const x of items) if (/ [-*+] /.test(x)) found.push(`GitHub wraps this text, and a line that starts with -, * or + would be an item of its own. Write it without: ${x}`);
  for (const x of items) if (/download[ -]only\W*$/i.test(x) && !x.endsWith(` ${DOWNLOAD_ONLY}`)) found.push(`An item for the download ends in ${DOWNLOAD_ONLY}: ${x}`);
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = problems(process.env.TITLE ?? '', process.env.BODY ?? '');
  // Indented, so GitHub takes no line of it for a command.
  for (const x of found) console.log(`  ✖ ${x.replace(/[\r\n]+/g, ' ')}`);
  if (!found.length) console.log('  ✓ The title and "What\'s new" are fine.');
  process.exitCode = found.length ? 1 : 0;
}
