'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { SPECIAL_KINDS, type Answers, type Question, type SpecialKind } from '@/modules/wms/receipts/question-rules';
import { answerQuestionsAction, markAskedAction, sendBackAction, settleOfferAction, type QuestionActionError } from './question-actions';

/**
 * «Mijozdan so'raladi» — the prixod's four questions on its card (0180,
 * docs/PRIXOD-TARTIBI.md). Whose turn it is stands above the cargo (`turn-lines.tsx`);
 * on a phone the questions themselves come after it — the card's own order,
 * summary → cargo → the rest (docs/PRIXOD-KARTA.md §7).
 *
 * Every answer has three states, and «so'ralmagan» is said in words: until
 * now an unasked tax refund read as «yo'q», which is how cargo left without
 * it. A press saves at once — each question alone — and the goods, being
 * typed, have their own «Saqlash».
 */
export function QuestionsPanel({
  receiptId,
  answers,
  unasked,
  returned,
  mayAnswer,
  mayReturn,
  phones,
  taxLeaving,
  tiedInvoices,
  client,
  asked,
}: {
  receiptId: string;
  answers: Answers;
  unasked: Question[];
  returned: string | null;
  mayAnswer: boolean;
  /** The VED may send it back — drawn only while the turn is past the questions. */
  mayReturn: boolean;
  phones: { tel: string; telegram: string | null }[];
  /** The trucks a «yo'q» after a «ha» would leave without the refund (the old untick's confirmation). */
  taxLeaving: string[];
  /** How many other prixods stand on this one's client invoice. */
  tiedInvoices: number;
  /** What the client himself said or sent, waiting for a colleague (0183); null = nothing of his is read here. */
  /** «Mijozdan so'ralgan»: when, as the page prints it; null = not lately. */
  asked: string | null;
  client: { said: 'ours' | 'client' | null; files: { id: string; name: string }[]; noChat: boolean } | null;
}) {
  const t = useTranslations('savollar');
  const router = useRouter();
  const [pending, start] = useTransition();
  const [refusal, setRefusal] = useState<QuestionActionError | null>(null);
  const [goods, setGoods] = useState(answers.goods ?? '');
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const words: Record<QuestionActionError, string> = {
    not_allowed: t('errors.not_allowed'),
    not_found: t('errors.not_found'),
    server_behind: t('errors.server_behind'),
    too_short: t('errors.too_short'),
    reason: t('errors.reason'),
    not_yet: t('errors.not_yet'),
    validation: t('errors.validation'),
    forbidden: t('errors.forbidden'),
    busy: t('errors.busy'),
  };

  const send = (action: () => ReturnType<typeof answerQuestionsAction>, done?: () => void) => {
    setRefusal(null);
    start(async () => {
      const result = await action();
      if (result.ok) {
        done?.();
        router.refresh();
      } else setRefusal(result.error);
    });
  };
  const answer = (patch: Parameters<typeof answerQuestionsAction>[1]) => send(() => answerQuestionsAction(receiptId, patch));

  const open = new Set(unasked);
  const special = answers.special ?? [];
  const toggleSpecial = (kind: SpecialKind) =>
    answer({ special: special.includes(kind) ? special.filter((one) => one !== kind) : [...special, kind] });
  const specialLabel: Record<SpecialKind, string> = {
    battery: `🔋 ${t('special.battery')}`,
    liquid: `💧 ${t('special.liquid')}`,
    powder: `🧂 ${t('special.powder')}`,
    brand: `®️ ${t('special.brand')}`,
  };

  const heading = (key: Question, label: string) => (
    <p className="font-semibold">
      {label}
      {open.has(key) && (
        <span className="ml-2 font-semibold text-warn" data-testid={`question-unasked-${key}`}>
          ❓ {t('unasked')}
        </span>
      )}
    </p>
  );
  const choice = (on: boolean, label: string, testId: string, press: () => void) => (
    <button
      type="button"
      className={`btn-sm ${on ? 'btn-primary' : 'btn-secondary'}`}
      aria-pressed={on}
      disabled={pending || !mayAnswer}
      data-testid={testId}
      onClick={press}
    >
      {on ? `✓ ${label}` : label}
    </button>
  );

  return (
    <section
      id="savollar"
      className="card scroll-mt-20 space-y-3 !p-3 text-sm max-md:order-1"
      data-testid="receipt-questions"
      data-unasked={unasked.length}
    >
      {returned && (
        <div className="space-y-2" data-testid="receipt-returned">
          <p className="font-semibold text-bad [overflow-wrap:anywhere]">↩️ {returned}</p>
          {mayAnswer && (
            <button type="button" className="btn-primary btn-sm" disabled={pending} data-testid="receipt-fixed" onClick={() => answer({})}>
              {t('fixed')}
            </button>
          )}
        </div>
      )}
      {client?.noChat && (
        <p className="font-semibold text-warn" data-testid="client-no-chat">
          📵 {t('noChat')}
        </p>
      )}
      {mayAnswer && unasked.length > 0 && phones.length > 0 && (
        <p className="flex flex-wrap gap-x-3 gap-y-1">
          {phones.map((phone) => (
            <span key={phone.tel}>
              📞{' '}
              <a href={`tel:${phone.tel}`} className="text-brand-700 underline">
                {phone.tel}
              </a>
              {phone.telegram && (
                <>
                  {' '}
                  <a href={phone.telegram} target="_blank" rel="noreferrer" className="text-brand-700 underline">
                    Telegram
                  </a>
                </>
              )}
            </span>
          ))}
        </p>
      )}

      {mayAnswer && unasked.length > 0 && (
        <p className="flex flex-wrap items-center gap-2">
          {asked && <span data-testid="asked-at">⏳ {t('askedAt', { at: asked })}</span>}
          {!asked && (
            <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="mark-asked" onClick={() => send(() => markAskedAction(receiptId))}>
              ⏳ {t('markAsked')}
            </button>
          )}
        </p>
      )}

      <div className="divide-y divide-line [&>*:first-child]:pt-0 [&>*:last-child]:pb-0 [&>*]:py-3">
        <div className="space-y-1.5">
          {heading('goods', t('goods'))}
          {mayAnswer ? (
            <>
              <textarea
                className="input h-20"
                value={goods}
                maxLength={2000}
                placeholder={t('goodsHint')}
                aria-label={t('goods')}
                data-testid="question-goods"
                onChange={(e) => setGoods(e.target.value)}
              />
              {goods.trim() !== (answers.goods ?? '') && (
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={pending}
                  data-testid="question-goods-save"
                  onClick={() => answer({ goods })}
                >
                  {t('save')}
                </button>
              )}
            </>
          ) : (
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{answers.goods ?? '—'}</p>
          )}
        </div>
        <div className="space-y-1.5">
          {heading('customs', t('customs'))}
          <div className="flex flex-wrap gap-2">
            {choice(answers.customs === 'ours', t('customsOurs'), 'question-customs-ours', () => {
              if (tiedInvoices > 0 && !window.confirm(t('untieConfirm', { n: tiedInvoices }))) return;
              answer({ customs: 'ours' });
            })}
            {choice(answers.customs === 'client', t('customsClient'), 'question-customs-client', () => answer({ customs: 'client' }))}
          </div>
          {client?.said && answers.customs === null && (
            <div className="flex flex-wrap items-center gap-2" data-testid="client-said">
              <span>👤 {client.said === 'ours' ? t('clientSaidOurs') : t('clientSaidClient')}</span>
              {mayAnswer && (
                <button type="button" className="btn-primary btn-sm" disabled={pending} data-testid="client-said-confirm" onClick={() => answer({ customs: client.said })}>
                  ✅ {t('clientConfirm')}
                </button>
              )}
            </div>
          )}
          {client && client.files.length > 0 && (
            <div className="space-y-1.5" data-testid="client-offer">
              <p>
                📄 {t('clientSent')}{' '}
                {client.files.map((file, i) => (
                  <span key={file.id}>
                    {i > 0 && ', '}
                    <a href={`/api/attachments/${file.id}`} download className="text-brand-700 underline [overflow-wrap:anywhere]">
                      {file.name}
                    </a>
                  </span>
                ))}
              </p>
              {mayAnswer && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-primary btn-sm" disabled={pending} data-testid="client-offer-yes" onClick={() => send(() => settleOfferAction(receiptId, true))}>
                    ✅ {t('offerYes')}
                  </button>
                  <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="client-offer-no" onClick={() => send(() => settleOfferAction(receiptId, false))}>
                    ❌ {t('offerNo')}
                  </button>
                </div>
              )}
            </div>
          )}
          {answers.customs === 'client' && (
            <a href="#invoys" className="inline-block text-brand-700 underline">
              📄 {t('invoiceDoor')}
            </a>
          )}
        </div>
        <div className="space-y-1.5">
          {heading('tax', t('tax'))}
          <div className="flex flex-wrap gap-2">
            {choice(answers.tax === 'yes', t('yes'), 'question-tax-yes', () => answer({ tax: 'yes' }))}
            {choice(answers.tax === 'no', t('no'), 'question-tax-no', () => {
              if (answers.tax === 'yes' && taxLeaving.length > 0 && !window.confirm(t('taxConfirm', { trucks: taxLeaving.join(', ') }))) {
                return;
              }
              answer({ tax: 'no' });
            })}
          </div>
        </div>
        <div className="space-y-1.5">
          {heading('special', t('specialTitle'))}
          <div className="flex flex-wrap gap-2">
            {SPECIAL_KINDS.map((kind) => (
              <span key={kind}>
                {choice(special.includes(kind), specialLabel[kind], `question-special-${kind}`, () => toggleSpecial(kind))}
              </span>
            ))}
            {choice(answers.special !== null && special.length === 0, t('specialNone'), 'question-special-none', () =>
              answer({ special: [] }),
            )}
          </div>
        </div>
      </div>

      {mayReturn && !returned && (
        <div className="space-y-2 border-t border-line pt-3">
          {returning ? (
            <>
              <textarea
                className="input h-20"
                value={reason}
                maxLength={500}
                placeholder={t('returnHint')}
                aria-label={t('returnHint')}
                data-testid="receipt-return-reason"
                onChange={(e) => setReason(e.target.value)}
              />
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={pending || reason.trim().length < 3}
                data-testid="receipt-return-send"
                onClick={() => send(() => sendBackAction(receiptId, reason), () => setReturning(false))}
              >
                {t('returnSend')}
              </button>
            </>
          ) : (
            <button type="button" className="btn-secondary btn-sm" data-testid="receipt-return" onClick={() => setReturning(true)}>
              ↩️ {t('return')}
            </button>
          )}
        </div>
      )}
      {refusal && (
        <p role="alert" className="font-semibold text-bad" data-testid="receipt-questions-error">
          {words[refusal]}
        </p>
      )}
    </section>
  );
}
