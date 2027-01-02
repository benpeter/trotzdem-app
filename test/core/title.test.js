import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayText, parseTaskLine } from '../../core/task.js';
import { setBody, setTitle, taskBody, taskTitle } from '../../core/title.js';

const GH = 'https://github.com/acme/web-app/pull/944';

test('a title is the text as the list shows it: no tags or dates, links by their label', () => {
  const lines = [
    '- [ ] Call Anna #now 📅 2026-12-18 ^tro-1',
    '- [ ] talk to #agenda/oskar about the budget #now',
    `- [ ] chase oskar to review [acme/web-app#944](${GH}) (open since 2026-10-31) #wf #p/hall`,
    '- [ ] [Re: \\[x\\] budget (PR \\#12)](message://%3Ca@x%3E) ➕ 2026-12-17',
    '- [ ] see [[Notes/Plan|the plan]] and [[Budget]] #next',
    '- [ ] (GH: #250) Build the shelf #later',
    '- [ ] #agenda/oskar ask about Q1',
  ];
  assert.deepEqual(lines.map(taskTitle), [
    'Call Anna',
    'talk to about the budget',
    'chase oskar to review acme/web-app#944 (open since 2026-10-31)',
    'Re: [x] budget (PR #12)',
    'see the plan and Budget',
    '(GH: ) Build the shelf',
    'ask about Q1',
  ]);
  for (const line of lines) assert.equal(taskTitle(line), displayText(parseTaskLine(line)));
});

test('a new title changes the text only: tags, dates and the block link stay where they are', () => {
  const line = '- [ ] Call Anna #now 📅 2026-12-18 ^tro-1';
  assert.equal(setTitle(line, 'Call Anna Smith'), '- [ ] Call Anna Smith #now 📅 2026-12-18 ^tro-1');
  assert.equal(setTitle(line, '  Call   Anna '), line);
  assert.equal(
    setTitle('- [ ] talk to #agenda/oskar about the budget #now', 'talk to about the budget today'),
    '- [ ] talk to #agenda/oskar about the budget today #now',
  );
  assert.equal(setTitle('- [ ] (GH: #250) Build the shelf #later', 'Build the shelf'), '- [ ] #250 Build the shelf #later');
  assert.equal(setTitle('- [ ] #now 📅 2026-12-18', 'Call Anna'), '- [ ] Call Anna #now 📅 2026-12-18');
});

test('links keep their target: around them, in their label, or a mail task whose subject is the link', () => {
  const pr = `- [ ] chase oskar to review [acme/web-app#944](${GH}) (open since 2026-10-31) #wf`;
  assert.equal(
    setTitle(pr, 'Chase oskar to review acme/web-app#944 (open since Oct 31)'),
    `- [ ] Chase oskar to review [acme/web-app#944](${GH}) (open since Oct 31) #wf`,
  );
  assert.equal(
    setTitle(pr, 'chase oskar to review acme/web-app#945 (open since 2026-10-31)'),
    `- [ ] chase oskar to review [acme/web-app#945](${GH}) (open since 2026-10-31) #wf`,
  );
  assert.equal(setTitle(pr, 'ping oskar again about acme/web-app#944'), `- [ ] ping oskar again about [acme/web-app#944](${GH}) #wf`);
  assert.equal(setTitle(pr, 'chase oskar (open since 2026-10-31)'), '- [ ] chase oskar (open since 2026-10-31) #wf');
  assert.equal(
    setTitle(`- [ ] review [acme/web-app#944](${GH}) #wf`, 'review acme/web-app#944 today'),
    `- [ ] review [acme/web-app#944](${GH}) today #wf`,
  );
  const mail = '- [ ] [Re: \\[x\\] budget](message://%3Ca@x%3E) ➕ 2026-12-17';
  assert.equal(setTitle(mail, 'Re: [x] budget for 2027'), '- [ ] [Re: \\[x\\] budget for 2027](message://%3Ca@x%3E) ➕ 2026-12-17');
  assert.equal(setTitle(mail, 'Answer Re: [x] budget'), '- [ ] [Answer Re: \\[x\\] budget](message://%3Ca@x%3E) ➕ 2026-12-17');
  assert.equal(setTitle(mail, 'Budget talk #12'), '- [ ] [Budget talk \\#12](message://%3Ca@x%3E) ➕ 2026-12-17');
  assert.equal(
    setTitle('- [ ] see [[Notes/Plan|the plan]] and [[Budget]] #next', 'see the new plan and Budget 2027'),
    '- [ ] see [[Notes/Plan|the new plan]] and [[Budget]] 2027 #next',
  );
});

test('editing a title that names its own pull request leaves only the reference as the link', () => {
  const at = 'https://github.com/acme/web-app/pull/944/files';
  const page = `- [ ] [\\[one\\] fix by Someone · Pull Request \\#944 · acme/web-app](${at}) #now ➕ 2026-12-17`;
  assert.equal(taskTitle(page), '[one] fix by Someone · Pull Request #944 · acme/web-app');
  assert.equal(setTitle(page, '[one] fix acme/web-app#944'), `- [ ] \\[one\\] fix [acme/web-app#944](${at}) #now ➕ 2026-12-17`);
  assert.equal(setTitle(page, 'acme/web-app#944 fix, then \\#5'), `- [ ] [acme/web-app#944](${at}) fix, then \\#5 #now ➕ 2026-12-17`);
  assert.equal(setTitle(page, '[one] fix'), `- [ ] [\\[one\\] fix](${at}) #now ➕ 2026-12-17`);
  assert.equal(setTitle(page, taskTitle(page)), page);
  // From there on it stays that way.
  const after = `- [ ] \\[one\\] fix \\#5 [acme/web-app#944](${at}) #now`;
  assert.equal(taskTitle(after), '[one] fix #5 acme/web-app#944');
  assert.equal(setTitle(after, '[one] fix #5 again acme/web-app#944'), `- [ ] \\[one\\] fix \\#5 again [acme/web-app#944](${at}) #now`);
  assert.equal(setTitle(after, '[one] fix #5'), '- [ ] \\[one\\] fix \\#5 #now');
});

test('the whole line after the checkbox can be read and replaced', () => {
  const line = '  - [ ] Call Anna #now 📅 2026-12-18 ^tro-1';
  assert.equal(taskBody(line), 'Call Anna #now 📅 2026-12-18 ^tro-1');
  assert.equal(setBody(line, ' Call Bob #next ⏫ '), '  - [ ] Call Bob #next ⏫');
});

test('a title with a line separator in it: the tags and dates after it stay', () => {
  const line = '- [ ] Aaa b\u2028c #now 📅 2027-01-09';
  assert.equal(taskTitle(line), 'Aaa b c');
  assert.equal(setTitle(line, 'Aaa b c more'), '- [ ] Aaa b\u2028c more #now 📅 2027-01-09');
});
