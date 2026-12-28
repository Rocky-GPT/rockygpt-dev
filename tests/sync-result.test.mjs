import assert from 'node:assert/strict';
import test from 'node:test';
import { readSync, syncText } from '../lib/sync-result.ts';

const checked = 'Checked 2 runs against 11 patterns and 3 known values: ';

test('a push that sent everything is the only good one', () => {
  assert.deepEqual(syncText(readSync(0, `${checked}0 held back.\nSent 1, received 0.\n`, ''), ['a']), { good: true, text: 'Saved to GitHub: a.' });
  assert.equal(syncText({ state: 'off', held: [] }, ['a']).good, false);
});

test('a run that was held back is named, and another one that was sent is not blamed for it', () => {
  const result = readSync(1, `NOT PUSHED b - 2 questions.json: bearer token x1\n${checked}1 held back.\nSent 1, received 0.\n`, '');
  assert.deepEqual(result, { state: 'pushed', held: ['b - 2 questions'] });
  assert.equal(syncText(result, ['a']).good, true);
  assert.match(syncText(result, ['a', 'b - 2 questions']).text, /key or password: b - 2 questions\./);
});

test('a failed push says why', () => {
  const git = readSync(2, `NOT PUSHED b.json: bearer token x1\n`, 'Git could not finish: fatal: no network\nPlease make sure that you are online\nand try again.\n');
  assert.equal(git.state, 'failed');
  assert.match(syncText(git, ['a']).text, /not on GitHub\. .*The reason: fatal: no network$/);
  assert.match(readSync(null, '', '').problem, /too long/);
  assert.equal(readSync(1, '', 'Traceback\nValueError: x').state, 'failed');
});
