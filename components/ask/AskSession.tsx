'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type { ComposerState } from '@/lib/chat-request';
import { isRunName } from '@/lib/bulk-run';
import { restoredTab, type InspectorTab } from '@/lib/inspector-tabs';
import type { LiveMatch } from '@/lib/live-match';
import type { RunSave } from './BulkRunner';
import type { Turn } from './types';
import { useLiveMatch } from './useLiveMatch';
import { useSavedRuns } from './useSavedRuns';

export type { InspectorTab };
const STORAGE_KEY = 'rockygpt-dev.ask-session.v1';
/** A bulk run changes the list many times a second; the tab's copy is written once it is quiet. */
const SAVE_AFTER_MS = 400;

interface AskSession {
  state: ComposerState;
  setState: Dispatch<SetStateAction<ComposerState>>;
  turns: Turn[];
  setTurns: Dispatch<SetStateAction<Turn[]>>;
  selectedId: string | undefined;
  setSelectedId: Dispatch<SetStateAction<string | undefined>>;
  inspectorOpen: boolean;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
  inspectorTab: InspectorTab;
  setInspectorTab: Dispatch<SetStateAction<InspectorTab>>;
  ready: boolean;
  storageWarning: string | undefined;
  /** What became of each bulk run's file on this computer. */
  runSaves: Record<string, RunSave>;
  /** Puts a saved bulk run back in the list. Answers false when its file can't be read. */
  openRun: (runId: string) => Promise<boolean>;
  /** Saves these turns on this computer and pushes them to GitHub. */
  saveToGitHub: (turns: Turn[]) => Promise<{ good: boolean; text: string }>;
  liveMatch: LiveMatch | null;
}

const AskSessionContext = createContext<AskSession | null>(null);

export function AskSessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ComposerState>({ message: '' });
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('pipeline');
  const [ready, setReady] = useState(false);
  const [storageWarning, setStorageWarning] = useState<string>();
  const liveMatch = useLiveMatch();
  const { saves: runSaves, noteSaved, openSavedRun, saveToGitHub } = useSavedRuns(turns);
  const restoredOnce = useRef(false);
  const storageReadable = useRef(true);

  const openRun = useCallback(async (runId: string) => {
    const opened = await openSavedRun(runId);
    if (!opened) return false;
    setTurns(previous => [...previous.filter(turn => turn.runId !== runId), ...opened]);
    return true;
  }, [openSavedRun]);

  useEffect(() => {
    // Fast Refresh can rerun effects while a request is still alive.
    if (restoredOnce.current) return;
    restoredOnce.current = true;
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const session = JSON.parse(saved) as Record<string, unknown>;
        if (!Array.isArray(session.turns) || !session.turns.every(isSavedTurn)) {
          throw new Error('Invalid saved conversation');
        }
        const restored = session.turns.map((turn): Turn => {
          if (turn.status === 'pending') {
            return {
              ...turn,
              status: 'failed',
              failure: 'The page reloaded before this reply arrived. Send the question again to retry.',
            };
          }
          // Saved by an earlier version of this page, which had one more outcome.
          return ['ok', 'declined', 'failed'].includes(turn.status) ? turn : { ...turn, status: 'failed' };
        });
        noteSaved(restored);
        if (Array.isArray(session.runs)) {
          for (const runId of session.runs.filter(isRunName)) {
            void openRun(runId).then(opened => {
              if (!opened) setStorageWarning(`The saved run ${runId} could not be opened again.`);
            });
          }
        }
        setTurns(restored);
        setState({ message: typeof session.message === 'string' ? session.message : '' });
        setSelectedId(restored.some(turn => turn.localId === session.selectedId)
          ? session.selectedId as string : restored.at(-1)?.localId);
        if (typeof session.inspectorOpen === 'boolean') setInspectorOpen(session.inspectorOpen);
        const savedTab = restoredTab(session.inspectorTab);
        if (savedTab) setInspectorTab(savedTab);
      }
    } catch {
      // Preserve unreadable saved data instead of overwriting it with empty turns.
      storageReadable.current = false;
      setStorageWarning('Could not restore tab storage. Keep this page open, and save to GitHub before leaving.');
    }
    setReady(true);
  }, [noteSaved, openRun]);

  useEffect(() => {
    // Do not replace a saved conversation with the empty server-rendered state.
    if (!ready || !storageReadable.current) return;
    const save = (kept: Turn[], runs: string[]) => sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
      message: state.message, turns: kept, runs, selectedId, inspectorOpen, inspectorTab,
    }));
    const timer = window.setTimeout(() => {
      try {
        save(turns, []);
        setStorageWarning(undefined);
      } catch {
        // A tab holds about 5 MB, and a long run has more. Its file on this computer has all of it.
        const runs = [...new Set(turns.flatMap(turn => turn.runId ?? []))];
        try {
          save(turns.filter(turn => !turn.runId), runs);
          setStorageWarning(undefined);
        } catch {
          setStorageWarning('This conversation could not be saved in this tab. Save to GitHub before reloading or leaving.');
        }
      }
    }, SAVE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [ready, state, turns, selectedId, inspectorOpen, inspectorTab]);

  const value = useMemo<AskSession>(
    () => ({
      state,
      setState,
      turns,
      setTurns,
      selectedId,
      setSelectedId,
      inspectorOpen,
      setInspectorOpen,
      inspectorTab,
      setInspectorTab,
      ready,
      storageWarning,
      runSaves,
      openRun,
      saveToGitHub,
      liveMatch,
    }),
    [state, turns, selectedId, inspectorOpen, inspectorTab, ready, storageWarning, runSaves, openRun, saveToGitHub, liveMatch]
  );

  return <AskSessionContext.Provider value={value}>{children}</AskSessionContext.Provider>;
}

function isSavedTurn(value: unknown): value is Turn {
  if (!value || typeof value !== 'object') return false;
  const turn = value as Turn;
  return typeof turn.localId === 'string' && typeof turn.question === 'string'
    && typeof turn.requestText === 'string' && Number.isFinite(turn.startedAt)
    && typeof turn.status === 'string'
    && Array.isArray(turn.request?.messages)
    && turn.request.messages.every(message => message
      && (message.role === 'user' || message.role === 'assistant')
      && typeof message.content === 'string');
}

export function useAskSession(): AskSession {
  const session = useContext(AskSessionContext);
  if (!session) throw new Error('useAskSession must be used inside AskSessionProvider.');
  return session;
}
