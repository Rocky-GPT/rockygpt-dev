/**
 * @module lib/turn-export
 * The Ask & Inspect turns as the export and the saved runs write them.
 *
 * The file is read by whoever debugs a turn later, often an AI with only the file: it says when
 * each turn ran, which data answered, how long it took, why the answer came out as it did, how a
 * person marked it, and what the Brain sent, with its `trace` as sent.
 *
 * The conversation's messages are listed once, and each turn names them by index. A 30-turn export
 * on 09-28 was 445 KB, and 40% of it was the same history again.
 */

import type { Turn } from '../components/ask/types.ts';
import { brainBody, readStory } from './answer-story.ts';
import type { ChatMessageInput } from './chat-request.ts';

/** What the conversation's turns share: each message, once. */
export class ExportTables {
  messages: ChatMessageInput[] = [];
  private seen = new Map<string, number>();

  /** A message's place in `messages`, adding it the first time it is seen. */
  message(message: ChatMessageInput): number {
    const key = JSON.stringify([message.role, message.content]);
    let index = this.seen.get(key);
    if (index === undefined) {
      index = this.messages.push(message) - 1;
      this.seen.set(key, index);
    }
    return index;
  }
}

export function exportTurn(turn: Turn, tables: ExportTables = new ExportTables()) {
  const story = readStory({ raw: turn.raw, failure: turn.failure });
  const settled = turn.status !== 'pending';
  return {
    question: turn.question,
    // A bulk run sends each question alone unless history was kept; say so, since a
    // follow-up graded without its history read as the bot forgetting (09-28).
    sentWith:
      turn.request.messages.length > 1 || turn.request.omittedMessages
        ? `${turn.request.messages.length - 1} earlier message${
            turn.request.messages.length === 2 ? '' : 's'
          }` +
          (turn.request.omittedMessages ? ` (${turn.request.omittedMessages} older not sent)` : '')
        : turn.bulk
          ? 'no history (first question of its chat in a bulk run)'
          : 'no history (first question)',
    status: turn.status,
    httpStatus: turn.httpStatus,
    failure: turn.failure ?? null,
    // Read from the Brain's trace by lib/answer-story.ts. A person's verdict is `mark`.
    why: settled ? { code: story.why.code, label: story.why.label, text: story.why.text } : null,
    suspects: settled ? story.suspects : [],
    records: { found: story.found, used: story.used },
    mark: turn.mark ?? null,
    note: turn.note ?? null,
    expected: turn.expected ?? null,
    mustNot: turn.mustNot ?? null,
    // Which chat of a bulk run it belongs to. The questions of one chat share its memory.
    chat: turn.chat ?? null,
    sentAt: new Date(turn.startedAt).toISOString(),
    finishedAt: turn.finishedAt === undefined ? null : new Date(turn.finishedAt).toISOString(),
    timing: { totalMs: turn.latencyMs ?? null, brainMs: story.brainMs ?? null, browser: turn.timing ?? null },
    usd: story.usd ?? null,
    brain: { release: story.release ?? null, model: story.model ?? null },
    requestId: turn.requestId,
    // Indexes into the export's `messages`, oldest first; the last is this question.
    request: { ...turn.request, messages: turn.request.messages.map((m) => tables.message(m)) },
    // The Brain's reply as sent. Only a development Brain adds a `trace`.
    response: turn.raw,
  };
}

/** Every turn, with the messages they share listed once. Compact JSON. */
export function exportConversation(
  turns: Turn[],
  exportedAt: Date = new Date(),
  about: Record<string, unknown> = {}
): string {
  const tables = new ExportTables();
  const exported = turns.map((turn) => exportTurn(turn, tables));
  return JSON.stringify({
    exportedAt: exportedAt.toISOString(),
    ...about,
    // Each turn's `request.messages` are indexes into `messages`.
    messages: tables.messages,
    turns: exported,
  });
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

/** The turns of an export or a saved run, to look at again. Null when the file is not one. */
export function turnsFromExport(body: unknown, newId: () => string): Turn[] | null {
  const file = body as { turns?: unknown; messages?: unknown } | null;
  if (!file || !Array.isArray(file.turns) || !Array.isArray(file.messages)) return null;
  const messages = file.messages as ChatMessageInput[];
  const turns: Turn[] = [];
  for (const item of file.turns as ReturnType<typeof exportTurn>[]) {
    const sent = item?.request?.messages?.map((index) => messages[index]);
    if (typeof item?.question !== 'string' || !sent?.length || sent.some((message) => !message)) return null;
    const request = { ...item.request, messages: sent };
    turns.push({
      localId: newId(),
      question: item.question,
      request,
      requestText: JSON.stringify(request),
      // A question that was still waiting when the file was made never got its answer here.
      status: item.status === 'ok' || item.status === 'declined' ? item.status : 'failed',
      httpStatus: item.httpStatus,
      raw: item.response,
      requestId: item.requestId,
      failure: item.failure ?? undefined,
      startedAt: Date.parse(item.sentAt) || 0,
      finishedAt: item.finishedAt ? Date.parse(item.finishedAt) : undefined,
      latencyMs: item.timing?.totalMs ?? undefined,
      bulk: true,
      expected: item.expected ?? undefined,
      mustNot: item.mustNot ?? undefined,
      chat: item.chat ?? undefined,
      mark: item.mark ?? undefined,
      note: item.note ?? undefined,
    });
  }
  return turns;
}
