// What a change says about itself: the title of its pull request and the section "What's new" of the description, which
// become the commit on main. The check of pull requests (title.js) and the notes of a release (notes.js) read them here.

// The types of a title; the first three release a version.
export const TYPES = ['feat', 'fix', 'perf', 'docs', 'test', 'ci', 'chore', 'refactor', 'style', 'build'];
const TITLE_RE = new RegExp(`^(${TYPES.join('|')})(?:\\([\\w ,./-]+\\))?(!)?: (\\S.*)$`);
const BREAKING_RE = /^(?:\*\s+)?BREAKING[ -]CHANGE:/im;
// Words with which semantic-release leaves a commit out, and GitHub runs nothing for a push.
export const SKIP_RELEASE_RE = /\[(?:skip\s+release|release\s+skip)\]/i;
export const SKIP_CI_RE = /\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]|^skip-checks: *true/im;
export const DOWNLOAD_ONLY = '**Download only**';

// { type, breaking, text, releases }, or null when it is no conventional commit.
export function parseTitle(title) {
  const [, type, bang, text] = title.match(TITLE_RE) ?? [];
  return type ? { type, breaking: Boolean(bang), text, releases: Boolean(bang) || TYPES.indexOf(type) < 3 } : null;
}

// Without what GitHub does not show either. One may only come together once another is gone.
function withoutComments(text) {
  for (let last = null; last !== text;) {
    last = text;
    text = text.replace(/<!--[\s\S]*?(-->|$)/g, '');
  }
  return text;
}

// Whether the description says that something breaks, which semantic-release takes for a new major version.
export const saysBreaking = (body) => BREAKING_RE.test(body);

// The items of the section, each on one line without its marker, and what else is in it. A list inside an item is taken as
// items too; the lines after a blank one, or not indented, are no item: so no "Co-authored-by" becomes one.
export function whatsNew(body) {
  const lines = withoutComments(body.replace(/\r\n?/g, '\n')).split('\n');
  const start = lines.findIndex((l) => /^## +what[’']s new\s*$/i.test(l));
  const items = [];
  const other = [];
  if (start < 0) return { items, other };
  let open = false;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2} /.test(line) || BREAKING_RE.test(line)) break;
    const [, item] = line.match(/^\s*[-*+] +(\S.*)$/) ?? [];
    // The empty one of the template.
    if (/^\s*[-*+]\s*$/.test(line)) { open = false; continue; }
    if (item) items.push(item.trim());
    else if (open && /^\s+\S/.test(line)) items.push(`${items.pop()} ${line.trim()}`);
    else if (line.trim()) other.push(line.trim());
    open = Boolean(item) || (open && /^\s+\S/.test(line));
  }
  return { items, other };
}
