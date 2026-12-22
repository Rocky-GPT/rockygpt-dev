import assert from 'node:assert/strict';
import test from 'node:test';
import { inReadingOrder, listFilters, matchesFilter, remembered, runsWithChats } from '../lib/answer-list.ts';
import { chatsFrom, isRunName, pause, runName, runPool } from '../lib/bulk-run.ts';

const words = (chats) => chats.map((chat) => chat.map((item) => item.question));

test('one line is one question, and --- starts a new chat', () => {
  const text = 'where is the registrar\n\nwhat room is it in\n---\n# a comment\nfood rn\nwhich one is closest\n-----\n';
  assert.deepEqual(words(chatsFrom(text, true)), [
    ['where is the registrar', 'what room is it in'],
    ['food rn', 'which one is closest'],
  ]);
  assert.deepEqual(words(chatsFrom(text, false)), [['where is the registrar'], ['what room is it in'], ['food rn'], ['which one is closest']]);
  assert.deepEqual(chatsFrom(' \n---\n', true), []);
});

test('a question from a set keeps what a good reply says', () => {
  const known = new Map([['food rn', { question: 'food rn', expected: 'Open places now', mustNot: 'Closed places' }]]);
  assert.deepEqual(chatsFrom('food rn\nhi', false, known), [[known.get('food rn')], [{ question: 'hi' }]]);
});

test('chats run side by side up to the limit, and a stop starts no new one', async () => {
  const stop = new AbortController();
  let now = 0;
  let most = 0;
  const started = [];
  await runPool([1, 2, 3, 4, 5, 6], 2, stop.signal, async (item) => {
    started.push(item);
    most = Math.max(most, (now += 1));
    await pause(1);
    now -= 1;
    if (item === 3) stop.abort();
  });
  assert.equal(most, 2);
  assert.ok(started.length < 6 && started.includes(3), String(started));
});

test('a run name is safe as a file name', () => {
  const name = runName(new Date('2026-12-22T14:05:09.123Z'), 'Fresh practice / 3 ../..');
  assert.equal(name, '2026-12-22T14-05-09-fresh-practice-3');
  assert.ok(isRunName(name));
  assert.ok(isRunName(runName(new Date(), '???')));
  for (const bad of ['../secrets', '2026-12-22T14-05-09-a/b', '2026-12-22T14-05-09-a.json', '', null]) assert.ok(!isRunName(bad));
});

const turn = (localId, patch = {}) => ({ localId, question: localId, status: 'ok', request: { messages: [{ role: 'user', content: localId }] }, ...patch });

test('answers of chats that ran side by side are read chat by chat', () => {
  const run = (id, chat) => turn(id, { runId: 'r', chat });
  const mixed = [turn('typed'), run('a1', 1), run('b1', 2), run('b2', 2), run('a2', 1), turn('later')];
  assert.deepEqual(inReadingOrder(mixed).map((item) => item.localId), ['typed', 'a1', 'a2', 'b1', 'b2', 'later']);
  assert.deepEqual([...runsWithChats(mixed)], ['r']);
  assert.equal(runsWithChats([run('a1', 1), run('b1', 2)]).size, 0);
});

test('the filters count every reason, and a mark takes an answer off the "worth a look" list', () => {
  const broken = turn('x', { status: 'failed', failure: 'HTTP 500' });
  const waiting = turn('w', { status: 'pending' });
  const ids = (turns) => Object.fromEntries(listFilters(turns).map((item) => [item.id, item.count]));
  assert.deepEqual(ids([broken, waiting]), { all: 2, look: 1, 'why:No answer came back': 1 });
  const marked = { ...broken, mark: 'wrong' };
  assert.deepEqual(ids([marked, waiting]), { all: 2, wrong: 1, 'why:No answer came back': 1 });
  assert.ok(matchesFilter(marked, 'wrong') && !matchesFilter(marked, 'right') && !matchesFilter(waiting, 'unmarked'));
});

test('an answer says how much of its chat the Brain was given', () => {
  assert.equal(remembered(turn('first')), 0);
  assert.equal(remembered(turn('third', { request: { messages: [1, 2, 3, 4, 5] } })), 4);
});
