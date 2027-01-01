'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { TRACK_REASON_MIN } from '@/modules/wms/receipts/tax-refund-track-rules';
import type { DepartAnswers, DepartQuestions } from '@/modules/wms/batches/depart-questions-shape';
import { cancelBatchAction, departBatchAction, departQuestionsAction, finishLoadingAction } from '../../plans/actions';
import { DepartQuestionsPanel } from './depart-questions-panel';

/**
 * Finish-loading (deviation summary) + depart controls on the batch card, and
 * the way out for a batch that should never have existed.
 *
 * Cancelling is folded in HERE rather than given its own screen because it is
 * only ever offered in the same moment as the other two — while the batch is
 * still forming or loading. Once the truck leaves, all three disappear
 * together and the card shows the unload controls instead.
 *
 * It is deliberately the quiet one of the three: a text button, behind a
 * reason and a confirm, sitting under the two that do the real work.
 */
export function BatchActions({
  batchId,
  canFinish,
  canDepart,
  canCancel,
  taxRefund = null,
  uninvoiced = null,
}: {
  batchId: string;
  /**
   * The loader at the ORIGIN — `finishLoadingAction`'s own door (scan.load
   * there). It was drawn for everybody who opened a loading truck, and
   * answered «forbidden» to the seller, the accountant and the destination
   * that pressed it (review, phone lens).
   */
  canFinish: boolean;
  canDepart: boolean;
  canCancel: boolean;
  /**
   * «🧾 Tax refund» (0153, his 4a): the tax-refund prixods the card counted on
   * a truck leaving China, and their sentence — appended to the depart
   * confirm and posted back as `taxRefundSeen`. Null where the truck does not
   * leave China.
   */
  taxRefund?: { count: number; line: string | null } | null;
  /**
   * What the card says about the clients' own invoices: not uploaded yet (0155), cargo of one that is not on this
   * truck (0172) — repeated in the plain depart confirm.
   */
  uninvoiced?: string | null;
}) {
  const t = useTranslations('batches');
  const ttr = useTranslations('taxRefundTruck');
  const tc = useTranslations('common');
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  // «Yuklash tugadi» refused over QR-siz lots nobody counted (0112) — named,
  // and the count door's own way past it for the admin and the logist.
  const tcount = useTranslations('countLoad');
  const [qrless, setQrless] = useState<{ lots: string[]; canDrop: boolean } | null>(null);

  // «Jo‘natish» refused over tax-refund cargo that is not agreed (0169, his
  // 6a): which prixods, what they lack, and — for whoever may — the reason box.
  const [held, setHeld] = useState<{ lots: string[]; need: 'agent' | 'papers' | 'ready'; canPass: boolean } | null>(null);
  const [passReason, setPassReason] = useState('');
  // A truck leaving China for abroad: the invoices and the refund papers are asked first (2026-12-26). The answers
  // are kept for the second press, when the tax-refund hold asks a reason.
  const [asked, setAsked] = useState<{ questions: DepartQuestions; again: boolean } | null>(null);
  const [answers, setAnswers] = useState<DepartAnswers | null>(null);

  async function finish(dropQrless = false) {
    if (dropQrless && !window.confirm(tcount('finishDropConfirm'))) return;
    setPending(true);
    setError(null);
    setQrless(null);
    try {
      const res = await finishLoadingAction(batchId, { dropQrless });
      if (res.ok) {
        // The presser hears the road part that did not come too — the
        // Telegram summary goes to everyone else (docs/YOLDAGI-YUK.md §8).
        const roadMissed = res.roadMissed ?? 0;
        setSummary(
          t('finishSummary', { loaded: res.loaded ?? 0, short: res.shortLoaded ?? 0 }) +
            (roadMissed > 0 ? ` · ${t('finishSummaryRoad', { n: roadMissed })}` : '') +
            (res.factoryMissed ? ` · ${t('finishSummaryFactory', { cargo: res.factoryMissed })}` : ''),
        );
        router.refresh();
      } else if (res.error === 'qrless_uncounted') {
        setQrless({ lots: res.lots ?? [], canDrop: res.canDrop === true });
      } else {
        setError(res.error ?? 'error');
      }
    } finally {
      setPending(false);
    }
  }

  /** «Jo‘natish» pressed: the questions when the truck has any, else the plain confirm. */
  async function startDepart() {
    setPending(true);
    setError(null);
    setHeld(null);
    setAnswers(null);
    let questions: DepartQuestions | null = null;
    try {
      questions = await departQuestionsAction(batchId);
    } catch {
      setError('error');
      return;
    } finally {
      setPending(false);
    }
    if (questions) setAsked({ questions, again: false });
    else await depart();
  }

  async function departAnswered(given: DepartAnswers, taxRefundReason?: string) {
    setPending(true);
    setError(null);
    setHeld(null);
    setAnswers(given);
    try {
      const res = await departBatchAction(batchId, { taxRefundReason, answers: given });
      if (res.ok) {
        setAsked(null);
        router.refresh();
      } else if (res.error === 'depart_questions' && res.questions) {
        setAsked({ questions: res.questions, again: true });
      } else {
        setAsked(null);
        if ((res.error === 'tax_refund_not_ready' || res.error === 'prixod_not_ready') && res.held) setHeld(res.held);
        else setError(res.error ?? 'error');
      }
    } catch {
      setError('error');
    } finally {
      setPending(false);
    }
  }

  async function depart(taxRefundReason?: string) {
    // Everyone confirms — a truck departure locks the load (owner's rule).
    // On a truck leaving China the confirm also names its «🧾 Tax refund»
    // prixods (his 4a); when the server counts more than this screen showed,
    // it answers with the fresh sentence and the question is asked AGAIN —
    // a second confirm, never a refusal.
    let asked: { count: number; line: string | null } | null = taxRefund;
    let moved = false;
    for (let round = 0; round < 5; round += 1) {
      const sentence = asked?.line ? `\n\n${moved ? `${ttr('moved')} ` : ''}${asked.line}` : '';
      const missing = uninvoiced ? `\n\n${uninvoiced}` : '';
      if (!window.confirm(`${t('departConfirm')}${sentence}${missing}`)) return;
      setPending(true);
      setError(null);
      setHeld(null);
      try {
        const res = await departBatchAction(batchId, { taxRefundSeen: asked?.count ?? 0, taxRefundReason });
        if (res.ok) {
          router.refresh();
          return;
        }
        if (res.error === 'tax_refund_moved' && res.taxRefund) {
          asked = res.taxRefund;
          moved = true;
          continue;
        }
        if ((res.error === 'tax_refund_not_ready' || res.error === 'prixod_not_ready') && res.held) setHeld(res.held);
        else if (res.error === 'depart_questions' && res.questions) setAsked({ questions: res.questions, again: true });
        else setError(res.error ?? 'error');
        return;
      } finally {
        setPending(false);
      }
    }
  }

  async function cancel() {
    if (!window.confirm(t('cancelConfirm'))) return;
    setPending(true);
    setError(null);
    try {
      const res = await cancelBatchAction(batchId, reason);
      if (res.ok) {
        setAsking(false);
        setReason('');
        router.refresh();
      } else {
        setError(res.error ?? 'error');
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canFinish && (
          <button
            type="button"
            data-testid="finish-loading"
            className="btn-secondary flex-1 whitespace-nowrap px-3 disabled:opacity-50"
            disabled={pending}
            onClick={() => void finish()}
          >
            🏁 {t('finishLoading')}
          </button>
        )}
        {canDepart && (
          <button
            type="button"
            data-testid="depart-batch"
            className="btn-primary flex-1 whitespace-nowrap px-3 disabled:opacity-50"
            disabled={pending || asked !== null}
            onClick={() => void startDepart()}
          >
            🚀 {t('depart')}
          </button>
        )}
      </div>
      {asked && (
        <DepartQuestionsPanel
          key={asked.questions.key}
          batchId={batchId}
          questions={asked.questions}
          again={asked.again}
          pending={pending}
          onAnswer={(given) => void departAnswered(given)}
          onClose={() => setAsked(null)}
        />
      )}
      {canCancel &&
        (asking ? (
          <div className="space-y-2 rounded-lg border border-line p-2">
            <label className="label" htmlFor="cancel-reason">
              {t('cancelReason')}
            </label>
            <input
              id="cancel-reason"
              className="input"
              value={reason}
              maxLength={200}
              placeholder={t('cancelBatchHint')}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="flex gap-2">
              <button
                type="button"
                data-testid="cancel-batch-confirm"
                className="btn-danger flex-1 disabled:opacity-50"
                disabled={pending || reason.trim().length < 3}
                onClick={cancel}
              >
                {t('cancelBatch')}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>
                {tc('cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-testid="cancel-batch"
            className="text-sm text-ink-500 underline"
            onClick={() => setAsking(true)}
          >
            ✖ {t('cancelBatch')}
          </button>
        ))}
      {qrless && (
        <div className="space-y-2 rounded-lg bg-warn/10 p-2" data-testid="finish-qrless">
          <p className="text-sm font-semibold text-warn">
            {tcount('finishQrless', { lots: qrless.lots.join(', ') })}
          </p>
          {qrless.canDrop && (
            <button
              type="button"
              data-testid="finish-drop-qrless"
              className="btn-secondary w-full disabled:opacity-50"
              disabled={pending}
              onClick={() => void finish(true)}
            >
              {tcount('finishDrop')}
            </button>
          )}
        </div>
      )}
      {held && (
        <div className="space-y-2 rounded-lg bg-bad/10 p-2 text-sm" data-testid="depart-tax-refund-held" role="alert">
          <p className="font-semibold text-bad">{held.need === 'ready' ? ttr('heldReady') : held.need === 'agent' ? ttr('heldAgent') : ttr('heldPapers')}</p>
          <p className="[overflow-wrap:anywhere]">{held.lots.join(', ')}</p>
          {held.canPass ? (
            <>
              <Link href={held.need === 'ready' ? '/savollar' : '/tax-refund'} className="inline-block font-semibold text-brand-700 underline">
                {held.need === 'ready' ? ttr('heldReadyOpen') : ttr('heldOpen')}
              </Link>
              <label className="label" htmlFor="tax-refund-pass-reason">
                {ttr('passReason')}
              </label>
              <input
                id="tax-refund-pass-reason"
                className="input"
                value={passReason}
                maxLength={300}
                onChange={(e) => setPassReason(e.target.value)}
              />
              <button
                type="button"
                data-testid="depart-tax-refund-pass"
                className="btn-danger w-full disabled:opacity-50"
                disabled={pending || passReason.trim().length < TRACK_REASON_MIN}
                onClick={() => void (answers ? departAnswered(answers, passReason.trim()) : depart(passReason.trim()))}
              >
                {ttr('pass')}
              </button>
            </>
          ) : (
            <p className="text-ink-700">{held.need === 'ready' ? ttr('heldReadyAsk') : ttr('heldAsk')}</p>
          )}
        </div>
      )}
      {pending && <p className="text-sm">{tc('loading')}</p>}
      {summary && <p className="rounded-lg bg-brand-50 p-2 text-sm font-semibold">{summary}</p>}
      {error && (
        <p className="rounded-lg bg-bad/10 p-2 text-sm font-semibold text-bad">
          {/* A code the bundle does not name — «forbidden» for a viewer who
              presses 🏁 without the scan right — printed «batches.errors.forbidden»
              as text (next-intl answers the key, never an empty string, so the
              old `|| error` never fired; review ui-3). */}
          {t.has(`errors.${error}`)
            ? t(`errors.${error}` as 'errors.batch_not_loading')
            : error === 'forbidden'
              ? tc('forbidden')
              : tc('error')}
        </p>
      )}
    </div>
  );
}
