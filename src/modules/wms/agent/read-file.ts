import { readGoodsFile } from '../deals/goods-file';
import type { GoodsRow, WeightKind } from '../deals/goods-import';
import { confirmVerdict } from './confirm';
import { READ_LIMITS } from './read-limits';

/**
 * What a reading IS (stage 2a, docs/ai-toliq/qurish/STAGE-2.md §4.2): typed fields and nothing else — a file's raw text
 * is stored nowhere and shown to no later model. The table reader, the model reader and (2b) a voice note's extraction
 * all fill this one shape, so the read-back, the checklist and the card have one input.
 */
export const PAPERS = ['packing_list', 'invoice', 'product_photo', 'carton_label', 'payment_receipt', 'talking', 'speech', 'other'] as const;
export type Paper = (typeof PAPERS)[number];

export interface ReadingRow {
  name: string;
  nameRu: string | null;
  pieces: number | null;
  /** The unit `pieces` is counted in when the paper names one other than pieces («м2», «пар»). */
  unit: string | null;
  cartons: number | null;
  /** The line's weight: brutto, netto, and one the paper calls only «weight». */
  grossKg: number | null;
  netKg: number | null;
  plainKg: number | null;
  volumeM3: number | null;
  hsCode: string | null;
  unsure: string | null;
}

export interface ReadingTotals {
  cartons: number | null;
  grossKg: number | null;
  volumeM3: number | null;
}

export interface CartonSize {
  count: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface ReadingResult {
  paper: Paper;
  summary: string;
  rows: ReadingRow[];
  /** As PRINTED on the paper (or the sheet's own column sums, read exactly) — never a sum the model made. */
  totals: ReadingTotals | null;
  dims: CartonSize[];
  fromPlace: string | null;
  toPlace: string | null;
  /** For the VED's note alone: never a figure of ours, never printed to the customer. */
  invoiceTotal: number | null;
  currency: string | null;
  notes: string | null;
  flags: { rowsFull: boolean; cut: boolean; totalsDiffer: boolean };
  /** Read off a video's stills: how long it is, and whether it carries sound. */
  video?: { seconds: number | null; sound: boolean };
  /** What was said, as the speech service wrote it down (hear.ts) — the customer's words, with a machine's mistakes. */
  heard?: { text: string; language: string | null };
}

/** A video whose sound nobody has listened to. */
export const unheard = (r: ReadingResult | null): boolean => r?.video?.sound === true && !r.heard;

/** Text off a paper cut to `max` code points, one line, no control or direction-changing characters. */
export function flat(text: string | null | undefined, max: number): string {
  const one = (text ?? '')
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const chars = [...one];
  return chars.length <= max ? one : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** A link, an @mention, a phone-shaped run, an e-mail or a money mark — none of them is a goods name's to carry. */
const NOT_A_NAME = /https?:|www\.|\.(?:com|ru|uz|cn|net|org|me|io|shop)\b|@|t\.me|(?:\+?\d[\s()-]?){9,}|[$€¥₽£]|(?:usd|rmb|cny|yuan|dollar|so['‘’ʻ`]?m|сум|юан|доллар|руб)/iu;

/**
 * A goods name as it may be printed back to the customer: at most sixty characters, and null when it carries what a
 * name does not — the wall a line injected into a file's cell meets first (the policy is the second).
 */
export function safeName(name: string): string | null {
  const one = flat(name, READ_LIMITS.nameChars);
  return one === '' || !/\p{L}/u.test(one) || NOT_A_NAME.test(name) ? null : one;
}

const pos = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);

/** Σ of figures, exact to 12 significant digits (0.1 + 0.2), or null when one of them is missing. */
export function sumAll(figures: readonly (number | null)[]): number | null {
  if (figures.length === 0 || figures.some((f) => f === null)) return null;
  return Number((figures as number[]).reduce((a, b) => a + b, 0).toPrecision(12));
}

/** The same figure as far as a paper's rounding goes: within half a percent, or one in the last printed place. */
export function agrees(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 0.005);
}

/** Do the rows contradict what the paper prints under them? Only where every row states the figure. */
export function totalsDiffer(rows: readonly ReadingRow[], totals: ReadingTotals | null): boolean {
  if (!totals) return false;
  const off = (figures: (number | null)[], total: number | null) => {
    const sum = sumAll(figures);
    return total !== null && sum !== null && !agrees(sum, total);
  };
  return (
    off(rows.map((r) => r.cartons), totals.cartons) ||
    off(rows.map((r) => r.grossKg), totals.grossKg) ||
    off(rows.map((r) => r.volumeM3), totals.volumeM3)
  );
}

function rowOf(g: GoodsRow, kind: WeightKind): ReadingRow {
  const kg = pos(g.weightKg);
  return {
    name: flat(g.description, 300),
    nameRu: null,
    pieces: pos(g.quantity),
    unit: g.unit,
    cartons: null,
    grossKg: kind === 'gross' ? kg : null,
    netKg: kind === 'net' ? kg : null,
    plainKg: kind === 'gross' || kind === 'net' ? null : kg,
    volumeM3: pos(g.volumeM3),
    hsCode: g.tnvedCode,
    unsure: null,
  };
}

/**
 * A spreadsheet read EXACTLY, with no model: only the simple file — one goods sheet whose header the reader found,
 * nothing else worth reading in the book, no row cut or passed over. Null sends the file to the model reader, which
 * sees every sheet as text. The rows come from the cells and the totals are their own columns' sums.
 */
export async function readTable(body: Buffer, contentType: string): Promise<ReadingResult | null> {
  const read = await readGoodsFile(body, contentType).catch(() => null);
  if (!read || read.kind !== 'goods') return null;
  if (read.stoppedShort || read.textCut || read.cellsCut || read.moreSheets.length > 0 || read.text.trim() !== '') return null;
  // A total row or a footer passed over is no loss; a subtotal means groups the exact reader does not keep apart.
  if (read.dropped.some((d) => d.why === 'subtotal')) return null;
  const rows = read.goods.map((g) => rowOf(g, read.weightKind));
  const packing = read.shape === 'packing';
  return {
    paper: packing ? 'packing_list' : 'invoice',
    summary: '',
    rows,
    totals: { cartons: null, grossKg: pos(read.grossKg) ?? sumAll(rows.map((r) => r.grossKg)), volumeM3: pos(read.volumeM3) ?? sumAll(rows.map((r) => r.volumeM3)) },
    dims: [],
    fromPlace: null,
    toPlace: null,
    invoiceTotal: null,
    currency: null,
    notes: null,
    flags: { rowsFull: false, cut: false, totalsDiffer: false },
  };
}

const PAPER_WORD: Record<Paper, string> = {
  packing_list: 'packing list',
  invoice: 'invoys',
  product_photo: 'tovar rasmi (hujjat emas)',
  carton_label: 'karobka yorlig‘i',
  payment_receipt: 'to‘lov cheki — «to‘lov qabul qilindi» DEMA, pulni odam tekshiradi',
  talking: 'odam kameraga gapiryapti',
  speech: 'ovozli xabar',
  other: 'boshqa hujjat',
};

/** A figure as a person writes it: no trailing zeros, never an exponent. */
export const fig = (n: number): string => String(Number(n.toFixed(3)));

/** «video, 42 soniya», and what the model must not pretend about its sound; null for a file that is no video. */
const videoWords = (r: ReadingResult): string | null =>
  r.video ? `video${r.video.seconds !== null ? `, ${Math.max(1, Math.round(r.video.seconds))} soniya` : ''}` : null;

/** One row in words — for the run and for the card. */
function rowWords(r: ReadingRow): string {
  const kg = r.grossKg ?? r.plainKg ?? r.netKg;
  return [
    safeName(r.nameRu ?? r.name) ?? 'tovar',
    r.pieces !== null ? `${fig(r.pieces)} ${r.unit ? flat(r.unit, 12) : 'dona'}` : null,
    r.cartons !== null ? `${fig(r.cartons)} karobka` : null,
    kg !== null ? `${fig(kg)} kg${r.grossKg === null && r.plainKg === null ? ' netto' : ''}` : null,
    r.volumeM3 !== null ? `${fig(r.volumeM3)} m³` : null,
  ]
    .filter((x): x is string => x !== null)
    .join(', ');
}

/** What a run is shown of a reading: code-built words of typed fields, never the file's own text. */
export function readingBody(result: ReadingResult): string {
  const t = result.totals;
  const totals = t
    ? [
        t.cartons !== null ? `${fig(t.cartons)} karobka` : null,
        t.grossKg !== null ? `${fig(t.grossKg)} kg` : null,
        t.volumeM3 !== null ? `${fig(t.volumeM3)} m³` : null,
      ].filter((x) => x !== null)
    : [];
  const summary = safeName(result.summary) ? flat(result.summary, 200) : '';
  const film = videoWords(result);
  const out = [
    ...(film ? [`${film} (kadrlaridan o‘qildi)`] : []),
    ...(result.heard ? [`OVOZDAN ESHITILDI (yozib olishda xato bo‘lishi mumkin): «${result.heard.text}»`] : []),
    ...(result.heard && confirmVerdict(result.heard.text) === 'yes' ? ['«ha» ni OVOZDA aytdi — raqamlar tasdig‘i uchun «ha» deb YOZISHI kerak, shuni so‘ra'] : []),
    ...(unheard(result) ? ['ovozi ESHITILMAGAN — eshitgandek gapirma; gapirgan bo‘lsa, aytganini yozib yuborishini so‘ra'] : []),
    `${PAPER_WORD[result.paper]}${result.rows.length > 0 ? ` · ${result.rows.length} qator` : ''}`,
    ...(summary ? [`mazmuni: ${summary}`] : []),
    ...(totals.length > 0 ? [`jami ${totals.join(', ')}`] : []),
    ...(result.rows.length > 0 ? [`qatorlar: ${result.rows.map(rowWords).join('; ')}`] : []),
    ...(result.flags.totalsDiffer ? ['qatorlar yig‘indisi hujjatdagi jamiga to‘g‘ri kelmaydi'] : []),
    ...(result.flags.rowsFull || result.flags.cut ? ['hujjat to‘liq o‘qilmagan'] : []),
  ].join(' · ');
  return flat(out, READ_LIMITS.bodyChars);
}

/** The short line his card prints under a file. */
export function readingCardLine(result: ReadingResult): string {
  const t = result.totals;
  return [
    videoWords(result),
    result.video && result.paper === 'speech' ? null : PAPER_WORD[result.paper].split(' — ')[0]!,
    result.rows.length > 0 ? `${result.rows.length} qator` : null,
    t?.cartons != null ? `${fig(t.cartons)} karobka` : null,
    t?.grossKg != null ? `${fig(t.grossKg)} kg` : null,
    t?.volumeM3 != null ? `${fig(t.volumeM3)} m³` : null,
    unheard(result) ? 'ovozi eshitilmadi' : null,
    result.heard ? `🗣 «${flat(result.heard.text, 300)}»` : null,
  ]
    .filter((x): x is string => x !== null)
    .join(' · ');
}
