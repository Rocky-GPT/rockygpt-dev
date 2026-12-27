/**
 * @module lib/run-sources
 * The search results of a run, each written once.
 *
 * The Brain sends every result twice, as a `record` and inside `output`, the text the AI read, and many
 * questions of a chat find the same pages. That was 85% of a 7.7 MB run on 2026-12-27. A file keeps each
 * different result in `sources`, and a lookup names them by index. `unpackReply` gives back the reply as
 * it was sent, to the letter. A lookup that would not come back the same is left as it was sent.
 */

import { brainBody } from './answer-story.ts';

type Json = Record<string, unknown>;

/** One search result. `read` is what the AI read; `record` is what the Brain's checker keeps of it. */
export interface Source {
  record: Json;
  read?: unknown;
}

/** A result's place in a lookup's `output`, by its number in that lookup's `records`. */
const RESULT = '$result';
/** Stands for a `snippet` that is only the first part of the text under `read`. */
const SNIPPET_LENGTH = 'snippetLength';

export class SourceTable {
  sources: Source[] = [];
  private seen = new Map<string, number>();

  place(source: Source): number {
    const key = JSON.stringify(source);
    let index = this.seen.get(key);
    if (index === undefined) {
      index = this.sources.push(source) - 1;
      this.seen.set(key, index);
    }
    return index;
  }
}

function isJson(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** JSON as Python writes it, with a space after each comma and colon. The Brain's `output` looks so. */
function pythonJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(', ')}]`;
  if (!isJson(value)) return JSON.stringify(value);
  return `{${Object.entries(value).map(([key, part]) => `${JSON.stringify(key)}: ${pythonJson(part)}`).join(', ')}}`;
}

/** The text of a result that its snippet is cut from. */
function wholeText(read: unknown): string {
  const text = isJson(read) ? (read.content ?? read.snippet) : undefined;
  return typeof text === 'string' ? text : '';
}

/** Takes the results out of `output`, innermost first, and leaves their numbers there. */
function takeResults(value: unknown, wanted: Set<string>, found: Map<string, Json>): unknown {
  if (Array.isArray(value)) return value.map((part) => takeResults(part, wanted, found));
  if (!isJson(value)) return value;
  const row = Object.fromEntries(Object.entries(value).map(([key, part]) => [key, takeResults(part, wanted, found)]));
  if (typeof row.ref !== 'string' || !wanted.has(row.ref) || found.has(row.ref)) return row;
  const { ref, ...read } = row;
  found.set(ref as string, read);
  return { [RESULT]: ref };
}

function putResults(value: unknown, reads: Map<string, unknown>): unknown {
  if (Array.isArray(value)) return value.map((part) => putResults(part, reads));
  if (!isJson(value)) return value;
  const ref = value[RESULT];
  if (typeof ref === 'string') return { ...(putResults(reads.get(ref), reads) as Json), ref };
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, putResults(part, reads)]));
}

function packLookup(lookup: Json, table: SourceTable, uses: string[]): Json {
  const records = Array.isArray(lookup.records) ? lookup.records.filter(isJson) : [];
  if (typeof lookup.output !== 'string' || records.length === 0) return lookup;
  let output: unknown;
  const reads = new Map<string, Json>();
  try {
    output = takeResults(JSON.parse(lookup.output), new Set(records.map((item) => String(item.ref))), reads);
  } catch {
    return lookup;
  }
  const sources = records.map((item): Source => {
    const { ref, ...record } = item;
    const read = reads.get(String(ref));
    if (read === undefined) return { record };
    const { snippet } = record;
    if (typeof snippet !== 'string' || !snippet || !wholeText(read).startsWith(snippet)) return { record, read };
    const short = Object.entries(record).map(([key, part]) => (key === 'snippet' ? [SNIPPET_LENGTH, snippet.length] : [key, part]));
    return { record: Object.fromEntries(short), read };
  });
  const pack = (place: (source: Source) => number) => ({
    ...lookup,
    records: records.map((item, at) => ({
      ref: item.ref,
      source: place(sources[at]),
      ...(uses[at] && uses[at] !== 'unused' ? { use: uses[at] } : {}),
    })),
    output,
  });
  // Tried on a table of its own first, so a lookup that is left as sent adds nothing to the file.
  const trial = new SourceTable();
  if (JSON.stringify(unpackLookup(pack((source) => trial.place(source)), trial.sources)) !== JSON.stringify(lookup)) return lookup;
  return pack((source) => table.place(source));
}

function unpackLookup(lookup: Json, sources: Source[]): Json {
  // As sent, `output` is text and no record names a source.
  if (typeof lookup.output === 'string' || !Array.isArray(lookup.records)) return lookup;
  if (!lookup.records.every((item) => isJson(item) && sources[Number(item.source ?? -1)])) return lookup;
  const reads = new Map<string, unknown>();
  const records = (lookup.records as Array<{ ref: string; source: number }>).map(({ ref, source }) => {
    const { record, read } = sources[source];
    if (read !== undefined && !reads.has(ref)) reads.set(ref, read);
    const whole = Object.entries(record).map(([key, part]) => (key === SNIPPET_LENGTH ? ['snippet', wholeText(read).slice(0, Number(part))] : [key, part]));
    return { ref, ...Object.fromEntries(whole) };
  });
  return { ...lookup, records, output: pythonJson(putResults(lookup.output, reads)) };
}

function withLookups(raw: Json | undefined, change: (lookup: Json, index: number) => Json): Json | undefined {
  const body = brainBody(raw);
  const trace = body?.trace;
  if (!raw || !body || !isJson(trace) || !Array.isArray(trace.tools)) return raw;
  const changed = { ...body, trace: { ...trace, tools: trace.tools.map((item, index) => (isJson(item) ? change(item, index) : item)) } };
  return body === raw ? changed : { ...raw, upstreamResponse: changed };
}

/** `uses` says, for each lookup, what became of each of its records. */
export function packReply(raw: Json | undefined, table: SourceTable, uses: string[][] = []): Json | undefined {
  return withLookups(raw, (lookup, index) => packLookup(lookup, table, uses[index] ?? []));
}

/** The reply as the Brain sent it. A reply that was never packed comes back as it is. */
export function unpackReply(packed: Json | undefined, sources: Source[] = []): Json | undefined {
  return withLookups(packed, (lookup) => unpackLookup(lookup, sources));
}
