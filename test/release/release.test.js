// The scripts around a release (scripts/release), with a GitHub made up here, and what the workflows may do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { whatsNew } from '../../scripts/release/changes.js';
import { itemsOf, notesOf } from '../../scripts/release/notes.js';
import { about, publish } from '../../scripts/release/publish.js';
import { patient, repeat } from '../../scripts/release/repeat.js';
import { start } from '../../scripts/release/start.js';
import { problems } from '../../scripts/release/title.js';

const root = new URL('../../', import.meta.url).pathname;
const workflow = (name) => readFileSync(join(root, '.github/workflows', name), 'utf8');

// gh's releases: { tag: { draft, pre, zip, latest } }. broken: the commands that fail, by their first words.
function fakeReleases(releases, { broken = [] } = {}) {
  const said = [];
  const gh = (...args) => {
    said.push(args.join(' '));
    if (broken.some((b) => args.join(' ').startsWith(b))) throw new Error('gh failed');
    const [, what, tag] = args;
    const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.replace(/^[^=]*=?/, '') ?? null;
    const latest = () => { for (const r of Object.values(releases)) r.latest = false; releases[tag].latest = true; };
    if (what === 'list') return JSON.stringify(Object.entries(releases).filter(([, r]) => !r.draft && !r.pre).map(([tagName, r]) => ({ tagName, isLatest: Boolean(r.latest) })));
    if (what === 'view') {
      if (!releases[tag]) throw new Error('release not found');
      return JSON.stringify({ isDraft: Boolean(releases[tag].draft), assets: releases[tag].zip ? [{ name: 'Trotzdem.zip' }] : [] });
    }
    if (what === 'create') {
      if (releases[tag]) throw new Error('already exists');
      releases[tag] = { draft: flag('draft') !== null, pre: flag('prerelease') !== null, zip: args.includes('Trotzdem.zip'), about: args.includes('Trotzdem.json'), notes: args[args.indexOf('--notes') + 1] };
      if (flag('latest') === '' || flag('latest') === 'true') latest();
    }
    if (what === 'upload') Object.assign(releases[tag], { zip: args.includes('Trotzdem.zip'), about: args.includes('Trotzdem.json') });
    if (what === 'edit') {
      if (flag('draft') === 'false') releases[tag].draft = false;
      if (flag('latest') === '' || flag('latest') === 'true') latest();
    }
    return '';
  };
  return { gh, said, releases, latest: () => Object.keys(releases).filter((t) => releases[t].latest) };
}
const out = { files: ['Trotzdem.zip', 'Trotzdem.json'], notes: () => 'What is new', log: () => {} };

test('publishing: the version once, and the highest is the latest', () => {
  const f = fakeReleases({ 'v1.2.0': { zip: true, latest: true } });
  publish({ ...out, gh: f.gh, tag: 'v1.2.1' });
  assert.deepEqual(f.latest(), ['v1.2.1']);
  assert.equal(f.releases['v1.2.1'].notes, 'What is new');
  assert.ok(f.releases['v1.2.1'].about);
  // Again: nothing is made or uploaded.
  f.said.length = 0;
  publish({ ...out, gh: f.gh, tag: 'v1.2.1' });
  assert.ok(!f.said.some((x) => /create|upload|edit/.test(x)), f.said.join('\n'));
  // 1.10 is after 1.9, and an older one that comes late is not the latest.
  publish({ ...out, gh: f.gh, tag: 'v1.10.0' });
  publish({ ...out, gh: f.gh, tag: 'v1.9.0' });
  assert.deepEqual(f.latest(), ['v1.10.0']);
});

test('publishing: what a run left half done is completed; what could not be asked stops it', () => {
  // A draft without the download, and a release someone made by hand.
  for (const half of [{ draft: true }, { draft: true, zip: true }, {}]) {
    const f = fakeReleases({ 'v1.2.0': { zip: true, latest: true }, 'v1.2.1': half });
    publish({ ...out, gh: f.gh, tag: 'v1.2.1' });
    assert.deepEqual([f.releases['v1.2.1'].draft ?? false, f.releases['v1.2.1'].zip, f.releases['v1.2.1'].about, f.latest()], [false, true, true, ['v1.2.1']]);
    assert.ok(!f.said.some((x) => x.includes('create')));
  }
  // Published, but another run took the latest meanwhile.
  const f = fakeReleases({ 'v1.2.0': { zip: true, latest: true }, 'v1.2.1': { zip: true } });
  publish({ ...out, gh: f.gh, tag: 'v1.2.1' });
  assert.deepEqual(f.latest(), ['v1.2.1']);
  assert.throws(() => publish({ ...out, gh: fakeReleases({}, { broken: ['release create'] }).gh, tag: 'v1.2.1' }));
});

test('what goes beside the download says what it is, as the app reads it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-about-'));
  const zip = join(dir, 'Trotzdem.zip');
  writeFileSync(zip, 'the app, zipped');
  const file = about('v1.5.1', zip);
  assert.equal(file, join(dir, 'Trotzdem.json'));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: '1.5.1', size: 15, sha256: createHash('sha256').update('the app, zipped').digest('hex') });
});

test('a rehearsal is a draft and never the latest', () => {
  const f = fakeReleases({ 'v1.2.0': { zip: true, latest: true } });
  publish({ ...out, gh: f.gh, tag: 'v1.3.0-rc1' });
  publish({ ...out, gh: f.gh, tag: 'v1.3.0-rc1' });
  assert.deepEqual([f.releases['v1.3.0-rc1'].draft, f.releases['v1.3.0-rc1'].pre, f.latest()], [true, true, ['v1.2.0']]);
});

const section = (...items) => `Why it is so.\n\n## What's new\n\n${items.map((x) => `- ${x}`).join('\n')}\n`;

test('the notes have the items of every change that releases: new things first, the newest on top, then the fixes', () => {
  assert.deepEqual(itemsOf([
    `fix: the token (#14)\n\n${section('Your token is kept.', 'It says why. **Download only**')}`, 'docs: how (#13)', `feat(web): links (#12)\n\n${section('Every link by keyboard.')}`, 'Merge branch x',
    `perf: list\n\n${section('The list opens faster.')}`, `ci: x\n\n${section('never shown')}`, `feat!: b\n\n${section('The notes move.')}`,
  ]), ['Every link by keyboard.', 'The notes move.', 'Your token is kept.', 'It says why. **Download only**', 'The list opens faster.']);
  // Without the section the title has to do.
  assert.deepEqual(itemsOf(['fix(github): the token is kept (#14)', 'feat: → goes on\n\nWhy.', 'feat: never [skip release]', "fix: c\n\n## What's new\n\n<!-- nothing -->\n"]), ['→ goes on', 'The token is kept', 'C']);
});

test('an item is one line; comments, trailers and whatever else is there stay out', () => {
  assert.deepEqual(whatsNew([
    '<!-- ## What\'s new', '- not this', '-->', '## What’s new', '', '<!-- one', '- of the template -->', '* First, over', '  two lines', '- Second <!-- a note -->', '  - and inside', '',
    'Some prose', 'Signed-off-by: Priya <priya@example.com>', '', '### Smaller', '- Third', 'Co-authored-by: Oskar <oskar@example.com>', '', '## Why', '- not this either',
  ].join('\r\n')), { items: ['First, over two lines', 'Second', 'and inside', 'Third'], other: ['Some prose', 'Signed-off-by: Priya <priya@example.com>', '### Smaller', 'Co-authored-by: Oskar <oskar@example.com>'] });
  // As GitHub adds them when it squashes.
  assert.deepEqual(whatsNew(`${section('One')}\n---------\n\nCo-authored-by: Oskar <oskar@example.com>`).items, ['One']);
  assert.deepEqual(whatsNew(section('One <!-- never closed')).items, ['One']);
  assert.ok(!whatsNew(section('<!<!-- -->-- secret -->x')).items.join().includes('<!--'));
  assert.deepEqual(whatsNew('## What is new\n- x').items, []);
});

test('an item that GitHub wrapped when it squashed stays whole, and what GitHub adds stays out', () => {
  // As viewerMergeBodyText(mergeType: SQUASH) gives it: no indent, about 72 characters a line.
  const squashed = [
    'Two fixes, tested together:', '', '- GitHub: an interval of its own while nobody is at the computer. The', 'Mac app only asks macOS how long ago the last input was.', '', '## What\'s new', '',
    '- Before a meeting with people Trotzdem doesn\'t know yet, the small', 'window, the menu bar and a notification now ask who is who. A click', 'takes you to the question, `y` answers it, and the next one follows.',
    '- Trotzdem asks first about the people you have the most tasks for.',
    '- Trotzdem asks GitHub less often while you\'re away, once an hour. Away', 'means 5 minutes without input, a locked screen, or the display or Mac', 'asleep. “While you\'re', 'away” under GitHub changes this, up to not at all. **Download', 'only**',
  ];
  const items = [
    'Before a meeting with people Trotzdem doesn\'t know yet, the small window, the menu bar and a notification now ask who is who. A click takes you to the question, `y` answers it, and the next one follows.',
    'Trotzdem asks first about the people you have the most tasks for.',
    'Trotzdem asks GitHub less often while you\'re away, once an hour. Away means 5 minutes without input, a locked screen, or the display or Mac asleep. “While you\'re away” under GitHub changes this, up to not at all. **Download only**',
  ];
  const by = 'Co-authored-by: Priya Example <priya@example.com>';
  for (const end of [['', '---------', '', by], ['---------', by], ['', by], [by], ['Signed-off-by: Priya <priya@example.com>', by]]) assert.deepEqual(whatsNew([...squashed, ...end].join('\n')).items, items, end.join('|'));
  assert.deepEqual(itemsOf([`fix: two things (#5)\n\n${[...squashed, '', '---------', '', by].join('\n')}`]), items);
  // A paragraph of its own is no item.
  assert.deepEqual(whatsNew([...squashed, '', 'More about it.'].join('\n')).other, ['More about it.']);
});

test('the contract with the website: the items stand between "## What\'s new" and the next "## "', () => {
  const messages = [`feat: a\n\n${section('One, over', 'Two **Download only**')}\n## Evil\n- x`, 'fix: ## b'];
  const text = notesOf({ messages, tag: 'v1.3.0', previous: 'v1.2.0', repo: 'acme/web' });
  // Read as the website does.
  const [, part] = `\n${text}`.split(/\n## What's new\n/);
  assert.deepEqual(part.split(/\n## /)[0].trim().split('\n'), ['- One, over', '- Two **Download only**', '- ## b']);
  assert.equal(text.match(/^## /gm).length, 2);
  assert.match(text, /\n## Download\n\nFor Macs with Apple silicon: `Trotzdem\.zip`.*\n\n\*\*All changes:\*\* https:\/\/github\.com\/acme\/web\/compare\/v1\.2\.0\.\.\.v1\.3\.0\n$/);
  // A tag by hand without anything to say still has an item.
  assert.match(notesOf({ messages: ['docs: x'], tag: 'v1.3.0', previous: null, repo: 'acme/web' }), /^## What's new\n\n- \S.*\n\n## Download\n/);
});

test('the notes of a tag start after the version before it, not after a rehearsal', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tro-notes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, GITHUB_REPOSITORY: 'acme/web', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Priya', GIT_AUTHOR_EMAIL: 'p@example.com', GIT_COMMITTER_NAME: 'Priya', GIT_COMMITTER_EMAIL: 'p@example.com' };
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { env });
  git('init', '-q');
  for (const [m, tag] of [['fix: old', 'v1.10.0'], [`fix: a\n\n${section('$(touch pwned) `touch pwned`')}`], ['feat: b', 'v1.11.0-rc1'], ['fix: c', 'v1.11.0'], ['fix: later', 'v1.11.1']]) {
    git('commit', '-q', '--allow-empty', '-m', m);
    if (tag) git('tag', tag);
  }
  const notes = (tag) => execFileSync(process.execPath, [join(root, 'scripts/release/notes.js'), tag], { cwd: dir, env, encoding: 'utf8' });
  assert.ok(notes('v1.11.0').startsWith("## What's new\n\n- B\n- C\n- $(touch pwned) `touch pwned`\n\n## Download\n"), notes('v1.11.0'));
  assert.match(notes('v1.11.0'), /compare\/v1\.10\.0\.\.\.v1\.11\.0\n$/);
  assert.match(notes('v1.11.1'), /compare\/v1\.11\.0\.\.\.v1\.11\.1\n$/);
  assert.ok(!readdirSync(dir).includes('pwned'));
});

test('a new version is started once, as the download, from its own commit only', () => {
  const run = ({ tags, releases = {}, runs = [] }) => {
    const said = [];
    const { gh } = fakeReleases(releases);
    start({
      tags, log: () => {},
      gh: (...args) => { said.push(args.join(' ')); return args[0] === 'release' ? gh(...args) : args[1] === 'list' ? JSON.stringify(runs) : ''; },
    });
    return said.filter((x) => x.startsWith('workflow run'));
  };
  const started = ['workflow run release.yml --ref v1.2.1 -f edition=download'];
  assert.deepEqual(run({ tags: ['v1.2.1'] }), started);
  assert.deepEqual(run({ tags: ['v1.2.1', 'v1.2.1-rc1', 'vacation', ''] }), started);
  assert.deepEqual(run({ tags: [] }), []);
  assert.deepEqual(run({ tags: ['v1.3.0-rc1'] }), []);
  // Repeated: it runs, ran, or is out already.
  assert.deepEqual(run({ tags: ['v1.2.1'], runs: [{ databaseId: 1 }] }), []);
  assert.deepEqual(run({ tags: ['v1.2.1'], releases: { 'v1.2.1': { zip: true } } }), []);
});

// Runs of GitHub Actions. outcomes: what each attempt of a run comes to, as its jobs.
const NO_RUNNER = { conclusion: 'cancelled', steps: 0, note: 'The job was not acquired by Runner of type hosted even after multiple attempts' };
const OK = { conclusion: 'success', steps: 9 };
const SKIPPED = { conclusion: 'skipped', steps: 0 };
const RED = { conclusion: 'failure', steps: 7, note: 'Process completed with exit code 1.' };
const STOPPED = { conclusion: 'cancelled', steps: 3, note: 'The operation was canceled.' };
async function repeated(runs, id = 1, options = {}) {
  const at = Object.fromEntries(Object.keys(runs).map((k) => [k, 1]));
  const again = [];
  let slept = 0;
  const api = (path) => {
    const [, run, , attempt] = path.match(/^actions\/runs\/(\d+)(\/attempts\/(\d+)\/jobs)?/) ?? [];
    if (path.startsWith('actions/workflows/release.yml/runs')) return { workflow_runs: Object.entries(runs).filter(([, r]) => r.name === 'Release' && path.includes(r.sha)).map(([k]) => ({ id: Number(k) })) };
    if (path.startsWith('check-runs/')) { const [r, a, j] = path.split('/')[1].split('-'); return [{ message: 'Due to capacity constraints' }, { message: runs[r].outcomes[a - 1][j].note ?? '' }]; }
    const jobs = runs[run].outcomes[(attempt ?? at[run]) - 1];
    if (attempt) return { jobs: jobs.map((j, i) => ({ id: `${run}-${attempt}-${i}`, name: `job ${i}`, conclusion: j.conclusion, steps: Array(j.steps).fill({}) })) };
    return { id: Number(run), name: runs[run].name ?? 'CI', head_sha: runs[run].sha ?? 'c1', status: 'completed', run_attempt: at[run], conclusion: jobs.every((j) => ['success', 'skipped'].includes(j.conclusion)) ? 'success' : 'failure' };
  };
  const ok = await repeat({ id, api, rerun: (run) => { again.push(run); if (!options.stuck) at[run] += 1; }, sleep: async (ms) => { slept += ms; assert.ok(slept < 36e6, 'it ends'); }, log: () => {} });
  return { ok, again };
}

test('a run that got no runner is repeated, until it has one or the limit is reached', async () => {
  assert.deepEqual(await repeated({ 1: { outcomes: [[NO_RUNNER, SKIPPED], [NO_RUNNER, SKIPPED], [OK, OK]] } }), { ok: true, again: [1, 1] });
  const never = await repeated({ 1: { outcomes: Array(20).fill([OK, NO_RUNNER]) } });
  assert.deepEqual([never.ok, never.again.length], [false, 7]);
  // GitHub took the order and did nothing.
  assert.equal((await repeated({ 1: { outcomes: [[NO_RUNNER]] } }, 1, { stuck: true })).again.length, 1);
});

test('a test that failed, or a run someone stopped, is never repeated', async () => {
  for (const jobs of [[RED], [RED, NO_RUNNER], [STOPPED], [{ ...NO_RUNNER, note: 'The run was canceled by @priya.' }], [{ ...RED, note: NO_RUNNER.note }]]) {
    assert.deepEqual((await repeated({ 1: { outcomes: [jobs] } })).again, [], JSON.stringify(jobs));
  }
  assert.deepEqual((await repeated({ 1: { outcomes: [[NO_RUNNER], [RED]] } })).again, [1]);
});

test('GitHub not answering for a moment does not end the watch', async () => {
  let asked = 0;
  const flaky = (times) => patient(async (x) => { asked += 1; if (asked <= times) throw new Error('502'); return x; }, async () => {});
  assert.deepEqual([await flaky(4)('a'), asked], ['a', 5]);
  asked = 0;
  await assert.rejects(flaky(9)('a'), /502/);
  assert.equal(asked, 5);
});

test('after a version the release it started is watched too', async () => {
  const release = { name: 'Release', sha: 'c9', outcomes: [[NO_RUNNER], [OK]] };
  assert.deepEqual(await repeated({ 1: { name: 'Version', sha: 'c9', outcomes: [[NO_RUNNER, SKIPPED], [OK, OK]] }, 2: release }), { ok: true, again: [1, 2] });
  assert.deepEqual(await repeated({ 1: { name: 'Version', sha: 'c8', outcomes: [[OK]] }, 2: release }), { ok: true, again: [] });
  assert.deepEqual(await repeated({ 1: { name: 'CI', sha: 'c9', outcomes: [[OK]] }, 2: release }), { ok: true, again: [] });
});

test('the text of a pull request: a conventional title, and what is new exactly when it releases something', () => {
  const items = section('Something new.');
  for (const title of ['fix: GitHub is asked less often while you’re away', 'feat: → goes through the links', 'feat!: the notes move', 'fix(core)!: x', 'perf(web): faster', 'chore!: older Macs', 'fix: "quotes" and $HOME; `date`']) {
    assert.deepEqual(problems(title, items), [], title);
    assert.equal(problems(title, 'Why.').length, 1, title);
    assert.equal(problems(title, "## What's new\n\n<!-- one item each -->\n\n- \n").length, 1, title);
  }
  for (const type of ['docs', 'test', 'ci', 'chore', 'refactor', 'style', 'build']) {
    assert.deepEqual(problems(`${type}: something`, ''), []);
    assert.equal(problems(`${type}: something`, items).length, 1);
  }
  for (const title of ['GitHub is asked less often', 'fix GitHub', 'fix:no space', 'fix: ', 'Fix: big', 'fixes: x', 'feature: x', ' fix: x', 'fix (core): x', 'Revert "fix: x"', '']) assert.equal(problems(title, items).length, 1, title);
  // The title decides the version, so a word in the description can't make it a major one unseen.
  assert.match(problems('fix: x', `${items}\nBREAKING CHANGE: y`)[0], /fix!: …/);
  assert.deepEqual(problems('fix!: x', `${items}\nBREAKING CHANGE: y`), []);
  for (const word of ['[skip release]', '[skip ci]', '[no ci]', 'skip-checks: true']) for (const title of ['fix: x', 'docs: x']) assert.equal(problems(title, `${word}\n\n${title === 'fix: x' ? items : ''}`).length, 1, word);
  assert.match(problems('fix: x', section('One').replace('- One', 'One'))[0], /list/);
  assert.match(problems('fix: x', `${items}\nProse`)[0], /Prose/);
  // Right under an item it is part of it, as GitHub shows it.
  assert.deepEqual(problems('fix: x', `${items}and more.`), []);
  // GitHub could wrap in front of it, and the rest would be an item of its own.
  for (const x of ['One - or two', 'One + two', 'One * two']) assert.match(problems('fix: x', section(x))[0], /of its own/, x);
  assert.deepEqual(problems('fix: x', section('One. **Download only**')), []);
  for (const x of ['One. Download only', 'One. **download only**', 'One **Download only**.']) assert.match(problems('fix: x', section(x))[0], /Download only/, x);
  // The template: to be filled in for a fix, fine as it is for the rest, and nothing in it breaks.
  const template = readFileSync(join(root, '.github/pull_request_template.md'), 'utf8');
  assert.deepEqual([problems('docs: x', template).length, problems('fix: x', template).length, problems('fix: x', template.replace(/- \n$/, '- One\n')).length], [0, 1, 0]);
});

test('the check takes the text as text, and GitHub takes none of it for a command', () => {
  const run = (TITLE, BODY) => spawnSync(process.execPath, [join(root, 'scripts/release/title.js')], { env: { PATH: process.env.PATH, TITLE, BODY }, encoding: 'utf8' });
  assert.equal(run('fix: x', section('One')).status, 0);
  const { status, stdout } = run('fix: x', "## What's new\n::set-output name=x::y\n");
  assert.equal(status, 1);
  assert.doesNotMatch(stdout, /^::/m);
});

test('the workflows: secrets only in the environment for tags, the store never by itself, nothing of a title in a script', () => {
  const files = readdirSync(join(root, '.github/workflows'));
  assert.deepEqual(files.sort(), ['ci.yml', 'release.yml', 'repeat.yml', 'title.yml', 'version.yml']);
  for (const f of files) {
    const yml = workflow(f);
    assert.doesNotMatch(yml, /pull_request_target/, f);
    if (f !== 'release.yml') assert.doesNotMatch(yml, /secrets\.|environment:/, f);
    assert.match(yml, /^permissions:/m, f);
    for (const [, action] of yml.matchAll(/uses: (?!\.\/)(\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/, `${f}: ${action}`);
    // Between ${{ }} a script gets its text unquoted; it takes it from the environment.
    for (const [, one, more] of yml.matchAll(/run: (?:\|\n((?: {10}.*\n?|\n)+)|(.*))/g)) assert.doesNotMatch(one ?? more, /\$\{\{/, f);
  }
  const release = workflow('release.yml');
  assert.match(release, /edition:\n(?: {8}.*\n)*? {8}default: download\n/);
  assert.match(readFileSync(join(root, 'scripts/release/start.js'), 'utf8'), /edition=download/);
  assert.doesNotMatch(readFileSync(join(root, 'scripts/release/start.js'), 'utf8') + workflow('version.yml') + workflow('repeat.yml'), /edition=store/);
});

test('CI runs once for a commit, and only a newer commit of the same pull request ends a run', () => {
  const yml = workflow('ci.yml');
  const on = yml.match(/^on:\n((?: .*\n)+)/m)[1];
  assert.match(on, /^ {2}pull_request:/m);
  assert.doesNotMatch(on, /^ {2}push:/m);
  // A run for main or a tag has no pull request: its own id keeps it apart.
  assert.match(yml, /group: ci-\$\{\{ github\.event\.pull_request\.number \|\| github\.run_id \}\}\n {2}cancel-in-progress: true/);
});
