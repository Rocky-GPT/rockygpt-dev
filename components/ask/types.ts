import type { ChatRequestBody, HistoryMessage } from '@/lib/chat-request';
import type { BrainMatch } from '@/lib/turn-export';

/** How a turn came out, once it has. `pending` is not one of these. */
export type TurnOutcome = 'ok' | 'declined' | 'failed';

/**
 * The outcome from the Brain's own answer status, not the HTTP code: a 30-turn run on 09-28 read
 * as 30 "Answered" while the Brain said 18 answered, 4 partial and 8 unavailable. `partial` and
 * `clarification` stay `ok`; the raw status still shows beside it.
 */
export function turnOutcome(httpStatus: number, body: unknown): TurnOutcome {
  if (httpStatus < 200 || httpStatus >= 300) return 'failed';
  const status =
    body && typeof body === 'object' ? (body as Record<string, unknown>).status : undefined;
  return status === 'unavailable' ? 'declined' : 'ok';
}

/**
 * What a finished turn adds to its chat, as the student site keeps it: the question and its answer,
 * or the question and a mark that the answer failed.
 */
export function historyOf(turn: Turn): HistoryMessage[] {
  if (turn.status === 'pending') return [];
  const answer = typeof turn.raw?.answer === 'string' ? turn.raw.answer.trim() : '';
  const failed = turn.status === 'failed' || !answer;
  return [
    { role: 'user', content: turn.question },
    failed ? { role: 'assistant', content: '', isError: true } : { role: 'assistant', content: answer },
  ];
}

/** A typed chat's history: every finished turn but the bulk runner's, which are
 * never replayed as the history of a typed question. */
export function conversationHistory(turns: Turn[]): HistoryMessage[] {
  return turns.flatMap((turn) => (turn.bulk ? [] : historyOf(turn)));
}

/** A person's own verdict on an answer. The page never sets one by itself. */
export type Mark = 'right' | 'wrong';

/**
 * One asked question and everything that came back.
 *
 * `rawText` and `raw` are both kept. The parsed object is what every panel
 * reads; the bytes are the answer to "what did the wire actually say", which a
 * stringify round-trip does not preserve — number formatting and key order both
 * change. On a turn that went wrong that difference is sometimes the finding.
 */
export interface Turn {
  localId: string;
  question: string;
  /** The parsed request plus its exact serialized bytes. */
  request: ChatRequestBody;
  requestText: string;
  /**
   * `declined` is the Brain answering that it can't: status `unavailable`, from a
   * guard or a fact it could not verify. Nothing broken, and its reply is kept.
   * `failed` is the system: an unreachable brain, campus data down, a crash.
   */
  status: 'pending' | TurnOutcome;
  httpStatus?: number;
  rawText?: string;
  raw?: Record<string, unknown>;
  /** From the response header, falling back to the body. Joins to the log row. */
  requestId?: string;
  failure?: string;
  startedAt: number;
  finishedAt?: number;
  latencyMs?: number;
  /** Monotonic browser boundaries; all times are integer microseconds from Send. */
  timing?: {
    totalUs: number;
    preparedUs: number;
    headersUs?: number;
    bodyUs?: number;
    brainTotalUs?: number;
  };
  /** The Brain that answered beside the live one, as last read when the answer came. */
  brains?: BrainMatch;
  /** The bulk run that sent it; never replayed as a typed question's history. */
  bulk?: boolean;
  runId?: string;
  /** Which chat of the run it belongs to, counted from 1. */
  chat?: number;
  /** What a good reply says, from a question set that has one. Never sent to the Brain. */
  expected?: string;
  mustNot?: string;
  mark?: Mark;
  note?: string;
}
