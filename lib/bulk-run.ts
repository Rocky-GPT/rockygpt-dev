/**
 * @module lib/bulk-run
 * A bulk run's shared logic: which chats it holds, how they are sent, and what a saved run is called.
 */

export interface BulkQuestion {
  question: string;
  /** What a good reply says and what it must not say, from a question set that has them. */
  expected?: string;
  mustNot?: string;
}

export interface BulkPlan {
  name: string;
  /** Each chat is asked in order, and every question carries the chat before it, as on the student site. */
  chats: BulkQuestion[][];
  /** Chats at the same time. */
  atOnce: number;
  /** The pause between two questions of one chat. */
  delayMs: number;
}

/** Chats at the same time. A v4 Brain works on 40 answers at once (16 before 2026-12-23). */
export const AT_ONCE_CHOICES = [1, 4, 8];

/** A line of dashes: the questions after it are a new chat that remembers nothing. */
export const NEW_CHAT_LINE = '---';

/**
 * The chats in the runner's box: one question on each line, and `---` between two chats. Blank lines
 * and # comments are skipped. Without memory every question is a chat of its own.
 */
export function chatsFrom(text: string, remember: boolean, known: ReadonlyMap<string, BulkQuestion> = new Map()): BulkQuestion[][] {
  const chats: BulkQuestion[][] = [[]];
  for (const line of text.split('\n').map((part) => part.trim())) {
    if (/^-{3,}$/.test(line)) chats.push([]);
    else if (line && !line.startsWith('#')) chats[chats.length - 1].push(known.get(line) ?? { question: line });
  }
  const filled = chats.filter((chat) => chat.length > 0);
  return remember ? filled : filled.flat().map((item) => [item]);
}

/** Runs `work` on every item, at most `atOnce` at a time, in order. A stop starts no new item. */
export async function runPool<T>(
  items: T[],
  atOnce: number,
  signal: AbortSignal,
  work: (item: T, index: number) => Promise<void>
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !signal.aborted) {
      const index = next;
      next += 1;
      await work(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker));
}

/** Waits, or returns at once when the run is stopped. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done);
  });
}

const NAME = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d - (?=[A-Za-z0-9])[A-Za-z0-9 -]{1,80}$/;
/** Runs from before December 28, 2026, such as `2026-12-22T14-05-09-fresh-practice`, in UTC. */
const OLD_NAME = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[a-z0-9-]{1,60}$/;

/**
 * A run's id and file name, such as `2026-12-22 14.05.09 - Fresh practice - 45 questions`. The local time comes
 * first, in 24 hours, so that files sorted by name are sorted by time. The seconds keep two runs apart.
 */
export function runName(startedAt: Date, set: string, questions?: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [startedAt.getFullYear(), two(startedAt.getMonth() + 1), two(startedAt.getDate())].join('-');
  const time = [startedAt.getHours(), startedAt.getMinutes(), startedAt.getSeconds()].map(two).join('.');
  const label = set.replace(/[^A-Za-z0-9]+/g, ' ').trim().slice(0, 50).trim();
  const count = questions === undefined ? '' : `${questions} question${questions === 1 ? '' : 's'}`;
  return [`${day} ${time}`, label, count].filter(Boolean).join(' - ');
}

export function isRunName(value: unknown): value is string {
  return typeof value === 'string' && (NAME.test(value) || OLD_NAME.test(value));
}

/** When a run started and what it is called, from its name. */
export function readRunName(name: string): { startedAt: Date; label: string } {
  const old = OLD_NAME.test(name);
  const startedAt = new Date(`${name.slice(0, 10)}T${name.slice(11, 19).replace(/[.-]/g, ':')}${old ? 'Z' : ''}`);
  return { startedAt, label: name.slice(old ? 20 : 22) };
}
