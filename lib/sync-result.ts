/**
 * @module lib/sync-result
 * What became of a push to `rockygpt-test-runs`, read from what its `sync` script printed, and in words.
 */

export interface SyncResult {
  /** `off`: the repository is not cloned on this computer. */
  state: 'pushed' | 'failed' | 'off';
  /** Runs that were not pushed because they seem to hold a key or password. */
  held: string[];
  problem?: string;
}

/** The script ends with 0 when it sent everything, 1 when it held runs back, and 2 when git failed. */
export function readSync(code: number | null, stdout: string, stderr: string): SyncResult {
  const held = [...stdout.matchAll(/^NOT PUSHED (.+?)(?:\.json)?: /gm)].map((match) => match[1]);
  if (code === 0 || (code === 1 && held.length > 0)) return { state: 'pushed', held };
  // Git explains itself in many lines. The one with the cause starts with "fatal" or "error".
  const cause = /\b(?:fatal|error): .*/i.exec(stderr)?.[0] ?? stderr.trim().split('\n').at(-1);
  const problem = code === null ? 'it took too long or could not start.' : cause || `the sync script ended with ${code}.`;
  return { state: 'failed', held, problem };
}

/** What to say about the runs that were just saved. `good` only when all of them are on GitHub. */
export function syncText(result: SyncResult, saved: string[]): { good: boolean; text: string } {
  if (result.state === 'off') {
    return { good: false, text: 'Saved on this computer only. rockygpt-test-runs is not set up here. The README says how.' };
  }
  if (result.state === 'failed') {
    return { good: false, text: `Saved on this computer, but not on GitHub. The next save tries again. The reason: ${result.problem}` };
  }
  const held = saved.filter((name) => result.held.includes(name));
  if (held.length) {
    return { good: false, text: `Saved on this computer, but not pushed, because it seems to hold a key or password: ${held.join(', ')}.` };
  }
  return { good: true, text: `Saved to GitHub: ${saved.join(', ')}.` };
}
