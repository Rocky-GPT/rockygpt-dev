/**
 * @module lib/inspector-tabs
 * The tabs of a turn's inspector. Answer is what the student sees, Pipeline is how the Brain got
 * there, Sources lists the links, and Raw is the request and the response exactly as sent.
 */

export type InspectorTab = 'answer' | 'pipeline' | 'sources' | 'raw';

export interface InspectorTabInfo {
  id: InspectorTab;
  label: string;
  /** A small number beside the label, when the tab lists things. */
  count?: number;
}

/** The tabs in reading order. A turn still in flight has no count of sources yet. */
export function inspectorTabs(turn: { live: boolean; sources: number }): InspectorTabInfo[] {
  return [
    { id: 'answer', label: 'Answer' },
    { id: 'pipeline', label: 'Pipeline' },
    { id: 'sources', label: 'Sources', ...(turn.live ? {} : { count: turn.sources }) },
    { id: 'raw', label: 'Raw' },
  ];
}

/** A tab saved by an earlier page load. Older names map to the tab that shows the same thing now. */
export function restoredTab(saved: unknown): InspectorTab | undefined {
  if (saved === 'request') return 'raw';
  if (saved === 'trace' || saved === 'packet' || saved === 'lookups' || saved === 'timing') return 'pipeline';
  return (['answer', 'pipeline', 'sources', 'raw'] as const).find((tab) => tab === saved);
}

/** The tab one step left (-1) or right (1) of the current one, wrapping round at the ends. */
export function neighborTab(tabs: InspectorTabInfo[], current: InspectorTab, step: 1 | -1): InspectorTab {
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === current));
  return tabs[(index + step + tabs.length) % tabs.length].id;
}
