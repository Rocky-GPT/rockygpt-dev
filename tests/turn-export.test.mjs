import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { EARLIER_ANSWERS, EARLIER_MESSAGES } from '../lib/chat-request.ts';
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
  assert.equal(exported.sentWith, 'no history (first question of its chat in a bulk run)');
  assert.equal(exportTurn(second).sentWith, '2 earlier messages');
});

test('the conversation lists each message once, however many turns carry it', () => {
  const file = JSON.parse(exportConversation([first, second], new Date(startedAt)));
  assert.deepEqual([file.runs, file.questions, file.turns.map((item) => [item.number, item.run])], [['r'], 2, [[1, 'r'], [2, 'r']]]);
  assert.match(file.guide.notGraded, /"Checked" answer can still be wrong/);
  assert.equal(file.messages.length, 3);
  assert.deepEqual(file.turns.map((item) => item.request.messages), [[0], [0, 1, 2]]);
});

test('a saved run opens again with its answers, chats, marks and notes', () => {
  const file = JSON.parse(exportConversation([first, second, turn('late', undefined, { status: 'pending', raw: undefined })]));
  let next = 0;
  const opened = turnsFromExport(file, () => `new-${(next += 1)}`);
  assert.deepEqual(opened.map((item) => [item.localId, item.status]), [['new-1', 'ok'], ['new-2', 'ok'], ['new-3', 'failed']]);
  const { localId, ...kept } = first;
  assert.ok(localId);
  for (const key of Object.keys(kept)) assert.deepEqual(opened[0][key], kept[key], key);
  assert.deepEqual(opened[1].request, second.request);
  assert.equal(opened[1].note, 'said, "call"');
});

test('every kind of reply comes back from the file exactly as the Brain sent it', () => {
  const turns = Object.keys(replies).map((name) => turn(name, name, { bulk: true }));
  const text = exportConversation(turns);
  const opened = turnsFromExport(JSON.parse(text), () => 'x');
  opened.forEach((item, index) => assert.equal(JSON.stringify(item.raw), JSON.stringify(turns[index].raw), turns[index].question));
  assert.equal(exportConversation(opened, new Date(0)), exportConversation(turns, new Date(0)));
});

test('a search result is written once, and each lookup says which ones the answer used', () => {
  const file = JSON.parse(exportConversation([first, second, turn('again', 'checked')]));
  const [one, , again] = file.turns.map((item) => item.response.trace.tools[0].records[0]);
  assert.deepEqual([one.source, one.use], [again.source, 'shown']);
  assert.equal(new Set(file.sources.map((item) => JSON.stringify(item))).size, file.sources.length);
  assert.equal(file.sources[one.source].record.title, 'Registrar');
});

test('two copies of a result that differ at all are both kept', () => {
  const other = structuredClone(replies.checked);
  other.trace.tools[0].records[0].snippet += ' ';
  const turns = [first, turn('a small difference', undefined, { raw: other })];
  const file = JSON.parse(exportConversation(turns));
  assert.notEqual(file.turns[0].response.trace.tools[0].records[0].source, file.turns[1].response.trace.tools[0].records[0].source);
  assert.deepEqual(turnsFromExport(file, () => 'x').map((item) => item.raw), [replies.checked, other]);
});

test('a lookup that the file could not give back exactly stays as it was sent', () => {
  for (const change of [(tool) => { tool.output = tool.output.replace(': ', ':  '); }, (tool) => { tool.output = tool.output.slice(0, 40); }, (tool) => { tool.output = null; }]) {
    const raw = structuredClone(replies.checked);
    change(raw.trace.tools[0]);
    const file = JSON.parse(exportConversation([turn('q', undefined, { raw })]));
    assert.deepEqual(file.turns[0].response, raw);
    assert.deepEqual(file.sources, []);
    assert.deepEqual(turnsFromExport(file, () => 'x')[0].raw, raw);
  }
});

test('a file from before the guide still opens, and keeps the Brain that it names', () => {
  const brains = { headline: 'Same as live', test: { release: 'a' }, live: { release: 'a' } };
  const { number, run, answerStatus, ...old } = exportTurn(first);
  assert.ok(number && run && answerStatus);
  const file = { exportedAt: '', run: 'r', brains, messages: first.request.messages, turns: [{ ...old, brain: { release: null, model: null }, response: replies.checked }] };
  const [opened] = turnsFromExport(file, () => 'x');
  assert.deepEqual([opened.raw, opened.brains], [replies.checked, brains]);
  const again = JSON.parse(exportConversation([opened]));
  assert.deepEqual([again.brains, again.turns[0].brain.match], [[brains], 0]);
});

test('"partial" says whether the answer is whole or a part of it is missing', () => {
  const meaning = (change) => {
    const raw = structuredClone(replies.checked);
    raw.status = 'partial';
    raw.trace.check.warnings = ['Coverage is limited.'];
    change(raw.trace.check);
    return exportTurn(turn('q', undefined, { raw })).answerStatus.meaning;
  };
  assert.match(meaning(() => {}), /whole answer.*only because of the standard note/);
  assert.match(meaning((check) => { check.outcome = 'partial'; }), /A part is missing or hidden/);
  assert.match(meaning((check) => { check.summary_dropped = 'fact_without_proof'; }), /A part is missing or hidden/);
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

test('the list of older messages is not counted as messages of the chat', () => {
  const late = turn('and now', 'checked', {}, [
    { role: 'user', content: `${EARLIER_MESSAGES}\n- hi\n- I am Sam` }, { role: 'assistant', content: EARLIER_ANSWERS },
    ...second.request.messages.slice(0, 2),
  ]);
  late.request.omittedMessages = 3;
  assert.equal(exportTurn(late).sentWith, '2 earlier messages, and 2 older of the student as a short list (3 older not sent)');
});
