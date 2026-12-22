/**
 * @module lib/navigation
 * The 4 pages of the v4 RockyGPT developer control room.
 */

import {
  Columns2,
  Gauge,
  type LucideIcon,
  MessageSquareCode,
  Repeat,
} from 'lucide-react';

export type ItemStatus = 'ready' | 'partial' | 'off' | 'planned';

export interface NavItem {
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
  status: ItemStatus;
  upstream: string;
}

export interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

export const NAVIGATION: NavSection[] = [
  {
    id: 'brain',
    label: 'Brain',
    items: [
      {
        href: '/',
        label: 'Ask & Inspect',
        description: 'Ask one question or a whole chat, and see every step and why the answer came out as it did',
        icon: MessageSquareCode,
        status: 'ready',
        upstream: 'POST /v1/chat',
      },
      {
        href: '/brain/laptop-vs-production',
        label: 'Compare',
        description: 'The same question to the laptop Brain and the live Brain, side by side',
        icon: Columns2,
        status: 'ready',
        upstream: 'POST /v1/chat on both Brains (+ POST /api/chat on both sites, when switched on)',
      },
      {
        href: '/brain/repeat-test',
        label: 'Repeat Test',
        description: 'Ask every question several times at once and see if the bot gives the same answer each time',
        icon: Repeat,
        status: 'ready',
        upstream: 'POST /v1/chat, 8 at once on the laptop Brain (2 on the live one)',
      },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    items: [
      {
        href: '/operations/health',
        label: 'Health',
        description: 'If the test Brain is up, and if it is the same as the live one',
        icon: Gauge,
        status: 'ready',
        upstream: 'GET /health + GET /readiness on both Brains',
      },
    ],
  },
];

export const ALL_ITEMS: NavItem[] = NAVIGATION.flatMap((section) => section.items);

export function itemForPath(pathname: string): NavItem | undefined {
  return ALL_ITEMS.find((item) => item.href === pathname);
}

export function sectionForPath(pathname: string): NavSection | undefined {
  return NAVIGATION.find((section) => section.items.some((item) => item.href === pathname));
}
