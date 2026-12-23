/**
 * @module lib/live-match
 * Whether the Brain behind this site is the same as the live one: same code, settings and data.
 *
 * A test only says something about the live site when these are the same. Both Brains report them in
 * `GET /readiness`. A Brain released before 2026-12-22 has no `code_version` or `settings_version`,
 * and then this says "unknown", never "same".
 */

export interface BrainReport {
  /** Why it could not be read. */
  problem?: string;
  release?: string;
  code?: string;
  settings?: string;
  /** Search by meaning is on, and not only search by keywords. */
  byMeaning?: boolean;
  /** On = no menus and no dining hours, a link to the dining site instead. */
  diningFilter?: boolean;
}

export type MatchState = 'same' | 'different' | 'unknown';

export interface MatchLine {
  label: string;
  state: MatchState;
  text: string;
}

export interface LiveMatch {
  state: MatchState;
  headline: string;
  lines: MatchLine[];
  test: BrainReport;
  live: BrainReport;
}

export function readReport(body: unknown): BrainReport {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  const flag = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
  return {
    release: text(raw.release_version),
    code: text(raw.code_version),
    settings: text(raw.settings_version),
    byMeaning: flag(raw.query_embeddings),
    // A Brain that does not know the filter shows the menus.
    diningFilter: flag(raw.dining_filter) ?? false,
  };
}

function line(label: string, test: unknown, live: unknown, words: { same: string; different: string; unknown: string }): MatchLine {
  const state: MatchState = test === undefined || live === undefined ? 'unknown' : test === live ? 'same' : 'different';
  return { label, state, text: words[state] };
}

export function compareWithLive(test: BrainReport, live: BrainReport): LiveMatch {
  const missing = live.problem || test.problem;
  if (missing) {
    return {
      state: 'unknown',
      headline: test.problem ? 'The test Brain can’t be read' : 'The live Brain can’t be read',
      lines: [{ label: test.problem ? 'Test Brain' : 'Live Brain', state: 'unknown', text: missing }],
      test,
      live,
    };
  }
  const silent = `The ${live.code ? 'test' : 'live'} Brain is older and does not say.`;
  const onOff = (on: boolean | undefined) => (on ? 'on' : 'off');
  const lines = [
    line('Code', test.code, live.code, { same: 'The same code.', different: 'Different code, so an answer can come out differently.', unknown: silent }),
    line('Settings', test.settings, live.settings, { same: 'The same AI model and limits.', different: 'A different AI model or different limits.', unknown: silent }),
    line('Campus data', test.release, live.release, {
      same: `Both use ${test.release}.`,
      different: `Test: ${test.release}. Live: ${live.release}. Facts that changed in between come out differently.`,
      unknown: 'One of them does not say which data it uses.',
    }),
    line('Search by meaning', test.byMeaning, live.byMeaning, {
      same: `${onOff(test.byMeaning) === 'on' ? 'On' : 'Off'} in both.`,
      different: `Test: ${onOff(test.byMeaning)}. Live: ${onOff(live.byMeaning)}. Without it, only the exact words are searched.`,
      unknown: 'One of them does not say.',
    }),
    line('Dining filter', test.diningFilter, live.diningFilter, {
      same: test.diningFilter
        ? 'On in both: no menus and no dining hours, a link to the dining site instead.'
        : 'Off in both: menus and dining hours are shown.',
      different: `Test: ${onOff(test.diningFilter)}. Live: ${onOff(live.diningFilter)}. With the filter on, a link to the dining site stands in place of menus and dining hours.`,
      unknown: 'One of them does not say.',
    }),
  ];
  const different = lines.filter((item) => item.state === 'different').map((item) => item.label.toLowerCase());
  const unknown = lines.filter((item) => item.state === 'unknown').map((item) => item.label.toLowerCase());
  if (different.length) return { state: 'different', headline: `Not the same as live: ${different.join(', ')}`, lines, test, live };
  if (unknown.length) return { state: 'unknown', headline: `Can’t tell if it matches live: ${unknown.join(', ')}`, lines, test, live };
  return { state: 'same', headline: 'Same as live', lines, test, live };
}
