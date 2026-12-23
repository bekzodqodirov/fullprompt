import { DOC, docDate } from './labels';
import { and, asc, eq, sql } from 'drizzle-orm';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { db } from '../../platform/db/client';
import {
  clients,
  handovers,
  receiptLots,
  boxes,
  boxMovements,
  warehouses,
} from '../../platform/db/schema';
import { getSetting } from '../../platform/settings/service';
import { cjkSubsetFor, pdfTextCleaner } from '../labels/cjk-font';
import { ISSUE_COUNT_REASON } from '../issue/counted-out';
import { issueStandsSql } from '../issue/stands';
import { lotRuShownSql, lotZhShownSql } from '../receipts/lot-name';
import { clipKeepingCount } from '@/modules/platform/text/label-count';
import { OFFICE_TZ } from '@/modules/platform/time/tashkent';
import { goodsPair } from '../../platform/text/goods-pair';

/** Below this many characters a clipped name stops being one; the row is left to the sheet's edge. */
const ACT_NAME_FLOOR = 8;
/**
 * A carton row's width: the sheet (595 pt) less its indent (60) and the strip
 * no office printer reaches (20). Not the left margin's mirror — a row that
 * ran into the right margin was always printed whole, and still is.
 */
const ACT_ROW_ROOM = 595 - 60 - 20;

/**
 * One carton's row, fitted to the sheet. pdf-lib does not wrap: a row wider
 * than the page is cut by its edge, and an edge cuts the END — on a tarkib's
 * label that is the «+2» the owner asked to see (item 4, 2026-11-10), and a
 * tarkib's names are invoice wording, long by nature. The Russian name gives
 * way instead (`clipKeepingCount`); a row that fits is the row it always was.
 * `fits` is the sheet's own measure, so the rule is testable with no font.
 */
export function actRowText(head: string, zh: string, ru: string | null, fits: (text: string) => boolean): string {
  const pair = goodsPair(zh, ru);
  const row = (name: string | null) =>
    pair.zh === null ? `${head}   ${name ?? ''}` : `${head}   ${zh}${name ? ` (${name})` : ''}`;
  if (!ru || fits(row(ru))) return row(ru);
  // The longest clip that fits — widths only grow with the clip, so bisect.
  let low = ACT_NAME_FLOOR;
  let high = Array.from(ru).length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(row(clipKeepingCount(ru, mid)))) low = mid;
    else high = mid - 1;
  }
  return row(clipKeepingCount(ru, low));
}

/**
 * The cartons an act lists, in the order it lists them. `productNameRu` is the
 * name the screens SHOW (the lot's tarkib while one stands) — swapped in THIS
 * select because the act's font is subset from these very strings: a label
 * read anywhere later would be drawn with glyphs the subset does not hold,
 * which is blanks on a signed paper and no error. Exported so a test reads
 * what the paper prints without parsing a PDF.
 */
export async function handoverActRows(handoverId: string) {
  return db
    .select({
      box: boxes,
      letter: receiptLots.letter,
      productNameZh: sql<string>`${lotZhShownSql(sql`${receiptLots}`)}`,
      productNameRu: sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`,
      /** The keeper COUNTED this carton out: its code is the system's pick, nobody read it (2026-12-22). */
      counted: sql<boolean>`EXISTS (SELECT 1 FROM scan_events ase
        WHERE ase.box_id = ${boxes}.id AND ase.handover_id = ${boxMovements}.ref_id
          AND ase.type = 'issue' AND ase.manual_reason = ${ISSUE_COUNT_REASON})`,
    })
    .from(boxMovements)
    .innerJoin(boxes, eq(boxMovements.boxId, boxes.id))
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    // From the handover's own movements and not its scan events: a carton that
    // came back («Qaytarish») is not on the paper any more.
    .where(
      and(
        eq(boxMovements.refType, 'handover'),
        eq(boxMovements.refId, handoverId),
        eq(boxMovements.cause, 'issued'),
        issueStandsSql('box_movements'),
      ),
    )
    .orderBy(asc(receiptLots.letter), asc(receiptLots.id), asc(boxes.seqInLot));
}

type ActBox = Awaited<ReturnType<typeof handoverActRows>>[number];

/**
 * What the paper lists: a carton by its code when somebody held it, and one
 * line «× 450» for the cartons of a lot that left by a count (docs/YUK-BERISH
 * .md §1). Both sides sign this sheet, and four hundred codes nobody read
 * are four hundred claims nobody can stand behind.
 */
export function actLines(rows: readonly ActBox[]): { code: string | null; n: number; row: ActBox }[] {
  const lines: { code: string | null; n: number; row: ActBox }[] = [];
  const byLot = new Map<string, { code: null; n: number; row: ActBox }>();
  for (const row of rows) {
    if (!row.counted) {
      lines.push({ code: row.box.shortCode, n: 1, row });
      continue;
    }
    const line = byLot.get(row.box.lotId);
    if (line) line.n += 1;
    else {
      const fresh = { code: null, n: 1, row };
      byLot.set(row.box.lotId, fresh);
      lines.push(fresh);
    }
  }
  return lines;
}

/** Handover act PDF (spec 6.7, optional per issue): who took what, signatures. */
export async function buildHandoverAct(handoverId: string): Promise<Uint8Array | null> {
  const handover = await db.query.handovers.findFirst({ where: eq(handovers.id, handoverId) });
  if (!handover) return null;
  const [client, wh] = await Promise.all([
    handover.clientId
      ? db.query.clients.findFirst({ where: eq(clients.id, handover.clientId) })
      : null,
    db.query.warehouses.findFirst({ where: eq(warehouses.id, handover.warehouseId) }),
  ]);
  const boxRows = await handoverActRows(handoverId);

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // HarfBuzz-subsetted (fontkit's subsetter drops CJK glyphs — see cjk-font.ts).
  const cjkBytes = await cjkSubsetFor([
    String(await getSetting('company_name')),
    handover.personName,
    handover.note ?? '',
    client?.name ?? '',
    ...boxRows.flatMap((r) => [r.productNameZh, r.productNameRu ?? '']),
  ]);
  // `subset: false` — the bytes are already a HarfBuzz subset with GSUB cut
  // out; fontkit's subsetter is the one #103 removed (see cjk-font.ts, #881).
  const font = await doc.embedFont(cjkBytes, { subset: false });
  // Everything drawn goes through the cleaner first. This font has NO glyph
  // for any of ў Ў қ Қ ғ Ғ ҳ Ҳ (measured), so a customer or a receiver whose
  // name is written in Uzbek Cyrillic signed an act with their own name
  // printed as blanks — silently, since `.notdef` raises nothing.
  const clean = await pdfTextCleaner();

  // Mutable on purpose: `line` and the signature block must draw on whichever
  // page is current, so a new page swaps the binding they close over.
  let page = doc.addPage([595, 842]); // A4 portrait, pt
  const black = rgb(0, 0, 0);
  let y = 800;
  const newPage = () => {
    page = doc.addPage([595, 842]);
    y = 800;
  };
  // Everything drawn goes through `drawable` first. This font has NO glyph
  // for any of ў Ў қ Қ ғ Ғ ҳ Ҳ (measured), so a customer or a receiver whose
  // name is written in Uzbek Cyrillic signed an act with their own name
  // printed as blanks — silently, since `.notdef` raises nothing.
  const line = (text: string, size = 11, indent = 50) => {
    page.drawText(clean(text), { x: indent, y, size, font, color: black });
    y -= size + 7;
  };

  line(String(await getSetting('company_name')), 16);
  line(DOC.handoverTitle, 12);
  y -= 6;
  // In the warehouse's own zone (docDate's rule, #644) — every place that
  // hands cargo to a client is in Uzbekistan, so this is Tashkent's day; in
  // UTC a handover before 05:00 was signed with yesterday's date (R5).
  line(`Дата: ${docDate(handover.createdAt, wh?.timezone ?? OFFICE_TZ)}    Склад: ${wh?.code ?? ''}`);
  line(`Клиент: ${client ? `${client.clientCode} — ${client.name}` : '—'}`);
  line(`Получил: ${handover.personName}${handover.personPhone ? `   тел: ${handover.personPhone}` : ''}`);
  if (handover.note) line(`Примечание: ${handover.note}`);
  y -= 8;
  line(`Передано коробок: ${boxRows.length}`, 12);
  y -= 4;
  // Every box, every act. This loop used to stop at one page's worth (~33
  // rows) and silently drop the rest — a 50-box handover printed 33 rows and
  // both sides signed an incomplete list. 137 = the 120pt signature floor
  // plus one 17pt row, so a row never invades the signature zone.
  const fits = (text: string) => font.widthOfTextAtSize(clean(text), 10) <= ACT_ROW_ROOM;
  for (const { code, n, row } of actLines(boxRows)) {
    if (y < 137) newPage();
    const lot = `${client?.clientCode ?? ''}-${row.letter ?? ''}`;
    line(
      actRowText(
        code ? `${code}   ${lot}` : `${lot}   × ${n} кор.`,
        row.productNameZh,
        row.productNameRu,
        fits,
      ),
      10,
      60,
    );
  }

  if (y < 120) newPage();
  y = Math.min(y, 110);
  page.drawText(DOC.handedBy, { x: 50, y, size: 11, font, color: black });
  page.drawText(DOC.receivedBy, { x: 330, y, size: 11, font, color: black });

  return doc.save();
}
