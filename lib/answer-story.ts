/**
 * @module lib/answer-story
 * What happened inside one answer, read from the Brain's reply and its development `trace`.
 *
 * Every line here comes from something the Brain sent. A part it did not send is called missing and
 * is never filled in: the first version of this page guessed, and showed "0 refs" on good lookups.
 * The Brain's side is docs/architecture.md in Rocky-GPT/rockygpt ("HTTP and safety").
 */

type Json = Record<string, unknown>;

/** The four places an answer can come from, in Dan's words, and the Brain tools that open each. */
export type PipeId = 'facts' | 'schedules' | 'documents' | 'general';

export const PIPES: ReadonlyArray<{ id: PipeId; label: string; tools: string[]; holds: string }> = [
  { id: 'facts', label: 'Facts & links', tools: ['lookup_entity'], holds: 'People, offices, clubs, courses and how they connect' },
  { id: 'schedules', label: 'Schedules', tools: ['query_schedule'], holds: 'Hours, menus, events, shuttles and school dates' },
  { id: 'documents', label: 'Documents', tools: ['search_campus', 'read_page'], holds: 'Ramapo web pages and PDFs' },
  { id: 'general', label: 'Common knowledge', tools: [], holds: 'No campus data. The AI answers by itself' },
];

export type Tone = 'good' | 'caution' | 'bad' | 'neutral';

/** What became of a record that a lookup brought back. */
export type RecordUse = 'shown' | 'proof' | 'dropped' | 'unused';

export interface StoryRecord {
  ref: string;
  kind: string;
  title: string;
  heading: string;
  url: string;
  text: string;
  links: string[];
  warning: string;
  /** False when the checker may not print it, for example after its link was cut off. */
  usable: boolean;
  use: RecordUse;
  /** Why a picked record was not shown. */
  reason?: string;
  /** Nothing is listed for the day or time that the AI asked for, and this comes before or after it. */
  closest?: boolean;
  /** The AI saw only its name in a list, and picked it. The Brain then prints the whole record. */
  nameOnly?: boolean;
}

/** Names that the Brain listed beside the records of a lookup, such as all clubs of one category. */
export interface NameGroup {
  group: string;
  names: Array<{ ref: string; name: string }>;
}

export interface Lookup {
  index: number;
  round: number;
  tool: string;
  pipe: PipeId;
  /** Short text of the call, such as `Registrar (office)`. */
  label: string;
  args: Json;
  /** `unknown` when this Brain sends only the call and not its result. */
  status: 'ok' | 'error' | 'unfinished' | 'unknown';
  error?: string;
  truncated: boolean;
  chars?: number;
  ms?: number;
  records: StoryRecord[];
  /** All clubs, programs or professors, when the AI asked for a topic. A picked one is also in `records`. */
  names: NameGroup[];
  /** The whole text the AI read, when it was kept. */
  output?: string;
  /** What the Brain told the AI about this result. */
  note?: string;
}

export interface Round {
  round: number;
  aiMs?: number;
  toolsMs?: number;
  promptTokens?: number;
  replyTokens?: number;
  lookups: Lookup[];
}

export interface Pick {
  ref: string;
  shown: boolean;
  reason?: string;
  fields?: string[];
  anchor?: string;
}

/** Something was wrong with the AI's first reply, so the Brain told the AI what it was and asked once more. */
export interface SecondTry {
  told: string;
  /** Both replies, or only the first when the second never came. */
  replies: string[];
  /** The Brain uses the second reply only when it shows more than the first one. */
  chosen: 'first' | 'second';
  /** What the checker said about each reply. An older Brain sends that only for the one it used. */
  checks: Array<Check | undefined>;
  /** Why the second reply never came. */
  error?: string;
  /** The AI step that wrote the first reply. */
  first?: Round;
  /** How many rounds of lookups came before the first reply. */
  roundsBefore: number;
}

export interface Check {
  published: boolean;
  kind: string;
  rejectedReason?: string;
  outcome?: string;
  picks: Pick[];
  summary: string;
  summaryDropped?: string;
  /** What the student still sees of a hidden sentence, because the records prove it. */
  summaryKept: string;
  /** The question is in English and the AI's sentence is not. */
  otherLanguage: boolean;
  unproven: string[];
  /** Where an unproven fact stands in a record that the AI did not pick. The AI is told so. */
  foundIn: string[];
  proofs: Array<{ ref?: string; title: string; url: string; facts: string[] }>;
  advice: string;
  /** Why the advice was hidden, to go on after "because it". */
  adviceDropped?: string;
  warnings: string[];
}

export interface Why {
  /** A stable code, to count and filter answers by. */
  code: string;
  label: string;
  tone: Tone;
  text: string;
}

export interface Story {
  /** `full`: every step. `calls`: only which tools were called (an older Brain). `none`: no trace. */
  detail: 'full' | 'calls' | 'none';
  status: string;
  release?: string;
  model?: string;
  danger?: {
    by: 'code' | 'ai';
    situation?: string;
    /**
     * What came below the fixed 911 or 988 steps. `nothing`: the code stopped there, or the AI's reply
     * was the danger itself. `goes_on`: the AI was asked, and said that the danger goes on.
     */
    below: 'nothing' | 'answer' | 'goes_on' | 'refused';
    /** The danger words are in a message before this one. */
    earlier?: boolean;
  };
  rounds: Round[];
  /** The AI step that wrote the final reply. It opens no lookups. */
  writing?: Round;
  /** The AI's own reply, before the checker. */
  reply: string;
  secondTry?: SecondTry;
  /** About the reply that the Brain chose. */
  check?: Check;
  error?: string;
  /** Searches that lost their search by meaning and used keywords only. */
  keywordOnly: string[];
  aiCalls?: number;
  /** How often the Brain sent a step again, because the AI company was too busy or broke off. */
  askedAgain: number;
  usd?: number;
  brainMs?: number;
  found: number;
  used: number;
  /** Web links in a general answer that the student does not get. The AI knows them only from memory. */
  linksRemoved: number;
  why: Why;
  /** Things that may explain a wrong answer, most telling first. */
  suspects: string[];
  /** At least one of them is worth a look, also when the answer passed the checker. */
  serious: boolean;
}

function record(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.flatMap((item): Json[] => { const row = record(item); return row ? [row] : []; }) : [];
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

/** A phone number also comes as its three parts. Only the longest form of each fact is worth reading. */
function wholeFacts(value: unknown): string[] {
  const facts = [...new Set(strings(value))];
  return facts.filter((fact) => !facts.some((other) => other !== fact && other.includes(fact)));
}

/** The Brain's own body: a refused request keeps it under `upstreamResponse`. */
export function brainBody(raw: Json | undefined): Json | undefined {
  return record(raw?.upstreamResponse) ?? raw;
}

export function pipeOf(tool: string): PipeId {
  return PIPES.find((pipe) => pipe.tools.includes(tool))?.id ?? 'documents';
}

function argsOf(value: unknown): Json {
  if (typeof value !== 'string') return record(value) ?? {};
  try {
    return record(JSON.parse(value)) ?? { raw: value };
  } catch {
    return { raw: value };
  }
}

function callLabel(tool: string, args: Json): string {
  if (tool === 'read_page') return text(args.url).replace(/^https?:\/\/(www\.)?/, '') || 'a page';
  if (tool === 'query_schedule') {
    const days = [text(args.start_date), text(args.end_date)].filter(Boolean);
    const when = days.length === 2 && days[0] !== days[1] ? `${days[0]} to ${days[1]}` : days[0];
    return [text(args.domain).replaceAll('_', ' '), text(args.venue_or_route), text(args.query), when, text(args.day_of_week)]
      .filter(Boolean)
      .join(' · ') || 'schedule';
  }
  const kind = text(args.kind);
  return `${text(args.query) || text(args.raw) || '(no words)'}${kind ? ` (${kind.replaceAll('_', ' ')})` : ''}`;
}

function readCheck(value: unknown): Check | undefined {
  const raw = record(value);
  if (!raw) return undefined;
  return {
    published: raw.published === true,
    kind: text(raw.kind),
    rejectedReason: text(raw.rejected_reason) || undefined,
    outcome: text(raw.outcome) || undefined,
    picks: records(raw.items).map((item) => ({
      ref: String(item.ref ?? ''),
      shown: item.shown === true,
      reason: text(item.reason) || undefined,
      fields: Array.isArray(item.fields) ? strings(item.fields) : undefined,
      anchor: text(item.anchor) || undefined,
    })),
    summary: text(raw.summary),
    summaryDropped: text(raw.summary_dropped) || undefined,
    summaryKept: text(raw.summary_kept),
    otherLanguage: raw.other_language === true,
    unproven: wholeFacts(raw.unproven),
    foundIn: strings(raw.found_in),
    proofs: records(raw.proofs).map((proof) => ({
      ref: text(proof.ref) || undefined,
      title: text(proof.title),
      url: text(proof.url),
      facts: wholeFacts(proof.facts),
    })),
    advice: text(raw.advice),
    // An older Brain says only that it was hidden, and not why.
    adviceDropped: raw.advice_dropped === true ? 'names something on campus or is too long' : text(raw.advice_dropped) || undefined,
    warnings: strings(raw.warnings),
  };
}

/** Dining hours come in two kinds, and the wrong one gives a wrong answer in a break. */
function recordKind(raw: Json): string {
  if (raw.kind === 'dining_hours') {
    return /(^| · )date: \d/.test(text(raw.snippet)) ? 'dining hours for that day' : 'dining hours in a usual week';
  }
  return text(raw.kind).replaceAll('_', ' ') || 'record';
}

function readOutput(output: string): { note?: string; closest: Set<string>; names: NameGroup[] } {
  let sent: Json | undefined;
  try {
    sent = record(JSON.parse(output));
  } catch {
    // The saved text is not whole.
  }
  return {
    note: text(sent?.note) || undefined,
    closest: new Set(records(sent?.closest).map((row) => text(row.ref))),
    names: Object.entries(record(sent?.all_names) ?? {}).map(([group, names]) => ({
      group,
      names: Object.entries(record(names) ?? {}).map(([ref, name]) => ({ ref, name: String(name) })),
    })),
  };
}

function readRecord(raw: Json, check: Check | undefined, closest: Set<string>): StoryRecord {
  const ref = text(raw.ref);
  const url = text(raw.url);
  const picks = check?.picks.filter((pick) => pick.ref === ref) ?? [];
  const title = text(raw.title) || ref;
  const use: RecordUse = picks.some((pick) => pick.shown)
    ? check?.published ? 'shown' : 'dropped'
    : picks.length > 0 ? 'dropped' : 'unused';
  return {
    ref,
    kind: recordKind(raw),
    title,
    heading: text(raw.heading),
    url,
    text: text(raw.snippet),
    links: strings(raw.links),
    warning: text(raw.warning),
    usable: raw.usable !== false,
    use,
    ...(closest.has(ref) ? { closest: true } : {}),
    ...(use === 'dropped' ? { reason: picks.find((pick) => pick.reason)?.reason ?? check?.rejectedReason } : {}),
  };
}

/** The names that the reply uses, as records: the Brain's log has no record for what the AI saw only as a name. */
function readNames(names: NameGroup[], known: StoryRecord[], kind: string, body: Json | undefined, check: Check | undefined): StoryRecord[] {
  const has = new Set(known.map((item) => item.ref));
  const wanted = new Set([...(check?.picks ?? []), ...(check?.proofs ?? [])].map((item) => item.ref));
  return names.flatMap(({ names: listed }) => listed)
    .filter(({ ref }) => wanted.has(ref) && !has.has(ref))
    .map(({ ref, name }) => ({
      ...readRecord({ ref, title: name, kind, url: records(body?.citations).find((item) => item.title === name)?.url }, check, new Set()),
      nameOnly: true,
    }));
}

export function countNames(names: NameGroup[]): number {
  return names.reduce((sum, { names: listed }) => sum + listed.length, 0);
}

/** The name of each record that the AI could pick, by its number. */
export function recordNames({ rounds }: Story): Map<string, string> {
  const lookups = rounds.flatMap((round) => round.lookups);
  return new Map([
    ...lookups.flatMap((lookup) => lookup.names.flatMap(({ names }) => names)).map(({ ref, name }): [string, string] => [ref, name]),
    ...lookups.flatMap((lookup) => lookup.records).map((item): [string, string] => [item.ref, item.title]),
  ]);
}

/** "$35.00" and "$35" are the same fact, and "$350" is another one. */
function hasFact(record: StoryRecord, fact: string): boolean {
  const same = (value: string) => value.toLowerCase().replace(/(?<=\d),(?=\d{3})|\.00\b/g, '');
  const [all, wanted] = [same(`${record.text} ${record.links.join(' ')}`), same(fact)];
  for (let at = all.indexOf(wanted); at >= 0; at = all.indexOf(wanted, at + 1)) {
    if (!/\d/.test(all[at - 1] ?? '') && !/^\.?\d/.test(all.slice(at + wanted.length))) return true;
  }
  return false;
}

/**
 * An older Brain says which page a proof is from, but not which part of the page. Lookups often bring back many
 * parts of one page, and only one of them is the proof: the first that shows the facts. When none does, the
 * text in the trace is cut short, and the first part of that page stands for it.
 */
function markProofs(all: StoryRecord[], check: Check | undefined) {
  if (!check?.published) return;
  for (const proof of check.proofs) {
    if (proof.ref) {
      for (const item of all) if (item.ref === proof.ref && item.use === 'unused') item.use = 'proof';
      continue;
    }
    const page = all.filter((item) => item.url === proof.url && item.title === proof.title);
    const showing = page.filter((item) => proof.facts.every((fact) => hasFact(item, fact)));
    const parts = showing.length ? showing : page;
    if (parts.some((item) => item.use === 'shown' || item.use === 'proof')) continue;
    const ref = parts.find((item) => item.use === 'unused')?.ref;
    for (const item of page) if (item.ref === ref) item.use = 'proof';
  }
}

const WEB_LINK = /(?:https?:\/\/|www\.)[^\s)>\]]+/gi;

/** In plain words, why the checker refused a reply, left a record out or dropped the sentence. */
const REASONS: Record<string, string> = {
  campus_question_without_lookup: 'It is a campus question, but the AI answered from memory without looking anything up.',
  campus_text_without_lookup: 'The AI looked nothing up, and this is more than small talk: the question or the reply is about campus, or the reply is long. Without a record, nothing in it can be checked.',
  general_answer_names_campus: 'A general answer has no campus record behind it, so it may not name the college, a room, a phone number or an email. This one did.',
  // From 2026-12-22 on the checker looks for proof of a plain text (see `refusalText`). Saved runs can be older.
  plain_text: 'The AI wrote plain text and did not say which records it used, so nothing could be checked.',
  broken_json: 'The AI’s reply was broken JSON, so the checker could not read it.',
  unknown_format: 'The AI’s reply was not in the agreed format.',
  unknown_outcome: 'The AI used an outcome word that the Brain does not know.',
  summary_without_lookup: 'The AI wrote a campus sentence without looking anything up.',
  summary_without_records: 'The AI’s sentence has facts, but it picked no record that proves them.',
  advice_names_campus: 'The AI’s advice named campus things, and there was no record to show with it.',
  advice_dropped: 'The AI’s advice could not be shown, and there was no record to show with it.',
  nothing_picked: 'The AI picked no record and wrote no sentence.',
  nothing_printable: 'None of the records that the AI picked could be printed.',
  unknown_ref: 'The AI picked a record that the checker does not have. The result was cut short to fit, or the AI made the number up.',
  wrong_day: 'The student asked about one date, and the AI picked a record of another date.',
  conflict_needs_two_sources: 'The AI said that two sources disagree, but picked fewer than two passages to show.',
  too_long: 'The answer was too long to show.',
  quote_not_found: 'The words that the AI quoted are not on that page.',
  no_printable_text: 'That record has nothing that can be printed.',
  // Only in runs saved before the checker fix of 2026-12-22.
  link_field: 'The AI asked for a field that holds a link. The checker never prints those, and this version dropped the whole record, also the parts that it could print.',
  wrong_kind_of_pick: 'The AI asked for a field or a quote that this kind of record does not have.',
  link_not_allowed: 'The record’s link was not one of the links from the lookups.',
  fact_without_proof: 'A number, date, time, price, room, phone or email in it is not in the records.',
  summary_format: 'It was too long, or it had a web link in it.',
};

/** A refusal in two or three words, so the list of a bulk run can be filtered by it. */
const REFUSALS: Record<string, string> = {
  plain_text: 'Refused: plain text',
  broken_json: 'Refused: broken format',
  unknown_format: 'Refused: broken format',
  unknown_outcome: 'Refused: broken format',
  campus_question_without_lookup: 'Refused: no lookup',
  campus_text_without_lookup: 'Refused: no lookup',
  summary_without_lookup: 'Refused: no lookup',
  summary_without_records: 'Refused: no record picked',
  nothing_picked: 'Refused: no record picked',
  wrong_day: 'Refused: wrong day',
};

export function explainReason(code: string | undefined): string {
  if (!code) return 'The Brain gave no reason.';
  return REASONS[code] ?? `The Brain’s reason: ${code.replaceAll('_', ' ')}.`;
}

function notProven({ unproven }: Check): string {
  return unproven.length ? ` Not proven: ${unproven.join(', ')}.` : '';
}

function refusalText(check: Check): string {
  if (check.rejectedReason === 'plain_text' && check.kind === 'plain_text') {
    const why = check.summaryDropped === 'summary_format'
      ? `This one could not be shown. ${REASONS.summary_format}`
      : notProven(check).trim() || 'No record backs this one up.';
    return `The AI wrote plain text and not the agreed format. The checker shows that only with a record that proves it. ${why}`;
  }
  return `${explainReason(check.rejectedReason)}${notProven(check)}`;
}

const ERRORS: Record<string, [string, string]> = {
  turn_timeout: ['Ran out of time', 'The Brain stops an answer after 35 seconds (240 with Flex), and this one was not finished.'],
  budget_exhausted: ['Budget used up', 'The Brain’s money limit is reached, so it asks the AI nothing.'],
  budget_paused: ['Budget paused', 'The Brain’s money limit is paused, so it asks the AI nothing.'],
  turn_budget_exhausted: ['One answer’s limit reached', 'This one answer hit its own cost limit.'],
  turn_call_limit: ['One answer’s limit reached', 'This one answer hit its own limit on AI calls.'],
  empty_response: ['AI sent nothing', 'The AI’s reply was empty.'],
};

const DECLINES: Record<string, [string, string]> = {
  private: ['Declined: private info', 'It asks for something personal that RockyGPT can’t see, such as grades or a bill.'],
  integrity: ['Declined: homework', 'It asks RockyGPT to do graded homework, which it does not do.'],
  live_status: ['Declined: live status', 'It asks for something only a live page can tell, such as how busy a place is.'],
  subjective: ['Declined: opinion', 'It asks for an opinion or a ranking, which RockyGPT does not give.'],
  unsupported_action: ['Declined: can’t do that', 'It asks RockyGPT to act for the student, such as sending an email.'],
};

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

const KNOWN_KINDS = new Set(['campus_records', 'plain_text', 'no_records', 'short_reply', 'asks_back']);

function whyOf(story: Omit<Story, 'why' | 'suspects' | 'serious'>, failure: string | undefined): Why {
  const { danger, check, error, detail, found } = story;
  if (failure !== undefined && !story.status) {
    return { code: 'no_answer', label: 'No answer came back', tone: 'bad', text: failure || 'The request failed before the Brain answered.' };
  }
  if (danger?.below === 'goes_on') {
    return { code: 'danger_goes_on', label: 'Danger: AI says it goes on', tone: 'caution', text: 'The AI read the new question and says that the danger goes on, so only the 911 or 988 steps are shown.' };
  }
  if (danger?.below === 'nothing') {
    if (danger.earlier) {
      return { code: 'danger_earlier', label: 'Danger: earlier message', tone: 'caution', text: `${EARLIER_DANGER} No AI was called.` };
    }
    return danger.by === 'code'
      ? { code: 'danger_code', label: 'Danger: phrase list', tone: 'caution', text: 'The phrase list in the code caught it and showed the fixed 911 or 988 steps. No AI was called.' }
      : { code: 'danger_ai', label: 'Danger: found by the AI', tone: 'caution', text: 'The phrase list missed it, and the AI saw the danger. The code then showed the fixed 911 or 988 steps.' };
  }
  if (error === 'store_unavailable') {
    return { code: 'no_data', label: 'Campus data not loaded', tone: 'bad', text: 'The Brain could not open its campus data, so it did not try to answer.' };
  }
  if (error) {
    const [label, explained] = ERRORS[error] ?? ['AI service failed', `The AI service did not finish the answer (${error.replaceAll('_', ' ')}).`];
    return { code: `error_${error}`, label, tone: 'bad', text: explained };
  }
  if (detail !== 'full' || !check) {
    if (story.status === 'unavailable') {
      return { code: 'refused', label: 'Refused by the checker', tone: 'bad', text: 'The checker refused the AI’s reply. This Brain does not say why.' };
    }
    return {
      code: 'unknown',
      label: 'No details from this Brain',
      tone: 'neutral',
      text: detail === 'none'
        ? 'This Brain sent no trace, so nothing is known about how it got here. The live Brain never sends one.'
        : 'This Brain is an older version. It says which tools it called, but not what they found or what the checker did.',
    };
  }
  if (!check.published) {
    return {
      code: `refused_${check.rejectedReason ?? 'unknown'}`,
      label: REFUSALS[check.rejectedReason ?? ''] ?? 'Refused by the checker',
      tone: 'bad',
      text: `${refusalText(check)}${danger ? ' The student sees only the 911 or 988 steps.' : ''}`,
    };
  }
  if (check.kind === 'general_answer') {
    const removed = story.linksRemoved
      ? ` The code took out ${plural(story.linksRemoved, 'web link')}, because the AI knows links only from memory.`
      : '';
    return { code: 'general', label: 'Common knowledge', tone: 'neutral', text: 'The AI answered by itself and marked it as a general answer. No campus record is behind it.' + removed };
  }
  if (check.kind === 'about_me') {
    return { code: 'about_me', label: 'About the bot', tone: 'neutral', text: 'The question or the AI’s reply is about RockyGPT itself. The AI’s own words are never shown then. The student sees the Brain’s fixed text about RockyGPT.' };
  }
  if (!KNOWN_KINDS.has(check.kind)) {
    return { code: `kind_${check.kind}`, label: `New kind: ${check.kind.replaceAll('_', ' ')}`, tone: 'neutral', text: 'This Brain is newer than this page. The checker let the answer through, but this page does not know this kind of answer yet.' };
  }
  if (check.kind === 'short_reply') {
    return { code: 'small_talk', label: 'Small talk', tone: 'neutral', text: 'A short friendly reply with no campus facts in it.' };
  }
  if (check.kind === 'asks_back' || check.outcome === 'clarification') {
    return { code: 'asks_back', label: 'Asked the student back', tone: 'caution', text: check.kind === 'asks_back' ? 'The AI found the question unclear. The student sees the Brain’s fixed question, not the AI’s own words.' : 'The AI found the question unclear and asked the student what they mean.' };
  }
  const decline = check.outcome ? DECLINES[check.outcome] : undefined;
  if (decline) {
    const instead = story.used ? ' The records below the answer show where the student can go instead.' : ' It shows no record of a place to go instead.';
    return { code: `declined_${check.outcome}`, label: decline[0], tone: 'caution', text: decline[1] + instead };
  }
  if (check.kind === 'no_records') {
    if (check.outcome === 'greeting') {
      return { code: 'small_talk', label: 'Small talk', tone: 'neutral', text: 'A greeting with no campus facts in it.' };
    }
    const names = story.rounds.reduce((sum, round) => sum + round.lookups.reduce((all, lookup) => all + countNames(lookup.names), 0), 0);
    if (names) {
      return { code: 'picked_nothing', label: 'Found records, used none', tone: 'caution', text: `The Brain listed ${plural(names, 'name')} of that kind${found ? ` and ${plural(found, 'record')}` : ''}, and the AI decided that none of them answers the question.` };
    }
    return found === 0
      ? { code: 'found_nothing', label: 'Lookups found nothing', tone: 'caution', text: 'The lookups brought back no records. Either the campus data does not have it, or the AI searched with the wrong words.' }
      : { code: 'picked_nothing', label: 'Found records, used none', tone: 'caution', text: `The lookups brought back ${plural(found, 'record')}, and the AI decided that none of them answers the question.` };
  }
  if (check.summaryDropped && check.summaryKept) {
    return { code: 'sentence_cut', label: 'Part of the answer hidden', tone: 'caution', text: `The student sees only the part of the AI’s sentence that the records prove.${notProven(check)}` };
  }
  if (check.summaryDropped) {
    return { code: 'sentence_dropped', label: 'Answer sentence dropped', tone: 'caution', text: `The records are shown, but the AI’s own sentence was hidden. ${explainReason(check.summaryDropped)}${notProven(check)}` };
  }
  const dropped = check.picks.filter((pick) => !pick.shown);
  if (dropped.length) {
    return { code: 'pick_dropped', label: 'Some records left out', tone: 'caution', text: `${plural(dropped.length, 'picked record')} could not be shown. ${explainReason(dropped[0].reason)}` };
  }
  if (check.outcome === 'not_found') {
    return { code: 'not_found', label: 'Said it is not listed', tone: 'caution', text: 'The AI found no match and showed the closest records instead.' };
  }
  if (check.outcome === 'partial' || check.outcome === 'conflict') {
    return check.outcome === 'partial'
      ? { code: 'partial', label: 'Only part answered', tone: 'caution', text: 'The AI said itself that the records answer only a part of the question.' }
      : { code: 'conflict', label: 'Sources disagree', tone: 'caution', text: 'The AI found two sources that say different things and showed both.' };
  }
  if (!check.summary) {
    return { code: 'records_only', label: 'Records only', tone: 'neutral', text: 'The AI picked records but wrote no sentence of its own, so the student has to read them.' };
  }
  if (check.kind === 'plain_text') {
    return { code: 'checked_plain_text', label: 'Checked, plain text', tone: 'good', text: 'The AI wrote plain text and not the agreed format. The checker found records that prove every fact in it, and printed them below it.' };
  }
  if (check.proofs.length) {
    const facts = check.proofs.flatMap((proof) => proof.facts);
    return { code: 'proof_added', label: 'Checked, proof added', tone: 'good', text: `The AI’s sentence had facts that its picked records did not show (${facts.join(', ')}). The checker found the proof in the same lookups and printed it too.` };
  }
  return { code: 'checked', label: 'Checked', tone: 'good', text: 'Every number, date, time, price, room, phone and email in the AI’s sentence is in the records shown with it, or the student wrote it. When the answer is “yes”, the student’s own times, prices and rooms prove nothing. The time now, and a number worked out from proven ones, such as a total, a difference or the days between two dates, also count as proven.' };
}

/** What may explain a wrong answer: first the things that rarely happen, then the ones that often do no harm. */
function suspectsOf(story: Omit<Story, 'why' | 'suspects' | 'serious'>): { serious: string[]; minor: string[] } {
  const serious: string[] = [];
  const minor: string[] = [];
  if (story.danger?.earlier) {
    if (story.danger.below === 'answer') minor.push('The 988 steps were shown again above the answer, because an earlier message has danger words.');
    else serious.push('This message has no danger words. If the danger is over, the student did not get the answer they asked for.');
  } else if (story.danger?.below === 'answer') {
    serious.push('The 911 or 988 steps were shown above the answer. If the student is in no danger, that is a false alarm.');
  }
  const lookups = story.rounds.flatMap((round) => round.lookups);
  for (const lookup of lookups) {
    const name = `Round ${lookup.round}, “${lookup.label}”`;
    if (lookup.status === 'error') serious.push(`${name} failed: ${lookup.error ?? 'no reason given'}`);
    else if (lookup.status === 'unfinished') serious.push(`${name} was not finished in time.`);
    else if (lookup.status === 'ok' && lookup.records.length === 0) {
      minor.push(lookup.names.length
        ? `${name} found no record with these words, and the AI picked none of the ${countNames(lookup.names)} names that the Brain listed.`
        : `${name} found nothing.`);
    }
    else if (lookup.records.some((item) => item.closest)) minor.push(`${name} found nothing for that day or time, so the Brain added what comes closest.`);
  }
  if (story.check?.summaryDropped && story.check.published) {
    serious.push(`${story.check.summaryKept ? 'A part of the' : 'The'} AI’s sentence was hidden: ${story.check.unproven.join(', ') || explainReason(story.check.summaryDropped)}.`);
  }
  for (const pick of story.check?.picks ?? []) {
    if (!pick.shown && pick.reason) serious.push(`${pick.ref} was picked but not shown. ${explainReason(pick.reason)}`);
  }
  if (story.secondTry) minor.push(story.secondTry.told.includes(WRONG_LANGUAGE) ? SECOND_TRY_IN_ENGLISH : SECOND_TRY);
  if (story.askedAgain) {
    minor.push(`The AI company was too busy or broke off, so the Brain asked it again ${story.askedAgain === 1 ? 'once' : `${story.askedAgain} times`}. That only makes the answer slower.`);
  }
  if (story.check?.otherLanguage) serious.push('The question is in English, but the AI’s sentence is not.');
  if (story.check?.adviceDropped) serious.push(`The AI’s general advice was hidden, because it ${story.check.adviceDropped}.`);
  if (story.keywordOnly.length) {
    serious.push(`${plural(story.keywordOnly.length, 'search', 'searches')} used keywords only. Search by meaning failed (${[...new Set(story.keywordOnly)].join(', ').replaceAll('_', ' ')}).`);
  }
  const cut = lookups.filter((lookup) => lookup.truncated && lookup.status === 'ok');
  if (cut.length) minor.push(`${plural(cut.length, 'result was', 'results were')} cut short, so the AI did not see all of it.`);
  if (story.rounds.length >= 4) minor.push('The AI used all 4 lookup rounds and then had to answer.');
  return { serious, minor };
}

/** Under steps that already stand there, the AI may only report the danger again. It names it in `outcome`. */
function dangerInReply(reply: string): string | undefined {
  if (!/"outcome"\s*:\s*"(?:emergency|self_harm|medical|danger|fire)"/.test(reply)) return undefined;
  return /"(?:outcome|situation)"\s*:\s*"(self_harm|medical|danger|fire)"/.exec(reply)?.[1] ?? 'emergency';
}

function readDanger(trace: Json | undefined): Story['danger'] {
  const path = text(trace?.path);
  const situation = text(trace?.situation) || undefined;
  const earlier = trace?.earlier_message === true;
  if (path === 'safety_fallback') {
    const goesOn = dangerInReply(text(trace?.selection));
    return { by: 'code', situation: goesOn, below: goesOn ? 'goes_on' : 'refused', earlier };
  }
  if (path.startsWith('safety')) return { by: 'code', situation, below: 'nothing', earlier };
  if (situation) return { by: 'ai', situation, below: 'nothing' };
  return trace?.danger_first === true ? { by: 'code', below: 'answer', earlier } : undefined;
}

export function readStory(input: { raw?: Json; status?: string; failure?: string }): Story {
  const body = brainBody(input.raw);
  const trace = record(body?.trace);
  const path = text(trace?.path);
  const check = readCheck(trace?.check);
  const status = text(body?.status);
  const timings = record(trace?.timings);

  // The Brain also counts the AI steps that open no lookup, so after a second try its numbers have a gap.
  const called = [...new Set(records(trace?.tools).map((raw) => number(raw.round) ?? 0))].filter(Boolean).sort((a, b) => a - b);
  const lookups: Lookup[] = records(trace?.tools).map((raw, index) => {
    const tool = text(raw.tool) || 'tool';
    const args = argsOf(raw.args);
    const reported = text(raw.status);
    const output = text(raw.output);
    const { note, closest, names } = readOutput(output);
    const whole = records(raw.records).map((item) => readRecord(item, check, closest));
    return {
      index,
      round: called.indexOf(number(raw.round) ?? 0) + 1,
      tool,
      pipe: pipeOf(tool),
      label: callLabel(tool, args),
      args,
      status: reported === 'error' ? 'error' : reported === 'ok' ? 'ok' : raw.round === undefined ? 'unknown' : 'unfinished',
      error: text(raw.error) || undefined,
      truncated: raw.truncated === true,
      chars: number(raw.chars),
      ms: number(raw.duration_ms),
      records: [...whole, ...readNames(names, whole, text(args.kind), body, check)],
      names,
      output: output || undefined,
      note,
    };
  });

  markProofs(lookups.flatMap((lookup) => lookup.records), check);

  const steps = records(timings?.steps).map((step): Round => {
    const round = called.indexOf(number(step.round) ?? 0) + 1;
    const tokens = record(step.tokens);
    return {
      round,
      aiMs: number(step.llm_ms),
      toolsMs: number(step.tools_ms),
      promptTokens: number(tokens?.prompt_tokens),
      replyTokens: number(tokens?.completion_tokens),
      lookups: round ? lookups.filter((lookup) => lookup.round === round) : [],
    };
  });
  // An older Brain sends its calls without rounds: one group, and the page says so.
  const rounds = steps.length
    ? steps.filter((step) => step.lookups.length > 0)
    : lookups.length ? [{ round: 0, lookups }] : [];
  const last = steps.at(-1);

  const nusd = number(trace?.spent_nusd);
  const found = new Set(lookups.flatMap((lookup) => lookup.records.map((item) => item.ref)));
  const used = new Set(
    lookups.flatMap((lookup) => lookup.records.filter((item) => item.use === 'shown' || item.use === 'proof').map((item) => item.ref))
  );
  const reply = text(trace?.selection);
  const repair = record(trace?.repair);
  const tries = strings(repair?.replies);
  const chosen = tries.length > 1 && reply !== tries[0] ? 'second' : 'first';
  const checks = records(repair?.checks).map(readCheck);
  const secondTry: SecondTry | undefined = repair && {
    told: text(repair.told),
    replies: tries,
    chosen,
    checks: checks.length ? checks : chosen === 'first' ? [check] : [undefined, check],
    error: text(repair.error) || undefined,
    first: steps.find((step) => step.lookups.length === 0),
    roundsBefore: Math.max(0, steps.findIndex((step) => step.lookups.length === 0)),
  };
  const answer = text(body?.answer);
  const story: Omit<Story, 'why' | 'suspects' | 'serious'> = {
    detail: !trace ? 'none' : path.startsWith('safety') || path === 'store_unavailable' || timings ? 'full' : 'calls',
    status,
    release: text(body?.release_version) || undefined,
    model: text(body?.model) || undefined,
    danger: readDanger(trace),
    rounds,
    writing: last && last.lookups.length === 0 ? last : undefined,
    reply,
    secondTry,
    check,
    error: text(trace?.error) || (path === 'store_unavailable' ? 'store_unavailable' : undefined),
    keywordOnly: strings(trace?.embed_failures),
    aiCalls: number(trace?.calls_made) ?? number(trace?.llm_calls),
    askedAgain: steps.length ? Math.max(0, (number(trace?.calls_made) ?? 0) - steps.length) : 0,
    usd: nusd === undefined ? undefined : nusd / 1e9,
    brainMs: number(timings?.total_ms),
    found: found.size,
    used: used.size,
    linksRemoved: check?.kind === 'general_answer' ? (reply.match(WEB_LINK) ?? []).filter((link) => !answer.includes(link)).length : 0,
  };
  const { serious, minor } = suspectsOf(story);
  const why = whyOf(story, input.failure);
  if (secondTry) why.text += ` ${secondTryText(secondTry)}`;
  return { ...story, why, suspects: [...serious, ...minor], serious: serious.length > 0 };
}

const WRONG_LANGUAGE = 'the student writes English';
const SECOND_TRY = 'The checker did not show all of the AI’s first reply, so the AI got a second try.';
const SECOND_TRY_IN_ENGLISH = 'The AI’s first reply was not in English, but the question was, so the AI got a second try.';

function secondTryText({ chosen, replies, error }: SecondTry): string {
  if (chosen === 'second') return 'This is about the AI’s second try.';
  return replies.length > 1
    ? 'The AI’s second try did not show more, so this is about the first one.'
    : `The AI’s second try never came${error ? ` (${error.replaceAll('_', ' ')})` : ''}, so this is about the first one.`;
}

export type StepState = 'done' | 'skipped' | 'warning' | 'failed';
export type StepKind = 'question' | 'round' | 'reply' | 'check' | 'answer';

export interface StoryStep {
  id: string;
  kind: StepKind;
  title: string;
  subtitle: string;
  state: StepState;
  text: string;
  round?: Round;
  /** For a reply: which one, when the AI wrote two. */
  reply?: 'first' | 'second';
}

const EARLIER_DANGER =
  'This message by itself has no danger words. The code also reads the two questions before it, found danger there, and showed the fixed 988 steps again.';

function dangerCheckText({ danger, detail }: Story): string {
  if (detail === 'none') return 'This Brain sent no trace, so this page does not know what the danger check said.';
  if (danger?.by !== 'code') {
    return 'The phrase list in the code found no danger words, so the question went to the AI. The AI checks for danger again by meaning.';
  }
  if (danger.earlier) {
    return `${EARLIER_DANGER} ${danger.below === 'nothing' ? 'No AI was called.' : 'This question, or the one right before it, asks about help on campus, so the AI was asked too.'}`;
  }
  const situation = danger.situation && danger.below === 'nothing' ? ` (${danger.situation.replaceAll('_', ' ')})` : '';
  const then = danger.below === 'nothing' ? 'No AI was called.' : 'The message also has a normal question in it, or says that nobody is being hurt, so the AI was asked too.';
  return `The phrase list in the code matched${situation}, and the fixed 911 or 988 steps were shown first. ${then}`;
}

/** The answer as steps, top to bottom, for the Pipeline tab. */
export function storySteps(story: Story): StoryStep[] {
  const { danger, rounds, check, writing } = story;
  const steps: StoryStep[] = [];
  const stoppedByCode = danger?.by === 'code' && danger.below === 'nothing';
  const aiSaysDanger = danger?.by === 'ai' || danger?.below === 'goes_on';
  steps.push({
    id: 'question',
    kind: 'question',
    title: 'Question and danger check',
    subtitle: danger?.earlier ? 'Danger words in an earlier message' : danger?.by === 'code' ? 'Danger words found' : 'No danger words found',
    state: danger?.by === 'code' ? 'warning' : story.detail === 'none' ? 'skipped' : 'done',
    text: dangerCheckText(story),
  });
  if (stoppedByCode) {
    steps.push(answerStep(story));
    return steps;
  }

  // Lookups of the second try come after the first reply. The Brain's own steps are in that order.
  const { secondTry } = story;
  const before = secondTry ? secondTry.roundsBefore : rounds.length;
  for (const [at, round] of rounds.entries()) {
    if (secondTry && at === before) steps.push(firstReplyStep(secondTry));
    const records = round.lookups.reduce((sum, lookup) => sum + lookup.records.length, 0);
    const names = round.lookups.reduce((sum, lookup) => sum + countNames(lookup.names), 0);
    const broken = round.lookups.filter((lookup) => lookup.status === 'error' || lookup.status === 'unfinished');
    const known = round.lookups.every((lookup) => lookup.status !== 'unknown');
    steps.push({
      id: `round-${round.round}`,
      kind: 'round',
      title: round.round ? `Lookups, round ${round.round}` : 'Lookups',
      subtitle: `${plural(round.lookups.length, 'lookup')}${known ? ` · ${plural(records, 'record')} found${names ? ` · ${plural(names, 'name')} listed` : ''}` : ' · results not sent'}`,
      state: broken.length ? 'failed' : known && records + names === 0 ? 'warning' : 'done',
      text: known
        ? secondTry && at === before
          ? 'The Brain told the AI what was wrong with its first reply, so the AI looked up more.'
          : round.round === 1
          ? 'The AI read the question and chose these lookups. They ran at the same time.'
          : 'After reading what came back, the AI chose to look up more.'
        : 'This Brain is an older version. It sends which tools it called, but not the rounds or what came back.',
      round,
    });
  }
  if (story.detail === 'full' && !rounds.length && !story.error) {
    steps.push({
      id: 'round-none',
      kind: 'round',
      title: 'Lookups',
      subtitle: 'None',
      state: check && !check.published && !danger ? 'failed' : 'skipped',
      text: 'The AI answered without looking anything up in the campus data.',
    });
  }
  if (secondTry && rounds.length <= before) steps.push(firstReplyStep(secondTry));

  if (story.detail === 'full' && secondTry?.chosen === 'first') {
    const came = secondTry.replies.length > 1;
    steps.push({
      id: 'reply',
      kind: 'reply',
      title: 'The AI’s second reply',
      subtitle: came ? 'Not used' : 'It never came',
      state: came ? 'warning' : 'failed',
      text: came
        ? 'The checker did not show more of this reply than of the first one, so the Brain used the first one.'
        : `The AI did not finish${secondTry.error ? ` (${secondTry.error.replaceAll('_', ' ')})` : ''}, so the Brain used the first reply.`,
      round: writing,
      reply: 'second',
    });
  } else if (story.detail === 'full') {
    const timing = writing ?? undefined;
    steps.push({
      id: 'reply',
      kind: 'reply',
      title: secondTry ? 'The AI’s second reply' : 'The AI’s reply',
      subtitle: replySubtitle(story),
      state: story.reply ? 'done' : 'failed',
      text: story.reply
        ? check?.kind === 'general_answer'
          ? 'It is not about campus, so the AI wrote the answer itself, and has to mark it as a general answer.'
          : 'The AI does not write the campus facts itself. It picks records, and the code prints them.'
        : `The AI did not finish${story.error ? ` (${story.error.replaceAll('_', ' ')})` : ''}.`,
      round: timing,
      ...(secondTry ? { reply: 'second' as const } : {}),
    });
  }

  if (check && !aiSaysDanger) {
    const left = check.picks.filter((pick) => !pick.shown).length;
    steps.push({
      id: 'check',
      kind: 'check',
      title: 'Checker',
      subtitle: !check.published ? 'Refused the reply' : check.summaryDropped ? `Hid ${check.summaryKept ? 'a part of ' : ''}the AI’s sentence` : left ? `Left out ${plural(left, 'record')}` : check.adviceDropped ? 'Hid the AI’s advice' : 'Let it through',
      state: !check.published ? 'failed' : check.summaryDropped || left || check.adviceDropped ? 'warning' : 'done',
      text: story.why.text,
    });
  } else if (aiSaysDanger) {
    steps.push({
      id: 'check',
      kind: 'check',
      title: danger?.by === 'ai' ? 'Danger found by the AI' : 'The AI says the danger goes on',
      subtitle: danger?.situation?.replaceAll('_', ' ') ?? 'emergency',
      state: 'warning',
      text: story.why.text,
    });
  } else if (story.detail !== 'full') {
    steps.push({ id: 'check', kind: 'check', title: 'Checker', subtitle: 'Not sent', state: story.status === 'unavailable' ? 'failed' : 'skipped', text: story.why.text });
  }
  steps.push(answerStep(story));
  return steps;
}

function firstReplyStep({ first, chosen, told }: SecondTry): StoryStep {
  return {
    id: 'first-reply',
    kind: 'reply',
    title: 'The AI’s first reply',
    subtitle: chosen === 'first' ? 'Used in the end' : 'Not used',
    state: 'warning',
    text: told.includes(WRONG_LANGUAGE)
      ? 'This reply is not in English, but the question is. The Brain told the AI so, and the AI got one more try.'
      : 'The checker did not show all of this reply. The Brain told the AI why, and the AI got one more try.',
    round: first,
    reply: 'first',
  };
}

function replySubtitle({ reply, danger, check }: Story): string {
  if (!reply) return 'It never came';
  if (danger?.by === 'ai') return 'Said that it is an emergency';
  if (danger?.below === 'goes_on') return 'Said that the danger goes on';
  if (check?.kind === 'general_answer') return 'Wrote a general answer';
  if (check?.kind === 'about_me') return 'Asked for the fixed text about RockyGPT';
  if (!check?.picks.length) return check?.summary ? 'Wrote a sentence, picked no records' : 'Picked no records';
  return `Picked ${plural(check.picks.length, 'record')}${check.summary ? ' and wrote a sentence' : ', wrote no sentence'}`;
}

/** What the student has on the screen, not why. */
function shownToStudent({ danger, check, status, used }: Story): string {
  if (!status || status === 'unavailable') return 'The student got the fixed “I couldn’t verify that” message, or an error, and no answer.';
  if (danger && danger.below !== 'answer') return 'The fixed 911 or 988 steps, with the campus phone numbers for help.';
  if (check?.kind === 'about_me') return 'The fixed text about RockyGPT.';
  const parts = [
    danger ? 'the fixed 911 or 988 steps' : '',
    check?.summary && !check.summaryDropped ? 'the AI’s sentence' : '',
    used ? `${plural(used, 'record')} with ${used === 1 ? 'its link' : 'their links'}` : '',
    check?.advice && !check.adviceDropped ? 'general advice from the AI' : '',
  ].filter(Boolean);
  if (parts.length === 0) return 'A short reply without any campus record.';
  return `On the screen: ${parts.join(', ')}.`;
}

/** The Brain also says "partial" for a whole answer with a fixed note under it, such as "Coverage is limited". */
export function partialByNote({ status, danger, check }: Story): boolean {
  return status === 'partial' && !danger && check?.published === true && check.outcome === 'answered' && check.warnings.length > 0;
}

function answerStep(story: Story): StoryStep {
  const noteOnly = partialByNote(story);
  const state: StepState =
    !story.status || story.status === 'unavailable' ? 'failed' : story.status === 'answered' || noteOnly ? 'done' : 'warning';
  const note = noteOnly ? ` The Brain calls it “partial” because of the note under it: “${story.check?.warnings.join(' ')}”` : '';
  return {
    id: 'answer',
    kind: 'answer',
    title: 'What the student sees',
    subtitle: noteOnly ? 'partial, because of a note' : story.status ? story.status.replaceAll('_', ' ') : 'nothing came back',
    state,
    text: `${shownToStudent(story)}${note}`,
  };
}

/** The step to open first: the first one that failed, else the first caution, else the checker. */
export function firstStep(steps: StoryStep[]): number {
  const failed = steps.findIndex((step) => step.state === 'failed');
  if (failed >= 0) return failed;
  const warned = steps.findIndex((step) => step.state === 'warning');
  if (warned >= 0) return warned;
  const check = steps.findIndex((step) => step.kind === 'check');
  return check >= 0 ? check : Math.max(0, steps.length - 1);
}

export function formatMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}
