/**
 * Saved bulk runs.
 *
 * GET               lists the saved runs, newest first, and names their folder.
 * GET ?run=<name>   returns one run, in the form of lib/turn-export.ts.
 * PUT ?run=<name>   saves that run, over its own earlier copy, and later sends it to GitHub (lib/runs-sync.ts).
 *
 * Like every page here, this only runs on the laptop (proxy.ts refuses deployments).
 */

import { isRunName } from '@/lib/bulk-run';
import { listRuns, readRun, runsFolder, saveRun } from '@/lib/runs-server';
import { syncRunsSoon } from '@/lib/runs-sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function wantedRun(request: Request): string | null {
  return new URL(request.url).searchParams.get('run');
}

export async function GET(request: Request) {
  const name = wantedRun(request);
  if (name === null) return Response.json({ folder: runsFolder(), runs: await listRuns() });
  const body = isRunName(name) ? await readRun(name) : null;
  if (body === null) return Response.json({ error: 'That run is not saved here.' }, { status: 404 });
  return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

export async function PUT(request: Request) {
  const name = wantedRun(request);
  if (!isRunName(name)) return Response.json({ error: 'That is not a run name.' }, { status: 400 });
  const body = await request.text();
  try {
    if (!Array.isArray((JSON.parse(body) as { turns?: unknown }).turns)) throw new Error('no turns');
  } catch {
    return Response.json({ error: 'That is not a run.' }, { status: 400 });
  }
  try {
    await saveRun(name, body);
  } catch (error) {
    const full = (error as NodeJS.ErrnoException).code === 'ENOSPC';
    return Response.json({ error: full ? 'The disk is full.' : 'The run could not be saved.' }, { status: 507 });
  }
  syncRunsSoon();
  return Response.json({ saved: name });
}
