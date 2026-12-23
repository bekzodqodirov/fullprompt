'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AttachmentsPanel, type AttachmentItem } from '@/components/attachments-panel';
import { autogrow } from '@/components/composer';
import type { LentaOwner } from '@/modules/wms/lenta/notes';
import { addNoteAction, deleteNoteAction, pinNoteAction, type LentaAnswer, type LentaRefusal } from './actions';

/** One press at a time, and every refusal in words. */
function usePress() {
  const t = useTranslations('batchLenta');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<LentaRefusal | null>(null);
  const words: Record<LentaRefusal, string> = {
    not_found: t('errors.not_found'),
    forbidden: t('errors.forbidden'),
    empty: t('errors.empty'),
    too_long: t('errors.too_long'),
    validation: t('errors.validation'),
    server_behind: t('errors.server_behind'),
    offline: t('errors.offline'),
    unauthenticated: t('errors.unauthenticated'),
  };
  async function press(action: () => Promise<LentaAnswer>): Promise<boolean> {
    setPending(true);
    setError(null);
    try {
      const answer = await action();
      if (!answer.ok) setError(answer.error);
      return answer.ok;
    } catch {
      setError('offline');
      return false;
    } finally {
      setPending(false);
    }
  }
  const refusal = error && (
    <p role="alert" className="text-sm font-semibold text-bad" data-testid="lenta-refusal">
      {words[error]}
    </p>
  );
  return { t, pending, press, refusal };
}

export function NoteComposer({ owner, hint }: { owner: LentaOwner; hint: string }) {
  const { t, pending, press, refusal } = usePress();
  const [body, setBody] = useState('');
  // The same words pressed again after a lost answer are the same note; changed words are a new one.
  const sent = useRef<{ id: string; body: string } | null>(null);

  async function save() {
    if (sent.current?.body !== body) sent.current = { id: crypto.randomUUID(), body };
    const { id } = sent.current;
    if (await press(() => addNoteAction({ id, owner, body }))) {
      sent.current = null;
      setBody('');
    }
  }

  return (
    <div className="space-y-2" data-testid="lenta-composer">
      <label className="label" htmlFor="lenta-note">
        {t('noteLabel')}
      </label>
      <textarea
        id="lenta-note"
        className="input h-28 max-h-80 resize-none"
        maxLength={4000}
        placeholder={t('notePlaceholder')}
        value={body}
        disabled={pending}
        onChange={(event) => {
          setBody(event.target.value);
          autogrow(event.target);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-primary disabled:opacity-50"
          data-testid="lenta-note-save"
          disabled={pending || !body.trim()}
          onClick={save}
        >
          {t('save')}
        </button>
        <p className="min-w-0 flex-1 text-xs text-ink-500">{hint}</p>
      </div>
      {refusal}
    </div>
  );
}

export function NoteActions({
  owner,
  id,
  pinned,
  deletable,
}: {
  owner: LentaOwner;
  id: string;
  pinned: boolean;
  deletable: boolean;
}) {
  const { t, pending, press, refusal } = usePress();
  const [asking, setAsking] = useState(false);
  return (
    <div className="mt-1 space-y-1">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary btn-sm"
          data-testid="lenta-note-pin"
          disabled={pending}
          onClick={() => press(() => pinNoteAction({ id, owner, pinned: !pinned }))}
        >
          📌 {pinned ? t('unpin') : t('pin')}
        </button>
        {deletable && !asking && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            data-testid="lenta-note-delete"
            disabled={pending}
            onClick={() => setAsking(true)}
          >
            🗑 {t('delete')}
          </button>
        )}
        {deletable && asking && (
          <>
            <button
              type="button"
              className="btn-danger btn-sm"
              data-testid="lenta-note-delete-sure"
              disabled={pending}
              onClick={() => press(() => deleteNoteAction({ id, owner }))}
            >
              {t('deleteSure')}
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => setAsking(false)}>
              {t('cancel')}
            </button>
          </>
        )}
      </div>
      {refusal}
    </div>
  );
}

/** The truck's or the trip's own files: an upload is a line of the history below, so the page is asked again after each. */
export function OwnFiles(props: {
  owner: LentaOwner;
  initial: AttachmentItem[];
  editable: boolean;
  attachable: boolean;
  removableIds: string[];
}) {
  const router = useRouter();
  const { owner, ...panel } = props;
  return (
    <AttachmentsPanel entityType={owner.kind} entityId={owner.id} {...panel} onAdd={() => router.refresh()} onRemove={() => router.refresh()} />
  );
}
