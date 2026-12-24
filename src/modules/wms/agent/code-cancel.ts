import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { retireMachineClientTx } from '../../platform/clients/service';
import { db, type Db, type Tx } from '../../platform/db/client';
import {
  agentActionUses,
  agentActs,
  agentCodeOpens,
  agentConversations,
  agentDrafts,
  agentOutbox,
  callLogs,
  dealStages,
  expectedArrivals,
  leads,
  leadStages,
  staffGroupPosts,
  tgChatRules,
  tgMessages,
} from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { escapeHtml } from '../../platform/telegram/format';
import { clientInFactoryPlanSql } from '../planning/factory';
import { codeOpenById, openDealsOf, type CodeOpenRow } from './code-opens';
import { closingLocaleOf, type ClosingLocale } from './closing';
import { writeSystemTurn, type OpenCodeArgs } from './open-code';
import { cancelDraftRows } from './outbox-parts';
import { notifySeatCard } from './seat-cards';
import { maySpeakForSeat } from './speakers';
import type { AgentLocale } from './locale';

/**
 * «✖ Bekor qilish» on a code the AI's number opened (stage 5 P2, his 16 b), and «Yopish» on one that stood without
 * cargo (P6). **A cancel is not an undo**: the number is burned, the group's congratulation is edited and not removed,
 * the VED's calculation stays. What it takes back is the card, the deals, the promise of cargo — and the chat, whose
 * next message is a stranger's again.
 *
 * `cancelled_at` is written after every step that takes something back, each of them safe to run twice — a press that
 * died half-way is finished by the next one. Only the customer's line comes after it, so two presses write it once.
 */
export type CancelReason = 'wrong' | 'idle';
export type CancelRefusal = 'not_ready' | 'gone' | 'forbidden' | 'already' | 'in_use' | 'no_stage' | 'failed';
export type CancelOutcome =
  | { ok: true; code: string; reached: boolean; told: boolean }
  | { ok: false; refusal: CancelRefusal };

const TELL: Record<ClosingLocale, (code: string) => string> = {
  uz: (code) => `Uzr, ${code} kodi xato rasmiylashtirilgan — undan foydalanmang. Menejerimiz siz bilan bog‘lanadi.`,
  uz_cyrl: (code) => `Узр, ${code} коди хато расмийлаштирилган — ундан фойдаланманг. Менежеримиз сиз билан боғланади.`,
  ru: (code) => `Извините, код ${code} оформлен по ошибке — не используйте его. С вами свяжется наш менеджер.`,
  en: (code) => `Sorry, the code ${code} was issued by mistake — please do not use it. Our manager will contact you.`,
};

export const cancelLine = (code: string, locale: AgentLocale | null): string => TELL[closingLocaleOf(locale)](code);

/**
 * Any trace of real business on a code, as one predicate over `(client, lead)`: the cancel refuses it and the idle
 * sweep never offers it. A voided prixod and a voided charge are none: nothing of them stands.
 */
export const codeInUseSql = (client: SQL, lead: SQL): SQL<boolean> => sql<boolean>`(
      EXISTS (SELECT 1 FROM receipts WHERE client_id = ${client} AND status <> 'voided')
      OR EXISTS (SELECT 1 FROM client_transactions WHERE client_id = ${client} AND voided_at IS NULL)
      OR EXISTS (SELECT 1 FROM cost_entries WHERE client_id = ${client} AND voided_at IS NULL)
      OR EXISTS (SELECT 1 FROM pickup_lines l JOIN pickup_stops s ON s.id = l.stop_id JOIN pickups p ON p.id = s.pickup_id
                  WHERE l.client_id = ${client} AND p.status <> 'cancelled')
      OR ${clientInFactoryPlanSql(client)}
      OR EXISTS (SELECT 1 FROM client_telegram_links WHERE client_id = ${client} AND status = 'linked')
      OR EXISTS (SELECT 1 FROM partners WHERE client_id = ${client} AND active)
      OR EXISTS (SELECT 1 FROM payment_promises WHERE client_id = ${client})
      OR EXISTS (SELECT 1 FROM leads WHERE client_id = ${client} AND id IS DISTINCT FROM ${lead}))`;

async function codeInUse(handle: Db | Tx, row: Pick<CodeOpenRow, 'clientId' | 'leadId'>): Promise<boolean> {
  const [hit] = await handle.execute<{ used: boolean }>(
    sql`SELECT ${codeInUseSql(sql`${row.clientId}::uuid`, sql`${row.leadId}::uuid`)} AS used`,
  );
  return Boolean(hit?.used);
}

interface Chat {
  managerUserId: string;
  peerId: bigint;
}

type OpenChat = Chat & { args: Partial<OpenCodeArgs> };

/** The chat the code was opened in: its act's, or — the chat purged and the act with it — nobody's any more. */
async function chatOfOpen(row: CodeOpenRow): Promise<OpenChat | null> {
  if (!row.actId) return null;
  const [act] = await db
    .select({ managerUserId: agentActs.managerUserId, peerId: agentActs.peerId, input: agentActs.input })
    .from(agentActs)
    .where(eq(agentActs.id, row.actId));
  if (!act) return null;
  const args = (act.input as { args?: Partial<OpenCodeArgs> } | null)?.args ?? {};
  return { managerUserId: act.managerUserId, peerId: act.peerId, args };
}

/** The seat a code belongs to: whoever may speak for it may take the code back. */
async function seatOf(row: CodeOpenRow, chat: Chat | null): Promise<string | null> {
  if (chat) return chat.managerUserId;
  const { agentSeatUserId } = await import('../../platform/settings/agent-seat');
  return agentSeatUserId();
}

/** The door of every button that stands on such a row. */
export async function openForPress(
  actorId: string,
  openId: string,
): Promise<{ row: CodeOpenRow; chat: OpenChat | null; seat: string } | { refusal: 'gone' | 'forbidden' }> {
  const row = await codeOpenById(openId);
  if (!row) return { refusal: 'gone' };
  const chat = await chatOfOpen(row);
  const seat = await seatOf(row, chat);
  if (!seat || !(await maySpeakForSeat(actorId, seat))) return { refusal: 'forbidden' };
  return { row, chat, seat };
}

/** Parts still waiting never leave; whether the code itself already did decides if the customer is owed a word. */
async function stopClosing(row: CodeOpenRow): Promise<boolean> {
  if (!row.actId) return true;
  const drafts = await db
    .select({ id: agentDrafts.id })
    .from(agentDrafts)
    .where(sql`${agentDrafts.policy} ->> 'actId' = ${row.actId}`);
  const ids = drafts.map((d) => d.id);
  if (ids.length === 0) return false;
  await cancelDraftRows(db, ids, 'code_cancelled');
  // `unknown` may have arrived, and one still in Telegram's hands is about to: silence would leave a wrong code with him.
  const rows = await db
    .select({ body: agentOutbox.body })
    .from(agentOutbox)
    .where(and(inArray(agentOutbox.draftId, ids), inArray(agentOutbox.status, ['sending', 'sent', 'unknown'])));
  return rows.some((r) => r.body.includes(row.clientCode));
}

async function lostReason(why: CancelReason): Promise<string> {
  const { activeLostReasonLabels } = await import('../crm/service');
  const labels = await activeLostReasonLabels();
  if (labels.length === 0) return why === 'wrong' ? 'Kod xato ochilgan' : 'Uzoq vaqt yuk bo‘lmadi';
  // His list has no word for «our own mistake»: the row that says «other» in any language, else the last one.
  return labels.find((l) => /boshqa|бошқа|друг|проч|other|其他/iu.test(l)) ?? labels.at(-1)!;
}

/** The first lost stage of each funnel; a funnel without one cannot take the card back. */
async function lostStages(): Promise<{ lead: string; deal: string } | null> {
  const [lead] = await db.select({ id: leadStages.id }).from(leadStages).where(and(eq(leadStages.kind, 'lost'), eq(leadStages.active, true))).orderBy(leadStages.sortOrder).limit(1);
  const [deal] = await db.select({ id: dealStages.id }).from(dealStages).where(and(eq(dealStages.kind, 'lost'), eq(dealStages.active, true))).orderBy(dealStages.sortOrder).limit(1);
  return lead && deal ? { lead: lead.id, deal: deal.id } : null;
}

/**
 * The card is switched off and the chat stops being that customer's, in ONE transaction: whoever a stored line, a
 * tray rule or a remembered identity still named would go on being served — cargo, balance and code — off a dead card.
 * The refusal is asked again under the client's row lock, which a prixod being confirmed right now holds a share of.
 */
async function retire(row: CodeOpenRow, chat: Chat | null, why: string, ctx: AuditContext): Promise<'done' | 'in_use'> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM clients WHERE id = ${row.clientId}::uuid FOR UPDATE`);
    if (await codeInUse(tx, row)) return 'in_use';
    await retireMachineClientTx(tx, row.clientId, why, ctx);
    if (row.leadId) {
      await tx.update(leads).set({ clientId: null }).where(and(eq(leads.id, row.leadId), eq(leads.clientId, row.clientId)));
      // The lines and calls stay on the lead they came through — it is that conversation's record.
      await tx
        .update(tgMessages)
        .set({ clientId: null, leadId: sql`coalesce(${tgMessages.leadId}, ${row.leadId}::uuid)` })
        .where(eq(tgMessages.clientId, row.clientId));
      await tx
        .update(callLogs)
        .set({ clientId: null, leadId: sql`coalesce(${callLogs.leadId}, ${row.leadId}::uuid)` })
        .where(eq(callLogs.clientId, row.clientId));
    }
    await tx
      .update(agentConversations)
      .set({ identityClientId: null, identityStrength: null })
      .where(eq(agentConversations.identityClientId, row.clientId));
    const mine = row.leadId ? or(eq(tgChatRules.clientId, row.clientId), eq(tgChatRules.leadId, row.leadId)) : eq(tgChatRules.clientId, row.clientId);
    const rules = await tx
      .delete(tgChatRules)
      .where(and(eq(tgChatRules.decision, 'include'), mine, ...(chat ? [eq(tgChatRules.managerUserId, chat.managerUserId)] : [])))
      .returning({ id: tgChatRules.id, clientId: tgChatRules.clientId, leadId: tgChatRules.leadId });
    for (const r of rules) {
      await writeAudit(tx, ctx, {
        entityType: 'tg_chat_rule',
        entityId: r.id,
        action: 'delete',
        before: { decision: 'include', clientId: r.clientId, leadId: r.leadId },
        after: null,
      });
    }
    return 'done';
  });
}

/** The congratulation the group already read says it was taken back; one still waiting is never said. */
async function correctGroupPost(row: CodeOpenRow): Promise<void> {
  if (!row.leadId) return;
  try {
    const key = `won:${row.leadId}`;
    await db
      .update(staffGroupPosts)
      .set({ status: 'skipped', skipReason: 'stale' })
      .where(and(eq(staffGroupPosts.dedupeKey, key), eq(staffGroupPosts.status, 'pending')));
    const [post] = await db.select().from(staffGroupPosts).where(and(eq(staffGroupPosts.dedupeKey, key), eq(staffGroupPosts.status, 'sent')));
    if (!post?.chatId || !post.messageId) return;
    const html = `${post.html}\n\n↩️ ${escapeHtml(row.clientCode)}: bekor qilindi`;
    const { editCaption, editText } = await import('../../platform/telegram/send');
    const said = post.mediaAttachmentId
      ? await editCaption({ chatId: post.chatId, messageId: post.messageId, captionHtml: html })
      : await editText({ chatId: post.chatId, messageId: post.messageId, html });
    if (!said.ok) logger.warn({ openId: row.id, status: said.status }, '[agent] the group post was not corrected');
  } catch (err) {
    logger.warn({ err, openId: row.id }, '[agent] the group post was not corrected');
  }
}

async function cancelArrival(row: CodeOpenRow, ctx: AuditContext): Promise<void> {
  if (!row.expectedArrivalId) return;
  const [arrival] = await db.select({ status: expectedArrivals.status }).from(expectedArrivals).where(eq(expectedArrivals.id, row.expectedArrivalId));
  if (arrival?.status !== 'waiting') return;
  const { cancelExpectedArrival } = await import('../arrivals/service');
  // The machine's own promise: the presser's warehouses are no part of who may take it back.
  await cancelExpectedArrival(row.expectedArrivalId, 'Kod bekor qilindi', { warehouseScoped: false, warehouseIds: [] }, ctx);
}

async function tellCustomer(row: CodeOpenRow, chat: OpenChat, now: Date): Promise<boolean> {
  try {
    const locale = (chat.args.locale ?? null) as AgentLocale | null;
    const draftId = await writeSystemTurn(
      chat,
      { clientId: null, leadId: row.leadId },
      locale ?? 'uz',
      [{ kind: 'block', body: cancelLine(row.clientCode, locale) }],
      { cancelOf: row.id },
      now,
    );
    if (draftId === null) return false;
    await db.update(agentCodeOpens).set({ cancelTold: true }).where(eq(agentCodeOpens.id, row.id));
    return true;
  } catch (err) {
    logger.error({ err, openId: row.id }, '[agent] a code was cancelled, the customer was not told');
    return false;
  }
}

export async function cancelOpenedCode(
  actor: { id: string },
  openId: string,
  how: { reason: CancelReason; tell: boolean },
  ctx: AuditContext,
  now: Date = new Date(),
): Promise<CancelOutcome> {
  const { agentClosingReady } = await import('./config');
  if (!(await agentClosingReady())) return { ok: false, refusal: 'not_ready' };
  const door = await openForPress(actor.id, openId);
  if ('refusal' in door) return { ok: false, refusal: door.refusal };
  const { row, chat, seat } = door;
  if (row.cancelledAt) return { ok: false, refusal: 'already' };
  try {
    if (await codeInUse(db, row)) return { ok: false, refusal: 'in_use' };
    const stages = await lostStages();
    if (!stages) return { ok: false, refusal: 'no_stage' };
    const reached = await stopClosing(row);
    const why = how.reason === 'wrong' ? `Kod xato ochilgan, bekor qilindi (${row.clientCode}).` : `Uzoq vaqt yuk bo‘lmadi, kod yopildi (${row.clientCode}).`;
    if ((await retire(row, chat, why, ctx)) === 'in_use') return { ok: false, refusal: 'in_use' };

    await cancelArrival(row, ctx);
    const reason = await lostReason(how.reason);
    const { moveDeal } = await import('../deals/service');
    for (const dealId of await openDealsOf(row.clientId)) await moveDeal(dealId, stages.deal, ctx, reason);
    if (row.leadId) {
      const [lead] = await db
        .select({ kind: leadStages.kind })
        .from(leads)
        .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
        .where(eq(leads.id, row.leadId));
      const { moveLead } = await import('../crm/service');
      if (lead && lead.kind !== 'lost') await moveLead(row.leadId, stages.lead, reason, ctx);
    }
    await correctGroupPost(row);

    // The stamp first, the customer's line second: of two presses at once only the one that closed the row writes to him.
    // A line that could not be written is said on the card, never retried behind a finished cancel.
    const [closed] = await db
      .update(agentCodeOpens)
      .set({ cancelledAt: now, cancelledBy: actor.id, cancelReason: how.reason, cancelTold: false })
      .where(and(eq(agentCodeOpens.id, row.id), isNull(agentCodeOpens.cancelledAt)))
      .returning({ id: agentCodeOpens.id });
    if (!closed) return { ok: false, refusal: 'already' };
    const told = how.tell && reached && chat !== null && (await tellCustomer(row, chat, now));
    if (how.reason === 'wrong' && row.actId) {
      await db
        .update(agentActionUses)
        .set({ mistakeAt: now, mistakeSource: 'feedback', mistakeBy: actor.id, seenBy: actor.id, seenAt: now })
        .where(and(eq(agentActionUses.actId, row.actId), isNull(agentActionUses.mistakeAt)));
    }
    if (chat && how.reason === 'wrong') {
      await notifySeatCard({
        managerUserId: seat,
        type: 'AgentCase',
        text: cancelledWords(row.clientCode, { reached, told }),
        extra: { live: false, managerUserId: chat.managerUserId, peerId: String(chat.peerId) },
      });
    }
    return { ok: true, code: row.clientCode, reached, told };
  } catch (err) {
    logger.error({ err, openId }, '[agent] a code was not cancelled to the end — the same press finishes it');
    return { ok: false, refusal: 'failed' };
  }
}

export function cancelledWords(code: string, r: { reached: boolean; told: boolean }): string {
  const customer = !r.reached
    ? 'Mijozga kod yetmagan edi.'
    : r.told
      ? 'Mijozga «bu koddan foydalanmang» deb yozilyapti.'
      : '⚠️ Mijozga kod yetgan — o‘zingiz yozib qo‘ying.';
  return [
    `↩️ ${code} bekor qilindi: mijoz kartasi o‘chirildi, bitim «yo‘qotildi»ga o‘tdi. Bu raqam qayta ishlatilmaydi.`,
    customer,
    'Hisob-kitob ishi VED navbatida qoladi.',
  ].join('\n');
}

export const CANCEL_WORDS: Record<CancelRefusal, string> = {
  not_ready: '⚠️ Baza yangilanmagan — administratorga ayting',
  gone: 'ℹ️ Bu kod topilmadi',
  forbidden: '⛔ Buni siz hal qilmaysiz',
  already: 'ℹ️ Bu kod allaqachon bekor qilingan',
  in_use: '⛔ Bu kodga yuk yoki to‘lov yozilgan — bekor qilib bo‘lmaydi; mijoz kartasidan boshqaring',
  no_stage: '⛔ «Yo‘qotildi» bosqichi yo‘q — bosqichlar sahifasida oching',
  failed: '⚠️ Oxirigacha bajarilmadi — yana bir marta bosing',
};
