'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { inReadingOrder } from '@/lib/answer-list';
import type { LiveMatch } from '@/lib/live-match';
import { exportConversation, turnsFromExport } from '@/lib/turn-export';
import type { RunSave } from './BulkRunner';
import type { Turn } from './types';

/** Saved soon after the last change, and at least this often while answers keep coming. */
const QUIET_MS = 1_500;
const LONGEST_WAIT_MS = 30_000;

async function put(runId: string, turns: Turn[], brains: LiveMatch | null): Promise<RunSave> {
  try {
    const response = await fetch(`/api/local/runs?run=${runId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: exportConversation(inReadingOrder(turns), new Date(), { run: runId, brains: brains && { headline: brains.headline, test: brains.test, live: brains.live } }),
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

/** Keeps a file of every bulk run in this tab, and writes it again when an answer or a mark changes. */
export function useSavedRuns(turns: Turn[], brains: LiveMatch | null) {
  const [saves, setSaves] = useState<Record<string, RunSave>>({});
  const written = useRef(new Map<string, Turn[]>());
  const lastAt = useRef(0);
  // Which code, settings and data answered, for the file. A new check alone does not write it again.
  const brainsRef = useRef(brains);
  useEffect(() => {
    brainsRef.current = brains;
  }, [brains]);
  // One file at a time and in order, so an older copy never lands on top of a newer one.
  const queue = useRef<Promise<void>>(Promise.resolve());

  /** These turns came from storage, so their files already hold them. */
  const noteSaved = useCallback((restored: Turn[]) => {
    for (const [runId, now] of runsIn(restored)) written.current.set(runId, now);
  }, []);

  const openSavedRun = useCallback(async (runId: string): Promise<Turn[] | null> => {
    const body: unknown = await fetch(`/api/local/runs?run=${runId}`)
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    const opened = turnsFromExport(body, () => crypto.randomUUID())?.map((turn) => ({ ...turn, runId }));
    if (!opened?.length) return null;
    noteSaved(opened);
    setSaves((previous) => ({ ...previous, [runId]: { state: 'saved' } }));
    return opened;
  }, [noteSaved]);

  useEffect(() => {
    const changed = [...runsIn(turns)].filter(([runId, now]) => {
      const before = written.current.get(runId);
      return !before || before.length !== now.length || now.some((turn, index) => turn !== before[index]);
    });
    if (changed.length === 0) return;
    lastAt.current ||= Date.now();
    const overdue = Date.now() - lastAt.current > LONGEST_WAIT_MS;
    const timer = window.setTimeout(() => {
      lastAt.current = Date.now();
      for (const [runId, now] of changed) {
        written.current.set(runId, now);
        setSaves((previous) => ({ ...previous, [runId]: { state: 'saving' } }));
        queue.current = queue.current.then(async () => {
          const save = await put(runId, now, brainsRef.current);
          setSaves((previous) => ({ ...previous, [runId]: save }));
        });
      }
    }, overdue ? 0 : QUIET_MS);
    return () => window.clearTimeout(timer);
  }, [turns]);

  return { saves, noteSaved, openSavedRun };
}
