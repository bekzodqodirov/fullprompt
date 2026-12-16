/**
 * The words «🧾 Tax refund» says about a TRUCK (0153, his 3a / 4a / 5b —
 * docs/TAX-REFUND-BITIMSIZ.md §J6): the truck card's warning, the second ask
 * at «Jo‘natish», and the three staff Telegram messages (the 10-minute
 * heads-up, «jo‘nadi», and «the papers already went to the agent»).
 *
 * Pure on purpose, its one import (`truckName`) itself import-free: the
 * card's client component (BatchActions) and the server's sweep read the SAME
 * formatter, so the codes a person confirmed on the screen and the codes the
 * server re-counted are cut the same way. Staff Telegram texts are
 * pre-rendered Uzbek (the CargoWaiting precedent, DECISIONS #164); the card's
 * sentence goes through the bundles.
 *
 * The truck is NAMED with its plate — «KA-045 [01A123BC]» (`truckName`, the
 * owner's 2026-12-10) — from `truckCode` + `truckPlate`; the code alone stays
 * the key the rest of the sweep compares. A message is stored as it is sent,
 * so a plate typed afterwards is not on one already written.
 */
import { truckName } from '../../platform/text/truck-name';

/** How many prixod codes a sentence names before it only counts the rest. */
export const TAX_REFUND_CODES_SHOWN = 5;

/** Lines one Telegram message names before it only counts the rest. */
export const TAX_REFUND_LINES = 20;

/**
 * «GS777, GS801, GS900, GS12, GS5 +3» — the codes in their order, cut at
 * `TAX_REFUND_CODES_SHOWN`, the rest counted. The ONE cut for the card's
 * warning, the depart confirm and the «jo‘nadi» message.
 */
export function taxRefundCodesText(codes: readonly string[], shown = TAX_REFUND_CODES_SHOWN): string {
  const head = codes.slice(0, shown).join(', ');
  const rest = codes.length - Math.min(codes.length, shown);
  return rest > 0 ? `${head} +${rest}` : head;
}

/** What one prixod on a truck is called in these messages. */
export interface TaxRefundPrixod {
  /** Client code, else the unclaimed marking, else the prixod's number — the papers' own order. */
  code: string;
  /** The prixod's number (R-…), when it has one. */
  number: string | null;
  /** The goods, «first +N» over goods KINDS (`lotGoodsKindsSql`), or '' when none could be named. */
  goods: string;
  /** Its cartons on THIS truck. */
  cartons: number;
}

/** «GS777 (R-00012) · Kurtka +1 · 3 kor.» */
export function taxRefundPrixodLine(p: TaxRefundPrixod): string {
  const head = p.number ? `${p.code} (${p.number})` : p.code;
  return [head, p.goods || null, `${p.cartons} kor.`].filter((part): part is string => part !== null).join(' · ');
}

function linkLine(link: string): string {
  return `🔗 ${link}`;
}

/**
 * The 10-minute heads-up (his 3a): the truck, its two ends, the tax-refund
 * prixods this message is the first to name, and the question. The link is
 * the LAST line, so the drain lifts it into «↗️ Ochish» (staff-html.ts).
 * `total` is how many tax-refund prixods the truck carries in all: when the
 * message names fewer (the rest were named by an earlier sweep), it says so.
 */
export function taxRefundTruckText(input: {
  truckCode: string;
  truckPlate: string | null;
  originName: string;
  destName: string;
  prixods: readonly TaxRefundPrixod[];
  total: number;
  link: string;
}): string {
  const lines = [`🧾 Tax refund — ${truckName(input.truckCode, input.truckPlate)} (${input.originName} → ${input.destName}):`];
  for (const p of input.prixods.slice(0, TAX_REFUND_LINES)) lines.push(`• ${taxRefundPrixodLine(p)}`);
  if (input.prixods.length > TAX_REFUND_LINES) lines.push(`… yana ${input.prixods.length - TAX_REFUND_LINES} ta`);
  if (input.total > input.prixods.length) lines.push(`(bu mashinada jami ${input.total} ta tax refund prixod)`);
  lines.push('Hujjatlari tayyormi?');
  lines.push(linkLine(input.link));
  return lines.join('\n');
}

/**
 * «🧾 KA-045 jo‘nadi — ichida 3 ta tax refund prixod: GS777, … Agentga hujjatlar yuborildimi?» (his 4a).
 * `count` is the PRIXODS and `codes` the distinct client codes they carry: two
 * tax-refund prixods of one client are «2 ta» naming one code — the number the
 * truck card's warning and the depart confirm print (`taxRefundOnTruck`'s
 * `count`), never the length of the code list.
 */
export function taxRefundDepartedText(input: {
  truckCode: string;
  truckPlate: string | null;
  count: number;
  codes: readonly string[];
  link: string;
}): string {
  return [
    `🧾 ${truckName(input.truckCode, input.truckPlate)} jo‘nadi — ichida ${input.count} ta tax refund prixod: ${taxRefundCodesText(input.codes)}`,
    'Agentga hujjatlar yuborildimi?',
    linkLine(input.link),
  ].join('\n');
}

/** «2026-11-30» → «30.11» — the tick's own grain is a DATE. */
export function taxRefundDayMonth(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? `${m[3]}.${m[2]}` : day;
}

/**
 * The after-papers message (§J3): a prixod's mark changed while its cartons
 * ride a truck whose papers already went to the agent — both directions.
 */
export function taxRefundAfterPapersText(input: {
  code: string;
  number: string | null;
  on: boolean;
  truckCode: string;
  truckPlate: string | null;
  sentToAgentAt: string;
  link: string;
}): string {
  const head = input.number ? `${input.code} (${input.number})` : input.code;
  return [
    `🧾 ${head} tax refund belgisi ${input.on ? 'qo‘yildi' : 'olib tashlandi'} — ${truckName(input.truckCode, input.truckPlate)} hujjatlari agentga ${taxRefundDayMonth(input.sentToAgentAt)} yuborilgan, invoys/packing listni qayta yuklab, agentga qayta yuboring`,
    linkLine(input.link),
  ].join('\n');
}
