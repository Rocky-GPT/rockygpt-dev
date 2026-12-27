/**
 * Sends saved runs to the private repository `rockygpt-test-runs`, when it is cloned at
 * `.data/rockygpt-test-runs`. Its own `sync` script checks for keys, commits and pushes.
 */

import 'server-only';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const SYNC = path.join(process.cwd(), '.data', 'rockygpt-test-runs', 'sync');

/** A run is saved again after every few answers, so wait until it has been quiet this long. */
const QUIET_MS = 120_000;

let timer: NodeJS.Timeout | undefined;

/** Never holds up or fails a save. What a failed sync missed goes with the next one. */
export function syncRunsSoon(): void {
  if (!existsSync(SYNC)) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    execFile(SYNC, (error, stdout, stderr) => {
      if (error) console.error(`The test runs were not all pushed.\n${stdout}${stderr || error.message}`);
      else console.log(`Test runs synced. ${stdout.trim().split('\n').at(-1)}`);
    });
  }, QUIET_MS);
}
