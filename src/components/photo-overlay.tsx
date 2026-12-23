'use client';

import { useTranslations } from 'next-intl';

/**
 * An opened photo, full screen: a tap anywhere closes it, and «⬇️» under it
 * downloads the ORIGINAL (the owner's 7.2, 2026-12-22 — what is on the screen
 * is the 800 px copy). The link is the button's sibling, never its child: an
 * anchor inside a button is not a control. Both stop the press, because the
 * thumbnail behind may sit in a card that is itself a link and React hands a
 * portal's click to it; the download itself is `DownloadLinks`' listener,
 * which hears the press before either.
 */
export function PhotoOverlay({
  attachmentId,
  alt = '',
  onClose,
}: {
  attachmentId: string;
  alt?: string;
  onClose: () => void;
}) {
  const t = useTranslations('common');
  const original = `/api/attachments/${attachmentId}?variant=original`;
  return (
    <>
      <button
        type="button"
        aria-label="Close"
        className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-4 pb-20"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/api/attachments/${attachmentId}?variant=thumb800`}
          alt={alt}
          className="max-h-full max-w-full rounded-lg"
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.dataset.retried) {
              img.dataset.retried = '1';
              img.src = original;
            }
          }}
        />
      </button>
      <a
        href={original}
        download
        data-testid="photo-download"
        className="btn-secondary fixed bottom-4 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap"
        onClick={(e) => e.stopPropagation()}
      >
        ⬇️ {t('downloadFile')}
      </a>
    </>
  );
}
