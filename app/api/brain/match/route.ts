import { brainAddress, productionBrainAddress } from '@/lib/brain-address';
import { readBrainProbe } from '@/lib/brain-proxy';
import { compareWithLive, readReport, type BrainReport } from '@/lib/live-match';

export const dynamic = 'force-dynamic';

async function report(address: ReturnType<typeof brainAddress>): Promise<BrainReport> {
  const { data, problem } = await readBrainProbe('/readiness', address);
  return problem ? { problem } : readReport(data);
}

/** Whether the Brain behind this site has the same code, settings and data as the live one. */
export async function GET() {
  const [test, live] = await Promise.all([report(brainAddress()), report(productionBrainAddress())]);
  return Response.json(compareWithLive(test, live), { headers: { 'cache-control': 'no-store' } });
}
