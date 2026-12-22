import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { firstStep, readStory, storySteps } from '../lib/answer-story.ts';

// Replies of the real v4 Brain code, with made-up campus data and a scripted AI, so a change to the
// Brain's trace that this page can't read shows up here once the file is made again.
const replies = JSON.parse(readFileSync(new URL('./fixtures/brain-replies.json', import.meta.url)));
const story = (name) => readStory({ raw: replies[name] });
const steps = (name) => storySteps(story(name));

test('each way an answer can come out has its own reason', () => {
  const codes = Object.fromEntries(Object.keys(replies).map((name) => [name, story(name).why.code]));
  assert.deepEqual(codes, {
    checked: 'checked',
    proof_added: 'proof_added',
    hard: 'sentence_dropped',
    found_nothing: 'found_nothing',
    general: 'general',
    refused: 'refused_plain_text',
    danger_ai: 'danger_ai',
    danger_code: 'danger_code',
    danger_earlier: 'danger_earlier',
    link_field: 'refused_nothing_printable',
    danger_first: 'checked',
    closed_day: 'checked',
    asks_back: 'asks_back',
  });
});

test('a refusal says in its label what was wrong with the reply', () => {
  assert.equal(story('refused').why.label, 'Refused: plain text');
  const { trace, ...rest } = replies.refused;
  const odd = readStory({ raw: { ...rest, trace: { ...trace, check: { ...trace.check, rejected_reason: 'something_new' } } } });
  assert.deepEqual([odd.why.label, odd.why.text], ['Refused by the checker', 'The Brain’s reason: something new.']);
});

test('a right answer says which record it used and what proof was added', () => {
  const { rounds, found, used, usd, aiCalls, why } = story('proof_added');
  assert.deepEqual([found, used, aiCalls], [1, 1, 2]);
  assert.ok(usd > 0);
  const [record] = rounds[0].lookups[0].records;
  assert.deepEqual([record.ref, record.title, record.use], ['e1', 'Registrar', 'shown']);
  assert.ok(record.links.some((link) => link.includes('Academic Building D')));
  // The Brain also lists the number's three parts; only the whole number is worth reading.
  assert.match(why.text, /\(\(201\) 684-7695\)/);
});

test('a hard answer keeps every round, and names each thing that may have gone wrong', () => {
  const { rounds, suspects } = story('hard');
  assert.deepEqual(rounds.map((round) => round.lookups.length), [3, 2]);
  assert.deepEqual(rounds[0].lookups.map((lookup) => lookup.pipe), ['documents', 'facts', 'documents']);
  assert.equal(rounds[1].lookups[1].status, 'error');
  assert.equal(suspects.length, 4);
  assert.match(suspects[0], /Unsupported schedule domain/);
  assert.match(suspects[1], /march 3/);
  assert.match(suspects[2], /medical leave of absence” found nothing/);
});

test('hours for one day look different from the hours of a usual week, also under an empty menu', () => {
  const [menu, hours] = story('closed_day').rounds[0].lookups;
  assert.equal(menu.records[0].kind, 'dining hours for that day');
  assert.equal(hours.records[0].kind, 'dining hours in a usual week');
});

test('a small thing that often does no harm is told, but does not ask for a look', () => {
  assert.equal(story('hard').serious, true);
  assert.equal(story('checked').serious, false);
  const cut = structuredClone(replies.checked);
  cut.trace.tools[0].truncated = true;
  const { serious, suspects } = readStory({ raw: cut });
  assert.deepEqual([serious, suspects.length], [false, 1]);
  assert.match(story('link_field').suspects[0], /holds a link/);
});

test('a whole answer with a fixed note under it is not shown as trouble', () => {
  assert.equal(replies.closed_day.status, 'partial');
  const answer = steps('closed_day').at(-1);
  assert.equal(answer.state, 'done');
  assert.match(answer.text, /because of the note under it: “Coverage is limited/);
  assert.equal(steps('hard').at(-1).state, 'warning');
});

test('the first step to open is the one that failed', () => {
  const refused = steps('refused');
  assert.equal(refused[firstStep(refused)].id, 'check');
  assert.equal(refused.at(-1).state, 'failed');
  const good = steps('checked');
  assert.equal(good[firstStep(good)].id, 'check');
  assert.ok(good.every((step) => step.state === 'done'));
});

test('danger: by the phrase list no AI was called, and a joke with a question is a possible false alarm', () => {
  assert.deepEqual(steps('danger_code').map((step) => step.id), ['question', 'answer']);
  assert.equal(steps('danger_ai').find((step) => step.id === 'check').title, 'Danger found by the AI');
  assert.match(story('danger_first').suspects[0], /false alarm/);
  assert.equal(steps('danger_earlier')[0].subtitle, 'Danger words in an earlier message');
});

test('nothing is made up for a Brain that sends less', () => {
  const live = readStory({ raw: { ...replies.checked, trace: undefined } });
  assert.deepEqual([live.detail, live.why.code, live.rounds.length], ['none', 'unknown', 0]);
  // v4 before 2026-12-22 sent only its calls.
  const old = readStory({ raw: { status: 'answered', trace: { path: 'agent', tools: [{ tool: 'lookup_entity', args: '{"query":"Registrar"}' }] } } });
  assert.deepEqual([old.detail, old.why.code, old.rounds[0].lookups[0].status], ['calls', 'unknown', 'unknown']);
  assert.equal(storySteps(old).find((step) => step.id === 'check').subtitle, 'Not sent');
});

test('a question that got no reply says why', () => {
  const failed = readStory({ raw: { error: 'x', upstreamResponse: { detail: 'Rate limit exceeded' } }, failure: 'HTTP 429 — Rate limit exceeded' });
  assert.deepEqual([failed.why.code, failed.why.text], ['no_answer', 'HTTP 429 — Rate limit exceeded']);
});
