import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import type { agentDrafts } from '../../platform/db/schema';
import { purgeAttachment, saveAttachment } from '../../platform/files/service';
import { logger } from '../../platform/logger';
import { readAgentQuoteRules } from '../../platform/settings/service';
import { agentQuotesReady } from './config';
import { AGENT_LIMITS } from './limits';
import { AGENT_LOCALES, type AgentLocale } from './locale';
import { insertFileRow, mintRandomId, partKindSql, type OutboxPartRow } from './outbox-parts';

/**
 * The offer's PDF, sent to the customer after the reply that told the VED's price (stage 4, P3 — his 29 b). The paper is
 * the ONE the system already prints for a seller (`offerSheetFile`): it holds what the customer was told and nothing of
 * what the price is made of. It is queued by the after-sent job alone, and only once the price stands on the card.
 */

/**
 * The words under the PDF, in the customer's language. The system's own, never the model's: no figure (the paper and the
 * message above it carry the price) and no promise.
 */
export const OFFER_FILE_CAPTIONS: Record<AgentLocale, string> = {
  uz: 'Narx taklifi',
  uz_cyrl: 'Нарх таклифи',
  ru: 'Коммерческое предложение',
  en: 'Price offer',
  fa: 'پیشنهاد قیمت',
  zh: '报价单',
};

/** The caption for a stored language — Uzbek when the reply recorded none. */
export function offerFileCaption(language: string | null): string {
  const locale = AGENT_LOCALES.find((l) => l === language);
  return OFFER_FILE_CAPTIONS[locale ?? 'uz'];
}

export type OfferFileOutcome = 'queued' | 'off' | 'already' | 'turn_ended' | 'no_room' | 'day_cap' | 'no_sheet' | 'failed';

/** A breath between the price and its paper, as a person attaches one. */
const FILE_DELAY_MS = 4_000;

/** This draft's PDF rows, and the chat's within a day — cancelled ones never reached the customer and are not counted. */
async function filesSoFar(o: OutboxPartRow): Promise<{ draft: number; chat: number }> {
  const rows = (await db.execute(sql`
    SELECT count(*) FILTER (WHERE f.draft_id = ${o.draftId}::uuid)::int AS draft,
           count(*) FILTER (WHERE f.queued_at > now() - interval '24 hours'
                              AND f.status NOT IN ('cancelled', 'failed', 'expired'))::int AS chat
      FROM agent_outbox f
     WHERE f.manager_user_id = ${o.managerUserId}::uuid AND f.peer_id = ${String(o.peerId)}::bigint
       AND ${partKindSql(sql.raw('f'))} = 'file'`)) as unknown as { draft: number; chat: number }[];
  return { draft: Number([...rows][0]?.draft ?? 0), chat: Number([...rows][0]?.chat ?? 0) };
}

/**
 * Queue the PDF of `offerId` behind the reply `d`. Never throws: the price has been told and written, and a paper that
 * could not be made must not run that again. Safe to repeat — one PDF per reply (`insertFileRow` decides it, under the
 * reply's own lock).
 */
export async function queueOfferFile(
  o: OutboxPartRow,
  d: typeof agentDrafts.$inferSelect,
  offerId: string,
  now: Date = new Date(),
): Promise<OfferFileOutcome> {
  let attachmentId: string | null = null;
  let kept = false;
  try {
    if (!(await agentQuotesReady()) || (await readAgentQuoteRules()).pdf !== 'calc') return 'off';
    const before = await filesSoFar(o);
    if (before.draft > 0) return 'already';
    if (before.chat >= AGENT_LIMITS.filesPerChatPerDay) return 'day_cap';
    const { offerSheetFile } = await import('../calc/offer-sheet-file');
    const sheet = await offerSheetFile(offerId);
    if (sheet === null) return 'no_sheet';
    // The file is stored before its row (the row names it), under the id the row will have.
    const rowId = randomUUID();
    const file = await saveAttachment(
      {
        entityType: 'agent_outbox',
        entityId: rowId,
        fileName: sheet.fileName,
        contentType: 'application/pdf',
        body: Buffer.from(sheet.bytes),
        uploadedBy: o.managerUserId,
      },
      { thumbnails: 'skip' },
    );
    attachmentId = file.id;
    const ref = { offerId, attachmentId: file.id };
    const queued = await db.transaction((tx) =>
      insertFileRow(tx, { id: rowId, draftId: d.id, ref, caption: offerFileCaption(d.language), now, delayMs: FILE_DELAY_MS }, mintRandomId),
    );
    kept = 'id' in queued;
    return 'id' in queued ? 'queued' : queued.skipped;
  } catch (err) {
    logger.warn({ err, draftId: d.id, offerId }, '[agent] offer pdf not queued');
    return 'failed';
  } finally {
    if (attachmentId !== null && !kept) {
      await purgeAttachment(attachmentId).catch((err: unknown) => logger.warn({ err, attachmentId }, '[agent] unused offer pdf not removed'));
    }
  }
}
