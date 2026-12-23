// semantic-release with .releaserc.json, on repositories made up here: which version follows from which commits. Each has
// an origin of its own on this disk, so tags are pushed for real and nowhere else. Needs the Node of package.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SKIP_RELEASE_RE, saysBreaking } from './changes.js';

const here = import.meta.dirname;
// Nothing of GitHub's, so semantic-release takes the branch from git.
const env = { PATH: `${dirname(process.execPath)}:${process.env.PATH}`, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Priya', GIT_AUTHOR_EMAIL: 'priya@example.com', GIT_COMMITTER_NAME: 'Priya', GIT_COMMITTER_EMAIL: 'priya@example.com' };

function repo(t, ...commits) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'release-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', join(dir, 'work'), ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(dir, 'origin.git')], { env });
  execFileSync('git', ['clone', '-q', join(dir, 'origin.git'), join(dir, 'work')], { env, stdio: 'ignore' });
  const r = {
    git,
    commit: (...messages) => { for (const m of messages) git('commit', '-q', '--allow-empty', '-m', m); git('push', '-q', 'origin', 'HEAD:main'); },
    // Tags at the origin, and which commit each is on.
    tags: () => git('ls-remote', '--tags', 'origin').split('\n').filter(Boolean).map((l) => l.split('refs/tags/')[1]),
    // What semantic-release says comes next, or null.
    run: (...args) => {
      const { stdout, stderr, status } = spawnSync(process.execPath, [join(here, 'node_modules/semantic-release/bin/semantic-release.js'), '--no-ci', ...args], { cwd: join(dir, 'work'), env, encoding: 'utf8' });
      assert.equal(status, 0, stdout + stderr);
      return { next: stdout.match(/next release version is (\S+)/)?.[1] ?? null, out: stdout };
    },
  };
  git('checkout', '-q', '-B', 'main');
  copyFileSync(join(here, '../../.releaserc.json'), join(dir, 'work/.releaserc.json'));
  git('add', '.');
  git('commit', '-q', '-m', 'chore: start');
  git('tag', 'v1.2.0');
  git('push', '-q', '--tags', 'origin', 'HEAD:main');
  if (commits.length) r.commit(...commits);
  return r;
}

for (const [commits, next] of [
  [['fix: GitHub is asked less often while you are away (#12)'], '1.2.1'],
  [['perf: the list opens faster (#12)'], '1.2.1'],
  [['fix(github): the token is kept'], '1.2.1'],
  [['feat: every link of a task by keyboard (#13)'], '1.3.0'],
  [['fix: one', 'feat: two', 'docs: three'], '1.3.0'],
  [['feat!: the notes move'], '2.0.0'],
  [['fix(core)!: another format'], '2.0.0'],
  [['fix: one\n\nBREAKING CHANGE: the notes move'], '2.0.0'],
  ...['docs', 'test', 'ci', 'chore', 'refactor', 'style', 'build', 'chore(deps)', 'ci(fix)'].map((x) => [[`${x}: nothing for the reader`], null]),
  [['Merge branch links', 'Update README.md', 'Fixed something'], null],
  [['fix: not this one [skip release]'], null],
  [[], null],
]) {
  test(`${JSON.stringify(commits)} after 1.2.0 → ${next ?? 'no release'}`, (t) => {
    const r = repo(t, ...commits);
    assert.equal(r.run('--dry-run').next, next);
    assert.deepEqual(r.tags(), ['v1.2.0'], 'a dry run tags nothing');
  });
}

// The check of pull requests and the notes read these words themselves; here is what semantic-release takes them for.
for (const body of ['BREAKING CHANGE: x', 'Breaking change: x', 'BREAKING-CHANGE: x', '* BREAKING CHANGE: x', '- BREAKING CHANGE: x', 'Breaking changes are none', 'BREAKING CHANGE', 'No BREAKING CHANGE: x', 'It has [skip  release] in it', '[Release Skip]', '[skip ci]']) {
  test(`in a description: ${body}`, (t) => {
    const next = SKIP_RELEASE_RE.test(body) ? null : saysBreaking(`Why.\n\n${body}`) ? '2.0.0' : '1.2.1';
    assert.equal(repo(t, `fix: one (#12)\n\nWhy.\n\n${body}\n`).run('--dry-run').next, next);
  });
}

test('the template of a pull request in the commit changes nothing', (t) => {
  assert.equal(repo(t, `fix: one (#12)\n\n${readFileSync(join(here, '../../.github/pull_request_template.md'), 'utf8').replace(/- \n$/, '- One\n')}`).run('--dry-run').next, '1.2.1');
});

test('the tag goes to the commit, once: repeating the run releases nothing, and nothing is committed', (t) => {
  const r = repo(t, 'fix: one');
  const head = r.git('rev-parse', 'HEAD');
  assert.equal(r.run().next, '1.2.1');
  assert.deepEqual(r.tags(), ['v1.2.0', 'v1.2.1']);
  assert.equal(r.git('rev-parse', 'v1.2.1^{commit}'), head);
  assert.equal(r.run().next, null);
  assert.deepEqual(r.tags(), ['v1.2.0', 'v1.2.1']);
  assert.equal(r.git('ls-remote', 'origin', 'main').split('\t')[0], head);
  r.commit('docs: how');
  assert.equal(r.run().next, null);
  r.commit('feat: two');
  assert.equal(r.run().next, '1.3.0');
});

test('two merges close together: the older run leaves it to the newer one, which releases both', (t) => {
  const r = repo(t, 'fix: one');
  const older = r.git('rev-parse', 'HEAD');
  r.commit('feat: two');
  r.git('reset', '-q', '--hard', older);
  const { next, out } = r.run();
  assert.equal(next, null);
  assert.match(out, /behind the remote one/);
  assert.deepEqual(r.tags(), ['v1.2.0']);
  r.git('pull', '-q', 'origin', 'main');
  assert.equal(r.run().next, '1.3.0');
});

test('a tag by hand counts, a rehearsal does not', (t) => {
  const r = repo(t, 'feat: one');
  r.git('tag', 'v1.3.0-rc1');
  r.git('push', '-q', '--tags', 'origin');
  assert.equal(r.run('--dry-run').next, '1.3.0');
  r.git('tag', 'v1.4.0');
  r.git('push', '-q', '--tags', 'origin');
  assert.equal(r.run('--dry-run').next, null);
  r.commit('fix: two');
  assert.equal(r.run('--dry-run').next, '1.4.1');
});
