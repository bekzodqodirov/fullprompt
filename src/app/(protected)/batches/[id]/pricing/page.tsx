import { eq, inArray } from 'drizzle-orm';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { currencies, deals } from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import {
  balancesForClients,
  batchCharges,
  batchTripCoverage,
  batchZeroedCharges,
  pricesSeenOf,
  truckDealHeads,
} from '@/modules/wms/finance/service';
import {
  batchCarriageOf,
  batchClientCostBreakdown,
  batchCostEntryCount,
  batchLandedCostByLot,
  carriedUnsplitBills,
  unconvertedCostCount,
  unsplitOnTruck,
  type CarriedUnsplit,
  type ClientCostPart,
  type LotLandedCost,
} from '@/modules/wms/costing/service';
import { costSightFor } from '@/modules/wms/costing/cost-sight';
import { batchLots, dealCandidateRows, type BatchLot } from '@/modules/wms/batches/lots';
import {
  dealCandidatesOf,
  ownDealOf,
  ownZeroedFor,
  pricedHereReading,
  unpricedDealsOf,
  wholeStandingOf,
  zeroedAskedOf,
  zeroedFor,
  type DealCandidates,
  type TruckPriceHere,
} from '@/modules/wms/finance/truck-deal';
import {
  batchTabHref,
  mayOpenBatchCard,
  mayOpenBatchCosts,
  mayOpenBatchPricing,
} from '@/modules/wms/batches/card-door';
import { explainBreakdown } from '@/modules/wms/costing/freight-offer';
import { bandText, clientBandLine, splitLot } from '@/modules/wms/costing/freight-split';
import type { FreightRowView } from '@/modules/wms/costing/freight-types';
import { loadBatchHead } from '@/modules/wms/batches/card-head';
import { isContinuationTrip, tripKind } from '@/modules/wms/reports/dashboard-math';
import { canWriteDeal } from '@/modules/wms/deals/service';
import { pricingChargesOf, pricingSight, pricingView, tripPriced, tripPricedCount } from '@/modules/wms/finance/pricing-view';
import { offTruckPrices, pricedElsewhereFor, type OffTruckPrice } from '@/modules/wms/finance/off-truck';
import { codeIdentity } from '@/modules/wms/labels/code-identity';
import { truckName } from '@/modules/platform/text/truck-name';
import { TRUCKS_SLOT, WithTruckLabels } from '@/components/truck-labels';
import { LightboxImg } from '@/components/lightbox-img';
import { MoveChargeForm } from '@/app/(protected)/finance/move-charge-form';
import { ClientPricing } from './client-pricing';
import type { PricingTableRow } from './pricing-table';
import { upsaleScopeFor } from '@/modules/wms/calc/upsale-scope';
import { concessionLines } from '@/modules/wms/agent/concession-lines';
import { ConcessionLines } from '@/components/concession-line';
import { bothFiguresForDeals } from '@/modules/wms/calc/upsale-service';
import {
  dealSharesOf,
  exactSharesOf,
  expectedForDeals,
  expectedHereFor,
  expectedPartFor,
  type DealShare,
} from '@/modules/wms/finance/deal-price-hint';
import { BatchCard, batchTabMetadata } from '../batch-card';
import {
  priceHistoryForLots,
  pricedRowsForLots,
  similarPicksFor,
  type PickedHistory,
  type PriceHistory,
  type SimilarPickRecord,
} from '@/modules/wms/finance/price-history';
import { calcControlScopeFor, calcRegistrySight } from '@/modules/wms/calc/control-scope';
import { SECTION_LABELS } from '@/modules/wms/calc/labels';
import { logger } from '@/modules/platform/logger';
import { dealCalcSheets, type CalcAnswer, type CalcSheet as CalcSheetData } from '@/modules/wms/calc/sheet';
import { CalcAnswers, CalcSheet } from '@/components/calc-sheet';
import { PriceHistoryBody } from '@/components/price-history';
import { calcWorkspaceHref } from '@/modules/wms/calc/card-door';
import { goodsPair } from '@/modules/platform/text/goods-pair';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return batchTabMetadata((await params).id, 'narx');
}

/**
 * Batch pricing (Phase 2.1, owner's flow): when the cargo is through customs
 * and ready, the VED manager + accountant set each client's negotiated price
 * here — every saved price becomes a ledger charge tied to this batch.
 *
 * 2026-09-24, the owner: «klient bo'yicha jamlab ko'rsatmasin — partiya
 * ichidagi tovarlar bo'yicha ko'rsatsin, tovar nomi, rasmi, prixodga linki,
 * bitim ulangan bo'lsa bitim ham». His answer on the price (1c): the price
 * STAYS one per client — so the screen opens each client into the goods that
 * rode, each with its own exact tannarx, and the price, the margin and the
 * form stay on the client. A per-goods price or margin is not printed: the
 * charge is one number for the client, and splitting it over the goods is an
 * allocation nobody made (deals/service.ts refuses the same invention).
 *
 * Membership is ONE rule for every figure here — rows, tannarx and the
 * header: the truck's RIDERS (`batches/riders.ts`, the rule its bills are
 * split over), an annulled box excluded. The old page had a second rule of
 * its own (departed movements, else the live pointer) and a third for the
 * header.
 *
 * A carton's fate is SAID, never subtracted (U35): a lost or still-missing
 * box keeps its cost share (#833) and stays in the row's kilos, so this page,
 * the grid and «Partiya foydasi» go on agreeing to the cent — but the person
 * typing a price per kilo sees how many kilos arrived, and the price/kg is
 * measured against those.
 *
 * Two readers since the owner's Q19 (2026-09-25, «ved hodimi … tannarxni
 * ham ko'rmasin»): `pricingSight` answers `full` (cost, price, margin) or
 * `price` (the goods, their kilos and fate, the price and the form — the VED
 * keeps pricing trucks, #108). For `price` the tannarx is never READ, not
 * merely left undrawn: the four cost reads below are skipped.
 */
export default async function BatchPricingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('finance.manage')) redirect('/');
  const t = await getTranslations('finance');
  const tb = await getTranslations('batches');
  const tbc = await getTranslations('batchCard');
  const tcargo = await getTranslations('cargo');
  const tc = await getTranslations('calc');
  const tcost = await getTranslations('costing');

  const head = await loadBatchHead(id);
  if (!head) notFound();
  // The grid's rule and the batch card's: a warehouse-scoped reader sees a
  // truck that starts or ends at one of their warehouses, and no other.
  if (!mayOpenBatchCard(actor, head.batch)) notFound();
  const { batch } = head;

  // An internal truck is never priced (owner's C1a, 2026-09-24): the page
  // stays — its cost per goods is still the question — but the price, the
  // margin and the form go, and the warning becomes the one he asked for:
  // «rasxodini yozmading». Decided BEFORE the reads, because it decides
  // which of them this reader may have at all.
  const internal = head.internal;
  const sight = pricingSight(actor.permissions, internal);
  if (sight === 'none') redirect(`/batches/${id}`);
  const full = sight === 'full';

  const lots = await batchLots(id);
  const receiptIds = [...new Set(lots.map((lot) => lot.receiptId))];
  const [charges, zeroedCharges, currencyRows, lotCost, breakdown, unconverted, ownCosts, unsplitHere, carried] = await Promise.all([
    batchCharges(id),
    // The prices the lost-cargo door lowered to ZERO here — read beside the
    // live ones by the «already priced here» reading (review A1). Prices only,
    // both sights; an internal leg is never priced.
    internal ? Promise.resolve([] as Awaited<ReturnType<typeof batchZeroedCharges>>) : batchZeroedCharges(id),
    db.select({ code: currencies.code }).from(currencies).where(eq(currencies.active, true)),
    full ? batchLandedCostByLot(id) : Promise.resolve(new Map<string, LotLandedCost>()),
    full ? batchClientCostBreakdown(id) : Promise.resolve(new Map<string, ClientCostPart[]>()),
    full ? unconvertedCostCount(id, receiptIds) : Promise.resolve(0),
    full ? batchCostEntryCount(id) : Promise.resolve(0),
    // Money saved and NOT split (a held yo'lkira bill, an empty base) is in
    // no tannarx on this page — this truck's own, and the bills of the
    // cargo's OTHER legs the fence would have read (docs/YOLKIRA-TAQSIMOT.md
    // §6.3.5). Cost reads, so the full sight only.
    full ? unsplitOnTruck(id, costSightFor(actor)) : Promise.resolve(null),
    full ? carriedUnsplitBills(id) : Promise.resolve([] as CarriedUnsplit[]),
  ]);

  // A yo'lkira-tarifi part names its band (§7.4). The map is built from the
  // breakdown's OWN freight ids (E6): «shu reysgacha»/«keyingi yo'l» parts
  // are other trucks' bills, each explained on its own truck and copy.
  const freightViews = full ? await explainBreakdown(breakdown, actor) : new Map<string, FreightRowView>();
  // His 2b: each LOT has its own row, so a client's part names the distinct
  // bands of the lots whose money IS in that part (`freightLotIds`, judge J1)
  // — one pure rule, `clientBandLine` (the largest lot first, two at most).
  // «; » between bands: « · » is already inside one («1–100 · $110/kub»).
  const freightBand = (part: ClientCostPart, clientId: string): string | null => {
    if (!part.freightEntryId) return null;
    const line = clientBandLine(freightViews.get(part.freightEntryId)?.view, `c:${clientId}`, part.freightLotIds, {
      money: full,
    });
    if (!line) return null;
    const words = line.bands.map((b) => tcost(b.key, { range: b.range, price: b.price }));
    return line.more > 0 ? `${words.join('; ')}; ${tcost('freightBandsMore', { n: line.more })}` : words.join('; ');
  };

  // The per-LOT answer to his own question («aynan shu tovar qancha
  // foizdaligi», judge J36): on the lot's row, each yo'lkira-tarifi bill
  // whose money sits on this lot — its source, the lot's own tariff row and
  // the lot's % of that bill. A claimed lot only (the breakdown is per
  // client), each bill once.
  const freightLotLines = (lot: BatchLot): { key: string; words: string }[] => {
    if (!full || !lot.clientId) return [];
    const seen = new Set<string>();
    return (breakdown.get(lot.clientId) ?? []).flatMap((part) => {
      if (!part.freightEntryId || seen.has(part.freightEntryId) || !part.freightLotIds.includes(lot.lotId)) return [];
      seen.add(part.freightEntryId);
      const explained = freightViews.get(part.freightEntryId);
      const row = splitLot(explained?.view, lot.lotId);
      const usd = part.freightLotUsd[lot.lotId];
      if (!row || usd === undefined || !explained?.amountUsd) return [];
      const b = bandText(row.band, { money: true });
      // The % of THIS truck's cartons of the lot — the dollars the page counts,
      // not the whole lot on the bill's truck (part of a lot may continue).
      return [
        {
          key: part.freightEntryId,
          words: tcost('freightLotShare', {
            source: part.source,
            band: tcost(b.key, { range: b.range, price: b.price }),
            share: String(Math.round((usd / explained.amountUsd) * 10000) / 100),
          }),
        },
      ];
    });
  };

  const view = pricingView(lots, lotCost, pricingChargesOf(charges));
  // Prices whose cargo left a truck (0104, Q21a / Q2): THIS truck's own
  // (partial → inside the client's card, no cargo → the orphan section), and
  // another truck's whose dropped cartons ride THIS one now. Prices only, no
  // cost, so both sights read them; an internal truck is never priced.
  const clientIds = view.clients.map((group) => group.clientId);
  // «Narx qo'yilgan» (1a): a price here, or cargo the unpriced rule calls
  // covered elsewhere — the China truck, the deal — the card header's count.
  // «Davomi» (owner, 2026-09-30): cargo whose price and whole road sit on an
  // earlier truck — the page says so, and a price typed here for it asks
  // first (his 4a). No money in it, so both sights read it.
  const [balances, offHere, offElsewhere, coverage, carriage] = await Promise.all([
    balancesForClients([...clientIds, ...view.orphans.map((row) => row.clientId)]),
    internal ? Promise.resolve([] as OffTruckPrice[]) : offTruckPrices(db, { batchIds: [id] }),
    internal || clientIds.length === 0
      ? Promise.resolve([] as OffTruckPrice[])
      : offTruckPrices(db, { clientIds }).then((rows) => pricedElsewhereFor(rows, id)),
    internal ? Promise.resolve({ unpriced: new Set<string>(), covered: new Set<string>() }) : batchTripCoverage(id),
    internal ? Promise.resolve(null) : batchCarriageOf(id),
  ]);
  const continuation = !internal && isContinuationTrip(carriage ?? undefined);
  // Per client: how many of their cartons aboard follow an earlier truck, and
  // which truck carries them.
  const followsOf = (group: { lots: BatchLot[] }) => {
    let n = 0;
    let riders = 0;
    let given = 0;
    const codes = new Set<string>();
    for (const lot of group.lots) {
      const row = carriage?.byLot.get(lot.lotId);
      if (!row) continue;
      riders += row.riders;
      given += row.givenBack;
      if (row.follows === 0) continue;
      n += row.follows;
      for (const code of row.carriers) codes.add(code);
    }
    // `allGiven`: every carton of theirs aboard handed its money to the
    // earlier truck — a $0 tannarx here is the rule, not a missing bill.
    // `codes` joined for the confirm text (a window.confirm takes a string);
    // `labels` for the screen, drawn as nowrap units (SCR-2).
    const labels = [...codes].sort();
    return n > 0 ? { n, total: riders, allGiven: riders > 0 && given === riders, codes: labels.join(', '), labels } : null;
  };
  // The price the seller SOLD at (his item 7): the deal's quote, and — for
  // the owner and the accountant only (law 4: the VED who computed the floor
  // never reads a client price) — the floor and the upsale. Fetched only for
  // the readers who will see it.
  const dealPriceSight = !internal && upsaleScopeFor(actor) === 'all';
  // EVERY deal the client's cargo aboard belongs to, not only a sole one —
  // a busy client's three prixods on two deals used to show no deal at all.
  // The client's OWN deals only (`ownDealOf`): a prixod re-assigned to him
  // still names its old client's job, whose quote is not his to read here.
  const groupDealIds = [
    ...new Set(
      view.clients
        .flatMap((group) => group.lots.map((lot) => ownDealOf(lot, group.clientId)))
        .filter((x): x is string => Boolean(x)),
    ),
  ];
  // «Narx qaysi bitimga yoziladi» (his Q8 «c»): the price door's own read,
  // once for the truck — the question drawn here is the one the door asks,
  // by construction (`dealCandidateRows`, `dealCandidatesOf`).
  const candidateRows = internal ? [] : await dealCandidateRows([id], null);
  const candidatesOf = new Map<string, DealCandidates>(
    view.clients.map((group) => [
      group.clientId,
      dealCandidatesOf(
        candidateRows.filter((row) => row.clientId === group.clientId),
        group.clientId,
      ),
    ]),
  );
  // Each offered deal's «⏳ muddatli» and whether it already carries a price
  // of its own off any truck — for the clients who are asked.
  const askedDealIds = [...candidatesOf.values()].filter((c) => c.ambiguous).flatMap((c) => c.deals);
  const dealHeads = await truckDealHeads(askedDealIds);
  const [dealQuotes, dealFigures] =
    dealPriceSight && groupDealIds.length > 0
      ? await Promise.all([
          db
            .select({
              id: deals.id,
              amount: deals.quotedAmount,
              currency: deals.quotedCurrency,
              m3: deals.quotedVolumeM3,
              kg: deals.quotedWeightKg,
              // The quote is gross of a recorded damage discount: the table
              // pre-fills nothing for such a deal (judge P1-UX-2).
              discount: deals.discountAmount,
            })
            .from(deals)
            .where(inArray(deals.id, groupDealIds)),
          bothFiguresForDeals(groupDealIds),
        ])
      : [[], new Map<string, { floorUsd: number; clientPriceUsd: number; perKg: boolean }>()];
  const quoteOf = new Map(
    dealQuotes.map((row) => [
      row.id,
      {
        amount: row.amount === null ? null : Number(row.amount),
        currency: row.currency,
        m3: row.m3 === null ? null : Number(row.m3),
        kg: row.kg === null ? null : Number(row.kg),
      },
    ]),
  );
  // The AI's own discount moved the deal's price, so the figure this page expects moved with it: say so.
  const aiDiscounts = dealPriceSight ? await concessionLines(groupDealIds) : new Map<string, never[]>();
  const discountedDeals = new Set(dealQuotes.filter((row) => Number(row.discount ?? 0) > 0).map((row) => row.id));
  // The two icons on every lot (0119). «📈 Oldingi narx» for every reader of
  // this page — past truck prices only, no tannarx, one shape for both sights;
  // «🧮 Bitim hisobi» for the calculation registry's audience (accountant,
  // admins, the VED — 26a: the VED sees the total, never the client price),
  // and never on an internal leg, which is never priced.
  const sheetSight = calcRegistrySight(actor);
  const lotDealIds = [...new Set(lots.map((lot) => lot.dealId).filter((x): x is string => Boolean(x)))];
  type DealCalc = { sheets: CalcSheetData[]; answers: CalcAnswer[]; more: number };
  // Every read here is a HINT beside the money, and each one fails soft: a
  // slow or broken hint is logged and drawn as nothing (or «hozir hisoblab
  // bo'lmadi»), never the error page on the screen trucks are priced on. The
  // history reads carry their own ceiling and `failed` flag
  // (`price-history.ts`); these catches are for the rest. An internal leg is
  // never priced, so it pays for neither icon.
  const soft = <T,>(what: string, read: Promise<T>, fallback: T) =>
    read.catch((err: unknown) => {
      logger.warn({ err, batchId: id }, `[pricing] ${what} failed`);
      return fallback;
    });
  const [history, picks, sheets] = await Promise.all([
    internal ? Promise.resolve(new Map<string, PriceHistory>()) : priceHistoryForLots(lots, id, actor),
    internal
      ? Promise.resolve(new Map<string, SimilarPickRecord>())
      : soft('similar picks', similarPicksFor(lots.map((lot) => lot.lotId)), new Map<string, SimilarPickRecord>()),
    sheetSight && !internal && lotDealIds.length > 0
      ? soft('deal calc sheets', dealCalcSheets(lotDealIds, sheetSight), new Map<string, DealCalc>())
      : Promise.resolve(new Map<string, DealCalc>()),
  ]);
  // The AI's picks are priced by the ledger like every other row — only for
  // a lot the free search still finds nothing for (18a). `pricedRowsForLots`
  // answers `failed` itself rather than throwing.
  const picked = new Map<string, PickedHistory>(
    await Promise.all(
      lots
        .filter((lot) => picks.has(lot.lotId) && (history.get(lot.lotId)?.rows.length ?? 0) === 0)
        .map(async (lot) => {
          const priced = await pricedRowsForLots(picks.get(lot.lotId)!.pickedLotIds, id, actor, lot.clientId);
          return [lot.lotId, priced] as const;
        }),
    ),
  );
  // «Which calculation» for a lot's link state: its V# and section, and for
  // the reader who confirms links, one tap to where that happens.
  const linkDoor = calcControlScopeFor(actor) !== 'none';
  const linkedCalcLabel = (dealCalc: DealCalc, requestId: string) => {
    const sheet = dealCalc.sheets.find((row) => row.requestId === requestId);
    return sheet ? `V${sheet.quoteNo} · ${tc(SECTION_LABELS[sheet.section] as 'sections.podklyuch')}` : null;
  };
  const truckLinks = mayOpenBatchPricing(actor.permissions, false);
  const emptyHistory: PriceHistory = { rows: [], failed: false };

  const droppedHere = new Map(offHere.filter((row) => row.kind === 'partial').map((row) => [row.clientId, row]));
  const noCargoHere = new Map(offHere.filter((row) => row.kind === 'no_cargo').map((row) => [row.clientId, row]));
  // Review money-4: cartons joined this truck after its price (an office
  // count beyond the truck, a grown prixod) — on any kind, so a pair that both
  // dropped and grew says both.
  const grewHere = new Map(offHere.filter((row) => row.grewBoxIds.length > 0).map((row) => [row.clientId, row]));
  // Every other truck this tab names is printed with its plate beside the
  // code (the owner, 2026-12-10) — `truckName`, the one printed form; the
  // ids, links and the moves' targets stay keyed by the truck itself.
  // A list of them is drawn as nowrap units in the sentence's slot, never one
  // joined string a wrap could split between a code and its plate (SCR-2).
  const labelsOf = (row: OffTruckPrice) => row.droppedTo.map((d) => truckName(d.code, d.plate));
  const moveDoors = (
    row: OffTruckPrice,
    fromBatchId: string | null,
    targets: { batchId: string; code: string; plate: string | null }[],
  ) =>
    row.charges.map((charge) => (
      <MoveChargeForm
        key={charge.id}
        txId={charge.id}
        clientId={row.clientId}
        amount={charge.amount}
        currency={charge.currency}
        fromBatchId={fromBatchId}
        targets={targets}
        label={`${truckName(row.batchCode, row.batchPlate)} · ${charge.dealCode ?? t('pricedHereNoDeal')}`}
      />
    ));
  const costOf = (lot: BatchLot) => lotCost.get(lot.lotId);
  const money = (value: number) => `$${value.toFixed(2)}`;
  // Each link to a truck's Xarajatlar asks that tab's doors — the tab's own
  // and the card's, judged by THAT truck's two ends.
  const costDoor = mayOpenBatchCosts(actor.permissions);
  const legWords = { prev: t('prevLegs'), later: t('laterLegs') } as const;
  // A client whose cartons rode a truck with such a bill on that leg: the
  // line says «to'liq emas» instead of a figure that silently shrank.
  const carriedFor = (clientId: string, leg: CarriedUnsplit['leg']) =>
    carried.some((row) => row.leg === leg && row.clientIds.includes(clientId));
  const { totals } = view;
  // A truck nobody has priced has no margin: −tannarx in red read as a trip
  // that LOST money; a «davomi» has nothing to price at all.
  const marginKind = tripKind({ internal, continuation, revenueUsd: totals.chargedUsd, profitUsd: totals.marginUsd });
  const dealLinks = canWriteDeal(actor.permissions);
  const today = tashkentDay();
  const currencyCodes = currencyRows.map((c) => c.code);

  // This client's live prices on this truck, newest first, each with the job
  // it went to — prices and codes only, both sights (the «Narx» cell already
  // prints their sum to both).
  const pricedHereOf = (clientId: string): (TruckPriceHere & { dealCode: string | null })[] =>
    charges
      .filter((row) => row.tx.clientId === clientId && row.tx.type === 'charge')
      .map((row) => ({
        id: row.tx.id,
        usd: Number(row.tx.amountUsd ?? 0),
        dealId: row.tx.dealId,
        dealCode: row.dealCode,
        chosenNone: Boolean(row.chosenNone),
      }));
  // …and the ones the lost-cargo door lowered to ZERO: $0 now, and still a
  // price someone set (review A1). In NO `pricesSeen` — the write body re-reads
  // live ids only, and a voided row is in no live set.
  const zeroedHereOf = (clientId: string): (TruckPriceHere & { dealCode: string | null })[] =>
    zeroedCharges
      .filter((row) => row.clientId === clientId)
      .map((row) => ({ id: row.id, usd: 0, dealId: row.dealId, dealCode: row.dealCode, chosenNone: row.chosenNone }));

  // The ROWS of the price table for a client whose cargo here rides under two
  // or more of his deals (Q8 «c», then his 1a of 2026-11-08: one row per
  // deal, one press) — each deal named like every deal picker names one,
  // with THIS truck's share of his cargo (by m³, else kg), «⏳» for a live
  // «muddat», what already stands for it (the ONE reading,
  // `pricedHereReading`) and its pre-fill facts (`prefillFor` decides). In
  // the order the select used: the deals still without a price here first,
  // then by code; «Bitimsiz» last, when some of his cargo has no deal.
  const tableRowsFor = (
    group: { clientId: string; lots: BatchLot[] },
    candidates: DealCandidates,
    shares: DealShare[],
  ): PricingTableRow[] => {
    // The share's basis is the client's, one for all his deals here: m³ when
    // EVERY one of them has it, else kg, else none — a deal whose volume was
    // never measured beside one that was would read «0 %» (review). An empty
    // list has no basis (`every` is true of nothing).
    const own = shares.filter((share) => candidates.deals.includes(share.dealId));
    const basis =
      own.length === 0 ? null : own.every((share) => share.m3 > 0) ? 'm3' : own.every((share) => share.kg > 0) ? 'kg' : null;
    const total = own.reduce((sum, share) => sum + (basis === 'm3' ? share.m3 : basis === 'kg' ? share.kg : 0), 0);
    const prices = pricedHereOf(group.clientId);
    const reading = pricedHereReading(candidates, prices, zeroedHereOf(group.clientId));
    const exact = exactSharesOf(group.lots, group.clientId);
    // A deal with a «davomi» carton aboard: its price and its road sit on an
    // earlier truck (judge P1-UX-1).
    const follows = new Set(
      group.lots
        .filter((lot) => (carriage?.byLot.get(lot.lotId)?.follows ?? 0) > 0)
        .map((lot) => ownDealOf(lot, group.clientId))
        .filter((x): x is string => Boolean(x)),
    );
    const offHere = offElsewhere.some((off) => off.clientId === group.clientId);
    const usdOf = (rows: TruckPriceHere[]) =>
      rows.length > 0 ? Math.round(rows.reduce((sum, row) => sum + row.usd, 0) * 100) / 100 : null;
    const rows = candidates.deals.map((dealId): PricingTableRow => {
      const head = dealHeads.get(dealId);
      const share = shares.find((row) => row.dealId === dealId);
      // Goods KINDS, not lot names: a lot whose tarkib names three goods is
      // three of them, so the «+N» below stays ONE number — fed the lot's own
      // label it would read «Клавиатура +2 +1» (`BatchLot.goodsKinds`).
      const names = [
        ...new Set(
          group.lots
            .filter((lot) => ownDealOf(lot, group.clientId) === dealId)
            .flatMap((lot) => lot.goodsKinds ?? [lot.productNameRu?.trim() || lot.productNameZh]),
        ),
      ];
      const code = head?.code ?? share?.dealCode ?? '—';
      const pct = share && basis && total > 0 ? Math.round(((basis === 'm3' ? share.m3 : share.kg) / total) * 100) : null;
      // What tells the deals apart comes first — the goods and the share
      // (UX-4) — spelled like the lot rows above it («1 m³ · 100 kg»), the
      // share kept whole with its sign (a no-break space).
      const label = [
        code,
        names.length > 0 ? `${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ''}` : null,
        pct !== null ? `${pct} %` : null,
        share && share.m3 > 0 ? `${Number(share.m3.toFixed(2))} m³` : null,
        share && share.kg > 0 ? `${Number(share.kg.toFixed(1))} kg` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      const here = reading.byDeal.get(dealId) ?? [];
      // Printed names («YW-009 [01A123BC]»): the row only says them, and
      // `pricedOn` only asks whether there are any.
      const elsewhere = (head?.pricedTrucks ?? [])
        .filter((truck) => truck.batchId !== id)
        .map((truck) => truckName(truck.code, truck.plate));
      // Law 4: no client price for a reader without the quote sight — for
      // the VED `quoteOf` is empty and every money fact here is absent.
      const quote = dealPriceSight ? quoteOf.get(dealId) : undefined;
      const part = quote
        ? expectedPartFor(quote, exact.get(dealId) ?? { m3: 0, kg: 0 }, dealFigures.get(dealId)?.perKg ?? false)
        : null;
      // The pre-fill stops on ANY zeroed price standing for this row — its
      // own or the whole cargo's (review A1). The row SAYS only its own part,
      // and only while nothing live stands for it (A1-zeroed-words).
      const zeroed = zeroedFor(reading, dealId);
      return {
        key: dealId,
        code,
        label,
        deferred: head?.deferred ?? false,
        hereUsd: usdOf(here),
        zeroed: ownZeroedFor(reading, dealId),
        card: head?.cardPriced ?? false,
        elsewhere,
        // On the pre-fill's own basis wherever it has one (`expectedHereFor`,
        // review B1): an untouched pre-filled row never asks about itself.
        expectedUsd: quote ? expectedHereFor(quote, share, exact.get(dealId), dealFigures.get(dealId)?.perKg ?? false) : null,
        prefill: {
          sight: dealPriceSight,
          partUsd: part?.usd ?? null,
          quoted: Boolean(quote && quote.amount !== null && quote.amount > 0 && quote.currency === 'USD'),
          discounted: dealPriceSight && discountedDeals.has(dealId),
          pricedHere: here.length > 0,
          zeroed,
          pricedCard: head?.cardPriced ?? false,
          pricedOn: elsewhere,
          follows: follows.has(dealId),
          continuation,
          offElsewhere: offHere,
          whole: reading.whole.length > 0,
        },
      };
    });
    rows.sort((a, b) => Number(a.hereUsd !== null) - Number(b.hereUsd !== null) || a.code.localeCompare(b.code));
    if (candidates.none) {
      rows.push({
        key: 'none',
        code: t('pricedHereNoDeal'),
        label: t('truckDealNone'),
        deferred: false,
        hereUsd: usdOf(reading.none),
        zeroed: ownZeroedFor(reading, 'none'),
        card: false,
        elsewhere: [],
        expectedUsd: null,
        prefill: null,
      });
    }
    return rows;
  };

  // «Bu mashinadagi narxlar»: where each price for this client on this truck
  // went, and — for a client with several deals here — which of them has no
  // price yet, as ONE line (his 3a: a blank deal stays loud; one line per
  // deal pushed the table off a phone's screen, judge P1-UX-6). After the
  // first deal's part every count on the truck says «priced» (a truck price
  // covers ALL the client's cartons aboard), so this line is the only place
  // a deal's missing part shows (review). A deal covered by its card's price
  // or a whole-cargo price is not «missing», and its table row says why.
  const pricedHereBlock = (group: { clientId: string }) => {
    const rows = pricedHereOf(group.clientId);
    const zeroed = zeroedHereOf(group.clientId);
    const candidates = candidatesOf.get(group.clientId)!;
    const missing = unpricedDealsOf(candidates, rows, zeroed, (dealId) => dealHeads.get(dealId)?.cardPriced ?? false).filter(
      (row) => row.why === 'missing',
    );
    // A price whose cargo is gone from the truck: a deal's no longer among
    // the candidates, or a chosen «bitimsiz» part on a truck that now carries
    // only his deals — both read as the whole cargo's (`pricedHereReading`,
    // review F1), and both say so.
    const gone = (row: TruckPriceHere) =>
      row.dealId ? !candidates.deals.includes(row.dealId) : row.chosenNone && !candidates.none;
    if (rows.length === 0 && zeroed.length === 0 && !candidates.ambiguous) return null;
    // In the order the deals are listed in the table, by code — not by id.
    const codes = missing.map((row) => dealHeads.get(row.dealId)?.code ?? '—').sort((a, b) => a.localeCompare(b));
    const loud = missing.some((row) => row.loud);
    return (
      <div className="min-w-0 space-y-0.5 text-xs [overflow-wrap:anywhere]" data-testid="pricing-priced-here">
        <p className="font-semibold text-ink-700">{t('pricedHereTitle')}</p>
        {rows.map((row) => (
          <p key={row.id} data-testid="pricing-priced-here-row">
            <span className="num font-semibold">{money(row.usd)}</span> →{' '}
            <span className="font-mono">{row.dealCode ?? t('pricedHereNoDeal')}</span>
            {gone(row) && (
              <span className="text-warn" data-testid="pricing-priced-here-gone">
                {' '}
                ⚠ {t('pricedHereGone')}
              </span>
            )}
          </p>
        ))}
        {/* Given back by the lost-cargo door: $0 now, and the reason its deal
            is not «narx yo'q» below (review A1). */}
        {zeroed.map((row) => (
          <p key={row.id} className="text-ink-500" data-testid="pricing-priced-here-zeroed">
            <span className="num">{money(0)}</span> →{' '}
            <span className="font-mono">{row.dealCode ?? t('pricedHereNoDeal')}</span> · {t('truckTableStandsZeroed')}
          </p>
        ))}
        {codes.length > 0 && (
          <p
            className={loud ? 'font-semibold text-warn' : 'text-ink-500'}
            data-testid="pricing-priced-here-missing"
            data-loud={loud ? 'true' : 'false'}
          >
            {t('pricedHereMissingList', { codes: codes.join(', ') })}
          </p>
        )}
      </div>
    );
  };

  const fateWords = (fate: { lost: number; missing: number; leftBehind: number }) =>
    [
      fate.lost > 0 ? t('fateLost', { count: fate.lost }) : null,
      fate.missing > 0 ? t('fateMissing', { count: fate.missing }) : null,
      fate.leftBehind > 0 ? t('fateLeftBehind', { count: fate.leftBehind }) : null,
    ].filter(Boolean);

  const lotRows = (list: BatchLot[]) => {
    // The deal's sheet is drawn ONCE per (client group, deal) — on its first
    // lot; the later lots point up to it (#527: a truck of forty lots on one
    // deal would otherwise carry forty copies of one calculation).
    const drawnSheets = new Set<string>();
    return (
    <ul className="divide-y divide-line rounded-lg border border-line" data-testid="pricing-lots">
      {list.map((lot) => {
        const cost = costOf(lot);
        const pair = goodsPair(lot.shownNameZh ?? lot.productNameZh, lot.shownNameRu ?? lot.productNameRu);
        const id = codeIdentity(lot.marking, lot.clientCode);
        const photo = lot.goodsPhotoId ?? lot.boxPhotoId;
        const prev = cost ? Math.round((cost.totalUsd - cost.batchUsd - cost.laterUsd) * 100) / 100 : 0;
        const dealCalc = lot.dealId ? sheets.get(lot.dealId) : undefined;
        const hasCalc = Boolean(dealCalc && (dealCalc.sheets.length > 0 || dealCalc.answers.length > 0));
        const anchor = `calc-${lot.clientId ?? 'u'}-${lot.dealId ?? ''}`;
        const firstOfDeal = hasCalc && !drawnSheets.has(anchor);
        if (firstOfDeal) drawnSheets.add(anchor);
        return (
          <li key={lot.lotId} className="p-2" data-testid="pricing-lot">
          <div className="flex gap-2">
            {photo ? (
              <LightboxImg attachmentId={photo} className="h-14 w-14 rounded object-cover" />
            ) : (
              <span className="h-14 w-14 shrink-0 rounded bg-surface-sunken" />
            )}
            <div className="min-w-0 flex-1">
              {/* An unclaimed marking is the factory's text, often 40+
                  characters with no break in it: unbroken it widened the page
                  to 501 px at 360 and the phone zoomed out (#400; found by
                  the yo'lkira round's 46-character fixture). */}
              <p className="text-sm [overflow-wrap:anywhere]">
                <b className="num">
                  {id.main}
                  {lot.letter && `-${lot.letter}`}
                </b>{' '}
                <span className="text-ink-700">{pair.zh}</span>
                {/* As the lists show it: a tarkib's «first +N» while one
                    stands. The 📈 history below still asks by the lot's OWN
                    name (`productNameRu`). */}
                {pair.ru && (
                  <span className="text-ink-500">
                    {pair.zh && ' · '}
                    {pair.ru}
                  </span>
                )}
              </p>
              <p className="text-xs text-ink-500">
                <Link
                  href={`/receipts/${lot.receiptId}`}
                  className="num whitespace-nowrap text-brand-700 underline-offset-2 hover:underline"
                >
                  {lot.receiptNumber ?? '—'}
                </Link>
                {lot.dealCode && (
                  <>
                    {' · '}
                    {dealLinks && lot.dealId ? (
                      <Link
                        href={`/bitimlar/${lot.dealId}`}
                        className="num text-brand-700 underline-offset-2 hover:underline"
                        data-testid="pricing-deal"
                      >
                        {lot.dealCode}
                      </Link>
                    ) : (
                      <span className="num" data-testid="pricing-deal">
                        {lot.dealCode}
                      </span>
                    )}
                    {lot.dealTitle && <span className="truncate"> {lot.dealTitle}</span>}
                  </>
                )}
              </p>
              <p className="font-mono text-xs tabular-nums text-ink-500">
                📦 {lot.onBatch}
                {lot.onBatch < lot.lotBoxCount && `/${lot.lotBoxCount}`} · {lot.kg} kg · {lot.m3} m³
              </p>
              {freightLotLines(lot).map((line) => (
                <p key={line.key} className="min-w-0 break-words text-xs text-ink-500" data-testid="lot-freight-share">
                  {line.words}
                </p>
              ))}
              {(carriage?.byLot.get(lot.lotId)?.follows ?? 0) > 0 && (
                <p className="text-xs font-semibold text-ink-700" data-testid="lot-follows">
                  ↪{' '}
                  <WithTruckLabels
                    text={tbc('tileContinuationLine', { codes: TRUCKS_SLOT })}
                    labels={carriage!.byLot.get(lot.lotId)!.carriers}
                  />
                </p>
              )}
              {(lot.lostCount > 0 || lot.missingCount > 0 || lot.leftBehindCount > 0) && (
                <p className="text-xs font-semibold text-warn" data-testid="lot-fate">
                  ⚠{' '}
                  {fateWords({
                    lost: lot.lostCount,
                    missing: lot.missingCount,
                    leftBehind: lot.leftBehindCount,
                  }).join(' · ')}
                </p>
              )}
            </div>
            {full && (
              <div className="shrink-0 text-right">
                <p className="num text-sm font-bold" data-testid="lot-cost">
                  {money(cost?.totalUsd ?? 0)}
                </p>
                {/* Two short lines, not one long one: on a phone the goods
                    name beside it is what needs the width. */}
                {cost && cost.totalUsd > 0 && lot.kg > 0 && (
                  <p className="num text-xs text-ink-500">{(cost.totalUsd / lot.kg).toFixed(2)}/kg</p>
                )}
                {cost && cost.totalUsd > 0 && lot.m3 > 0 && (
                  <p className="num text-xs text-ink-500">{(cost.totalUsd / lot.m3).toFixed(0)}/m³</p>
                )}
                {prev > 0.009 && (
                  <p className="num text-xs text-ink-500" title={t('prevLegs')}>
                    ↩ {money(prev)}
                  </p>
                )}
                {cost && cost.laterUsd > 0.009 && (
                  <p className="num text-xs text-ink-500" title={t('laterLegs')} data-testid="lot-later">
                    ↪ {money(cost.laterUsd)}
                  </p>
                )}
              </div>
            )}
          </div>
          {/* The two icons (0119): icon-only 44 px summaries in a strip under
              the row, and a fold that opens takes the whole width — at 360 px
              a body beside its icon is a column two words wide. A press, not
              a hover: phones have none; the title is the desktop's hint. */}
          {internal ? null : (
          <div className="mt-1 flex flex-wrap gap-2" data-testid="lot-icons">
            <details className="min-w-0 open:basis-full" data-testid="lot-price-history">
              <summary
                aria-label={t('priceHistory')}
                title={t('priceHistoryHint')}
                className="grid h-11 w-11 cursor-pointer list-none place-items-center rounded-lg border border-line text-lg hover:bg-surface-sunken [&::-webkit-details-marker]:hidden"
              >
                📈
              </summary>
              <div className="mt-1 rounded-lg border border-line p-2">
                <PriceHistoryBody
                  history={history.get(lot.lotId) ?? emptyHistory}
                  pick={picks.get(lot.lotId) ?? null}
                  picked={picked.get(lot.lotId) ?? null}
                  lotId={lot.lotId}
                  batchId={batch.id}
                  truckLinks={truckLinks}
                />
              </div>
            </details>
            {hasCalc && sheetSight && dealCalc ? (
              <details
                id={firstOfDeal ? anchor : undefined}
                className="min-w-0 open:basis-full"
                data-testid="lot-deal-calc"
              >
                <summary
                  aria-label={t('dealCalc')}
                  title={t('dealCalcHint')}
                  className="grid h-11 w-11 cursor-pointer list-none place-items-center rounded-lg border border-line text-lg hover:bg-surface-sunken [&::-webkit-details-marker]:hidden"
                >
                  🧮
                </summary>
                <div className="mt-1 space-y-2 rounded-lg border border-line p-2 text-xs">
                  {/* Whether THIS prixod is the calculation's cargo: a person's
                      ✅, or the machine's guess still waiting for the VED. */}
                  {lot.calcRequestId ? (
                    <p className={lot.calcLinkConfirmed ? 'text-good' : 'text-warn'} data-testid="lot-calc-link">
                      {/* WHICH calculation: a deal can carry a rastamojka and
                          a yo'lkira sheet, and «this calculation» is then
                          two claims. */}
                      {linkedCalcLabel(dealCalc, lot.calcRequestId) ? (
                        <b className="font-mono">{linkedCalcLabel(dealCalc, lot.calcRequestId)} — </b>
                      ) : null}
                      {lot.calcLinkConfirmed ? `✅ ${t('calcLinkConfirmed')}` : `⏳ ${t('calcLinkSuggested')}`}
                      {!lot.calcLinkConfirmed && linkDoor ? (
                        <>
                          {' · '}
                          <Link href="/hisoblash/nazorat" className="text-brand-700 underline" data-testid="lot-calc-confirm">
                            {t('calcLinkConfirmHere')}
                          </Link>
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  {firstOfDeal ? (
                    <>
                      {dealCalc.sheets.map((sheet) => (
                        <CalcSheet
                          key={sheet.requestId}
                          data={sheet}
                          calcHref={calcWorkspaceHref(actor, sheet.requestId)}
                          sight={sheetSight}
                        />
                      ))}
                      <CalcAnswers
                        answers={dealCalc.answers}
                        calcHrefs={
                          new Map(
                            dealCalc.answers.flatMap((a) => {
                              const href = calcWorkspaceHref(actor, a.requestId);
                              return href ? [[a.requestId, href] as const] : [];
                            }),
                          )
                        }
                        sight={sheetSight}
                      />
                      {dealCalc.more > 0 ? (
                        <p className="text-ink-500">{t('calcMore', { n: dealCalc.more })}</p>
                      ) : null}
                    </>
                  ) : (
                    <a href={`#${anchor}`} className="text-brand-700 underline" data-testid="lot-calc-above">
                      ↑ {t('calcSeeAbove', { code: lot.dealCode ?? '—' })}
                    </a>
                  )}
                </div>
              </details>
            ) : null}
          </div>
          )}
          </li>
        );
      })}
    </ul>
    );
  };

  return (
    <BatchCard head={head} actor={actor} active="narx">
    <div className="max-w-3xl space-y-4">
      <h2 className="text-lg font-bold">💰 {t('pricingTitle')}</h2>
      <p className="text-sm text-ink-500">{t('pricingHint')}</p>
      {/* The «Partiya foydasi» mark sits on the card's header as a chip; its
          sentence lives here, beside the numbers it is about. */}
      {actor.permissions.has('finance.reports') && (
        <p className="text-xs text-ink-500" data-testid="pricing-profit-hint">
          📊 {tb('profitTrackedHint')}
        </p>
      )}

      {(lots.length > 0 || view.orphans.length > 0) && (
        <div className={`card grid ${full ? 'grid-cols-3' : 'grid-cols-1'} gap-2 text-center`}>
          {full && (
            <div>
              <p className="text-xs uppercase tracking-wide text-ink-500">{t('costLabel')}</p>
              <p className="num text-lg font-extrabold" data-testid="pricing-total-cost">
                {money(totals.costUsd)}
              </p>
            </div>
          )}
          {internal ? (
            <p className="col-span-2 self-center text-left text-xs text-ink-500" data-testid="pricing-internal">
              {t('internalBatch')}
            </p>
          ) : (
            <>
              <div>
                <p className="text-xs uppercase tracking-wide text-ink-500">{t('priceLabel')}</p>
                <p className="num text-lg font-extrabold" data-testid="pricing-total-price">
                  {money(totals.chargedUsd)}
                </p>
                {/* Under his (a): a PART of «Narx», never taken out of it. */}
                {totals.noCargoUsd > 0.009 && (
                  <p className="num text-xs font-semibold text-warn" data-testid="pricing-no-cargo">
                    {t('noCargoPart', { usd: money(totals.noCargoUsd) })}
                  </p>
                )}
              </div>
              {full && (
                <div>
                  <p className="text-xs uppercase tracking-wide text-ink-500">{t('marginLabel')}</p>
                  {/* A truck nobody has priced has no margin: −tannarx in red
                      read as a trip that LOST money (the dashboard's
                      `tripKind`, and the card's header tile, say the same). */}
                  {marginKind === 'continuation' ? (
                    // One long word in a third of a phone («продолжение» is
                    // ~130 px in this weight): smaller, and it may break —
                    // measured, it widened the page to 379 px at 360.
                    <p
                      className="text-sm font-extrabold text-ink-500 [overflow-wrap:anywhere]"
                      data-testid="pricing-total-margin"
                    >
                      {tbc('tileContinuation')}
                    </p>
                  ) : marginKind === 'unpriced' ? (
                    <p className="text-lg font-extrabold text-ink-500" data-testid="pricing-total-margin">
                      {tbc('tileNoPrice')}
                    </p>
                  ) : (
                    <p
                      className={`num text-lg font-extrabold ${
                        totals.marginUsd >= 0 ? 'text-good' : 'text-bad'
                      }`}
                      data-testid="pricing-total-margin"
                    >
                      {money(totals.marginUsd)}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
          <p className={`${full ? 'col-span-3' : ''} text-xs text-ink-500`}>
            {!internal && t('pricedOf', { priced: tripPricedCount(view.clients, coverage), total: view.clients.length })}
            {full && totals.prevUsd > 0.009 && (
              <span className="num">
                {internal ? '' : ' · '}
                {t('prevLegs')}: {money(totals.prevUsd)}
              </span>
            )}
            {full && totals.laterUsd > 0.009 && (
              <span className="num" title={t('laterLegsHint')} data-testid="pricing-later">
                {' · '}
                {t('laterLegs')}: {money(totals.laterUsd)}
              </span>
            )}
          </p>
          {continuation && carriage && (
            <p className={`${full ? 'col-span-3' : ''} text-xs font-semibold text-ink-700`} data-testid="pricing-continuation">
              ↪{' '}
              <WithTruckLabels
                text={t('continuationTrip', { codes: TRUCKS_SLOT })}
                labels={carriage.carriers.map((row) => truckName(row.code, row.plate))}
              />
            </p>
          )}
          {/* His 2a: the figure grows when the next leg's bill arrives, and
              the page says so while the cargo is not all handed over. It
              stays beside a held later-leg bill (review of the round): the
              figure still grows — when that bill splits — and the sentence is
              the only word about cartons that never rode that leg; the ⚠
              line below names the held bill itself. */}
          {full && !internal && !continuation && batch.departedAt && carriage && carriage.open > 0 && (
            <p className={`${full ? 'col-span-3' : ''} text-xs text-ink-500`} data-testid="pricing-open-cargo">
              {t('openCargo', { n: carriage.open })}
            </p>
          )}
          {internal && batch.departedAt && ownCosts === 0 && (
            <p className="col-span-3 text-xs font-semibold text-warn" data-testid="pricing-internal-no-costs">
              ⚠️ {t('internalNoCosts')}
            </p>
          )}
          {unconverted > 0 && (
            <p className="col-span-3 text-xs font-semibold text-warn" data-testid="pricing-unconverted">
              ⚠️ {t('unconvertedCosts', { count: unconverted })}
            </p>
          )}
          {unsplitHere && unsplitHere.count > 0 && (
            <p className="col-span-3 text-xs font-semibold text-warn" data-testid="pricing-unsplit">
              {t('unsplit', { n: unsplitHere.count, usd: money(unsplitHere.usd) })}
              {costDoor && (
                <>
                  {' '}
                  <Link href={batchTabHref(id, 'xarajat')} className="text-brand-700 underline">
                    {tb('costs')} →
                  </Link>
                </>
              )}
            </p>
          )}
          {carried.map((row) => (
            <p
              key={row.batchId}
              className="col-span-3 text-xs font-semibold text-warn"
              data-testid="pricing-unsplit-carried"
            >
              {/* Both, when a feeding truck has held dollars AND bills with
                  no rate: neither is in the tannarx (review of the round). */}
              {row.usd !== null && t('unsplitCarried', { code: truckName(row.code, row.plate), usd: money(row.usd), leg: legWords[row.leg] })}
              {row.usd !== null && row.unconverted > 0 && ' · '}
              {row.unconverted > 0 &&
                t('unsplitCarriedNoRate', { code: truckName(row.code, row.plate), n: row.unconverted, leg: legWords[row.leg] })}
              {costDoor &&
                mayOpenBatchCard(actor, {
                  originWarehouseId: row.originWarehouseId,
                  destWarehouseId: row.destWarehouseId,
                }) && (
                  <>
                    {' '}
                    <Link href={batchTabHref(row.batchId, 'xarajat')} className="text-brand-700 underline">
                      {truckName(row.code, row.plate)} →
                    </Link>
                  </>
                )}
            </p>
          ))}
        </div>
      )}

      {lots.length === 0 && view.orphans.length === 0 && (
        <p className="text-sm text-ink-500">{t('empty')}</p>
      )}

      {view.clients.map((group) => {
        const { chargedUsd: charged, costUsd, prevUsd, kg, m3, boxes, marginUsd: margin } = group;
        const balance = balances.get(group.clientId);
        const parts = breakdown.get(group.clientId) ?? [];
        // Some kilos did not arrive: the per-kilo PRICE is measured against
        // what did, the per-kilo COST stays over what was carried — and each
        // says which it is.
        const shortfall = group.fate.lost + group.fate.missing > 0;
        const priceKg = shortfall ? group.fate.arrivedKg : kg;
        return (
          <div key={group.clientId} className="card space-y-2" data-testid="pricing-client">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <Link
                href={`/finance/${group.clientId}`}
                className="font-mono text-lg font-extrabold text-brand-700"
              >
                {group.code}
              </Link>
              <span className="min-w-0 truncate text-sm text-ink-700">{group.name}</span>
              <span className="num ml-auto whitespace-nowrap text-sm font-semibold">
                {boxes} 📦 · {kg} kg · {m3} m³
              </span>
            </div>

            {lotRows(group.lots)}

            {shortfall && (
              <p className="text-xs font-semibold text-warn" data-testid="pricing-arrived">
                ⚠ {t('arrivedLine', { boxes: group.fate.arrivedBoxes, kg: group.fate.arrivedKg })}
                {' — '}
                {fateWords(group.fate).join(' · ')}
                {group.dealId && group.dealCode && dealLinks && (
                  <>
                    {' · '}
                    <Link href={`/bitimlar/${group.dealId}`} className="num text-brand-700 underline">
                      {group.dealCode}
                    </Link>
                  </>
                )}
              </p>
            )}

            {/* Cost → price → margin, the three numbers the price is decided
                from (owner). The customs entered once for the whole truck
                reaches each lot as its own share. */}
            <div
              className={`grid ${internal || !full ? 'grid-cols-1' : 'grid-cols-3'} gap-2 rounded-lg bg-surface-sunken p-2 text-center text-sm`}
            >
              {full && (
              <div>
                <p className="text-xs text-ink-500">{t('costLabel')}</p>
                <p className="num font-bold" data-testid="client-cost">
                  {money(costUsd)}
                </p>
                {kg > 0 && costUsd > 0 && (
                  <p className="num text-xs text-ink-500">
                    {(costUsd / kg).toFixed(2)}
                    {shortfall ? t('perKgLoaded') : '/kg'}
                    {m3 > 0 && ` · ${(costUsd / m3).toFixed(0)}/m³`}
                  </p>
                )}
                {carriedFor(group.clientId, 'prev') ? (
                  <p className="num text-xs font-semibold text-warn" data-testid="client-prev-incomplete">
                    {t('prevLegs')}: {prevUsd > 0.009 && `${money(prevUsd)} · `}
                    {t('carriedIncomplete')}
                  </p>
                ) : (
                  prevUsd > 0.009 && (
                    <p className="num text-xs text-ink-500">
                      {t('prevLegs')}: {money(prevUsd)}
                    </p>
                  )
                )}
                {carriedFor(group.clientId, 'later') ? (
                  <p
                    className="num text-xs font-semibold text-warn"
                    title={t('laterLegsHint')}
                    data-testid="client-later-incomplete"
                  >
                    {t('laterLegs')}: {group.laterUsd > 0.009 && `${money(group.laterUsd)} · `}
                    {t('carriedIncomplete')}
                  </p>
                ) : (
                  group.laterUsd > 0.009 && (
                    <p className="num text-xs text-ink-500" title={t('laterLegsHint')} data-testid="client-later">
                      {t('laterLegs')}: {money(group.laterUsd)}
                    </p>
                  )
                )}
              </div>
              )}
              {!internal && (
                <>
              <div>
                <p className="text-xs text-ink-500">{t('priceLabel')}</p>
                <p className="num font-bold">{charged > 0 ? money(charged) : '—'}</p>
                {/* Counted as priced in «N / M» with no price here: the
                    client card's trip chip says the same words from the
                    other end. */}
                {charged === 0 && tripPriced(group, coverage) && (
                  <p className="text-xs text-ink-500" data-testid="pricing-priced-other">
                    {tcargo('pricedElsewhere')}
                  </p>
                )}
                {charged > 0 && priceKg > 0 && (
                  <p className="num text-xs text-ink-500">
                    {(charged / priceKg).toFixed(2)}
                    {shortfall ? t('perKgArrived') : '/kg'}
                  </p>
                )}
              </div>
              {full && (
              <div>
                <p className="text-xs text-ink-500">{t('marginLabel')}</p>
                <p
                  className={`num font-bold ${margin === null ? '' : margin >= 0 ? 'text-good' : 'text-bad'}`}
                >
                  {margin === null ? '—' : money(margin)}
                </p>
                {margin !== null && charged > 0 && (
                  <p className="num text-xs text-ink-500">{Math.round((margin / charged) * 100)}%</p>
                )}
              </div>
              )}
                </>
              )}
              {/* «Nimalar o'tirganini ko'rsam» — the tannarx opened up:
                  every source and type that landed on this client's boxes.
                  A press, not a hover — phones have no hover. Its own row
                  under the three numbers, the grid's full width: inside the
                  cost column it had a third of a 360 px card, and a lot's
                  band words («…; 1–100 · $110/kub», his 2b) broke every
                  three letters. */}
              {full && parts.length > 0 && (
                <details className="col-span-full text-left" data-testid="cost-breakdown">
                  <summary className="cursor-pointer text-xs text-brand-700">
                    {t('costDetail')}
                  </summary>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {parts.map((part, index) => {
                      const band = freightBand(part, group.clientId);
                      const words = band
                        ? tcost('freightBandLine', { source: part.source, type: part.typeName, band })
                        : `${part.source} · ${part.typeName}`;
                      return (
                        <li
                          key={index}
                          className="flex justify-between gap-2"
                          data-testid={band ? 'cost-breakdown-freight' : undefined}
                        >
                          {/* A band line wraps (a long marking or band has
                              no break in it, #400); the plain line keeps its
                              one truncated row. */}
                          <span className={`min-w-0 text-ink-700 ${band ? 'break-words' : 'truncate'}`}>
                            {part.later ? '↪ ' : ''}
                            {band && costDoor && part.batchId && part.batchEnds && mayOpenBatchCard(actor, part.batchEnds) ? (
                              <Link href={batchTabHref(part.batchId, 'xarajat')} className="underline">
                                {words}
                              </Link>
                            ) : (
                              words
                            )}
                          </span>
                          <span className="num shrink-0">${part.usd.toFixed(2)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              )}
            </div>
            {/* Not when the $0 IS the rule: cargo whose money went to the
                truck that bears its price (a false «no costs» sent the
                accountant to type the bill a second time — review). */}
            {full && costUsd === 0 && !followsOf(group)?.allGiven && (
              <p className="text-xs text-warn">⚠️ {t('noCostsYet')}</p>
            )}

            {/* 0104: cartons left THIS truck after its price — short-loaded,
                or scanned aboard and found back at the origin (Q2), or taken
                back by a corrected office count (0112). */}
            {(() => {
              const off = droppedHere.get(group.clientId);
              if (!off) return null;
              const n = off.droppedBoxIds.length;
              return (
                <div className="space-y-1 rounded-lg border border-warn/40 p-2" data-testid="pricing-dropped">
                  <p className="text-xs font-semibold text-warn">
                    {off.dropCause === 'found_back' ? (
                      <WithTruckLabels
                        text={t('droppedFoundBack', { n, origin: off.originCode ?? '—', codes: TRUCKS_SLOT })}
                        labels={labelsOf(off)}
                        empty="—"
                      />
                    ) : off.dropCause === 'taken_back' ? (
                      t('droppedTakenBack', { n })
                    ) : (
                      <WithTruckLabels text={t('droppedShort', { n, codes: TRUCKS_SLOT })} labels={labelsOf(off)} empty="—" />
                    )}
                  </p>
                  {moveDoors(off, id, off.droppedTo)}
                </div>
              );
            })()}

            {(() => {
              const off = grewHere.get(group.clientId);
              if (!off) return null;
              return (
                <p className="rounded-lg border border-warn/40 p-2 text-xs font-semibold text-warn" data-testid="pricing-grew">
                  {t('grewAfterPrice', { n: off.grewBoxIds.length })}
                </p>
              );
            })()}

            {/* …and the other side: a price on ANOTHER truck whose dropped
                cartons ride this one now — they are priced here. */}
            {offElsewhere
              .filter((off) => off.clientId === group.clientId)
              .map((off) => {
                const n = off.droppedTo.find((d) => d.batchId === id)?.boxes ?? off.droppedBoxIds.length;
                return (
                  <div
                    key={off.batchId}
                    className="space-y-1 rounded-lg border border-warn/40 p-2"
                    data-testid="pricing-priced-elsewhere"
                  >
                    <p className="text-xs font-semibold text-warn">
                      {off.dropCause === 'found_back'
                        ? t('pricedElsewhereFoundBack', { n, code: truckName(off.batchCode, off.batchPlate) })
                        : t('pricedElsewhereShort', {
                            code: truckName(off.batchCode, off.batchPlate),
                            usd: money(off.chargedUsd),
                            n,
                          })}{' '}
                      <Link href={`/batches/${off.batchId}/pricing`} className="text-brand-700 underline">
                        {truckName(off.batchCode, off.batchPlate)} →
                      </Link>
                    </p>
                    {moveDoors(off, off.kind === 'partial' ? off.batchId : null, [
                      { batchId: id, code: batch.code, plate: batch.vehiclePlate },
                    ])}
                  </div>
                );
              })}

            {balance && !internal && (
              <p className="text-sm">
                {t('clientBalance')}:{' '}
                <span className={`num font-bold ${balance.balanceUsd > 0.009 ? 'text-bad' : 'text-good'}`}>
                  {money(balance.balanceUsd)}
                </span>
                <Link href={`/finance/${group.clientId}`} className="ml-2 text-xs text-brand-700 underline">
                  {t('openLedger')} →
                </Link>
              </p>
            )}

            {/* Said BEFORE the press (R3a): the price also becomes this
                job's money — its profit, its deferral, the seller's upsale. */}
            {!internal && group.dealCode && (
              <p className="text-xs text-ink-500" data-testid="pricing-to-deal">
                → {t('priceAlsoToDeal', { code: group.dealCode })}
              </p>
            )}
            {[...new Set(group.lots.map((lot) => ownDealOf(lot, group.clientId)))].map((dealId) =>
              dealId ? <ConcessionLines key={dealId} lines={aiDiscounts.get(dealId)} sum /> : null,
            )}
            {(() => {
              if (!dealPriceSight) return null;
              const split = dealSharesOf(group.lots, group.clientId);
              if (split.shares.length === 0) return null;
              const usdOf = (amount: number, currency: string | null) =>
                currency === 'USD' ? money(amount) : `${amount.toFixed(2)} ${currency ?? ''}`;
              // «bu mashinada ≈» on the pre-fill's own basis, per deal and in
              // the total — the figure the table's rows compare with (B1).
              const parts = {
                exact: exactSharesOf(group.lots, group.clientId),
                perKg: (dealId: string) => dealFigures.get(dealId)?.perKg ?? false,
              };
              const rows = split.shares.map((share) => {
                const quote = quoteOf.get(share.dealId);
                const figures = dealFigures.get(share.dealId);
                return {
                  share,
                  quote,
                  figures,
                  expected: quote
                    ? expectedHereFor(quote, share, parts.exact.get(share.dealId), parts.perKg(share.dealId))
                    : null,
                };
              });
              const sum = (pick: (row: (typeof rows)[number]) => number | null) =>
                rows.every((row) => pick(row) !== null)
                  ? rows.reduce((acc, row) => acc + (pick(row) ?? 0), 0)
                  : null;
              const soldUsd = sum((row) =>
                row.quote && row.quote.amount !== null && row.quote.currency === 'USD' ? row.quote.amount : null,
              );
              const floorUsd = sum((row) => row.figures?.floorUsd ?? null);
              const upsaleUsd = sum((row) =>
                row.figures ? Math.max(0, row.figures.clientPriceUsd - row.figures.floorUsd) : null,
              );
              const expectedHere = expectedForDeals(quoteOf, split.shares, split.unlinkedReceipts, parts);
              // Several prixods or several deals: the deals' own totals come
              // FIRST, above the rows (his item 5).
              const many = split.receipts > 1 || split.shares.length > 1;
              return (
                <div className="space-y-1.5 rounded-lg border border-line bg-surface p-2 text-xs" data-testid="pricing-deal-price">
                  {many && (
                    <div className="space-y-0.5 border-b border-line pb-1.5" data-testid="pricing-deal-totals">
                      <p className="font-semibold">
                        📋 {t('dealTotals', { receipts: split.receipts, deals: split.shares.length })}
                      </p>
                      <p>
                        {t('dealTotalSold')}: <b className="num">{soldUsd !== null ? money(soldUsd) : '—'}</b>
                        {' · '}
                        {t('dealTotalHere')}: <b className="num">{expectedHere !== null ? money(expectedHere) : '—'}</b>
                      </p>
                      <p className="text-ink-600">
                        {t('dealTotalFloor')}: <b className="num">{floorUsd !== null ? money(floorUsd) : '—'}</b>
                        {' · '}
                        {t('dealTotalUpsale')}: <b className="num">{upsaleUsd !== null ? money(upsaleUsd) : '—'}</b>
                      </p>
                      {split.unlinkedReceipts > 0 && (
                        <p className="text-warn">⚠ {t('dealUnlinked', { n: split.unlinkedReceipts })}</p>
                      )}
                    </div>
                  )}
                  {rows.map(({ share, quote, figures, expected }) => (
                    <div key={share.dealId} className="space-y-0.5" data-testid="pricing-deal-row">
                      <p>
                        <Link href={`/bitimlar/${share.dealId}`} className="font-mono font-semibold text-brand-700 underline">
                          {share.dealCode ?? '—'}
                        </Link>{' '}
                        {quote && quote.amount !== null
                          ? t('dealSoldPrice', {
                              price: usdOf(quote.amount, quote.currency),
                              measure:
                                quote.m3 !== null || quote.kg !== null
                                  ? ` (${[quote.m3 !== null ? `${quote.m3} m³` : null, quote.kg !== null ? `${quote.kg} kg` : null]
                                      .filter(Boolean)
                                      .join(', ')})`
                                  : '',
                            })
                          : t('dealNoQuote')}
                      </p>
                      <p className="text-ink-600">
                        {t('dealShareHere', { receipts: share.receipts, m3: share.m3, kg: share.kg })}
                        {expected !== null && (
                          <>
                            {' · '}
                            <b data-testid="pricing-deal-expected">{t('dealExpectedHere', { usd: money(expected) })}</b>
                          </>
                        )}
                      </p>
                      <p className="text-ink-500" data-testid="pricing-deal-upsale">
                        {figures
                          ? t('dealFloorUpsale', {
                              floor: money(figures.floorUsd),
                              upsale: money(Math.max(0, figures.clientPriceUsd - figures.floorUsd)),
                            })
                          : t('dealNoFigures')}
                      </p>
                    </div>
                  ))}
                </div>
              );
            })()}
            {!internal && followsOf(group) && (
              <p className="text-xs font-semibold text-ink-700" data-testid="pricing-client-continuation">
                ↪{' '}
                <WithTruckLabels
                  text={t('continuationClient', { n: followsOf(group)!.n, total: followsOf(group)!.total, codes: TRUCKS_SLOT })}
                  labels={followsOf(group)!.labels}
                />
              </p>
            )}
            {!internal && pricedHereBlock(group)}
            {!internal &&
              (() => {
                const split = dealSharesOf(group.lots, group.clientId);
                const candidates = candidatesOf.get(group.clientId)!;
                const prices = pricedHereOf(group.clientId);
                const follows = followsOf(group);
                // A client with two or more of his own deals here gets the
                // table (his 1a); anybody else the single form — for whom one
                // price covers all his cargo here, so a further one IS an extra
                // bill and asks (R3a). One wrapper either way, holding the
                // refusal across a redraw that flips the shape.
                const rows = candidates.ambiguous ? tableRowsFor(group, candidates, split.shares) : null;
                const zeroedHere = zeroedHereOf(group.clientId);
                const reading = pricedHereReading(candidates, prices, zeroedHere);
                return (
                  <ClientPricing
                    shared={{
                      clientId: group.clientId,
                      batchId: id,
                      currencies: currencyCodes,
                      today,
                      dealsSeen: candidates.key,
                      pricesSeen: pricesSeenOf(prices.map((row) => row.id)),
                      secondBill: follows ? { n: follows.n, codes: follows.codes } : null,
                    }}
                    table={
                      rows
                        ? {
                            rows,
                            // Live and zeroed alike: a whole-cargo price the
                            // lost-cargo door lowered to zero covers every
                            // row like a live one, and is said here — never
                            // as each row's own (A1-zeroed-words). Marked, so
                            // a $0 one never hides a row's own live price
                            // from the ask (RVF2-M1).
                            whole: wholeStandingOf(reading).map(({ price, zeroed }) => ({
                              usd: price.usd,
                              zeroed,
                              to: zeroed
                                ? `${zeroedHere.find((row) => row.id === price.id)?.dealCode ?? t('pricedHereNoDeal')} · ${t('truckTableStandsZeroed')}`
                                : (prices.find((row) => row.id === price.id)?.dealCode ?? t('pricedHereNoDeal')),
                            })),
                          }
                        : null
                    }
                    single={
                      rows
                        ? null
                        : {
                            expectedAll: expectedForDeals(quoteOf, split.shares, split.unlinkedReceipts, {
                              exact: exactSharesOf(group.lots, group.clientId),
                              perKg: (dealId) => dealFigures.get(dealId)?.perKg ?? false,
                            }),
                            pricedHere: prices.map((row) => ({ usd: row.usd, dealCode: row.dealCode })),
                            // …and the ones given back to zero, not priced
                            // again since: they ask too (review RVF1-1) —
                            // and are in no `pricesSeen` (A1).
                            zeroedHere: zeroedAskedOf(zeroedHere, prices).map((row) => ({ dealCode: row.dealCode })),
                          }
                    }
                    codes={Object.fromEntries((rows ?? []).map((row) => [row.key, row.code]))}
                  />
                );
              })()}
          </div>
        );
      })}

      {view.unclaimed.lots.length > 0 && (
        <div className="card space-y-2" data-testid="pricing-unclaimed">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <p className="font-bold">❓ {t('unclaimedGroup')}</p>
            {full && (
              <span className="num ml-auto text-sm font-semibold">
                {t('costLabel')}: {money(view.unclaimed.costUsd)}
              </span>
            )}
          </div>
          {lotRows(view.unclaimed.lots)}
          <p className="text-xs text-ink-500">{t('unclaimedPriceLater')}</p>
        </div>
      )}

      {internal && totals.chargedUsd > 0 && (
        // Prices posted on an internal truck before the rule existed. They
        // stay on the ledger (nothing is voided behind anybody's back), and
        // they need a row that says where they came from.
        <div className="card space-y-2" data-testid="pricing-internal-charged">
          <p className="font-bold">{t('internalPricedBefore')}</p>
          <p className="text-xs text-ink-500">{t('internalPricedBeforeHint')}</p>
          <ul className="space-y-1 text-sm">
            {[
              ...view.clients
                .filter((group) => group.chargedUsd > 0)
                .map((group) => ({ clientId: group.clientId, code: group.code, name: group.name, usd: group.chargedUsd })),
              ...view.orphans.map((row) => ({ ...row, usd: row.chargedUsd })),
            ].map((row) => (
              <li key={row.clientId} className="flex items-baseline gap-2">
                <Link href={`/finance/${row.clientId}`} className="font-mono font-bold text-brand-700">
                  {row.code}
                </Link>
                <span className="min-w-0 truncate text-ink-700">{row.name}</span>
                <span className="num ml-auto font-semibold">{money(row.usd)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!internal && view.orphans.length > 0 && (
        <div className="card space-y-2" data-testid="pricing-orphans">
          <p className="font-bold">{t('orphanCharges')}</p>
          <p className="text-xs text-ink-500">{t('orphanChargesHint')}</p>
          <ul className="space-y-2 text-sm">
            {view.orphans.map((row) => {
              // Where the cargo went (0104): it rides another truck now, it
              // stayed on the shelf, or it never was on this one.
              const off = noCargoHere.get(row.clientId);
              return (
                <li key={row.clientId} className="space-y-1" data-testid="pricing-orphan">
                  <div className="flex items-baseline gap-2">
                    <Link href={`/finance/${row.clientId}`} className="font-mono font-bold text-brand-700">
                      {row.code}
                    </Link>
                    <span className="min-w-0 truncate text-ink-700">{row.name}</span>
                    <span className="num ml-auto font-semibold">{money(row.chargedUsd)}</span>
                  </div>
                  {off && (
                    <p className="text-xs text-warn" data-testid="pricing-orphan-fate">
                      {off.droppedTo.length > 0 ? (
                        <WithTruckLabels text={t('orphanWent', { codes: TRUCKS_SLOT })} labels={labelsOf(off)} empty="—" />
                      ) : off.droppedBoxIds.length > 0
                          ? t('orphanStayed')
                          : t('orphanNever')}
                    </p>
                  )}
                  {off && moveDoors(off, null, off.droppedTo)}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
    </BatchCard>
  );
}
