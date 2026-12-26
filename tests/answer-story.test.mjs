import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { firstStep, readStory, recordNames, storySteps } from '../lib/answer-story.ts';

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
    danger_help: 'checked',
    danger_help_next: 'proof_added',
    danger_goes_on: 'danger_goes_on',
    danger_refused: 'refused_plain_text',
    plain_text: 'checked_plain_text',
    link_field: 'records_only',
    danger_first: 'checked',
    closed_day: 'checked',
    asks_back: 'asks_back',
    asked_again: 'checked',
    denied: 'checked',
    closest: 'partial',
    cant_see: 'declined_private',
    second_try: 'checked',
    second_try_same: 'sentence_dropped',
    second_try_lookup: 'checked',
    other_language: 'checked',
    own_words: 'about_me',
    sentence_kept: 'sentence_cut',
    advice_lost: 'checked',
    names_picked: 'checked',
    names_unused: 'picked_nothing',
  });
});

test('a refusal says in its label what was wrong with the reply', () => {
  assert.equal(story('refused').why.label, 'Refused: plain text');
  assert.match(story('refused').why.text, /Not proven: D-999\. The AI’s second try did not show more/);
  const { trace, ...rest } = replies.refused;
  const odd = readStory({ raw: { ...rest, trace: { ...trace, check: { ...trace.check, rejected_reason: 'something_new' } } } });
  assert.deepEqual([odd.why.label, odd.why.text], ['Refused by the checker', 'The Brain’s reason: something new. Not proven: D-999. The AI’s second try did not show more, so this is about the first one.']);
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

test('a proof counts as one record, also when the lookups brought back many parts of its page', () => {
  const many = structuredClone(replies.checked);
  const page = { kind: 'sections', title: 'Payment Options', url: 'https://www.ramapo.edu/pay/', links: [], warning: '', usable: true };
  const part = (ref, snippet) => ({ ...page, ref, heading: ref, snippet });
  many.trace.tools[0].records.push(part('e7', 'A $350 deposit.'), part('e8', 'A $35.00 late fee.'), part('e9', 'The $35 fee again.'));
  many.trace.check.proofs = [{ title: page.title, url: page.url, facts: ['$35'] }];
  const uses = (raw) => Object.fromEntries(readStory({ raw }).rounds[0].lookups[0].records.map((item) => [item.ref, item.use]));
  assert.deepEqual(uses(many), { e1: 'shown', e7: 'unused', e8: 'proof', e9: 'unused' });
  assert.equal(readStory({ raw: many }).used, 2);
  // The trace cuts long texts, so the fact can be out of sight. It is still one record.
  many.trace.check.proofs[0].facts = ['$99'];
  assert.deepEqual(uses(many), { e1: 'shown', e7: 'proof', e8: 'unused', e9: 'unused' });
  // A newer Brain names the record itself.
  many.trace.check.proofs[0].ref = 'e9';
  assert.deepEqual(uses(many), { e1: 'shown', e7: 'unused', e8: 'unused', e9: 'proof' });
});

test('a general answer says when the code took out its web links', () => {
  assert.doesNotMatch(story('general').why.text, /web link/);
  const linked = structuredClone(replies.general);
  linked.trace.selection += ' See https://eggs.example/how and [this](https://www.eggs.example/more).';
  assert.match(readStory({ raw: linked }).why.text, /took out 2 web links/);
  linked.answer += ' See https://eggs.example/how';
  assert.match(readStory({ raw: linked }).why.text, /took out 1 web link,/);
});

test('both replies are steps of their own when the AI got a second try', () => {
  const lines = (list) => list.map((step) => `${step.title}: ${step.subtitle}`);
  assert.deepEqual(lines(steps('second_try')), [
    'Question and danger check: No danger words found',
    'Lookups, round 1: 1 lookup · 1 record found',
    'The AI’s first reply: Not used',
    'The AI’s second reply: Picked 1 record and wrote a sentence',
    'Checker: Let it through',
    'What the student sees: answered',
  ]);
  const { secondTry, why, suspects, serious, aiCalls } = story('second_try');
  assert.match(secondTry.told, /no selected item says 4:45 PM/);
  assert.match(secondTry.replies[0], /4:45 PM/);
  assert.equal(aiCalls, 3);
  assert.match(why.text, /This is about the AI’s second try\.$/);
  assert.deepEqual([suspects, serious], [['The checker did not show all of the AI’s first reply, so the AI got a second try.'], false]);
  assert.equal(story('checked').secondTry, undefined);
});

test('the checker says something about both replies', () => {
  const { secondTry, why, suspects } = story('sentence_kept');
  assert.equal(secondTry.chosen, 'first');
  assert.deepEqual(secondTry.checks.map((check) => [check.summary !== '', check.summaryKept, check.unproven]), [
    [true, 'The Registrar is in D-224.', ['6:15 AM']],
    [false, '', []],
  ]);
  assert.match(why.text, /only the part of the AI’s sentence that the records prove\. Not proven: 6:15 AM\./);
  assert.equal(suspects[0], 'A part of the AI’s sentence was hidden: 6:15 AM.');
  assert.equal(steps('sentence_kept').find((step) => step.id === 'check').subtitle, 'Hid a part of the AI’s sentence');
  // The Brain also told the AI where the fact stands.
  const hinted = structuredClone(replies.sentence_kept);
  hinted.trace.check.found_in = ['e2 has "Desk | 6:15 AM"'];
  assert.deepEqual(readStory({ raw: hinted }).check.foundIn, ['e2 has "Desk | 6:15 AM"']);
  // An older Brain kept only the check of the reply that it used.
  assert.deepEqual(story('second_try').secondTry.checks.map((check) => check?.summary), [undefined, 'The Registrar is in D-224.']);
  assert.equal(story('second_try_same').secondTry.checks.length, 1);
});

test('a name that the AI picked from a list is a record', () => {
  const [lookup] = story('names_picked').rounds[0].lookups;
  assert.deepEqual(lookup.names.map(({ group, names }) => [group, names.length]), [['Greek Life', 2], ['Student Organization', 4]]);
  assert.deepEqual(lookup.records.map((item) => [item.title, item.kind, item.use, item.nameOnly, item.url]), [
    ['Hillel', 'club', 'shown', true, 'https://www.ramapo.edu/clubs/0/'],
    ['Newman Catholic', 'club', 'shown', true, 'https://www.ramapo.edu/clubs/1/'],
    ['Sikh Student Club', 'club', 'shown', true, 'https://www.ramapo.edu/clubs/2/'],
  ]);
  assert.deepEqual([story('names_picked').used, story('names_picked').found], [3, 3]);
  assert.deepEqual(story('names_picked').suspects, []);
  assert.equal(recordNames(story('names_picked')).get(lookup.names[0].names[0].ref), 'Alpha Phi');
  // A record that came whole stands in the list, too, and is not counted twice.
  const both = structuredClone(replies.names_picked);
  both.trace.tools[0].records.push({ ref: lookup.records[0].ref, kind: 'club', title: 'Hillel', url: '', snippet: 'Shabbat dinners.', usable: true });
  assert.deepEqual([readStory({ raw: both }).used, readStory({ raw: both }).found], [3, 3]);
});

test('names that the AI did not pick are not "found nothing"', () => {
  assert.match(story('names_unused').why.text, /^The Brain listed 6 names of that kind, and the AI decided that none of them/);
  assert.deepEqual(story('names_unused').suspects, ['Round 1, “pottery (club)” found no record with these words, and the AI picked none of the 6 names that the Brain listed.']);
  const [round] = steps('names_unused').filter((step) => step.kind === 'round');
  assert.deepEqual([round.subtitle, round.state], ['1 lookup · 0 records found · 6 names listed', 'done']);
});

test('a hidden piece of advice says why', () => {
  assert.equal(story('advice_lost').check.adviceDropped, 'names something on campus: "Registrar"');
  assert.ok(story('advice_lost').suspects.includes('The AI’s general advice was hidden, because it names something on campus: "Registrar".'));
  assert.equal(steps('advice_lost').find((step) => step.id === 'check').subtitle, 'Hid the AI’s advice');
  const older = structuredClone(replies.checked);
  assert.equal(readStory({ raw: older }).check.adviceDropped, undefined);
  older.trace.check.advice_dropped = true;
  assert.ok(readStory({ raw: older }).suspects.includes('The AI’s general advice was hidden, because it names something on campus or is too long.'));
});

test('an answer in Spanish to a question in English was asked for once more', () => {
  assert.match(steps('other_language').find((step) => step.id === 'first-reply').text, /^This reply is not in English/);
  assert.deepEqual(story('other_language').suspects, ['The AI’s first reply was not in English, but the question was, so the AI got a second try.']);
  const kept = structuredClone(replies.other_language);
  kept.trace.check.other_language = true;
  assert.equal(readStory({ raw: kept }).serious, true);
});

test('what the AI says about RockyGPT in its own words is never shown', () => {
  assert.match(story('own_words').reply, /friendly bot/);
  assert.doesNotMatch(replies.own_words.answer, /friendly bot/);
  assert.match(story('own_words').why.text, /fixed text about RockyGPT/);
});

test('lookups of the second try stand after the first reply', () => {
  const list = steps('second_try_lookup');
  assert.deepEqual(list.map((step) => step.id), ['question', 'first-reply', 'round-1', 'reply', 'check', 'answer']);
  assert.match(list[2].text, /told the AI what was wrong/);
});

test('the first reply stays when the second one is no better or never came', () => {
  assert.deepEqual(steps('second_try_same').slice(2, 4).map((step) => step.subtitle), ['Used in the end', 'Not used']);
  assert.match(story('second_try_same').why.text, /did not show more, so this is about the first one\.$/);
  const late = structuredClone(replies.second_try_same);
  late.trace.repair.replies.pop();
  late.trace.repair.error = 'turn_timeout';
  const raw = readStory({ raw: late });
  assert.match(raw.why.text, /never came \(turn timeout\), so this is about the first one\.$/);
  assert.deepEqual(storySteps(raw)[3].state, 'failed');
});

test('what comes closest to an empty day is not taken for that day', () => {
  const { rounds, suspects, serious } = story('closest');
  const [lookup] = rounds[0].lookups;
  assert.deepEqual(lookup.records.map((item) => [item.title, item.closest]), [['Hackathon', true]]);
  assert.match(lookup.note, /^Nothing is listed then\./);
  assert.match(suspects.join(), /found nothing for that day or time, so the Brain added what comes closest/);
  assert.equal(serious, false);
  // A text that was cut off, as in an old saved run, still opens.
  const cut = structuredClone(replies.closest);
  cut.trace.tools[0].output = cut.trace.tools[0].output.slice(0, 80);
  assert.equal(readStory({ raw: cut }).rounds[0].lookups[0].note, undefined);
});

test('the page says when the AI company was too busy and the Brain had to ask again', () => {
  const { askedAgain, aiCalls, suspects, serious } = story('asked_again');
  assert.deepEqual([askedAgain, aiCalls, serious], [2, 4, false]);
  assert.match(suspects.join(), /asked it again 2 times/);
  assert.ok(Object.keys(replies).every((name) => name === 'asked_again' || story(name).askedAgain === 0));
});

test('an answer that says "I can’t" tells if it shows where to go instead', () => {
  assert.match(story('cant_see').why.text, /show where the student can go instead\.$/);
  const alone = structuredClone(replies.cant_see);
  alone.trace.check.items = [];
  assert.match(readStory({ raw: alone }).why.text, /shows no record of a place to go instead\.$/);
});

test('a hard answer keeps every round, and names each thing that may have gone wrong', () => {
  const { rounds, suspects } = story('hard');
  assert.deepEqual(rounds.map((round) => round.lookups.length), [3, 2]);
  assert.deepEqual(rounds[0].lookups.map((lookup) => lookup.pipe), ['documents', 'facts', 'documents']);
  assert.equal(rounds[1].lookups[1].status, 'error');
  assert.equal(suspects.length, 5);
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
});

test('a run saved before the checker fix of 2026-12-22 keeps the reasons it had then', () => {
  const older = structuredClone(replies.refused);
  Object.assign(older.trace.check, { kind: 'campus_records', summary: '', summary_dropped: null, unproven: [] });
  assert.match(readStory({ raw: older }).why.text, /nothing could be checked/);
  const link = structuredClone(replies.link_field);
  Object.assign(link.trace.check, { published: false, rejected_reason: 'nothing_printable' });
  link.trace.check.items = [{ ref: 'e1', shown: false, reason: 'link_field' }];
  assert.match(readStory({ raw: link }).suspects[0], /holds a link/);
});

test('a whole answer with a fixed note under it is not shown as trouble', () => {
  assert.equal(replies.closed_day.status, 'partial');
  const answer = steps('closed_day').at(-1);
  assert.equal(answer.state, 'done');
  assert.match(answer.text, /because of the note under it: “Coverage is limited/);
  assert.equal(steps('hard').at(-1).state, 'warning');
});

test('a question about the bot, and a kind of answer that this page does not know, are told apart', () => {
  const as = (kind) => readStory({ raw: { ...replies.general, trace: { ...replies.general.trace, check: { ...replies.general.trace.check, kind } } } }).why;
  assert.deepEqual([as('about_me').code, as('about_me').label], ['about_me', 'About the bot']);
  assert.equal(as('weather_report').label, 'New kind: weather report');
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
  assert.match(steps('danger_earlier')[0].text, /No AI was called/);
  assert.match(steps('denied')[0].text, /or says that nobody is being hurt, so the AI was asked too/);
});

test('after a danger message, the page says if the AI was asked and what became of its answer', () => {
  const help = steps('danger_help');
  assert.deepEqual(help.map((step) => step.id), ['question', 'round-1', 'reply', 'check', 'answer']);
  assert.match(help[0].text, /so the AI was asked too/);
  assert.match(help.at(-1).text, /911 or 988 steps, the AI’s sentence/);
  assert.equal(story('danger_help').serious, false);

  const goesOn = steps('danger_goes_on').find((step) => step.id === 'check');
  assert.deepEqual([goesOn.title, goesOn.subtitle, goesOn.state], ['The AI says the danger goes on', 'self harm', 'warning']);

  // The checker refused the answer, but the student still has the steps on the screen.
  assert.match(story('danger_refused').why.text, /The student sees only the 911 or 988 steps\.$/);
  assert.match(steps('danger_refused').at(-1).text, /^The fixed 911 or 988 steps/);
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
