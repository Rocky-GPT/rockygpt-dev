/**
 * @module components/BulkQuestionModal
 * The bulk runner's window: paste questions or load a set, choose how the chats are asked, start.
 *
 * A run is made of chats. The questions of one chat are asked in order and every one carries the
 * chat before it, exactly as the student site sends it, so a run also tests memory: "what room is it
 * in" only makes sense after "where is the registrar".
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, FolderOpen, Layers, Lock, Play, Sparkles, Trash2, X } from 'lucide-react';
import { MODAL_OVERLAY } from '@/components/modalShell';
import { useAccessibleDialog } from '@/components/useAccessibleDialog';
import { AT_ONCE_CHOICES, chatsFrom, type BulkPlan, type BulkQuestion } from '@/lib/bulk-run';
import capabilityTestQuestions from '@/lib/capability-test-questions.json';
import { COST_PER_ANSWER, LOUD_DOLLARS } from '@/lib/cost';
import { formatDollars } from '@/lib/laptop-vs-production';
import type { QuestionSet, RepeatQuestion } from '@/lib/repeat-test';
import shortRunQuestions from '@/lib/short-run-questions.json';

interface BulkQuestionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStart: (plan: BulkPlan) => void;
  /** Puts a saved run back in the list. Answers false when it can't be opened. */
  onOpenRun: (name: string) => Promise<boolean>;
  /** This session's questions in the form of the box: one on each line, `---` between two chats. */
  sessionQuestions: string;
}

/**
 * The checked-in lists. Both are one long chat: "what room did you tell me earlier?" needs the
 * question before it. They were asked without memory until 2026-12-22, which tested nothing of that.
 */
const CHAT_SETS = [
  { name: 'Capability suite', questions: capabilityTestQuestions },
  { name: 'Short run', questions: shortRunQuestions },
];

const DRAFT_KEY = 'rockygpt_dev_bulk_questions_v3';
const LAST_RUN_KEY = 'rockygpt_dev_bulk_last_run_v4';
const DELAY_CHOICES = [
  { label: 'No pause', value: 0 },
  { label: '1.5 s', value: 1_500 },
  { label: '4 s', value: 4_000 },
];
const PASTED = 'Pasted questions';

interface SavedRunRow {
  name: string;
  bytes: number;
}

/** Browser storage can be switched off or full. The runner works without it. */
function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}

export function BulkQuestionModal({ isOpen, onClose, onStart, onOpenRun, sessionQuestions }: BulkQuestionModalProps) {
  const [text, setText] = useState('');
  const [setName, setSetName] = useState(PASTED);
  /** What a good reply says, by question, for the set in the box. */
  const [known, setKnown] = useState<ReadonlyMap<string, BulkQuestion>>(new Map());
  const [remember, setRemember] = useState(true);
  const [atOnce, setAtOnce] = useState(1);
  const [delayMs, setDelayMs] = useState(0);
  const [menu, setMenu] = useState<'sets' | 'runs' | null>(null);
  const [sets, setSets] = useState<QuestionSet[] | null>(null);
  const [runs, setRuns] = useState<SavedRunRow[] | null>(null);
  const [problem, setProblem] = useState('');
  const dialogRef = useAccessibleDialog(isOpen, onClose);

  // Opening the runner brings back the last run's questions and choices, or the unfinished draft.
  // Memory always starts on (Dan, 09-28): a list with follow-ups that asked each question alone read
  // as the bot forgetting.
  useEffect(() => {
    if (!isOpen) return;
    setMenu(null);
    setProblem('');
    setRemember(true);
    setSetName(PASTED);
    try {
      const last = JSON.parse(stored(LAST_RUN_KEY) ?? 'null') as { text?: unknown; atOnce?: unknown; delayMs?: unknown } | null;
      setText(typeof last?.text === 'string' ? last.text : stored(DRAFT_KEY) ?? '');
      if (AT_ONCE_CHOICES.includes(last?.atOnce as number)) setAtOnce(last?.atOnce as number);
      if (DELAY_CHOICES.some((choice) => choice.value === last?.delayMs)) setDelayMs(last?.delayMs as number);
    } catch {
      setText(stored(DRAFT_KEY) ?? '');
    }
  }, [isOpen]);

  const chats = useMemo(() => chatsFrom(text, remember, known), [text, remember, known]);
  const questions = chats.reduce((sum, chat) => sum + chat.length, 0);
  const dollars = questions * COST_PER_ANSWER;

  if (!isOpen) return null;

  const openMenu = (wanted: 'sets' | 'runs') => {
    setMenu(menu === wanted ? null : wanted);
    if (wanted === 'sets' && !sets) {
      fetch('/api/local/repeat-test')
        .then((response) => response.json())
        .then((body: { sets?: QuestionSet[] }) => setSets(body.sets ?? []))
        .catch(() => setSets([]));
    }
    if (wanted === 'runs') {
      fetch('/api/local/runs')
        .then((response) => response.json())
        .then((body: { runs?: SavedRunRow[] }) => setRuns(body.runs ?? []))
        .catch(() => setRuns([]));
    }
  };

  /** Fills the box with a set. The draft in storage is only what someone typed, so it stays. */
  const load = (name: string, body: string, withMemory: boolean, answers: ReadonlyMap<string, BulkQuestion> = new Map()) => {
    setText(body);
    setSetName(name);
    setRemember(withMemory);
    setKnown(answers);
    setMenu(null);
    setProblem('');
  };

  const loadSet = async (set: QuestionSet) => {
    try {
      const response = await fetch(`/api/local/repeat-test?set=${encodeURIComponent(set.path)}`);
      const body = (await response.json()) as { questions?: RepeatQuestion[]; error?: string };
      if (!body.questions) throw new Error(body.error);
      const items = body.questions.map((item): BulkQuestion => ({
        question: item.question.replace(/\s*\n\s*/g, ' ').trim(),
        expected: item.goodReply,
        mustNot: item.mustNot,
      }));
      // These sets hold separate questions, so nothing in them needs memory.
      load(set.name, items.map((item) => item.question).join('\n'), false, new Map(items.map((item) => [item.question, item])));
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : 'That set could not be loaded.');
    }
  };

  const reopen = async (name: string) => {
    if (await onOpenRun(name)) onClose();
    else setProblem('That run could not be opened.');
  };

  const start = () => {
    if (questions === 0) return;
    store(LAST_RUN_KEY, JSON.stringify({ text, atOnce, delayMs }));
    onStart({ name: setName, chats, atOnce, delayMs });
    onClose();
  };

  return (
    <div className={MODAL_OVERLAY} onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-question-title"
        className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border/80 bg-muted/40 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/15 text-amber-400">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h2 id="bulk-question-title" className="text-base font-semibold text-foreground">Bulk questions</h2>
              <p className="text-xs text-muted-foreground">Ask a whole chat, or many chats, and see why each answer came out as it did.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="bulk-questions-input" className="text-xs font-semibold text-foreground">
              One question on each line
            </label>
            <div className="flex items-center gap-3">
              <Menu label="Load questions" icon={Sparkles} open={menu === 'sets'} onToggle={() => openMenu('sets')}>
                <MenuRow label="This session" count={sessionQuestions ? sessionQuestions.split('\n').filter((line) => !/^-{3,}$/.test(line)).length : 0} disabled={!sessionQuestions} onClick={() => load('This session', sessionQuestions, true)} />
                {CHAT_SETS.map((set) => (
                  <MenuRow key={set.name} label={`${set.name} (one chat)`} count={set.questions.length} onClick={() => load(set.name, set.questions.join('\n'), true)} />
                ))}
                {sets === null && <MenuNote>Looking in rockygpt-evals…</MenuNote>}
                {sets?.length === 0 && <MenuNote>No sets found in the rockygpt-evals folder.</MenuNote>}
                {sets?.map((set) => (
                  <MenuRow key={set.path} label={set.name} detail={set.folder} count={set.count} locked={set.locked} onClick={() => void loadSet(set)} />
                ))}
              </Menu>
              <Menu label="Open a saved run" icon={FolderOpen} open={menu === 'runs'} onToggle={() => openMenu('runs')}>
                {runs === null && <MenuNote>Looking…</MenuNote>}
                {runs?.length === 0 && <MenuNote>No runs yet. Every bulk run is saved by itself.</MenuNote>}
                {runs?.map((run) => (
                  <MenuRow key={run.name} label={run.name.slice(20)} detail={savedWhen(run.name)} onClick={() => void reopen(run.name)} />
                ))}
              </Menu>
              {text && (
                <button type="button" onClick={() => { load(PASTED, '', true); store(DRAFT_KEY, ''); }} className="flex items-center gap-1 text-xs text-red-400 transition-colors hover:text-red-300">
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>
          </div>
          {problem && <p role="alert" className="text-xs text-red-300">{problem}</p>}

          <textarea
            id="bulk-questions-input"
            value={text}
            onChange={(event) => { setText(event.target.value); store(DRAFT_KEY, event.target.value); }}
            placeholder={'where is the registrar\nwhat room is it in\nare they open rn\n---\nis there food on campus today\nwhich one is closest to the library'}
            rows={9}
            className="w-full resize-none rounded-xl border border-input bg-card p-3.5 font-mono text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/60 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />

          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-1.5 text-xs font-semibold text-foreground">Memory</legend>
            <Choice picked={remember} onPick={() => setRemember(true)} title="Remember the chat">
              Each question carries the chat before it, like on the student site. A line with --- starts a new chat.
            </Choice>
            <Choice picked={!remember} onPick={() => setRemember(false)} title="Each question alone">
              No memory. Words like “it” or “that place” will have nothing to point at.
            </Choice>
          </fieldset>

          <div className="flex flex-wrap gap-x-8 gap-y-3">
            <Pills label={remember ? 'Chats at the same time' : 'Questions at the same time'} choices={AT_ONCE_CHOICES.map((value) => ({ label: String(value), value }))} value={atOnce} onPick={setAtOnce} />
            <Pills label="Pause between questions" choices={DELAY_CHOICES} value={delayMs} onPick={setDelayMs} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-border/80 bg-muted/20 px-6 py-4">
          <p className="text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">
              {questions} {questions === 1 ? 'question' : 'questions'}
              {remember && ` in ${chats.length} ${chats.length === 1 ? 'chat' : 'chats'}`}
            </span>
            {questions > 0 && (
              <span className={dollars > LOUD_DOLLARS ? 'font-semibold text-red-300' : ''}> · about {formatDollars(dollars)}</span>
            )}
          </p>
          <button
            type="button"
            onClick={start}
            disabled={questions === 0}
            className="flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-bold text-black transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            Start
          </button>
        </div>
      </div>
    </div>
  );
}

/** `2026-12-22T14-05-09-fresh` was started at 14:05:09 UTC; shown in this computer's own time. */
function savedWhen(name: string): string {
  const at = new Date(`${name.slice(0, 11)}${name.slice(11, 19).replaceAll('-', ':')}Z`);
  return at.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function Menu({ label, icon: Icon, open, onToggle, children }: { label: string; icon: typeof Sparkles; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div className="relative">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-haspopup="menu" className="flex items-center gap-1 text-xs font-medium text-sky-400 transition-colors hover:text-sky-300">
        <Icon className="h-3.5 w-3.5" />
        {label}
        <ChevronDown aria-hidden="true" className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-10 mt-1.5 max-h-72 w-80 overflow-y-auto rounded-lg border border-white/10 bg-neutral-900 shadow-xl">
          {children}
        </div>
      )}
    </div>
  );
}

function MenuRow({ label, detail, count, disabled = false, locked = false, onClick }: { label: string; detail?: string; count?: number; disabled?: boolean; locked?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled || locked}
      onClick={onClick}
      title={locked ? 'Frozen: this set is run once, by hand, never from here' : undefined}
      className="flex w-full items-center gap-3 px-3 py-2 text-left text-xs text-neutral-300 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:text-neutral-600 disabled:hover:bg-transparent"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {detail && <span className="block truncate text-[11px] text-neutral-500">{detail}</span>}
      </span>
      {locked && <Lock aria-label="Frozen" className="h-3 w-3" />}
      {count !== undefined && <span className="font-mono text-[11px] text-neutral-500">{count}</span>}
    </button>
  );
}

function MenuNote({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-2 text-[11px] text-neutral-500">{children}</p>;
}

function Choice({ picked, onPick, title, children }: { picked: boolean; onPick: () => void; title: string; children: React.ReactNode }) {
  return (
    <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${picked ? 'border-sky-500/50 bg-sky-500/10' : 'border-border/70 bg-card/60'}`}>
      <input type="radio" name="bulk-memory" checked={picked} onChange={onPick} className="mt-0.5 accent-sky-500" />
      <span>
        <span className="block text-xs font-medium text-foreground">{title}</span>
        <span className="mt-1 block text-[11px] leading-4 text-muted-foreground">{children}</span>
      </span>
    </label>
  );
}

function Pills<T extends number>({ label, choices, value, onPick }: { label: string; choices: ReadonlyArray<{ label: string; value: T }>; value: T; onPick: (value: T) => void }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 text-xs font-semibold text-foreground">{label}</p>
      <div className="flex gap-1.5">
        {choices.map((choice) => (
          <button
            key={choice.value}
            type="button"
            aria-pressed={value === choice.value}
            onClick={() => onPick(choice.value)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              value === choice.value ? 'border-sky-500/40 bg-sky-500/20 text-sky-300' : 'border-transparent bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  );
}
