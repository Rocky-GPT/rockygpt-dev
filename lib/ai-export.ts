/**
 * @module lib/ai-export
 * The turns as one readable text file, for ChatGPT, Codex or a person: each answer as a path, from
 * the question to what the student saw.
 *
 * A 100-question run was 7.7 MB as JSON on 2026-12-27, far more than a chat AI reads at once. This
 * file leaves out the raw results of the lookups and keeps what the bot did, in order. The steps come
 * from lib/answer-story.ts, so the file says the same as the Pipeline tab, and nothing is guessed.
 */

import type { Turn } from '../components/ask/types.ts';
import {
  brainBody, countNames, explainReason, formatMs, readStory, recordNames, storySteps,
  type Lookup, type Story, type StoryRecord, type StoryStep,
} from './answer-story.ts';
import { EARLIER_MESSAGES } from './chat-request.ts';

/** Results of one lookup that the answer did not use, named in the file. The rest are counted. */
const UNUSED_SHOWN = 3;

const GUIDE = `RockyGPT is a campus assistant for Ramapo College students. This file has every question of the run, in order, and the path from each question to its answer.

## How to read it

- **The path** is what the bot did, as it recorded it: the messages it was given, every search and page, what came back, the AI's drafts, and what the checker did with them. The AI's private thinking is never sent, so the file cannot say why it chose a search or a source.
- **Used in the answer** marks the results that the final answer rests on. The others came back and were not used.
- **Where the numbers come from** is worked out by this file, by looking for the numbers, dates, prices, phones and emails of the AI's sentence in the texts the bot had. It covers no other claims, and a match can be a coincidence. Compare the rest with the source text under the answer.
- **Badge** is the bot's own automatic check, not a grade. The checker looks only at numbers, dates, times, prices, rooms, phones and emails. A source, the student's own message, or a sum of proven numbers counts as proof. A "Checked" answer can still be wrong, incomplete or off topic.
- **Status "partial"** often means only that a standard note stands under the answer.
- Source texts are the bot's saved copy of campus pages. Open the link to confirm that a fact is still true.
- Nobody has graded an answer here unless it has a "Marked" line.`;

const line = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const quote = (value: string) => value.trim().split('\n').map((part) => (part ? `> ${part}` : '>')).join('\n');
const count = (total: number, one: string, many = `${one}s`) => `${total} ${total === 1 ? one : many}`;

function nameOf({ title, heading }: Pick<StoryRecord, 'title' | 'heading'>): string {
  return line(heading && heading !== title ? `${title} (part: ${heading})` : title);
}

/** The same page often comes back in many parts. */
function distinct(records: StoryRecord[]): StoryRecord[] {
  const seen = new Set<string>();
  return records.filter((item) => !seen.has(nameOf(item)) && seen.add(nameOf(item)));
}

function memoryText({ request }: Turn): string {
  const before = request.messages.slice(0, -1);
  const omitted = request.omittedMessages ?? 0;
  if (before.length === 0) return omitted ? `No earlier messages. ${omitted} were left out.` : 'No earlier messages. This starts a chat.';
  if (!before[0].content.startsWith(EARLIER_MESSAGES)) {
    return `The ${before.length} messages before this one${omitted ? `. ${count(omitted, 'older message')} left out` : ''}.`;
  }
  // The first two messages are not the chat's own: they list what the student wrote before the window.
  const listed = before[0].content.split('\n- ').length - 1;
  return `The last ${before.length - 2} messages, and ${count(listed, 'older student message')} as a short list. ${count(omitted, 'other older message')} not sent at all.`;
}

function lookupAction({ tool, args, label }: Lookup): string {
  if (tool === 'read_page') return `Opened ${line(args.url) || 'a page'}${args.query ? `, looking for "${line(args.query)}"` : ''}`;
  if (tool === 'search_campus') return `Searched the campus pages for "${line(args.query)}"`;
  if (tool === 'query_schedule') return `Checked the schedules: ${line(label)}`;
  if (tool === 'lookup_entity') return `Looked up ${args.kind ? `the ${line(args.kind).replaceAll('_', ' ')} ` : ''}"${line(args.query)}"`;
  return `${tool}: ${line(label)}`;
}

function lookupLines(lookup: Lookup): string[] {
  const out = [`- ${lookupAction(lookup)}`];
  if (lookup.status === 'error') return [...out, `  - Failed: ${line(lookup.error) || 'no reason given'}`];
  if (lookup.status === 'unfinished') return [...out, '  - Not finished in time'];
  if (lookup.status === 'unknown') return [...out, '  - This Brain did not send what came back'];
  const used = distinct(lookup.records.filter((item) => item.use === 'shown' || item.use === 'proof'));
  const usedNames = new Set(used.map(nameOf));
  const others = distinct(lookup.records).filter((item) => !usedNames.has(nameOf(item)));
  const names = countNames(lookup.names);
  out.push(`  - Came back: ${count(lookup.records.length, 'result')}${names ? ` and a list of ${count(names, 'name')}` : ''}${lookup.truncated ? ', cut short, so the AI did not see all of it' : ''}`);
  if (used.length) out.push(`  - Used in the answer: ${used.map(nameOf).join('; ')}`);
  if (others.length) {
    const more = others.length - UNUSED_SHOWN;
    out.push(`  - Not used: ${others.slice(0, UNUSED_SHOWN).map(nameOf).join('; ')}${more > 0 ? `; and ${more} more` : ''}`);
  }
  if (lookup.records.some((item) => item.closest)) out.push('  - Nothing was listed for that day or time, so these are the closest ones');
  return out;
}

/** A reply of the AI: its words, and the sources that it pointed at. */
function draftLines(reply: string, names: Map<string, string>): string[] {
  let sent: Record<string, unknown> | undefined;
  try {
    const parsed: unknown = JSON.parse(reply);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) sent = parsed as Record<string, unknown>;
  } catch {
    // Plain text: the reply is the words.
  }
  if (!sent) return [reply.trim() ? quote(reply) : 'It wrote nothing.'];
  const words = [sent.summary, sent.general_advice].filter((part): part is string => typeof part === 'string' && part.trim() !== '');
  const items = Array.isArray(sent.items) ? (sent.items as Array<{ ref?: unknown } | null>) : [];
  const sources = [...new Set(items.map((item) => String(item?.ref ?? '')).filter(Boolean).map((ref) => names.get(ref) ?? ref))];
  return [
    words.length ? quote(words.join('\n\n')) : 'It wrote no sentence of its own.',
    ...(typeof sent.outcome === 'string' ? [`It marked the reply as: ${sent.outcome.replaceAll('_', ' ')}.`] : []),
    `Sources it picked: ${sources.length ? sources.map(line).join('; ') : 'none'}.`,
  ];
}

function stepLines(step: StoryStep, story: Story, names: Map<string, string>): string[] {
  if (step.kind === 'round') return [step.text, ...(step.round?.lookups ?? []).flatMap(lookupLines)];
  if (step.kind === 'reply') {
    const { secondTry } = story;
    const reply = step.reply && secondTry ? secondTry.replies[step.reply === 'first' ? 0 : 1] : story.reply;
    const told = step.reply === 'first' && secondTry ? [`The checker held it back and told the AI: "${line(secondTry.told)}"`] : [];
    return [...(reply ? draftLines(reply, names) : [step.text]), ...told];
  }
  if (step.kind === 'question' && !story.danger && story.detail !== 'none') return [`${step.subtitle}, so the question went to the AI.`];
  if (step.kind === 'check') {
    const { check } = story;
    const hidden = check?.summaryDropped && check.summary
      ? [`The sentence it hid${check.summaryKept ? ' (in part)' : ''}:`, quote(check.summary)] : [];
    const left = (check?.picks ?? []).filter((pick) => !pick.shown)
      .map((pick) => `- Left out: ${line(names.get(pick.ref) ?? pick.ref)}. ${explainReason(pick.reason)}`);
    // The long text of a plain "Checked" stands once, in the guide.
    const said = story.why.code === 'checked' ? 'It found proof for every number, date, price, room, phone and email in the AI’s sentence.' : step.text;
    return [said, ...hidden, ...left];
  }
  return [step.text];
}

/** Prices, phones, emails, times, dates and numbers, as they stand in a sentence. */
const FACT = new RegExp([
  String.raw`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`,
  String.raw`\(?\d{3}\)?[ -]\d{3}-\d{4}`,
  String.raw`(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(?:, \d{4})?`,
  String.raw`\d{1,2}(?::\d{2})? ?[ap]\.?m\b\.?`,
  // A short number says little by itself: "20" is also in "20% off". It is looked for with its next word.
  String.raw`(?<![\d$.,-])\d{1,2}(?:-\d{1,2})?(?![\d%.,:-]) [a-z]+`,
  String.raw`\$\d[\d,]*(?:\.\d+)?`, String.raw`\d+(?:\.\d+)?%`, String.raw`(?<![\d$.,-])\d{1,3}(?:,\d{3})+|(?<![\d$.,-])\d{3,}(?![\d-])`,
].join('|'), 'gi');

const plain = (value: string) => value.toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-').replace(/(?<=\d),(?=\d{3})/g, '').replace(/(?<=\d)\.00\b/g, '').replace(/\s+/g, ' ');

function holds(text: string, fact: string): boolean {
  const [all, wanted] = [plain(text), plain(fact)];
  for (let at = all.indexOf(wanted); at >= 0; at = all.indexOf(wanted, at + 1)) {
    // "35" is not in "350", "135", "3.35" or "35.5".
    if (!/\d$|\d[.]$/.test(all.slice(0, at)) && !/^[.]?\d/.test(all.slice(at + wanted.length))) return true;
  }
  return false;
}

/** The whole text of each record as the AI read it. The trace's own `text` stops at 700 characters. */
function recordTexts({ rounds }: Story): Array<{ record: StoryRecord; text: string }> {
  return rounds.flatMap((round) => round.lookups).flatMap((lookup) => {
    const whole = new Map<string, string>();
    const collect = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') {
        const { ref } = value as { ref?: unknown };
        if (typeof ref === 'string' && !whole.has(ref)) whole.set(ref, Object.entries(value).filter(([key]) => !['ref', 'id', 'url', 'captured_at'].includes(key)).map(([, part]) => (typeof part === 'string' ? part : JSON.stringify(part))).join('\n'));
        Object.values(value).forEach(collect);
      }
    };
    try {
      collect(JSON.parse(lookup.output ?? ''));
    } catch {
      // The saved text is not whole. The record's own text stands for it.
    }
    return lookup.records.map((record) => ({ record, text: whole.get(record.ref) ?? record.text }));
  });
}

/** Where each number in the AI's sentence stands: a used source, another result, or the chat. */
function factLines(turn: Turn, story: Story): string[] {
  const { check } = story;
  const sentence = check?.summaryDropped ? check.summaryKept : check?.summary;
  if (!sentence) return [];
  const facts = [...new Set((sentence.match(FACT) ?? []).map((fact) => fact.replace(/,$/, '').trim()))];
  const texts = recordTexts(story);
  const isUsed = ({ record }: { record: StoryRecord }) => record.use === 'shown' || record.use === 'proof';
  const mine = turn.request.messages.filter((message) => message.role === 'user').map((message) => message.content);
  const answers = turn.request.messages.filter((message) => message.role === 'assistant').map((message) => message.content);
  return facts.map((fact) => {
    const found = texts.filter(({ text }) => holds(text, fact));
    const used = found.filter(isUsed);
    const places = [
      ...(used.length ? [`used source: ${distinct(used.map(({ record }) => record)).slice(0, 2).map(nameOf).join('; ')}`] : []),
      ...(mine.some((text) => holds(text, fact)) ? ['the student’s own messages'] : []),
    ];
    const alone = /^\d{1,2}(?:-\d{1,2})?(?= [a-z])/i.exec(fact)?.[0];
    if (!places.length && alone) {
      const source = texts.find((item) => isUsed(item) && holds(item.text, alone));
      if (source) places.push(`only the number ${alone} was found, in a used source: ${nameOf(source.record)}`);
      else if (mine.some((text) => holds(text, alone))) places.push(`only the number ${alone} was found, in the student’s own messages`);
    }
    if (!places.length && answers.some((text) => holds(text, fact))) places.push('an earlier answer of the bot');
    const elsewhere = found.length ? ` It also stands in a result that the answer does not show: ${nameOf(found[0].record)}.` : '';
    return `- ${fact}: ${places.join(', and ') || `not word for word in a source the answer shows or in the chat. The AI worked it out, wrote it another way, or guessed.${elsewhere}`}`;
  });
}

/** The whole path in one line. */
function shortPath(steps: StoryStep[]): string {
  return steps.filter((step) => step.kind !== 'question').map((step) => `${step.title}: ${step.subtitle.replace(/^./, (first) => first.toLowerCase())}`).join(' → ');
}

export function aiTurn(turn: Turn, number: number): string {
  const story = readStory({ raw: turn.raw, failure: turn.failure });
  const steps = storySteps(story);
  const names = recordNames(story);
  const answer = brainBody(turn.raw)?.answer;
  const facts = factLines(turn, story);
  const about = [
    `Badge: ${story.why.label}`, `Status: ${story.status || turn.status}`,
    turn.latencyMs === undefined ? '' : `Time: ${formatMs(turn.latencyMs)}`,
    story.usd === undefined ? '' : `Cost: $${story.usd.toFixed(4)}`,
    turn.chat === undefined ? '' : `Chat: ${turn.chat}`,
  ].filter(Boolean).join(' | ');
  const parts = [
    `## ${number}. ${line(turn.question)}`,
    about,
    ...(turn.mark ? [`Marked by a person: ${turn.mark}${turn.note ? `. ${line(turn.note)}` : ''}`] : turn.note ? [`Note by a person: ${line(turn.note)}`] : []),
    ...(turn.expected ? [`A good answer says: ${line(turn.expected)}`] : []),
    ...(turn.mustNot ? [`It must not say: ${line(turn.mustNot)}`] : []),
    `**Path in short:** ${shortPath(steps)}`,
    `### Start: the question\n\n${quote(turn.question)}\n\nWhat the bot was given with it: ${memoryText(turn)}`,
  ];
  let at = 0;
  for (const step of steps) {
    if (step.kind === 'answer') continue;
    at += 1;
    const time = step.kind === 'round' && step.round ? step.round.aiMs === undefined ? '' : ` (AI ${formatMs(step.round.aiMs)}, lookups ${formatMs(step.round.toolsMs) || '0 ms'})` : '';
    // A list needs an empty line before it, and its own lines close together.
    const body = stepLines(step, story, names).reduce((all, next) => `${all}${/^\s*- /.test(next) && /(^|\n)\s*- [^\n]*$/.test(all) ? '\n' : '\n\n'}${next}`, '').trim();
    parts.push(`### Step ${at}: ${step.title}${time}\n\n${body}`);
  }
  if (facts.length) parts.push(`### Where the numbers come from\n\n${facts.join('\n')}`);
  parts.push(`### End: what the student saw\n\n${typeof answer === 'string' && answer.trim() ? quote(answer) : `No answer. ${line(turn.failure)}`.trim()}`);
  return parts.join('\n\n');
}

export function exportForAi(turns: Turn[], exportedAt: Date = new Date()): string {
  const stories = turns.map((turn) => readStory({ raw: turn.raw, failure: turn.failure }));
  const list = (values: Array<string | undefined>) => [...new Set(values.filter(Boolean))].join(', ') || 'not sent';
  const usd = stories.reduce((sum, story) => sum + (story.usd ?? 0), 0);
  const runs = list(turns.map((turn) => turn.runId));
  const head = [
    '# RockyGPT answers, with the path to each one',
    GUIDE,
    '## About this run',
    [
      `- Exported: ${exportedAt.toISOString()}`,
      ...(runs === 'not sent' ? [] : [`- Run: ${runs}`]),
      `- Questions: ${turns.length}`,
      `- AI model: ${list(stories.map((story) => story.model))}`,
      `- Campus data: ${list(stories.map((story) => story.release))}`,
      `- Cost: $${usd.toFixed(2)}`,
    ].join('\n'),
  ].join('\n\n');
  return `${[head, ...turns.map((turn, index) => aiTurn(turn, index + 1))].join('\n\n---\n\n')}\n`;
}
