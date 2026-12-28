import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EARLIER_ANSWERS,
  EARLIER_MESSAGES,
  FAILED_TURN_MESSAGE,
  HISTORY_BYTES,
  HISTORY_CHARACTERS,
  HISTORY_MESSAGES,
  OLD_ANSWER_CHARACTERS,
  OLD_MESSAGE_CHARACTERS,
  buildChatRequest as body,
  refusesOmittedMessages,
  withoutOmittedMessages,
} from '../lib/chat-request.ts';
import { conversationHistory, historyOf, turnOutcome } from '../components/ask/types.ts';

const exchanges = (count, question = (i) => `Question ${i}`, answer = (i) => `Answer ${i}`) =>
  Array.from({ length: count }, (_, i) => [
    { role: 'user', content: question(i) },
    { role: 'assistant', content: answer(i) },
  ]).flat();

test('a 30-turn conversation travels whole: Q29 still carries Q4-Q6 (09-29)', () => {
  // The old 40-message window sent only Q10-Q28 with Q29 at 5,229 characters.
  const history = exchanges(28);
  const sent = body(history, 'What did you tell me the first shuttle was?');
  assert.equal(sent.messages.length, 57);
  assert.deepEqual(sent.messages.slice(0, 56), history);
  assert.equal('omittedMessages' in sent, false, 'an older Brain rejects unknown keys');
});

const inTurns = (messages) => messages.every((message, i) => message.role === (i % 2 ? 'assistant' : 'user'));
const characters = (messages) => messages.reduce((sum, message) => sum + message.content.length, 0);

test('past 1,000 messages the oldest questions become a list, and the Brain is told how many answers are missing', () => {
  const history = exchanges(505);
  const sent = body(history, 'And now?');
  assert.equal(sent.messages.length, HISTORY_MESSAGES - 1, 'the list takes two places, and a chat opens with a question');
  assert.ok(inTurns(sent.messages));
  assert.equal(sent.messages.at(-1).content, 'And now?');
  assert.equal(
    sent.messages[0].content,
    [EARLIER_MESSAGES, ...Array.from({ length: 7 }, (_, i) => `- Question ${i}`)].join('\n')
  );
  assert.equal(sent.messages[1].content, EARLIER_ANSWERS);
  assert.deepEqual(sent.messages.slice(2, -1), history.slice(14));
  assert.equal(sent.omittedMessages, 7);
});

test('the two newest answers keep their quotes, an older one only its own words, as on the student site', () => {
  const quoted = (i) => `Answer ${i}.\n\n[Page ${i} || Ramapo College](https://www.ramapo.edu/p${i}/)  \n${'quote '.repeat(300)}`;
  const sent = body(exchanges(3, undefined, quoted), 'Go on');
  assert.equal(sent.messages[1].content, 'Answer 0.\n[quotes from Page 0 not sent again]');
  assert.equal(sent.messages[3].content, quoted(1));
  assert.equal(sent.messages[5].content, quoted(2));
  assert.equal('omittedMessages' in sent, false);
});

test('a long answer is clipped by its age and says so, and the latest answer goes whole', () => {
  const long = 'x'.repeat(5_000);
  const sent = body(exchanges(3, () => 'Tell me more', () => long), 'Go on');
  assert.equal(sent.messages[1].content.length, OLD_ANSWER_CHARACTERS);
  assert.equal(sent.messages[3].content.length, OLD_MESSAGE_CHARACTERS);
  for (const i of [1, 3]) assert.match(sent.messages[i].content, /rest of this earlier answer not sent\]$/);
  assert.equal(sent.messages[5].content, long);
  assert.equal('omittedMessages' in sent, false);
});

test('past the character budget the oldest exchanges go, and their questions stay', () => {
  const history = exchanges(300, (i) => `Tell me more about ${i} ${'y'.repeat(400)}`, () => 'x'.repeat(5_000));
  const sent = body(history, 'Go on');
  assert.ok(characters(sent.messages) <= HISTORY_CHARACTERS);
  assert.ok(inTurns(sent.messages));
  const text = sent.messages.map((message) => message.content).join('\n');
  for (let i = 0; i < 300; i += 1) assert.ok(text.includes(`Tell me more about ${i} y`), `question ${i}`);
  // The Brain takes no message over 16,000 characters, so the list comes in several.
  assert.ok(sent.messages.filter((message) => message.content.startsWith(EARLIER_MESSAGES)).length > 1);
  assert.ok(sent.messages.every((message) => message.content.length <= 16_000));
  assert.equal(sent.omittedMessages, 300 - sent.messages.filter((message) => message.content.startsWith('x')).length);
});

test('multibyte history stays under the byte cap the character budget misses (C03)', () => {
  // Three bytes for each character, so 100,000 characters are far above the 100,000 bytes of English.
  const history = exchanges(
    90,
    () => '校'.repeat(500),
    () => '园'.repeat(4_000)
  );
  const sent = body(history, '还有吗？请说');
  const size = new TextEncoder().encode(JSON.stringify(sent)).length;
  assert.ok(size <= HISTORY_BYTES, `${size} bytes`);
  assert.ok(sent.omittedMessages > 0);
  assert.equal(sent.messages[0].role, 'user');
});

test('a question that leaves no room keeps the start of the one before it, and nothing at all goes when it must', () => {
  const history = [
    { role: 'user', content: 'q'.repeat(3_000) },
    { role: 'assistant', content: 'short' },
  ];
  // Room for the last answer but not its question: the answer goes, and the question is shortened.
  const next = 'n'.repeat(HISTORY_CHARACTERS - 1_000);
  const sent = body(history, next);
  assert.deepEqual(sent.messages.map((message) => message.role), ['user', 'assistant', 'user']);
  assert.equal(sent.messages[0].content, `${EARLIER_MESSAGES}\n- ${'q'.repeat(299)}…`);
  assert.equal(sent.omittedMessages, 1);
  const whole = 'n'.repeat(HISTORY_CHARACTERS);
  assert.deepEqual(body(history, whole), { messages: [{ role: 'user', content: whole }], omittedMessages: 2 });
});

test('the outcome is the Brain status, not the HTTP code (09-29)', () => {
  assert.equal(turnOutcome(200, { status: 'answered' }), 'ok');
  assert.equal(turnOutcome(200, { status: 'partial' }), 'ok');
  assert.equal(turnOutcome(200, { status: 'clarification' }), 'ok');
  assert.equal(turnOutcome(200, { status: 'unavailable' }), 'declined');
  assert.equal(turnOutcome(200, undefined), 'ok');
  assert.equal(turnOutcome(429, { status: 'unavailable' }), 'failed');
  assert.equal(turnOutcome(0, undefined), 'failed');
});

test('an older Brain refusing omittedMessages gets the request again without it', () => {
  // FastAPI's own 422 body for an extra field, as a Brain released before 09-29 sends it.
  const refusal = JSON.stringify({
    detail: [{ type: 'extra_forbidden', loc: ['body', 'omittedMessages'], msg: 'Extra inputs are not permitted' }],
  });
  assert.equal(refusesOmittedMessages(refusal), true);
  const body = JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }], omittedMessages: 4 });
  assert.deepEqual(JSON.parse(withoutOmittedMessages(body)), { messages: [{ role: 'user', content: 'Hi' }] });
  // Any other 422 is the Brain's real answer, and a body without the field has nothing to drop.
  const other = JSON.stringify({ detail: [{ type: 'value_error', loc: ['body', 'messages'] }] });
  assert.equal(refusesOmittedMessages(other), false);
  assert.equal(refusesOmittedMessages('not json'), false);
  assert.equal(withoutOmittedMessages(JSON.stringify({ messages: [] })), null);
});

// A turn as the workbench keeps it, with just what history reads.
const turn = (question, status, raw, httpStatus = 200) => ({ question, status, raw, httpStatus });

test('a turn the Brain answered adds its question and its answer', () => {
  const answered = turn('nvm', 'ok', { answer: 'Which one?', status: 'clarification' });
  assert.deepEqual(historyOf(answered), [
    { role: 'user', content: 'nvm' },
    { role: 'assistant', content: 'Which one?' },
  ]);
});

test('a turn that failed keeps its question and says that no answer came, as on the student site', () => {
  const kept = historyOf(turn('Where is Financial Aid?', 'failed', { answer: 'half' }, 500));
  assert.deepEqual(body(kept, 'and now?').messages.map((message) => message.content), [
    'Where is Financial Aid?',
    FAILED_TURN_MESSAGE,
    'and now?',
  ]);
  // The Brain takes only a chat whose question and answer take turns.
  assert.deepEqual(body(kept, 'and now?').messages.map((message) => message.role), ['user', 'assistant', 'user']);
  assert.deepEqual(historyOf(turn('Hi', 'pending', undefined, undefined)), []);
});

test("a typed conversation never replays the bulk runner's turns", () => {
  const turns = [{ ...turn('Bulk one', 'ok', { answer: 'A' }), bulk: true }, turn('Typed one', 'ok', { answer: ' B ' })];
  assert.deepEqual(conversationHistory(turns), [
    { role: 'user', content: 'Typed one' },
    { role: 'assistant', content: 'B' },
  ]);
});
