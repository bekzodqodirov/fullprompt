import { roundKg, roundM3, sumRounded } from '../telegram/format';
import { fillCount, type NotificationLabels } from './labels';

/**
 * «Prixod keldi» — the ONE message a prixod's seller gets (the owner,
 * 2026-11-11: «prixod kelganda … 2 marta sms boryabti … prixod keldi desin
 * sotuvchiga klient karobka soni tovar nomlari kg kub shunda ikta button
 * bolsin file qoshish va bitim biriktirish»; docs/PRIXOD-XABARI.md §C).
 *
 * Before this the seller of a deal-less prixod was told twice: once by
 * `ReceiptConfirmed` («📥 Prixod …») and once by price control's alert
 * (`UnlinkedCargo` / `UnquotedCargo`). The alert EVENTS are still emitted —
 * the owner's automation rules listen to them — but they write no rows any
 * more: the `ReceiptConfirmed` row carries what both said.
 *
 * Everything that decides «is this row the new message» lives here, in a leaf
 * the recipients, the renderer, the open button's label and the bot's button
 * row all ask (#513): `payload.dealState` is one of the four strings. A row
 * written before this release has none, and renders, counts and behaves
 * exactly as it always did (#688's rule about old payloads).
 */
export const RECEIPT_DEAL_STATES = ['none', 'attachable', 'unpriced', 'priced'] as const;

/**
 * What the prixod's deal looked like the moment the fact was written:
 *   none       — no deal of its client's on the prixod, and the client has no
 *                open deal worth attaching to (one with a price or a goods list);
 *   attachable — no deal on the prixod, the client has such open deals;
 *   unpriced   — on a deal of its client's that carries no price;
 *   priced     — on a priced deal of its client's.
 * «A deal of its client's» is `ownDealOf`'s rule (finance/truck-deal.ts): a
 * deal left behind by a client correction belongs to somebody else's job and
 * is no deal here.
 */
export type ReceiptDealState = (typeof RECEIPT_DEAL_STATES)[number];

export function isReceiptDealState(value: unknown): value is ReceiptDealState {
  return typeof value === 'string' && (RECEIPT_DEAL_STATES as readonly string[]).includes(value);
}

/** The types a «Prixod keldi» row may be written under (see `arrivalAlertOf`). */
const ARRIVAL_ROW_TYPES: readonly string[] = ['ReceiptConfirmed', 'UnlinkedCargo', 'UnquotedCargo'];

/** THE predicate: is this notification row the new one-message prixod? */
export function isReceiptArrival(type: string, payload: Record<string, unknown>): boolean {
  return ARRIVAL_ROW_TYPES.includes(type) && isReceiptDealState(payload.dealState);
}

/**
 * The alarm a state stands for — the event price control emits for it, and
 * the type the folded row is ALSO heard under. A Record over the states, so a
 * fifth state is a compile error until somebody says what it alarms.
 */
const ARRIVAL_ALERT: Record<ReceiptDealState, 'UnlinkedCargo' | 'UnquotedCargo' | null> = {
  none: 'UnquotedCargo',
  attachable: 'UnlinkedCargo',
  unpriced: 'UnquotedCargo',
  priced: null,
};

export function alertOfDealState(state: ReceiptDealState): 'UnlinkedCargo' | 'UnquotedCargo' | null {
  return ARRIVAL_ALERT[state];
}

/**
 * The alarm folded into a `ReceiptConfirmed` EVENT — null for an old event, a
 * priced prixod, and the claim door (`via: 'assign'`): giving unclaimed cargo
 * its owner has never run price control, emits no alert event, and must not
 * start alarming the admins about cargo that came weeks ago.
 */
export function arrivalAlertOf(payload: Record<string, unknown>): 'UnlinkedCargo' | 'UnquotedCargo' | null {
  if (!isReceiptDealState(payload.dealState) || payload.via === 'assign') return null;
  return ARRIVAL_ALERT[payload.dealState];
}

/** Does the card link open the prixod AT its deal picker («🔗 Bitim biriktirish»)? */
export function arrivalOpensDealPicker(type: string, payload: Record<string, unknown>): boolean {
  return isReceiptArrival(type, payload) && (payload.dealState === 'none' || payload.dealState === 'attachable');
}

/** The anchor of the prixod card's deal block. */
export const RECEIPT_DEAL_ANCHOR = 'bitim';

/**
 * «Bitimsiz / hisobsiz yuk» (0153, docs/TAX-REFUND-BITIMSIZ.md §J8): the state the
 * confirm's transaction read (`receiptDealInTx`, wms/receipts/deal-state.ts) rides
 * on the row as `payload.calcState`. Spelled out here because platform never
 * imports wms; a unit test pins this list to the sentence's own `CALC_STATES`.
 * A row WITHOUT the field — every row written before 0153, and every row a
 * server one migration behind writes — keeps today's words and keyboard (#688).
 */
export const ARRIVAL_CALC_STATES = ['no_deal', 'closed', 'in_calc', 'ok', 'no_calc'] as const;
export type ArrivalCalcState = (typeof ARRIVAL_CALC_STATES)[number];

export function arrivalCalcStateOf(payload: Record<string, unknown>): ArrivalCalcState | null {
  const value = payload.calcState;
  return typeof value === 'string' && (ARRIVAL_CALC_STATES as readonly string[]).includes(value)
    ? (value as ArrivalCalcState)
    : null;
}

/**
 * The «🧮 Hisoblatish» button's words — the bot's own word (the staff bot's
 * «🧮 Hisoblatish» door), a constant like «📎 Fayl qo‘shish»: Telegram buttons
 * are the bot's vocabulary, not the reader's (§J0.3).
 */
export const RECEIPT_HISOB_BUTTON = '🧮 Hisoblatish';

/** Where the button goes — the send page (§J9), never a callback (#939). */
export function receiptHisobPath(receiptId: string): string {
  return `/receipts/${receiptId}/hisob`;
}

/**
 * Does this «Prixod keldi» offer «🧮 Hisoblatish»? Only a new-shape row that
 * carries the state, and only where a calculation is the answer: a deal-less
 * prixod whose client has no calculation on another card (one that has is told
 * «shu bitimga biriktiring» — a second VED job for one cargo is the duplicate
 * his rota pays for, §J7), or an own deal priced by nothing a calculation wrote.
 */
export function arrivalWantsHisob(type: string, payload: Record<string, unknown>): boolean {
  if (!isReceiptArrival(type, payload)) return false;
  const state = arrivalCalcStateOf(payload);
  return (state === 'no_deal' && typeof payload.calcElsewhere !== 'string') || state === 'no_calc';
}

interface ArrivalLot {
  letter?: unknown;
  productNameZh?: unknown;
  productNameRu?: unknown;
  boxCount?: unknown;
  totalWeightKg?: unknown;
  totalVolumeM3?: unknown;
}

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * A prixod's totals AS ITS LINES PRINT: every lot rounded the way the line
 * shows it (kilos to two places, cubic metres to three — the customer's push
 * prints the same), then summed and rounded again, so «Jami» is what a person
 * adding the lines up gets. The alert's own totals were raw float sums
 * («12.450000000000001 kg»).
 */
export function arrivalTotals(lots: readonly ArrivalLot[]): { boxCount: number; weightKg: number; volumeM3: number } {
  return {
    boxCount: lots.reduce((sum, lot) => sum + num(lot.boxCount), 0),
    weightKg: sumRounded(lots.map((lot) => num(lot.totalWeightKg)), roundKg),
    volumeM3: sumRounded(lots.map((lot) => num(lot.totalVolumeM3)), roundM3),
  };
}

/** Lot lines drawn before «… yana N ta» — a prixod of forty goods must not be refused whole by Telegram. */
export const ARRIVAL_LOTS_SHOWN = 12;

/**
 * The deal line of a row that carries the 0153 state — ONE sentence per state, in
 * the reader's language. The words name the deal and never a figure (law 4).
 */
function calcDealLine(state: ArrivalCalcState, payload: Record<string, unknown>, L: NotificationLabels): string | null {
  const code = typeof payload.dealCode === 'string' ? payload.dealCode : '';
  switch (state) {
    case 'no_deal': {
      const where = typeof payload.calcDealCode === 'string' ? payload.calcDealCode : '';
      if (payload.calcElsewhere === 'deal' || payload.calcElsewhere === 'lead') {
        const mark = payload.calcElsewhereDone === true ? '✔' : '⏳';
        const words = payload.calcElsewhere === 'deal' ? L.arrivalCalcElsewhereDeal : L.arrivalCalcElsewhereLead;
        return `${mark} ${words.replace('{code}', where)}`;
      }
      const open = Array.isArray(payload.openDealCodes) ? (payload.openDealCodes as unknown[]).map(String).join(', ') : '';
      return `❌ ${L.arrivalCalcNoDeal}` + (open ? `\n${L.openDealsWord}: ${open}` : '');
    }
    case 'in_calc':
      return `⏳ ${L.arrivalCalcInCalc.replace('{code}', code)}`;
    case 'ok':
    case 'closed':
      // A standing «Готово» answer makes the state `ok` and never writes the
      // card, so `ok` on a quote-less card is ordinary — and that card still
      // needs its number: yesterday's «💰 narx qo‘ying» stays (the price
      // control's alarm is folded into this one row; the as-built review
      // found it silenced). A won or lost deal the same.
      if (payload.dealState === 'unpriced') return `💰 ${L.arrivalUnpriced.replace('{code}', code)}`;
      return code ? `🔗 ${L.arrivalDeal.replace('{code}', code)}` : null;
    case 'no_calc':
      // `dealState` already says which: a number on the card (priced) is one
      // somebody TYPED — a calculation's number would have made the state `ok`.
      return `⚠️ ${(payload.dealState === 'priced' ? L.arrivalCalcTyped : L.arrivalCalcNoPrice).replace('{code}', code)}`;
  }
}

function dealLine(payload: Record<string, unknown>, L: NotificationLabels): string | null {
  const calc = arrivalCalcStateOf(payload);
  if (calc) return calcDealLine(calc, payload, L);
  const code = typeof payload.dealCode === 'string' ? payload.dealCode : '';
  switch (payload.dealState as ReceiptDealState) {
    case 'none':
      return `⚠️ ${L.arrivalNoDeal}`;
    case 'attachable': {
      const open = Array.isArray(payload.openDealCodes) ? (payload.openDealCodes as unknown[]).map(String).join(', ') : '';
      return `📎 ${L.unlinkedMark}` + (open ? `\n${L.openDealsWord}: ${open}` : '');
    }
    case 'unpriced':
      return `💰 ${L.arrivalUnpriced.replace('{code}', code)}`;
    case 'priced':
      return code ? `🔗 ${L.arrivalDeal.replace('{code}', code)}` : null;
  }
}

/**
 * The message, in the reader's language. Pure: the same payload renders the
 * same words for the seller, for an admin who hears it as the alarm, and for
 * an edit of a sent copy.
 *
 * The LAST line is the card link, alone — the drain lifts it into the URL
 * button (`takeOwnLink`), and where it cannot (a non-https APP_URL, a refused
 * button) the link stays readable in the text.
 */
export function receiptArrivalText(
  payload: Record<string, unknown>,
  L: NotificationLabels,
  appUrl: string,
): string {
  const lots = Array.isArray(payload.lots) ? (payload.lots as ArrivalLot[]) : [];
  const head = payload.via === 'assign' ? L.receiptAssigned : L.receiptArrived;
  const lines: string[] = [
    `📥 ${head} — ${String(payload.number ?? '')}`,
    `${L.client}: ${String(payload.clientCode ?? '—')} (${String(payload.clientName ?? '—')})`,
  ];
  // The admins' fallback copy: why it came to them (`buildRecipients`).
  if (payload.sellerReach === 'none') lines.push(`👤 ${L.arrivalNoSeller}`);
  else if (payload.sellerReach === 'no_chat') {
    lines.push(`👤 ${L.arrivalSellerUnreachable.replace('{name}', String(payload.sellerName ?? '—'))}`);
  }
  const deal = dealLine(payload, L);
  if (deal) lines.push(deal);
  lines.push(`${L.warehouse}: ${String(payload.warehouseCode ?? '')}`, '');
  for (const lot of lots.slice(0, ARRIVAL_LOTS_SHOWN)) {
    const ru = typeof lot.productNameRu === 'string' && lot.productNameRu ? ` (${lot.productNameRu})` : '';
    lines.push(
      `${String(lot.letter ?? '')} — ${String(lot.productNameZh ?? '')}${ru}: ` +
        `${num(lot.boxCount)} ${L.boxesShort}, ${roundKg(num(lot.totalWeightKg))} ${L.kg}, ${roundM3(num(lot.totalVolumeM3))} ${L.m3}`,
    );
  }
  if (lots.length > ARRIVAL_LOTS_SHOWN) lines.push(fillCount(L.andMore, lots.length - ARRIVAL_LOTS_SHOWN));
  if (lots.length > 1) {
    const total = arrivalTotals(lots);
    lines.push(`${L.totalWord}: ${total.boxCount} ${L.boxesShort} · ${total.weightKg} ${L.kg} · ${total.volumeM3} ${L.m3}`);
  }
  const anchor = arrivalOpensDealPicker('ReceiptConfirmed', payload) ? `#${RECEIPT_DEAL_ANCHOR}` : '';
  lines.push('', `${appUrl}/receipts/${String(payload.receiptId ?? '')}${anchor}`);
  return lines.join('\n');
}
