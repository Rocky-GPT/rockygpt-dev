'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  ExternalLink,
  GitBranch,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { JsonViewer } from '@/components/JsonViewer';
import type { InspectorTab } from '@/lib/inspector-tabs';
import {
  buildPlaygroundFlow,
  explainDiagnosticReason,
  formatMs,
  type PlaygroundStep,
  type PublishDiagnostics,
  type ShelfId,
  type StepState,
  type StepTiming,
  type ToolBranchLog,
} from '@/lib/playground-flow';
import type { Turn } from './types';

const STATE_STYLE: Record<StepState, { border: string; badge: string; label: string }> = {
  done: {
    border: 'border-emerald-500/35 bg-emerald-500/[0.06]',
    badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    label: 'Passed',
  },
  warning: {
    border: 'border-amber-500/40 bg-amber-500/[0.07]',
    badge: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    label: 'Caution / Partial',
  },
  failed: {
    border: 'border-red-500/50 bg-red-500/[0.08]',
    badge: 'border-red-500/45 bg-red-500/15 text-red-300',
    label: 'Issue / Blocked',
  },
  skipped: {
    border: 'border-border/70 border-dashed bg-neutral-900/40 opacity-75',
    badge: 'border-white/10 bg-white/5 text-muted-foreground',
    label: 'Skipped',
  },
};

const TONE_PILL: Record<'ok' | 'warn' | 'bad' | 'neutral', string> = {
  ok: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  warn: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  bad: 'border-red-500/40 bg-red-500/15 text-red-300',
  neutral: 'border-white/10 bg-white/[0.04] text-muted-foreground',
};

const SHELF_LABEL: Record<ShelfId, string> = {
  entities: 'Entities',
  graph: 'Graph',
  documents: 'Documents',
  rules: 'Rules',
  schedules: 'Schedules',
};

function StateIcon({ state }: { state: StepState }) {
  if (state === 'failed') return <XCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />;
  if (state === 'warning') return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />;
  if (state === 'skipped') return <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
  return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />;
}

function FlowTrunkLine({ height = 'h-3' }: { height?: string }) {
  return <div aria-hidden="true" className={`mx-auto w-px bg-border ${height}`} />;
}

function formatStepTiming(timing?: StepTiming, showZeroTools = false): string | null {
  if (!timing || (timing.llmMs === undefined && timing.toolsMs === undefined)) return null;
  const parts: string[] = [];
  if (timing.llmMs !== undefined) parts.push(`LLM ${formatMs(timing.llmMs)}`);
  if (timing.toolsMs !== undefined && (showZeroTools || timing.toolsMs > 0)) {
    parts.push(`Tools ${formatMs(timing.toolsMs)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function isSafeExternalUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function parseSelectionJson(raw: string): { valid: true; data: unknown } | { valid: false } {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) {
      return { valid: true, data: parsed };
    }
    return { valid: false };
  } catch {
    return { valid: false };
  }
}

function FactCheckerVerdictCard({ diag }: { diag: PublishDiagnostics }) {
  const [rawOpen, setRawOpen] = useState(false);
  const parsedSelection = diag.rawSelection ? parseSelectionJson(diag.rawSelection) : null;
  const isRejected = diag.verdict === 'rejected';

  const summaryBadge =
    diag.summaryStatus === 'kept'
      ? { label: 'Kept', cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' }
      : diag.summaryStatus === 'dropped'
        ? { label: 'Dropped', cls: 'border-amber-500/45 bg-amber-500/15 text-amber-300' }
        : { label: 'None', cls: 'border-white/10 bg-white/[0.04] text-muted-foreground' };

  return (
    <div className="space-y-3 rounded-lg border border-border bg-background/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          {isRejected ? (
            <ShieldAlert className="h-4 w-4 text-red-400" aria-hidden="true" />
          ) : (
            <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          )}
          <span>Fact-Checker Verdict</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {diag.outcome && (
            <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {diag.outcome}
            </span>
          )}
          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
              isRejected
                ? 'border-red-500/45 bg-red-500/15 text-red-300'
                : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
            }`}
          >
            {isRejected ? 'Rejected' : 'Passed'}
          </span>
        </div>
      </div>

      {diag.rejectedReason && (
        <div className="space-y-1 rounded-md border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-200">
          <div className="font-medium text-red-300">
            {explainDiagnosticReason(diag.rejectedReason)}
          </div>
          <div className="break-all font-mono text-[11px] text-red-300/90">
            code: {diag.rejectedReason}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="rounded-md border border-border/70 bg-neutral-950/60 p-2">
          <div className="text-[11px] text-muted-foreground">Summary Gate</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${summaryBadge.cls}`}>
              {summaryBadge.label}
            </span>
            {diag.generalAdviceDropped && (
              <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                Advice dropped
              </span>
            )}
          </div>
        </div>

        <div className="rounded-md border border-border/70 bg-neutral-950/60 p-2">
          <div className="text-[11px] text-muted-foreground">Used vs. Retrieved</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-semibold text-foreground">
              {diag.selectedRefs.length} / {diag.retrievedCount} refs
            </span>
            {diag.selectedRefs.length > 0 && (
              <span className="font-mono text-[11px] text-emerald-300">
                ({diag.selectedRefs.join(', ')})
              </span>
            )}
          </div>
        </div>
      </div>

      {diag.summaryStatus === 'dropped' && (
        <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-100">
          {diag.summaryDropReason && (
            <div>
              <div className="font-medium text-amber-200">
                {explainDiagnosticReason(diag.summaryDropReason)}
              </div>
              <div className="break-all font-mono text-[11px] text-amber-300/90">
                reason: {diag.summaryDropReason}
              </div>
            </div>
          )}
          {diag.summaryText && (
            <blockquote className="break-words border-l-2 border-amber-400/60 pl-2.5 text-[11px] italic text-amber-100/90">
              “{diag.summaryText}”
            </blockquote>
          )}
        </div>
      )}

      {diag.warnings.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {diag.warnings.map((w) => (
            <span
              key={w}
              className="rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-200"
            >
              {w}
            </span>
          ))}
        </div>
      )}

      {diag.rawSelection && parsedSelection && (
        parsedSelection.valid ? (
          <JsonViewer
            data={parsedSelection.data}
            title="AI Final Selection"
            initialExpanded={false}
            className="rounded-md border border-border/80"
          />
        ) : (
          <div className="overflow-hidden rounded-md border border-border/80 bg-neutral-950/70">
            <button
              type="button"
              onClick={() => setRawOpen((prev) => !prev)}
              className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold text-neutral-300 hover:bg-white/[0.03]"
            >
              <span>AI Final Selection (raw text)</span>
              <span className="inline-flex items-center gap-1 text-[11px] font-normal text-neutral-400">
                {rawOpen ? 'Hide' : 'View'}
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${rawOpen ? 'rotate-180 text-sky-400' : ''}`}
                  aria-hidden="true"
                />
              </span>
            </button>
            {rawOpen && (
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words border-t border-white/5 bg-black/80 p-3 font-mono text-xs leading-relaxed text-red-200">
                {diag.rawSelection}
              </pre>
            )}
          </div>
        )
      )}
    </div>
  );
}

/**
 * Interactive top-to-bottom knowledge tree & step-by-step debugger for any turn in Ask & Inspect.
 * Shows Step 0 (Student Question), shelf hits, parallel branch previews (`USED` vs. `IGNORED`),
 * retry loops, per-step LLM/tool timings, and the Fact-Checker Verdict.
 */
export function PipelineTab({
  turn,
  tabs,
  onOpen,
  wide = false,
}: {
  turn: Turn;
  tabs: InspectorTab[];
  onOpen: (tab: InspectorTab) => void;
  wide?: boolean;
}) {
  const flow = useMemo(
    () =>
      buildPlaygroundFlow({
        question: turn.question,
        raw: turn.raw,
        latencyMs: turn.latencyMs,
        failed: turn.status === 'failed',
        failure: turn.failure,
      }),
    [turn]
  );

  const [activeStep, setActiveStep] = useState(
    () => flow.firstIssueStep ?? Math.max(0, flow.steps.length - 1)
  );
  const [selectedBranchIdx, setSelectedBranchIdx] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  // Reset active step to the first issue (or final step) when switching or completing turns.
  useEffect(() => {
    setPlaying(false);
    setSelectedBranchIdx(null);
    setActiveStep(flow.firstIssueStep ?? Math.max(0, flow.steps.length - 1));
  }, [turn.localId, flow.firstIssueStep, flow.steps.length]);

  useEffect(() => {
    if (!playing || flow.steps.length === 0) return;
    const timer = window.setTimeout(() => {
      setSelectedBranchIdx(null);
      setActiveStep((prev) => {
        if (prev + 1 >= flow.steps.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1350);
    return () => window.clearTimeout(timer);
  }, [playing, activeStep, flow.steps.length]);

  if (turn.status === 'pending') {
    return (
      <p className="px-5 py-4 text-xs text-muted-foreground">
        The pipeline stages arrive with the response.
      </p>
    );
  }

  const jumpToStep = (stepNumber: number, branchIdx: number | null = null) => {
    setPlaying(false);
    setActiveStep(stepNumber);
    setSelectedBranchIdx(branchIdx);
  };

  const jumpToShelf = (shelfId: ShelfId) => {
    const match = flow.steps.find((s) => s.shelvesHit?.includes(shelfId));
    if (match) {
      const branch = match.branches?.find(
        (b) => b.shelf === shelfId || b.secondaryShelves.includes(shelfId)
      );
      jumpToStep(match.stepNumber, branch?.index ?? null);
    }
  };

  const clampedStep = Math.min(activeStep, Math.max(0, flow.steps.length - 1));
  const currentStep: PlaygroundStep | undefined = flow.steps[clampedStep];
  const activeBranch: ToolBranchLog | undefined =
    currentStep?.branches && selectedBranchIdx !== null
      ? currentStep.branches.find((b) => b.index === selectedBranchIdx) ?? currentStep.branches[0]
      : currentStep?.branches?.[0];
  const priorMessages = Math.max(0, turn.request.messages.length - 1);

  return (
    <div className="space-y-4 p-4">
      {/* Turn Telemetry Header Strip + Step Playback Controls */}
      <section className="space-y-2.5 rounded-xl border border-border bg-neutral-900/60 p-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono">
            Release: {flow.releaseVersion}
          </span>
          {flow.model && (
            <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono">
              {flow.model}
            </span>
          )}
          {flow.brainTotalMs !== undefined && (
            <span className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-sky-300">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Brain {formatMs(flow.brainTotalMs)}
            </span>
          )}
          {flow.spentUsd !== undefined && (
            <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono">
              ${flow.spentUsd.toFixed(4)}
            </span>
          )}
          {priorMessages > 0 && (
            <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-sky-200">
              Follow-up · {priorMessages} prior {priorMessages === 1 ? 'msg' : 'msgs'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => jumpToStep(Math.max(0, clampedStep - 1))}
              disabled={clampedStep === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Previous
            </button>

            <button
              type="button"
              aria-pressed={playing}
              onClick={() => {
                if (playing) {
                  setPlaying(false);
                } else {
                  if (clampedStep >= flow.steps.length - 1) setActiveStep(0);
                  setPlaying(true);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-3 py-1 text-xs font-semibold text-neutral-950 transition-opacity hover:opacity-90"
            >
              {playing ? (
                <>
                  <Pause className="h-3 w-3" aria-hidden="true" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" aria-hidden="true" />
                  Play
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => jumpToStep(Math.min(flow.steps.length - 1, clampedStep + 1))}
              disabled={clampedStep >= flow.steps.length - 1}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => jumpToStep(0)}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {flow.firstIssueStep !== undefined && (
              <button
                type="button"
                onClick={() => jumpToStep(flow.firstIssueStep ?? 0)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25"
              >
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                Jump to issue (Step {flow.firstIssueStep})
              </button>
            )}
            <span className="rounded-md border border-white/10 bg-background px-2 py-1 font-mono text-xs text-foreground">
              Step {clampedStep} of {flow.steps.length - 1}
            </span>
          </div>
        </div>
      </section>

      {/* Main Content: 2 Columns when Expanded Wide, Stacked cleanly in Split Drawer */}
      <div className={wide ? 'grid grid-cols-1 gap-4 lg:grid-cols-12' : 'space-y-4'}>
        {/* TOP-TO-BOTTOM TREE PIPELINE */}
        <section
          className={`rounded-xl border border-border bg-neutral-900/50 p-3.5 sm:p-4 ${
            wide ? 'lg:col-span-7' : ''
          }`}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-foreground">
              <GitBranch className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              Top-to-Bottom Tree Pipeline
            </h2>
            <span className="text-[11px] text-muted-foreground">
              Click any box or shelf to inspect
            </span>
          </div>

          {/* Knowledge Shelf Foundation */}
          <div className="flex flex-col items-center">
            <div className="rounded-lg border border-border bg-background px-3 py-1 text-[11px] font-medium text-foreground">
              Official Campus Sources → Collection &amp; Verification
            </div>
            <FlowTrunkLine height="h-2.5" />
            <div className="flex flex-wrap items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-1 text-[11px] font-medium text-foreground">
              <Database className="h-3 w-3 text-sky-300" aria-hidden="true" />
              <span>Versioned Campus Knowledge</span>
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                {flow.releaseVersion}
              </span>
            </div>

            <svg
              aria-hidden="true"
              viewBox="0 0 500 24"
              preserveAspectRatio="none"
              className="hidden h-6 w-full text-border sm:block"
            >
              <path
                d="M250 0 V12 M50 12 H450 M50 12 V24 M150 12 V24 M250 12 V24 M350 12 V24 M450 12 V24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
            <div className="h-2.5 w-px bg-border sm:hidden" aria-hidden="true" />

            {/* 5 Knowledge Shelves */}
            <div className="grid w-full grid-cols-2 gap-1.5 sm:grid-cols-5">
              {flow.shelves.map((shelf) => {
                const isHitInActiveStep = currentStep?.shelvesHit?.includes(shelf.id);
                return (
                  <button
                    key={shelf.id}
                    type="button"
                    disabled={!shelf.active}
                    onClick={() => jumpToShelf(shelf.id)}
                    title={shelf.note || shelf.label}
                    className={`rounded-lg border px-2 py-1.5 text-center transition-all ${
                      isHitInActiveStep
                        ? 'border-sky-400 bg-sky-500/20 text-foreground ring-1 ring-sky-400/50'
                        : shelf.active
                          ? 'border-emerald-500/45 bg-emerald-500/10 text-foreground hover:border-sky-400'
                          : 'border-border/70 bg-background/50 text-muted-foreground opacity-65'
                    } ${shelf.active ? 'cursor-pointer' : 'cursor-default'}`}
                  >
                    <div className="text-[11px] font-semibold">{shelf.label}</div>
                    <div className="mt-0.5 font-mono text-[10px]">
                      {shelf.active ? `${shelf.count} ${shelf.count === 1 ? 'hit' : 'hits'}` : 'idle'}
                    </div>
                  </button>
                );
              })}
            </div>

            <svg
              aria-hidden="true"
              viewBox="0 0 500 24"
              preserveAspectRatio="none"
              className="hidden h-6 w-full text-border sm:block"
            >
              <path
                d="M50 0 V12 M150 0 V12 M250 0 V12 M350 0 V12 M450 0 V12 M50 12 H450 M250 12 V24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
            <div className="h-2.5 w-px bg-border sm:hidden" aria-hidden="true" />
          </div>

          {/* Step 0 -> Final Step Spine */}
          <div className="flex flex-col items-center space-y-1.5">
            {flow.steps.map((step, idx) => {
              const isSelected = clampedStep === step.stepNumber;
              const style = STATE_STYLE[step.state];
              const isPrevLoop =
                step.kind === 'retrieval' && step.round !== undefined && step.round > 1;
              const evalLooped =
                step.kind === 'evaluate' && step.subtitle.includes('Looping back');
              const isLast = idx === flow.steps.length - 1;
              const timingLabel = formatStepTiming(step.stepTiming, step.kind === 'retrieval');

              return (
                <div key={step.id} className="flex w-full flex-col items-center">
                  {idx > 0 && (
                    <div className="flex items-center gap-2 py-0.5 text-[11px] text-muted-foreground">
                      <span className="h-3 w-px bg-border" aria-hidden="true" />
                      {isPrevLoop && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-medium text-amber-200">
                          <RotateCw className="h-3 w-3" aria-hidden="true" />
                          Bounded retry loop → Round {step.round}
                        </span>
                      )}
                      {isLast && <ArrowDown className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />}
                    </div>
                  )}

                  <div className="relative w-full">
                    <button
                      type="button"
                      aria-current={isSelected ? 'step' : undefined}
                      onClick={() => jumpToStep(step.stepNumber)}
                      className={`w-full rounded-xl border p-2.5 text-left transition-all ${
                        isSelected
                          ? 'border-sky-400 bg-sky-500/10 ring-2 ring-sky-400/40'
                          : `${style.border} hover:border-sky-400/60`
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                              isSelected
                                ? 'bg-sky-400 text-neutral-950'
                                : 'border border-border bg-background text-muted-foreground'
                            }`}
                          >
                            Step {step.stepNumber}
                          </span>
                          <span className="truncate text-xs font-semibold text-foreground">
                            {step.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <StateIcon state={step.state} />
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${style.badge}`}>
                            {style.label}
                          </span>
                        </div>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-muted-foreground">{step.subtitle}</p>
                        {timingLabel && (
                          <span className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            <Clock className="h-2.5 w-2.5 text-sky-300/80" aria-hidden="true" />
                            {timingLabel}
                          </span>
                        )}
                      </div>

                      {flow.safetyFastLane && step.kind === 'question' && (
                        <div className="mt-1.5 inline-flex items-center gap-1.5 rounded border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[11px] text-red-200">
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          Safety Fast Lane activated
                        </div>
                      )}
                    </button>

                    {evalLooped && (
                      <div
                        aria-hidden="true"
                        className="mt-1 flex items-center justify-end gap-1.5 pr-2 text-[11px] text-amber-300"
                      >
                        <RotateCw className="h-3 w-3" />
                        <span>Needed more evidence — looped into next round</span>
                      </div>
                    )}

                    {step.branches && step.branches.length > 0 && (
                      <div className="mt-1.5 border-l-2 border-border pl-2.5">
                        <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Parallel branches ({step.branches.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {step.branches.map((branch) => {
                            const bSelected = isSelected && selectedBranchIdx === branch.index;
                            const bTone =
                              branch.status === 'error'
                                ? 'border-red-500/50 bg-red-500/15 text-red-200'
                                : branch.truncated || branch.refs.length === 0
                                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                                  : 'border-border bg-background text-foreground';
                            return (
                              <button
                                key={branch.index}
                                type="button"
                                onClick={() => jumpToStep(step.stepNumber, branch.index)}
                                className={`rounded-lg border px-2 py-1 text-left font-mono text-[11px] transition-colors ${
                                  bSelected
                                    ? 'border-sky-400 bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50'
                                    : bTone
                                } hover:border-sky-400`}
                              >
                                <span>{branch.summary}</span>
                                <span className="ml-1.5 opacity-75">[{SHELF_LABEL[branch.shelf]}]</span>
                                {branch.durationMs !== undefined && (
                                  <span className="ml-1.5 rounded bg-white/10 px-1 py-0.5 text-[10px] text-sky-300">
                                    {formatMs(branch.durationMs)}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* STEP INSPECTOR */}
        <aside className={wide ? 'space-y-4 lg:col-span-5' : 'space-y-4'}>
          <div
            aria-live="polite"
            className="space-y-4 rounded-xl border border-border bg-neutral-900/60 p-4"
          >
            {currentStep && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                  <div>
                    <div className="font-mono text-xs text-sky-300">
                      Step {currentStep.stepNumber} of {flow.steps.length - 1}
                    </div>
                    <h3 className="text-sm font-semibold text-foreground">{currentStep.title}</h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(() => {
                      const timingLabel = formatStepTiming(
                        currentStep.stepTiming,
                        currentStep.kind === 'retrieval'
                      );
                      if (!timingLabel) return null;
                      return (
                        <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                          <Clock className="h-3 w-3 text-sky-300/80" aria-hidden="true" />
                          {timingLabel}
                        </span>
                      );
                    })()}
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATE_STYLE[currentStep.state].badge}`}
                    >
                      {STATE_STYLE[currentStep.state].label}
                    </span>
                  </div>
                </div>

                {/* Plain-English Narration */}
                <p className="text-xs leading-relaxed text-foreground sm:text-sm">
                  {currentStep.plainEnglish}
                </p>

                {/* Bug Hint Alert */}
                {currentStep.bugHint && (
                  <div
                    className={`rounded-lg border p-3 text-xs leading-relaxed ${
                      currentStep.state === 'warning'
                        ? 'border-amber-500/45 bg-amber-500/10 text-amber-100'
                        : 'border-red-500/45 bg-red-500/10 text-red-200'
                    }`}
                  >
                    <div
                      className={`mb-1 flex items-center gap-1.5 font-semibold ${
                        currentStep.state === 'warning' ? 'text-amber-300' : 'text-red-300'
                      }`}
                    >
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {currentStep.state === 'warning'
                        ? 'Caution / Grounding Gap Detected'
                        : 'Possible Bug / Bottleneck Detected'}
                    </div>
                    <p>{currentStep.bugHint}</p>
                  </div>
                )}

                {/* Fact-Checker Verdict Card (Complete & Applicable?) */}
                {currentStep.kind === 'complete' && currentStep.publishDiag && (
                  <FactCheckerVerdictCard
                    key={`${turn.localId}-${flow.releaseVersion}-${flow.status}`}
                    diag={currentStep.publishDiag}
                  />
                )}

                {/* Selected Branch Log & Retrieved Evidence Previews (Adaptive Retrieval) */}
                {currentStep.branches && currentStep.branches.length > 0 && activeBranch && (
                  <div className="space-y-2.5 rounded-lg border border-border bg-background/80 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        Selected Branch Log ({SHELF_LABEL[activeBranch.shelf]})
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {activeBranch.refs.length} refs · {activeBranch.status}
                        {activeBranch.durationMs !== undefined ? ` · ${formatMs(activeBranch.durationMs)}` : ''}
                        {activeBranch.truncated ? ' · truncated' : ''}
                      </span>
                    </div>
                    <div className="break-words font-mono text-xs text-sky-300">
                      {activeBranch.summary}
                    </div>
                    {activeBranch.error && (
                      <div className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1 font-mono text-xs text-red-200">
                        error: {activeBranch.error}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {activeBranch.refs.length > 0 && (
                        <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-emerald-300">
                          refs: {activeBranch.refs.join(', ')}
                        </span>
                      )}
                      {activeBranch.need !== undefined && (
                        <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-muted-foreground">
                          need #{activeBranch.need}
                        </span>
                      )}
                      {activeBranch.chars !== undefined && (
                        <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-muted-foreground">
                          {activeBranch.chars.toLocaleString()} chars
                        </span>
                      )}
                      {activeBranch.durationMs !== undefined && (
                        <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-sky-300">
                          {formatMs(activeBranch.durationMs)}
                        </span>
                      )}
                    </div>

                    {(activeBranch.previews?.length ?? 0) > 0 && (
                      <div className="space-y-2 border-t border-border/70 pt-2.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Retrieved Evidence Records ({activeBranch.previews.length})
                        </div>
                        <div className="space-y-2">
                          {activeBranch.previews.map((preview, pIdx) => (
                            <div
                              key={`${preview.ref}-${pIdx}`}
                              className={`rounded-md border p-2.5 text-xs ${
                                preview.used
                                  ? 'border-emerald-500/35 bg-emerald-500/[0.05]'
                                  : 'border-border/70 bg-neutral-950/60 opacity-85'
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                                  {preview.ref}
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                    preview.used
                                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                      : 'border-white/10 bg-white/[0.04] text-muted-foreground'
                                  }`}
                                >
                                  {preview.used ? 'USED' : 'IGNORED'}
                                </span>
                                <span className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                                  {preview.kind}
                                </span>
                              </div>

                              {isSafeExternalUrl(preview.url) ? (
                                <a
                                  href={preview.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="mt-1.5 inline-flex items-center gap-1 break-words text-xs font-medium text-sky-300 hover:underline"
                                >
                                  <span>{preview.title}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                </a>
                              ) : (
                                <div className="mt-1.5 break-words text-xs font-medium text-foreground">
                                  {preview.title}
                                </div>
                              )}

                              {preview.snippet && (
                                <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                                  {preview.snippet}
                                </p>
                              )}

                              {preview.warning && (
                                <div className="mt-1.5 flex items-start gap-1.5 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200">
                                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-300" aria-hidden="true" />
                                  <span>{preview.warning}</span>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Link to Answer tab on final step */}
                {currentStep.kind === 'answer' && tabs.includes('answer') && (
                  <div>
                    <button
                      type="button"
                      onClick={() => onOpen('answer')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/20"
                    >
                      <span>View full answer &amp; citations</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}

                {/* System Telemetry Pills */}
                {currentStep.logs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      System Log
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {currentStep.logs.map((item) => (
                        <span
                          key={item.label}
                          className={`rounded-md border px-2 py-1 text-xs ${TONE_PILL[item.tone ?? 'neutral']}`}
                        >
                          <span className="opacity-75">{item.label}:</span>{' '}
                          <span className="font-mono font-medium">{item.value}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Collapsible Raw Slice */}
                {currentStep.rawSlice !== undefined && (
                  <JsonViewer
                    data={currentStep.rawSlice}
                    title="Step raw telemetry JSON"
                    initialExpanded={false}
                  />
                )}
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
