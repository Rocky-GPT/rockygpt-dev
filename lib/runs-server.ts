/**
 * Saved bulk runs, on the dev server: one JSON file for each run in `test-runs/runs`. `test-runs` is a
 * clone of the private repository `rockygpt-test-runs` (lib/runs-sync.ts), and this repository ignores it.
 * A run in a browser tab is gone when the tab closes, and nobody else can read it there.
 */

import 'server-only';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isRunName } from './bulk-run';

const FOLDER = path.join(process.cwd(), 'test-runs', 'runs');

export interface SavedRun {
  name: string;
  bytes: number;
  savedAt: string;
}

export function runsFolder(): string {
  return FOLDER;
}

export async function listRuns(): Promise<SavedRun[]> {
  const files = await readdir(FOLDER).catch(() => [] as string[]);
  const runs = await Promise.all(
    files
      .filter((file) => file.endsWith('.json') && isRunName(file.slice(0, -5)))
      .map(async (file) => {
        const info = await stat(path.join(FOLDER, file));
        return { name: file.slice(0, -5), bytes: info.size, savedAt: info.mtime.toISOString() };
      })
  );
  return runs.sort((a, b) => b.name.localeCompare(a.name));
}

export async function readRun(name: string): Promise<string | null> {
  return readFile(path.join(FOLDER, `${name}.json`), 'utf8').catch(() => null);
}

/** Written beside the old file and then swapped in, so a stop halfway never leaves half a run. */
export async function saveRun(name: string, body: string): Promise<void> {
  await mkdir(FOLDER, { recursive: true });
  const file = path.join(FOLDER, `${name}.json`);
  await writeFile(`${file}.part`, body, 'utf8');
  await rename(`${file}.part`, file);
}
