import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { aiTurn, exportForAi } from '../lib/ai-export.ts';
import { EARLIER_ANSWERS, EARLIER_MESSAGES } from '../lib/chat-request.ts';

const replies = JSON.parse(readFileSync(new URL('./fixtures/brain-replies.json', import.meta.url)));

function turn(question, raw, patch = {}, history = []) {
  const request = { messages: [...history, { role: 'user', content: question }] };
  return { localId: question, question, request, requestText: JSON.stringify(request), status: 'ok', httpStatus: 200, startedAt: 0, latencyMs: 6_400, raw, ...patch };
}

test('an answer reads as a path: the question, the lookups, the draft, the checker, the answer', () => {
  const text = aiTurn(turn('where is the registrar', replies.checked), 1);
  const order = ['### Start: the question', 'Looked up the office "Registrar"', 'Used in the answer: Registrar', '### Step 3: The AI’s reply', '### Step 4: Checker', '### End: what the student saw', '> The Registrar is in D-224.'];
  const places = order.map((part) => text.indexOf(part));
  assert.ok(places.every((place) => place >= 0), JSON.stringify(places));
  assert.deepEqual(places, [...places].sort((a, b) => a - b));
});

test('every kind of reply makes a file with its whole answer, and says when there is none', () => {
  for (const [name, raw] of Object.entries(replies)) {
    const text = aiTurn(turn('q', raw), 1);
    const answer = (raw.upstreamResponse ?? raw).answer;
    if (answer) assert.ok(text.replace(/^> ?/gm, '').includes(answer.trim()), name);
  }
  assert.match(aiTurn(turn('q', undefined, { status: 'failed', failure: 'It was stopped.' }), 1), /No answer\. It was stopped\./);
});

test('a second try shows the draft that was held back, and why', () => {
  const summary = '$12,300 − $4,000 = $8,300 remaining.';
  const raw = structuredClone(replies.checked);
  raw.trace.repair = { told: 'no selected item says $8300', error: null, replies: [JSON.stringify({ summary, items: [] }), raw.trace.selection] };
  const text = aiTurn(turn('now without the loan', raw), 1);
  assert.ok(text.includes(`> ${summary}`));
  assert.ok(text.includes('The checker held it back and told the AI: "no selected item says $8300"'));
});

test('a number is traced to a source, to the student, or to neither', () => {
  const raw = structuredClone(replies.checked);
  const used = raw.trace.tools[0].records.find((item) => item.ref === raw.trace.check.items[0].ref);
  used.snippet = 'The form takes 5–7 days.';
  raw.trace.tools[0].output = '';
  raw.trace.check.summary = 'It takes 5-7 days, and $12,300 − $4,000 = $8,300.';
  const text = aiTurn(turn('my bill is $12,300 and my grant is $4,000', raw), 1);
  assert.match(text, /- 5-7 days: used source: Registrar/);
  assert.match(text, /- \$12,300: the student’s own messages/);
  assert.match(text, /- \$8,300: not word for word/);
});

test('the memory line does not count the summary of older messages as messages', () => {
  const history = [
    { role: 'user', content: `${EARLIER_MESSAGES}\n- hi\n- I am Sam` }, { role: 'assistant', content: EARLIER_ANSWERS },
    { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' },
  ];
  const late = turn('c', replies.checked, {}, history);
  late.request.omittedMessages = 2;
  assert.match(aiTurn(late, 9), /The last 2 messages, and 2 older student messages as a short list\. 2 other older messages not sent at all\./);
});

test('the file explains the badge and lists every question with its number', () => {
  const text = exportForAi([turn('one', replies.checked, { runId: 'r1' }), turn('two', replies.general, { runId: 'r1' })], new Date(0));
  assert.match(text, /not a grade/);
  assert.match(text, /- Run: r1/);
  assert.deepEqual(text.match(/^## \d+\. .*/gm), ['## 1. one', '## 2. two']);
});
