'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardCopy,
  Download,
  FileDown,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Trash2,
} from 'lucide-react';
import { BulkQuestionModal } from '@/components/BulkQuestionModal';
import { PageHeader } from '@/components/shell/PageHeader';
import { buildBody, validate, windowHistory, type ChatMessageInput } from '@/lib/chat-request';
import { exportConversation } from '@/lib/turn-export';
import { BulkRunner, type BulkProgress } from './BulkRunner';
import { Composer } from './Composer';
import { useAskSession } from './AskSession';
import { neighborTab, shownTab } from '@/lib/inspector-tabs';
import { turnTabs } from './turnTabs';
import { TurnInspector } from './TurnInspector';
import { TurnList } from './TurnList';
import { conversationHistory, currentOutcome, historyOf, turnOutcome, type Turn } from './types';

interface SendOptions {
  signal?: AbortSignal;
  priorMessages?: ChatMessageInput[];
  select?: boolean;
  bulk?: boolean;
}

/**
 * The conversation this app replays as history: every turn the Brain answered,
 * including an "unavailable" one, since its reply is part of what the student would
 * have read. Failed and bulk turns are not. Bulk runs build their own.
 */
type ConversationExportStatus = 'idle' | 'copied' | 'downloaded' | 'copy-error';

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
  } = useAskSession();
  const [busy, setBusy] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [inspectorWide, setInspectorWide] = useState(false);
  const [bulk, setBulk] = useState<BulkProgress | null>(null);
  const [conversationExportOpen, setConversationExportOpen] = useState(false);
  const [conversationExportStatus, setConversationExportStatus] =
    useState<ConversationExportStatus>('idle');
  const conversationExportRef = useRef<HTMLDivElement>(null);
  const conversationExportTimerRef = useRef<number | null>(null);
  const turnsRef = useRef(turns);
  const problems = useMemo(() => validate(state), [state]);
  const pendingReply = turns.some(turn => turn.status === 'pending');

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  // The bulk run's progress and Stop button live in this page. Leaving the
  // page used to leave a paid run going with no way to stop it, writing turns
  // into the session behind the next page's back, so leaving stops it.
  const bulkStopRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    bulkStopRef.current = bulk?.running ? bulk.stop : null;
  }, [bulk]);
  useEffect(() => () => bulkStopRef.current?.(), []);

  useEffect(
    () => () => {
      if (conversationExportTimerRef.current !== null) {
        window.clearTimeout(conversationExportTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (!conversationExportOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (
        conversationExportRef.current &&
        !conversationExportRef.current.contains(event.target as Node)
      ) {
        setConversationExportOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConversationExportOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [conversationExportOpen]);

  const send = useCallback(
    async (message: string, options: SendOptions = {}): Promise<Turn> => {
      const startedAt = Date.now();
      const startedMono = performance.now();
      const elapsedUs = () => Math.round((performance.now() - startedMono) * 1_000);
      // Typed questions and bulk runs with history share one window, and the Brain
      // is told how much was left out (09-29).
      const history = windowHistory(
        options.priorMessages ?? conversationHistory(turnsRef.current),
        message
      );
      const body = buildBody({ message }, history.messages, history.omittedMessages);
      const requestText = JSON.stringify(body);
      const localId = crypto.randomUUID();
      const pending: Turn = {
        localId,
        question: message.trim(),
        request: body,
        requestText,
        status: 'pending',
        startedAt,
        bulk: options.bulk,
      };

      turnsRef.current = [...turnsRef.current, pending];
      setTurns(previous => [...previous, pending]);
      if (options.select !== false) setSelectedId(localId);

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
        write({
          ...current,
          ...patch,
          finishedAt,
          latencyMs: totalUs / 1_000,
          timing: { totalUs, preparedUs, headersUs, bodyUs, brainTotalUs },
        });
        return current;
      };

      try {
        preparedUs = elapsedUs();
        const response = await fetch('/api/brain/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: requestText,
          signal: options.signal,
        });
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

  const conversationJson = () => exportConversation(turns);

  const showConversationExportStatus = (status: ConversationExportStatus) => {
    if (conversationExportTimerRef.current !== null) {
      window.clearTimeout(conversationExportTimerRef.current);
    }
    setConversationExportStatus(status);
    conversationExportTimerRef.current = window.setTimeout(() => {
      setConversationExportStatus('idle');
      conversationExportTimerRef.current = null;
    }, 2500);
  };

  const copyConversation = async () => {
    try {
      await copyText(conversationJson());
      showConversationExportStatus('copied');
    } catch {
      showConversationExportStatus('copy-error');
    }
  };

  const downloadConversation = () => {
    const url = URL.createObjectURL(new Blob([conversationJson()], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `rockygpt-dev-conversation-${new Date().toISOString().slice(0, 19)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showConversationExportStatus('downloaded');
  };

  const shown = useMemo(() => turns.map(currentOutcome), [turns]);
  const selected = shown.find((turn) => turn.localId === selectedId);
  const position = turns.findIndex((turn) => turn.localId === selectedId);
  const stepTurn = (delta: number) => {
    const next = position + delta;
    if (next >= 0 && next < turns.length) setSelectedId(turns[next].localId);
  };

  // Up and Down step through the questions like the inspector's arrows, except while
  // typing or picking in a field or menu (Dan, 09-29).
  useEffect(() => {
    const step = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.shiftKey || bulkOpen || typesHere(event.target) || turns.length === 0) return;
      const down = event.key === 'ArrowDown';
      const current = turns.findIndex((turn) => turn.localId === selectedId);
      const next = current < 0 ? (down ? 0 : turns.length - 1) : current + (down ? 1 : -1);
      if (next < 0 || next >= turns.length) return;
      event.preventDefault();
      setSelectedId(turns[next].localId);
    };
    document.addEventListener('keydown', step);
    return () => document.removeEventListener('keydown', step);
  }, [turns, selectedId, bulkOpen, setSelectedId]);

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
      setInspectorTab(neighborTab(tabs, shownTab(tabs, inspectorTab), event.key === 'ArrowRight' ? 1 : -1));
    };
    document.addEventListener('keydown', switchTab);
    return () => document.removeEventListener('keydown', switchTab);
  }, [selected, inspectorOpen, inspectorTab, bulkOpen, setInspectorTab]);

  // Clearing starts a new conversation: the history sent with a question is made from the turns.
  // A reply that arrives after this is ignored, so it stays cleared.
  const clearTurns = () => {
    turnsRef.current = [];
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
            <HeaderButton onClick={clearTurns} title="Clear turns">
              <Trash2 className="h-4 w-4" />
            </HeaderButton>
            {turns.length > 0 && (
              <div ref={conversationExportRef} className="relative">
                <HeaderButton
                  onClick={() => setConversationExportOpen((open) => !open)}
                  title="Export all conversation as JSON"
                  expanded={conversationExportOpen}
                >
                  {conversationExportStatus === 'copied' ||
                  conversationExportStatus === 'downloaded' ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                </HeaderButton>
                {conversationExportOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-50 mt-2 w-52 rounded-xl border border-white/15 bg-neutral-900/95 p-1.5 shadow-2xl backdrop-blur-2xl"
                  >
                    <ConversationExportItem
                      icon={conversationExportStatus === 'copied' ? Check : ClipboardCopy}
                      label={conversationExportStatus === 'copied' ? 'Copied JSON' : 'Copy JSON'}
                      onClick={() => void copyConversation()}
                    />
                    <ConversationExportItem
                      icon={conversationExportStatus === 'downloaded' ? Check : FileDown}
                      label={
                        conversationExportStatus === 'downloaded'
                          ? 'Downloaded JSON'
                          : 'Download JSON'
                      }
                      onClick={downloadConversation}
                    />
                    {conversationExportStatus === 'copy-error' && (
                      <p role="status" className="px-2.5 pb-1 pt-2 text-xs leading-4 text-red-300">
                        Couldn&apos;t copy JSON. Check this browser&apos;s clipboard permission.
                      </p>
                    )}
                  </div>
                )}
              </div>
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
      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <div
          className={
            inspectorOpen && inspectorWide
              ? 'hidden'
              : 'flex min-w-0 flex-1 flex-col border-border lg:min-h-0 lg:border-r'
          }
        >
          {bulk && <BulkRunner progress={bulk} />}
          <TurnList
            turns={shown}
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
              onNext={position >= 0 && position < turns.length - 1 ? () => stepTurn(1) : undefined}
              wide={inspectorWide}
            />
          </div>
        )}
      </div>

      <BulkQuestionModal
        isOpen={bulkOpen}
        onClose={() => setBulkOpen(false)}
        sessionQuestions={turns.map((turn) => turn.question)}
        onStartSequence={(questions, delayMs, preserveHistory) => {
          void runBulk(questions, delayMs, preserveHistory, send, setBulk);
        }}
      />
    </>
  );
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

async function runBulk(
  questions: string[],
  delayMs: number,
  preserveHistory: boolean,
  send: (message: string, options?: SendOptions) => Promise<Turn>,
  setBulk: (progress: BulkProgress | null) => void
) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  let asked = 0;
  let failed = 0;
  let declined = 0;
  let partial = 0;
  let notBuilt = 0;
  // Every exchange so far; `send` windows it like a typed question's history.
  const history: ChatMessageInput[] = [];

  setBulk({
    running: true,
    asked,
    failed,
    declined,
    partial,
    notBuilt,
    total: questions.length,
    stop,
  });

  for (const question of questions) {
    if (controller.signal.aborted) break;
    const turn = await send(question, {
      signal: controller.signal,
      priorMessages: preserveHistory ? history : [],
      select: false,
      bulk: true,
    });
    asked += 1;
    if (turn.status === 'failed') failed += 1;
    else if (turn.status === 'declined') declined += 1;
    else if (turn.status === 'not_built') notBuilt += 1;
    else if (turn.raw?.status === 'partial') partial += 1;
    if (preserveHistory) history.push(...historyOf(turn));
    setBulk({
      running: true,
      asked,
      failed,
      declined,
      partial,
      notBuilt,
      total: questions.length,
      stop,
    });

    if (delayMs > 0 && !controller.signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  setBulk({
    running: false,
    asked,
    failed,
    declined,
    partial,
    notBuilt,
    total: questions.length,
    stop,
    stopped: controller.signal.aborted,
  });
}

function HeaderButton({
  onClick,
  title,
  children,
  expanded,
}: {
  onClick: () => void;
  title: string;
  children: React.ReactNode;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-haspopup={expanded === undefined ? undefined : 'menu'}
      aria-expanded={expanded}
      className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  );
}

function ConversationExportItem({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof ClipboardCopy;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-white/10"
    >
      <Icon className="h-4 w-4 text-muted-foreground" />
      {label}
    </button>
  );
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    if (!copied) throw new Error('Clipboard access was denied.');
  }
}
