'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { LightboxImg } from '@/components/lightbox-img';
import { uploadAttachmentFile } from '@/components/upload-attachment';
import { setGoodPhotoAction } from './composition-actions';

/** One tarkib good's own picture, optional (docs/FURA-INVOYSI.md): shown to every reader, set by the tarkib's writer. */
export function GoodPhoto({
  lotId,
  name,
  photoId,
  canWrite,
}: {
  lotId: string;
  name: string;
  photoId: string | null;
  canWrite: boolean;
}) {
  const t = useTranslations('tarkib');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function put(file: File | null) {
    setBusy(true);
    setFailed(false);
    try {
      let attachmentId: string | null = null;
      if (file) {
        const sent = await uploadAttachmentFile(file, 'lot_good', lotId);
        if (!sent.ok) {
          setFailed(true);
          return;
        }
        attachmentId = sent.item.id;
      }
      if (!(await setGoodPhotoAction({ lotId, name, attachmentId })).ok) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (!photoId && !canWrite) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 align-middle">
      {photoId && (
        <LightboxImg
          attachmentId={photoId}
          alt={name}
          testId="good-photo"
          className="h-12 w-12 rounded-lg object-cover"
          onDelete={canWrite && !busy ? () => void put(null) : undefined}
        />
      )}
      {canWrite && !photoId && (
        <label className="btn-secondary btn-sm cursor-pointer" title={t('goodPhoto')}>
          {busy ? '⏳' : '📷'} {t('addPhoto')}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={busy}
            data-testid="good-photo-input"
            onChange={async (e) => {
              const input = e.target;
              const file = input.files?.[0];
              if (file) await put(file);
              input.value = '';
            }}
          />
        </label>
      )}
      {failed && <span className="text-sm font-semibold text-bad">⚠ {t('photoFailed')}</span>}
    </span>
  );
}
