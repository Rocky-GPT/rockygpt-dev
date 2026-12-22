export interface ChatMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * What POST /v1/chat is sent: the most recent part of the conversation, oldest
 * first and ending with the new question, and how many earlier messages were left
 * out. Not the whole conversation once it outgrows the window below; the Brain is
 * told so, because on 09-29 a request that had silently lost Q4–Q6 let the writer
 * and reviewer approve "I didn't give you a departure time".
 */
export interface ChatRequestBody {
  messages: ChatMessageInput[];
  /**
   * Earlier conversation messages this app did not send. Present only when above
   * zero: an older Brain rejects unknown keys with 422.
   */
  omittedMessages?: number;
}

export interface ComposerState {
  message: string;
}

export interface ValidationProblem {
  field: string;
  detail: string;
}

export function validate(state: ComposerState): ValidationProblem[] {
  return state.message.trim() ? [] : [{ field: 'message', detail: 'is required' }];
}

/**
 * How much of a chat travels with each new question. These numbers and the rules below are the
 * student site's own (rockygpt-ui lib/chat-conversation.ts, `buildChatRequest`), so a bulk run tests
 * the memory that a student gets. Change both together.
 */
export const HISTORY_MESSAGES = 80;
export const HISTORY_CHARACTERS = 24_000;
/** An old answer is clipped, not dropped: its opening is what later questions refer to. */
export const OLD_MESSAGE_CHARACTERS = 4_000;
/** The latest answer goes whole, up to the Brain's own limit for one message. */
export const LATEST_ANSWER_CHARACTERS = 16_000;
export const HISTORY_BYTES = 60 * 1024;
/** What the student site puts in the place of an answer that never came. */
export const FAILED_TURN_MESSAGE = 'The previous request failed. No answer was delivered.';

const encoder = new TextEncoder();

/** One message of the chat so far. A failed turn's answer has `isError`. */
export interface HistoryMessage extends ChatMessageInput {
  isError?: boolean;
}

function clip(message: ChatMessageInput, limit: number): ChatMessageInput {
  if (message.content.length <= limit) return message;
  const marker = `… [rest of this earlier ${message.role === 'assistant' ? 'answer' : 'message'} not sent]`;
  return { role: message.role, content: `${message.content.slice(0, limit - marker.length).trimEnd()}${marker}` };
}

function requestBody(messages: ChatMessageInput[], omittedMessages: number): ChatRequestBody {
  return omittedMessages > 0 ? { messages, omittedMessages } : { messages };
}

/** The request for a new question: as much of the chat as fits, newest first, and the question. */
export function buildChatRequest(chat: readonly HistoryMessage[], question: string): ChatRequestBody {
  const latestAnswer = chat.findLastIndex((message) => message.role === 'assistant' && !message.isError && message.content);
  const history = chat.flatMap<ChatMessageInput>((message, index) => {
    if (message.isError) return [{ role: 'assistant', content: FAILED_TURN_MESSAGE }];
    if (!message.content) return [];
    const limit = index === latestAnswer ? LATEST_ANSWER_CHARACTERS : OLD_MESSAGE_CHARACTERS;
    return [clip({ role: message.role, content: message.content }, limit)];
  });

  const current: ChatMessageInput = { role: 'user', content: question.trim() };
  let kept: ChatMessageInput[] = [];
  let characters = HISTORY_CHARACTERS - current.content.length;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (kept.length >= HISTORY_MESSAGES - 1 || message.content.length > characters) break;
    kept.unshift(message);
    characters -= message.content.length;
  }
  // The Brain requires a chat to open with a question, so a window that starts in the middle of an
  // exchange drops the orphaned answer.
  const dropOrphan = () => {
    while (kept.length > 0 && kept[0].role !== 'user') kept = kept.slice(1);
  };
  dropOrphan();
  let request = requestBody([...kept, current], history.length - kept.length);
  while (kept.length > 0 && encoder.encode(JSON.stringify(request)).byteLength > HISTORY_BYTES) {
    kept = kept.slice(1);
    dropOrphan();
    request = requestBody([...kept, current], history.length - kept.length);
  }
  return request;
}

/** Whether a 422 is an older Brain refusing omittedMessages as an unknown field. */
export function refusesOmittedMessages(body: string): boolean {
  try {
    const detail = (JSON.parse(body) as { detail?: unknown }).detail;
    return (
      Array.isArray(detail) &&
      detail.some(
        (item) =>
          !!item &&
          typeof item === 'object' &&
          (item as { type?: unknown }).type === 'extra_forbidden' &&
          Array.isArray((item as { loc?: unknown }).loc) &&
          ((item as { loc: unknown[] }).loc.at(-1) === 'omittedMessages')
      )
    );
  } catch {
    return false;
  }
}

/** The same request without omittedMessages, or null if it had none to remove. */
export function withoutOmittedMessages(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !('omittedMessages' in parsed)) return null;
    const rest = { ...parsed };
    delete rest.omittedMessages;
    return JSON.stringify(rest);
  } catch {
    return null;
  }
}
