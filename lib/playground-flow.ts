/**
 * @module lib/playground-flow
 * Pure tree-pipeline flow builder for the Interactive Playground.
 * Translates a live Brain response + trace into step-by-step plain-English stages,
 * shelf illumination (`Entities`, `Graph`, `Documents`, `Rules`, `Schedules`),
 * multi-round retry loops, and exact bug-hunting telemetry.
 */

export type ShelfId = 'entities' | 'graph' | 'documents' | 'rules' | 'schedules';
export type StepState = 'done' | 'skipped' | 'warning' | 'failed';
export type StepKind = 'question' | 'plan' | 'retrieval' | 'evaluate' | 'complete' | 'answer';

export interface EvidencePreview {
  ref: string;
  kind: string;
  title: string;
  url: string;
  snippet: string;
  warning?: string;
  used: boolean;
}

export interface PublishDiagnostics {
  verdict: 'published' | 'rejected';
  outcome?: string;
  rejectedReason?: string;
  summaryStatus?: 'kept' | 'dropped' | 'none';
  summaryDropReason?: string;
  summaryText?: string;
  generalAdviceDropped?: boolean;
  warnings: string[];
  selectedRefs: string[];
  retrievedCount: number;
  rawSelection?: string;
}

export interface StepTiming {
  llmMs?: number;
  toolsMs?: number;
}

export interface ToolBranchLog {
  index: number;
  round: number;
  tool: string;
  shelf: ShelfId;
  secondaryShelves: ShelfId[];
  summary: string;
  args: Record<string, unknown>;
  refs: string[];
  previews: EvidencePreview[];
  need?: number;
  status: 'ok' | 'error';
  error?: string;
  truncated: boolean;
  chars?: number;
  durationMs?: number;
}

export interface ShelfActivity {
  id: ShelfId;
  label: string;
  active: boolean;
  count: number;
  items: string[];
  note?: string;
}

export interface PlaygroundLogItem {
  label: string;
  value: string;
  tone?: 'ok' | 'warn' | 'bad' | 'neutral';
}

export interface PlaygroundStep {
  stepNumber: number;
  id: string;
  kind: StepKind;
  round?: number;
  title: string;
  subtitle: string;
  state: StepState;
  plainEnglish: string;
  bugHint?: string;
  branches?: ToolBranchLog[];
  shelvesHit?: ShelfId[];
  logs: PlaygroundLogItem[];
  stepTiming?: StepTiming;
  publishDiag?: PublishDiagnostics;
  rawSlice?: unknown;
}

export interface PlaygroundFlow {
  steps: PlaygroundStep[];
  shelves: ShelfActivity[];
  roundsCount: number;
  retryLoopActive: boolean;
  safetyFastLane: boolean;
  releaseVersion: string;
  model?: string;
  status: string;
  answer: string;
  citations: Array<{ title: string; url: string }>;
  latencyMs?: number;
  brainTotalMs?: number;
  spentUsd?: number;
  firstIssueStep?: number;
  selectedRefs: string[];
  publishDiag?: PublishDiagnostics;
}

export interface PlaygroundSample {
  id: string;
  badge: string;
  tone: 'ok' | 'branch' | 'safety' | 'honest';
  question: string;
  caption: string;
}

export const PLAYGROUND_SAMPLES: PlaygroundSample[] = [
  {
    id: 'registrar',
    badge: 'Quick Fact',
    tone: 'ok',
    question: 'Where is the Registrar office and what is their phone number?',
    caption: '1-step lookup from Entities + verified link',
  },
  {
    id: 'medical-leave',
    badge: 'Branch & Loop',
    tone: 'branch',
    question: 'How does medical leave work and who should I contact if I also have a scholarship?',
    caption: 'Branches across Documents, Rules, and Offices in parallel',
  },
  {
    id: 'safety',
    badge: 'Fast Lane',
    tone: 'safety',
    question: 'not 911 lol, where is the bookstore?',
    caption: 'Instant crisis guard first, then normal campus lookup',
  },
  {
    id: 'pottery',
    badge: 'No Guessing',
    tone: 'honest',
    question: 'Is there a pottery or ceramics club at Ramapo?',
    caption: 'Checks clubs directory and honestly reports what is missing',
  },
];

type Json = Record<string, unknown>;

const SHELF_META: ReadonlyArray<{ id: ShelfId; label: string }> = [
  { id: 'entities', label: 'Entities' },
  { id: 'graph', label: 'Graph' },
  { id: 'documents', label: 'Documents' },
  { id: 'rules', label: 'Rules' },
  { id: 'schedules', label: 'Schedules' },
];

const POLICY_QUERY_RE =
  /\b(?:policy|policies|rule|rules|eligib|prereq|prerequisite|appeal|withdraw|leave|scholarship|declare|overload|form|deadline|credit|credits|grade|minimum|require|exception)\b/i;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unwrapPayload(raw: Json | undefined): Json | undefined {
  if (!raw) return undefined;
  return isRecord(raw.upstreamResponse) ? raw.upstreamResponse : raw;
}

function parseArgs(rawArgs: unknown): Record<string, unknown> {
  if (isRecord(rawArgs)) return rawArgs;
  if (typeof rawArgs === 'string') {
    try {
      const parsed: unknown = JSON.parse(rawArgs);
      if (isRecord(parsed)) return parsed;
      return { raw: rawArgs };
    } catch {
      return { raw: rawArgs };
    }
  }
  return {};
}

function clip(text: string, maxLen = 48): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export function formatMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

function splitReasonPrefix(code: string, prefix: string): string | undefined {
  return code.startsWith(prefix) ? code.slice(prefix.length) : undefined;
}

export function explainDiagnosticReason(code: string): string {
  const clean = code.trim();
  if (!clean) return 'Unknown verification reason';

  const summaryInner = splitReasonPrefix(clean, 'summary_rejected:');
  if (summaryInner !== undefined) {
    return `Direct summary rejected: ${explainSummaryReason(summaryInner)}`;
  }

  const resolveInner = splitReasonPrefix(clean, 'resolve_failed:');
  if (resolveInner !== undefined) {
    return `Evidence item verification failed: ${explainResolveReason(resolveInner)}`;
  }

  const unsupportedOutcome = splitReasonPrefix(clean, 'unsupported_outcome:');
  if (unsupportedOutcome !== undefined) {
    return `Unsupported outcome "${unsupportedOutcome}"`;
  }

  switch (clean) {
    case 'noncampus_rejected_campus_context':
      return 'Answered as non-campus even though campus tools or context were present';
    case 'invalid_json_or_schema':
      return 'Final AI output was not valid JSON matching the selection schema';
    case 'summary_without_tools':
      return 'AI wrote a direct summary without calling any campus tools';
    case 'invalid_items_list':
      return 'Selection items list was missing or malformed';
    case 'general_advice_rejected':
      return 'General advice failed grounding checks';
    case 'all_tools_errored':
      return 'Every tool call in this turn returned an error';
    case 'conflict_needs_two_sources':
      return 'Reported a conflict without citing at least two distinct sources';
    case 'answer_exceeded_limit':
      return 'Assembled answer exceeded the maximum character limit';
    default:
      // Also support direct _diagnose_summary / _resolve_with_reason codes when passed alone
      if (clean.startsWith('summary_')) return explainSummaryReason(clean);
      if (
        clean === 'invalid_item_format' ||
        clean.startsWith('unknown_ref:') ||
        clean.startsWith('date_mismatch:') ||
        clean.startsWith('anchor_not_found:') ||
        clean.startsWith('field_not_found:') ||
        clean.startsWith('unauthorized_url:')
      ) {
        return explainResolveReason(clean);
      }
      return clean.replaceAll('_', ' ');
  }
}

function explainSummaryReason(code: string): string {
  if (code === 'summary_empty_or_too_long') return 'Summary was empty or exceeded length limit';
  if (code === 'summary_forbidden_url_or_markup') {
    return 'Summary contained forbidden URLs or link markup';
  }
  if (code === 'summary_no_evidence_corpus') {
    return 'No evidence text was available to verify summary claims';
  }
  const room = splitReasonPrefix(code, 'summary_unverified_room:');
  if (room !== undefined) return `Unverified room code "${room}" not found in retrieved evidence`;
  const email = splitReasonPrefix(code, 'summary_unverified_email:');
  if (email !== undefined) return `Unverified email "${email}" not found in retrieved evidence`;
  const phone = splitReasonPrefix(code, 'summary_unverified_phone:');
  if (phone !== undefined) return `Unverified phone "${phone}" not found in retrieved evidence`;
  const course = splitReasonPrefix(code, 'summary_unverified_course:');
  if (course !== undefined) return `Unverified course "${course}" not found in retrieved evidence`;
  const dollar = splitReasonPrefix(code, 'summary_unverified_dollar:');
  if (dollar !== undefined) return `Unverified dollar amount "${dollar}" not found in retrieved evidence`;
  const date = splitReasonPrefix(code, 'summary_unverified_date:');
  if (date !== undefined) return `Unverified date "${date}" not found in retrieved evidence`;
  const time = splitReasonPrefix(code, 'summary_unverified_time:');
  if (time !== undefined) return `Unverified time "${time}" not found in retrieved evidence`;
  const num = splitReasonPrefix(code, 'summary_unverified_number:');
  if (num !== undefined) return `Unverified number "${num}" not found in retrieved evidence`;
  const clause = splitReasonPrefix(code, 'summary_unsupported_clause:');
  if (clause !== undefined) return `Unsupported claim ("${clause}") not backed by retrieved evidence`;
  return code.replaceAll('_', ' ');
}

function explainResolveReason(code: string): string {
  if (code === 'invalid_item_format') return 'Selected item had an invalid format';
  const unknownRef = splitReasonPrefix(code, 'unknown_ref:');
  if (unknownRef !== undefined) return `Referenced unknown evidence ID "${unknownRef}"`;
  const dateMismatch = splitReasonPrefix(code, 'date_mismatch:');
  if (dateMismatch !== undefined) return `Evidence "${dateMismatch}" date did not match the requested date`;
  const anchorRest = splitReasonPrefix(code, 'anchor_not_found:');
  if (anchorRest !== undefined) {
    const sep = anchorRest.indexOf(':');
    if (sep >= 0) {
      const ref = anchorRest.slice(0, sep);
      const anchor = anchorRest.slice(sep + 1);
      return `Quoted anchor "${anchor}" was not found verbatim in ${ref}`;
    }
    return `Quoted anchor was not found verbatim in ${anchorRest}`;
  }
  const fieldRef = splitReasonPrefix(code, 'field_not_found:');
  if (fieldRef !== undefined) return `Requested field was not found in evidence "${fieldRef}"`;
  const unauthRef = splitReasonPrefix(code, 'unauthorized_url:');
  if (unauthRef !== undefined) return `Evidence "${unauthRef}" URL failed Ramapo domain allowlist`;
  return code.replaceAll('_', ' ');
}

function formatUsd(nusd: number | undefined): number | undefined {
  if (typeof nusd !== 'number' || !Number.isFinite(nusd)) return undefined;
  return Number((nusd / 1_000_000_000).toFixed(6));
}

function summarizeCall(tool: string, args: Record<string, unknown>): string {
  if (tool === 'lookup_entity') {
    const q = typeof args.query === 'string' ? clip(args.query, 34) : 'entity';
    const conn = typeof args.connection === 'string' && args.connection ? ` → ${clip(args.connection, 22)}` : '';
    const kind = typeof args.kind === 'string' && args.kind ? ` [${args.kind}]` : '';
    return `lookup_entity(“${q}”${kind}${conn})`;
  }
  if (tool === 'query_schedule') {
    const domain = typeof args.domain === 'string' ? args.domain : 'schedule';
    const q = typeof args.query === 'string' && args.query ? `, “${clip(args.query, 24)}”` : '';
    const d = typeof args.start_date === 'string' && args.start_date ? `, ${args.start_date}` : '';
    return `query_schedule(${domain}${d}${q})`;
  }
  if (tool === 'read_page') {
    const url = typeof args.url === 'string' ? args.url.replace(/^https?:\/\/(www\.)?/, '') : 'page';
    return `read_page(${clip(url, 38)})`;
  }
  const q = typeof args.query === 'string' ? clip(args.query, 36) : '';
  return q ? `${tool}(“${q}”)` : `${tool}()`;
}

function classifyShelves(
  tool: string,
  args: Record<string, unknown>,
  question: string
): { primary: ShelfId; secondary: ShelfId[]; labelDetail: string } {
  const query = typeof args.query === 'string' ? args.query : '';
  const conn = typeof args.connection === 'string' ? args.connection : '';
  const kind = typeof args.kind === 'string' ? args.kind : '';
  const domain = typeof args.domain === 'string' ? args.domain : '';

  if (tool === 'lookup_entity') {
    const secondary: ShelfId[] = ['graph'];
    if (kind === 'course' || /\b[A-Z]{2,5}\s?\d{3}\b/.test(query) || POLICY_QUERY_RE.test(`${query} ${question}`)) {
      secondary.push('rules');
    }
    const detail = conn ? `${query} (${conn})` : query || 'entity lookup';
    return { primary: 'entities', secondary, labelDetail: detail };
  }
  if (tool === 'query_schedule') {
    const detail = [domain, query, typeof args.start_date === 'string' ? args.start_date : '']
      .filter(Boolean)
      .join(' · ');
    return { primary: 'schedules', secondary: [], labelDetail: detail || 'schedule lookup' };
  }
  const secondary: ShelfId[] = [];
  if (POLICY_QUERY_RE.test(`${query} ${question}`)) {
    secondary.push('rules');
  }
  const detail =
    tool === 'read_page'
      ? String(args.url || 'full page').replace(/^https?:\/\/(www\.)?ramapo\.edu/, '') || '/'
      : query || 'campus search';
  return { primary: 'documents', secondary, labelDetail: detail };
}

export function buildPlaygroundFlow(input: {
  question: string;
  raw?: Record<string, unknown>;
  latencyMs?: number;
  failed?: boolean;
  failure?: string;
}): PlaygroundFlow {
  const payload = unwrapPayload(input.raw);
  const trace = isRecord(payload?.trace) ? payload.trace : {};
  const coverage = isRecord(trace.coverage) ? trace.coverage : undefined;
  const rawTools = Array.isArray(trace.tools) ? trace.tools : [];
  const rawPublish = isRecord(trace.publish) ? trace.publish : undefined;
  const rawTimings = isRecord(trace.timings) ? trace.timings : undefined;

  const path = typeof trace.path === 'string' ? trace.path : input.failed ? 'error' : 'agent';
  const reason = typeof trace.reason === 'string' ? trace.reason : undefined;
  const errorCode =
    typeof trace.error === 'string'
      ? trace.error
      : typeof input.failure === 'string'
        ? input.failure
        : undefined;
  const situation = typeof trace.situation === 'string' ? trace.situation : undefined;
  const selectionPreview =
    typeof trace.selection_preview === 'string' ? trace.selection_preview : undefined;
  const rawSelection =
    typeof trace.selection === 'string' && trace.selection
      ? trace.selection
      : selectionPreview;
  const hasSelectedRefsTelemetry =
    Array.isArray(trace.selected_refs) ||
    (rawPublish !== undefined && Array.isArray(rawPublish.selected_refs));
  const selectedRefs = Array.isArray(trace.selected_refs)
    ? trace.selected_refs.map(String)
    : rawPublish && Array.isArray(rawPublish.selected_refs)
      ? rawPublish.selected_refs.map(String)
      : [];
  const selectedRefSet = new Set(selectedRefs);

  const brainTotalMs =
    typeof rawTimings?.total_ms === 'number' && Number.isFinite(rawTimings.total_ms)
      ? rawTimings.total_ms
      : undefined;
  const timingSteps = Array.isArray(rawTimings?.steps)
    ? rawTimings.steps
        .filter((s): s is Json => isRecord(s))
        .map((s, idx) => ({
          step: typeof s.step === 'number' && Number.isFinite(s.step) ? s.step : idx + 1,
          stage: typeof s.stage === 'string' ? s.stage : '',
          llm_ms: typeof s.llm_ms === 'number' && Number.isFinite(s.llm_ms) ? s.llm_ms : 0,
          tools_ms: typeof s.tools_ms === 'number' && Number.isFinite(s.tools_ms) ? s.tools_ms : 0,
          tool_count: typeof s.tool_count === 'number' && Number.isFinite(s.tool_count) ? s.tool_count : 0,
        }))
    : [];
  const searchingTimings = timingSteps.filter((s) => s.stage === 'searching');
  const writingTiming = timingSteps.find((s) => s.stage === 'writing');
  const callsMade =
    typeof trace.calls_made === 'number'
      ? trace.calls_made
      : typeof trace.llm_calls === 'number'
        ? trace.llm_calls
        : undefined;
  const releaseVersion =
    typeof payload?.release_version === 'string' && payload.release_version
      ? payload.release_version
      : 'not connected';
  const model = typeof payload?.model === 'string' ? payload.model : undefined;
  const status =
    typeof payload?.status === 'string'
      ? payload.status
      : input.failed
        ? 'failed'
        : 'unknown';
  const answer = typeof payload?.answer === 'string' ? payload.answer : '';
  const spentUsd = formatUsd(typeof trace.spent_nusd === 'number' ? trace.spent_nusd : undefined);
  const rawCitations = Array.isArray(payload?.citations) ? payload.citations : [];
  const citations = rawCitations
    .filter((c): c is Json => isRecord(c) && typeof c.url === 'string')
    .map((c) => ({
      title: typeof c.title === 'string' && c.title ? c.title : String(c.url),
      url: String(c.url),
    }));

  const safetyFastLane =
    path === 'safety' ||
    path === 'safety_busy' ||
    path === 'safety_store_unavailable' ||
    path === 'safety_fallback' ||
    Boolean(situation);

  // Build normalized branch logs and track shelf touches
  const shelfCounts: Record<ShelfId, number> = {
    entities: 0,
    graph: 0,
    documents: 0,
    rules: 0,
    schedules: 0,
  };
  const shelfItems: Record<ShelfId, string[]> = {
    entities: [],
    graph: [],
    documents: [],
    rules: [],
    schedules: [],
  };

  const branches: ToolBranchLog[] = rawTools.map((entry, idx) => {
    const rec = isRecord(entry) ? entry : {};
    const tool =
      typeof rec.tool === 'string'
        ? rec.tool
        : typeof rec.name === 'string'
          ? rec.name
          : 'tool';
    const args = parseArgs(rec.args ?? rec.arguments);
    const round = typeof rec.round === 'number' && rec.round >= 1 ? rec.round : 1;
    const refs = Array.isArray(rec.refs) ? rec.refs.map(String) : [];
    const callStatus: 'ok' | 'error' = rec.status === 'error' ? 'error' : 'ok';
    const callError = typeof rec.error === 'string' ? rec.error : undefined;
    const truncated = Boolean(rec.truncated);
    const chars = typeof rec.chars === 'number' ? rec.chars : undefined;
    const need = typeof rec.need === 'number' ? rec.need : undefined;
    const durationMs =
      typeof rec.duration_ms === 'number' && Number.isFinite(rec.duration_ms)
        ? rec.duration_ms
        : undefined;
    const previews: EvidencePreview[] = Array.isArray(rec.previews)
      ? rec.previews
          .filter((p): p is Json => isRecord(p))
          .map((p) => {
            const ref = typeof p.ref === 'string' ? p.ref : String(p.ref ?? '');
            const warning = typeof p.warning === 'string' && p.warning ? p.warning : undefined;
            return {
              ref,
              kind: typeof p.kind === 'string' && p.kind ? p.kind : 'record',
              title: typeof p.title === 'string' && p.title ? p.title : ref || 'Evidence record',
              url: typeof p.url === 'string' ? p.url : '',
              snippet: typeof p.snippet === 'string' ? p.snippet : '',
              ...(warning ? { warning } : {}),
              used: selectedRefSet.has(ref),
            };
          })
      : [];

    const classified = classifyShelves(tool, args, input.question);
    const touched = [classified.primary, ...classified.secondary];
    for (const sId of touched) {
      shelfCounts[sId] += 1;
      if (shelfItems[sId].length < 4) {
        shelfItems[sId].push(
          sId === 'graph'
            ? typeof args.connection === 'string' && args.connection
              ? `Connected edges: ${args.connection}`
              : 'Checked 1-hop campus links'
            : clip(classified.labelDetail, 42)
        );
      }
    }

    return {
      index: idx,
      round,
      tool,
      shelf: classified.primary,
      secondaryShelves: classified.secondary,
      summary: summarizeCall(tool, args),
      args,
      refs,
      previews,
      need,
      status: callStatus,
      error: callError,
      truncated,
      chars,
      durationMs,
    };
  });

  const shelves: ShelfActivity[] = SHELF_META.map(({ id, label }) => ({
    id,
    label,
    active: shelfCounts[id] > 0,
    count: shelfCounts[id],
    items: shelfItems[id],
    note:
      id === 'rules'
        ? 'Policies & exceptions are currently searched via Documents and course prerequisites.'
        : undefined,
  }));

  const roundsMap = new Map<number, ToolBranchLog[]>();
  for (const b of branches) {
    const arr = roundsMap.get(b.round) ?? [];
    arr.push(b);
    roundsMap.set(b.round, arr);
  }
  const roundNumbers = Array.from(roundsMap.keys()).sort((a, b) => a - b);
  const roundsCount = roundNumbers.length;
  const retryLoopActive = roundsCount > 1;

  const steps: PlaygroundStep[] = [];
  const pushStep = (s: Omit<PlaygroundStep, 'stepNumber'>) => {
    steps.push({ ...s, stepNumber: steps.length });
  };

  // Step 0: Student Question (+ instant safety triage)
  pushStep({
    id: 'question',
    kind: 'question',
    title: 'Student Question',
    subtitle: safetyFastLane ? 'Instant Crisis Guard Triggered' : 'Entry & Safety Pre-Check',
    state: 'done',
    plainEnglish: safetyFastLane
      ? `Before queuing or calling any AI, the safety check spotted an urgent situation (${situation ?? path}) and fired deterministic emergency guidance right away.`
      : `The student asked: “${clip(input.question, 120)}”. The safety gate scanned it first and confirmed there is no emergency, clearing it to enter the Brain.`,
    logs: [
      { label: 'Question length', value: `${input.question.length} chars`, tone: 'neutral' },
      {
        label: 'Safety check',
        value: safetyFastLane ? `Triggered (${situation ?? path})` : 'Clear',
        tone: safetyFastLane ? 'warn' : 'ok',
      },
      { label: 'Execution path', value: path.replaceAll('_', ' '), tone: 'neutral' },
    ],
    rawSlice: { question: input.question, path, situation: situation ?? null },
  });

  // Step 1: Understand & Plan
  const totalNeeds = typeof coverage?.needs === 'number' ? coverage.needs : undefined;
  const zeroToolsGeneral = branches.length === 0 && !safetyFastLane && !input.failed && status === 'answered';
  const planTiming: StepTiming | undefined =
    roundNumbers.length === 0 && writingTiming && !safetyFastLane
      ? { llmMs: writingTiming.llm_ms, toolsMs: writingTiming.tools_ms }
      : undefined;
  pushStep({
    id: 'plan',
    kind: 'plan',
    title: 'Understand & Plan',
    subtitle: model ? `${model} on ${releaseVersion}` : releaseVersion,
    state: input.failed && branches.length === 0 && !errorCode ? 'failed' : safetyFastLane && branches.length === 0 ? 'skipped' : 'done',
    plainEnglish:
      safetyFastLane && branches.length === 0
        ? 'Standalone safety emergencies skip the AI planner completely so the student never waits on an API call.'
        : zeroToolsGeneral
          ? 'The Brain recognized this as a general / conversational question that needs no campus lookup, so it skipped searching the shelves.'
          : input.failed && branches.length === 0
            ? `The request stopped before the AI could finish planning (${errorCode ?? input.failure ?? 'upstream error'}).`
            : `The AI pinned snapshot ${releaseVersion}, broke the question into ${totalNeeds && totalNeeds > 1 ? `${totalNeeds} separate parts` : 'one focused need'}, and chose which campus shelves to search.`,
    bugHint:
      input.failed && branches.length === 0
        ? `Stopped before retrieval: ${errorCode ?? input.failure ?? 'network or provider error'}.`
        : undefined,
    stepTiming: planTiming,
    logs: [
      { label: 'Knowledge release', value: releaseVersion, tone: releaseVersion === 'not connected' ? 'warn' : 'ok' },
      ...(model ? [{ label: 'Model', value: model, tone: 'neutral' as const }] : []),
      {
        label: 'Planned parts',
        value: totalNeeds !== undefined ? String(totalNeeds) : branches.length > 0 ? '1' : '0',
        tone: 'neutral',
      },
      { label: 'Rounds planned', value: String(roundsCount || 0), tone: 'neutral' },
      ...(planTiming?.llmMs !== undefined
        ? [{ label: 'LLM timing', value: formatMs(planTiming.llmMs), tone: 'neutral' as const }]
        : []),
    ],
    rawSlice: { releaseVersion, model: model ?? null, coverage: coverage ?? null },
  });

  // Dynamic Middle Steps: Rounds + Branches + Bounded Retries
  if (roundNumbers.length === 0) {
    pushStep({
      id: 'retrieval-none',
      kind: 'retrieval',
      title: 'Adaptive Retrieval',
      subtitle: safetyFastLane ? 'Skipped for instant safety' : 'Skipped (0 lookups)',
      state: input.failed && !safetyFastLane ? 'failed' : 'skipped',
      plainEnglish: safetyFastLane
        ? 'No shelf lookup ran because deterministic safety guidance answered immediately.'
        : input.failed
          ? `Lookup could not run because the request failed (${errorCode ?? input.failure ?? 'error'}).`
          : 'No campus shelf lookup was needed for this general-knowledge reply.',
      bugHint:
        !safetyFastLane && reason === 'grounding_rejected'
          ? 'Possible bug: the AI tried to answer a campus question without calling any search tools, so the verifier blocked it.'
          : undefined,
      branches: [],
      shelvesHit: [],
      logs: [
        { label: 'Tool calls', value: '0', tone: reason === 'grounding_rejected' ? 'bad' : 'neutral' },
      ],
    });
  } else {
    for (let i = 0; i < roundNumbers.length; i++) {
      const rNum = roundNumbers[i];
      const roundBranches = roundsMap.get(rNum) ?? [];
      const errBranches = roundBranches.filter((b) => b.status === 'error');
      const emptyBranches = roundBranches.filter((b) => b.status === 'ok' && b.refs.length === 0);
      const truncBranches = roundBranches.filter((b) => b.truncated);
      const shelvesHit = Array.from(
        new Set(roundBranches.flatMap((b) => [b.shelf, ...b.secondaryShelves]))
      );
      const totalRefsInRound = roundBranches.reduce((sum, b) => sum + b.refs.length, 0);

      let retState: StepState = 'done';
      let retBug: string | undefined;
      if (errBranches.length > 0) {
        retState = 'failed';
        retBug = errBranches
          .map((b) => `${b.tool} failed${b.error ? `: ${b.error}` : ''}`)
          .join(' · ');
      } else if (truncBranches.length > 0 || (emptyBranches.length > 0 && totalRefsInRound === 0)) {
        retState = 'warning';
        retBug =
          truncBranches.length > 0
            ? `${truncBranches.length} result(s) hit the size limit and got trimmed — check if important details were cut off.`
            : 'Searches in this round returned 0 usable references.';
      }

      const roundTiming = searchingTimings[i] ?? timingSteps.find((s) => s.step === rNum);
      const retrievalStepTiming: StepTiming | undefined = roundTiming
        ? { llmMs: roundTiming.llm_ms, toolsMs: roundTiming.tools_ms }
        : undefined;

      pushStep({
        id: `retrieval-r${rNum}`,
        kind: 'retrieval',
        round: rNum,
        title: roundsCount > 1 ? `Adaptive Retrieval · Round ${rNum}` : 'Adaptive Retrieval',
        subtitle: `${roundBranches.length} parallel ${roundBranches.length === 1 ? 'lookup' : 'lookups'} · ${totalRefsInRound} refs`,
        state: retState,
        plainEnglish: `In Round ${rNum}, the Brain branched across ${shelvesHit.length} knowledge ${shelvesHit.length === 1 ? 'shelf' : 'shelves'} (${shelvesHit.join(', ')}) running ${roundBranches.length} ${roundBranches.length === 1 ? 'query' : 'queries'} at once and collected ${totalRefsInRound} numbered evidence records.`,
        bugHint: retBug,
        branches: roundBranches,
        shelvesHit,
        stepTiming: retrievalStepTiming,
        logs: [
          { label: 'Round', value: `${rNum} of ${roundsCount}`, tone: 'neutral' },
          { label: 'Parallel calls', value: String(roundBranches.length), tone: 'neutral' },
          { label: 'Refs issued', value: String(totalRefsInRound), tone: totalRefsInRound > 0 ? 'ok' : 'warn' },
          {
            label: 'Errors / Truncated',
            value: `${errBranches.length} err · ${truncBranches.length} trunc`,
            tone: errBranches.length > 0 ? 'bad' : truncBranches.length > 0 ? 'warn' : 'ok',
          },
          ...(retrievalStepTiming?.llmMs !== undefined
            ? [{ label: 'LLM timing', value: formatMs(retrievalStepTiming.llmMs), tone: 'neutral' as const }]
            : []),
          ...(retrievalStepTiming?.toolsMs !== undefined
            ? [{ label: 'Tools timing', value: formatMs(retrievalStepTiming.toolsMs), tone: 'neutral' as const }]
            : []),
        ],
        rawSlice: roundBranches,
      });

      const hasNextRound = i < roundNumbers.length - 1;
      const evalChars = roundBranches.reduce((sum, b) => sum + (b.chars ?? 0), 0);
      const roundRefs = Array.from(
        new Set(
          roundBranches.flatMap((b) =>
            b.refs.length > 0 ? b.refs : b.previews.map((p) => p.ref).filter(Boolean)
          )
        )
      );
      const usedRefsInRound = roundRefs.filter((r) => selectedRefSet.has(r));
      const ignoredRefsInRound = roundRefs.filter((r) => !selectedRefSet.has(r));
      const nextRoundTiming = hasNextRound
        ? searchingTimings[i + 1] ?? timingSteps.find((s) => s.step === rNum + 1)
        : undefined;
      const evalSource = hasNextRound ? nextRoundTiming : writingTiming;
      const evalStepTiming: StepTiming | undefined = evalSource
        ? {
            llmMs: evalSource.llm_ms,
            ...(hasNextRound ? {} : { toolsMs: evalSource.tools_ms }),
          }
        : undefined;

      pushStep({
        id: `evaluate-r${rNum}`,
        kind: 'evaluate',
        round: rNum,
        title: roundsCount > 1 ? `Evaluate Evidence · Round ${rNum}` : 'Evaluate Evidence',
        subtitle: hasNextRound
          ? `Looping back → Round ${rNum + 1} (Bounded retry)`
          : 'Ready for final verification',
        state: errBranches.length > 0 && !hasNextRound ? 'warning' : 'done',
        plainEnglish: hasNextRound
          ? `After checking the ${totalRefsInRound} records from Round ${rNum}, the AI saw missing details or truncated snippets and triggered a Bounded Retry loop to run Round ${rNum + 1}.`
          : `The AI reviewed all ${totalRefsInRound} evidence records from Round ${rNum} (${evalChars ? `${evalChars.toLocaleString()} chars` : 'packed cleanly'}) and moved forward to pick the final supporting items.`,
        stepTiming: evalStepTiming,
        logs: [
          { label: 'Decision', value: hasNextRound ? `Retry → Round ${rNum + 1}` : 'Proceed to verify', tone: hasNextRound ? 'warn' : 'ok' },
          ...(hasSelectedRefsTelemetry
            ? [
                {
                  label: 'Used vs. ignored',
                  value: `${usedRefsInRound.length} used · ${ignoredRefsInRound.length} ignored`,
                  tone: (usedRefsInRound.length > 0
                    ? 'ok'
                    : roundRefs.length > 0
                      ? 'warn'
                      : 'neutral') as 'ok' | 'warn' | 'neutral',
                },
              ]
            : []),
          ...(evalChars > 0 ? [{ label: 'Round payload', value: `${evalChars.toLocaleString()} chars`, tone: 'neutral' as const }] : []),
          ...(evalStepTiming?.llmMs !== undefined
            ? [{ label: 'LLM timing', value: formatMs(evalStepTiming.llmMs), tone: 'neutral' as const }]
            : []),
          ...(evalStepTiming?.toolsMs !== undefined && evalStepTiming.toolsMs > 0
            ? [{ label: 'Tools timing', value: formatMs(evalStepTiming.toolsMs), tone: 'neutral' as const }]
            : []),
        ],
        rawSlice: {
          round: rNum,
          decision: hasNextRound ? 'bounded_retry' : 'proceed_to_publish',
          refsCollected: roundBranches.flatMap((b) => b.refs),
          ...(hasSelectedRefsTelemetry
            ? { usedRefs: usedRefsInRound, ignoredRefs: ignoredRefsInRound }
            : {}),
          ...(evalStepTiming ? { timing: evalStepTiming } : {}),
        },
      });
    }
  }

  // Penultimate Step: Complete & Applicable?
  const missingNeeds = Array.isArray(coverage?.missing) ? coverage.missing.map(String) : [];
  const selectedNeeds = Array.isArray(coverage?.selected) ? coverage.selected.map(String) : [];
  const evidenceChars =
    typeof coverage?.evidence_chars === 'number' ? coverage.evidence_chars : undefined;

  const retrievedRefCount = new Set(
    branches.flatMap((b) => (b.refs.length > 0 ? b.refs : b.previews.map((p) => p.ref).filter(Boolean)))
  ).size;

  const publishVerdict: 'published' | 'rejected' =
    rawPublish?.verdict === 'rejected'
      ? 'rejected'
      : rawPublish?.verdict === 'published'
        ? 'published'
        : reason === 'grounding_rejected' || Boolean(errorCode)
          ? 'rejected'
          : 'published';
  const publishOutcome =
    typeof rawPublish?.outcome === 'string' && rawPublish.outcome ? rawPublish.outcome : undefined;
  const rejectedReason =
    typeof rawPublish?.rejected_reason === 'string' && rawPublish.rejected_reason
      ? rawPublish.rejected_reason
      : undefined;
  const summaryStatus =
    rawPublish?.summary_status === 'kept' ||
    rawPublish?.summary_status === 'dropped' ||
    rawPublish?.summary_status === 'none'
      ? rawPublish.summary_status
      : undefined;
  const summaryDropReason =
    typeof rawPublish?.summary_drop_reason === 'string' && rawPublish.summary_drop_reason
      ? rawPublish.summary_drop_reason
      : undefined;
  const summaryText =
    typeof rawPublish?.summary_text === 'string' && rawPublish.summary_text
      ? rawPublish.summary_text
      : undefined;
  const generalAdviceDropped =
    typeof rawPublish?.general_advice_dropped === 'boolean'
      ? rawPublish.general_advice_dropped
      : undefined;
  const publishWarnings = Array.isArray(rawPublish?.warnings)
    ? rawPublish.warnings.map(String).filter(Boolean)
    : [];

  const isRejected =
    publishVerdict === 'rejected' || reason === 'grounding_rejected' || Boolean(errorCode);
  const isSummaryDropped = summaryStatus === 'dropped';
  const isPartial = status === 'partial' || missingNeeds.length > 0 || publishWarnings.length > 0;

  const publishDiag: PublishDiagnostics | undefined =
    rawPublish !== undefined ||
    rawSelection !== undefined ||
    hasSelectedRefsTelemetry ||
    reason === 'grounding_rejected'
      ? {
          verdict: publishVerdict,
          ...(publishOutcome ? { outcome: publishOutcome } : {}),
          ...(rejectedReason ? { rejectedReason } : {}),
          ...(summaryStatus ? { summaryStatus } : {}),
          ...(summaryDropReason ? { summaryDropReason } : {}),
          ...(summaryText ? { summaryText } : {}),
          ...(generalAdviceDropped !== undefined ? { generalAdviceDropped } : {}),
          warnings: publishWarnings,
          selectedRefs,
          retrievedCount: retrievedRefCount,
          ...(rawSelection !== undefined ? { rawSelection } : {}),
        }
      : undefined;

  let completeState: StepState = 'done';
  let completeBug: string | undefined;
  let completeText =
    'Deterministic code verified every reference, room code, date, phone number, and Ramapo link directly against the SQLite snapshot — nothing was invented.';

  if (safetyFastLane && branches.length === 0) {
    completeText = 'Bypassed AI fact-checking cleanly — pre-approved deterministic crisis guidance was used verbatim.';
  } else if (isRejected) {
    completeState = 'failed';
    if (rejectedReason) {
      completeBug = `Grounding gate rejected the AI's final output: ${explainDiagnosticReason(rejectedReason)} (${rejectedReason}).${selectionPreview ? ` Raw output started with: ${clip(selectionPreview, 120)}` : ''}`;
    } else if (reason === 'grounding_rejected') {
      completeBug = `Grounding gate rejected the AI's final output (missing verified ref, unknown room/date/claim, or invalid JSON).${selectionPreview ? ` Raw output started with: ${clip(selectionPreview, 120)}` : ''}`;
    } else {
      completeBug = `Turn stopped with error: ${errorCode}`;
    }
    completeText =
      'The fail-closed fact checker blocked the draft response rather than risk showing unverified information to the student.';
  } else {
    if (isPartial) {
      completeState = 'warning';
      completeBug =
        missingNeeds.length > 0
          ? `Part(s) [${missingNeeds.join(', ')}] had no selected evidence, so RockyGPT marked this answer partial.`
          : publishWarnings.length > 0
            ? `Fact-checker attached caution(s): ${publishWarnings.join(' · ')}`
            : 'Answer includes a coverage caution or qualifier (for example, truncated passage or dated snapshot).';
      completeText =
        'Verified items passed fact-checking, and RockyGPT added a partial/caution notice so the student knows any limitations.';
    }
    if (isSummaryDropped) {
      completeState = 'warning';
      const dropExplain = summaryDropReason
        ? `${explainDiagnosticReason(summaryDropReason)} (${summaryDropReason})`
        : 'failed summary grounding verification';
      const droppedQuote = summaryText ? ` Dropped summary: “${clip(summaryText, 180)}”` : '';
      const dropHint = `The AI's direct summary was silently dropped by the fact-checker: ${dropExplain}.${droppedQuote}`;
      completeBug = completeBug ? `${dropHint} ${completeBug}` : dropHint;
      completeText =
        'Verified evidence items passed fact-checking, but the fact-checker silently dropped the AI’s direct summary because part of it could not be verified verbatim.';
    }
  }

  pushStep({
    id: 'complete',
    kind: 'complete',
    title: 'Complete & Applicable?',
    subtitle:
      completeState === 'failed'
        ? 'Blocked by Fact Checker'
        : isSummaryDropped
          ? 'Summary Dropped by Fact Checker'
          : completeState === 'warning'
            ? 'Verified with Caution / Gap'
            : 'All Checks Passed',
    state: completeState,
    plainEnglish: completeText,
    bugHint: completeBug,
    publishDiag,
    logs: [
      { label: 'Outcome status', value: status, tone: completeState === 'failed' ? 'bad' : completeState === 'warning' ? 'warn' : 'ok' },
      ...(selectedNeeds.length > 0 ? [{ label: 'Covered parts', value: selectedNeeds.join(', '), tone: 'ok' as const }] : []),
      ...(missingNeeds.length > 0 ? [{ label: 'Missing parts', value: missingNeeds.join(', '), tone: 'warn' as const }] : []),
      ...(evidenceChars !== undefined ? [{ label: 'Evidence kept', value: `${evidenceChars.toLocaleString()} chars`, tone: 'neutral' as const }] : []),
      ...(rejectedReason
        ? [
            {
              label: 'Reject reason',
              value: `${explainDiagnosticReason(rejectedReason)} [${rejectedReason}]`,
              tone: 'bad' as const,
            },
          ]
        : []),
      ...(reason && reason !== rejectedReason ? [{ label: 'Gate reason', value: reason, tone: 'bad' as const }] : []),
      ...(summaryStatus
        ? [
            {
              label: 'Summary gate',
              value: summaryStatus,
              tone: (summaryStatus === 'dropped'
                ? 'warn'
                : summaryStatus === 'kept'
                  ? 'ok'
                  : 'neutral') as 'ok' | 'warn' | 'neutral',
            },
          ]
        : []),
      ...(summaryDropReason
        ? [{ label: 'Summary drop reason', value: summaryDropReason, tone: 'warn' as const }]
        : []),
      ...(selectionPreview ? [{ label: 'Rejected output', value: clip(selectionPreview, 120), tone: 'bad' as const }] : []),
    ],
    rawSlice: {
      status,
      reason: reason ?? null,
      error: errorCode ?? null,
      coverage: coverage ?? null,
      publish: rawPublish ?? null,
      selection: rawSelection ?? null,
      selectionPreview: selectionPreview ?? null,
    },
  });

  // Final Step: Verified Answer + Citations
  const finalState: StepState =
    input.failed || status === 'unavailable'
      ? 'failed'
      : status === 'partial' || status === 'clarification'
        ? 'warning'
        : 'done';

  pushStep({
    id: 'answer',
    kind: 'answer',
    title: 'Verified Answer + Citations',
    subtitle:
      finalState === 'failed'
        ? 'Unavailable fallback shown'
        : `${citations.length} official ${citations.length === 1 ? 'citation' : 'citations'} · ${formatMs(input.latencyMs)}`,
    state: finalState,
    plainEnglish:
      finalState === 'failed'
        ? 'Instead of guessing, RockyGPT returned a safe fallback telling the student it could not verify the answer.'
        : `Final reply delivered in ${formatMs(input.latencyMs)} with ${citations.length} verified Ramapo source ${citations.length === 1 ? 'link' : 'links'}.`,
    bugHint:
      finalState === 'failed'
        ? 'Final step returned a fallback because an earlier step failed — click "Jump to issue" or step backward to see why.'
        : undefined,
    logs: [
      { label: 'Status', value: status, tone: finalState === 'failed' ? 'bad' : finalState === 'warning' ? 'warn' : 'ok' },
      { label: 'Citations', value: String(citations.length), tone: citations.length > 0 ? 'ok' : 'neutral' },
      { label: 'Latency', value: formatMs(input.latencyMs), tone: 'neutral' },
      ...(brainTotalMs !== undefined ? [{ label: 'Brain time', value: formatMs(brainTotalMs), tone: 'neutral' as const }] : []),
      ...(callsMade !== undefined ? [{ label: 'Model calls', value: String(callsMade), tone: 'neutral' as const }] : []),
      ...(spentUsd !== undefined ? [{ label: 'Est. cost', value: `$${spentUsd.toFixed(4)}`, tone: 'neutral' as const }] : []),
    ],
    rawSlice: { status, citations, answer },
  });

  const firstFailed = steps.find((s) => s.state === 'failed');
  const firstWarning = steps.find((s) => s.state === 'warning');
  const firstIssueStep = firstFailed?.stepNumber ?? firstWarning?.stepNumber;

  return {
    steps,
    shelves,
    roundsCount,
    retryLoopActive,
    safetyFastLane,
    releaseVersion,
    model,
    status,
    answer,
    citations,
    latencyMs: input.latencyMs,
    brainTotalMs,
    spentUsd,
    firstIssueStep,
    selectedRefs,
    publishDiag,
  };
}
