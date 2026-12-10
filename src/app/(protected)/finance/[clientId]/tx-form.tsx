'use client';

import { useActionState, useState } from 'react';
import { useRouter } from 'next/navigation';
import { dealOptionLabel } from '@/modules/wms/deals/cargo-label';
import { latestTxDate } from '@/modules/wms/finance/dates';
import { shownDealChoice } from '@/modules/wms/finance/truck-deal';
import { truckName } from '@/modules/platform/text/truck-name';
import { useTranslations } from 'next-intl';
import { TruckDealSelect, questionValues, type TruckDealQuestion } from '@/components/truck-deal-select';
import { truckDealErrorKey } from '@/components/truck-deal-errors';
import { addTransactionAction, type TxFormState } from '../actions';
import { CompensationForm, type LostChargeOption, type LostReceiptOption } from './compensation-form';

/**
 * Add a charge or a payment to a client's ledger (Phase 2.1). No tariffs —
 * the amount is whatever was negotiated; payments carry a method
 * (cash/card/transfer, owner accepts all three). A REFUND (owner R6a) is
 * money handed back out of a kassa: it asks for the box like a payment does
 * and raises the balance like a charge.
 */
export function TxForm({
  clientId,
  currencies,
  accounts,
  deals,
  today,
  canRefund,
  canPickTill,
  advanceUsd,
  trips,
  lost,
}: {
  clientId: string;
  currencies: string[];
  accounts: { id: string; name: string; currency: string }[];
  /** The client's open deals — offered so a payment can name its job. */
  deals: { id: string; code: string; title: string | null; cargo: string }[];
  today: string;
  /** Handing cash back is the kassa-holders' door (finance.expenses). */
  canRefund: boolean;
  /**
   * May this person name the kassa the money landed in (Q19: its holders)?
   * Nobody else is shown the drawers: their payment is recorded unplaced and
   * the accountant names the box through «Kassaga joylash».
   */
  canPickTill: boolean;
  /**
   * What the client has paid us in ADVANCE, in dollars (0 when he owes). A
   * refund hands back at most this (U04) — shown beside the button so the
   * refusal is never the first time the accountant hears the figure.
   */
  advanceUsd: number;
  /**
   * The trucks a CHARGE may name (0104): the client's own ride trucks (never
   * an internal leg) plus a truck its cargo is loading on now — already
   * ordered by the page: cross-border first, unpriced first within each,
   * then newest. A price that names a truck covers that truck's prixods; one
   * that names neither a truck nor a deal covers nothing (said below).
   */
  trips: {
    batchId: string;
    code: string;
    /** The truck's plate — the option reads «TAS-012 [01A123BC]», the value stays the id (2026-12-10). */
    plate: string | null;
    unpriced: boolean;
    crossesBorder: boolean;
    /**
     * Which deal a charge on this truck is written to (Q8 «c»), from the
     * price door's own read: the one deal derived and said, or — two or more
     * of the client's deals aboard — the question, required. `key` is posted
     * back, so the door refuses an answer to a question the cargo no longer
     * asks.
     */
    deal: { key: string; sole: { id: string; code: string } | null; question: TruckDealQuestion | null };
  }[];
  /**
   * The lost-cargo door's data (0105) — loaded by the page only for the kassa
   * holders (`canRefund`), who alone may write a compensation.
   */
  lost?: { receipts: LostReceiptOption[]; charges: LostChargeOption[]; truncated: boolean };
}) {
  const t = useTranslations('finance');
  const tc = useTranslations('common');
  const [type, setType] = useState<'payment' | 'charge' | 'refund' | 'compensation'>('payment');
  const router = useRouter();
  const [batchId, setBatchId] = useState('');
  const [dealId, setDealId] = useState('');
  // The truck's deal, chosen under the question it was chosen for.
  const [choice, setChoice] = useState<{ deal: string; seen: string } | null>(null);
  const picked = trips.find((trip) => trip.batchId === batchId);
  // A CHARGE naming a truck takes its deal from that truck's cargo — derived,
  // or chosen between the client's deals aboard; the ledger's own deal list
  // stays for payments and for a price with no truck.
  const truckDeal = type === 'charge' && picked ? picked.deal : null;
  const shown = truckDeal?.question ? shownDealChoice(choice, truckDeal.key, questionValues(truckDeal.question)) : '';
  // China cargo priced on a local leg covers nothing of the road (Q1).
  const localLeg = Boolean(picked && !picked.crossesBorder && trips.some((trip) => trip.crossesBorder));
  const [state, formAction, pending] = useActionState<TxFormState, FormData>(async (prev, formData) => {
    const result = await addTransactionAction(prev, formData);
    // The cargo's deals moved since the page was drawn: redraw the question,
    // never answer it for the person.
    if (result.error === 'deals_changed') {
      setChoice(null);
      router.refresh();
    }
    return result;
  }, {});
  // The truck and the job are CONTROLLED (they drive the local-leg and
  // deal hints), so React's reset after a saved form does not reach them:
  // the next payment silently carried the last one's deal (review). Cleared
  // on each new success, during render — the answer object is the event.
  const [answered, setAnswered] = useState(state);
  if (state !== answered) {
    setAnswered(state);
    if (state.ok) {
      setBatchId('');
      setDealId('');
      setChoice(null);
    }
  }

  const toggles = (
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className={`min-h-11 rounded-lg border-2 font-bold ${type === 'payment' ? 'border-green-600 bg-good/10 text-good' : 'border-line text-ink-500'}`}
          onClick={() => setType('payment')}
        >
          ➕ {t('payment')}
        </button>
        <button
          type="button"
          className={`min-h-11 rounded-lg border-2 font-bold ${type === 'charge' ? 'border-red-600 bg-bad/10 text-bad' : 'border-line text-ink-500'}`}
          onClick={() => setType('charge')}
        >
          🧾 {t('charge')}
        </button>
        {canRefund && (
          <button
            type="button"
            data-testid="tx-type-refund"
            className={`col-span-2 min-h-11 rounded-lg border-2 text-sm font-bold ${type === 'refund' ? 'border-amber-600 bg-warn/10 text-warn' : 'border-line text-ink-500'}`}
            onClick={() => setType('refund')}
          >
            ↩️ {t('refund')}
            <span className="ml-1 font-mono text-xs font-normal" data-testid="tx-refund-advance">
              · {t('advanceNow', { amount: advanceUsd.toFixed(2) })}
            </span>
          </button>
        )}
        {/* Money for LOST cargo (0105) — the refund's other half, the same
            holders. Its own door: it names a prixod and lowers prices. */}
        {canRefund && lost && (
          <button
            type="button"
            data-testid="tx-type-compensation"
            className={`col-span-2 min-h-11 rounded-lg border-2 text-sm font-bold ${type === 'compensation' ? 'border-green-600 bg-good/10 text-good' : 'border-line text-ink-500'}`}
            onClick={() => setType('compensation')}
          >
            🤝 {t('lostCargoDoor')}
          </button>
        )}
      </div>
  );

  if (type === 'compensation' && canRefund && lost) {
    return (
      <div className="card space-y-2">
        {toggles}
        <CompensationForm
          clientId={clientId}
          currencies={currencies}
          today={today}
          receipts={lost.receipts}
          charges={lost.charges}
          truncated={lost.truncated}
        />
      </div>
    );
  }

  return (
    <form action={formAction} className="card space-y-2">
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="type" value={type} />
      {toggles}
      <div className="flex gap-2">
        <input
          name="amount"
          aria-label={t('amount')}
          className="input flex-1"
          inputMode="decimal"
          placeholder={t('amount')}
          required
        />
        <select name="currency" aria-label={t('currency')} className="input !w-28 shrink-0">
          {currencies.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <div className="flex gap-2">
        {type !== 'charge' && (
          <select name="method" aria-label={t('method')} className="input flex-1">
            <option value="cash">💵 {t('methodCash')}</option>
            <option value="card">💳 {t('methodCard')}</option>
            <option value="transfer">🏦 {t('methodTransfer')}</option>
          </select>
        )}
        <input
          name="txDate"
          aria-label={t('date')}
          type="date"
          className="input flex-1"
          defaultValue={today}
          max={latestTxDate()}
          required
        />
      </div>
      {/* Required for a NEW payment by a kassa holder (audit A2): one saved
          with no kassa left the Balans short by its amount for good. Rows
          from before cash boxes existed keep their empty column — the action
          refuses, history stays. Anybody else (the VED, Q19) is not shown the
          drawers at all, and says where the money went instead. */}
      {canPickTill && type !== 'charge' && (
        <select
          name="accountId"
          aria-label={t('account')}
          className="input"
          defaultValue=""
          required
        >
          <option value="">— {type === 'refund' ? t('refundAccount') : t('account')}</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.currency})
            </option>
          ))}
        </select>
      )}
      {!canPickTill && type === 'payment' && (
        <p className="text-xs text-ink-500" data-testid="tx-no-till">
          {t('paymentNoTill')}
        </p>
      )}
      {/* Which JOB the money answers. Optional — plenty of money arrives with
          no deal behind it — but for a DEFERRED deal this select is the whole
          mechanism: the handover gate nets a deferral's charges against the
          payments that name it, and a payment that names nothing pays the
          deferral off on paper while the gate goes on excusing other debt. */}
      {type === 'charge' && trips.length > 0 && (
        <select
          name="batchId"
          aria-label={t('txTruck')}
          className="input"
          value={batchId}
          onChange={(event) => {
            setBatchId(event.target.value);
            // A deal picked for another truck (or for no truck) must never
            // ride along silently onto this one.
            setDealId('');
            setChoice(null);
          }}
          data-testid="tx-truck"
        >
          <option value="">— {t('txTruck')}</option>
          {trips.map((trip) => (
            <option key={trip.batchId} value={trip.batchId}>
              {truckName(trip.code, trip.plate)}
              {trip.unpriced ? ` · ${t('txTruckUnpriced')}` : ''}
            </option>
          ))}
        </select>
      )}
      {type === 'charge' && !batchId && !dealId && (
        <p className="text-xs text-warn" data-testid="tx-card-only">
          {t('txCardOnlyHint')}
        </p>
      )}
      {type === 'charge' && localLeg && (
        <p className="text-xs text-warn" data-testid="tx-local-leg">
          {t('txLocalLegHint')}
        </p>
      )}
      {truckDeal && <input type="hidden" name="dealsSeen" value={truckDeal.key} />}
      {truckDeal?.question && (
        <TruckDealSelect
          question={truckDeal.question}
          value={shown}
          stale={choice !== null && shown === ''}
          onChange={(value) => setChoice(value ? { deal: value, seen: truckDeal.key } : null)}
        />
      )}
      {truckDeal?.sole && (
        <p className="text-xs text-ink-500" data-testid="tx-truck-deal">
          → {t('priceAlsoToDeal', { code: truckDeal.sole.code })}
        </p>
      )}
      {!truckDeal && deals.length > 0 && (
        <select
          name="dealId"
          aria-label={t('forDeal')}
          className="input"
          value={dealId}
          onChange={(event) => setDealId(event.target.value)}
          data-testid="tx-deal"
        >
          <option value="">— {t('forDeal')}</option>
          {deals.map((deal) => (
            <option key={deal.id} value={deal.id}>
              {dealOptionLabel(deal)}
            </option>
          ))}
        </select>
      )}
      <input name="note" className="input" placeholder={t('note')} maxLength={2000} />
      {state.error && (
        <p role="alert" className="text-sm font-semibold text-bad">
          {state.error === 'no_till_currency'
            ? t('noTillCurrency')
            : state.error === 'fx_missing'
            ? t('fxMissing')
            : state.error === 'account_currency_mismatch'
              ? t('accountCurrencyMismatch')
              : state.error === 'account_required'
                ? t('accountRequired')
                : state.error === 'refund_on_batch'
                  ? t('refundOnBatch')
                  : state.error === 'future_date'
                    ? t('futureDate')
                    : state.error === 'amount_too_large'
                      ? tc('amountTooLarge')
                      : state.error === 'refund_exceeds_advance'
                        ? t('refundExceedsAdvance')
                        : state.error === 'forbidden'
                          ? tc('forbidden')
                          : state.error === 'client_not_aboard'
                            ? t('clientNotAboard')
                            : state.error === 'internal_batch'
                              ? t('internalBatchRefused')
                              : truckDealErrorKey(state.error)
                                ? t(truckDealErrorKey(state.error)!)
                                : tc('error')}
        </p>
      )}
      <button type="submit" disabled={pending} className="btn-primary w-full disabled:opacity-60">
        {pending ? '…' : state.ok ? `✅ ${tc('saved')}` : tc('save')}
      </button>
    </form>
  );
}
