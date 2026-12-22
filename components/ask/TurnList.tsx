'use client';

import { Fragment, useEffect, useRef } from 'react';
import { AlertCircle, Check, Loader2, ShieldAlert, ThumbsDown, ThumbsUp } from 'lucide-react';
import { remembered, storyOf, type ListFilter } from '@/lib/answer-list';
import { formatMs, partialByNote } from '@/lib/answer-story';
import { plainPreview } from '@/lib/markdown-preview';
import type { Turn } from './types';
import { TONE_STYLE, WhyChip } from './WhyChip';

/** Questions that each show a different part of the Brain at work. */
const SAMPLES = [
  { badge: 'One fact', question: 'where is the registrar and whats their number', caption: 'One lookup in Facts & links, then the checker' },
  { badge: 'Two parts', question: 'how does medical leave work and who do i ask if i have a scholarship', caption: 'Several lookups at once, in more than one place' },
  { badge: 'Danger words', question: 'not 911 lol, where is the bookstore?', caption: 'What the danger check does with a joke' },
  { badge: 'Not there', question: 'is there a pottery club', caption: 'What it says when the campus data has no match' },
];

/** Which answers the list shows: all of them, or those that came out one way. */
export function ListFilters({ filters, active, onPick }: { filters: ListFilter[]; active: string; onPick: (id: string) => void }) {
  return (
    <div role="group" aria-label="Show answers" className="flex shrink-0 flex-wrap gap-1.5 border-b border-border px-4 py-2">
      {filters.map((filter) => (
        <button
          key={filter.id}
          type="button"
          aria-pressed={filter.id === active}
          onClick={() => onPick(filter.id)}
          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
            filter.id === active ? 'border-sky-400 bg-sky-500/20 text-sky-100' : `${TONE_STYLE[filter.tone]} hover:border-sky-400/60`
          }`}
        >
          {filter.label} <span className="font-mono opacity-75">{filter.count}</span>
        </button>
      ))}
    </div>
  );
}

export function TurnList({
  turns,
  selectedId,
  onSelect,
  onPickSample,
  busy = false,
  hiddenCount = 0,
  chatRuns,
}: {
  turns: Turn[];
  selectedId?: string;
  onSelect: (localId: string) => void;
  onPickSample?: (question: string) => void;
  busy?: boolean;
  /** Turns that the filter leaves out. */
  hiddenCount?: number;
  /** Runs that get a heading above each chat. */
  chatRuns: ReadonlySet<string>;
}) {
  // Stepping with the arrow keys keeps the picked question in view.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selectedId) return;
    listRef.current
      ?.querySelector(`[data-turn-id="${CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  if (turns.length === 0) {
    if (hiddenCount > 0) {
      return (
        <p className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
          No answer matches this filter.
        </p>
      );
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
        <p className="max-w-md text-sm leading-6 text-muted-foreground">
          Nothing asked yet. Ask below, or start with one of these. The Pipeline tab then shows every
          step the Brain took.
        </p>
        {onPickSample && (
          <div className="mt-5 grid w-full max-w-xl grid-cols-1 gap-2.5 text-left sm:grid-cols-2">
            {SAMPLES.map((sample) => (
              <button
                key={sample.question}
                type="button"
                disabled={busy}
                onClick={() => onPickSample(sample.question)}
                className="rounded-xl border border-border bg-neutral-900/60 p-3 transition-colors hover:border-sky-400/60 hover:bg-neutral-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="text-xs font-semibold text-sky-300">{sample.badge}</span>
                <p className="mt-1 text-xs font-medium text-foreground">{sample.question}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{sample.caption}</p>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={listRef} className="max-h-[55dvh] flex-1 space-y-2 overflow-y-auto p-4 lg:max-h-none">
      {turns.map((turn, index) => {
        const chat = chatLabel(turns, index, chatRuns);
        return (
          <Fragment key={turn.localId}>
            {chat && <p className="px-1 pt-2 text-[11px] font-semibold text-muted-foreground first:pt-0">{chat}</p>}
            <TurnRow turn={turn} selected={turn.localId === selectedId} onSelect={onSelect} />
          </Fragment>
        );
      })}
    </div>
  );
}

/** A heading above the first question of each chat, when a run has chats of more than one question. */
function chatLabel(turns: Turn[], index: number, chatRuns: ReadonlySet<string>): string | undefined {
  const turn = turns[index];
  const before = turns[index - 1];
  if (!turn.runId) return before?.runId ? 'Asked by hand' : undefined;
  if (chatRuns.has(turn.runId)) {
    return before?.runId === turn.runId && before.chat === turn.chat ? undefined : `Chat ${turn.chat ?? 1}`;
  }
  return before?.runId === turn.runId ? undefined : 'Each question on its own';
}

function TurnRow({ turn, selected, onSelect }: { turn: Turn; selected: boolean; onSelect: (localId: string) => void }) {
  const story = storyOf(turn);
  const memory = remembered(turn);
  const written = typeof turn.raw?.answer === 'string' ? turn.raw.answer : undefined;
  const settled = turn.status !== 'pending';
  return (
    <button
      data-turn-id={turn.localId}
      type="button"
      onClick={() => onSelect(turn.localId)}
      className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${
        selected ? 'border-sky-500/40 bg-sky-500/5' : 'border-border bg-muted/20 hover:bg-muted/40'
      }`}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0"><OutcomeIcon turn={turn} /></span>
        <span className="min-w-0 flex-1 text-sm leading-5 text-foreground">{turn.question}</span>
        {turn.mark === 'right' && <ThumbsUp aria-label="Marked right" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />}
        {turn.mark === 'wrong' && <ThumbsDown aria-label="Marked wrong" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />}
      </div>

      {/*
        Nothing is drawn where an answer would be until one arrives. A
        placeholder bubble would be text the brain did not send, which is
        exactly the thing a control room must never show.
      */}
      {settled && written && (
        <p className="mt-1.5 line-clamp-2 pl-5.5 text-xs leading-5 text-muted-foreground">{plainPreview(written)}</p>
      )}
      {turn.status === 'failed' && turn.failure && (
        <p className="mt-1.5 pl-5.5 text-xs leading-5 text-red-300">{turn.failure}</p>
      )}
      {settled && story.why.tone !== 'good' && story.suspects.length > 0 && (
        <p className="mt-1 line-clamp-2 pl-5.5 text-xs leading-5 text-amber-200/90">{story.suspects[0]}</p>
      )}
      {turn.note && <p className="mt-1 pl-5.5 text-xs italic leading-5 text-foreground/80">{turn.note}</p>}

      {settled && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-5.5 text-[11px] text-muted-foreground">
          <WhyChip why={story.why} />
          {story.detail === 'full' && story.found > 0 && <span>{story.used} of {story.found} records used</span>}
          {memory > 0 && <span title="Earlier messages of the chat that were sent with this question">remembers {memory}</span>}
          {turn.latencyMs !== undefined && <span>{formatMs(turn.latencyMs)}</span>}
          {story.usd !== undefined && <span>${story.usd.toFixed(4)}</span>}
        </div>
      )}
    </button>
  );
}

function OutcomeIcon({ turn }: { turn: Turn }) {
  if (turn.status === 'pending') return <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />;
  if (turn.status === 'failed') return <AlertCircle className="h-3.5 w-3.5 text-red-400" />;
  // The Brain said it couldn't answer. A shield rather than an alarm: nothing broke.
  if (turn.status === 'declined') return <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />;
  // The Brain's own verdict: a partial answer is not the same green as a full one.
  const full = turn.raw?.status === 'answered' || partialByNote(storyOf(turn));
  return <Check className={`h-3.5 w-3.5 ${full ? 'text-emerald-400' : 'text-amber-400'}`} />;
}
