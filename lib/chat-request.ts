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
export const HISTORY_MESSAGES = 1_000;
export const HISTORY_CHARACTERS = 100_000;
/** The answer before the latest one and any old question are clipped at this, not dropped. */
export const OLD_MESSAGE_CHARACTERS = 4_000;
/** An older answer keeps its own words, without the pages it quoted. */
export const OLD_ANSWER_CHARACTERS = 1_000;
/** The latest answer goes whole, up to the Brain's own limit for one message. */
export const LATEST_ANSWER_CHARACTERS = 16_000;
/** What the student wrote before the window opens still travels, as a list of about this size. */
export const EARLIER_CHARACTERS = 60_000;
/** A line of that list, as long as there is room for all of them. */
const EARLIER_LINE = 300;
export const EARLIER_MESSAGES = 'Earlier in this chat I wrote these messages, oldest first:';
export const EARLIER_ANSWERS = '[The answers to those messages are not sent again.]';
export const HISTORY_BYTES = 360 * 1024;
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

/** v4 prints a page below its own words as `[Title](link)`, two spaces and the quote on the next line. */
const QUOTED_PAGE = /(?:^|\n\n)\[((?:\\.|[^\]\\\n])+)\]\(https?:\/\/\S+\) {2}\n/g;

/** An older answer without its quotes: they filled the whole window after eleven answers. */
function withoutQuotes(answer: ChatMessageInput): ChatMessageInput {
  const pages = [...answer.content.matchAll(QUOTED_PAGE)];
  const said = answer.content.slice(0, pages[0]?.index).trim();
  if (pages.length === 0 || !said) return clip(answer, OLD_ANSWER_CHARACTERS);
  const titles = [...new Set(pages.map((page) => page[1].split(' || ')[0].slice(0, 80)))].slice(0, 3);
  const { content } = clip({ role: answer.role, content: said }, OLD_ANSWER_CHARACTERS);
  return { role: answer.role, content: `${content}\n[quotes from ${titles.join('; ')} not sent again]` };
}

function requestBody(messages: ChatMessageInput[], omittedMessages: number): ChatRequestBody {
  return omittedMessages > 0 ? { messages, omittedMessages } : { messages };
}

/**
 * What the student wrote before the window, as exchanges, oldest first. No message is ever left
 * out: when the list gets too long, all its lines get shorter by the same measure.
 */
function earlierMessages(older: ChatMessageInput[]): { exchanges: ChatMessageInput[]; listed: number } {
  const texts = older
    .filter((message) => message.role === 'user')
    .map((message) => message.content.replace(/\s+/g, ' ').trim());
  let longest = EARLIER_LINE;
  let lines: string[];
  do {
    lines = texts.map((text) => `\n- ${text.length > longest ? `${text.slice(0, longest - 1)}…` : text}`);
    longest = Math.floor(longest * 0.8);
  } while (longest > 1 && lines.reduce((total, line) => total + line.length, 0) > EARLIER_CHARACTERS);

  const lists: string[] = [];
  for (const line of lines) {
    const last = lists.at(-1);
    if (last === undefined || last.length + line.length > LATEST_ANSWER_CHARACTERS) lists.push(EARLIER_MESSAGES + line);
    else lists[lists.length - 1] += line;
  }
  return {
    exchanges: lists.flatMap<ChatMessageInput>((content) => [
      { role: 'user', content },
      { role: 'assistant', content: EARLIER_ANSWERS },
    ]),
    listed: lines.length,
  };
}

function fits(request: ChatRequestBody): boolean {
  const characters = request.messages.reduce((total, message) => total + message.content.length, 0);
  return (
    request.messages.length <= HISTORY_MESSAGES &&
    characters <= HISTORY_CHARACTERS &&
    encoder.encode(JSON.stringify(request)).byteLength <= HISTORY_BYTES
  );
}

/**
 * The request for a new question. The two newest answers keep the pages they quoted. When the chat
 * is still too long, everything before a window shrinks to a list of what the student wrote.
 */
export function buildChatRequest(chat: readonly HistoryMessage[], question: string): ChatRequestBody {
  const answers = chat.flatMap((message, index) =>
    message.role === 'assistant' && !message.isError && message.content ? [index] : []
  );
  const history = chat
    .flatMap<ChatMessageInput>((message, index) => {
      if (message.isError) return [{ role: 'assistant', content: FAILED_TURN_MESSAGE }];
      const { role, content } = message;
      if (!content) return [];
      if (index === answers.at(-1)) return [clip({ role, content }, LATEST_ANSWER_CHARACTERS)];
      if (role === 'user' || index === answers.at(-2)) return [clip({ role, content }, OLD_MESSAGE_CHARACTERS)];
      return [withoutQuotes({ role, content })];
    })
    .flatMap<ChatMessageInput>((message, index, sent) =>
      // The Brain refuses two questions in a row, so a missing answer keeps its place.
      message.role === 'user' && sent[index + 1]?.role !== 'assistant'
        ? [message, { role: 'assistant', content: FAILED_TURN_MESSAGE }]
        : [message]
    );

  const current: ChatMessageInput = { role: 'user', content: question.trim() };
  for (let start = 0; start <= history.length; start += 1) {
    // The Brain requires a chat to open with a question.
    if (start < history.length && history[start].role !== 'user') continue;
    const { exchanges, listed } = earlierMessages(history.slice(0, start));
    const request = requestBody([...exchanges, ...history.slice(start), current], start - listed);
    if (fits(request)) return request;
  }
  return requestBody([current], history.length);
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
