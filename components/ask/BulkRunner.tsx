'use client';

import { Loader2, Square } from 'lucide-react';
import { spentOn } from '@/lib/answer-list';
import type { Turn } from './types';

export interface BulkProgress {
  runId: string;
  running: boolean;
  stopped: boolean;
  /** Questions and chats in the whole run. */
  total: number;
  chats: number;
  stop: () => void;
}

/** What became of the run's file on this computer. */
export type RunSave = { state: 'saving' | 'saved' } | { state: 'failed'; problem: string } | undefined;

export function BulkRunner({ progress, turns, save }: { progress: BulkProgress; turns: Turn[]; save: RunSave }) {
  const { running, stopped, total, chats, stop, runId } = progress;
  const asked = turns.filter((turn) => turn.status !== 'pending').length;
  const percent = total === 0 ? 0 : Math.round((asked / total) * 100);
  const { usd } = spentOn(turns);

  return (
    <div className="shrink-0 border-b border-border bg-muted/30 px-4 py-2.5">
      <div className="flex items-center gap-3">
        <span className="shrink-0 text-xs font-medium text-foreground">
          {running ? 'Running' : stopped ? 'Stopped' : 'Finished'} {asked} of {total}
        </span>
        <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-sky-400 transition-[width] duration-200"
            style={{ width: `${percent}%` }}
          />
        </div>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">${usd.toFixed(3)}</span>
        {running && (
          <button
            type="button"
            onClick={stop}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-500/40 px-2 py-1 text-xs text-red-300 transition-colors hover:bg-red-500/10"
          >
            <Square className="h-3 w-3" />
            Stop
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        {chats === total
          ? 'Every question on its own, with no memory. '
          : `${chats === 1 ? 'One chat' : `${chats} chats`}. Every question remembers its chat, as on the student site. `}
        {save?.state === 'saving' && <Loader2 aria-label="Saving" className="inline h-3 w-3 animate-spin" />}
        {save?.state === 'saved' && <>Saved as <span className="font-mono">test-runs/runs/{runId}.json</span></>}
        {save?.state === 'failed' && <span className="text-red-300">Not saved: {save.problem} Click “Save to GitHub” to try again before you leave.</span>}
      </p>
    </div>
  );
}
