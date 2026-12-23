import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { batches, boxes, clients, crmPeople, receiptLots, receipts } from '../../platform/db/schema';
import { groupParties, lineKey, phoneKey, type CodeOnShelf, type IssueParty, type PartyLine, type PhoneBook } from './party';
import { issuableShelf, ISSUABLE_STATUSES, type ShelfLine } from './shelf';

/**
 * Who is standing at this warehouse waiting for cargo — and off which truck
 * their cargo came (docs/YUK-BERISH.md §2).
 *
 * The owner, handing cargo over (2026-09-14): «topshirish jarayonida AND
 * belgilab keyin klient kodi yozilyabti … spiska tursin isim tel nomer va
 * unga tegishli kodlar … yolchi GS555 700boxes gs777 400 boxes bekzod GS5564
 * 5boxes»; and 2026-12-22: «partiya mashina nomerlari korinadgan … odatda
 * sanab tarqatyabti».
 *
 * So: the list is built from the CARGO, never from the client book. A code
 * with nothing on this shelf is not on it — which is also the whole of the
 * privacy answer to his 3.3a («telefon to'liq ko'rinsin»): a warehouse
 * operator reads the number of the person whose boxes they are about to hand
 * over, and of nobody else. The client book stays behind `clients.view`.
 */

/** A truck some of this shelf's cargo came on. */
export interface ShelfTruck {
  id: string;
  code: string;
  plate: string | null;
  /** The earliest of its cartons still standing here landed then (ISO). */
  landedAt: string | null;
  boxes: number;
}

export interface UnclaimedParty {
  receiptId: string;
  marking: string;
  boxes: number;
}

export interface IssueParties {
  trucks: ShelfTruck[];
  parties: IssueParty[];
  unclaimed: UnclaimedParty[];
}

const phonesOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((phone): phone is string => typeof phone === 'string' && phone.trim() !== '') : [];

/** A shelf line as the counter draws it. */
export function partyLineOf(line: ShelfLine): PartyLine {
  return {
    key: lineKey(line.lotId, line.truckId, line.crateId),
    lotId: line.lotId,
    truckId: line.truckId,
    crateId: line.crateId,
    crateCode: line.crateCode,
    letter: line.letter,
    zh: line.productNameZh,
    ru: line.productNameRu,
    n: line.n,
  };
}

/**
 * How many codes of the whole BOOK carry each of these numbers — the question
 * that tells a family's phone from a placeholder. Asked of every active card
 * and not of the shelf: a number typed on forty cards is five strangers here
 * today (judge ACC-1).
 */
async function phoneBookOf(codes: readonly CodeOnShelf[]): Promise<PhoneBook> {
  const keys = [...new Set(codes.flatMap((code) => [...code.phones, ...code.personPhones].flatMap((p) => phoneKey(p) ?? [])))];
  if (keys.length === 0) return () => 0;
  const rows = (await db.execute(sql`
    SELECT right(regexp_replace(p.phone, '[^0-9]', '', 'g'), 9) AS key, count(DISTINCT c.id)::int AS n
      FROM clients c
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(c.phones) = 'array' THEN c.phones ELSE '[]'::jsonb END) AS p(phone)
     WHERE c.active
     GROUP BY 1
    HAVING right(regexp_replace(min(p.phone), '[^0-9]', '', 'g'), 9) IN (${sql.join(
      keys.map((key) => sql`${key}`),
      sql`, `,
    )})
  `)) as unknown as { key: string; n: number }[];
  const counts = new Map(rows.map((row) => [row.key, Number(row.n)]));
  return (key) => counts.get(key) ?? 0;
}

/**
 * The whole warehouse in one answer: the shelf (one grouped statement), its
 * trucks, its people. Never a query per row (#432). Nothing is cut: the screen
 * searches what it was given, so a slice would answer «not here» about the
 * hundred-and-twenty-first customer.
 */
export async function issueParties(warehouseId: string): Promise<IssueParties> {
  const [shelf, unclaimedRows] = await Promise.all([
    issuableShelf(db, warehouseId, null),
    /**
     * Cargo whose owner is not known yet — a carton carrying only a
     * hand-written marking (his 3.2a: «alohida qator, markasi bilan»). It
     * cannot be handed over from this screen at all, because there is no
     * client to bill or to sign for it; the row is a LINK to the prixod, where
     * somebody with the right to say so names the client first.
     */
    db
      .select({
        receiptId: receipts.id,
        marking: receipts.unclaimedMarking,
        boxes: sql<number>`count(*)`,
      })
      .from(boxes)
      .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
      .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
      .where(
        and(
          eq(boxes.currentWarehouseId, warehouseId),
          inArray(boxes.status, [...ISSUABLE_STATUSES]),
          sql`${receipts.clientId} IS NULL`,
          sql`coalesce(${receipts.unclaimedMarking}, '') <> ''`,
        ),
      )
      .groupBy(receipts.id, receipts.unclaimedMarking)
      .orderBy(sql`count(*) DESC`, receipts.id),
  ]);

  const clientIds = [...new Set(shelf.map((line) => line.clientId))];
  const truckIds = [...new Set(shelf.flatMap((line) => (line.truckId ? [line.truckId] : [])))];
  const [clientRows, truckRows] = await Promise.all([
    clientIds.length
      ? db
          .select({
            clientId: clients.id,
            code: clients.clientCode,
            name: clients.name,
            phones: clients.phones,
            personId: clients.personId,
            personName: crmPeople.name,
            personPhones: crmPeople.phones,
          })
          .from(clients)
          .leftJoin(crmPeople, eq(clients.personId, crmPeople.id))
          .where(inArray(clients.id, clientIds))
      : Promise.resolve([]),
    truckIds.length
      ? db
          .select({ id: batches.id, code: batches.code, plate: batches.vehiclePlate })
          .from(batches)
          .where(inArray(batches.id, truckIds))
      : Promise.resolve([]),
  ]);

  const linesOf = new Map<string, PartyLine[]>();
  for (const line of shelf) {
    const mine = linesOf.get(line.clientId);
    if (mine) mine.push(partyLineOf(line));
    else linesOf.set(line.clientId, [partyLineOf(line)]);
  }
  const codes: CodeOnShelf[] = clientRows.map((row) => {
    const lines = linesOf.get(row.clientId) ?? [];
    return {
      clientId: row.clientId,
      code: row.code,
      name: row.name,
      boxes: lines.reduce((sum, line) => sum + line.n, 0),
      lines,
      phones: phonesOf(row.phones),
      personId: row.personId,
      personName: row.personName,
      personPhones: row.personId ? phonesOf(row.personPhones) : [],
    };
  });

  const trucks: ShelfTruck[] = truckRows
    .map((truck) => {
      const mine = shelf.filter((line) => line.truckId === truck.id);
      const landed = mine.flatMap((line) => (line.landedAt ? [line.landedAt] : [])).sort();
      return { ...truck, landedAt: landed[0] ?? null, boxes: mine.reduce((sum, line) => sum + line.n, 0) };
    })
    // Newest first: the truck being emptied today is the one asked about.
    .sort((a, b) => (b.landedAt ?? '').localeCompare(a.landedAt ?? '') || a.code.localeCompare(b.code));

  return {
    trucks,
    parties: groupParties(codes, await phoneBookOf(codes)),
    unclaimed: unclaimedRows.map((row) => ({
      receiptId: row.receiptId,
      marking: row.marking ?? '',
      boxes: Number(row.boxes),
    })),
  };
}
