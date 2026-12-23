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

/** A run's id and file name, such as `2026-12-22T14-05-09-fresh-practice`. */
export function runName(startedAt: Date, set: string): string {
  const label = set.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '');
  return `${startedAt.toISOString().slice(0, 19).replaceAll(':', '-')}-${label || 'questions'}`;
}

export function isRunName(value: unknown): value is string {
  return typeof value === 'string' && /^20\d\d-\d\d-\d\dT[\d-]{8}-[a-z0-9-]{1,60}$/.test(value);
}
