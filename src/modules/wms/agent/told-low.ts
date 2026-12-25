import { eq } from 'drizzle-orm';
import { isUuidShaped } from '../../platform/audit/fields';
import { db } from '../../platform/db/client';
import { agentDrafts } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { readAgentQuoteRules } from '../../platform/settings/service';
import { machineHands } from '../../platform/settings/agent-seat';
import { CalcError } from '../calc/service';
import { recordOffer } from '../calc/workspace';
import type { ActExecutor, ActOutcome } from './acts';
import type { CalcPriceMark } from './calc-price';
import { agentFullP2Ready } from './config';
import { chatIdentity, identityLabel } from './context';
import { machineMayTouch } from './machine-owner';
import { OFFER_REFUSAL_WORDS, OFFER_WORDS, offerLocaleOf } from './offer-words';
import { chainIdsOf, dealSeller, offerOfDraft, requestFacts } from './quote-card';
import { honourQuote, quoteById, quoteExpired, standingCustomerQuote, toldLowVerdict, type QuoteRow } from './quotes';
import { sendSignal } from './signals';
import { cardSightFor, type CardSight } from './speakers';

/**
 * The price this customer was told against the recalculated one (stage 4, P4 «Farq»). The VED prices a job again after
 * the AI said its figure: the same sum is nothing to say, a lower one is good news and goes as any price does, and a
 * higher one is either kept (up to the setting's dollars — the company stands by its word, the card carries the told
 * price, the customer hears nothing) or corrected in one apologising reply a person taps. Only a price that came from a
 * calculation is ever compared: a figure of the truck table was an estimate, and was said to be one.
 */

type Chat = { managerUserId: string; peerId: bigint };

/** The offer's written reason — read on the card's offer list beside a price under the calculation's own. */
export const HONOUR_REASON = 'AI aytgan narx saqlandi';

export type ToldComparison = { verdict: 'same' | 'lower' | 'honour' | 'correct'; quote: QuoteRow; mark: CalcPriceMark };

/** The standing told price of this calculation's chain against the price that stands now; null = nothing to compare. */
export async function compareTold(chat: Chat, mark: CalcPriceMark, now: Date): Promise<ToldComparison | null> {
  const quote = await standingCustomerQuote(chat, await chainIdsOf(mark.requestId));
  // A figure a person gave outranks the machine's on the whole chain — its own doors stand down before this one.
  if (!quote || quote.kind !== 'calc' || quoteExpired(quote, now)) return null;
  const { keepUsd } = await readAgentQuoteRules();
  return { verdict: toldLowVerdict({ told: quote.toldUsd, now: mark.total, keepUsd }), quote, mark };
}

/** The correction's instruction: the apology and the new sum, never the old one beside it. */
export const CORRECTION_INSTRUCTION =
  'Hisob qayta qilindi va mijozga avval aytilgan narx o‘zgardi. calc_price vositasini chaqir; qisqa uzr so‘ra, hisob aniqlashtirilganini ayt va yangi narxni yoz. Eski narxni raqam bilan takrorlama, sababini o‘ylab topma.';

type Anchor = { requestId: string; versionId: string | null };

export function anchorOfMark(mark: CalcPriceMark): Anchor {
  return { requestId: mark.requestId, versionId: mark.anchor === 'seal' ? mark.anchorId : null };
}

/**
 * The told price as the offer of the calculation that stands now, in the machine's hand (no commission is paid on it).
 * Under the new floor it is approved in the agent account's name — the dollars it may give away are the setting's.
 * Null = written (or written before); a string = why it was not, in his words.
 */
export async function carryToldPrice(managerUserId: string, quote: QuoteRow, anchor: Anchor): Promise<string | null> {
  if (!(await agentFullP2Ready())) return OFFER_WORDS.behind;
  const req = await requestFacts(anchor.requestId);
  if (!req || quote.draftId === null) return OFFER_WORDS.failed;
  const mayTouch = machineMayTouch(
    req.card.type === 'lead'
      ? { kind: 'lead', ownerId: req.owner }
      : { kind: 'deal', ownerId: req.owner, clientSellerId: await dealSeller(req.card.id) },
    await machineHands(managerUserId),
  );
  if (!mayTouch) return OFFER_WORDS.foreign;
  if (await offerOfDraft(quote.draftId, anchor.requestId)) return null;
  const [draft] = await db.select({ language: agentDrafts.language }).from(agentDrafts).where(eq(agentDrafts.id, quote.draftId));
  try {
    await recordOffer(
      anchor.versionId !== null ? { versionId: anchor.versionId } : { requestId: anchor.requestId },
      {
        clientPriceUsd: quote.toldUsd,
        belowFloorReason: HONOUR_REASON,
        locale: offerLocaleOf(draft?.language ?? null),
        mayApprove: true,
        expect: { entityType: req.card.type, entityId: req.card.id },
        push: false,
        machine: { draftId: quote.draftId, owner: { approvedBy: managerUserId } },
      },
      { actorId: managerUserId },
    );
    return null;
  } catch (err) {
    if (!(err instanceof CalcError)) throw err;
    return OFFER_REFUSAL_WORDS[err.code] ?? OFFER_WORDS.failed;
  }
}

/**
 * The act `honour_quote`: keep the told price on the calculation that stands now. The quote is `honoured` even where
 * the card could not take it (a colleague's card, a sealed discount): the customer's price is kept either way, and the
 * signal says in words what the card lacks.
 */
export const honourQuoteExecutor: ActExecutor = {
  parse(raw) {
    const r = (raw ?? {}) as { quoteId?: unknown; requestId?: unknown; versionId?: unknown };
    const versionId = r.versionId ?? null;
    if (!isUuidShaped(r.quoteId) || !isUuidShaped(r.requestId) || (versionId !== null && !isUuidShaped(versionId))) {
      return { ok: false, refusal: 'bad_input' };
    }
    const args = { quoteId: r.quoteId, requestId: r.requestId, versionId };
    return {
      ok: true,
      act: {
        args,
        idemKey: () => `honour_quote:${args.quoteId}:${args.versionId ?? args.requestId}`,
        async precheck(chat) {
          const quote = await quoteById(args.quoteId);
          const mine = quote !== null && quote.managerUserId === chat.managerUserId && quote.peerId === chat.peerId;
          return mine && (quote.status === 'told' || quote.status === 'honoured') ? { ok: true } : { ok: false, refusal: 'quote_gone' };
        },
        async execute(chat) {
          const quote = await quoteById(args.quoteId);
          if (!quote) return { ok: false, refusal: 'quote_gone' };
          const skip = await carryToldPrice(chat.managerUserId, quote, args);
          await honourQuote(quote.id, args.requestId);
          return { ok: true, result: { toldUsd: quote.toldUsd, written: skip === null, skip } };
        },
      },
    };
  },
};

const dollars = (n: number): string => `${Number(n.toFixed(2)).toLocaleString('en-US').replace(/,/gu, ' ')} $`;

/** What the signal says happened. Pure — both sums are CLIENT prices, so only a reader who may read none is told in words. */
export function toldLowText(
  input: { label: string; told: number; now: number; outcome: 'kept' | 'corrected' | 'asks'; skip?: string | null },
  seesMoney: boolean,
): string {
  const head = `⚖️ Narx farqi — ${input.label}`;
  const sums = seesMoney
    ? `AI mijozga ${dollars(input.told)} aytgan, qayta hisobda ${dollars(input.now)} chiqdi (farq ${dollars(input.now - input.told)}).`
    : 'Qayta hisobda narx AI aytganidan baland chiqdi. Summani rahbar ko‘radi.';
  const done = {
    kept: `Aytilgan narx saqlandi, mijozga hech narsa yozilmadi.${input.skip ? ` ⚠️ Kartaga yozilmadi: ${input.skip}.` : ' Kartaga ham shu narx yozildi.'}`,
    corrected: 'AI uzr so‘rab yangi narxni yozadi — javobi ✅ ni kutadi.',
    asks: 'Aytilgan narxni saqlash AI ga ruxsat etilmagan — mijozga nima deyishni o‘zingiz hal qiling (💵).',
  }[input.outcome];
  return [head, sums, done].join('\n');
}

/** The VED-answered announcement's words where the AI will not simply say the price; null = the ordinary words stand. */
export function toldAnnouncement(c: ToldComparison, sight: CardSight): string | null {
  if (c.verdict === 'lower') return null;
  if (c.verdict === 'same') return '🤖 Narx avval aytilganidek chiqdi — AI mijozga qayta yozmaydi.';
  const sums = sight === 'none' ? '' : ` (aytilgan ${dollars(c.quote.toldUsd)}, qayta hisobda ${dollars(c.mark.total)})`;
  if (c.verdict === 'honour') return `🤖 Farq kichik${sums} — aytilgan narx saqlanadi, mijozga yozilmaydi.`;
  return `🤖 Narx aytilganidan baland chiqdi${sums} — AI uzr so‘rab yangisini tayyorlaydi, u ✅ ni kutadi. O‘zingiz bermoqchi bo‘lsangiz — 💵.`;
}

/** One message per (told price, calculation that moved it) to the supervisor pair. Never fails the job. */
export async function signalToldLow(
  chat: Chat,
  c: ToldComparison,
  outcome: { outcome: 'kept' | 'corrected' | 'asks'; skip?: string | null },
): Promise<void> {
  try {
    const identity = await chatIdentity(chat.managerUserId, chat.peerId);
    const label = identityLabel(identity);
    await sendSignal(
      {
        topic: 'supervisor',
        managerUserId: chat.managerUserId,
        peerId: chat.peerId,
        leadId: identity.leadId,
        clientId: identity.leadId ? null : identity.clientId,
        facts: { told: c.quote.toldUsd, now: c.mark.total, outcome: outcome.outcome },
        dedupeKey: `told_low:${c.quote.id}:${c.mark.anchorId}`,
      },
      async (recipientId) =>
        toldLowText({ label, told: c.quote.toldUsd, now: c.mark.total, ...outcome }, (await cardSightFor(recipientId)) !== 'none'),
    );
  } catch (err) {
    logger.error({ err, quoteId: c.quote.id }, '[agent] told-price signal failed');
  }
}

/** The recalculation came out at the told sum: the card gets it on the new calculation, and nobody is told anything. */
export async function carrySame(chat: Chat, c: ToldComparison): Promise<void> {
  try {
    const skip = await carryToldPrice(chat.managerUserId, c.quote, anchorOfMark(c.mark));
    if (skip) logger.info({ quoteId: c.quote.id, skip }, '[agent] the unchanged price was not carried to the card');
  } catch (err) {
    logger.error({ err, quoteId: c.quote.id }, '[agent] carrying the unchanged price failed');
  }
}

/** Keep the told price (his up-to-$50 rule) and tell the pair what was done. */
export async function honourTold(chat: Chat, c: ToldComparison): Promise<void> {
  const { performAct } = await import('./acts');
  const identity = await chatIdentity(chat.managerUserId, chat.peerId);
  const out: ActOutcome = await performAct(
    'honour_quote',
    { ...chat, clientId: identity.clientId, leadId: identity.leadId, anchorTgMessageId: 0n, burstSeenAt: null, runId: null },
    { quoteId: c.quote.id, ...anchorOfMark(c.mark) },
  );
  if (!out.ok) {
    logger.warn({ quoteId: c.quote.id, refusal: out.refusal, error: out.error }, '[agent] told price not kept');
    return signalToldLow(chat, c, { outcome: 'asks' });
  }
  if (out.status !== 'done') return;
  const skip = typeof out.result.skip === 'string' ? out.result.skip : null;
  await signalToldLow(chat, c, { outcome: 'kept', skip });
}
