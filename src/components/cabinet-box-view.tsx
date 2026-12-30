'use client';

import { useEffect, useRef, useState } from 'react';
import { boxWord, type ClientLabels } from '@/modules/platform/telegram/client-labels';
import { groupDigits } from '@/modules/platform/telegram/format';
import type { buildCartons } from './cabinet-3d/cartons';
import { pictureOf } from './cabinet-3d/base';
import type { CabinetLotView } from './cabinet-app';

/** More cartons than a stack can show; `STACK_MOST` in cartons.ts, which is not imported here because it is the 3D bundle. */
const STACK_MOST = 400;

/**
 * One lot's carton in its real size, and the lot stood on pallets — how big a
 * car to send for it. Offered only for a lot measured carton by carton
 * (`boxCm`).
 */
export function CabinetBoxView({
  lot,
  code,
  t,
  locale,
  initData,
  onClose,
}: {
  lot: CabinetLotView & { boxCm: [number, number, number] };
  code: string;
  t: ClientLabels;
  locale: string | null;
  initData: string;
  onClose: () => void;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const scene = useRef<Awaited<ReturnType<typeof buildCartons>> | null>(null);
  const [mode, setMode] = useState<'one' | 'all'>('one');
  const [failed, setFailed] = useState(false);
  const name = lot.productNameRu?.trim() || lot.productNameZh;
  const stack = lot.total > 1 && lot.total <= STACK_MOST;

  useEffect(() => {
    let gone = false;
    let built: Awaited<ReturnType<typeof buildCartons>> | null = null;
    void (async () => {
      const { buildCartons: build } = await import('./cabinet-3d/cartons');
      const photo = lot.photoCount
        ? await fetch(`/api/cabinet/photo/${lot.lotId}?i=0`, {
            headers: { 'x-telegram-init-data': initData },
          })
            .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
            .then(pictureOf)
            .catch(() => null)
        : null;
      if (gone || !host.current) return;
      built = await build(host.current, {
        label: { code, letter: lot.letter ?? '', route: 'GSR LOGISTICS' },
        n: lot.total,
        cm: lot.boxCm,
        photo,
        units: { cm: t.unitCm, m: t.unitM },
        name,
      });
      if (gone) built.destroy();
      else scene.current = built;
    })().catch((err: unknown) => {
      console.warn('[cabinet-3d]', err);
      if (!gone) setFailed(true);
    });
    return () => {
      gone = true;
      scene.current = null;
      built?.destroy();
    };
  }, [lot, code, name, t, initData]);

  const show = (m: 'one' | 'all') => {
    setMode(m);
    scene.current?.set(m);
  };
  return (
    <div className="cab-map-screen" role="dialog" aria-label={name} data-testid="cab-box-screen">
      <div className="cab-map-bar">
        <b>
          {lot.letter ? `${lot.letter} · ` : ''}
          {name}
        </b>
        <button type="button" className="cab-map-close" aria-label={t.close} onClick={onClose}>
          ✕
        </button>
      </div>
      <div ref={host} className="cab3-boxes">
        {failed && <p className="cab-empty">{t.loadError}</p>}
      </div>
      <div className="cab3-panel">
        {stack && (
          <div className="cab-tabs" role="group">
            <button
              type="button"
              className="cab-tab"
              aria-pressed={mode === 'one'}
              onClick={() => show('one')}
            >
              {t.box3dOne}
            </button>
            <button
              type="button"
              className="cab-tab"
              aria-pressed={mode === 'all'}
              onClick={() => show('all')}
            >
              {t.box3dAll}
            </button>
          </div>
        )}
        <div className="cab-dims">
          {mode === 'one' ? (
            <>
              <b>{lot.boxCm.join(' × ')}</b> {t.unitCm} ·{' '}
              <b>{groupDigits(Math.round(lot.perBoxKg * 10) / 10)}</b> {t.kg}
            </>
          ) : (
            <>
              <b>{groupDigits(lot.total)}</b> {boxWord(lot.total, locale)} ·{' '}
              <b>{groupDigits(lot.weightKg)}</b> {t.kg} · <b>{groupDigits(lot.volumeM3)}</b> {t.m3}
            </>
          )}
        </div>
        <p className="cab-map-note">{mode === 'one' ? t.box3dTurn : t.box3dPallet}</p>
      </div>
    </div>
  );
}
