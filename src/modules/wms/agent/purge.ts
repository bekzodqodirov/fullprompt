import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { seatUserIds } from '../../platform/settings/agent-seat';
import {
  agentActionUses,
  agentActs,
  agentAutoChats,
  agentContactStops,
  agentFirstPlans,
  agentAutoVerdicts,
  agentCalcLinks,
  agentCases,
  agentChatRoads,
  agentConversationRecord,
  agentQuotes,
  agentConversations,
  agentDrafts,
  agentGuardShadow,
  agentOutbox,
  agentReadbacks,
  agentReadings,
  agentReviews,
  agentRuns,
  agentSamples,
  agentSignals,
  agentTakeovers,
  agentTurnBlocks,
  kbFacts,
  notifications,
  tgChatRules,
  tgPeerPulls,
  users,
} from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { composeStaffMessage } from '../../platform/notifications/service';
import { keyboardOf } from '../../platform/notifications/staff-html';
import { h } from '../../platform/telegram/format';
import { editText } from '../../platform/telegram/send';
import { buttonsFor } from '../../platform/telegram/staff-bot';
import {
  agentAutoReady,
  agentEngineReady,
  agentFirstReady,
  agentGuardReady,
  agentInboxReady,
  agentQuotesReady,
  agentReadyTextsReady,
  agentSensesReady,
  agentTablesReady,
  agentToliq1aReady,
} from './config';

/**
 * Every agent row of one chat, removed (review leak-9) — called by
 * `purgeExcludedChat` before it deletes the messages themselves. Every table
 * carrying (manager_user_id, peer_id) is named here, and a derived fence
 * (`tests/unit/agent-purge.test.ts`) reads the schema to say so. The cards'
 * quoted customer text is blanked; `tg_message_flags` follows its message by
 * its own ON DELETE CASCADE.
 */
export const PURGED_TABLES = [
  'agent_conversations',
  'agent_runs',
  'agent_drafts',
  'agent_outbox',
  'agent_calc_links',
  'tg_peer_pulls',
  // «O'zi yuborish» (0145): the verdicts follow their drafts by cascade and are deleted here too; the chat's «off».
  'agent_auto_verdicts',
  'agent_auto_chats',
  // Stage 1a (0151): what the machine said ONCE about this chat (a big cargo, a loop) and his evening marks on its
  // replies — both keyed by the chat; the marks also follow their drafts by cascade and are deleted here too.
  'agent_signals',
  'agent_samples',
  // Stage 1b (0159): a question the machine put to a person quotes the customer and the answer is about him; the act
  // ledger's input carries that question; the record holds what the customer CLAIMED. All three keyed by the chat.
  'agent_cases',
  'agent_acts',
  'agent_conversation_record',
  // Stage 3a (0165): who took this chat from the machine and gave it back, with his note. (Who was ASKED about it,
  // `agent_case_routes`, goes with its case by cascade.)
  'agent_takeovers',
  // 0164: what this chat was told as a price. The card keeps the figure it already carries.
  'agent_quotes',
  // 0170: a discount asked for or given in it.
  'agent_concessions',
  // Stage 2a (0160): what was read off the customer's papers, and their answer to it.
  'agent_readings',
  'agent_readbacks',
  // Stage 3b (0162): the checker's note is about the customer's reply, and a used right names the chat it was used in.
  'agent_reviews',
  'agent_guard_shadow',
  'agent_action_uses',
  // Stage 3b, the second part (0171): which ready texts the replies carried (the rendered words are the reply's own), and
  // the road the customer chose. The nightly check's rows go with their message by cascade.
  'agent_turn_blocks',
  'agent_chat_roads',
  // Stage 8 (0168): what the machine meant to write first. `agent_contact_stops` is NOT here on purpose: «yozmang» must
  // outlive the chat, or the machine writes to them again — only their quoted words are blanked below.
  'agent_first_plans',
] as const;

/** What a purged chat's card says instead of what it quoted. */
export const PURGED_CARD_TEXT = '🗑 Suhbat shaxsiy deb o‘chirildi.';

export interface AgentCopy {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  userId: string;
}

/**
 * Put the CURRENT payload of these notification rows on the Telegram copies
 * already sent (`payload.tg`, the drain writes it), with the buttons the bot's
 * own `buttonsFor` draws for it now — none, for a card that is closed or
 * blanked. Best-effort by nature (Telegram refuses edits past 48 hours) and
 * always AFTER the caller's writes committed: an edit is a network call and
 * the locale read is a pooled one (#714), never inside a transaction.
 */
export async function editAgentCopies(rows: readonly AgentCopy[]): Promise<number> {
  if (!process.env.TELEGRAM_BOT_TOKEN || rows.length === 0) return 0;
  const people = [...new Set(rows.map((r) => r.userId))];
  const locales = new Map(
    (await db.select({ id: users.id, locale: users.locale }).from(users).where(inArray(users.id, people))).map((u) => [u.id, u.locale]),
  );
  let edited = 0;
  for (const row of rows) {
    const tg = row.payload.tg as { chatId?: unknown; messageId?: unknown } | undefined;
    const chatId = Number(tg?.chatId);
    const messageId = Number(tg?.messageId);
    if (!Number.isFinite(chatId) || !Number.isInteger(messageId)) continue;
    try {
      const message = composeStaffMessage(row.type, row.payload, locales.get(row.userId) ?? null);
      // The card's own link («🔗 Suhbat» on a case card, its last line lifted by the composer) rides under the
      // buttons as the drain first sent it (`service.ts` builds the same rows): an edit that dropped it would take
      // the way into the chat off a card whose question is still open.
      const keyboard = [...(buttonsFor(row.type, row.payload) ?? []), ...(message.urlRow ? [message.urlRow] : [])];
      const res = await editText({ chatId, messageId, html: message.html, replyMarkup: keyboardOf(keyboard) });
      if (res.ok) edited += 1;
      else logger.warn({ notificationId: row.id, description: res.description }, '[agent] card copy not edited');
    } catch (err) {
      logger.warn({ err, notificationId: row.id }, '[agent] card copy not edited');
    }
  }
  return edited;
}

/**
 * The bot's messages that carried a card's draft WORDS outside the card —
 * ✏️'s copy to change, a refusal handing the text over (bot-door
 * `recordCardCopies` writes them as `payload.copies`) — blanked to the
 * purged card's sentence, with nothing to press. The card itself is
 * `editAgentCopies`' job; these are plain messages beside it (review leak-9).
 * Best-effort, after the commit, like it.
 */
export async function blankQuotedCopies(rows: readonly AgentCopy[]): Promise<number> {
  if (!process.env.TELEGRAM_BOT_TOKEN) return 0;
  let blanked = 0;
  for (const row of rows) {
    const copies = Array.isArray(row.payload.copies) ? (row.payload.copies as { chatId?: unknown; messageId?: unknown }[]) : [];
    for (const copy of copies) {
      const chatId = Number(copy.chatId);
      const messageId = Number(copy.messageId);
      if (!Number.isFinite(chatId) || !Number.isInteger(messageId)) continue;
      try {
        const res = await editText({ chatId, messageId, html: h(PURGED_CARD_TEXT) });
        if (res.ok) blanked += 1;
        else logger.warn({ notificationId: row.id, description: res.description }, '[agent] quoted copy not blanked');
      } catch (err) {
        logger.warn({ err, notificationId: row.id }, '[agent] quoted copy not blanked');
      }
    }
  }
  return blanked;
}

/**
 * Every agent card of one chat (review I5), found by what each type names:
 * a draft card by its draft, the stranger and echo cards by the chat's rule,
 * a calculation answer by any request of a chain this chat started (a
 * correction is a new request, and its answer is still this chat's), a notice
 * by the chat itself, and a signal (stage 1a's `AgentSignal`, a big cargo) by
 * the chat it names — with NO recipient term (J15): its copies sit on the rows
 * of the colleagues he designated, never on the account holder's alone, so a
 * clause modelled on the notice's would blank none of them. A question the
 * machine put to a person (stage 1b's `AgentCase`) is matched the same way and
 * for the same reason: the deputy's copy sits on the deputy's row. The SQL is
 * the one list — the fence reads it.
 */
function chatCardsWhere(input: {
  managerUserId: string;
  peerId: bigint;
  draftIds: readonly string[];
  ruleIds: readonly string[];
  requestIds: readonly string[];
}) {
  const list = (ids: readonly string[]) => (ids.length > 0 ? sql.join(ids.map((id) => sql`${id}`), sql`, `) : null);
  const drafts = list(input.draftIds);
  const rules = list(input.ruleIds);
  const requests = list(input.requestIds);
  return sql`(
       (${notifications.type} = 'AgentDraft' AND ${drafts ? sql`${notifications.payload}->>'draftId' IN (${drafts})` : sql`false`})
    OR (${notifications.type} IN ('AgentStranger', 'AgentCodeEcho') AND ${rules ? sql`${notifications.payload}->>'ruleId' IN (${rules})` : sql`false`})
    OR (${notifications.type} = 'AgentCalcAnswered' AND ${requests ? sql`${notifications.payload}->>'requestId' IN (${requests})` : sql`false`})
    OR (${notifications.type} = 'AgentNotice' AND ${notifications.userId} = ${input.managerUserId}
        AND ${notifications.payload}->>'peerId' = ${String(input.peerId)})
    OR (${notifications.type} = 'AgentSignal'
        AND ${notifications.payload}->>'managerUserId' = ${input.managerUserId}
        AND ${notifications.payload}->>'peerId' = ${String(input.peerId)})
    OR (${notifications.type} = 'AgentCase'
        AND ${notifications.payload}->>'managerUserId' = ${input.managerUserId}
        AND ${notifications.payload}->>'peerId' = ${String(input.peerId)})
  )`;
}

export async function purgeAgentChat(managerUserId: string, peerId: bigint): Promise<{ drafts: number; cards: number }> {
  if (!(await agentTablesReady())) return { drafts: 0, cards: 0 };
  // Read BEFORE the transaction: a statement on a missing table would abort it.
  const autoReady = await agentAutoReady();
  // 0151's two chat-keyed tables (J14): one migration behind they do not exist, and a DELETE on them would abort the
  // whole purge — «🚫 Shaxsiy» would then purge nothing at all.
  const toliqReady = await agentToliq1aReady();
  // 0159's three chat-keyed tables, the same way and for the same reason.
  const engineReady = await agentEngineReady();
  const seats = engineReady ? await seatUserIds() : [];
  const otherSeats = seats.includes(managerUserId) ? seats.filter((id) => id !== managerUserId) : [];
  // Stage 3a's one chat-keyed table.
  const inboxReady = await agentInboxReady();
  const quotesReady = await agentQuotesReady();
  const sensesReady = await agentSensesReady();
  const guardReady = await agentGuardReady();
  const readyTextsReady = await agentReadyTextsReady();
  const firstReady = await agentFirstReady();
  const out = await db.transaction(async (tx) => {
    const drafts = await tx
      .select({ id: agentDrafts.id })
      .from(agentDrafts)
      .where(and(eq(agentDrafts.managerUserId, managerUserId), eq(agentDrafts.peerId, peerId)));
    const ids = drafts.map((d) => d.id);
    const rules = await tx
      .select({ id: tgChatRules.id })
      .from(tgChatRules)
      .where(and(eq(tgChatRules.managerUserId, managerUserId), eq(tgChatRules.peerId, peerId)));
    // The chains this chat's calculations started, read BEFORE the links go.
    const requests = await tx.execute<{ id: string }>(sql`
      WITH RECURSIVE chain(id) AS (
        SELECT request_id FROM agent_calc_links WHERE manager_user_id = ${managerUserId}::uuid AND peer_id = ${String(peerId)}::bigint
        UNION
        SELECT root_request_id FROM agent_calc_links WHERE manager_user_id = ${managerUserId}::uuid AND peer_id = ${String(peerId)}::bigint
        UNION
        SELECT r.id FROM calc_requests r JOIN chain c ON r.supersedes_request_id = c.id
      )
      SELECT id::text AS id FROM chain`);
    if (ids.length > 0) {
      // Facts learned in this chat (scope client/lead, born from its drafts).
      await tx.delete(kbFacts).where(sql`${kbFacts.scope} <> 'general' AND ${kbFacts.sourceRef}->>'draftId' IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
    }
    // Every card of the chat says nothing of it any more, and offers nothing:
    // `live`, `kbAsk`, `priceable` and the auto keys (`autoAt`, `autoSent`,
    // `autoCancel` — ⏸, 👎, ❌ «Bekor qilish» and 🙋 on a reply «o'zi yuborish»
    // pressed) are what `agentButtons` draws a door
    // from, and a calculation answer's «💵 Narx yozaman» would arm a price
    // wait whose link this same transaction deletes. A copy not yet sent is
    // never sent (a blank card is noise, not news). A copy the drain has
    // CLAIMED (`sending`) carries no `tg` yet: the edit below skips it, and the
    // drain corrects that copy itself once its `tg` is written
    // (`correctAgentCopyInFlight`, platform/notifications/service.ts).
    const blanked = await tx
      .update(notifications)
      .set({
        payload: sql`${notifications.payload} || ${JSON.stringify({
          text: PURGED_CARD_TEXT,
          live: false,
          kbAsk: false,
          priceable: false,
          autoAt: null,
          autoSent: false,
          autoBad: false,
          autoCancel: false,
          // «📌/👤» under a colleague's answer (3a, case-card `kbOfferOf`).
          kb: null,
          // «✍️ Savolga javob» (0148, spec SPEC-P1-v2 §2.2) — drawn only under a live card, written all the same.
          ask: false,
          // «📝 Tuzatish» (§3.1) is drawn under a CLOSED card too — a reply that went, the «remember» card — so a
          // purged card must say no: its press would arm a lesson on a chat that is gone.
          teach: false,
        })}::jsonb`,
        status: sql`CASE WHEN ${notifications.status} = 'pending' THEN 'muted' ELSE ${notifications.status} END`,
        error: sql`CASE WHEN ${notifications.status} = 'pending' THEN 'chat purged' ELSE ${notifications.error} END`,
      })
      .where(
        and(
          sql`${notifications.type} LIKE 'Agent%'`,
          chatCardsWhere({ managerUserId, peerId, draftIds: ids, ruleIds: rules.map((r) => r.id), requestIds: requests.map((r) => r.id) }),
        ),
      )
      .returning({ id: notifications.id, type: notifications.type, payload: notifications.payload, userId: notifications.userId });
    await tx.delete(agentOutbox).where(and(eq(agentOutbox.managerUserId, managerUserId), eq(agentOutbox.peerId, peerId)));
    await tx.delete(agentCalcLinks).where(and(eq(agentCalcLinks.managerUserId, managerUserId), eq(agentCalcLinks.peerId, peerId)));
    if (autoReady) {
      await tx.delete(agentAutoVerdicts).where(and(eq(agentAutoVerdicts.managerUserId, managerUserId), eq(agentAutoVerdicts.peerId, peerId)));
      await tx.delete(agentAutoChats).where(and(eq(agentAutoChats.managerUserId, managerUserId), eq(agentAutoChats.peerId, peerId)));
    }
    if (toliqReady) {
      await tx.delete(agentSignals).where(and(eq(agentSignals.managerUserId, managerUserId), eq(agentSignals.peerId, peerId)));
      await tx.delete(agentSamples).where(and(eq(agentSamples.managerUserId, managerUserId), eq(agentSamples.peerId, peerId)));
    }
    if (inboxReady) await tx.delete(agentTakeovers).where(and(eq(agentTakeovers.managerUserId, managerUserId), eq(agentTakeovers.peerId, peerId)));
    if (readyTextsReady) {
      // The nightly checks go with the messages and the texts they read (both cascade).
      await tx.delete(agentTurnBlocks).where(and(eq(agentTurnBlocks.managerUserId, managerUserId), eq(agentTurnBlocks.peerId, peerId)));
      await tx.delete(agentChatRoads).where(and(eq(agentChatRoads.managerUserId, managerUserId), eq(agentChatRoads.peerId, peerId)));
    }
    if (guardReady) {
      await tx.delete(agentReviews).where(and(eq(agentReviews.managerUserId, managerUserId), eq(agentReviews.peerId, peerId)));
      await tx.delete(agentGuardShadow).where(and(eq(agentGuardShadow.managerUserId, managerUserId), eq(agentGuardShadow.peerId, peerId)));
      await tx.delete(agentActionUses).where(and(eq(agentActionUses.managerUserId, managerUserId), eq(agentActionUses.peerId, peerId)));
    }
    if (engineReady) {
      // The acts first (they point at a case), then the cases, before the drafts and runs they point at go: every one
      // of those references is SET NULL, so the order only spares the database the work.
      await tx.delete(agentActs).where(and(eq(agentActs.managerUserId, managerUserId), eq(agentActs.peerId, peerId)));
      await tx.delete(agentCases).where(and(eq(agentCases.managerUserId, managerUserId), eq(agentCases.peerId, peerId)));
      await tx
        .delete(agentConversationRecord)
        .where(and(eq(agentConversationRecord.managerUserId, managerUserId), eq(agentConversationRecord.peerId, peerId)));
    }
    if (otherSeats.length > 0) {
      // A move to the reserve number carried this chat's note along (`carryNotes`, agent/accounts.ts). The copy goes
      // too, unless the customer has since written to that number: then it is that chat's own.
      const copyOf = sql`manager_user_id IN (${sql.join(otherSeats.map((id) => sql`${id}::uuid`), sql`, `)}) AND peer_id = ${String(peerId)}::bigint`;
      const silent = (table: string) =>
        sql`NOT EXISTS (SELECT 1 FROM tg_messages m WHERE m.manager_user_id = ${sql.identifier(table)}.manager_user_id AND m.peer_id = ${String(peerId)}::bigint)`;
      await tx.execute(sql`DELETE FROM agent_conversation_record WHERE ${copyOf} AND (rev = 0 OR ${silent('agent_conversation_record')})`);
      await tx.execute(sql`DELETE FROM agent_conversations WHERE ${copyOf} AND ${silent('agent_conversations')}`);
    }
    if (quotesReady) {
      await tx.delete(agentQuotes).where(and(eq(agentQuotes.managerUserId, managerUserId), eq(agentQuotes.peerId, peerId)));
    }
    if (sensesReady) {
      await tx.delete(agentReadbacks).where(and(eq(agentReadbacks.managerUserId, managerUserId), eq(agentReadbacks.peerId, peerId)));
      await tx.delete(agentReadings).where(and(eq(agentReadings.managerUserId, managerUserId), eq(agentReadings.peerId, peerId)));
    }
    if (firstReady) {
      await tx.delete(agentFirstPlans).where(and(eq(agentFirstPlans.managerUserId, managerUserId), eq(agentFirstPlans.tgUserId, peerId)));
      await tx.update(agentContactStops).set({ said: null }).where(eq(agentContactStops.tgUserId, peerId));
    }
    if (ids.length > 0) await tx.delete(agentDrafts).where(inArray(agentDrafts.id, ids));
    await tx.delete(agentRuns).where(and(eq(agentRuns.managerUserId, managerUserId), eq(agentRuns.peerId, peerId)));
    await tx.delete(agentConversations).where(and(eq(agentConversations.managerUserId, managerUserId), eq(agentConversations.peerId, peerId)));
    await tx.delete(tgPeerPulls).where(and(eq(tgPeerPulls.managerUserId, managerUserId), eq(tgPeerPulls.peerId, peerId)));
    return { drafts: ids.length, blanked: blanked.map((b) => ({ ...b, payload: b.payload as Record<string, unknown> })) };
  });
  // The Telegram copies already sent, after the commit (#714): best-effort,
  // and NOT awaited — the web tray's «Qo'shma» waits on this function before
  // it deletes the messages, and N cards × a 10-second Telegram deadline on a
  // bad day (round 48's outage) is a button that hangs while the customer's
  // text is still stored.
  void editAgentCopies(out.blanked)
    .then(() => blankQuotedCopies(out.blanked))
    .catch((err: unknown) => logger.warn({ err }, '[agent] purged copies not edited'));
  return { drafts: out.drafts, cards: out.blanked.length };
}
