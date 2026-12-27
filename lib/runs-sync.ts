/**
 * Sends saved runs to the private repository `rockygpt-test-runs`, when it is cloned at
 * `.data/rockygpt-test-runs`. Its own `sync` script checks for keys, commits and pushes. It lets one
 * sync run at a time, so two calls never meet in git.
 */

import 'server-only';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { readSync, type SyncResult } from './sync-result';

const SYNC = path.join(process.cwd(), '.data', 'rockygpt-test-runs', 'sync');

/** A run is saved again after every few answers, so wait until it has been quiet this long. */
const QUIET_MS = 120_000;
/** A push that hangs, for example without a network, is given up. The next sync sends what it missed. */
const LONGEST_MS = 120_000;

let timer: NodeJS.Timeout | undefined;

/** Sends every saved run now, and says what became of it. */
export function syncRunsNow(): Promise<SyncResult> {
  clearTimeout(timer);
  if (!existsSync(SYNC)) return Promise.resolve({ state: 'off', held: [] });
  return new Promise((resolve) => {
    execFile(SYNC, { timeout: LONGEST_MS }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
      if (error) console.error(`The test runs were not all pushed.\n${stdout}${stderr || error.message}`);
      else console.log(`Test runs synced. ${stdout.trim().split('\n').at(-1)}`);
      resolve(readSync(code, stdout, stderr));
    });
  });
}

/** Never holds up or fails a save. What a failed sync missed goes with the next one. */
export function syncRunsSoon(): void {
  if (!existsSync(SYNC)) return;
  clearTimeout(timer);
  timer = setTimeout(() => void syncRunsNow(), QUIET_MS);
}
