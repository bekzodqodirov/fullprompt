import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { taxRefundOfficeFor, trucksWithPapersSent } from './tax-refund-recipients';
import { taxRefundAfterPapersText } from './tax-refund-words';

/**
 * The after-papers message (0153, docs/TAX-REFUND-BITIMSIZ.md §J3): a prixod's
 * «🧾 Tax refund» changed (either direction) while its cartons ride a truck whose
 * papers were already sent to the agent — the truck's logists and VED
 * (`taxRefundOfficeFor`) are told, type `TaxRefundTruck`, so the papers are
 * re-downloaded and re-sent. Called by the writer AFTER its commit, in its own
 * catch: a failed message never undoes the tick.
 *
 * TR stays LIVE on a sent truck (like names, TNVED and the customs scope — it
 * is not frozen and not in `paperStamp`), so nothing about such a change may
 * pass in silence: one message per such truck, the presser excluded (he was
 * told on the card before and after his press). The link is the truck's
 * Bojxona tab, where the invoice and both packing lists are downloaded.
 *
 * It logs and never throws — the caller's catch is the second net.
 */
export async function notifyTaxRefundAfterPapers(input: {
  receiptId: string;
  /** The new answer: true = ticked, false = unticked. */
  on: boolean;
  actorId: string;
}): Promise<void> {
  try {
    const trucks = await trucksWithPapersSent(input.receiptId);
    if (trucks.length === 0) return;
    const [prixod] = (await db.execute(sql`
      SELECT r.number, r.unclaimed_marking AS marking, c.client_code
        FROM receipts r LEFT JOIN clients c ON c.id = r.client_id
       WHERE r.id = ${input.receiptId}::uuid
    `)) as unknown as { number: string | null; marking: string | null; client_code: string | null }[];
    if (!prixod) return;
    const code = prixod.client_code ?? prixod.marking ?? prixod.number ?? '?';
    const base = (process.env.APP_URL ?? '').replace(/\/$/, '');
    for (const truck of trucks) {
      await notifyStaffTelegram({
        userIds: await taxRefundOfficeFor(truck.originWarehouseId, truck.destWarehouseId),
        type: 'TaxRefundTruck',
        exceptUserId: input.actorId,
        text: taxRefundAfterPapersText({
          code,
          number: prixod.number,
          on: input.on,
          truckCode: truck.code,
          truckPlate: plateOf(truck),
          sentToAgentAt: truck.sentToAgentAt,
          link: `${base}/batches/${truck.batchId}/tnved`,
        }),
        extra: { batchId: truck.batchId, receiptIds: [input.receiptId], stage: 'papers', on: input.on },
      });
    }
  } catch (err) {
    logger.error({ err, receiptId: input.receiptId }, '[tax-refund] after-papers message failed');
  }
}

/**
 * The plate `trucksWithPapersSent` reads beside the truck's code, for the
 * message's «KA-045 [01A123BC]» (`truckName`, 2026-12-10); null when none
 * was typed.
 */
function plateOf(truck: { code: string; plate?: string | null }): string | null {
  return truck.plate ?? null;
}
