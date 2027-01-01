import { sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { getSetting } from '@/modules/platform/settings/service';
import { pushLotName } from '../notices/client-text';
import { clientAskFacts } from '../receipts/client-confirm';
import { clientSideOn, clientSides } from '../receipts/client-side';
import { asksInvoice, mayChoose, wantsInvoice, type ClientSide } from '../receipts/client-side-rules';
import { lotCheckViewsFor } from '../receipts/lot-check';
import { clientConfirmsReady } from '../receipts/lot-check-ready';
import { lotAskableSql } from '../receipts/lot-check-sql';

/**
 * The client's prixods still in China, each with what is asked of him (0183): the same question, tag and answer as the
 * message in the bot. Field by field on purpose — a fact the staff's side grows later must not reach a phone by itself.
 */
export interface CabinetPrixod {
  receiptId: string;
  number: string | null;
  warehouse: string;
  lots: { letter: string | null; name: string; boxes: number; kg: number; m3: number; goods: { name: string; pieces: number | null }[] }[];
  /** `ask` = his ✅ / ❌ is wanted (with the tag it vouches for); `yes` / `no` = what he said; null = nothing to ask. */
  check: { state: 'ask'; tag: string } | { state: 'yes' } | { state: 'no' } | null;
  customs: ClientSide['customs'];
  said: ClientSide['said'];
  /** null = his invoice is not needed. */
  invoice: ClientSide['invoice'] | null;
  mayChoose: boolean;
  maySend: boolean;
}

const SHOWN = 20;

export async function cabinetPrixods(clientIds: readonly string[]): Promise<Map<string, CabinetPrixod[]>> {
  const out = new Map<string, CabinetPrixod[]>();
  if (clientIds.length === 0 || !(await clientSideOn())) return out;
  const rows = (await db.execute(sql`
    SELECT r.id::text AS id FROM receipts r
     WHERE r.client_id IN (${sql.join(clientIds.map((id) => sql`${id}::uuid`), sql`, `)})
       AND r.status = 'confirmed' AND r.voided_at IS NULL
       AND EXISTS (SELECT 1 FROM receipt_lots l WHERE l.receipt_id = r.id AND ${lotAskableSql(sql`l`)})
     ORDER BY r.received_at DESC, r.id LIMIT ${SHOWN}
  `)) as unknown as { id: string }[];
  const ids = [...rows].map((row) => row.id);
  const sides = await clientSides(ids);
  const asking = (await getSetting('client_confirm_on_receipt')) === true && (await clientConfirmsReady());
  const all = (await Promise.all(ids.map((id) => clientAskFacts(id)))).flatMap((facts) => ('skip' in facts ? [] : [facts]));
  const views = await lotCheckViewsFor(all.flatMap((facts) => facts.lots.map((lot) => lot.lotId)));
  for (const facts of all) {
    const side = sides.get(facts.receiptId);
    if (!side) continue;
    const mine = facts.lots.map((lot) => views.get(lot.lotId));
    const check: CabinetPrixod['check'] = mine.some((view) => view?.client?.vetoes)
      ? { state: 'no' }
      : mine.every((view) => view?.client?.verdict === 'yes' && view.client.holds)
        ? { state: 'yes' }
        : asking && mine.some((view) => view?.askable && (view.state === 'none' || view.state === 'stale'))
          ? { state: 'ask', tag: facts.tag }
          : null;
    const list = out.get(facts.clientId) ?? [];
    list.push({
      receiptId: facts.receiptId,
      number: facts.receiptNumber || null,
      warehouse: facts.warehouseName,
      lots: facts.lots.map((lot) => ({
        letter: lot.letter,
        name: pushLotName(lot.ru, lot.zh),
        boxes: lot.count,
        kg: lot.kg,
        m3: lot.m3,
        goods: lot.goods.map(({ name, pieces }) => ({ name, pieces })),
      })),
      check,
      customs: side.customs,
      said: side.said,
      invoice: wantsInvoice(side) ? side.invoice : null,
      mayChoose: mayChoose(side),
      maySend: asksInvoice(side),
    });
    out.set(facts.clientId, list);
  }
  return out;
}
