import assert from 'node:assert/strict';
import test from 'node:test';
import { compareWithLive, readReport } from '../lib/live-match.ts';

const now = { release_version: 'r2', code_version: 'c2', settings_version: 's2', query_embeddings: true };
const match = (test, live) => compareWithLive(readReport(test), readReport(live));

test('the same only when code, settings, data and search are all the same', () => {
  assert.equal(match(now, now).state, 'same');
  const other = match({ ...now, release_version: 'r1', query_embeddings: false }, now);
  assert.equal(other.state, 'different');
  assert.equal(other.headline, 'Not the same as live: campus data, search by meaning');
});

test('a Brain that does not report its code is unknown, never the same', () => {
  const { code_version, settings_version, ...old } = now;
  assert.ok(code_version && settings_version);
  const unknown = match(now, old);
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.headline, 'Can’t tell if it matches live: code, settings');
  assert.match(unknown.lines[0].text, /live Brain is older/);
});

test('a Brain that can’t be read is unknown and says why', () => {
  const down = compareWithLive(readReport(now), { problem: 'The Brain is not reachable.' });
  assert.deepEqual([down.state, down.lines[0].text], ['unknown', 'The Brain is not reachable.']);
});

test('the dining filter is compared too, and a Brain without one shows the menus', () => {
  const on = { ...now, dining_filter: true };
  const lineOf = (...reports) => match(...reports).lines.find((line) => line.label === 'Dining filter').text;
  assert.equal(match(now, on).headline, 'Not the same as live: dining filter');
  assert.match(lineOf(now, on), /^Test: off\. Live: on\./);
  assert.match(lineOf(on, on), /^On in both: no menus/);
  assert.match(lineOf(now, { ...now, dining_filter: false }), /^Off in both/);
});
