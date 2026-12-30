import { createHash } from 'node:crypto';
import type { CalcGoodsFact } from '../calc/intake';
import type { AgentLocale } from './locale';
import { namedOrigins } from './origin';
import { agrees, fig, flat, safeName, sumAll, type ReadingResult, type ReadingRow } from './read-file';
import { READ_LIMITS } from './read-limits';

/**
 * «Faylingizdan shunday o‘qidim» (stage 2a, docs/ai-toliq/qurish/STAGE-2.md §4.4) — several papers made ONE sheet of
 * figures, the sheet drawn for the customer, and the line their «ha» turns it into. All of it code, all of it from
 * typed fields; a figure no paper supports stays absent and the AI asks for it.
 */
export interface ReadSheet {
  attachmentIds: string[];
  rows: { name: string; pieces: number | null; unit: string | null; kg: number | null; netto: boolean }[];
  /** Goods rows beyond the ones kept here. */
  more: number;
  cartons: number | null;
  /** The shipment's BRUTTO (or a weight the paper does not label). Netto alone never stands here — a truck is priced on brutto. */
  kg: number | null;
  /** The netto total, when it is all the paper says. */
  nettoKg: number | null;
  m3: number | null;
  /** Only a place `origin.ts` knows — the word printed on the paper itself is never shown. */
  from: string | null;
  /** Heard in voice notes, not read off a paper: the block says so. Absent = read. */
  heard?: true;
}

export interface SheetPaper {
  attachmentId: string;
  /** Several voice notes made one (`oneSpeech`): all of them. */
  attachmentIds?: string[];
  result: ReadingResult;
}

const SHIPMENT = new Set(['packing_list', 'invoice', 'other']);

/**
 * Voice notes are one conversation, not the pages of one list: «5 kub» in one and «600 kilo» in the next describe the
 * same load, and a figure said again is a correction. So the newest word on each figure stands and nothing is added up.
 */
function oneSpeech<T extends SheetPaper>(said: readonly T[]): T[] {
  if (said.length === 0) return [];
  const newest = [...said].reverse();
  const last = newest[0]!;
  const pick = <V>(of: (r: ReadingResult) => V | null | undefined): V | null => newest.map((n) => of(n.result)).find((v) => v != null) ?? null;
  const rows = pick((r) => (r.rows.length > 0 ? r.rows : null)) ?? [];
  const whole = (cell: (r: ReadingRow) => number | null) => (r: ReadingResult) => sumAll(r.rows.map(cell));
  const total = (key: 'cartons' | 'grossKg' | 'volumeM3', cell: (r: ReadingRow) => number | null) => pick((r) => r.totals?.[key] ?? whole(cell)(r));
  const totals = { cartons: total('cartons', (r) => r.cartons), grossKg: total('grossKg', kgOf), volumeM3: total('volumeM3', (r) => r.volumeM3) };
  return [{ ...last, attachmentIds: said.map((n) => n.attachmentId), result: { ...last.result, rows, totals, fromPlace: pick((r) => r.fromPlace) } }];
}

/** The papers that describe the shipment: a packing list speaks before the invoice of the same goods, any paper before what was only said; the same paper sent twice is one. */
export function shipmentPapers<T extends SheetPaper>(papers: readonly T[]): T[] {
  const about = papers.filter((p) => SHIPMENT.has(p.result.paper));
  if (about.length === 0) return oneSpeech(papers.filter((p) => p.result.paper === 'speech'));
  const packing = about.filter((p) => p.result.paper === 'packing_list');
  const seen = new Set<string>();
  return (packing.length > 0 ? packing : about).filter((p) => {
    const key = JSON.stringify([p.result.rows, p.result.totals]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const kgOf = (r: ReadingRow): number | null => r.grossKg ?? r.plainKg;

/**
 * One total over the papers, or null when they do not support one. A paper's own figure is what it PRINTS, else the sum
 * of its rows when every row states one. One paper: that figure. Several (the pages of one list, two factories' lists):
 * the figures added — unless a total printed on one page is already the whole's, which the rows of all pages show.
 */
function totalOf(papers: readonly SheetPaper[], printed: (r: ReadingResult) => number | null, cell: (r: ReadingRow) => number | null): number | null {
  if (papers.length === 0) return null;
  const each = papers.map((p) => {
    const cut = p.result.flags.cut || p.result.flags.rowsFull;
    return { printed: printed(p.result), sum: cut ? null : sumAll(p.result.rows.map(cell)) };
  });
  if (papers.length === 1) return each[0]!.printed ?? each[0]!.sum;
  const all = sumAll(each.map((e) => e.sum));
  const totals = each.filter((e) => e.printed !== null);
  if (totals.length === 0) return all;
  // A page's total that is the whole list's: the rows of every page add up to it.
  if (totals.length === 1 && all !== null && agrees(all, totals[0]!.printed!)) return totals[0]!.printed;
  // Each paper's total its own: every one is printed or summed, and none contradicts its rows.
  if (each.every((e) => (e.printed ?? e.sum) !== null && (e.printed === null || e.sum === null || agrees(e.sum, e.printed)))) {
    return sumAll(each.map((e) => e.printed ?? e.sum));
  }
  return null;
}

/** Cubes from printed carton sizes — only when the sizes cover exactly the cartons the paper counts. */
function m3OfDims(result: ReadingResult): number | null {
  if (result.dims.length === 0) return null;
  const count = result.dims.reduce((a, d) => a + d.count, 0);
  const cartons = result.totals?.cartons ?? sumAll(result.rows.map((r) => r.cartons));
  if (cartons === null || cartons !== count) return null;
  const m3 = result.dims.reduce((a, d) => a + (d.count * d.lengthCm * d.widthCm * d.heightCm) / 1_000_000, 0);
  return m3 >= 0.001 ? Number(m3.toFixed(3)) : null;
}

/** The one sheet of these papers, or null when there is no figure to confirm. */
export function sheetOf(papers: readonly SheetPaper[]): ReadSheet | null {
  const used = shipmentPapers(papers);
  if (used.length === 0) return null;
  const rows = used.flatMap((p) => p.result.rows);
  const kg = totalOf(used, (r) => r.totals?.grossKg ?? null, kgOf);
  const netto = kg === null ? totalOf(used, () => null, (r) => r.netKg) : null;
  const m3 = totalOf(used, (r) => r.totals?.volumeM3 ?? null, (r) => r.volumeM3) ?? (used.length === 1 ? m3OfDims(used[0]!.result) : null);
  const cartons = totalOf(used, (r) => r.totals?.cartons ?? null, (r) => r.cartons);
  const places = [...new Set(used.flatMap((p) => namedOrigins(p.result.fromPlace).map((o) => o.place)))];
  const sheet: ReadSheet = {
    attachmentIds: used.flatMap((p) => p.attachmentIds ?? [p.attachmentId]),
    rows: rows.slice(0, READ_LIMITS.sheetRows).map((r) => ({
      name: safeName(r.name) ?? safeName(r.nameRu ?? '') ?? '',
      pieces: r.pieces,
      unit: r.unit ? flat(r.unit, 12) : null,
      kg: kgOf(r) ?? r.netKg,
      netto: kgOf(r) === null && r.netKg !== null,
    })),
    more: Math.max(0, rows.length - READ_LIMITS.sheetRows),
    cartons,
    kg,
    nettoKg: netto,
    m3,
    from: places.length === 1 ? places[0]! : null,
    ...(used[0]!.result.paper === 'speech' ? { heard: true as const } : {}),
  };
  const figures = cartons !== null || kg !== null || netto !== null || m3 !== null || rows.some((r) => r.pieces !== null);
  return figures ? sheet : null;
}

interface Words {
  head: string;
  heard: string;
  goods: string;
  pieces: string;
  cartons: string;
  kg: string;
  m3: string;
  netto: string;
  total: string;
  from: string;
  more: (n: number) => string;
  ask: string;
}

/**
 * The block's own words. Persian and Chinese are absent ON PURPOSE (the rule of the holding lines): their wording is
 * approved by the owner first; until then such a chat gets no block, and the AI asks for the figures in text.
 */
const WORDS: Partial<Record<AgentLocale, Words>> = {
  uz: {
    head: 'Faylingizdan shunday o‘qidim:', heard: 'Ovozli xabaringizdan shunday tushundim:', goods: 'tovar', pieces: 'dona', cartons: 'karobka', kg: 'kg', m3: 'm³', netto: 'netto', total: 'Jami', from: 'Qayerdan',
    more: (n) => `+ yana ${n} qator`, ask: 'To‘g‘rimi? To‘g‘ri bo‘lsa «ha» deb yozing, xato bo‘lsa to‘g‘risini yozib yuboring.',
  },
  uz_cyrl: {
    head: 'Файлингиздан шундай ўқидим:', heard: 'Овозли хабарингиздан шундай тушундим:', goods: 'товар', pieces: 'дона', cartons: 'каробка', kg: 'кг', m3: 'м³', netto: 'нетто', total: 'Жами', from: 'Қаердан',
    more: (n) => `+ яна ${n} қатор`, ask: 'Тўғрими? Тўғри бўлса «ҳа» деб ёзинг, хато бўлса тўғрисини ёзиб юборинг.',
  },
  ru: {
    head: 'Вот что я вижу в вашем файле:', heard: 'Вот что я понял из вашего голосового сообщения:', goods: 'товар', pieces: 'шт', cartons: 'коробок', kg: 'кг', m3: 'м³', netto: 'нетто', total: 'Всего', from: 'Откуда',
    more: (n) => `+ ещё строк: ${n}`, ask: 'Верно? Если да — напишите «да», если нет — напишите, что исправить.',
  },
  en: {
    head: 'Here is what I read in your file:', heard: 'Here is what I understood from your voice message:', goods: 'goods', pieces: 'pcs', cartons: 'cartons', kg: 'kg', m3: 'm³', netto: 'net', total: 'Total', from: 'From',
    more: (n) => `+ ${n} more rows`, ask: 'Is this right? If yes, type “yes”; if not, write what to correct.',
  },
};

/** The closing question of every approved block — what tells `ourLineAsks` that a «ha» after it is an answer. */
export const READBACK_ASKS: readonly string[] = Object.values(WORDS).map((w) => w.ask);

/** The block as one message under the per-message limit: names are cut, then rows drop into «+N», until it fits. */
export function readbackBlock(sheet: ReadSheet, locale: AgentLocale): string | null {
  const w = WORDS[locale];
  if (!w) return null;
  for (const [rows, chars] of [[6, 60], [6, 40], [6, 28], [4, 28], [2, 28], [0, 0]] as const) {
    const shown = sheet.rows.slice(0, rows);
    const more = sheet.more + sheet.rows.length - shown.length;
    const totals = [
      sheet.cartons !== null ? `${fig(sheet.cartons)} ${w.cartons}` : null,
      sheet.kg !== null ? `${fig(sheet.kg)} ${w.kg}` : null,
      sheet.nettoKg !== null ? `${fig(sheet.nettoKg)} ${w.kg} (${w.netto})` : null,
      sheet.m3 !== null ? `${fig(sheet.m3)} ${w.m3}` : null,
    ].filter((x) => x !== null);
    const text = [
      sheet.heard ? w.heard : w.head,
      ...shown.map((r) => {
        const figures = [
          r.pieces !== null ? `${fig(r.pieces)} ${r.unit ?? w.pieces}` : null,
          r.kg !== null ? `${fig(r.kg)} ${w.kg}${r.netto ? ` (${w.netto})` : ''}` : null,
        ].filter((x) => x !== null);
        return `• ${flat(r.name, chars) || w.goods}${figures.length > 0 ? ` — ${figures.join(', ')}` : ''}`;
      }),
      ...(more > 0 ? [w.more(more)] : []),
      ...(totals.length > 0 ? [`${w.total}: ${totals.join(' · ')}`] : []),
      ...(sheet.from ? [`${w.from}: ${sheet.from}`] : []),
      w.ask,
    ].join('\n');
    if ([...text].length <= READ_LIMITS.blockChars) return text;
  }
  return null;
}

/**
 * A figure the customer readers take one way only: «2.125 kub» is two cubes and an eighth or two thousand of them to
 * `parseManualFacts`, and it answers neither. A fourth decimal settles it.
 */
const unmistakable = (n: number): string => (/^\d{1,3}\.\d{3}$/u.test(fig(n)) ? `${fig(n)}0` : fig(n));

/**
 * What the «ha» said, for the readers of facts (said.ts): the shipment's brutto, cubes, cartons and origin — in Uzbek
 * Latin whatever the chat's language, a closed vocabulary. Never a goods name (a «poyezd o‘yinchoq» would name the
 * railway), never netto (it is no truck's weight), never money.
 */
export function sheetLine(sheet: ReadSheet): string {
  const totals = [
    sheet.kg !== null ? `${unmistakable(sheet.kg)} kg` : null,
    sheet.m3 !== null ? `${unmistakable(sheet.m3)} kub` : null,
    sheet.cartons !== null ? `${fig(sheet.cartons)} karobka` : null,
  ].filter((x) => x !== null);
  const parts = [totals.length > 0 ? `jami ${totals.join(', ')}` : null, sheet.from ? `qayerdan: ${sheet.from}` : null].filter((x) => x !== null);
  return parts.length > 0 ? `tasdiqlangan: ${parts.join('; ')}` : '';
}

export const sheetMd5 = (sheet: ReadSheet): string => createHash('md5').update(JSON.stringify(sheet)).digest('hex');

/** The stored sheet read back from jsonb — null when it is not one this code can use. */
export function storedSheet(raw: unknown): ReadSheet | null {
  const s = raw as Partial<ReadSheet> | null;
  if (!s || typeof s !== 'object' || !Array.isArray(s.rows) || !Array.isArray(s.attachmentIds)) return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  return {
    attachmentIds: s.attachmentIds.map(String),
    rows: s.rows,
    more: n(s.more) ?? 0,
    cartons: n(s.cartons),
    kg: n(s.kg),
    nettoKg: n(s.nettoKg),
    m3: n(s.m3),
    from: typeof s.from === 'string' ? s.from : null,
    ...(s.heard === true ? { heard: true as const } : {}),
  };
}

/**
 * The confirmed papers' goods as a VED job's lines — by code, from the stored rows, never from the model's words. A
 * line's weight is its NETTO (what the customs door prices); a brutto the paper gives instead is said in the note, never
 * put in the netto's place. A code a MODEL read off a photo or a PDF travels as the model's (`tnvedSource`), so the VED
 * is told to check it; a cell the table reader took exactly is the row's own.
 */
export function goodsOf(papers: readonly (SheetPaper & { exact: boolean })[]): CalcGoodsFact[] {
  return shipmentPapers(papers)
    .flatMap((p) =>
      p.result.rows.map((r): CalcGoodsFact => {
        const netto = r.netKg ?? r.plainKg;
        const note = [
          p.result.paper === 'speech' ? 'ovozli xabardan' : 'fayldan',
          netto === null && r.grossKg !== null ? `brutto ${fig(r.grossKg)} kg` : null,
          r.cartons !== null ? `${fig(r.cartons)} karobka` : null,
          r.unsure ? `noaniq o‘qilgan: ${r.unsure}` : null,
        ].filter((x) => x !== null);
        return {
          name: r.nameRu && r.nameRu !== r.name ? `${r.name} (${r.nameRu})` : r.name,
          quantity: r.pieces,
          weightKg: netto,
          ...(r.unit ? { unit: r.unit } : {}),
          ...(r.volumeM3 !== null ? { volumeM3: r.volumeM3 } : {}),
          ...(r.hsCode ? { tnvedCode: r.hsCode, tnvedSource: p.exact ? ('row' as const) : ('model' as const) } : {}),
          note: note.join('; '),
        };
      }),
    );
}
