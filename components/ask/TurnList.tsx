'use client';

import { useEffect, useRef } from 'react';
import { AlertCircle, Check, CircleDashed, Loader2, ShieldAlert } from 'lucide-react';
import { factPacketOf, packetSummary } from '@/lib/fact-packet';
import { plainPreview } from '@/lib/markdown-preview';
import { PLAYGROUND_SAMPLES } from '@/lib/playground-flow';
import type { Turn } from './types';

export function TurnList({
  turns,
  selectedId,
  onSelect,
  onPickSample,
  busy = false,
}: {
  turns: Turn[];
  selectedId?: string;
  onSelect: (localId: string) => void;
  onPickSample?: (question: string) => void;
  busy?: boolean;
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
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
        <p className="max-w-md text-sm leading-6 text-muted-foreground">
          Nothing asked yet. Ask any Ramapo question (and follow-ups) below or start with a quick
          test case to inspect every tree shelf, lookup preview, and verdict in the Pipeline tab.
        </p>
        {onPickSample && (
          <div className="mt-5 grid w-full max-w-xl grid-cols-1 gap-2.5 text-left sm:grid-cols-2">
            {PLAYGROUND_SAMPLES.map((sample) => (
              <button
                key={sample.id}
                type="button"
                disabled={busy}
                onClick={() => onPickSample(sample.question)}
                className="rounded-xl border border-border bg-neutral-900/60 p-3 transition-colors hover:border-sky-400/60 hover:bg-neutral-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-sky-300">{sample.badge}</span>
                  <span className="text-[11px] text-muted-foreground">Try live →</span>
                </div>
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
      {turns.map((turn) => {
        const selected = turn.localId === selectedId;
        const written = typeof turn.raw?.answer === 'string' ? turn.raw.answer : undefined;
        // With no written answer the Brain sent a Fact Packet: preview what it holds.
        const packet = factPacketOf(turn.raw);
        const preview = written ? plainPreview(written) : packet ? packetSummary(packet) : undefined;
        // The Brain's own verdict: a partial answer is not the same green as a full one.
        const verdict = typeof turn.raw?.status === 'string' ? turn.raw.status : undefined;
        return (
          <button
            key={turn.localId}
            data-turn-id={turn.localId}
            type="button"
            onClick={() => onSelect(turn.localId)}
            className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${
              selected
                ? 'border-sky-500/40 bg-sky-500/5'
                : 'border-border bg-muted/20 hover:bg-muted/40'
            }`}
          >
            <div className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0">
                {turn.status === 'pending' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                ) : turn.status === 'ok' ? (
                  <Check
                    className={`h-3.5 w-3.5 ${
                      verdict && verdict !== 'answered' ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  />
                ) : turn.status === 'not_built' ? (
                  // The new Brain's step for this route isn't built yet. Grey, not red.
                  <CircleDashed className="h-3.5 w-3.5 text-muted-foreground" />
                ) : turn.status === 'declined' ? (
                  // The Brain said it couldn't answer. Amber, and a shield rather
                  // than an alarm: nothing broke; its reply shows below.
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                ) : (
                  <AlertCircle className="h-3.5 w-3.5 text-red-400" />
                )}
              </span>
              <span className="min-w-0 flex-1 text-sm leading-5 text-foreground">
                {turn.question}
              </span>
            </div>

            {/*
              Nothing is drawn where an answer would be until one arrives. A
              placeholder bubble would be text the brain did not send, which is
              exactly the thing a control room must never show.
            */}
            {(turn.status === 'ok' || turn.status === 'declined') && preview && (
              <p className="mt-1.5 line-clamp-2 pl-5.5 text-xs leading-5 text-muted-foreground">
                {preview}
              </p>
            )}
            {turn.status === 'not_built' && (
              <p className="mt-1.5 pl-5.5 text-xs leading-5 text-muted-foreground">Not built yet</p>
            )}
            {(turn.status === 'failed' || turn.status === 'declined') && turn.failure && (
              <p
                className={`mt-1.5 font-mono text-xs leading-5 ${
                  turn.status === 'declined' ? 'text-amber-300' : 'text-red-300'
                }`}
              >
                {turn.failure}
              </p>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
              {turn.latencyMs !== undefined && (
                <span className="font-mono">{turn.latencyMs} ms</span>
              )}
              {turn.requestId && (
                <span className="truncate font-mono opacity-60">{turn.requestId}</span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
