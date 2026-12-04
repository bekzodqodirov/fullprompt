'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { dealOptionLabel } from '@/modules/wms/deals/cargo-label';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { linkReceiptAction } from '../../bitimlar/actions';

/**
 * Which job this cargo belongs to, seen and corrected FROM THE CARGO.
 *
 * Until now the link only ever existed on the deal's side: the receiving
 * wizard offered a deal, and the deal card offered the client's *unlinked*
 * receipts. That left the commonest mistake with no way back — a receipt
 * attached to the wrong job disappeared from the deal card's picker (it is no
 * longer unlinked) and the receipt card said nothing about a deal at all, so
 * the owner could see the error and not undo it.
 *
 * The picker offers the client's OPEN deals plus, always, the one this receipt
 * is on even when that deal has since been won or lost — otherwise correcting
 * a mistake would first hide what the mistake was. The empty option detaches.
 *
 * Gated on the deal-write list, the same one the action enforces: this is
 * re-filing a job's cargo, which is the sales/VED power, not a warehouse one.
 */
export function DealLink({
  receiptId,
  current,
  options,
  hasCompensation = false,
  newDealHref = null,
  foreign = null,
  voided = false,
  detachable = true,
  calcLine = null,
  hisob = null,
}: {
  /**
   * «Bitimsiz / hisobsiz yuk» (0153, docs/TAX-REFUND-BITIMSIZ.md §J8): the prixod's
   * state in words — an own deal priced by nothing a calculation wrote (⚠️), one the
   * VED is on (⏳), or a deal-less prixod whose client has a calculation on another
   * card (🔗 attach it there). No figure, so it is drawn for the VED too (law 4).
   * Null = nothing to say (`ok`, a plain deal-less prixod — its value line already
   * says «no deal» — or a server one migration behind).
   */
  calcLine?: {
    state: 'no_deal' | 'no_calc' | 'in_calc';
    typed: boolean;
    elsewhere: { kind: 'deal' | 'lead'; label: string; done: boolean; href: string | null } | null;
  } | null;
  /**
   * «🧮 Hisoblatishga yuborish» — the send page (§J9), drawn only where the page's own
   * door (`mayHisoblatish`) admits this reader, a calculation is the answer and 0153
   * landed; with one muted line saying what the press will do with the deal.
   */
  hisob?: { href: string; hint: 'new' | 'pick' | 'own' | 'shell' } | null;
  /**
   * May this reader take the prixod off a deal (`mayRefileReceipt` with a
   * `null` target)? False for a seller drawn the cell only to file a prixod
   * that is not his onto a deal HE owns (2026-11-18): the empty option is then
   * a disabled «choose a deal of yours» — never «Uzish» — and «Saqlash» waits
   * for a deal, a foreign one standing or not (the fixes' review, RR-3/T2).
   */
  detachable?: boolean;
  /** The prixod is voided: said in the block's own first line (the button that opens it outlives the prixod). */
  voided?: boolean;
  /**
   * The prixod still carries a deal of ANOTHER client (a client correction
   * leaves `deal_id` on the old client's job). It is no deal of this
   * prixod's — the seller's message said «no deal» — so the block must not
   * print it as linked: it is named in one muted line under the control
   * row, and while it stands «Saqlash» is drawn whatever the select holds —
   * a deal of this client replaces it, the empty option takes the prixod
   * off it, and a new deal replaces it too.
   */
  foreign?: { code: string } | null;
  receiptId: string;
  current: { id: string; code: string } | null;
  options: { id: string; code: string; title: string | null; cargo: string }[];
  /** 0105: a live compensation names this prixod — it follows the cargo. */
  hasCompensation?: boolean;
  /**
   * «+ Yangi bitim ochish» (0146): the deal form with this prixod's client
   * preset AND this prixod riding along, so the new deal is born with the
   * cargo on it. Null for a reader who may not open a deal (the VED), and
   * for a prixod that already has one.
   */
  newDealHref?: string | null;
}) {
  const t = useTranslations('receipts');
  const td = useTranslations('deals');
  const tc = useTranslations('common');
  const tb = useTranslations('bitimsiz');
  const router = useRouter();
  const [dealId, setDealId] = useState(current?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Arrived from the new-deal form (`?bitim=1`): a server action's redirect
  // cannot carry `#bitim`, so the block brings itself into view and wears
  // the same frame the anchor gives it. Done on the element, not through
  // state: it is the page's scroll being synchronised, not something to render.
  const block = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('bitim') !== '1') return;
    const el = block.current;
    if (!el) return;
    el.classList.add('outline', 'outline-2', 'outline-offset-4', 'outline-brand-500');
    el.scrollIntoView({ block: 'start' });
  }, []);

  // One cell of the card's «ties» (docs/PRIXOD-KARTA.md §7.1) — the anatomy
  // all four share: a small label, ONE line saying what it is tied to now,
  // one row to change it. «Saqlash» is drawn only once the answer differs
  // (#422): four always-drawn primary buttons in one card were four things
  // asking to be pressed.
  return (
    // `id` = RECEIPT_DEAL_ANCHOR: the seller's «🔗 Bitim biriktirish» button
    // (Telegram, «Prixod keldi») opens the card HERE, not at the top of a
    // long page; the scroll margin clears the sticky app bar and the frame
    // says which cell was meant. An OUTLINE with an offset, not a ring: the
    // cell has no card of its own since the «ties» card, and a ring would
    // sit on its letters. An outline takes no room, so nothing moves.
    <div
      ref={block}
      id="bitim"
      data-testid="receipt-deal-block"
      className="scroll-mt-20 space-y-1.5 rounded-sm target:outline target:outline-2 target:outline-offset-4 target:outline-brand-500"
    >
      <p className="section-title">{t('deal')}</p>
      <p className="text-sm [overflow-wrap:anywhere]">
        {current ? (
          <Link
            href={`/bitimlar/${current.id}`}
            className="font-mono font-bold text-brand-700 underline"
          >
            {current.code}
          </Link>
        ) : (
          <span className="text-ink-500">{t('dealNone')}</span>
        )}
      </p>
      {voided && (
        <p className="text-sm font-semibold text-bad" data-testid="receipt-deal-voided">
          {t('dealVoided')}
        </p>
      )}
      <div className="flex gap-2">
        <select
          value={dealId}
          onChange={(event) => setDealId(event.target.value)}
          aria-label={t('deal')}
          data-testid="receipt-deal-pick"
          className="input-sm min-w-0 flex-1"
        >
          {detachable ? (
            <option value="">— {td('unlink')}</option>
          ) : (
            <option value="" disabled data-testid="receipt-deal-pick-own">
              {t('dealPickOwn')}
            </option>
          )}
          {options.map((deal) => (
            <option key={deal.id} value={deal.id}>
              {dealOptionLabel(deal)}
            </option>
          ))}
        </select>
        {/* …or while a deal of ANOTHER client still stands on the prixod: then
            «current» is null and the select opens on its empty option, so
            «differs» alone would never draw the button for it — and the one
            answer that needs no deal at all, «take it off that job», had no
            door anywhere (the deal card only attaches). The press sends what
            the select holds; empty detaches. */}
        {(dealId !== (current?.id ?? '') || foreign !== null) && (detachable || dealId !== '') && (
          <button
            type="button"
            disabled={pending}
            data-testid="receipt-deal-save"
            className="btn-primary btn-sm shrink-0 disabled:opacity-50"
            onClick={() =>
              startTransition(async () => {
                const result = await linkReceiptAction(receiptId, dealId || null);
                setError(result.ok ? null : (result.error ?? 'error'));
                if (result.ok) router.refresh();
              })
            }
          >
            {pending ? tc('loading') : tc('save')}
          </button>
        )}
      </div>
      {/* Under the control row, with the cell's other sentences: between the
          value line and the select it pushed «Bitim»'s select below «Zavod
          reysi»'s on a VED's desktop card — the very gap the ties' one
          anatomy closed (docs/PRIXOD-KARTA.md §7.1). The sentence offers only
          what this reader is offered: no «open a new one» without the link. */}
      {foreign && (
        <p className="text-xs text-ink-500 [overflow-wrap:anywhere]" data-testid="receipt-deal-foreign">
          {t(!detachable ? 'dealForeignOwnOnly' : newDealHref ? 'dealForeign' : 'dealForeignPick', { code: foreign.code })}
        </p>
      )}
      {/* The state line (0153) — under the control row and its foreign sentence,
          before the doors that answer it («+ Yangi bitim», «🧮»). A deal-less
          prixod with no calculation anywhere has nothing to add: its value line
          already says «no deal», and «🧮» follows. */}
      {calcLine && (calcLine.state !== 'no_deal' || calcLine.elsewhere) && (
        <div className="space-y-0.5 [overflow-wrap:anywhere]" data-testid="receipt-deal-state">
          <CalcStateLine line={calcLine} tb={tb} />
        </div>
      )}
      {newDealHref && (
        <Link href={newDealHref} className="inline-block text-sm font-semibold text-brand-700 underline" data-testid="receipt-deal-new">
          + {t('dealNew')}
        </Link>
      )}
      {hisob && (
        <div className="space-y-0.5">
          <Link href={hisob.href} className="btn-secondary btn-sm" data-testid="receipt-deal-hisoblat">
            {tb('hisob')}
          </Link>
          <p className="text-xs text-ink-500">
            {tb(
              hisob.hint === 'new'
                ? 'hisobHintNew'
                : hisob.hint === 'pick'
                  ? 'hisobHintPick'
                  : hisob.hint === 'shell'
                    ? 'hisobHintShell'
                    : 'hisobHintOwn',
            )}
          </p>
        </div>
      )}
      {/* Said BEFORE the press (0105): re-filing the cargo re-files the money
          paid back for its lost cartons with it (`followCompensationDealTx`). */}
      {hasCompensation && (
        <p className="text-xs text-warn" data-testid="receipt-deal-compensation">
          {t('dealLinkCompensation')}
        </p>
      )}
      {error && (
        <p className="text-sm font-semibold text-bad" data-testid="receipt-deal-error">
          {error === 'upsale_paid'
            ? t('dealLinkUpsalePaid')
            : error === 'not_your_cargo'
              ? t('dealLinkNotYours')
              : tc('error')}
        </p>
      )}
    </div>
  );
}

/**
 * The state line's words (0153): the sentence, then the card it is about as a link
 * where the reader may open it.
 */
function CalcStateLine({
  line,
  tb,
}: {
  line: NonNullable<Parameters<typeof DealLink>[0]['calcLine']>;
  tb: ReturnType<typeof useTranslations<'bitimsiz'>>;
}) {
  const ew = line.elsewhere;
  if (line.state === 'no_deal') {
    if (!ew) return null;
    const words =
      ew.kind === 'deal'
        ? ew.done
          ? tb('elsewhereDealDone')
          : tb('elsewhereDealOpen')
        : ew.done
          ? tb('elsewhereLeadDone')
          : tb('elsewhereLeadOpen');
    return (
      <p className="text-sm text-ink-700">
        {words}{' '}
        {ew.href ? (
          <Link
            href={ew.href}
            className={
              // A deal's CODE is drawn as a code; a lead's NAME is a person's or a company's.
              ew.kind === 'deal' ? 'font-mono font-bold text-brand-700 underline' : 'font-semibold text-brand-700 underline'
            }
          >
            {ew.label}
          </Link>
        ) : (
          <span className="font-semibold">{ew.label}</span>
        )}
      </p>
    );
  }
  return (
    <>
      <p className={`text-sm font-semibold ${line.state === 'no_calc' ? 'text-warn' : 'text-ink-500'}`}>
        {line.state === 'in_calc' ? tb('cardInCalc') : line.typed ? tb('cardNoCalcTyped') : tb('cardNoCalcNone')}
      </p>
      {line.state === 'no_calc' && ew?.kind === 'deal' && (
        // A sibling deal's calculation is a different sale (§J7): said, never counted as ok.
        <p className="text-xs text-ink-500">{tb('elsewhereSibling', { code: ew.label })}</p>
      )}
    </>
  );
}
