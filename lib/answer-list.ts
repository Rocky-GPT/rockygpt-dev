/**
 * @module lib/answer-list
 * The list of answers beside the inspector: the order it is read in, and the filters above it.
 */

import type { Turn } from '../components/ask/types.ts';
import { readStory, type Story, type Tone } from './answer-story.ts';

const stories = new WeakMap<object, Story>();

/** A turn's story, read once for each reply. A mark or a note on the turn does not change it. */
export function storyOf(turn: Turn): Story {
  const reply = turn.raw ?? turn;
  let story = stories.get(reply);
  if (!story) {
    story = readStory({ raw: turn.raw, failure: turn.failure });
    stories.set(reply, story);
  }
  return story;
}

/** How many earlier messages of the chat the Brain was given with this question. */
export function remembered(turn: Turn): number {
  return Math.max(0, turn.request.messages.length - 1);
}

/** Chats that ran side by side finish mixed together. Each run is read chat by chat. */
export function inReadingOrder(turns: Turn[]): Turn[] {
  const firstOf = new Map<string, number>();
  const place = turns.map((turn, index) => {
    const group = turn.runId ?? turn.localId;
    if (!firstOf.has(group)) firstOf.set(group, index);
    return [firstOf.get(group)!, turn.chat ?? 0, index] as const;
  });
  return turns
    .map((turn, index) => ({ turn, place: place[index] }))
    .sort((a, b) => a.place[0] - b.place[0] || a.place[1] - b.place[1] || a.place[2] - b.place[2])
    .map((item) => item.turn);
}

/** The bulk runs that have a chat of more than one question, so their list needs chat headings. */
export function runsWithChats(turns: Turn[]): Set<string> {
  const seen = new Set<string>();
  const runs = new Set<string>();
  for (const { runId, chat } of turns) {
    if (!runId) continue;
    const key = `${runId} ${chat}`;
    if (seen.has(key)) runs.add(runId);
    seen.add(key);
  }
  return runs;
}

export interface ListFilter {
  id: string;
  label: string;
  count: number;
  tone: Tone;
}

/** Whether something in the answer deserves a look before anybody calls it right. */
function worthALook(turn: Turn): boolean {
  if (turn.status === 'pending' || turn.mark) return false;
  const { why, suspects } = storyOf(turn);
  return why.tone === 'bad' || why.tone === 'caution' || suspects.length > 0;
}

export function matchesFilter(turn: Turn, filter: string): boolean {
  if (filter === 'all') return true;
  if (filter === 'look') return worthALook(turn);
  if (filter === 'right' || filter === 'wrong') return turn.mark === filter;
  if (filter === 'unmarked') return turn.status !== 'pending' && !turn.mark;
  return turn.status !== 'pending' && filter === `why:${storyOf(turn).why.label}`;
}

const TONE_ORDER: Tone[] = ['bad', 'caution', 'neutral', 'good'];

/** The filters that match something, the ones about trouble first. */
export function listFilters(turns: Turn[]): ListFilter[] {
  const count = (id: string) => turns.filter((turn) => matchesFilter(turn, id)).length;
  const marked = turns.some((turn) => turn.mark);
  const reasons = new Map<string, Tone>();
  for (const turn of turns) {
    if (turn.status !== 'pending') reasons.set(storyOf(turn).why.label, storyOf(turn).why.tone);
  }
  const fixed: ListFilter[] = [
    { id: 'all', label: 'All', count: turns.length, tone: 'neutral' },
    { id: 'look', label: 'Worth a look', count: count('look'), tone: 'caution' },
    { id: 'wrong', label: 'Marked wrong', count: count('wrong'), tone: 'bad' },
    { id: 'right', label: 'Marked right', count: count('right'), tone: 'good' },
    { id: 'unmarked', label: 'Not marked', count: marked ? count('unmarked') : 0, tone: 'neutral' },
  ];
  const why = [...reasons]
    .map(([label, tone]): ListFilter => ({ id: `why:${label}`, label, count: count(`why:${label}`), tone }))
    .sort((a, b) => TONE_ORDER.indexOf(a.tone) - TONE_ORDER.indexOf(b.tone) || b.count - a.count);
  return [...fixed, ...why].filter((filter) => filter.id === 'all' || filter.count > 0);
}

/** What the answers cost so far, and how many of them said so. */
export function spentOn(turns: Turn[]): { usd: number; known: number } {
  const costs = turns.flatMap((turn) => (turn.status === 'pending' ? [] : storyOf(turn).usd ?? []));
  return { usd: costs.reduce((sum, usd) => sum + usd, 0), known: costs.length };
}
