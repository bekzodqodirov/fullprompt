'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Scanner } from '@/components/scan/scanner';
import { armScanAudio, scanFeedback } from '@/components/scan/feedback';
import type { CounterBox } from '@/modules/wms/issue/counter';
import type { ScannedBox } from '@/modules/wms/issue/counter-state';

/**
 * The camera at the counter — folded away, because cargo is COUNTED out
 * (his «odatda sanab tarqatyabti»). A read carton raises its line's number;
 * the CR- sticker of a crate raises it by everything inside. The numbered
 * cartons are asked of the server only when this opens.
 */
export function CounterScanner({
  warehouseId,
  clientIds,
  keys,
  onBoxes,
}: {
  warehouseId: string;
  clientIds: string;
  /** The lines on the screen: a carton of another line is not this person's cargo here. */
  keys: ReadonlySet<string>;
  /** Everything one read named — a carton, or a crate's whole inside. Answers how many were new. */
  onBoxes: (found: { key: string; box: ScannedBox }[]) => number;
}) {
  const t = useTranslations('issue');
  const [boxes, setBoxes] = useState<CounterBox[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    // A retry starts the same read again, so the refusal leaves with the press.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFailed(false);
    fetch(`/api/issue/list?warehouseId=${warehouseId}&clientIds=${clientIds}&karobka=1`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { boxes: CounterBox[] };
        if (live) setBoxes(data.boxes);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [warehouseId, clientIds, tries]);

  useEffect(() => armScanAudio(), []);

  function read(raw: string) {
    const code = raw.trim().toUpperCase();
    const found = (boxes ?? []).filter(
      (box) => (box.code.toUpperCase() === code || (!box.out && box.crateCode?.toUpperCase() === code)) && keys.has(box.key),
    );
    if (found.length === 0) {
      scanFeedback('bad');
      setNote({ ok: false, text: t('scanForeign', { code }) });
      return;
    }
    const added = onBoxes(found.map((box) => ({ key: box.key, box: { id: box.id, code: box.code, out: box.out } })));
    scanFeedback(added > 0 ? 'ok' : 'dup');
    setNote({ ok: added > 0, text: added > 0 ? t('scanAdded', { code, n: added }) : t('scanRepeated', { code }) });
  }

  if (failed) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-semibold text-bad">{t('listOffline')}</p>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setTries(tries + 1)}>
          🔄 {t('retry')}
        </button>
      </div>
    );
  }
  if (!boxes) return <p className="text-sm text-ink-500">{t('loading')}</p>;
  return (
    <div className="space-y-2">
      <p className="text-xs text-ink-500">{t('scannerHint')}</p>
      <Scanner active onCode={read} />
      {note && (
        <p
          className={`rounded-lg p-2 text-sm font-semibold ${note.ok ? 'bg-good/10 text-good' : 'bg-bad/10 text-bad'}`}
          role="status"
          data-testid="issue-scan-note"
        >
          {note.text}
        </p>
      )}
    </div>
  );
}
