import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db, type Tx } from '../db/client';
import { attachments, broadcastRecipients, broadcasts } from '../db/schema';
import { writeAudit, type AuditContext } from '../audit/service';
import { withoutLabelCount } from '../text/label-count';
import { contactStopsReady, stoppedSql } from '../clients/contact-stops';
import { sellerlessChatSql } from '../clients/sellerless';
import { seatUserIds } from '../settings/agent-seat';

/**
 * The office's message to its clients, sent through the bot (the owner's
 * item 6, 2026-09-26: «telegram botdan unga ulangan barcha mijozlarga habar
 * yoza olay … hammaga yozish yokida bazi klientlarni belgilab tanlab yozish
 * sistemada bolgani yaxshi»).
 *
 * Who may: the super admin, his answer 6a («faqat siz»). A ROLE and not a
 * permission, like the annul (`mayAnnul`): nobody should hold it by a
 * checkbox somebody ticked for another reason.
 *
 * To whom: every client chat linked to the bot, narrowed by the words the
 * office typed on the client cards — trade, cargo kinds, language, seller —
 * or by codes typed outright. Per CHAT: three codes on one phone are one
 * person and get the message once (#267).
 */
export function mayBroadcast(actor: { roles: string[] }): boolean {
  return actor.roles.includes('super_admin');
}

export const BROADCAST_ENTITY_TYPE = 'broadcast';
export const BROADCAST_MAX_FILES = 10;

export const audienceSchema = z.object({
  sectors: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
  cargoKinds: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  locales: z.array(z.enum(['uz', 'ru', 'en'])).max(3).default([]),
  managerId: z.string().uuid().optional(),
  codes: z.array(z.string().trim().min(1).max(20)).max(500).default([]),
  /**
   * A free search (the owner, 2026-09-26: «search qilish imkoni olib keladgan
   * yuki yokida sohasini kirgizib shunday klientlarni topib habar yozish»):
   * the code, the name, the trade, a cargo kind — or the GOODS of any prixod
   * the client ever brought, which is where «who brings chairs» actually
   * lives. The cards' own tags are typed by hand and mostly empty today.
   */
  query: z.string().trim().max(100).optional(),
  /**
   * «Sotuvchisi yo'q mijozlar» (stage 1a «Hajm», his 7 b — the one message that names the AI's number): chats NO
   * seller of ours answers, by the per-CHAT predicate the cabinet's «💬 Menejer» asks too (`sellerlessChatSql`,
   * J13). Optional, so an audience stored before it reads as «not asked».
   */
  noManager: z.boolean().optional(),
  /**
   * «Faqat AI raqamiga yozganlar» (stage 7, the move to a reserve number): the customers who know the AI's number are
   * the ones who have to hear it changed. Every number the AI has had counts. Optional, like the tick above.
   */
  wroteToAi: z.boolean().optional(),
  /**
   * A greeting (stage 8 P3): Friday's, whose list its planner made, or a holiday's, ticked by the office on this
   * screen. Whoever pressed «🔕» is left out, and the message carries the button.
   */
  greeting: z.boolean().optional(),
});
export type Audience = z.infer<typeof audienceSchema>;

export interface AudienceChat {
  chatId: bigint;
  clientId: string;
  clientCode: string;
  clientName: string;
}

/**
 * Somebody behind this chat wrote to a number the AI answers from. A person carries one Telegram id everywhere, so the
 * bot's private chat and his chat with the AI match by it; the card is the second way in, for a customer who talks to
 * the bot from another phone. Two EXISTS and not one with an OR: each has its own index.
 */
function wroteToSeatSql(seats: readonly string[]): SQL {
  if (seats.length === 0) return sql`false`;
  const ids = sql.join(seats.map((id) => sql`${id}::uuid`), sql`, `);
  return sql`(EXISTS (SELECT 1 FROM tg_messages m
                       WHERE m.manager_user_id IN (${ids}) AND m.peer_id = ctl.telegram_chat_id AND m.direction = 'in')
           OR EXISTS (SELECT 1 FROM tg_messages m
                       WHERE m.manager_user_id IN (${ids}) AND m.client_id = c.id AND m.direction = 'in'))`;
}

/**
 * The chats an audience reaches — ONE query, the filters ANDed, each list an
 * OR inside itself, words compared case-blind (a person typed them). A
 * client with several linked chats reaches each; a chat with several clients
 * is kept once, under its oldest code (round 67b's tie-break).
 */
export function audienceChats(audience: Audience): Promise<AudienceChat[]> {
  return chatsOf(audience, 'reached');
}

/** How many chats of this audience are left out because the person asked not to be written to. */
export async function audienceStopped(audience: Audience): Promise<number> {
  return (await chatsOf(audience, 'stopped')).length;
}

async function chatsOf(audience: Audience, only: 'reached' | 'stopped'): Promise<AudienceChat[]> {
  const lower = (list: string[]) => list.map((v) => v.toLocaleLowerCase('ru'));
  const where = [
    sql`ctl.status = 'linked'`,
    sql`ctl.telegram_chat_id IS NOT NULL`,
    sql`c.active`,
  ];
  if (audience.codes.length > 0) {
    where.push(sql`upper(c.client_code) IN (${sql.join(audience.codes.map((c) => sql`${c.toUpperCase()}`), sql`, `)})`);
  }
  if (audience.sectors.length > 0) {
    where.push(sql`lower(c.sector) IN (${sql.join(lower(audience.sectors).map((v) => sql`${v}`), sql`, `)})`);
  }
  if (audience.cargoKinds.length > 0) {
    where.push(sql`EXISTS (SELECT 1 FROM unnest(c.cargo_kinds) k
                           WHERE lower(k) IN (${sql.join(lower(audience.cargoKinds).map((v) => sql`${v}`), sql`, `)}))`);
  }
  if (audience.locales.length > 0) {
    // A client who never chose a language reads the bot in Uzbek, its default.
    where.push(sql`coalesce(c.locale, 'uz') IN (${sql.join(audience.locales.map((v) => sql`${v}`), sql`, `)})`);
  }
  if (audience.managerId) where.push(sql`c.sales_manager_id = ${audience.managerId}::uuid`);
  // Per CHAT, never «this row's code has no seller» (J13): a chat holding a seller's code stays that seller's
  // customer, whichever of its codes the DISTINCT ON below would have kept.
  if (audience.noManager) where.push(sellerlessChatSql(sql`ctl.telegram_chat_id`));
  if (audience.wroteToAi) where.push(wroteToSeatSql(await seatUserIds()));
  if (audience.query) {
    const needle = (text: string) => `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const like = needle(audience.query);
    // The GOODS arm also asks the lines of a standing lot tarkibi (the
    // owner's items 3-4, 2026-11-10): the lists print «Клавиатура +2» for
    // such a lot, «мышь» is its second good and no stored name says it — and
    // a label copied off a card is searched without its count. The fragment
    // is wms's (`receipts/lot-name.ts`), reached by DYNAMIC import: platform
    // never statically imports wms and never names its tables.
    const { tarkibLineMatchSql } = await import('../../wms/receipts/lot-name');
    const goods = needle(withoutLabelCount(audience.query));
    where.push(sql`(
      c.client_code ILIKE ${like} OR c.name ILIKE ${like} OR coalesce(c.sector, '') ILIKE ${like}
      OR EXISTS (SELECT 1 FROM unnest(c.cargo_kinds) k WHERE k ILIKE ${like})
      OR EXISTS (SELECT 1 FROM receipts r JOIN receipt_lots l ON l.receipt_id = r.id
                  WHERE r.client_id = c.id AND r.status <> 'voided'
                    AND (l.product_name_ru ILIKE ${goods} OR l.product_name_zh ILIKE ${goods}
                         OR ${tarkibLineMatchSql(sql`l`, goods)}))
    )`);
  }
  // Whoever said «yozmang» or blocked us is written to by nobody unasked (stage 8 P1); 🔕 is about the greetings alone.
  if (await contactStopsReady()) {
    const stopped = stoppedSql(sql`ctl.telegram_chat_id`, audience.greeting ? 'greeting' : 'any');
    where.push(only === 'stopped' ? stopped : sql`NOT ${stopped}`);
  } else if (only === 'stopped') return [];
  const rows = await db.execute<{ chat_id: string; client_id: string; client_code: string; name: string }>(sql`
    SELECT DISTINCT ON (ctl.telegram_chat_id)
           ctl.telegram_chat_id::text AS chat_id, c.id AS client_id, c.client_code, c.name
      FROM client_telegram_links ctl
      JOIN clients c ON c.id = ctl.client_id
     WHERE ${sql.join(where, sql` AND `)}
     ORDER BY ctl.telegram_chat_id, c.created_at, c.client_code
  `);
  return rows.map((r) => ({
    chatId: BigInt(r.chat_id),
    clientId: r.client_id,
    clientCode: r.client_code,
    clientName: r.name,
  }));
}

export class BroadcastError extends Error {
  constructor(public readonly code: 'empty' | 'no_recipients' | 'too_long' | 'too_many_files' | 'exists') {
    super(code);
  }
}

/**
 * Freeze the audience into rows and hand the sending to the job. The words
 * and the files are fixed from here on: a sent message cannot be edited in
 * twenty chats, so the record is what went.
 */
export async function createBroadcast(
  input: { id: string; body: string; audience: Audience },
  ctx: AuditContext,
): Promise<{ id: string; total: number }> {
  if (!ctx.actorId) throw new BroadcastError('empty');
  const body = input.body.trim();
  if (body.length > 4096) throw new BroadcastError('too_long');
  const files = await db
    .select({ id: attachments.id })
    .from(attachments)
    .where(and(eq(attachments.entityType, BROADCAST_ENTITY_TYPE), eq(attachments.entityId, input.id)));
  if (!body && files.length === 0) throw new BroadcastError('empty');
  if (files.length > BROADCAST_MAX_FILES) throw new BroadcastError('too_many_files');
  const chats = await audienceChats(input.audience);
  if (chats.length === 0) throw new BroadcastError('no_recipients');
  const existing = await db.query.broadcasts.findFirst({ where: eq(broadcasts.id, input.id) });
  if (existing) throw new BroadcastError('exists');

  await db.transaction((tx) =>
    insertBroadcastInTx(tx, { id: input.id, body, audience: input.audience, recipients: chats, files: files.length }, ctx),
  );
  return { id: input.id, total: chats.length };
}

/** The one writer of a broadcast and its frozen list: the screen's (above) and the greeting's (`agent/friday.ts`). */
export async function insertBroadcastInTx(
  tx: Tx,
  input: { id: string; body: string; audience: Audience; recipients: readonly { chatId: bigint; clientId: string }[]; files: number },
  ctx: AuditContext,
): Promise<void> {
  const { recipients } = input;
  await tx.insert(broadcasts).values({
    id: input.id,
    body: input.body,
    audience: input.audience,
    createdBy: ctx.actorId!,
    total: recipients.length,
  });
  for (let i = 0; i < recipients.length; i += 500) {
    await tx.insert(broadcastRecipients).values(
      recipients.slice(i, i + 500).map((c) => ({ broadcastId: input.id, chatId: c.chatId, clientId: c.clientId })),
    );
  }
  await writeAudit(tx, ctx, {
    entityType: 'broadcast',
    entityId: input.id,
    action: 'create',
    after: { recipients: recipients.length, files: input.files, audience: input.audience },
  });
}

/** The newest broadcasts with their running counts, for the screen. */
export async function recentBroadcasts(limit = 20) {
  return db
    .select()
    .from(broadcasts)
    .orderBy(sql`${broadcasts.createdAt} DESC`)
    .limit(limit);
}

/** `broadcast_recipients.error` of a chat that asked not to be written to. */
export const STOPPED = 'stopped';

/**
 * Claim the next few chats of a broadcast — the drain's own shape (0082): one
 * UPDATE over a FOR UPDATE SKIP LOCKED set, so two workers never send one
 * chat twice; a claim older than ten minutes is a dead worker's and is
 * taken back.
 */
export async function claimRecipients(broadcastId: string, limit: number): Promise<bigint[]> {
  const rows = await db.execute<{ chat_id: string }>(sql`
    UPDATE broadcast_recipients SET status = 'sending', claimed_at = now()
     WHERE broadcast_id = ${broadcastId}::uuid
       AND chat_id IN (
         SELECT chat_id FROM broadcast_recipients
          WHERE broadcast_id = ${broadcastId}::uuid
            AND (status = 'pending' OR (status = 'sending' AND claimed_at < now() - interval '10 minutes'))
          ORDER BY chat_id
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED)
    RETURNING chat_id::text AS chat_id
  `);
  return rows.map((r) => BigInt(r.chat_id));
}

export async function settleRecipient(
  broadcastId: string,
  chatId: bigint,
  outcome: { ok: true } | { ok: false; error: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(broadcastRecipients)
      .set(
        outcome.ok
          ? { status: 'sent', sentAt: new Date(), error: null }
          : { status: 'failed', error: outcome.error.slice(0, 500) },
      )
      .where(and(eq(broadcastRecipients.broadcastId, broadcastId), eq(broadcastRecipients.chatId, chatId)));
    await tx
      .update(broadcasts)
      .set(outcome.ok ? { sent: sql`${broadcasts.sent} + 1` } : { failed: sql`${broadcasts.failed} + 1` })
      .where(eq(broadcasts.id, broadcastId));
  });
}

export async function finishIfDone(broadcastId: string): Promise<boolean> {
  const [left] = await db
    .select({ n: sql<string>`count(*)` })
    .from(broadcastRecipients)
    .where(
      and(
        eq(broadcastRecipients.broadcastId, broadcastId),
        inArray(broadcastRecipients.status, ['pending', 'sending']),
      ),
    );
  if (Number(left?.n ?? 0) > 0) return false;
  await db
    .update(broadcasts)
    .set({ finishedAt: new Date() })
    .where(and(eq(broadcasts.id, broadcastId), sql`${broadcasts.finishedAt} IS NULL`));
  return true;
}
