'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { inReadingOrder } from '@/lib/answer-list';
import { runName } from '@/lib/bulk-run';
import { syncText, type SyncResult } from '@/lib/sync-result';
import { exportConversation, turnsFromExport } from '@/lib/turn-export';
import type { RunSave } from './BulkRunner';
import type { Turn } from './types';

/** Saved soon after the last change, and at least this often while answers keep coming. */
const QUIET_MS = 1_500;
const LONGEST_WAIT_MS = 30_000;

async function put(runId: string, turns: Turn[]): Promise<RunSave> {
  try {
    const response = await fetch(`/api/local/runs?run=${encodeURIComponent(runId)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: exportConversation(inReadingOrder(turns.map((turn) => (turn.runId ? turn : { ...turn, runId })))),
    });
    if (response.ok) return { state: 'saved' };
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    return { state: 'failed', problem: body?.error ?? `HTTP ${response.status}.` };
  } catch {
    return { state: 'failed', problem: 'the developer site did not answer.' };
  }
}

function runsIn(turns: Turn[]): Map<string, Turn[]> {
  const runs = new Map<string, Turn[]>();
  for (const turn of turns) {
    if (turn.runId) runs.set(turn.runId, [...(runs.get(turn.runId) ?? []), turn]);
  }
  return runs;
}

/** The questions asked by hand, as a run of their own. Its name comes from the first one, so saving again writes the same file. */
function handRun(turns: Turn[], runs: Map<string, Turn[]>): [string, Turn[]] | null {
  const asked = turns.filter((turn) => !turn.runId);
  if (asked.length === 0) return null;
  const name = runName(new Date(asked[0].startedAt), 'Asked by hand');
  // The same questions, opened from their file, are already in the list. Do not write over them.
  return [runs.has(name) ? `${name} again` : name, asked];
}

/** Keeps a file of every bulk run in this tab, and writes it again when an answer or a mark changes. */
export function useSavedRuns(turns: Turn[]) {
  const [saves, setSaves] = useState<Record<string, RunSave>>({});
  const written = useRef(new Map<string, Turn[]>());
  const failed = useRef(new Set<string>());
  const lastAt = useRef(0);
  // One file at a time and in order, so an older copy never lands on top of a newer one.
  const queue = useRef<Promise<void>>(Promise.resolve());

  /** These turns came from storage, so their files already hold them. */
  const noteSaved = useCallback((restored: Turn[]) => {
    for (const [runId, now] of runsIn(restored)) written.current.set(runId, now);
  }, []);

  const openSavedRun = useCallback(async (runId: string): Promise<Turn[] | null> => {
    const body: unknown = await fetch(`/api/local/runs?run=${encodeURIComponent(runId)}`)
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    const opened = turnsFromExport(body, () => crypto.randomUUID())?.map((turn) => ({ ...turn, runId }));
    if (!opened?.length) return null;
    noteSaved(opened);
    setSaves((previous) => ({ ...previous, [runId]: { state: 'saved' } }));
    return opened;
  }, [noteSaved]);

  const isChanged = useCallback(([runId, now]: [string, Turn[]]) => {
    const before = written.current.get(runId);
    return !before || before.length !== now.length || now.some((turn, index) => turn !== before[index]);
  }, []);

  const write = useCallback((runId: string, now: Turn[]) => {
    written.current.set(runId, now);
    setSaves((previous) => ({ ...previous, [runId]: { state: 'saving' } }));
    queue.current = queue.current.then(async () => {
      const save = await put(runId, now);
      if (save?.state === 'failed') failed.current.add(runId);
      else failed.current.delete(runId);
      setSaves((previous) => ({ ...previous, [runId]: save }));
    });
  }, []);

  /** Saves all that is in the list, also the questions asked by hand, and pushes it to GitHub. */
  const saveToGitHub = useCallback(async (all: Turn[]): Promise<{ good: boolean; text: string }> => {
    const runs = runsIn(all);
    const byHand = handRun(all, runs);
    const wanted = byHand ? [...runs, byHand] : [...runs];
    for (const [runId, now] of wanted) if (isChanged([runId, now]) || failed.current.has(runId)) write(runId, now);
    await queue.current;
    const names = wanted.map(([runId]) => runId);
    const lost = names.filter((name) => failed.current.has(name));
    if (lost.length) return { good: false, text: `Not saved: ${lost.join(', ')}. Keep this page open and try again.` };
    const result = await fetch('/api/local/runs/sync', { method: 'POST' })
      .then((response) => (response.ok ? (response.json() as Promise<SyncResult>) : null))
      .catch(() => null);
    return syncText(result ?? { state: 'failed', held: [], problem: 'the developer site did not answer.' }, names);
  }, [isChanged, write]);

  useEffect(() => {
    const changed = [...runsIn(turns)].filter(isChanged);
    if (changed.length === 0) return;
    lastAt.current ||= Date.now();
    const overdue = Date.now() - lastAt.current > LONGEST_WAIT_MS;
    const timer = window.setTimeout(() => {
      lastAt.current = Date.now();
      for (const [runId, now] of changed) write(runId, now);
    }, overdue ? 0 : QUIET_MS);
    return () => window.clearTimeout(timer);
  }, [turns, isChanged, write]);

  return { saves, noteSaved, openSavedRun, saveToGitHub };
}
