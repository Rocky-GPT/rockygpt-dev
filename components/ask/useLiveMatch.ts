'use client';

import { useEffect, useState } from 'react';
import type { LiveMatch } from '@/lib/live-match';

const CHECK_MS = 60_000;

/** Whether the test Brain is the same as the live one, read again every minute while the page is open. */
export function useLiveMatch(): LiveMatch | null {
  const [match, setMatch] = useState<LiveMatch | null>(null);
  useEffect(() => {
    let open = true;
    const check = () => {
      if (document.hidden) return;
      fetch('/api/brain/match', { cache: 'no-store' })
        .then((response) => (response.ok ? (response.json() as Promise<LiveMatch>) : null))
        .then((next) => open && setMatch(next))
        .catch(() => open && setMatch(null));
    };
    check();
    const timer = window.setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      open = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return match;
}
