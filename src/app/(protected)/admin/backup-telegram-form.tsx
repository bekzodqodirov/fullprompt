'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { chooseBackupPersonAction, sendBackupNowAction, type BackupPressResult } from './backup-actions';

/**
 * Who gets the evening's dump, and «Hozir yuborish». Pressed from a click and
 * never a `<form action>`: a refused save keeps what was chosen (#377).
 *
 * The parent keys it on the stored answer, so a save made anywhere else starts
 * the box over from what is true.
 */
export function BackupTelegramForm({
  stored,
  people,
}: {
  /** A person's id, `off`, or '' — nobody was chosen (or the chosen one may not hold it any more). */
  stored: string;
  people: { id: string; name: string; linked: boolean }[];
}) {
  const t = useTranslations('backup');
  const tc = useTranslations('common');
  const [value, setValue] = useState(stored);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<(BackupPressResult & { did: 'save' | 'send' }) | null>(null);

  const press = (did: 'save' | 'send') =>
    startTransition(async () => {
      const answer = did === 'save' ? await chooseBackupPersonAction(value) : await sendBackupNowAction();
      setResult({ ...answer, did });
    });
  const person = people.find((p) => p.id === stored);

  return (
    <div className="space-y-2">
      <label className="label" htmlFor="backup-person">
        {t('tgWho')}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id="backup-person"
          className="input min-w-0 flex-1 basis-48"
          data-testid="backup-person"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setResult(null);
          }}
        >
          {stored === '' && (
            <option value="" disabled>
              {t('tgPick')}
            </option>
          )}
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.linked ? p.name : `${p.name} — ${t('tgNoChat')}`}
            </option>
          ))}
          <option value="off">{t('tgOff')}</option>
        </select>
        {value !== stored ? (
          <button
            type="button"
            className="btn-primary shrink-0"
            data-testid="backup-person-save"
            disabled={pending || value === ''}
            onClick={() => press('save')}
          >
            {tc('save')}
          </button>
        ) : (
          person?.linked && (
            <button
              type="button"
              className="btn-secondary shrink-0"
              data-testid="backup-send-now"
              disabled={pending}
              onClick={() => press('send')}
            >
              {t('tgNow')}
            </button>
          )
        )}
      </div>
      {result?.ok && result.did === 'send' && (
        <p className="text-sm text-good" data-testid="backup-sent-note" role="status">
          ✓ {t('tgQueued')}
        </p>
      )}
      {result && !result.ok && (
        <p className="text-sm text-bad" data-testid="backup-refused" role="alert">
          {t(
            result.error === 'forbidden'
              ? 'tgForbidden'
              : result.error === 'not_candidate'
                ? 'tgNotCandidate'
                : 'tgFailed',
          )}
        </p>
      )}
    </div>
  );
}
