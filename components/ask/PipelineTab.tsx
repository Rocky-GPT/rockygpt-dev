'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Clock,
  Database,
  ExternalLink,
  GitBranch,
  Link2,
  XCircle,
} from 'lucide-react';
import { JsonViewer } from '@/components/JsonViewer';
import {
  PIPES,
  countNames,
  explainReason,
  firstStep,
  formatMs,
  recordNames,
  storySteps,
  type Check,
  type Lookup,
  type PipeId,
  type RecordUse,
  type Round,
  type StepState,
  type Story,
  type StoryRecord,
  type StoryStep,
} from '@/lib/answer-story';
import type { InspectorTab } from '@/lib/inspector-tabs';
import { storyOf } from '@/lib/answer-list';
import { plainPreview } from '@/lib/markdown-preview';
import type { Turn } from './types';
import { TONE_STYLE, WhyChip } from './WhyChip';

const STATE_STYLE: Record<StepState, { border: string; badge: string; label: string }> = {
  done: {
    border: 'border-emerald-500/35 bg-emerald-500/[0.06]',
    badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    label: 'OK',
  },
  warning: {
    border: 'border-amber-500/40 bg-amber-500/[0.07]',
    badge: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    label: 'Look here',
  },
  failed: {
    border: 'border-red-500/50 bg-red-500/[0.08]',
    badge: 'border-red-500/45 bg-red-500/15 text-red-300',
    label: 'Stopped here',
  },
  skipped: {
    border: 'border-border/70 border-dashed bg-neutral-900/40',
    badge: 'border-white/10 bg-white/5 text-muted-foreground',
    label: 'Nothing to show',
  },
};

const USE_STYLE: Record<RecordUse, { label: string; pill: string; card: string }> = {
  shown: {
    label: 'Used',
    pill: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    card: 'border-emerald-500/35 bg-emerald-500/[0.05]',
  },
  proof: {
    label: 'Added as proof',
    pill: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    card: 'border-sky-500/35 bg-sky-500/[0.05]',
  },
  dropped: {
    label: 'Picked, not shown',
    pill: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    card: 'border-amber-500/40 bg-amber-500/[0.06]',
  },
  unused: {
    label: 'Not picked',
    pill: 'border-white/10 bg-white/[0.04] text-muted-foreground',
    card: 'border-border/70 bg-neutral-950/60',
  },
};

function StateIcon({ state }: { state: StepState }) {
  if (state === 'failed') return <XCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />;
  if (state === 'warning') return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />;
  if (state === 'skipped') return <CircleDashed className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
  return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />;
}

function Fact({ children, tone = '' }: { children: React.ReactNode; tone?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] ${tone || 'border-white/10 bg-white/[0.04] text-muted-foreground'}`}>
      {children}
    </span>
  );
}

function roundTime(round: Round | undefined): string {
  if (!round || round.aiMs === undefined) return '';
  return `AI ${formatMs(round.aiMs)}${round.lookups.length ? ` · lookups ${formatMs(round.toolsMs)}` : ''}`;
}

/**
 * How the Brain got to this answer, top to bottom, from the trace it sent. Click a step to see what
 * went in and what came out. A part the Brain did not send is called missing, never filled in.
 */
export function PipelineTab({
  turn,
  onOpen,
  wide = false,
}: {
  turn: Turn;
  onOpen: (tab: InspectorTab) => void;
  wide?: boolean;
}) {
  const story = storyOf(turn);
  const steps = useMemo(() => storySteps(story), [story]);
  const [active, setActive] = useState(() => firstStep(steps));
  const [lookup, setLookup] = useState<number | null>(null);

  // Another turn, or this turn's reply, opens at the step worth reading first.
  useEffect(() => {
    setLookup(null);
    setActive(firstStep(steps));
  }, [turn.localId, steps]);

  if (turn.status === 'pending') {
    return <p className="px-5 py-4 text-xs text-muted-foreground">The steps arrive with the answer.</p>;
  }

  const index = Math.min(active, steps.length - 1);
  const step = steps[index];
  const go = (next: number, lookupIndex: number | null = null) => {
    setActive(Math.max(0, Math.min(steps.length - 1, next)));
    setLookup(lookupIndex);
  };
  const openPipe = (pipe: PipeId) => {
    const at = steps.findIndex((item) => item.kind === 'round' && item.round?.lookups.some((call) => call.pipe === pipe));
    if (at >= 0) go(at, steps[at].round?.lookups.find((call) => call.pipe === pipe)?.index ?? null);
  };

  // Beside the steps when there is room, else right under the step it belongs to.
  const detail = (
    <aside
      aria-live="polite"
      className={`space-y-4 rounded-xl border border-border bg-neutral-900/60 p-4 ${wide ? 'lg:col-span-7' : 'mt-2 border-sky-400/50'}`}
    >
      {wide && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div>
            <div className="font-mono text-xs text-sky-300">Step {index + 1} of {steps.length}</div>
            <h3 className="text-sm font-semibold text-foreground">{step.title}</h3>
          </div>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATE_STYLE[step.state].badge}`}>
            {STATE_STYLE[step.state].label}
          </span>
        </div>
      )}
      <p className="text-sm leading-relaxed text-foreground">{step.text}</p>
      <StepDetail step={step} story={story} turn={turn} lookup={lookup} onOpen={onOpen} />
    </aside>
  );

  return (
    <div className="space-y-4 p-4">
      <WhyCard story={story} />
      <div className={wide ? 'grid grid-cols-1 gap-4 lg:grid-cols-12' : 'space-y-4'}>
        <section className={`rounded-xl border border-border bg-neutral-900/50 p-3.5 ${wide ? 'lg:col-span-5' : ''}`}>
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-foreground">
              <GitBranch className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              Step by step
            </h2>
            <span className="flex items-center gap-1.5">
              <StepButton title="Previous step" disabled={index === 0} onClick={() => go(index - 1)}>
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </StepButton>
              <StepButton title="Next step" disabled={index >= steps.length - 1} onClick={() => go(index + 1)}>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </StepButton>
            </span>
          </div>

          <Pipes story={story} active={step.round} onOpen={openPipe} />

          <ol className="mt-1">
            {steps.map((item, at) => (
              <li key={item.id}>
                <div aria-hidden="true" className="mx-auto h-2.5 w-px bg-border" />
                <StepCard
                  step={item}
                  number={at + 1}
                  selected={at === index}
                  openLookup={at === index ? lookup : null}
                  onOpen={(lookupIndex) => go(at, lookupIndex)}
                />
                {!wide && at === index && detail}
              </li>
            ))}
          </ol>
        </section>

        {wide && detail}
      </div>
    </div>
  );
}

/** The verdict on one line, with everything that may explain a wrong answer below it. */
function WhyCard({ story }: { story: Story }) {
  const { release, model, aiCalls, brainMs, usd, found, used, detail } = story;
  return (
    <section className="space-y-2.5 rounded-xl border border-border bg-neutral-900/60 p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xs font-semibold text-foreground">Why it came out this way</h2>
        <WhyChip why={story.why} />
      </div>
      <p className="text-sm leading-relaxed text-foreground">{story.why.text}</p>
      {story.suspects.length > 0 && (
        <div className={`rounded-lg border p-2.5 text-xs leading-relaxed ${TONE_STYLE.caution}`}>
          <p className="font-semibold">Worth a look if the answer is wrong</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-100/90">
            {story.suspects.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {detail === 'full' && <Fact tone={used > 0 ? TONE_STYLE.good : ''}>{used} of {found} records used</Fact>}
        {aiCalls !== undefined && <Fact>{aiCalls} AI {aiCalls === 1 ? 'call' : 'calls'}</Fact>}
        {brainMs !== undefined && <Fact><Clock className="h-3 w-3" aria-hidden="true" />{formatMs(brainMs)} in the Brain</Fact>}
        {usd !== undefined && <Fact>${usd.toFixed(4)}</Fact>}
        {release && <Fact><Database className="h-3 w-3" aria-hidden="true" />data {release}</Fact>}
        {model && <Fact>{model}</Fact>}
      </div>
    </section>
  );
}

/** The four places an answer can come from, and how often this one opened each. */
function Pipes({ story, active, onOpen }: { story: Story; active?: Round; onOpen: (pipe: PipeId) => void }) {
  const lookups = story.rounds.flatMap((round) => round.lookups);
  return (
    <div className="grid grid-cols-2 gap-1.5 xl:grid-cols-4">
      {PIPES.map((pipe) => {
        const calls = lookups.filter((call) => call.pipe === pipe.id);
        const records = calls.flatMap((call) => call.records);
        const used = records.filter((item) => item.use === 'shown' || item.use === 'proof').length;
        const general = pipe.id === 'general' && story.check?.published === true && story.check.kind === 'general_answer';
        const on = calls.length > 0 || general;
        const highlighted = active?.lookups.some((call) => call.pipe === pipe.id);
        return (
          <button
            key={pipe.id}
            type="button"
            disabled={calls.length === 0}
            onClick={() => onOpen(pipe.id)}
            title={pipe.holds}
            className={`rounded-lg border px-2 py-1.5 text-center transition-colors ${
              highlighted
                ? 'border-sky-400 bg-sky-500/20'
                : on ? 'border-emerald-500/45 bg-emerald-500/10' : 'border-border/70 bg-background/50 opacity-60'
            } ${calls.length ? 'hover:border-sky-400' : 'cursor-default'}`}
          >
            <span className="block text-[11px] font-semibold text-foreground">{pipe.label}</span>
            <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">
              {calls.length
                ? `${calls.length} ${calls.length === 1 ? 'lookup' : 'lookups'}${story.detail === 'full' ? ` · ${used}/${records.length} used` : ''}`
                : general ? 'answered here' : 'not opened'}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function StepCard({
  step,
  number,
  selected,
  openLookup,
  onOpen,
}: {
  step: StoryStep;
  number: number;
  selected: boolean;
  openLookup: number | null;
  onOpen: (lookup: number | null) => void;
}) {
  const time = roundTime(step.round);
  return (
    <div className={`rounded-xl border p-2.5 ${selected ? 'border-sky-400 bg-sky-500/10 ring-2 ring-sky-400/30' : STATE_STYLE[step.state].border}`}>
      <button type="button" aria-current={selected ? 'step' : undefined} onClick={() => onOpen(null)} className="w-full text-left">
        <span className="flex items-center gap-2">
          <span className="shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{number}</span>
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">{step.title}</span>
          <StateIcon state={step.state} />
        </span>
        <span className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>{step.subtitle}</span>
          {time && <span className="font-mono text-[10px]">{time}</span>}
        </span>
      </button>
      {step.kind === 'round' && step.round && (
        <div className="mt-2 flex flex-col gap-1.5">
          {step.round.lookups.map((call) => (
            <button
              key={call.index}
              type="button"
              onClick={() => onOpen(call.index)}
              className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 text-left text-[11px] transition-colors hover:border-sky-400 ${
                openLookup === call.index
                  ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                  : call.status === 'error' || call.status === 'unfinished'
                    ? 'border-red-500/50 bg-red-500/10 text-red-200'
                    : call.status === 'ok' && call.records.length + call.names.length === 0
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                      : 'border-border bg-background text-foreground'
              }`}
            >
              <span className="min-w-0 truncate">{call.label}</span>
              <span className="shrink-0 font-mono text-[10px] opacity-75">{lookupResult(call)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function lookupResult(call: Lookup): string {
  if (call.status === 'error') return 'failed';
  if (call.status === 'unfinished') return 'not finished';
  if (call.status === 'unknown') return call.tool;
  const used = call.records.filter((item) => item.use === 'shown' || item.use === 'proof').length;
  return `${call.names.length ? `${countNames(call.names)} names` : `${call.records.length} found`} · ${used} used`;
}

function StepDetail({
  step,
  story,
  turn,
  lookup,
  onOpen,
}: {
  step: StoryStep;
  story: Story;
  turn: Turn;
  lookup: number | null;
  onOpen: (tab: InspectorTab) => void;
}) {
  if (step.kind === 'question') return <Memory turn={turn} />;
  if (step.kind === 'round') {
    const calls = step.round?.lookups ?? [];
    const shown = calls.filter((call) => lookup === null || call.index === lookup);
    return (
      <div className="space-y-4">
        {shown.map((call) => <LookupDetail key={call.index} call={call} />)}
      </div>
    );
  }
  if (step.kind === 'reply') return <ReplyDetail story={story} round={step.round} which={step.reply} />;
  if (step.kind === 'check') return story.check ? <CheckDetail check={story.check} story={story} /> : null;
  return (
    <button
      type="button"
      onClick={() => onOpen('answer')}
      className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/20"
    >
      Open the answer
    </button>
  );
}

/** The question, and the part of the chat that the AI was given with it. */
function Memory({ turn }: { turn: Turn }) {
  const earlier = turn.request.messages.slice(0, -1);
  const [open, setOpen] = useState(false);
  const shown = open ? earlier : earlier.slice(-4);
  const left = turn.request.omittedMessages ?? 0;
  return (
    <div className="space-y-3">
      <blockquote className="border-l-2 border-sky-400/60 pl-3 text-sm text-foreground">{turn.question}</blockquote>
      {earlier.length === 0 ? (
        <p className="text-xs text-muted-foreground">Sent with no earlier messages, so the AI remembers nothing of a chat here.</p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-foreground">
            What the AI was given to remember: {earlier.length} earlier {earlier.length === 1 ? 'message' : 'messages'}
          </p>
          <p className="text-xs text-muted-foreground">
            To see if it understood a word like “it” or “that place”, read the words it searched for in round 1.
            {left > 0 && ` ${left} older ${left === 1 ? 'message was' : 'messages were'} left out, because a chat can only be so long.`}
          </p>
          {earlier.length > shown.length && (
            <button type="button" onClick={() => setOpen(true)} className="text-xs text-sky-300 hover:underline">
              Show the {earlier.length - shown.length} before these
            </button>
          )}
          <ol className="space-y-1.5">
            {shown.map((message, at) => (
              <li
                key={at}
                className={`rounded-md border px-2.5 py-1.5 text-xs leading-relaxed ${
                  message.role === 'user' ? 'border-sky-500/30 bg-sky-500/[0.06] text-foreground' : 'border-border bg-background/60 text-muted-foreground'
                }`}
              >
                <span className="font-semibold">{message.role === 'user' ? 'Student' : 'RockyGPT'}: </span>
                <span className="line-clamp-4 whitespace-pre-line break-words">{plainPreview(message.content)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function LookupDetail({ call }: { call: Lookup }) {
  const [raw, setRaw] = useState(false);
  const pipe = PIPES.find((item) => item.id === call.pipe);
  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-background/80 p-3">
      <div>
        <p className="break-words text-xs font-semibold text-foreground">{call.label}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <Fact>{call.tool}</Fact>
          <Fact>{pipe?.label}</Fact>
          {call.status === 'ok' && <Fact>{call.records.length} found</Fact>}
          {call.names.length > 0 && <Fact>{countNames(call.names)} names listed</Fact>}
          {call.ms !== undefined && <Fact>{formatMs(call.ms)}</Fact>}
          {call.chars !== undefined && <Fact>{call.chars.toLocaleString()} letters</Fact>}
          {call.truncated && <Fact tone={TONE_STYLE.caution}>cut short</Fact>}
        </div>
      </div>
      {call.status === 'error' && (
        <p className={`rounded border px-2 py-1 text-xs ${TONE_STYLE.bad}`}>{call.error ?? 'It failed and gave no reason.'}</p>
      )}
      {call.status === 'unfinished' && (
        <p className={`rounded border px-2 py-1 text-xs ${TONE_STYLE.bad}`}>The answer ran out of time before this lookup was done.</p>
      )}
      {call.status === 'unknown' && (
        <p className="text-xs text-muted-foreground">This Brain did not send what came back.</p>
      )}
      {call.status === 'ok' && call.records.length + call.names.length === 0 && (
        <p className={`rounded border px-2 py-1 text-xs ${TONE_STYLE.caution}`}>
          Nothing came back. The campus data does not have it, or these were the wrong words.
        </p>
      )}
      {call.note && <Quote label="The Brain’s note to the AI about this lookup">{call.note}</Quote>}
      {call.records.map((item, at) => <RecordCard key={`${item.ref}-${at}`} item={item} />)}
      {call.names.length > 0 && <NameList call={call} />}
      <JsonViewer data={call.args} title="What the AI asked for" initialExpanded={false} className="rounded-md border border-border/80" />
      {call.output && (
        <div>
          <button type="button" onClick={() => setRaw((open) => !open)} className="text-xs text-sky-300 hover:underline">
            {raw ? 'Hide' : 'Show'} everything the AI read from this lookup
          </button>
          {raw && (
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/80 bg-black/60 p-3 font-mono text-[11px] leading-5 text-foreground">
              {prettyJson(call.output)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/** All clubs, programs or professors that the AI could pick from, with the picked ones marked. */
function NameList({ call }: { call: Lookup }) {
  const [open, setOpen] = useState(false);
  const picked = new Set(call.records.filter((item) => item.use !== 'unused').map((item) => item.ref));
  return (
    <div className="rounded-md border border-border bg-background/60 p-2.5 text-xs">
      <p className="text-muted-foreground">
        The AI asked for a topic, so the Brain also listed all {countNames(call.names)} names of this kind.{' '}
        <button type="button" onClick={() => setOpen((value) => !value)} className="text-sky-300 hover:underline">
          {open ? 'Hide the names' : 'Show the names'}
        </button>
      </p>
      {open && call.names.map(({ group, names }) => (
        <div key={group} className="mt-2">
          <p className="font-semibold text-foreground">{group} <span className="font-normal text-muted-foreground">({names.length})</span></p>
          <p className="mt-1 flex flex-wrap gap-1">
            {names.map(({ ref, name }) => (
              <span key={ref} title={ref} className={`rounded border px-1.5 py-0.5 ${picked.has(ref) ? USE_STYLE.shown.pill : 'border-white/10 bg-white/[0.04] text-muted-foreground'}`}>{name}</span>
            ))}
          </p>
        </div>
      ))}
    </div>
  );
}

function RecordCard({ item }: { item: StoryRecord }) {
  const [open, setOpen] = useState(false);
  const style = USE_STYLE[item.use];
  const long = item.text.length > 220;
  return (
    <div className={`rounded-md border p-2.5 text-xs ${style.card}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">{item.ref}</span>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${style.pill}`}>{style.label}</span>
        <span className="text-[11px] text-muted-foreground">{item.kind}{item.closest && ' · the closest, not the day or time asked for'}</span>
      </div>
      <p className="mt-1.5 break-words font-medium text-foreground">
        {/^https?:\/\//i.test(item.url) ? (
          <a href={item.url} target="_blank" rel="noopener noreferrer" className="text-sky-300 hover:underline">
            {item.title} <ExternalLink className="inline h-3 w-3" aria-hidden="true" />
          </a>
        ) : item.title}
        {item.heading && item.heading !== item.title && <span className="text-muted-foreground"> · {item.heading}</span>}
      </p>
      {item.text && (
        <p className="mt-1 whitespace-pre-line break-words leading-relaxed text-muted-foreground">
          {open || !long ? item.text : `${item.text.slice(0, 220).trimEnd()}…`}{' '}
          {long && (
            <button type="button" onClick={() => setOpen((value) => !value)} className="text-sky-300 hover:underline">
              {open ? 'less' : 'more'}
            </button>
          )}
        </p>
      )}
      {item.nameOnly && <p className="mt-1 text-muted-foreground">The AI saw only this name in the list below, and picked it.{item.use === 'shown' && ' The code printed its whole record.'}</p>}
      {item.links.length > 0 && (
        <p className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
          <Link2 className="h-3 w-3 text-sky-300" aria-hidden="true" />
          {item.links.map((link) => (
            <span key={link} className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5">{link.replaceAll('_', ' ')}</span>
          ))}
        </p>
      )}
      {item.reason && <p className="mt-1.5 text-amber-200">{explainReason(item.reason)}</p>}
      {!item.usable && <p className="mt-1.5 text-amber-200">The checker may not print this one, because a part of it was cut off.</p>}
      {item.warning && <p className="mt-1.5 text-[11px] text-muted-foreground">Note shown to students: {item.warning}</p>}
    </div>
  );
}

function ReplyDetail({ story, round, which }: { story: Story; round?: Round; which?: 'first' | 'second' }) {
  const { secondTry } = story;
  const reply = secondTry && which ? secondTry.replies[which === 'first' ? 0 : 1] ?? '' : story.reply;
  const check = secondTry && which ? secondTry.checks[which === 'first' ? 0 : 1] : story.check;
  const parsed = parseJson(reply);
  return (
    <div className="space-y-3">
      {round && (
        <div className="flex flex-wrap gap-1.5">
          {round.aiMs !== undefined && <Fact>{formatMs(round.aiMs)}</Fact>}
          {round.promptTokens !== undefined && <Fact>{round.promptTokens.toLocaleString()} tokens read</Fact>}
          {round.replyTokens !== undefined && <Fact>{round.replyTokens.toLocaleString()} tokens written</Fact>}
        </div>
      )}
      {/* The step "Checker" is about the reply that the Brain used, so what it said about the other one stands here. */}
      {check && secondTry && which !== secondTry.chosen ? <CheckDetail check={check} story={story} /> : (
        <>
          {check?.summary && <Quote label="Its sentence">{check.summary}</Quote>}
          {check?.advice && <Quote label="Its general advice">{check.advice}</Quote>}
        </>
      )}
      {parsed !== undefined ? (
        <JsonViewer data={parsed} title="The reply, exactly as the AI wrote it" initialExpanded className="rounded-md border border-border/80" />
      ) : reply ? (
        <Quote label="The reply, exactly as the AI wrote it">{reply}</Quote>
      ) : null}
      {which === 'first' && secondTry?.told && <Quote label="What the Brain then told the AI">{secondTry.told}</Quote>}
    </div>
  );
}

function CheckDetail({ check, story }: { check: Check; story: Story }) {
  const names = recordNames(story);
  return (
    <div className="space-y-3 text-xs">
      {check.summary && (
        <div className="space-y-2">
          <Quote label={!check.published ? 'The AI’s sentence (not shown)' : check.summaryDropped ? `The AI’s sentence (${check.summaryKept ? 'a part of it hidden' : 'hidden'})` : 'The AI’s sentence (shown)'}>
            {check.summary}
          </Quote>
          {check.unproven.length > 0 && (
            <p className={`rounded border px-2 py-1 ${TONE_STYLE.caution}`}>No proof found for: {check.unproven.join(', ')}</p>
          )}
          {check.foundIn.length > 0 && <p className="text-muted-foreground">Not picked, but found: {check.foundIn.join('; ')}</p>}
          {check.summaryKept && <Quote label="What the student sees of it">{check.summaryKept}</Quote>}
        </div>
      )}
      {check.proofs.map((proof) => (
        <p key={`${proof.url}-${proof.facts.join()}`} className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-sky-200">
          Proof added for {proof.facts.join(', ')}, from “{proof.title}”.
        </p>
      ))}
      {check.picks.length > 0 && (
        <div>
          <p className="mb-1 font-semibold text-foreground">Records the AI picked</p>
          <ul className="space-y-1">
            {check.picks.map((pick, at) => (
              <li key={`${pick.ref}-${at}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-mono text-foreground">{pick.ref}</span>
                {names.has(pick.ref) && <span className="text-foreground">{names.get(pick.ref)}</span>}
                <span className={pick.shown && check.published ? 'text-emerald-300' : 'text-amber-300'}>
                  {pick.shown && check.published ? 'shown' : pick.reason ? 'left out' : 'not shown'}
                </span>
                {pick.fields && <span className="text-muted-foreground">fields: {pick.fields.join(', ')}</span>}
                {pick.anchor && <span className="text-muted-foreground">quote: “{pick.anchor}”</span>}
                {pick.reason && <span className="text-muted-foreground">{explainReason(pick.reason)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {check.advice && (
        <p className="text-muted-foreground">General advice: {!check.published ? 'not shown' : check.adviceDropped ? `hidden, because it ${check.adviceDropped}` : 'shown'}.</p>
      )}
      {check.warnings.length > 0 && (
        <div>
          <p className="mb-1 font-semibold text-foreground">Notes added for the student</p>
          <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">{check.warnings.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      )}
      <p className="border-t border-border pt-2 text-muted-foreground">
        The checker compares numbers, dates, times, prices, rooms, phones and emails. It does not check the meaning, so a “checked” answer can still be wrong.
      </p>
    </div>
  );
}

function Quote({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-foreground">{label}</p>
      <blockquote className="whitespace-pre-wrap break-words border-l-2 border-sky-400/60 pl-3 text-sm leading-relaxed text-foreground">{children}</blockquote>
    </div>
  );
}

function StepButton({ title, disabled, onClick, children }: { title: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="rounded-lg border border-border bg-background p-1 text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function parseJson(value: string): unknown {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function prettyJson(value: string): string {
  const parsed = parseJson(value);
  return parsed === undefined ? value : JSON.stringify(parsed, null, 2);
}
