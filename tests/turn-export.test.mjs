import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exportConversation, exportTable, exportTurn, turnsFromExport } from '../lib/turn-export.ts';

const replies = JSON.parse(readFileSync(new URL('./fixtures/brain-replies.json', import.meta.url)));
const startedAt = Date.parse('2026-12-22T14:05:09.000Z');

function turn(question, reply, patch = {}, history = []) {
  const request = { messages: [...history, { role: 'user', content: question }] };
  return {
    localId: question,
    question,
    request,
    requestText: JSON.stringify(request),
    status: 'ok',
    httpStatus: 200,
    startedAt,
    finishedAt: startedAt + 6_400,
    latencyMs: 6_400,
    raw: replies[reply],
    requestId: `id-${reply}`,
    ...patch,
  };
}

const first = turn('where is the registrar', 'checked', { bulk: true, runId: 'r', chat: 1, expected: 'D-224', mustNot: 'Z-9999', mark: 'right' });
const second = turn('whats their number', 'proof_added', { bulk: true, runId: 'r', chat: 1, mark: 'wrong', note: 'said, "call"' }, [
  { role: 'user', content: 'where is the registrar' },
  { role: 'assistant', content: replies.checked.answer },
]);

test('an export says why each answer came out as it did, and keeps the reply as sent', () => {
  const exported = exportTurn(first);
  assert.equal(exported.sentAt, '2026-12-22T14:05:09.000Z');
  assert.equal(exported.why.code, 'checked');
  assert.deepEqual(exported.records, { found: 1, used: 1 });
  assert.deepEqual([exported.mark, exported.expected, exported.mustNot, exported.chat], ['right', 'D-224', 'Z-9999', 1]);
  assert.equal(exported.response, replies.checked);
  assert.equal(exported.sentWith, 'no history (first question of its chat in a bulk run)');
  assert.equal(exportTurn(second).sentWith, '2 earlier messages');
});

test('the conversation lists each message once, however many turns carry it', () => {
  const file = JSON.parse(exportConversation([first, second], new Date(startedAt), { run: 'r' }));
  assert.equal(file.run, 'r');
  assert.equal(file.messages.length, 3);
  assert.deepEqual(file.turns.map((item) => item.request.messages), [[0], [0, 1, 2]]);
});

test('a saved run opens again with its answers, chats, marks and notes', () => {
  const file = JSON.parse(exportConversation([first, second, turn('late', undefined, { status: 'pending', raw: undefined })]));
  let next = 0;
  const opened = turnsFromExport(file, () => `new-${(next += 1)}`);
  assert.deepEqual(opened.map((item) => [item.localId, item.status]), [['new-1', 'ok'], ['new-2', 'ok'], ['new-3', 'failed']]);
  const { localId, runId, ...kept } = first;
  assert.ok(localId && runId);
  for (const key of Object.keys(kept)) assert.deepEqual(opened[0][key], kept[key], key);
  assert.deepEqual(opened[1].request, second.request);
  assert.equal(opened[1].note, 'said, "call"');
});

test('a file that is not a run opens as nothing', () => {
  for (const bad of [null, [], {}, { turns: [] }, { messages: [], turns: [{ question: 'hi', request: { messages: [4] } }] }]) {
    assert.equal(turnsFromExport(bad, () => 'x'), null);
  }
});

test('the table has one line for each question, and no cell can run as a formula', () => {
  const table = exportTable([first, second, turn('=1+1', 'general')]);
  assert.match(table, /^question,mark,/);
  assert.match(table, /\n'=1\+1,/);
  assert.match(table, /"said, ""call"""/);
  assert.match(table, /Checked, proof added/);
});

test('a turn sent without older messages says how many were left out', () => {
  const late = turn('and now', 'checked');
  late.request = { messages: second.request.messages, omittedMessages: 56 };
  assert.equal(exportTurn(late).sentWith, '2 earlier messages (56 older not sent)');
});
