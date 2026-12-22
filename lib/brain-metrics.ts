/**
 * @module lib/brain-metrics
 * What a development Brain reports about a turn: its `metrics` and its `trace` of office lookups.
 *
 * A failed turn keeps the Brain's own body under `upstreamResponse`, so both readers look there too.
 */

type Json = Record<string, unknown>;

function record(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;
}

function rawPayload(raw: Json | undefined): Json | undefined {
  return raw ? record(raw.upstreamResponse) ?? raw : undefined;
}

function parseToolArgs(args: unknown): unknown {
  if (typeof args !== 'string') return args;
  try {
    return JSON.parse(args) as unknown;
  } catch {
    return { raw: args };
  }
}

export function brainMetrics(raw: Json | undefined): Json | undefined {
  const existing = record(raw?.metrics) ?? record(record(raw?.upstreamResponse)?.metrics);
  if (existing) return existing;

  const payload = rawPayload(raw);
  const traceObj = record(payload?.trace);
  if (!traceObj) return undefined;

  const out: Json = {
    decidedBy: typeof traceObj.path === 'string' ? traceObj.path : 'agent',
  };
  if (typeof traceObj.calls_made === 'number') out.modelCalls = traceObj.calls_made;
  if (typeof traceObj.spent_nusd === 'number') {
    out.spentUsd = Number((traceObj.spent_nusd / 1_000_000_000).toFixed(6));
  }
  if (typeof payload?.model === 'string') out.model = payload.model;
  if (typeof payload?.release_version === 'string') out.releaseVersion = payload.release_version;
  if (typeof traceObj.reason === 'string') out.reason = traceObj.reason;
  return out;
}

/** The office lookups a development Brain reports, or undefined when it sent none. */
export function brainTrace(raw: Json | undefined): unknown[] | undefined {
  if (Array.isArray(raw?.trace)) return raw.trace;
  const wrapped = record(raw?.upstreamResponse)?.trace;
  if (Array.isArray(wrapped)) return wrapped;

  const traceObj = record(raw?.trace) ?? record(wrapped);
  if (!traceObj || !Array.isArray(traceObj.tools)) return undefined;
  return traceObj.tools.map((item) => {
    const entry = record(item);
    if (!entry) return item;
    return {
      tool: entry.tool ?? entry.name ?? 'tool',
      arguments: parseToolArgs(entry.args ?? entry.arguments),
      status: typeof entry.status === 'string' ? entry.status : 'ok',
    };
  });
}
