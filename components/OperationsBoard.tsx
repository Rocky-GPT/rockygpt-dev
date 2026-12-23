'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useLiveMatch } from '@/components/ask/useLiveMatch';
import { StatusPill, type PillTone } from '@/components/shell/StatusPill';
import type { LiveMatch, MatchState } from '@/lib/live-match';

interface ProbeBody {
  status?: string;
  release_version?: string;
  /** The parts of last night's job that broke and kept their old facts. The Brain of 2026-12-22 does not say it. */
  failed_steps?: string[];
  store?: boolean;
  sync_ok?: boolean;
  vectors?: boolean;
  query_embeddings?: boolean;
  ledger?: boolean;
  error?: string;
  reason?: string;
}

interface Probe {
  reached: boolean;
  httpStatus?: number;
  body?: ProbeBody;
  misconfigured?: boolean;
  problem?: string;
}

const POLL_MS = 10_000;

async function probe(path: string): Promise<Probe> {
  try {
    const response = await fetch(path, { cache: 'no-store' });
    const body = (await response.json().catch(() => ({}))) as ProbeBody;
    if (body.reason === 'misconfigured') {
      return { reached: false, misconfigured: true, problem: body.error };
    }
    if (body.reason === 'unreachable') {
      return { reached: false, problem: body.error };
    }
    return { reached: true, httpStatus: response.status, body };
  } catch (error) {
    return { reached: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

function boolText(value: boolean | undefined, trueLabel = 'yes', falseLabel = 'no'): string {
  if (typeof value !== 'boolean') return '—';
  return value ? trueLabel : falseLabel;
}

export function OperationsBoard() {
  const [readiness, setReadiness] = useState<Probe | null>(null);
  const [health, setHealth] = useState<Probe | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const match = useLiveMatch();

  const refresh = useCallback(async () => {
    const [readinessProbe, healthProbe] = await Promise.all([
      probe('/api/brain/readiness'),
      probe('/api/brain/health'),
    ]);
    setReadiness(readinessProbe);
    setHealth(healthProbe);
    setCheckedAt(new Date().toLocaleTimeString());
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void refresh()}
          className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <RefreshCw className="h-3 w-3" />
          Refresh
        </button>
        {checkedAt && <span className="text-xs text-muted-foreground">Checked {checkedAt}</span>}
      </div>

      <MatchCard match={match} />

      <div className="grid gap-4 lg:grid-cols-3">
        <ReadinessCard probe={readiness} />
        <VectorStatusCard probe={readiness} />
        <HealthCard probe={health} />
      </div>
    </div>
  );
}

const MATCH_TONE: Record<MatchState, PillTone> = { same: 'ok', different: 'warn', unknown: 'idle' };
const MATCH_WORD: Record<MatchState, string> = { same: 'Same', different: 'Different', unknown: 'Unknown' };

/** A test here only says something about the live site when these are the same. */
function MatchCard({ match }: { match: LiveMatch | null }) {
  if (!match) return <Card title="Is the test Brain the same as the live one?" tone="idle" pill="Checking…" />;
  return (
    <Card title="Is the test Brain the same as the live one?" tone={MATCH_TONE[match.state]} pill={match.headline}>
      <ul className="space-y-2">
        {match.lines.map((line) => (
          <li key={line.label} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="w-32 font-semibold text-foreground">{line.label}</span>
            <StatusPill tone={MATCH_TONE[line.state]}>{MATCH_WORD[line.state]}</StatusPill>
            <span>{line.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Card({
  title,
  tone,
  pill,
  children,
}: {
  title: string;
  tone: PillTone;
  pill: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        <StatusPill tone={tone}>{pill}</StatusPill>
      </div>
      <div className="mt-3 space-y-1.5 text-xs text-muted-foreground">{children}</div>
    </section>
  );
}

function ReadinessCard({ probe }: { probe: Probe | null }) {
  if (!probe) return <Card title="Brain readiness" tone="idle" pill="Checking…" />;
  if (!probe.reached) {
    return (
      <Card
        title="Brain readiness"
        tone="bad"
        pill={probe.misconfigured ? 'Misconfigured' : 'Unreachable'}
      >
        <p className="font-mono">{probe.problem}</p>
      </Card>
    );
  }

  const body = probe.body;
  const ok = probe.httpStatus === 200 && body?.status === 'ready';
  return (
    <Card title="Brain readiness" tone={ok ? 'ok' : 'bad'} pill={ok ? 'Ready' : 'Not ready'}>
      <Row label="HTTP" value={String(probe.httpStatus)} />
      <Row label="status" value={body?.status ?? '—'} />
      <Row label="release" value={body?.release_version ?? '—'} />
      {body?.failed_steps && (
        <Row label="not renewed last night" value={body.failed_steps.join(', ') || 'nothing'} />
      )}
      <Row label="store" value={boolText(body?.store, 'ready', 'unavailable')} />
      <Row label="sync" value={boolText(body?.sync_ok, 'ok', 'failed')} />
      <Row label="ledger" value={boolText(body?.ledger, 'ready', 'unavailable')} />
    </Card>
  );
}

function VectorStatusCard({ probe }: { probe: Probe | null }) {
  if (!probe) return <Card title="Vectors & embeddings" tone="idle" pill="Checking…" />;
  if (!probe.reached) {
    return (
      <Card
        title="Vectors & embeddings"
        tone="bad"
        pill={probe.misconfigured ? 'Misconfigured' : 'Unavailable'}
      >
        <p className="font-mono">{probe.problem}</p>
      </Card>
    );
  }

  const vectors = probe.body?.vectors;
  const queryEmbeddings = probe.body?.query_embeddings;
  const hybrid = vectors === true && queryEmbeddings === true;
  const hasAny = typeof vectors === 'boolean' || typeof queryEmbeddings === 'boolean';
  const tone: PillTone = !hasAny ? 'idle' : hybrid ? 'ok' : 'warn';
  const pill = !hasAny ? 'Unknown' : hybrid ? 'Hybrid' : 'Lexical only';

  return (
    <Card title="Vectors & embeddings" tone={tone} pill={pill}>
      <Row label="vectors" value={boolText(vectors, 'loaded', 'not loaded')} />
      <Row label="query embeddings" value={boolText(queryEmbeddings, 'enabled', 'disabled')} />
      <Row label="retrieval" value={!hasAny ? '—' : hybrid ? 'hybrid (lexical + vector)' : 'lexical only'} />
    </Card>
  );
}

function HealthCard({ probe }: { probe: Probe | null }) {
  if (!probe) return <Card title="Brain health" tone="idle" pill="Checking…" />;
  if (!probe.reached) {
    return (
      <Card
        title="Brain health"
        tone="bad"
        pill={probe.misconfigured ? 'Misconfigured' : 'Unreachable'}
      >
        <p className="font-mono">{probe.problem}</p>
      </Card>
    );
  }

  const ok = probe.httpStatus === 200 && probe.body?.status === 'ok';
  return (
    <Card title="Brain health" tone={ok ? 'ok' : 'bad'} pill={ok ? 'Healthy' : 'Unexpected'}>
      <Row label="HTTP" value={String(probe.httpStatus)} />
      <Row label="status" value={probe.body?.status ?? '—'} />
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground/70">{label}</span>
      <span className="truncate font-mono text-foreground/80">{value}</span>
    </div>
  );
}
