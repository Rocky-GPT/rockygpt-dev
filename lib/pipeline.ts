/**
 * @module lib/pipeline
 * The stages a turn went through, read from what the Brain sent back for it: who did each one (the
 * AI model or plain code), what it produced and how long it took. Every line is a field of the
 * response; this only reads, it decides nothing.
 */

import { brainMetrics, brainTrace } from './brain-metrics.ts';
import { derivedText, factPacketOf, replacedFactIds, writerInputOf } from './fact-packet.ts';
import type { InspectorTab } from './inspector-tabs.ts';

export type StageId =
  | 'question'
  | 'model'
  | 'lookup'
  | 'answer'
  | 'metadata'
  | 'worked_out'
  | 'packet'
  | 'writer_input'
  | 'writer';
export type Doer = 'student' | 'AI model' | 'plain code' | 'not built';
/** `not_built` is a stage the design has and the Brain does not run yet. */
export type StageState = 'done' | 'skipped' | 'failed' | 'not_built';

export interface PipelineStage {
  id: StageId;
  title: string;
  doer: Doer;
  state: StageState;
  summary: string;
  details: Array<{ label: string; value: string }>;
  /** The tab that holds this stage in full. */
  open?: InspectorTab;
}

export interface PipelineInput {
  raw: Record<string, unknown> | undefined;
  question: string;
  /** Messages sent before the question. */
  earlierMessages: number;
  failed: boolean;
  failure?: string;
  /** Microseconds per kind of work, when the turn was timed. */
  totalsUs?: Partial<Record<'model' | 'ledger' | 'lookup' | 'brain' | 'network' | 'unrecorded', number>>;
  /** Measured total browser duration in microseconds. */
  totalUs?: number;
  /** Measured total browser duration in milliseconds. */
  latencyMs?: number;
  requestId?: string;
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rawPayload(raw: Json | undefined): Json | undefined {
  if (!raw) return undefined;
  return isRecord(raw.upstreamResponse) ? raw.upstreamResponse : raw;
}

const size = (value: unknown): number => JSON.stringify(value).length;

/** A time as a person reads it: 117 ms, 5.57 s. */
export function pipelineTime(us: number): string {
  return us >= 1_000_000 ? `${(us / 1_000_000).toFixed(2)} s` : `${Math.max(1, Math.round(us / 1_000))} ms`;
}

function clip(text: string, length: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function formatCost(nusd: number): string {
  const usd = nusd / 1_000_000_000;
  if (usd === 0) return '$0.0000';
  return usd >= 0.001 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(6)}`;
}

function v4OrderSummary(call: Json): string {
  const tool = typeof call.tool === 'string' ? call.tool : 'tool';
  const args = isRecord(call.arguments) ? call.arguments : {};
  const preview =
    typeof args.query === 'string'
      ? `“${clip(args.query, 40)}”`
      : typeof args.url === 'string'
        ? clip(args.url, 40)
        : typeof args.kind === 'string'
          ? args.kind
          : typeof args.category === 'string'
            ? args.category
            : Object.values(args).find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  return preview ? `${tool}(${preview})` : `${tool}()`;
}

/** The order the model wrote for one legacy lookup: what, of which office, for which day. */
function orderText(call: Json): string {
  const args = isRecord(call.arguments) ? call.arguments : {};
  const fields = Array.isArray(args.fields) ? args.fields.filter((f): f is string => typeof f === 'string') : [];
  const query = typeof args.query === 'string' ? args.query : '';
  const day = typeof args.day === 'string' ? `, day ${args.day}` : '';
  return `${fields.join(', ') || 'details'} of “${query}”${day}`;
}

/** How one lookup ended, in a few words; the card under the stage shows the whole path. */
function endText(call: Json): string {
  const path = Array.isArray(call.path) ? call.path.filter(isRecord) : [];
  const last = path[path.length - 1];
  const office = last ? (typeof last.label === 'string' ? last.label : String(last.id)) : undefined;
  const status = typeof call.status === 'string' ? call.status.replaceAll('_', ' ') : 'unknown';
  if (call.status === 'ambiguous' && Array.isArray(call.candidates)) {
    return `ambiguous: ${call.candidates.map(String).join(' or ')}`;
  }
  return office && call.status === 'ok' ? office : `${office ? `${office}, ` : ''}${status}`;
}

function v4PipelineStages(input: PipelineInput, payload: Json, traceObj: Json): PipelineStage[] {
  const calls = (brainTrace(input.raw) ?? []).filter(isRecord);
  const citations = Array.isArray(payload.citations) ? payload.citations : [];
  const answer = typeof payload.answer === 'string' ? payload.answer : '';
  const status = typeof payload.status === 'string' ? payload.status : undefined;
  const path = typeof traceObj.path === 'string' ? traceObj.path : 'agent';
  const codeOnlyPath =
    path === 'safety' || path === 'safety_busy' || path === 'safety_store_unavailable' || path === 'store_unavailable';
  const groundingRejected = traceObj.reason === 'grounding_rejected';
  const modelCalls =
    typeof traceObj.calls_made === 'number'
      ? traceObj.calls_made
      : typeof traceObj.llm_calls === 'number'
        ? traceObj.llm_calls
        : undefined;
  const spentNusd = typeof traceObj.spent_nusd === 'number' ? traceObj.spent_nusd : undefined;
  const pricingMultiplier =
    typeof traceObj.pricing_multiplier === 'number' ? traceObj.pricing_multiplier : undefined;
  const releaseVersion = typeof payload.release_version === 'string' ? payload.release_version : undefined;
  const requestId =
    input.requestId ?? (typeof payload.requestId === 'string' ? payload.requestId : undefined);
  const latencyUs =
    typeof input.totalUs === 'number'
      ? input.totalUs
      : typeof input.latencyMs === 'number'
        ? Math.round(input.latencyMs * 1_000)
        : undefined;

  const stages: PipelineStage[] = [];

  stages.push({
    id: 'question',
    title: 'Question',
    doer: 'student',
    state: 'done',
    summary: `“${clip(input.question, 90)}”`,
    details:
      input.earlierMessages > 0
        ? [{ label: 'earlier messages sent with it', value: String(input.earlierMessages) }]
        : [],
    open: 'raw',
  });

  const modelDetails: Array<{ label: string; value: string }> = [];
  if (typeof payload.model === 'string') modelDetails.push({ label: 'model', value: payload.model });
  modelDetails.push({ label: 'path', value: path.replaceAll('_', ' ') });
  if (modelCalls !== undefined) modelDetails.push({ label: 'model calls', value: String(modelCalls) });
  if (typeof traceObj.situation === 'string') {
    modelDetails.push({ label: 'situation', value: traceObj.situation.replaceAll('_', ' ') });
  }
  if (typeof traceObj.reason === 'string') {
    modelDetails.push({ label: 'reason', value: traceObj.reason.replaceAll('_', ' ') });
  }
  if (typeof traceObj.error === 'string') {
    modelDetails.push({ label: 'error', value: traceObj.error.replaceAll('_', ' ') });
  }

  let modelSummary = 'Answered directly without calling tools.';
  if (path === 'safety' || path === 'safety_busy' || path === 'safety_store_unavailable') {
    modelSummary = 'Safety rules handled this reply with no model call.';
  } else if (path === 'store_unavailable') {
    modelSummary = 'Campus store was unavailable; no model call was made.';
  } else if (path === 'safety_fallback') {
    modelSummary = 'Safety fallback used after the model could not verify an answer.';
  } else if (path === 'error') {
    modelSummary =
      typeof traceObj.error === 'string'
        ? `Turn stopped with ${traceObj.error.replaceAll('_', ' ')}.`
        : input.failure
          ? clip(input.failure, 140)
          : 'The turn failed before finishing.';
  } else if (calls.length > 0) {
    modelSummary = `Ordered ${calls.map(v4OrderSummary).join('; ')}`;
  }

  stages.push({
    id: 'model',
    title: 'Model / Order',
    doer: codeOnlyPath ? 'plain code' : 'AI model',
    state: path === 'error' || (input.failed && calls.length === 0) ? 'failed' : 'done',
    summary: modelSummary,
    details: modelDetails,
  });

  const toolNames = [
    ...new Set(calls.map((call) => (typeof call.tool === 'string' ? call.tool : 'tool'))),
  ];
  stages.push({
    id: 'lookup',
    title: 'Tool Lookups',
    doer: 'plain code',
    state: calls.length > 0 ? 'done' : 'skipped',
    summary:
      calls.length > 0
        ? `${plural(calls.length, 'tool lookup', 'tool lookups')} executed.`
        : 'No tool lookups were run.',
    details: toolNames.length > 0 ? [{ label: 'tools', value: toolNames.join(', ') }] : [],
  });

  const answerDetails: Array<{ label: string; value: string }> = [];
  if (status) answerDetails.push({ label: 'status', value: status.replaceAll('_', ' ') });
  answerDetails.push({ label: 'citations', value: String(citations.length) });
  if (groundingRejected) answerDetails.push({ label: 'grounding', value: 'rejected' });

  let answerSummary = 'No answer text in this response.';
  if (groundingRejected) {
    answerSummary = 'Grounding check rejected the draft; returned safe fallback.';
  } else if (input.failed || path === 'error') {
    answerSummary = answer !== '' ? `Fallback reply (${status ?? 'error'}).` : 'No answer text in this response.';
  } else if (answer !== '') {
    answerSummary =
      citations.length > 0
        ? `Published verified answer with ${plural(citations.length, 'citation', 'citations')}.`
        : 'Published answer with no citations.';
  }

  stages.push({
    id: 'answer',
    title: 'Answer / Citations',
    doer: 'plain code',
    state: input.failed || path === 'error' ? 'failed' : answer !== '' ? 'done' : 'skipped',
    summary: answerSummary,
    details: answerDetails,
    open: 'answer',
  });

  const metaParts: string[] = [];
  const metaDetails: Array<{ label: string; value: string }> = [];
  if (spentNusd !== undefined) {
    const cost = formatCost(spentNusd);
    metaParts.push(`Cost ${cost}`);
    metaDetails.push({ label: 'cost', value: cost });
  }
  if (pricingMultiplier !== undefined) {
    metaDetails.push({ label: 'pricing multiplier', value: `${pricingMultiplier}×` });
  }
  if (latencyUs !== undefined) {
    const latency = pipelineTime(latencyUs);
    metaParts.push(`Latency ${latency}`);
    metaDetails.push({ label: 'latency', value: latency });
  }
  if (releaseVersion) {
    metaParts.push(`Release ${releaseVersion}`);
    metaDetails.push({ label: 'release', value: releaseVersion });
  }
  if (requestId) {
    metaDetails.push({ label: 'request id', value: requestId });
  }

  stages.push({
    id: 'metadata',
    title: 'Cost / Latency / Release',
    doer: 'plain code',
    state: 'done',
    summary: metaParts.length > 0 ? metaParts.join(' · ') : 'No cost, latency, or release metadata reported.',
    details: metaDetails,
    open: 'raw',
  });

  return stages;
}

/** The stages of one turn, in the order they ran. */
export function pipelineStages(input: PipelineInput): PipelineStage[] {
  const { raw, totalsUs } = input;
  const payload = rawPayload(raw);
  const traceObj = payload ? (isRecord(payload.trace) ? payload.trace : undefined) : undefined;
  if (payload && traceObj) {
    return v4PipelineStages(input, payload, traceObj);
  }

  const metrics = brainMetrics(raw);
  const calls = (brainTrace(raw) ?? []).filter(isRecord);
  const orders = calls.filter((call) => isRecord(call.arguments) && call.tool !== 'emergency_contacts');
  const packet = factPacketOf(raw);
  const writerInput = writerInputOf(raw);
  const answer = typeof raw?.answer === 'string' ? raw.answer : '';
  const phraseFloor = metrics?.decidedBy === 'phrase_floor';
  const errorCode = typeof metrics?.errorCode === 'string' ? metrics.errorCode.replaceAll('_', ' ') : undefined;
  const stages: PipelineStage[] = [];

  stages.push({
    id: 'question',
    title: 'Question',
    doer: 'student',
    state: 'done',
    summary: `“${clip(input.question, 90)}”`,
    details: input.earlierMessages > 0 ? [{ label: 'earlier messages sent with it', value: String(input.earlierMessages) }] : [],
    open: 'raw',
  });

  const model: PipelineStage = {
    id: 'model',
    title: 'Order slip',
    doer: phraseFloor ? 'plain code' : 'AI model',
    state: 'done',
    summary: '',
    details: [],
  };
  if (phraseFloor) {
    model.summary = 'The danger phrase list decided this reply, with no model call.';
  } else if (input.failed && calls.length === 0 && !packet) {
    model.state = 'failed';
    model.summary = input.failure ? clip(input.failure, 140) : 'The turn failed before the model finished.';
  } else if (orders.length > 0) {
    model.summary = `Asked for ${orders.map(orderText).join('; ')}`;
  } else {
    model.summary = 'Answered without looking anything up.';
  }
  if (typeof metrics?.modelCalls === 'number') {
    model.details.push({ label: 'model calls', value: String(metrics.modelCalls) });
  }
  if (typeof metrics?.committedNusd === 'number' && metrics.committedNusd > 0) {
    model.details.push({ label: 'spend', value: `$${(metrics.committedNusd / 1e9).toFixed(4)}` });
  }
  if (typeof metrics?.decidedBy === 'string' && metrics.decidedBy !== 'model') {
    model.details.push({ label: 'decided by', value: metrics.decidedBy.replaceAll('_', ' ') });
  }
  if (typeof metrics?.situation === 'string') {
    model.details.push({ label: 'kind of emergency', value: metrics.situation.replaceAll('_', ' ') });
  }
  if (totalsUs?.model) model.details.push({ label: 'AI model time', value: pipelineTime(totalsUs.model) });
  if (totalsUs?.ledger) model.details.push({ label: 'spending ledger time', value: pipelineTime(totalsUs.ledger) });
  stages.push(model);

  const traced = brainTrace(raw) !== undefined;
  const lookup: PipelineStage = {
    id: 'lookup',
    title: 'Lookup',
    doer: 'plain code',
    state: calls.length > 0 ? 'done' : 'skipped',
    summary:
      calls.length > 0
        ? calls.map(endText).join('; ')
        : traced || input.failed
          ? 'Nothing to look up.'
          : 'This Brain sent no trace, so what it looked up is unknown.',
    details: [],
  };
  const dataset = calls.find((call) => typeof call.dataset_version === 'string')?.dataset_version;
  if (typeof dataset === 'string') lookup.details.push({ label: 'dataset', value: dataset });
  if (calls.length > 0 && totalsUs?.lookup) lookup.details.push({ label: 'lookup time', value: pipelineTime(totalsUs.lookup) });
  stages.push(lookup);

  const worked: PipelineStage = {
    id: 'worked_out',
    title: 'Worked out',
    doer: 'plain code',
    state: packet && packet.derived_facts.length > 0 ? 'done' : 'skipped',
    summary: !packet
      ? 'No Fact Packet, so nothing is worked out.'
      : packet.derived_facts.length > 0
        ? packet.derived_facts.map(derivedText).join('; ')
        : 'Nothing to work out: no day was asked.',
    details: [],
    open: 'packet',
  };
  stages.push(worked);

  const counts = packet
    ? [
        [packet.facts.filter((fact) => !fact.purpose).length, 'fact', 'facts'],
        [packet.not_published.filter((entry) => !entry.purpose).length, 'confirmed not published', 'confirmed not published'],
        [packet.missing.length, 'unknown', 'unknown'],
        [packet.ambiguities.length, 'question to ask', 'questions to ask'],
        [packet.notices.length, 'notice', 'notices'],
      ]
        .filter(([count]) => (count as number) > 0)
        .map(([count, one, many]) => plural(count as number, one as string, many as string))
    : [];
  const built: PipelineStage = {
    id: 'packet',
    title: 'Fact Packet',
    doer: 'plain code',
    state: packet ? 'done' : 'skipped',
    summary: packet
      ? `Status ${packet.status.replaceAll('_', ' ')}${counts.length ? `: ${counts.join(', ')}` : ''}.`
      : answer
        ? 'This Brain wrote the answer itself, so it sent no Fact Packet.'
        : 'No Fact Packet in this response.',
    details: [],
    open: 'packet',
  };
  if (packet) {
    built.details.push({ label: 'checked', value: 'yes, before anything is written' });
    built.details.push({ label: 'size', value: `${size(packet)} B` });
  }
  if (packet && totalsUs?.brain) built.details.push({ label: 'Brain code time, all code stages', value: pipelineTime(totalsUs.brain) });
  stages.push(built);

  const cut: PipelineStage = {
    id: 'writer_input',
    title: 'Writer input',
    doer: 'plain code',
    state: packet && writerInput ? 'done' : 'skipped',
    summary: '',
    details: [],
    open: 'answer',
  };
  if (packet && writerInput) {
    const full = size(packet);
    const small = size(writerInput);
    cut.summary = `Cut down to ${small} of ${full} B, ${Math.max(0, Math.round(100 - (100 * small) / full))}% smaller.`;
    const sent = Array.isArray(writerInput.sources) ? writerInput.sources.length : 0;
    const dropped = packet.sources.length - sent;
    cut.details.push({ label: 'left out', value: 'ids and the dataset hash' });
    if (dropped > 0) cut.details.push({ label: 'sources nothing cites', value: String(dropped) });
    const replaced = replacedFactIds(packet).size;
    if (replaced > 0) cut.details.push({ label: 'full-week facts replaced by a day', value: String(replaced) });
  } else {
    cut.summary = packet ? 'This Brain sent no writer input.' : 'No Fact Packet to cut down.';
  }
  stages.push(cut);

  const writer: PipelineStage =
    answer !== ''
      ? {
          id: 'writer',
          title: 'Writer',
          doer: 'plain code',
          state: 'done',
          summary: 'The current text renderer wrote this answer. It does not read the Fact Packet.',
          details: [],
          open: 'answer',
        }
      : packet
        ? {
            id: 'writer',
            title: 'Writer',
            doer: 'not built',
            state: 'not_built',
            summary: 'Nothing turns the writer input into words yet, so the answer is empty. A template or an LLM goes here.',
            details: [],
            open: 'answer',
          }
        : {
            id: 'writer',
            title: 'Writer',
            doer: 'plain code',
            state: input.failed ? 'failed' : 'skipped',
            summary: input.failed ? `No answer.${errorCode ? ` The Brain said ${errorCode}.` : ''}` : 'No answer text in this response.',
            details: [],
            open: 'raw',
          };
  stages.push(writer);
  return stages;
}
