'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudUpload,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Trash2,
} from 'lucide-react';
import { BulkQuestionModal } from '@/components/BulkQuestionModal';
import { PageHeader } from '@/components/shell/PageHeader';
import { StatusPill } from '@/components/shell/StatusPill';
import { inReadingOrder, listFilters, matchesFilter, runsWithChats } from '@/lib/answer-list';
import { NEW_CHAT_LINE, pause, runName, runPool, type BulkPlan, type BulkQuestion } from '@/lib/bulk-run';
import { buildChatRequest, validate, type HistoryMessage } from '@/lib/chat-request';
import { BulkRunner, type BulkProgress } from './BulkRunner';
import { Composer } from './Composer';
import { useAskSession } from './AskSession';
import { neighborTab } from '@/lib/inspector-tabs';
import type { LiveMatch } from '@/lib/live-match';
import { turnTabs } from './turnTabs';
import { TurnInspector } from './TurnInspector';
import { ListFilters, TurnList } from './TurnList';
import { conversationHistory, historyOf, turnOutcome, type Turn } from './types';

interface SendOptions {
  signal?: AbortSignal;
  /** The question's place in a bulk run, which keeps its own chat. */
  bulk?: { runId: string; chat: number; history: HistoryMessage[]; item: BulkQuestion };
}

/** A busy Brain (429) is asked the same bulk question again, up to a minute later in all. */
const BUSY_TRIES = 6;
const BUSY_WAIT_MS = 10_000;

type GitHubSave = { state: 'saving' } | { state: 'done'; good: boolean; text: string; list: Turn[] } | null;

export function AskWorkbench() {
  const {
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
  } = useAskSession();
  const [busy, setBusy] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [inspectorWide, setInspectorWide] = useState(false);
  const [bulk, setBulk] = useState<BulkProgress | null>(null);
  const [filter, setFilter] = useState('all');
  const [gitHubSave, setGitHubSave] = useState<GitHubSave>(null);
  const turnsRef = useRef(turns);
  const liveMatchRef = useRef(liveMatch);
  const problems = useMemo(() => validate(state), [state]);
  const ordered = useMemo(() => inReadingOrder(turns), [turns]);
  const pendingReply = turns.some(turn => turn.status === 'pending');

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  useEffect(() => {
    liveMatchRef.current = liveMatch;
  }, [liveMatch]);

  // The bulk run's progress and Stop button live in this page. Leaving the
  // page used to leave a paid run going with no way to stop it, writing turns
  // into the session behind the next page's back, so leaving stops it.
  const bulkStopRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    bulkStopRef.current = bulk?.running ? bulk.stop : null;
  }, [bulk]);
  useEffect(() => () => bulkStopRef.current?.(), []);

  const send = useCallback(
    async (message: string, options: SendOptions = {}): Promise<Turn> => {
      const startedAt = Date.now();
      const startedMono = performance.now();
      const elapsedUs = () => Math.round((performance.now() - startedMono) * 1_000);
      const { bulk: place } = options;
      const body = buildChatRequest(place?.history ?? conversationHistory(turnsRef.current), message);
      const requestText = JSON.stringify(body);
      const localId = crypto.randomUUID();
      const pending: Turn = {
        localId,
        question: message.trim(),
        request: body,
        requestText,
        status: 'pending',
        startedAt,
        ...(place && {
          bulk: true,
          runId: place.runId,
          chat: place.chat,
          expected: place.item.expected,
          mustNot: place.item.mustNot,
        }),
      };

      turnsRef.current = [...turnsRef.current, pending];
      setTurns(previous => [...previous, pending]);
      if (!place) setSelectedId(localId);

      let current = pending;
      let preparedUs = 0;
      let headersUs: number | undefined;
      let bodyUs: number | undefined;
      let brainTotalUs: number | undefined;
      const write = (turn: Turn) => {
        current = turn;
        turnsRef.current = turnsRef.current.map((existing) =>
          existing.localId === localId ? turn : existing
        );
        // Read the shared session, including turns created after page navigation.
        // A cleared conversation also stays cleared when a late reply arrives.
        setTurns(previous => previous.map(existing => existing.localId === localId ? turn : existing));
      };
      const settle = (patch: Partial<Turn>): Turn => {
        const finishedAt = Date.now();
        const totalUs = elapsedUs();
        const match = liveMatchRef.current;
        write({
          ...current,
          ...patch,
          // Kept with the answer: the run can be opened again after the live Brain has changed.
          brains: match ? { headline: match.headline, test: match.test, live: match.live } : undefined,
          finishedAt,
          latencyMs: totalUs / 1_000,
          timing: { totalUs, preparedUs, headersUs, bodyUs, brainTotalUs },
        });
        return current;
      };

      try {
        const ask = () => {
          preparedUs = elapsedUs();
          return fetch('/api/brain/chat', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: requestText,
            signal: options.signal,
          });
        };
        let response = await ask();
        for (let tries = 1; place && response.status === 429 && tries < BUSY_TRIES; tries += 1) {
          await pause(BUSY_WAIT_MS, options.signal);
          response = await ask();
        }
        headersUs = elapsedUs();
        const serverTime = response.headers.get('x-rockygpt-brain-total-us');
        if (serverTime !== null && /^\d+$/.test(serverTime)) {
          const duration = Number(serverTime);
          if (Number.isSafeInteger(duration)) brainTotalUs = duration;
        }
        const httpStatus = response.status;
        const rawText = await response.text();
        bodyUs = elapsedUs();
        let raw: Record<string, unknown> | undefined;
        try {
          raw = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          raw = undefined;
        }
        const status = turnOutcome(httpStatus, raw);

        return settle({
          status,
          httpStatus,
          rawText,
          raw,
          requestId:
            response.headers.get('x-request-id') ??
            (typeof raw?.requestId === 'string' ? raw.requestId : undefined),
          failure: status === 'failed' ? describeFailure(httpStatus, raw) : undefined,
        });
      } catch (error) {
        const stopped = error instanceof DOMException && error.name === 'AbortError';
        const raw = stopped
          ? {
              error: 'The request was stopped before the Brain answered.',
              reason: 'cancelled',
              detail: 'The Dev UI cancelled this request.',
              retryable: true,
            }
          : {
              error: 'The Dev UI could not complete the request.',
              reason: 'client_network_error',
              detail: error instanceof Error ? error.message : String(error),
              retryable: true,
            };
        return settle({
          status: 'failed',
          raw,
          failure: describeFailure(0, raw),
        });
      }
    },
    [setSelectedId, setTurns]
  );

  const sendFromComposer = useCallback(async () => {
    if (!ready || busy || pendingReply || bulk?.running || problems.length > 0) return;
    const message = state.message;
    setState({ message: '' });
    setBusy(true);
    try {
      await send(message);
    } finally {
      setBusy(false);
    }
  }, [ready, pendingReply, bulk?.running, busy, problems.length, send, setState, state.message]);

  const startBulk = async (plan: BulkPlan) => {
    const controller = new AbortController();
    const total = plan.chats.reduce((sum, chat) => sum + chat.length, 0);
    const runId = runName(new Date(), plan.name, total);
    const progress: BulkProgress = {
      runId,
      running: true,
      stopped: false,
      total,
      chats: plan.chats.length,
      stop: () => controller.abort(),
    };
    setFilter('all');
    setBulk(progress);
    await runPool(plan.chats, plan.atOnce, controller.signal, async (chat, at) => {
      const history: HistoryMessage[] = [];
      for (const item of chat) {
        if (controller.signal.aborted) return;
        const turn = await send(item.question, {
          signal: controller.signal,
          bulk: { runId, chat: at + 1, history: [...history], item },
        });
        history.push(...historyOf(turn));
        await pause(plan.delayMs, controller.signal);
      }
    });
    setBulk({ ...progress, running: false, stopped: controller.signal.aborted });
    await save((turn) => turn.runId === runId);
  };

  const save = async (which: (turn: Turn) => boolean = () => true) => {
    setGitHubSave({ state: 'saving' });
    // Every reply, also one that came in after this function was made.
    const list = turnsRef.current;
    setGitHubSave({ state: 'done', list, ...(await saveToGitHub(list.filter(which))) });
  };
  // It stands there only while the list is still the one that was saved.
  const saved = gitHubSave?.state === 'done' && gitHubSave.list.length === turns.length
    && gitHubSave.list.every((turn, index) => turn === turns[index]) ? gitHubSave : null;

  const filters = useMemo(() => listFilters(ordered), [ordered]);
  const chatRuns = useMemo(() => {
    const runs = runsWithChats(turns);
    // A run that just started may show only first questions, and its plan already knows better.
    if (bulk && bulk.total > bulk.chats) runs.add(bulk.runId);
    return runs;
  }, [turns, bulk]);
  // The picked answer stays in the list when a new mark takes it out of the filter, until you step on.
  const shown = useMemo(
    () => ordered.filter((turn) => turn.localId === selectedId || matchesFilter(turn, filter)),
    [ordered, filter, selectedId]
  );
  const selected = ordered.find((turn) => turn.localId === selectedId);
  const position = shown.findIndex((turn) => turn.localId === selectedId);
  const stepTurn = (delta: number) => {
    const next = position + delta;
    if (next >= 0 && next < shown.length) setSelectedId(shown[next].localId);
  };
  // A filter whose last answer is gone would leave an empty list behind it.
  useEffect(() => {
    if (!filters.some((item) => item.id === filter)) setFilter('all');
  }, [filters, filter]);

  // Up and Down step through the questions like the inspector's arrows, except while
  // typing or picking in a field or menu (Dan, 09-29).
  useEffect(() => {
    const step = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.shiftKey || bulkOpen || typesHere(event.target) || shown.length === 0) return;
      const down = event.key === 'ArrowDown';
      const current = shown.findIndex((turn) => turn.localId === selectedId);
      const next = current < 0 ? (down ? 0 : shown.length - 1) : current + (down ? 1 : -1);
      if (next < 0 || next >= shown.length) return;
      event.preventDefault();
      setSelectedId(shown[next].localId);
    };
    document.addEventListener('keydown', step);
    return () => document.removeEventListener('keydown', step);
  }, [shown, selectedId, bulkOpen, setSelectedId]);

  // R and W mark the picked answer right or wrong; the same key again takes the mark off.
  useEffect(() => {
    const mark = (event: KeyboardEvent) => {
      const picked = { r: 'right', w: 'wrong' }[event.key.toLowerCase()] as Turn['mark'];
      if (!picked || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (bulkOpen || typesHere(event.target) || !selected || selected.status === 'pending') return;
      event.preventDefault();
      setTurns((previous) =>
        previous.map((turn) =>
          turn.localId === selected.localId ? { ...turn, mark: turn.mark === picked ? undefined : picked } : turn
        )
      );
    };
    document.addEventListener('keydown', mark);
    return () => document.removeEventListener('keydown', mark);
  }, [selected, bulkOpen, setTurns]);

  // Left and Right switch the inspector's tabs, except while typing in a box that has text (the arrows
  // move its caret) or picking in a menu. An empty question box does not count: there is nothing to move.
  useEffect(() => {
    const switchTab = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.shiftKey || bulkOpen || !inspectorOpen || !selected) return;
      if (typesHere(event.target) && !emptyTextBox(event.target)) return;
      event.preventDefault();
      const tabs = turnTabs(selected);
      setInspectorTab(neighborTab(tabs, inspectorTab, event.key === 'ArrowRight' ? 1 : -1));
    };
    document.addEventListener('keydown', switchTab);
    return () => document.removeEventListener('keydown', switchTab);
  }, [selected, inspectorOpen, inspectorTab, bulkOpen, setInspectorTab]);

  // Clearing starts a new conversation: the history sent with a question is made from the turns.
  // A reply that arrives after this is ignored, so it stays cleared.
  const clearTurns = () => {
    turnsRef.current = [];
    setBulk((current) => (current?.running ? current : null));
    setTurns([]);
    setSelectedId(undefined);
  };

  return (
    <>
      <PageHeader
        title="Ask & Inspect"
        subtitle={`${turns.length} turn${turns.length === 1 ? '' : 's'} · POST /v1/chat`}
        actions={
          <>
            <LiveMatchPill match={liveMatch} />
            <HeaderButton onClick={clearTurns} title="Clear turns">
              <Trash2 className="h-4 w-4" />
            </HeaderButton>
            {turns.length > 0 && (
              <HeaderButton
                onClick={() => void save()}
                title={pendingReply || bulk?.running ? 'Save to GitHub, when every answer is in' : 'Save every answer to GitHub'}
                disabled={pendingReply || bulk?.running || gitHubSave?.state === 'saving'}
              >
                <span className="flex items-center gap-2 text-xs">
                  {gitHubSave?.state === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
                  {gitHubSave?.state === 'saving' ? 'Saving…' : 'Save to GitHub'}
                </span>
              </HeaderButton>
            )}
            {inspectorOpen && (
              <HeaderButton
                onClick={() => setInspectorWide((wide) => !wide)}
                title={inspectorWide ? 'Restore split view' : 'Expand inspector'}
              >
                {inspectorWide ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </HeaderButton>
            )}
            <HeaderButton
              onClick={() =>
                setInspectorOpen((open) => {
                  if (open) setInspectorWide(false);
                  return !open;
                })
              }
              title={inspectorOpen ? 'Hide inspector' : 'Show inspector'}
            >
              {inspectorOpen ? (
                <PanelRightClose className="h-4 w-4" />
              ) : (
                <PanelRightOpen className="h-4 w-4" />
              )}
            </HeaderButton>
          </>
        }
      />

      {storageWarning && <p role="status" className="px-5 py-2 text-xs text-amber-300">{storageWarning}</p>}
      {saved && (
        <p role="status" className={`flex items-center gap-1.5 px-5 py-2 text-xs ${saved.good ? 'text-emerald-400' : 'text-amber-300'}`}>
          {saved.good && <Check className="h-3.5 w-3.5 shrink-0" />}
          <span className="min-w-0 break-words">{saved.text}</span>
        </p>
      )}
      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <div
          className={
            inspectorOpen && inspectorWide
              ? 'hidden'
              : 'flex min-w-0 flex-1 flex-col border-border lg:min-h-0 lg:border-r'
          }
        >
          {bulk && (
            <BulkRunner
              progress={bulk}
              turns={ordered.filter((turn) => turn.runId === bulk.runId)}
              save={runSaves[bulk.runId]}
            />
          )}
          {turns.length > 1 && <ListFilters filters={filters} active={filter} onPick={setFilter} />}
          <TurnList
            turns={shown}
            hiddenCount={turns.length - shown.length}
            chatRuns={chatRuns}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onPickSample={(question) => void send(question)}
            busy={!ready || busy || pendingReply || bulk?.running === true}
          />
          <Composer
            state={state}
            onChange={(patch) => setState((current) => ({ ...current, ...patch }))}
            onSend={() => void sendFromComposer()}
            onOpenBulk={() => setBulkOpen(true)}
            onClear={clearTurns}
            canClear={turns.length > 0}
            busy={!ready || busy || pendingReply || bulk?.running === true}
            problems={problems}
          />
        </div>

        {inspectorOpen && (
          <div
            className={
              inspectorWide
                ? 'flex min-w-0 flex-1 flex-col lg:min-h-0'
                : 'flex w-full shrink-0 flex-col border-t border-border lg:min-h-0 lg:w-[46rem] lg:max-w-[50%] lg:border-t-0'
            }
          >
            <TurnInspector
              turn={selected}
              onPrev={position > 0 ? () => stepTurn(-1) : undefined}
              onNext={position >= 0 && position < shown.length - 1 ? () => stepTurn(1) : undefined}
              wide={inspectorWide}
            />
          </div>
        )}
      </div>

      <BulkQuestionModal
        isOpen={bulkOpen}
        onClose={() => setBulkOpen(false)}
        sessionQuestions={sessionText(ordered)}
        onStart={(plan) => void startBulk(plan)}
        onOpenRun={async (runId) => {
          const opened = await openRun(runId);
          if (opened) setFilter('all');
          return opened;
        }}
      />
    </>
  );
}

/** This session's questions for the bulk runner's box: one on each line, with a line between chats. */
function sessionText(turns: Turn[]): string {
  return turns
    .map((turn, index) => {
      const before = turns[index - 1];
      const newChat = before && (before.runId !== turn.runId || before.chat !== turn.chat);
      return `${newChat ? `${NEW_CHAT_LINE}\n` : ''}${turn.question.replace(/\s*\n\s*/g, ' ')}`;
    })
    .join('\n');
}

/** Whether a key pressed here belongs to a field or menu rather than the page. */
function typesHere(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest('input, textarea, select, [role="menu"], [role="listbox"]') !== null
  );
}

/** An empty text box has no caret to move, so the arrow keys are free for the page. */
function emptyTextBox(target: EventTarget | null): boolean {
  return (
    (target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && ['text', 'search'].includes(target.type))) &&
    target.value === ''
  );
}

function describeFailure(status: number, body?: Record<string, unknown>): string {
  const message =
    typeof body?.error === 'string'
      ? body.error
      : typeof body?.detail === 'string'
        ? body.detail
        : 'The Brain request failed.';
  const reason = typeof body?.reason === 'string' ? body.reason : undefined;

  if (reason === 'timeout' || reason === 'model_timeout') return `Timed out — ${message}`;
  if (reason === 'budget_exhausted') return `Budget spent — ${message}`;
  if (reason === 'unreachable') return `Connection failed — ${message}`;
  if (reason === 'misconfigured') return `Configuration error — ${message}`;
  if (reason === 'cancelled') return `Cancelled — ${message}`;
  if (reason === 'client_network_error') return `Browser request failed — ${message}`;
  return `HTTP ${status} — ${message}`;
}

/** A test only says something about the live site when both Brains are the same. */
function LiveMatchPill({ match }: { match: LiveMatch | null }) {
  if (!match) return null;
  const tone = { same: 'ok', different: 'warn', unknown: 'idle' } as const;
  return (
    <Link href="/operations/health" title={match.lines.map((line) => `${line.label}: ${line.text}`).join('\n')} className="hidden sm:block">
      <StatusPill tone={tone[match.state]}>{match.headline}</StatusPill>
    </Link>
  );
}

function HeaderButton({
  onClick,
  title,
  children,
  disabled,
}: {
  onClick: () => void;
  title: string;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      disabled={disabled}
      className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
    >
      {children}
    </button>
  );
}
