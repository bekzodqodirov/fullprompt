import { and, eq, sql } from 'drizzle-orm';
import { writeAudit } from '../../platform/audit/service';
import { AUDIT_VIA_AI } from '../../platform/audit/fields';
import { db } from '../../platform/db/client';
import { clients, dealStages, deals, leadStages, leads, type agentDrafts } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { userPermissions } from '../../platform/rbac/authorize';
import { getSetting, readAgentQuoteRules } from '../../platform/settings/service';
import { machineHands } from '../../platform/settings/agent-seat';
import { chainLinksOf } from '../calc/chain';
import { CalcError } from '../calc/service';
import { mayApproveBelowFloor } from '../calc/upsale-scope';
import { recordOffer } from '../calc/workspace';
import { quoteLockedFor } from '../crm/service';
import { readBigCargoSettings, sayBigCargo } from './big-cargo';
import { statedCalcMarks, type CalcPriceMark } from './calc-price';
import { agentFullP2Ready } from './config';
import { siteStillValid, storedEstimatesOf } from './estimate';
import type { StoredEstimate } from './auto-money';
import { machineMayTouch } from './machine-owner';
import { OFFER_REFUSAL_WORDS, OFFER_WORDS, offerLocaleOf, offerSkipped, offerWritten, type OfferLine } from './offer-words';
import type { OutboxPartRow } from './outbox-parts';
import { quoteById, estimateValidUntil, honourQuote, lastWrittenOnCard, markQuote, recordToldQuote, sameTold, settleQuoteCard, standingCustomerQuote, type QuoteCard, type QuoteKind } from './quotes';
import { SITE_TARIFF } from './site-estimate';

/**
 * A told price on its card (stage 4, P2 «Daftar»). Everything here runs in the after-send job, off the words that WENT:
 * a price that was only offered, drafted or rewritten by a person settles nothing. The VED's price keeps its one door
 * (`recordOffer`); the price table's figure is written straight into the card's quote, and only over an empty quote or
 * the machine's own previous one — a person's price, a sealed price and a colleague's card are left alone, in words.
 */

type OutboxRow = OutboxPartRow;
type DraftRow = typeof agentDrafts.$inferSelect;

/** Why a told price stays off the card, in his words. */
export const QUOTE_SKIP_WORDS = {
  locked: 'kartadagi narx muhrlangan',
  person: 'kartadagi narxni odam qo‘ygan',
  sizes: 'kartadagi kub yoki kg mijoz aytganidan boshqacha — odam kiritgan',
  closed: 'karta yopilgan',
  gone: 'karta topilmadi',
  several: 'bir xabarda bir nechta mashina narxi aytilgan',
  noCard: 'mijozning ochiq bitimi yo‘q yoki bir nechta',
  off: 'sozlamada o‘chirilgan',
  avia: 'avia narxi kartaga yozilmaydi — faqat shu yerda ko‘rinadi',
  approval: 'narx VED narxidan past — ruxsat kutilmoqda',
} as const;

/** The estimates the sent words state, one per (road, sum, load). Pure. */
export function statedEstimates(body: string, stored: readonly StoredEstimate[]): StoredEstimate[] {
  const seen = new Set<string>();
  return statedCalcMarks(body, stored).filter((e) => {
    const key = `${e.tool}|${e.total}|${e.kg}|${e.m3}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type CardVerdict = { write: true } | { write: false; skip: string };

/** May the machine put this figure on the card? Pure — asked of the LOCKED row. `mine` = its own last price there. */
export function cardVerdict(
  card: { mayTouch: boolean; open: boolean; amount: number | null; currency: string | null; m3: number | null; kg: number | null },
  mine: { toldUsd: number; m3: number | null; kg: number | null } | null,
  quote: { m3: number | null; kg: number | null },
): CardVerdict {
  if (!card.mayTouch) return { write: false, skip: OFFER_WORDS.foreign };
  if (!card.open) return { write: false, skip: QUOTE_SKIP_WORDS.closed };
  const own = mine !== null && card.currency === 'USD' && card.amount !== null && sameTold(card.amount, mine.toldUsd);
  if (card.amount !== null && !own) return { write: false, skip: QUOTE_SKIP_WORDS.person };
  const theirs = (on: number | null, last: number | null, said: number | null) =>
    on !== null && said !== null && !near(on, said) && !(own && last !== null && near(on, last));
  if (theirs(card.m3, mine?.m3 ?? null, quote.m3) || theirs(card.kg, mine?.kg ?? null, quote.kg)) {
    return { write: false, skip: QUOTE_SKIP_WORDS.sizes };
  }
  return { write: true };
}

/** The card keeps three decimals; the ledger may keep four. */
const near = (a: number, b: number) => Math.abs(a - b) < 0.001;
const numOf = (v: string | null) => (v === null ? null : Number(v));

/**
 * The told figure into the card's quote. The rules and the seal's lock are read on the pool BEFORE the transaction
 * (#714); inside, the card's row is locked ALONE (#1585) and judged as locked, and the price, its History line and the
 * ledger's «written» are one commit — so a retried job finds all of it or none.
 */
export async function writeMachineQuote(
  card: QuoteCard,
  quote: { quoteId: string; toldUsd: number; m3: number | null; kg: number | null },
  opts: { holderId: string },
): Promise<OfferLine> {
  const skip = async (why: string) => {
    await settleQuoteCard(quote.quoteId, { skip: why });
    return offerSkipped(why);
  };
  if ((await quoteLockedFor(card.type, card.id)) !== null) return skip(QUOTE_SKIP_WORDS.locked);
  const stages = card.type === 'lead'
    ? await db.select({ id: leadStages.id, kind: leadStages.kind }).from(leadStages)
    : await db.select({ id: dealStages.id, kind: dealStages.kind }).from(dealStages);
  const seller = card.type === 'deal' ? await dealSeller(card.id) : null;
  const hands = await machineHands(opts.holderId);
  const out = await db.transaction(async (tx): Promise<CardVerdict> => {
    const table = card.type === 'lead' ? leads : deals;
    const [row] = await tx
      .select({
        ownerId: table.ownerId,
        stageId: table.stageId,
        amount: table.quotedAmount,
        currency: table.quotedCurrency,
        m3: table.quotedVolumeM3,
        kg: table.quotedWeightKg,
      })
      .from(table)
      .where(eq(table.id, card.id))
      .for('update');
    if (!row) return { write: false, skip: QUOTE_SKIP_WORDS.gone };
    const before = { quotedAmount: row.amount, quotedCurrency: row.currency, quotedVolumeM3: row.m3, quotedWeightKg: row.kg };
    const verdict = cardVerdict(
      {
        mayTouch:
          card.type === 'lead'
            ? machineMayTouch({ kind: 'lead', ownerId: row.ownerId }, hands)
            : machineMayTouch({ kind: 'deal', ownerId: row.ownerId, clientSellerId: seller }, hands),
        open: stages.find((s) => s.id === row.stageId)?.kind === 'open',
        amount: numOf(row.amount),
        currency: row.currency,
        m3: numOf(row.m3),
        kg: numOf(row.kg),
      },
      await lastWrittenOnCard(tx, card),
      quote,
    );
    if (!verdict.write) return verdict;
    const set = {
      quotedAmount: quote.toldUsd.toFixed(2),
      quotedCurrency: 'USD',
      quotedVolumeM3: quote.m3 === null ? row.m3 : quote.m3.toFixed(3),
      quotedWeightKg: quote.kg === null ? row.kg : quote.kg.toFixed(3),
    };
    const at = new Date();
    if (card.type === 'lead') await tx.update(leads).set({ ...set, updatedAt: at }).where(eq(leads.id, card.id));
    else await tx.update(deals).set({ ...set, quotedAt: at, quotedBy: null, updatedAt: at }).where(eq(deals.id, card.id));
    await writeAudit(tx, { actorId: null }, { entityType: card.type, entityId: card.id, action: 'update', before, after: { ...set, via: AUDIT_VIA_AI } });
    await settleQuoteCard(quote.quoteId, { written: true }, tx);
    return verdict;
  });
  return out.write ? offerWritten(quote.toldUsd, null) : skip(out.skip);
}

export async function dealSeller(dealId: string): Promise<string | null> {
  const [row] = await db.select({ seller: clients.salesManagerId }).from(deals).innerJoin(clients, eq(clients.id, deals.clientId)).where(eq(deals.id, dealId));
  return row?.seller ?? null;
}

/** The chat's card: its lead, else the client's ONE open deal the machine may touch — two or none is no card to guess. */
export async function chatCard(o: Pick<OutboxRow, 'leadId' | 'clientId' | 'managerUserId'>): Promise<QuoteCard | null> {
  if (o.leadId !== null) return { type: 'lead', id: o.leadId };
  if (o.clientId === null) return null;
  const rows = await db
    .select({ id: deals.id, ownerId: deals.ownerId, seller: clients.salesManagerId })
    .from(deals)
    .innerJoin(dealStages, eq(dealStages.id, deals.stageId))
    .innerJoin(clients, eq(clients.id, deals.clientId))
    .where(and(eq(deals.clientId, o.clientId), eq(dealStages.kind, 'open')));
  const hands = await machineHands(o.managerUserId);
  const mine = rows.filter((r) => machineMayTouch({ kind: 'deal', ownerId: r.ownerId, clientSellerId: r.seller }, hands));
  return mine.length === 1 ? { type: 'deal', id: mine[0]!.id } : null;
}

/** The price table's and the flight's figures of this part. His ✏️ words are his own, never the machine's estimate. */
export async function estimateQuotes(o: OutboxRow, d: DraftRow): Promise<string[]> {
  if (d.finalBody !== null) return [];
  const memory = ((d.policy ?? {}) as { memory?: { estimates?: unknown } }).memory;
  const stored = storedEstimatesOf(memory?.estimates);
  const said = stored === null ? [] : statedEstimates(o.body, stored);
  if (said.length === 0) return [];
  const [rules, card] = await Promise.all([readAgentQuoteRules(), chatCard(o)]);
  const trucks = said.filter((e) => e.tool === 'yolkira_estimate');
  const lines: string[] = [];
  for (const e of said) {
    const truck = e.tool === 'yolkira_estimate';
    const row = await note(o, d, {
      kind: truck ? 'table' : 'avia',
      card,
      requestId: null,
      offerId: null,
      toldUsd: e.total,
      rateUsd: e.rate,
      unit: e.unit,
      kg: e.kg,
      m3: e.m3,
      zone: e.zone,
      validUntil: estimateValidUntil(toldAt(o), rules.validDays, truck && siteStillValid(e.day) ? SITE_TARIFF.validThrough : null),
    });
    if (row === null || row.settled) continue;
    if (!truck || !rules.card || card === null || trucks.length > 1) {
      const why = !truck ? 'avia' : !rules.card ? 'off' : card === null ? 'noCard' : 'several';
      await settleQuoteCard(row.id, { skip: QUOTE_SKIP_WORDS[why] });
      // The rule he set and the flight's own rule hold for every reply; only what this chat's card decided is said.
      if (why === 'noCard' || why === 'several') lines.push(OFFER_WORDS.notWritten(QUOTE_SKIP_WORDS[why]));
      continue;
    }
    lines.push((await writeMachineQuote(card, { quoteId: row.id, toldUsd: e.total, m3: e.m3, kg: e.kg }, { holderId: o.managerUserId })).line);
  }
  // One reason said once, however many figures it stopped.
  return [...new Set(lines)];
}

/** A VED price told, in the ledger — written as an offer or not. A big load is signalled here too (P5). */
export async function noteCalcQuote(o: OutboxRow, d: DraftRow, m: CalcPriceMark, out: OfferLine): Promise<void> {
  const req = await requestFacts(m.requestId);
  if (!req) return;
  const chain = await chainIdsOf(m.requestId);
  const before = await standingCustomerQuote({ managerUserId: o.managerUserId, peerId: o.peerId }, chain);
  const row = await note(o, d, {
    kind: 'calc',
    card: req.card,
    requestId: m.requestId,
    offerId: out.offerId,
    toldUsd: m.total,
    ...req.load,
    validUntil: await validUntilOf(m.anchor === 'seal' ? m.anchorId : null, req.completedAt, o),
    chainRequestIds: chain,
  });
  if (row !== null && before !== null && before.id !== row.id) {
    // A kept price said again is still the kept one, or the next question would be answered with the calculation's own.
    if (before.status === 'honoured' && before.requestId === m.requestId && sameTold(before.toldUsd, m.total)) await honourQuote(row.id, m.requestId);
    // P4: this reply apologised for that figure — the ledger says corrected, not merely followed by another.
    const corrects = (d.policy as { calcAnswer?: { corrects?: unknown } } | null)?.calcAnswer?.corrects;
    if (corrects === before.id) await markQuote(before.id, 'corrected');
  }
  if (row !== null && !row.settled) await settleQuoteCard(row.id, out.skip === null ? { written: true } : { skip: out.skip });
  await signalBigJob(o, m.requestId, req).catch((err: unknown) => logger.warn({ err, draftId: d.id }, '[agent] big job signal failed'));
}

/**
 * A lowered TABLE price (stage 6 P1), once it went: no calculation stands behind it, so it takes the place of the
 * told price it lowered — same goods, same day it holds until — and the card's plain amount follows.
 */
async function tableConcessionStep(o: OutboxRow, d: DraftRow, amount: number): Promise<string[]> {
  const lowered = (d.policy as { concession?: { quoteId?: unknown } } | null)?.concession?.quoteId;
  if (typeof lowered !== 'string') return [];
  if (statedCalcMarks(o.body, [{ total: amount }]).length === 0) return [OFFER_WORDS.notWritten(OFFER_WORDS.ownText)];
  const from = await quoteById(lowered);
  if (!from) return [];
  const row = await note(o, d, {
    kind: 'table',
    card: from.card,
    requestId: null,
    offerId: null,
    toldUsd: amount,
    unit: from.unit,
    kg: from.kg,
    m3: from.m3,
    validUntil: from.validUntil,
  });
  if (row === null || row.settled) return [];
  const rules = await readAgentQuoteRules();
  if (from.card === null || !rules.card) {
    await settleQuoteCard(row.id, { skip: QUOTE_SKIP_WORDS[from.card === null ? 'noCard' : 'off'] });
    return [];
  }
  return [(await writeMachineQuote(from.card, { quoteId: row.id, toldUsd: amount, m3: from.m3, kg: from.kg }, { holderId: o.managerUserId })).line];
}

/**
 * His 💵: the figure he typed for this customer, once it went. Written as the job's offer in the machine's hand (no
 * commission is ever paid on it), allowed below the floor when HE may allow it, waiting for an approver when he may not;
 * a job answered without a figure has nothing to offer against, and its card takes the plain amount.
 */
export async function ownerPriceStep(o: OutboxRow, d: DraftRow): Promise<string[]> {
  if (d.kind !== 'price') return [];
  const policy = (d.policy ?? {}) as { priceRequestId?: unknown; pricedBy?: unknown; ownText?: { by?: unknown }; memory?: { sources?: { value?: unknown }[] } };
  const amount = policy.memory?.sources?.[0]?.value;
  const requestId = policy.priceRequestId;
  const by = policy.pricedBy ?? policy.ownText?.by;
  if (typeof requestId !== 'string' && typeof amount === 'number') return tableConcessionStep(o, d, amount);
  if (typeof requestId !== 'string' || typeof amount !== 'number' || typeof by !== 'string') return [];
  // ✏️ may have changed the sum: the ledger holds only what the customer read.
  if (statedCalcMarks(o.body, [{ total: amount }]).length === 0) return [OFFER_WORDS.notWritten(OFFER_WORDS.ownText)];
  const req = await requestFacts(requestId);
  if (!req) return [];
  const version = await newestVersion(requestId);
  const row = await note(o, d, {
    kind: 'owner',
    card: req.card,
    requestId,
    offerId: null,
    toldUsd: amount,
    ...req.load,
    validUntil: await validUntilOf(version, req.completedAt, o),
    chainRequestIds: await chainIdsOf(requestId),
  });
  if (row?.settled) return [];
  const settle = async (out: OfferLine): Promise<string[]> => {
    if (row) await settleQuoteCard(row.id, { ...(out.skip === null ? { written: true as const } : { skip: out.skip }), offerId: out.offerId });
    return [out.line];
  };
  if (!(await agentFullP2Ready())) return settle(offerSkipped(OFFER_WORDS.behind));
  const mayTouch = machineMayTouch(
    req.card.type === 'lead'
      ? { kind: 'lead', ownerId: req.owner }
      : { kind: 'deal', ownerId: req.owner, clientSellerId: await dealSeller(req.card.id) },
    await machineHands(o.managerUserId),
  );
  if (!mayTouch) return settle(offerSkipped(OFFER_WORDS.foreign));
  const before = await offerOfDraft(d.id, requestId);
  if (before) return settle(before.pending ? offerSkipped(QUOTE_SKIP_WORDS.approval, before.id) : offerWritten(amount, before.id));
  try {
    const offer = await recordOffer(
      version !== null ? { versionId: version } : { requestId },
      {
        clientPriceUsd: amount,
        belowFloorReason: 'Rahbar 💵 narxi',
        locale: offerLocaleOf(d.language),
        mayApprove: mayApproveBelowFloor({ permissions: await userPermissions(by) }),
        expect: { entityType: req.card.type, entityId: req.card.id },
        push: false,
        machine: { draftId: d.id, owner: { approvedBy: by } },
      },
      { actorId: o.managerUserId },
    );
    return settle(offer.pending ? offerSkipped(QUOTE_SKIP_WORDS.approval, offer.id) : offerWritten(amount, offer.id));
  } catch (err) {
    if (!(err instanceof CalcError)) throw err;
    if (err.code === 'answer_missing' && row) {
      return [(await writeMachineQuote(req.card, { quoteId: row.id, toldUsd: amount, m3: null, kg: null }, { holderId: o.managerUserId })).line];
    }
    return settle(offerSkipped(OFFER_REFUSAL_WORDS[err.code] ?? OFFER_WORDS.failed));
  }
}

const toldAt = (o: OutboxRow): Date => o.sentAt ?? new Date();

/** One ledger row off this part. `settled` = a run before this one already decided its card. */
async function note(
  o: OutboxRow,
  d: DraftRow,
  q: {
    kind: QuoteKind;
    card: QuoteCard | null;
    requestId: string | null;
    offerId: string | null;
    toldUsd: number;
    rateUsd?: number | null;
    unit?: 'm3' | 'kg' | null;
    kg: number | null;
    m3: number | null;
    zone?: string | null;
    validUntil: Date;
    chainRequestIds?: string[];
  },
): Promise<{ id: string; settled: boolean } | null> {
  const row = await recordToldQuote({
    managerUserId: o.managerUserId,
    peerId: o.peerId,
    draftId: d.id,
    outboxId: o.id,
    rateUsd: null,
    unit: null,
    zone: null,
    originPlace: null,
    toldAt: toldAt(o),
    ...q,
  });
  if (row === null) return null;
  if (row.fresh) return { id: row.id, settled: false };
  const rows = (await db.execute(sql`
    SELECT (card_written OR card_skip IS NOT NULL) AS settled FROM agent_quotes WHERE id = ${row.id}::uuid
  `)) as unknown as { settled: boolean }[];
  return { id: row.id, settled: [...rows][0]?.settled === true };
}

interface RequestFacts {
  card: QuoteCard;
  owner: string | null;
  load: { m3: number | null; kg: number | null };
  completedAt: Date | null;
  ftl: boolean;
}

/** The job's card and load — never one of its amounts (law 4: those are calc-price's alone). */
export async function requestFacts(requestId: string): Promise<RequestFacts | null> {
  const rows = (await db.execute(sql`
    SELECT r.entity_type, r.entity_id::text AS entity_id, r.volume_m3::text AS m3, r.weight_kg::text AS kg, r.completed_at::text AS completed_at,
           coalesce(l.owner_id, d.owner_id)::text AS owner,
           (EXISTS (SELECT 1 FROM lead_ftl f WHERE f.lead_id = l.id) OR EXISTS (SELECT 1 FROM deal_ftl f WHERE f.deal_id = d.id)) AS ftl
      FROM calc_requests r
      LEFT JOIN leads l ON r.entity_type = 'lead' AND l.id = r.entity_id
      LEFT JOIN deals d ON r.entity_type = 'deal' AND d.id = r.entity_id
     WHERE r.id = ${requestId}::uuid
  `)) as unknown as { entity_type: string; entity_id: string; m3: string | null; kg: string | null; completed_at: string | null; owner: string | null; ftl: boolean }[];
  const r = [...rows][0];
  if (!r || (r.entity_type !== 'lead' && r.entity_type !== 'deal')) return null;
  return {
    card: { type: r.entity_type, id: r.entity_id },
    owner: r.owner,
    load: { m3: numOf(r.m3), kg: numOf(r.kg) },
    completedAt: r.completed_at === null ? null : new Date(r.completed_at),
    ftl: r.ftl,
  };
}

async function newestVersion(requestId: string): Promise<string | null> {
  const rows = (await db.execute(sql`
    SELECT id::text AS id FROM calc_versions WHERE request_id = ${requestId}::uuid ORDER BY version_no DESC LIMIT 1
  `)) as unknown as { id: string }[];
  return [...rows][0]?.id ?? null;
}

export async function offerOfDraft(draftId: string, requestId: string): Promise<{ id: string; pending: boolean } | null> {
  const rows = (await db.execute(sql`
    SELECT o.id::text AS id, (o.below_floor AND o.approved_at IS NULL) AS pending
      FROM agent_offers a JOIN calc_offers o ON o.id = a.offer_id
     WHERE a.draft_id = ${draftId}::uuid AND a.request_id = ${requestId}::uuid
     LIMIT 1
  `)) as unknown as { id: string; pending: boolean }[];
  return [...rows][0] ?? null;
}

/** A sealed price holds as long as its seal, an answered one the setting's days from its answer. */
async function validUntilOf(versionId: string | null, completedAt: Date | null, o: OutboxRow): Promise<Date> {
  if (versionId !== null) {
    const rows = (await db.execute(sql`SELECT valid_until::text AS until FROM calc_versions WHERE id = ${versionId}::uuid`)) as unknown as { until: string }[];
    const until = [...rows][0]?.until;
    if (until) return new Date(until);
  }
  return estimateValidUntil(completedAt ?? toldAt(o), Number(await getSetting('quote_valid_days')), null);
}

/** Every request of the job's chain: a corrected calculation's price takes its predecessor's place in the ledger. */
export async function chainIdsOf(requestId: string): Promise<string[]> {
  const ids = (await chainLinksOf(requestId)).map((l) => l.requestId);
  return [...new Set([requestId, ...ids])];
}

/** P5: a job priced for a big load, or marked FTL — the same signal and the same weekly key as the chat's own. */
async function signalBigJob(o: OutboxRow, requestId: string, req: RequestFacts): Promise<void> {
  const settings = await readBigCargoSettings();
  const by = settings.m3 > 0 && req.load.m3 !== null && req.load.m3 >= settings.m3 ? 'size' : req.ftl ? 'words' : null;
  if (by === null) return;
  await sayBigCargo({ managerUserId: o.managerUserId, peerId: o.peerId, leadId: o.leadId, clientId: o.clientId }, { ...req.load, by }, new Date());
}
