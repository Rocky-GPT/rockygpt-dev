/** POST sends the saved runs to GitHub now, and answers when that is done (lib/runs-sync.ts). */

import { syncRunsNow } from '@/lib/runs-sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST() {
  return Response.json(await syncRunsNow());
}
