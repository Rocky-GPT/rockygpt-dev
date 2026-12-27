/**
 * @module lib/turn-export
 * The Ask & Inspect turns as the export and the saved runs write them.
 *
 * The file is read by whoever debugs a turn later, often an AI with only the file. It starts with a
 * guide to its own fields, and says for each question when it ran, which Brain and data answered, how
 * long it took, why the answer came out as it did, how a person marked it, and what the Brain sent.
 *
 * What the turns share is written once: the conversation's messages (40% of a 30-turn export on 09-28
 * was the same history again) and the search results (lib/run-sources.ts).
 */

import type { Turn } from '../components/ask/types.ts';
import { brainBody, partialByNote, readStory, type Story } from './answer-story.ts';
import { EARLIER_MESSAGES, type ChatMessageInput, type ChatRequestBody } from './chat-request.ts';
import type { LiveMatch } from './live-match.ts';
import { packReply, SourceTable, unpackReply, type Source } from './run-sources.ts';

/** Files before 2026-12-27 have no `format`: no guide, one `brains` for the file, and each reply whole. */
const FORMAT = 2;

/** Which Brain answered, and whether it was the same as the live one. */
export type BrainMatch = Pick<LiveMatch, 'headline' | 'test' | 'live'>;

const GUIDE = {
  about: 'Questions asked of RockyGPT, a campus assistant for Ramapo College students, on its developer site. Each turn is one question, in the order it was read, with the answer the student would see and how the bot got to it.',
  notGraded: 'Nobody has graded these answers, except where `mark` is "right" or "wrong". `why.label`, such as "Checked", is the bot\u2019s own automatic check. It looks only at numbers, dates, times, prices, rooms, phones and emails, so a "Checked" answer can still be wrong, incomplete or off topic.',
  layout: 'Every turn, message and source stands on a line of its own, and indexes count from 0. The file is large, so read one turn and then only the messages and sources that it names.',
  howToFollowOneAnswer: [
    '`question` is what the student wrote, and `sentWith` says how much of the chat the bot was given with it.',
    '`response.trace.tools` are the lookups in order. `args` is what the AI searched for, and `round` groups those that ran together.',
    'Each entry of a lookup\u2019s `records` is one result. `source` is its index in the top-level `sources`, and `use` says what became of it.',
    '`response.trace.selection` is the AI\u2019s own reply before the checker. When the checker held back its first reply, `trace.repair` has what the AI was told and both replies.',
    '`response.trace.check` is what the checker did with that reply.',
    '`response.answer` is the whole text the student saw: the AI\u2019s sentence first, then the campus records as the code printed them.',
  ],
  turns: {
    number: 'The question\u2019s place in this file, from 1.',
    run: 'The bulk run it belongs to. Null when it was asked by hand.',
    chat: 'Which chat of the run. Questions of one chat share its memory.',
    status: 'Whether the request worked: "ok", "declined" (the bot said it can\u2019t answer) or "failed" (something broke). It does not say that the answer is right.',
    answerStatus: 'The bot\u2019s own `response.status`, and what it means here. "partial" often means only that a standard note stands under the answer.',
    why: 'Why the answer came out as it did, read from the trace by code.',
    suspects: 'Things in the trace that may explain a bad answer. Many good answers have some too.',
    records: 'How many different search results came back, and how many the answer shows or uses as proof.',
    'mark, note': 'A person\u2019s own verdict and note.',
    'expected, mustNot': 'What a good answer says and must not say, when the question set has them. The bot never saw them.',
    'timing.totalMs, usd': 'How long the student would wait, and what the AI calls cost in dollars.',
    brain: 'The campus data and AI model that answered. `match` is an index into `brains`.',
    'request.messages': 'Exactly what the bot was given, oldest first, as indexes into the top-level `messages`. The last one is the question.',
    'request.omittedMessages': 'How many older messages were not sent at all.',
  },
  brains: 'The test Brain that answered beside the live one: campus data (`release`), code and settings. An answer says something about the live site only when they are the same.',
  sources: {
    read: 'The result as the AI read it.',
    record: 'What the checker keeps of it. `snippetLength` stands for a snippet that is the first part of the text in `read`.',
    use: '"shown": the answer shows it. "proof": the checker added it as proof. "dropped": the AI picked it, and it was not shown. None: it came back and was not used.',
    output: 'The rest of what the AI read of a lookup. `$result` marks the place of the result with that `ref`.',
  },
  notInThisFile: 'The bot\u2019s system prompt, and the AI\u2019s private thinking. The Brain sends neither.',
};

/** What the conversation's turns share: each message, search result and Brain, once. */
export class ExportTables extends SourceTable {
  messages: ChatMessageInput[] = [];
  brains: BrainMatch[] = [];
  private places = new Map<string, number>();

  private once<T>(list: T[], key: string, item: T): number {
    let index = this.places.get(key);
    if (index === undefined) {
      index = list.push(item) - 1;
      this.places.set(key, index);
    }
    return index;
  }

  /** A message's place in `messages`, adding it the first time it is seen. */
  message(message: ChatMessageInput): number {
    return this.once(this.messages, JSON.stringify([message.role, message.content]), message);
  }

  brain({ headline, test, live }: BrainMatch): number {
    const match = { headline, test, live };
    return this.once(this.brains, JSON.stringify(match), match);
  }
}

function count(total: number, one: string): string {
  return `${total} ${one}${total === 1 ? '' : 's'}`;
}

/** What the Brain was given of the chat before a question. */
function sentWith({ request, bulk }: Turn): string {
  const before = (request as ChatRequestBody).messages.slice(0, -1);
  const omitted = request.omittedMessages ?? 0;
  if (before.length === 0 && !omitted) {
    // A bulk run sends each question alone unless history was kept; say so, since a
    // follow-up graded without its history read as the bot forgetting (09-28).
    return bulk ? 'no history (first question of its chat in a bulk run)' : 'no history (first question)';
  }
  const left = omitted ? ` (${omitted} older not sent)` : '';
  if (!before[0]?.content.startsWith(EARLIER_MESSAGES)) return `${count(before.length, 'earlier message')}${left}`;
  // The first two are not messages of the chat. They list what the student wrote before the others.
  const listed = before[0].content.split('\n- ').length - 1;
  return `${count(before.length - 2, 'earlier message')}, and ${listed} older of the student as a short list${left}`;
}

/** The Brain's own status in words. "partial" alone read as an incomplete answer (12-27). */
function answerStatus(story: Story): { code: string; meaning: string } {
  const { status, check } = story;
  const cut = !!check?.summaryDropped || !!check?.adviceDropped || !!check?.picks.some((pick) => !pick.shown);
  const meaning =
    status === 'answered' ? 'The bot gave this as a whole answer.'
    : status === 'unavailable' ? 'The bot said that it can\u2019t answer.'
    : status === 'clarification' ? 'The bot asked the student what they mean.'
    : status !== 'partial' ? 'See `why`.'
    : partialByNote(story) && !cut ? 'The bot gave this as a whole answer. It is "partial" only because of the standard note under it.'
    : 'A part is missing or hidden, or the bot said that this answers only a part. See `why`.';
  return { code: status, meaning };
}

export function exportTurn(turn: Turn, tables: ExportTables = new ExportTables(), number = 1) {
  const story = readStory({ raw: turn.raw, failure: turn.failure });
  const settled = turn.status !== 'pending';
  // By lookup and record, as in the Brain's trace.
  const uses: string[][] = [];
  for (const lookup of story.rounds.flatMap((round) => round.lookups)) uses[lookup.index] = lookup.records.map((item) => item.use);
  return {
    number,
    run: turn.runId ?? null,
    // Which chat of a bulk run it belongs to. The questions of one chat share its memory.
    chat: turn.chat ?? null,
    question: turn.question,
    sentWith: sentWith(turn),
    status: turn.status,
    httpStatus: turn.httpStatus,
    failure: turn.failure ?? null,
    answerStatus: story.status ? answerStatus(story) : null,
    // Read from the Brain's trace by lib/answer-story.ts. A person's verdict is `mark`.
    why: settled ? { code: story.why.code, label: story.why.label, text: story.why.text } : null,
    suspects: settled ? story.suspects : [],
    records: { found: story.found, used: story.used },
    mark: turn.mark ?? null,
    note: turn.note ?? null,
    expected: turn.expected ?? null,
    mustNot: turn.mustNot ?? null,
    sentAt: new Date(turn.startedAt).toISOString(),
    finishedAt: turn.finishedAt === undefined ? null : new Date(turn.finishedAt).toISOString(),
    timing: { totalMs: turn.latencyMs ?? null, brainMs: story.brainMs ?? null, browser: turn.timing ?? null },
    usd: story.usd ?? null,
    brain: { release: story.release ?? null, model: story.model ?? null, match: turn.brains ? tables.brain(turn.brains) : null },
    requestId: turn.requestId,
    // Indexes into the export's `messages`, oldest first; the last is this question.
    request: { ...turn.request, messages: turn.request.messages.map((m) => tables.message(m)) },
    // The Brain's reply as sent, but its search results are in `sources`. Only a development Brain adds a `trace`.
    response: packReply(turn.raw, tables, uses),
  };
}

/** One line for each item: a run is several MB, and a tool that searches by line then finds one question. */
function lines(items: unknown[]): string {
  return items.length ? `[\n${items.map((item) => JSON.stringify(item)).join(',\n')}\n]` : '[]';
}

/** Every turn, with what they share written once. */
export function exportConversation(turns: Turn[], exportedAt: Date = new Date()): string {
  const tables = new ExportTables();
  const exported = turns.map((turn, index) => exportTurn(turn, tables, index + 1));
  const parts: Array<[string, string]> = [
    ['format', JSON.stringify(FORMAT)],
    ['guide', JSON.stringify(GUIDE, null, 1)],
    ['exportedAt', JSON.stringify(exportedAt.toISOString())],
    ['runs', JSON.stringify([...new Set(turns.flatMap((turn) => turn.runId ?? []))])],
    ['questions', JSON.stringify(turns.length)],
    ['brains', lines(tables.brains)],
    ['turns', lines(exported)],
    ['messages', lines(tables.messages)],
    ['sources', lines(tables.sources)],
  ];
  return `{\n${parts.map(([key, value]) => `${JSON.stringify(key)}: ${value}`).join(',\n')}\n}\n`;
}

/** One spreadsheet cell. A leading = + - @ would run as a formula in a spreadsheet. */
function cell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) && typeof value !== 'number' ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** One row per question, to read a run in a spreadsheet. */
export function exportTable(turns: Turn[]): string {
  const header = ['question', 'mark', 'note', 'expected', 'status', 'why', 'why in words', 'worth a look', 'answer', 'records found', 'records used', 'seconds', 'dollars', 'data release', 'request id'];
  const rows = turns.map((turn) => {
    const story = readStory({ raw: turn.raw, failure: turn.failure });
    return [
      turn.question, turn.mark, turn.note, turn.expected, story.status || turn.status, story.why.label, story.why.text,
      story.suspects.join(' '), brainBody(turn.raw)?.answer ?? turn.failure, story.found, story.used,
      turn.latencyMs === undefined ? '' : Math.round(turn.latencyMs / 100) / 10, story.usd, story.release, turn.requestId,
    ].map(cell).join(',');
  });
  return [header.join(','), ...rows].join('\n') + '\n';
}

/** The turns of an export or a saved run of any format, to look at again. Null when the file is not one. */
export function turnsFromExport(body: unknown, newId: () => string): Turn[] | null {
  const file = body as { turns?: unknown; messages?: unknown; brains?: BrainMatch | BrainMatch[]; sources?: Source[] } | null;
  if (!file || !Array.isArray(file.turns) || !Array.isArray(file.messages)) return null;
  const messages = file.messages as ChatMessageInput[];
  const turns: Turn[] = [];
  for (const item of file.turns as ReturnType<typeof exportTurn>[]) {
    const sent = item?.request?.messages?.map((index) => messages[index]);
    if (typeof item?.question !== 'string' || !sent?.length || sent.some((message) => !message)) return null;
    const request = { ...item.request, messages: sent };
    const brains = Array.isArray(file.brains) ? file.brains[item.brain?.match ?? -1] : file.brains;
    turns.push({
      localId: newId(),
      question: item.question,
      request,
      requestText: JSON.stringify(request),
      // A question that was still waiting when the file was made never got its answer here.
      status: item.status === 'ok' || item.status === 'declined' ? item.status : 'failed',
      httpStatus: item.httpStatus,
      raw: unpackReply(item.response, file.sources),
      requestId: item.requestId,
      failure: item.failure ?? undefined,
      startedAt: Date.parse(item.sentAt) || 0,
      finishedAt: item.finishedAt ? Date.parse(item.finishedAt) : undefined,
      latencyMs: item.timing?.totalMs ?? undefined,
      timing: item.timing?.browser ?? undefined,
      brains: brains ?? undefined,
      bulk: true,
      runId: item.run ?? undefined,
      expected: item.expected ?? undefined,
      mustNot: item.mustNot ?? undefined,
      chat: item.chat ?? undefined,
      mark: item.mark ?? undefined,
      note: item.note ?? undefined,
    });
  }
  return turns;
}
