import { sql } from 'drizzle-orm';
import type PgBoss from 'pg-boss';
import { writeAudit } from '../../platform/audit/service';
import { isUuidShaped } from '../../platform/audit/fields';
import { db } from '../../platform/db/client';
import { purgeAttachment, saveAttachment, isStorableType, resolveContentType, FileValidationError } from '../../platform/files/service';
import { unsafeFile } from '../../platform/files/unsafe';
import { logger } from '../../platform/logger';
import { cardLink } from '../../platform/notifications/links';
import { usersWithRoles, warehouseStaff } from '../../platform/notifications/service';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { getSetting } from '../../platform/settings/service';
import { tashkentDay, tashkentMinute } from '../../platform/time/tashkent';
import { clientsForChat } from '../client-cabinet/service';
import { receiptStands } from '../inventory/stands';
import { clientInvoiceRefsReady } from './client-invoice-ready';
import { invoiceHomeSql } from './client-invoice-sql';
import { CLIENT_INVOICE_TYPE } from './client-invoice-words';
import { clientSideReady } from './client-side-ready';
import { CLIENT_INVOICE_OFFER_TYPE, type ClientSide } from './client-side-rules';
import { lotAskableSql } from './lot-check-sql';
import { answerQuestions, assertMayAnswer, QuestionError, questionRows, type QuestionCtx } from './questions';

/**
 * The client's side of a prixod (0183, docs/PRIXOD-TARTIBI.md part 4): who clears customs, the client's own invoice.
 *
 * Nothing the client says changes the prixod. «Pod klyuch» / «O'zim» is a row of `receipt_client_says`; a file he sends is an
 * attachment of type `client_invoice_offer`. Each waits for the seller or the malumotchi, whose press goes through
 * `answerQuestions` like any other answer. Identity is the CHAT, never an id a button carried (#273).
 */

const MAX_OFFERS = 10;
const uuidList = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

/** What the client is shown about these prixods, and what waits for a colleague. Empty one migration behind. */
export async function clientSides(receiptIds: readonly string[]): Promise<Map<string, ClientSide>> {
  const ids = [...new Set(receiptIds)].filter((id) => isUuidShaped(id));
  if (ids.length === 0 || !(await clientSideReady())) return new Map();
  const refs = await clientInvoiceRefsReady();
  const rows = (await db.execute(sql`
    SELECT r.id::text AS id, r.number, r.client_id::text AS client_id,
           (r.customs_by_client IS TRUE OR i.receipt_id IS NOT NULL) AS by_client,
           coalesce(q.customs_ours, false) AS ours, s.customs AS said,
           EXISTS (SELECT 1 FROM attachments f WHERE f.entity_type = ${CLIENT_INVOICE_TYPE}
                      AND f.entity_id = ${invoiceHomeSql(sql`r.id`, refs)}) AS has_invoice,
           (SELECT count(*)::int FROM attachments f
             WHERE f.entity_type = ${CLIENT_INVOICE_OFFER_TYPE} AND f.entity_id = r.id) AS offers,
           EXISTS (SELECT 1 FROM receipt_lots al WHERE al.receipt_id = r.id AND ${lotAskableSql(sql`al`)}) AS open,
           EXISTS (SELECT 1 FROM client_telegram_links k WHERE k.client_id = r.client_id AND k.status = 'linked'
                      AND k.telegram_chat_id IS NOT NULL) AS linked
      FROM receipts r
      LEFT JOIN receipt_questions q ON q.receipt_id = r.id
      LEFT JOIN receipt_client_invoice i ON i.receipt_id = r.id
      LEFT JOIN receipt_client_says s ON s.receipt_id = r.id AND s.client_id = r.client_id AND s.settled_at IS NULL
     WHERE r.id IN (${uuidList(ids)}) AND r.status = 'confirmed' AND r.voided_at IS NULL AND r.client_id IS NOT NULL
  `)) as unknown as {
    id: string; number: string | null; client_id: string; by_client: boolean; ours: boolean; said: 'ours' | 'client' | null;
    has_invoice: boolean; offers: number; open: boolean; linked: boolean;
  }[];
  return new Map(
    [...rows].map((row) => {
      const customs = row.by_client ? 'client' : row.ours ? 'ours' : null;
      return [
        row.id,
        {
          receiptId: row.id,
          number: row.number,
          clientId: row.client_id,
          customs,
          said: customs === null ? row.said : null,
          invoice: row.has_invoice ? 'given' : row.offers > 0 ? 'checking' : 'missing',
          offers: row.offers,
          open: row.open,
          linked: row.linked,
        } satisfies ClientSide,
      ];
    }),
  );
}

/** The client's messages and the cabinet carry it at all. */
export async function clientSideOn(): Promise<boolean> {
  return (await getSetting('client_prixod_side')) === true && (await clientSideReady());
}

/** This chat's own prixod, still in China — or null, one word for every reason (#273). */
async function sideOfChat(chatId: bigint, receiptId: string): Promise<ClientSide | null> {
  const linked = await clientsForChat(chatId);
  if (linked.length === 0 || !isUuidShaped(receiptId)) return null;
  const side = (await clientSides([receiptId])).get(receiptId);
  return side && side.open && linked.some((client) => client.id === side.clientId) ? side : null;
}

export type SayOutcome = 'said' | 'known' | 'unknown';

/** «Pod klyuch» or «O'zim»: written for a colleague to confirm. `known` = a colleague has already answered it. */
export async function sayCustoms(input: { chatId: bigint; receiptId: string; customs: 'ours' | 'client' }): Promise<SayOutcome> {
  const side = await sideOfChat(input.chatId, input.receiptId);
  if (!side) return 'unknown';
  if (side.customs !== null) return 'known';
  const moved = await db.transaction(async (tx) => {
    const rows = (await tx.execute(sql`
      INSERT INTO receipt_client_says AS s (receipt_id, client_id, customs, chat_id)
      VALUES (${side.receiptId}::uuid, ${side.clientId}::uuid, ${input.customs}, ${String(input.chatId)}::bigint)
      ON CONFLICT (receipt_id) DO UPDATE
         SET client_id = EXCLUDED.client_id, customs = EXCLUDED.customs, chat_id = EXCLUDED.chat_id, said_at = now(), settled_at = NULL
       WHERE s.customs <> EXCLUDED.customs OR s.client_id <> EXCLUDED.client_id OR s.settled_at IS NOT NULL
      RETURNING receipt_id
    `)) as unknown as unknown[];
    if (rows.length === 0) return false;
    await writeAudit(tx, { actorId: null }, {
      entityType: 'receipt',
      entityId: side.receiptId,
      action: 'update',
      before: { askClientSays: side.said && SAID[side.said] },
      after: { askClientSays: `Telegram · ${SAID[input.customs]}` },
    });
    return true;
  });
  if (moved) {
    await tellAsker(side.receiptId, (title) => [
      `👤 Mijoz javob berdi: ${title}`,
      `Rastamojka: ${SAID[input.customs]}. To‘g‘ri bo‘lsa, tasdiqlang.`,
    ], { clientSaid: input.customs });
  }
  return 'said';
}

const SAID = { ours: 'pod klyuch, biz qilamiz', client: 'mijoz o‘zi qiladi' } as const;

/** May this chat send the invoice of this prixod? `ours` = we clear it, no invoice of his is needed. */
export async function invoiceWanted(chatId: bigint, receiptId: string): Promise<{ ok: true; side: ClientSide } | { ok: false; why: 'unknown' | 'ours' | 'full' }> {
  const side = await sideOfChat(chatId, receiptId);
  if (!side) return { ok: false, why: 'unknown' };
  if (side.customs === 'ours') return { ok: false, why: 'ours' };
  return side.offers >= MAX_OFFERS ? { ok: false, why: 'full' } : { ok: true, side };
}

/** `attachments.uploaded_by` names a colleague: the one who answers for this client. */
export async function offerUploader(receiptId: string): Promise<string | null> {
  return (await askersOf(receiptId)).userIds[0] ?? (await usersWithRoles(['super_admin']))[0] ?? null;
}

/** A file stands on the prixod as the client's offer: the History line, then the seller's message with the file and two buttons. */
export async function offerArrived(input: { receiptId: string; fileName: string; from?: { chatId: number; messageId: number } }): Promise<void> {
  await writeAudit(db, { actorId: null }, {
    entityType: 'receipt',
    entityId: input.receiptId,
    action: 'update',
    before: {},
    after: { clientInvoiceOffer: `📄 ${input.fileName}` },
  });
  await tellAsker(input.receiptId, (title) => [
    `📄 Mijoz invoys yubordi: ${title}`,
    `${input.fileName}. Ochib ko‘ring: invoys bo‘lsa qabul qiling, bo‘lmasa qaytaring.`,
  ], { invoiceOffer: true, ...(input.from ? { forwardFrom: input.from } : {}) });
}

export type OfferRefusal = 'unknown' | 'ours' | 'full' | 'type' | 'size' | 'failed';
export const MAX_CLIENT_FILE_BYTES = 10 * 1024 * 1024;

/** A paper or a photo of one: never a program, an archive, a video or a voice. */
export function isInvoiceFile(fileName: string, contentType: string): boolean {
  const type = resolveContentType(fileName, contentType);
  return isStorableType(type) && !/^(video|audio)\//.test(type);
}

/** The cabinet's upload. The bot's door stores through `saveBotFile` and meets the same `invoiceWanted` and `offerArrived`. */
export async function uploadInvoiceOffer(
  chatId: bigint,
  receiptId: string,
  file: { name: string; type: string; body: Buffer },
): Promise<{ ok: true } | { ok: false; why: OfferRefusal }> {
  const wanted = await invoiceWanted(chatId, receiptId);
  if (!wanted.ok) return wanted;
  if (file.body.length === 0) return { ok: false, why: 'failed' };
  if (file.body.length > MAX_CLIENT_FILE_BYTES) return { ok: false, why: 'size' };
  const fileName = file.name.replace(/[\p{Cc}\p{Cf}/\\]/gu, '').trim().slice(0, 120) || 'invoys';
  if (!isInvoiceFile(fileName, file.type) || unsafeFile({ fileName, contentType: file.type, body: file.body })) return { ok: false, why: 'type' };
  const uploadedBy = await offerUploader(receiptId);
  if (!uploadedBy) return { ok: false, why: 'failed' };
  try {
    await saveAttachment(
      { entityType: CLIENT_INVOICE_OFFER_TYPE, entityId: receiptId, fileName, contentType: file.type || 'application/octet-stream', body: file.body, uploadedBy },
      { asPaper: true },
    );
  } catch (err) {
    if (err instanceof FileValidationError) return { ok: false, why: err.code === 'too_large' ? 'size' : 'type' };
    throw err;
  }
  await offerArrived({ receiptId, fileName });
  return { ok: true };
}

/**
 * The colleague's press on the client's files. «Ha»: they become the prixod's client invoice — and customs «mijoz o'zi»
 * if nobody had answered it. «Yo'q»: they go, and the client is asked again. The door is the questions' own.
 */
export async function settleInvoiceOffer(receiptId: string, accept: boolean, ctx: QuestionCtx): Promise<void> {
  if (!(await clientSideReady())) throw new QuestionError('server_behind');
  const side = (await clientSides([receiptId])).get(receiptId);
  if (!side) throw new QuestionError('not_found');
  await assertMayAnswer(receiptId, ctx);
  if (accept && side.customs !== 'client') await answerQuestions(receiptId, { customs: 'client' }, ctx);
  if (accept) {
    const refs = await clientInvoiceRefsReady();
    await db.transaction(async (tx) => {
      const moved = (await tx.execute(sql`
        UPDATE attachments SET entity_type = ${CLIENT_INVOICE_TYPE}, entity_id = ${invoiceHomeSql(sql`${receiptId}::uuid`, refs)}
         WHERE entity_type = ${CLIENT_INVOICE_OFFER_TYPE} AND entity_id = ${receiptId}::uuid
        RETURNING file_name AS name
      `)) as unknown as { name: string }[];
      if (moved.length === 0) return;
      await writeAudit(tx, { actorId: ctx.actor.id, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null }, {
        entityType: 'receipt',
        entityId: receiptId,
        action: 'update',
        before: {},
        after: { clientInvoiceOffer: `✅ ${moved.map((one) => one.name).join(', ')}` },
      });
    });
    return;
  }
  const files = (await db.execute(sql`
    SELECT id::text AS id, file_name AS name FROM attachments
     WHERE entity_type = ${CLIENT_INVOICE_OFFER_TYPE} AND entity_id = ${receiptId}::uuid
  `)) as unknown as { id: string; name: string }[];
  if (files.length === 0) return;
  for (const file of files) await purgeAttachment(file.id);
  await writeAudit(db, { actorId: ctx.actor.id, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null }, {
    entityType: 'receipt',
    entityId: receiptId,
    action: 'update',
    before: {},
    after: { clientInvoiceOffer: `❌ ${files.map((one) => one.name).join(', ')}` },
  });
  await db.execute(sql`
    INSERT INTO client_notices (client_id, kind, ref_type, ref_id, send_after, staff_notified_at)
    VALUES (${side.clientId}::uuid, ${NOTICE_INVOICE_AGAIN}, 'receipt', ${receiptId}::uuid, now(), now())
    ON CONFLICT (client_id, kind, ref_type, ref_id) DO UPDATE
       SET status = 'pending', send_after = now(), attempts = 0, last_error = NULL, claimed_at = NULL
  `);
}

/** «Invoys kerak» after a day, after three, and when a file was not one. `client_notices` keeps each to one message. */
export const NOTICE_INVOICE_1 = 'invoice_1';
export const NOTICE_INVOICE_3 = 'invoice_3';
export const NOTICE_INVOICE_AGAIN = 'invoice_again';

/**
 * Who is asked for the invoice now: customs are the client's, no file, the cargo still in China. The day counts from the
 * arrival or from the day customs became his. By day only: nobody is written to at night. `receiptIds` = the tests' seam.
 */
export async function claimInvoiceReminders(now: Date, receiptIds?: readonly string[]): Promise<number> {
  const hour = Number(tashkentMinute(now).slice(11, 13));
  if (hour < 10 || hour >= 18 || !(await clientSideOn())) return 0;
  const refs = await clientInvoiceRefsReady();
  const today = tashkentDay(now);
  const rows = (await db.execute(sql`
    WITH due AS (
      SELECT r.id, r.client_id,
             ${today}::date - (greatest(r.received_at, i.set_at) AT TIME ZONE 'Asia/Tashkent')::date AS days
        FROM receipt_client_invoice i
        JOIN receipts r ON r.id = i.receipt_id
       WHERE r.status = 'confirmed' AND r.voided_at IS NULL AND r.client_id IS NOT NULL
         AND r.received_at > ${now.toISOString()}::timestamptz - interval '60 days'
         ${receiptIds ? sql`AND r.id IN (${uuidList(receiptIds)})` : sql``}
         AND EXISTS (SELECT 1 FROM client_telegram_links k WHERE k.client_id = r.client_id AND k.status = 'linked' AND k.telegram_chat_id IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM attachments f
                          WHERE (f.entity_type = ${CLIENT_INVOICE_TYPE} AND f.entity_id = ${invoiceHomeSql(sql`r.id`, refs)})
                             OR (f.entity_type = ${CLIENT_INVOICE_OFFER_TYPE} AND f.entity_id = r.id))
         AND EXISTS (SELECT 1 FROM receipt_lots al WHERE al.receipt_id = r.id AND ${lotAskableSql(sql`al`)})
    )
    INSERT INTO client_notices (client_id, kind, ref_type, ref_id, send_after, staff_notified_at)
    SELECT client_id, CASE WHEN days >= 3 THEN ${NOTICE_INVOICE_3}::text ELSE ${NOTICE_INVOICE_1}::text END, 'receipt', id,
           ${now.toISOString()}::timestamptz, now()
      FROM due WHERE days >= 1
    ON CONFLICT DO NOTHING RETURNING id
  `)) as unknown as unknown[];
  return rows.length;
}

export const JOB_INVOICE_REMINDERS = 'receipts.client-invoice-reminders';

export async function registerInvoiceReminderWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_INVOICE_REMINDERS);
  // Every hour of the working day, Tashkent 10:10-17:10; the sweep of the customer pushes sends them.
  await boss.schedule(JOB_INVOICE_REMINDERS, '10 5-12 * * *');
  await boss.work(JOB_INVOICE_REMINDERS, async () => {
    const claimed = await claimInvoiceReminders(new Date());
    if (claimed > 0) logger.info({ claimed }, 'client invoice reminders');
  });
}

/** «Xato bor» on a question about kilos and cubic metres: whoever keeps the cargo weighs it again. Never throws. */
export async function askKeepersToReweigh(receiptId: string, title: string): Promise<void> {
  try {
    const stand = (await receiptStands([receiptId])).get(receiptId);
    if (!stand) return;
    const keepers = [...new Set((await warehouseStaff(stand.stand.warehouseIds)).map((row) => row.userId))];
    const link = cardLink('receipt', receiptId);
    await notifyStaffTelegram({
      userIds: keepers,
      type: 'ReceiptQuestions',
      text: [`⚖️ Mijoz yuk ma’lumotini «xato» dedi: ${title}`, 'Karobkalarni sanab, qayta torting va o‘lchang. Farq bo‘lsa, prixod kartasida to‘g‘rilang.', ...(link ? [link] : [])].join('\n'),
      extra: { receiptId },
    });
  } catch (err) {
    logger.warn({ err, receiptId }, '[client-side] keepers not told — the answer stands');
  }
}

async function askersOf(receiptId: string): Promise<{ userIds: string[]; title: string }> {
  const [row] = await questionRows({ receiptIds: [receiptId], now: new Date() });
  const title = `${row?.code ?? '?'} · prixod ${row?.number ?? ''}`.trim();
  if (row?.askerId) return { userIds: [row.askerId], title };
  const clerks = await usersWithRoles(['info_clerk']);
  return { userIds: clerks.length > 0 ? clerks : await usersWithRoles(['super_admin', 'admin']), title };
}

/** The client's own words reach the one who answers for him. Never throws: what he said is stored. */
async function tellAsker(receiptId: string, words: (title: string) => string[], extra: Record<string, unknown>): Promise<void> {
  try {
    const { userIds, title } = await askersOf(receiptId);
    const link = cardLink('receipt', receiptId);
    await notifyStaffTelegram({ userIds, type: 'ReceiptQuestions', text: [...words(title), ...(link ? [link] : [])].join('\n'), extra: { receiptId, ...extra } });
  } catch (err) {
    logger.warn({ err, receiptId }, '[client-side] asker not told — the client’s answer stands');
  }
}
