'use client';

import { useEffect, useState, useTransition } from 'react';
import { markReadingBadAction } from '@/modules/wms/agent/reading-actions';

/**
 * One listener for every «Noto‘g‘ri o‘qidi» in the thread — the bubbles are server markup (telegram-bubble.tsx says
 * why), so the buttons are found by delegation, the share sheet's shape. Draws only a refusal: a mark that landed is
 * drawn by the bubble itself on the revalidated page.
 */
export function ReadingMark({ failed }: { failed: string }) {
  const [refused, setRefused] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const pick = (event.target as HTMLElement | null)?.closest?.('[data-reading-bad]');
      if (!(pick instanceof HTMLElement) || !pick.dataset.readingBad) return;
      event.preventDefault();
      if (pending) return;
      const id = pick.dataset.readingBad;
      setRefused(false);
      start(async () => {
        const result = await markReadingBadAction(id).catch(() => ({ ok: false }));
        if (!result.ok) setRefused(true);
      });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [pending]);
  if (!refused) return null;
  return (
    <p className="text-sm text-bad" role="alert" data-testid="reading-mark-failed">
      {failed}
    </p>
  );
}
