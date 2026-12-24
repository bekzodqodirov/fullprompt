import { and, eq } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentConcessions, agentDrafts } from '@/modules/platform/db/schema';
import { writeAudit } from '@/modules/platform/audit/service';
import { logger } from '@/modules/platform/logger';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { mayApproveBelowFloor } from '../calc/upsale-scope';
import { personPriceOnRequest, vedFloorOf } from './calc-price';
import { dollarsWords, priceLessPercent } from './calc-markup';
import { concessionOfCase, pressedStillStands } from './concession';
import { quoteById, standingQuoteFor, type QuoteRow } from './quotes';
import { cardSightOf } from './speakers';
import type { InboxPressOut } from './inbox-door';

/**
 * The «💸 chegirma» card's buttons (stage 6 P1): [3 %] [5 %] [Yo‘q]. A percent is his 💵 given with one tap — the same
 * draft, the same ✅ and the same send step as a typed figure, off the price the customer was TOLD — and «Yo‘q» is his
 * answer to the question. Typing his own words or his own figure stays the card's «✍️ Javob yozish».
 */

/** Said to whoever pressed, whose sight may stop at client prices: no word here says where the VED's figure stands. */
const SAID: Record<string, string> = {
  not_ready: 'Bu tugma hali ishlamaydi — tizim yangilanmoqda',
  not_found: 'So‘rov topilmadi',
  agent_off: 'AI o‘chiq — mijozga o‘zingiz yozing',
  not_live: 'Bu so‘rov yopilgan',
  moved: 'Mijozga aytilgan narx o‘zgargan — bu karta eskirgan, narxni o‘zingiz yozing',
  decided: 'Chegirma bo‘yicha qaror allaqachon berilgan',
  approval: 'Bu chegirmani berishga ruxsatingiz yetmaydi — hech narsa yuborilmadi, rahbar beradi',
  hidden: 'Bu narxni ko‘rishga ruxsatingiz yo‘q',
};

const said = (code: string): InboxPressOut => ({ toast: SAID[code] ?? 'Bajarilmadi — qayta urinib ko‘ring' });

async function opened(userId: string, caseId: string) {
  if (!isUuidShaped(caseId)) return { ok: false as const, out: said('not_found') };
  const [{ holderActor }, { caseAnswerable }] = await Promise.all([import('./auto-send'), import('./case-answer')]);
  const actor = await holderActor(userId);
  const may = await caseAnswerable(actor, caseId);
  if (!may.ok) return { ok: false as const, out: said(may.code) };
  // The percent is a price decision: the pair's alone. A colleague answers in his own words, and a figure of his waits
  // for the pair's ✅ like any other.
  if (may.as !== 'pair') return { ok: false as const, out: said('not_found') };
  if (cardSightOf(actor.permissions) === 'none') return { ok: false as const, out: said('hidden') };
  const c = await concessionOfCase(caseId);
  if (!c) return { ok: false as const, out: said('not_found') };
  if (c.status === 'given' && (await letGoOfDeadPress(c.id))) c.status = 'asked';
  if (c.status !== 'asked') return { ok: false as const, out: said('decided') };
  return { ok: true as const, actor, may, c };
}

const UNPRESSED = { status: 'asked', givenPct: null, givenUsd: null, newTotalUsd: null, decidedBy: null, decidedAt: null, draftId: null } as const;

/** A percent pressed just before a restart: its case is still open, no message was ever written. The buttons live again. */
async function letGoOfDeadPress(id: string): Promise<boolean> {
  const [row] = await db.select().from(agentConcessions).where(eq(agentConcessions.id, id));
  if (!row || row.via !== 'card' || (await pressedStillStands(row))) return false;
  const freed = await db
    .update(agentConcessions)
    .set(UNPRESSED)
    .where(and(eq(agentConcessions.id, id), eq(agentConcessions.status, 'given')))
    .returning({ id: agentConcessions.id });
  return freed.length > 0;
}

/** The price a card's percent is of: what the customer last heard, while it is the price the card shows. */
async function samePriceNow(q: QuoteRow, now: Date): Promise<QuoteRow | null> {
  const current = await standingQuoteFor({ managerUserId: q.managerUserId, peerId: q.peerId }, now);
  // Repeating the same price opens a new quote row and changes nothing; another sum or another calculation does.
  if (!current || current.kind !== q.kind || current.requestId !== q.requestId || current.toldUsd !== q.toldUsd) return null;
  // A person's own newer price on the card outranks what the chat heard.
  return current.requestId && (await personPriceOnRequest(current.requestId)) ? null : current;
}

export async function givePercent(userId: string, caseId: string, which: 0 | 1, now: Date = new Date()): Promise<InboxPressOut> {
  const o = await opened(userId, caseId);
  if (!o.ok) return o.out;
  const [row] = await db.select().from(agentConcessions).where(eq(agentConcessions.id, o.c.id));
  const asked = row ? await quoteById(row.quoteId) : null;
  const pct = o.c.pcts[which];
  if (!row || !asked || pct === undefined) return said('not_found');
  // The percent is of the price on the card. Another one was told since: this card promises a sum nobody has seen.
  const q = await samePriceNow(asked, now);
  if (!q) return said('moved');
  const chat = { managerUserId: q.managerUserId, peerId: q.peerId };
  const amount = priceLessPercent(BigInt(Math.floor(q.toldUsd)), pct);
  if (amount === null) return said('moved');
  const floor = await vedFloorOf(q.requestId);
  if (floor !== null && Number(amount) < floor && !mayApproveBelowFloor(o.actor)) return said('approval');

  // Two taps, or the pair's two copies: one of them holds the row.
  const [held] = await db
    .update(agentConcessions)
    .set({
      status: 'given',
      givenPct: String(pct),
      givenUsd: (q.toldUsd - Number(amount)).toFixed(2),
      newTotalUsd: amount.toString(),
      decidedBy: userId,
      decidedAt: now,
    })
    .where(and(eq(agentConcessions.id, row.id), eq(agentConcessions.status, 'asked')))
    .returning({ id: agentConcessions.id });
  if (!held) return said('decided');
  const letGo = () =>
    db
      .update(agentConcessions)
      .set(UNPRESSED)
      .where(eq(agentConcessions.id, row.id));

  const { aiPricesOnChain, composeOwnerPriceDraft } = await import('./calc-loop');
  let draftId: string;
  try {
    const made = await composeOwnerPriceDraft({
      ...chat,
      staffId: userId,
      amount: Number(amount),
      section: o.c.section ?? '',
      requestId: q.requestId,
      linkDraftId: q.draftId,
      aiPrices: q.requestId ? await aiPricesOnChain(q.managerUserId, q.peerId, q.requestId) : [],
      concession: { id: row.id, quoteId: q.id },
    });
    if (!made.ok) {
      await letGo();
      return { toast: 'Yuborilmadi', reply: `Chegirma yuborilmadi (${made.code}). Mijozga narxni o‘zingiz yozing.` };
    }
    draftId = made.draftId;
  } catch (err) {
    await letGo();
    throw err;
  }
  const ready = `${pct} %: yangi narx ${dollarsWords(amount)} $`;
  const waits: InboxPressOut = {
    toast: ready,
    reply: `${ready} — xabar tayyor, lekin hali yuborilmadi. Uning kartasidagi ✅ ni bosing.`,
    closeButtons: true,
  };
  const closing = db.transaction(async (tx) => {
    await tx.update(agentConcessions).set({ draftId }).where(eq(agentConcessions.id, row.id));
    const [{ closeActCase }, { closeRoutes }] = await Promise.all([import('./cases'), import('./routes')]);
    await closeActCase(tx, caseId);
    await closeRoutes([caseId], now, { answeredBy: userId }, tx);
    await writeAudit(tx, { actorId: userId }, {
      entityType: 'agent_concession',
      entityId: row.id,
      action: 'update',
      before: { status: 'asked', told: q.toldUsd },
      after: { status: 'given', percent: pct, total: Number(amount), draftId },
    });
  });
  try {
    await closing;
  } catch (err) {
    // The message is written and carries this concession's id, so the row still finds it; his ✅ on its card sends it.
    logger.error({ err, caseId }, '[agent] concession: the case not closed after a percent');
    return waits;
  }
  const sent = await pressSend(o.actor, draftId, userId);
  const { refreshCaseCard } = await import('./case-card');
  await refreshCaseCard(caseId).catch(() => 0);
  return sent ? { toast: `✅ ${ready}`, closeButtons: true } : waits;
}

/** His percent IS the approval: the draft goes by the ✅ door itself, with the words as they stand. */
async function pressSend(actor: Awaited<ReturnType<(typeof import('./auto-send'))['holderActor']>>, draftId: string, userId: string): Promise<boolean> {
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
  if (!d) return false;
  const [{ decideDraft }, { cardDigest }, { cardTextOf, partsOf }] = await Promise.all([import('./decide'), import('./card'), import('./turn')]);
  const out = await decideDraft(actor, draftId, 'send', { digest: cardDigest(cardTextOf(partsOf(d)), Array.isArray(d.actions) ? d.actions : []) }, { actorId: userId });
  return out.ok;
}

/** «Yo‘q» — sticky for this deal: the customer is told by the AI, and asking again changes nothing. */
export async function refuseDiscount(userId: string, caseId: string, now: Date = new Date()): Promise<InboxPressOut> {
  const o = await opened(userId, caseId);
  if (!o.ok) return o.out;
  const [held] = await db
    .update(agentConcessions)
    .set({ status: 'refused', decidedBy: userId, decidedAt: now })
    .where(and(eq(agentConcessions.id, o.c.id), eq(agentConcessions.status, 'asked')))
    .returning({ id: agentConcessions.id });
  if (!held) return said('decided');
  const { storeCaseAnswer } = await import('./case-answer');
  const letGo = () => db.update(agentConcessions).set(UNPRESSED).where(eq(agentConcessions.id, o.c.id));
  let stored: Awaited<ReturnType<typeof storeCaseAnswer>>;
  try {
    stored = await storeCaseAnswer(o.actor, caseId, REFUSAL_ANSWER, null, { actorId: userId }, now);
  } catch (err) {
    await letGo();
    throw err;
  }
  if (!stored.ok) {
    await letGo();
    return said(stored.code);
  }
  await writeAudit(db, { actorId: userId }, {
    entityType: 'agent_concession',
    entityId: o.c.id,
    action: 'update',
    before: { status: 'asked' },
    after: { status: 'refused' },
  });
  return { toast: 'Mijozga chegirma yo‘qligi aytiladi', closeButtons: true };
}

/** What «Yo‘q» answers the question with. No figure: the relayed reply then goes by itself, and the price he heard stands. */
export const REFUSAL_ANSWER = 'Chegirma bera olmaymiz, aytilgan narx o‘zgarmaydi.';
