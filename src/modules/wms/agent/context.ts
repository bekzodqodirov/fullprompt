import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import {
  agentCodeOpens,
  agentConversations,
  agentDrafts,
  attachments,
  clients,
  clientTelegramLinks,
  leads,
  tgChatRules,
  tgMessageFlags,
  tgMessages,
  tgPeerIndex,
  users,
} from '../../platform/db/schema';
import { phoneSiblingClients } from '../client-cabinet/service';
import { parseManualFacts } from '../calc/intake-manual';
import { phoneFingerprint } from '../crm/peer-index';
import { hideCardNumbers } from './colleague';
import { normalizeDigits } from './digits';
import { AGENT_LIMITS } from './limits';
import { saidText } from './said';
import { dominantScript, type AgentLocale, type ScriptName } from './locale';
import { burstSince, lastAnswerOut } from './last-out';
import { holdingLineSql, partKindSql, partNoOf } from './outbox-parts';
import { loadRecord } from './record';
import type { ChatRecord } from './record-text';
import { sheetLine, type SheetPaper } from './read-sheet';
import { chatReadbacks, readingsOf, type KeptFile, type ReadbackView, type ReadingView } from './read-store';
import { agentClosingReady, agentSensesReady } from './config';
import { toldInSilence, type UncopiedSend } from './system-reply';
import type { SystemReplyReason } from './types';

/**
 * What one run may know (spec §17.5, review leak-1): THIS chat and nothing
 * else. The first design searched his out messages to OTHER customers for
 * «similar situations» — their names, factories, discounts — and a colleague
 * whose number sits in the client book is a «customer» to the classifier. So
 * there is no cross-chat read here at all; style comes from the guide he
 * approved, masked.
 *
 * Everything is keyed by (account, Telegram person). The identity comes from
 * the SERVER — the chat's own stored classification — never from the model or
 * from anything the customer typed.
 */

export type IdentityStrength = 'phone' | 'cabinet' | 'rule' | 'typed_code' | 'lead';

export interface ChatIdentity {
  clientId: string | null;
  /**
   * The chat's lead — or, beside a client, the WON lead that client came by
   * (final review K25): the chat's rows stay filed under the lead after the
   * win (`storeIncoming` stamps both, `rekeyLeadChats` adds the client), and
   * what he told the agent about this customer while it was a lead («👤 Faqat
   * shu mijoz», a scope-'lead' fact) must still be read here. Every writer
   * that files a row prefers the client, so it is the knowledge search that
   * reads the pair.
   */
  leadId: string | null;
  strength: IdentityStrength | null;
  /** The chat's client and its phone siblings (fit-12), the chat's own first. */
  codes: { id: string; clientCode: string }[];
  customerName: string | null;
  /** The customer's own manager — the one name a reply may carry (G6). */
  managerName: string | null;
  /**
   * May the agent speak about cargo and money here? Only when the CHAT itself
   * proves the client — its phone on the card, or the customer's own cabinet
   * link (his Q19 ⭐, review I1). A bind a person made by hand is not proof.
   */
  cargoAllowed: boolean;
}

export interface ChatMessage {
  /** «#n» — the index the model cites; resolved back by the server, never trusted. */
  ref: string;
  id: string;
  tgMessageId: bigint;
  direction: 'in' | 'out';
  body: string;
  media: 'photo' | 'voice' | 'audio' | 'video' | 'document' | 'other' | null;
  fileName: string | null;
  sentAt: Date;
  autoSent: boolean;
  editedAt: Date | null;
  /**
   * Our HOLDING line («…javobini shu yerga yozaman», stage 1b P2): the thread copy of an outbox row whose part is
   * `holding`. It said the answer is coming and answered nothing, so every reader of «our last answer» steps over it
   * (last-out.ts). Absent = not one — a context built by hand, or a database one migration behind, reads as before.
   */
  holding?: boolean;
  /** The files kept beside this line (stage 2a). Absent = none, or a context built by hand. */
  files?: KeptFile[];
  /**
   * The figures this line's «ha» confirmed (stage 2a, read-sheet `sheetLine`) — a line the CODE wrote. Readers of facts
   * ask `saidText`, readers of language and tone `typedText` (said.ts).
   */
  confirmed?: string | null;
}

/** One reading as the run weighs it (stage 2a): what was read, on which line, and what the customer said of it. */
export interface ChatReading extends ReadingView {
  /** «R1» — how the prompt names it. */
  ref: string;
  messageRef: string;
  fileName: string;
  direction: 'in' | 'out';
  state: 'unconfirmed' | 'confirmed' | 'corrected';
}

export interface MeasureCandidate {
  /** «w1», «v1» — what the yo'lkira tool takes instead of a figure (money-2). */
  ref: string;
  kind: 'weight' | 'volume';
  value: number;
  messageRef: string;
}

export interface AgentContext {
  managerUserId: string;
  peerId: bigint;
  /**
   * The RECENT window — what every rule counts as said (#1622): the newest
   * `contextMessages` under `contextTotalChars`, the tail of `history`.
   */
  messages: ChatMessage[];
  /**
   * What the MODEL reads: the newest `historyMessages` under
   * `historyTotalChars`, oldest first, refs #1..#N over it; `messages` is
   * its tail (the same objects). Only the prompt and the citations read the
   * older part — never a tool, a source or a guard.
   */
  history: ChatMessage[];
  anchor: ChatMessage | null;
  /** Inbound since our last ANSWER, oldest first — a holding line between does not end it (last-out `burstSince`). */
  burst: ChatMessage[];
  /** Our newest ANSWER — a holding line is not one (last-out `lastAnswerOut`); the echo clause alone reads the raw last out. */
  lastOut: ChatMessage | null;
  identity: ChatIdentity;
  storedLocale: AgentLocale | null;
  customerScript: ScriptName | null;
  measures: MeasureCandidate[];
  openCalcs: { requestId: string; section: string | null; createdAt: Date; status: string }[];
  /** The chat's include rule names a lead or a client the screen decided. */
  ruleDecision: string | null;
  /**
   * What we last QUOTED this chat (review R1): the road of the newest draft
   * he approved in the last week, and the flight's cargo when it was one.
   * The flight's address is his (fourth set «2») for as long as the flight is
   * the chat's road, and the customer's words cannot say so — «mashina» names
   * the goods as often as the truck. Null = nothing quoted in the week.
   */
  lastQuote: LastQuote | null;
  /**
   * The LEAD's funnel stage, for a lead chat only (SPEC-P2-v2 §3.4) — read here by its own query, never in
   * `chatIdentity` (the listener's send step calls that every tick). Printed only on the chat block's lead line;
   * never the lost reason. Absent/null: a client chat, or no lead. Optional, so a context built by hand is today's.
   */
  leadStage?: { name: string; kind: string } | null;
  /**
   * SUHBAT YOZUVI (stage 1b P2, record.ts): the chat's record — the goal and the customer's claims the earlier runs
   * noted, the step they named — with the sale stage derived from the server's facts and the questions still waiting for
   * a person. Printed in the chat block for the MODEL and read by nothing else of the run: a claim is no source and no
   * tool input (record-text). Null one migration behind; absent in a context built by hand, whose block is as before.
   */
  record?: ChatRecord | null;
  /**
   * What was read off the files of the RECENT window (stage 2a), oldest first — an old shipment's paper is not this
   * request. Null when the eyes' tables are not there; absent in a context built by hand.
   */
  readings?: ChatReading[] | null;
  /** The chat's read-backs of the week — how often a set of figures was shown, and what came back. */
  readbacks?: ReadbackView[];
}

/** A road a run priced or asked: the flight, the truck, or both in one reply. */
export type QuotedRoad = 'air' | 'road' | 'both';

/** What the card tells him so he can give the flight's address. */
export interface AviaCargo {
  kg: number | null;
  origin: string | null;
}

/** One message a quote went out as — a part of its turn from stage 1b on (P1), the whole reply before. */
export interface QuoteEcho {
  /** Its words — the outbox row's body, else the draft's own (review #1538). */
  text: string;
  /** The Telegram id it went out as — its echo in the chat, by identity (#1539). Null until sent. */
  tgMessageId: bigint | null;
}

export interface LastQuote {
  road: QuotedRoad;
  air: AviaCargo | null;
  at: Date;
  /**
   * What went to the customer — every message of the turn, in part order
   * (1b: a reply may be up to three messages, each its own chat line): the
   * outbox rows' bodies, else the draft's own as one (review #1538). The
   * chat's copy of EACH is that quote's echo, and its road is the one stored
   * here, not the one its words happen to name («Tikuv mashinasi 30 kg avia
   * orqali …»). Empty: nothing to recognise.
   */
  echoes: readonly QuoteEcho[];
  /**
   * He rewrote it with ✏️ (#1539): what went out is HIS text, whose road the
   * stored memory — the model's — does not know. Its echo is read by its words.
   */
  edited: boolean;
}

/** Pure: a stored draft's memory as a quote, or null — a memory written before it, or one that quoted nothing. */
export function lastQuoteOf(
  memory: unknown,
  at: Date,
  sent: { echoes?: readonly QuoteEcho[]; edited?: boolean } = {},
): LastQuote | null {
  const m = (memory ?? {}) as { quotedRoad?: unknown; quotedAir?: unknown };
  if (m.quotedRoad !== 'air' && m.quotedRoad !== 'road' && m.quotedRoad !== 'both') return null;
  const a = (m.quotedAir ?? null) as { kg?: unknown; origin?: unknown } | null;
  const air = a && typeof a === 'object'
    ? { kg: typeof a.kg === 'number' ? a.kg : null, origin: typeof a.origin === 'string' ? a.origin : null }
    : null;
  return { road: m.quotedRoad, air, at, echoes: sent.echoes ?? [], edited: sent.edited === true };
}

export function mediaOf(contentType: string | null, fileName: string | null): ChatMessage['media'] {
  if (!contentType) return null;
  if (contentType.startsWith('image/')) return 'photo';
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return /voice/iu.test(fileName ?? '') || contentType.includes('ogg') ? 'voice' : 'audio';
  return 'document';
}

/** A message as the chat context holds it — digits read, clipped (money-11): what a sent text must be compared in (#1539). */
export function chatForm(body: string): string {
  return clip(normalizeDigits(body), AGENT_LIMITS.contextMessageChars);
}

function clip(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`;
}

const last9 = (raw: unknown): string | null => {
  const d = (typeof raw === 'string' ? raw : '').replace(/\D/gu, '');
  return d.length >= 9 ? d.slice(-9) : null;
};

export type ChatProof = 'phone' | 'cabinet';

/**
 * What the CHAT ITSELF carries that says it is one of these clients' person
 * (his Q19 ⭐: «no cargo or balance until the chat's phone is on the card»;
 * review I1). Three things count, and nothing a person typed or picked:
 *
 *  - the chat's phone (the tray's `peer_phone`) on one of the cards — the
 *    client's or a phone sibling's (fit-12, the cabinet's «same person»);
 *  - the listener's hashed peer index naming that number — the only phone a
 *    lookback-attached chat carries (0064 stores no number, by design);
 *  - a LINKED cabinet: the customer shared their own Telegram-verified number
 *    with the company bot, and a private chat's id is the person's id.
 *
 * A hidden number has none of the first two, so a hand-made bind on one stays
 * closed by construction until the customer links the cabinet.
 */
export async function chatProof(
  managerUserId: string,
  peerId: bigint,
  clientIds: readonly string[],
  peerPhone: string | null,
): Promise<ChatProof | null> {
  if (clientIds.length === 0) return null;
  const cards = await db.select({ phones: clients.phones }).from(clients).where(inArray(clients.id, [...clientIds]));
  const tails = new Set<string>();
  const prints = new Set<string>();
  for (const card of cards) {
    for (const raw of Array.isArray(card.phones) ? (card.phones as unknown[]) : []) {
      const tail = last9(raw);
      if (!tail) continue;
      tails.add(tail);
      const print = phoneFingerprint(tail);
      if (print) prints.add(print);
    }
  }
  const chat = last9(peerPhone);
  if (chat && tails.has(chat)) return 'phone';
  if (prints.size > 0) {
    const [indexed] = await db
      .select({ hash: tgPeerIndex.phoneHash })
      .from(tgPeerIndex)
      .where(and(eq(tgPeerIndex.managerUserId, managerUserId), eq(tgPeerIndex.peerId, peerId)));
    if (indexed && prints.has(indexed.hash)) return 'phone';
  }
  const [link] = await db
    .select({ id: clientTelegramLinks.id })
    .from(clientTelegramLinks)
    .where(
      and(
        eq(clientTelegramLinks.telegramChatId, peerId),
        eq(clientTelegramLinks.status, 'linked'),
        inArray(clientTelegramLinks.clientId, [...clientIds]),
      ),
    )
    .limit(1);
  return link ? 'cabinet' : null;
}

/**
 * The chat's identity, decided by the server.
 *
 * A chat with NO rule row was given its client by the listener's own phone
 * classifier — that is proof — unless the chat's rows came through a LEAD
 * (final review K9): on a work account the listener opens a stranger's chat
 * as a lead with no rule at all, and a seller who wins that lead by attaching
 * an existing code (winLead's attach adds no phone) has `rekeyLeadChats` put
 * the client on those rows. Such a client is a bind a person made, and the
 * chat must prove it exactly like a rule's — the lead's phone (the number the
 * listener opened it by) on the card, the peer index, or the cabinet.
 *
 * EVERY rule-derived bind is checked against the
 * chat (review I1), whoever made it: the echo flow's typed code, the web
 * tray's «Bu mijoz» (a stranger card exists only because the number was NOT
 * on any card, leak-4), a lookback attach, and messages a rule stored before
 * it was taken back (↩, a second code, the web tray's «pending» or
 * «Shaxsiy») — their `client_id` / `lead_id` outlive the decision.
 *
 * Such leftovers are HISTORY, not identity: when the rule no longer includes
 * the chat, a stored client stands only if the chat itself proves it, and a
 * stored lead not at all. «It serves no cargo» was not enough — the client's
 * id still scoped the knowledge search, named the customer in the prompt,
 * and carried a calculation approved later onto that client's deal (review
 * I1/I7).
 */
/**
 * The ONE way a card names the customer of a chat (#513): a client's codes — its phone siblings beside it, the chat's
 * own first — and its name, or «Lid: name» for a lead. The reply card (`drafts.ts customerLabel`), the calc loop's
 * cards and the case card (`case-card.ts`) all print it.
 */
export function identityLabel(identity: Pick<ChatIdentity, 'clientId' | 'codes' | 'customerName'>): string {
  if (identity.clientId) {
    const codes = identity.codes.map((c) => c.clientCode).join(', ');
    return identity.customerName ? `${codes} · ${identity.customerName}` : codes;
  }
  return `Lid: ${identity.customerName ?? '—'}`;
}

async function codeTakenBack(clientId: string): Promise<boolean> {
  if (!(await agentClosingReady())) return false;
  const [row] = await db
    .select({ id: agentCodeOpens.id })
    .from(agentCodeOpens)
    .where(and(eq(agentCodeOpens.clientId, clientId), isNotNull(agentCodeOpens.cancelledAt)));
  return row !== undefined;
}

export async function chatIdentity(managerUserId: string, peerId: bigint): Promise<ChatIdentity & { ruleDecision: string | null }> {
  const [newest] = await db
    .select({ clientId: tgMessages.clientId, leadId: tgMessages.leadId })
    .from(tgMessages)
    .where(and(eq(tgMessages.managerUserId, managerUserId), eq(tgMessages.peerId, peerId)))
    .orderBy(desc(tgMessages.sentAt))
    .limit(1);
  const [rule] = await db
    .select({ decision: tgChatRules.decision, clientId: tgChatRules.clientId, leadId: tgChatRules.leadId, peerPhone: tgChatRules.peerPhone })
    .from(tgChatRules)
    .where(and(eq(tgChatRules.managerUserId, managerUserId), eq(tgChatRules.peerId, peerId)))
    .limit(1);
  const [conv] = await db
    .select({ strength: agentConversations.identityStrength, clientId: agentConversations.identityClientId })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, managerUserId), eq(agentConversations.peerId, peerId)));

  let clientId = newest?.clientId ?? null;
  // A card made by a mistake and taken back (stage 5) names nobody, whatever row still points at it: the chat is a
  // stranger's again, and a person's own switched-off client is not this rule's.
  if (clientId && (await codeTakenBack(clientId))) clientId = null;
  // The lead the chat's rows came through: the newest row's for a lead chat;
  // beside a client, the newest row that names ANY lead — our own reply is
  // filed under the client alone, so «the newest row» would forget the lead
  // the moment the agent answered once (K9, K25).
  const [leadRow] = clientId
    ? await db
        .select({ leadId: tgMessages.leadId })
        .from(tgMessages)
        .where(and(eq(tgMessages.managerUserId, managerUserId), eq(tgMessages.peerId, peerId), isNotNull(tgMessages.leadId)))
        .orderBy(desc(tgMessages.sentAt))
        .limit(1)
    : [{ leadId: newest?.leadId ?? null }];
  const leadById = async (id: string) => {
    const [row] = await db
      .select({ id: leads.id, name: leads.name, ownerId: leads.ownerId, phone: leads.phone, clientId: leads.clientId })
      .from(leads)
      .where(eq(leads.id, id));
    return row;
  };
  let lead = leadRow?.leadId ? await leadById(leadRow.leadId) : undefined;
  // Beside a client, only the lead that WAS this client — the win (K25).
  let leadId = lead && (!clientId || lead.clientId === clientId) ? lead.id : null;
  let strength: IdentityStrength | null = null;
  let codes: { id: string; clientCode: string }[] = clientId ? await phoneSiblingClients(clientId) : [];
  // An include written AFTER the stored rows is the chat's owner from the
  // moment it is written (ident fix F1): the tray's «Qo'shish» on another
  // code, its «Yangi lid» from a stale tab, a card's «Chatni qo'shish». The
  // listener files the NEXT message under it, and until that message the rows
  // still name the customer the chat was taken from — whose name, codes and
  // card a ✅ would otherwise carry. The same person is not a move: a phone
  // sibling of the stored client (fit-12), or the lead that client was won
  // from (K25).
  if (rule?.decision === 'include') {
    if (rule.clientId && !codes.some((c) => c.id === rule.clientId) && !(await codeTakenBack(rule.clientId))) {
      clientId = rule.clientId;
      codes = await phoneSiblingClients(clientId);
      leadId = lead && lead.clientId === clientId ? lead.id : null;
    } else if (!rule.clientId && rule.leadId && rule.leadId !== leadId) {
      lead = await leadById(rule.leadId);
      const won = Boolean(clientId) && lead?.clientId === clientId;
      if (!won) {
        clientId = null;
        codes = [];
      }
      leadId = lead?.id ?? null;
    }
  }
  let customerName: string | null = null;
  let managerId: string | null = null;
  let cargoAllowed = false;
  // Only the chat's own proof is asked of a rule-derived client, once — and of
  // a rule-less one whose rows came through a lead, by the number the lead was
  // opened by (K9).
  const proofPhone = rule ? rule.peerPhone : lead ? lead.phone : null;
  const proof = clientId && (rule || lead) ? await chatProof(managerUserId, peerId, codes.map((x) => x.id), proofPhone) : null;
  if (rule && rule.decision !== 'include' && proof === null) {
    // Taken back: the stored messages name nobody this chat now is.
    clientId = null;
    leadId = null;
    codes = [];
  }
  if (clientId) {
    const [c] = await db
      .select({ name: clients.name, managerId: clients.salesManagerId })
      .from(clients)
      .where(eq(clients.id, clientId));
    customerName = c?.name ?? null;
    managerId = c?.managerId ?? null;
    if (!rule && lead) {
      // A lead a person turned into this client: proven by the chat, or not at all (K9).
      cargoAllowed = proof !== null;
      strength = proof ?? 'lead';
    } else if (!rule) {
      strength = 'phone';
      cargoAllowed = true;
    } else {
      const named = rule.decision === 'include' && rule.clientId === clientId;
      const typed = named && conv?.strength === 'typed_code' && conv.clientId === clientId;
      cargoAllowed = proof !== null;
      strength = typed ? 'typed_code' : named ? 'rule' : (proof ?? 'rule');
    }
  } else if (leadId) {
    strength = 'lead';
    customerName = lead?.name ?? null;
    managerId = lead?.ownerId ?? null;
  }
  let managerName: string | null = null;
  if (managerId) {
    const [u] = await db.select({ name: users.fullName }).from(users).where(eq(users.id, managerId));
    managerName = u?.name ?? null;
  }
  return { clientId, leadId, strength, codes, customerName, managerName, cargoAllowed, ruleDecision: rule?.decision ?? null };
}

/**
 * Is the chat no longer the customer a reply was written for — a draft
 * waiting for his ✅, or an approved one waiting to leave? The client by any
 * of the chat's phone-sibling codes (fit-12); with no client on the reply,
 * its lead, which a WON lead still is (`chatIdentity` keeps it beside its
 * client, K25). A reply that named nobody names nobody to change. ONE rule
 * for the ✅ (decide.ts) and for the tray's withdrawal (drafts
 * `withdrawMovedReplies`), so the two cannot disagree about who is the same
 * person (ident fix F11).
 */
export function bindMoved(
  was: { clientId: string | null; leadId: string | null },
  now: Pick<ChatIdentity, 'codes' | 'leadId'>,
): boolean {
  if (!was.clientId && !was.leadId) return false;
  if (was.clientId) return !now.codes.some((c) => c.id === was.clientId);
  return now.leadId !== was.leadId;
}

/** How many of the newest messages one window keeps: at most `maxCount`, the newest always, then while the bodies fit (money-11). */
function newestUnder(newestFirst: readonly ChatMessage[], maxCount: number, maxChars: number): number {
  let total = 0;
  let n = 0;
  for (const m of newestFirst) {
    if (n >= maxCount) break;
    if (total + m.body.length > maxChars && n > 0) break;
    total += m.body.length;
    n++;
  }
  return n;
}

/**
 * Pure: the two windows of one read, newest first in (#1622). `history` is
 * what the model reads, `recent` what every rule counts — cut by the SAME
 * rule the context always had (newest kept, the newest always, a body past
 * the budget stops it), so `recent` is exactly the window #1619 measured.
 * Recent never reaches past history (30 ≤ 100 messages, 8 000 ≤ 24 000
 * characters, one monotone running total), so it is history's tail — the
 * same objects, one numbering #1..#N over history.
 */
export function chatWindows(
  newestFirst: readonly ChatMessage[],
  limits: {
    historyMessages: number;
    historyTotalChars: number;
    contextMessages: number;
    contextTotalChars: number;
  } = AGENT_LIMITS,
): { history: ChatMessage[]; recent: ChatMessage[] } {
  const h = newestUnder(newestFirst, limits.historyMessages, limits.historyTotalChars);
  const r = Math.min(h, newestUnder(newestFirst, limits.contextMessages, limits.contextTotalChars));
  const history = newestFirst.slice(0, h).reverse();
  history.forEach((m, i) => (m.ref = `#${i + 1}`));
  return { history, recent: history.slice(h - r) };
}

/** The chat's live messages, newest `historyMessages`, oldest first, in both windows — deleted ones never (leak-8). */
export async function chatMessages(managerUserId: string, peerId: bigint): Promise<{ history: ChatMessage[]; recent: ChatMessage[] }> {
  const rows = await db
    .select({
      id: tgMessages.id,
      tgMessageId: tgMessages.tgMessageId,
      direction: tgMessages.direction,
      body: tgMessages.body,
      hasMedia: tgMessages.hasMedia,
      sentAt: tgMessages.sentAt,
      editedAt: tgMessages.editedAt,
      autoSent: tgMessageFlags.autoSent,
      // Our holding line (stage 1b P2): an out row an outbox `holding` part sent — by its row, never by its words.
      holding: sql<boolean>`(${tgMessages.direction} = 'out' AND ${holdingLineSql(tgMessages)})`.mapWith(Boolean),
    })
    .from(tgMessages)
    .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
    .where(
      and(
        eq(tgMessages.managerUserId, managerUserId),
        eq(tgMessages.peerId, peerId),
        isNull(tgMessageFlags.deletedAt),
      ),
    )
    .orderBy(desc(tgMessages.sentAt), desc(tgMessages.tgMessageId))
    .limit(AGENT_LIMITS.historyMessages);
  const ids = rows.filter((r) => r.hasMedia).map((r) => r.id);
  const files = ids.length
    ? await db
        .select({
          id: attachments.id,
          entityId: attachments.entityId,
          contentType: attachments.contentType,
          fileName: attachments.fileName,
          sizeBytes: attachments.sizeBytes,
        })
        .from(attachments)
        .where(and(eq(attachments.entityType, 'tg_message'), inArray(attachments.entityId, ids)))
        .orderBy(asc(attachments.createdAt))
    : [];
  const fileOf = new Map(files.map((f) => [f.entityId, f]));
  const keptOf = new Map<string, (typeof files)[number][]>();
  for (const f of files) keptOf.set(f.entityId, [...(keptOf.get(f.entityId) ?? []), f]);

  // Newest first, as read: the windows keep the newest when the chat is longer than their budgets.
  return chatWindows(
    rows.map((r): ChatMessage => {
      const f = fileOf.get(r.id);
      return {
        ref: '',
        id: r.id,
        tgMessageId: r.tgMessageId,
        direction: r.direction === 'out' ? 'out' : 'in',
        // A card number WE sent is no fact for the model (stage 3a, judged L8): it reads that it went, and the next
        // one asks for it afresh from whoever keeps it. The customer's own lines are his words, as he wrote them.
        body: r.direction === 'out' ? hideCardNumbers(chatForm(r.body ?? '')) : chatForm(r.body ?? ''),
        media: r.hasMedia ? (mediaOf(f?.contentType ?? null, f?.fileName ?? null) ?? 'other') : null,
        fileName: f?.fileName ?? null,
        sentAt: r.sentAt,
        autoSent: r.autoSent === true,
        editedAt: r.editedAt,
        ...(r.holding === true ? { holding: true } : {}),
        ...(keptOf.has(r.id)
          ? {
              files: keptOf.get(r.id)!.map((k) => ({
                attachmentId: k.id,
                tgMessageId: r.tgMessageId,
                fileName: k.fileName,
                contentType: k.contentType,
                sizeBytes: k.sizeBytes,
              })),
            }
          : {}),
      };
    }),
  );
}

/**
 * Our sends Telegram took whose thread copy is not stored (system-reply `UncopiedSend`): 'sent' or 'unknown' — handed
 * over, the loop's «our sends» (loop `loopFactsFor`) — with no `tg_messages` row of their own, each at the moment it
 * left, else its claim before the send (the loop's clock), else when it was queued. From `since` on (the recent window's oldest line: a send
 * older than every line the rules count is outside the window too), newest first, at most a window's worth. An approved
 * reply still in flight is not one: the send step cancels it once the customer writes again (`anchor_superseded`), so
 * counting it would leave his next photo with no line at all.
 */
export async function uncopiedSendsFor(managerUserId: string, peerId: bigint, since: Date | null): Promise<UncopiedSend[]> {
  const from = since === null ? sql`` : sql`AND coalesce(o.sent_at, o.step_claimed_at, o.queued_at) >= ${since.toISOString()}::timestamptz`;
  const rows = await db.execute<{ ms: string | number; body: string; holding: boolean }>(sql`
    SELECT (extract(epoch FROM coalesce(o.sent_at, o.step_claimed_at, o.queued_at)) * 1000)::float8 AS ms, o.body,
           (${partKindSql(sql.raw('o'))} = 'holding') AS holding
      FROM agent_outbox o
      LEFT JOIN tg_messages t
        ON t.manager_user_id = o.manager_user_id AND t.peer_id = o.peer_id AND t.tg_message_id = o.tg_message_id
     WHERE o.manager_user_id = ${managerUserId}::uuid AND o.peer_id = ${String(peerId)}::bigint
       AND o.status IN ('sent', 'unknown') AND t.id IS NULL ${from}
     ORDER BY coalesce(o.sent_at, o.step_claimed_at, o.queued_at) DESC
     LIMIT ${AGENT_LIMITS.contextMessages}`);
  return [...rows].map((r) => ({ at: new Date(Number(r.ms)), body: r.body, ...(r.holding === true ? { holding: true } : {}) }));
}

/**
 * The tayyor matns said in this silence — the ONE reading both the run's choice (`handleInbound`: a burst gets no
 * second line of a kind already said) and the gate (auto-send `autoLoopFact`: the machine never presses one) ask, over
 * the same lines: the recent window the rules count, and our sends the thread lost (the independent check of the seam
 * fixes, F1 — an 'unknown' media line read as never said, and the next photo of the same silence got it again).
 */
export async function toldInSilenceOf(
  managerUserId: string,
  peerId: bigint,
  messages: readonly ChatMessage[],
): Promise<ReadonlySet<SystemReplyReason>> {
  return (await silenceOf(managerUserId, peerId, messages)).told;
}

/**
 * `toldInSilenceOf`'s reading with the lost sends it read beside it — what the run's choice of a tayyor matn needs both
 * of (run `handleInbound`: which lines the line answers, system-reply `linesAfterOurSends`, and what was told), from
 * one read of the outbox.
 */
export async function silenceOf(
  managerUserId: string,
  peerId: bigint,
  messages: readonly ChatMessage[],
): Promise<{ told: ReadonlySet<SystemReplyReason>; uncopied: readonly UncopiedSend[] }> {
  const uncopied = await uncopiedSendsFor(managerUserId, peerId, messages[0]?.sentAt ?? null);
  return { told: toldInSilence(messages, uncopied), uncopied };
}

/** The figures a customer stated, each as a REFERENCE the yo'lkira tool can take (money-2). */
export function measureCandidates(messages: readonly ChatMessage[]): MeasureCandidate[] {
  const out: MeasureCandidate[] = [];
  let w = 0;
  let v = 0;
  for (const m of messages) {
    const said = saidText(m);
    if (m.direction !== 'in' || !said) continue;
    const facts = parseManualFacts(said);
    if (Number(facts.weightKg) > 0) out.push({ ref: `w${++w}`, kind: 'weight', value: Number(facts.weightKg), messageRef: m.ref });
    if (Number(facts.volumeM3) > 0) out.push({ ref: `v${++v}`, kind: 'volume', value: Number(facts.volumeM3), messageRef: m.ref });
  }
  return out;
}

/** The dominant script of the customer's last five inbound messages with ≥ 3 letters (fit-6). */
export function customerScriptOf(messages: readonly ChatMessage[]): ScriptName | null {
  const texts = messages
    .filter((m) => m.direction === 'in' && [...m.body.matchAll(/\p{L}/gu)].length >= 3)
    .slice(-5)
    .map((m) => m.body);
  if (texts.length === 0) return null;
  const s = dominantScript(texts.join('\n'));
  return s === 'none' ? null : s;
}

/** How many of the chat's calculation chains a run reads (the newest by their last link) — five, as before §1.7. */
export const CONTEXT_CHAINS = 5;

/**
 * One calculation CHAIN of this chat (SPEC-P2-v2 §1.7, §1.5): what the agent linked under one root
 * (`agent_calc_links.root_request_id`) — the request its submit landed, the hand-back loop's resubmission linked
 * under the same root — and every correction the VED opened off any of them (`supersedes_request_id`, the walk
 * `calc/chain.ts` makes). A link holds the request it LANDED; the VED's correction is a new request no link names,
 * so a join on the link alone read «answered» while the correction was being written.
 */
export interface CalcChain {
  /** The chain's root, as the links name it. */
  root: string;
  /** The chain's newest link — what the context listed by. */
  linkedAt: Date;
  /** The chain's newest member, by when it was requested. */
  newestId: string;
  newestRequestedAt: Date;
  section: string | null;
  /** `open` while ANY member is open; else the newest member's own ending (a return reason = returned). */
  status: 'open' | 'answered' | 'returned';
  /** The card the newest member sits on, and the client of that card when it is a deal. */
  entityType: string;
  entityId: string;
  dealClientId: string | null;
  /** The newest member's card label — a deal's code or a lead's name (the card's «B-…/lid» words). */
  cardLabel: string | null;
  /** Every member of the chain — what «is this request one of this chat's» is asked against (calc-price `calcPriceFor`). */
  memberIds: string[];
  /** When the newest member ended — answered, sealed or handed back (`completed_at`); null while it is open. */
  endedAt: Date | null;
  /** The newest member's card still takes jobs: its deal's or lead's stage is of kind `open` (not won, not lost). */
  cardOpen: boolean;
  /**
   * The «↩️ Ma'lumot to'ldiring» task the VED opened for THE NEWEST MEMBER ITSELF (`calc_return_tasks`, fix pass 4)
   * stands open on that card for this account — the task the hand-back loop closes (calc/service `closeReturnTasks`,
   * the same predicate). Never another job's task on the same card: a lead holds every job its chat sends, and a loop
   * he closed by hand must stay closed while another job's task is open. One migration behind: false (no loop).
   */
  returnTaskOpen: boolean;
}

/**
 * The chat's chains, newest link first — `limit` of them (a run reads `CONTEXT_CHAINS`; the gate and the landing read
 * all). One statement: the chains' members are the links' requests and their roots, and every request that
 * supersedes one of them, walked down (capped in depth — a cycle is impossible by construction and a hang in a run
 * is not). Pooled; never inside a transaction.
 */
export async function chatCalcChains(managerUserId: string, peerId: bigint, limit: number | null = null): Promise<CalcChain[]> {
  const { agentFullP2Ready } = await import('./config');
  const returnTaskOpen = (await agentFullP2Ready())
    ? sql`EXISTS (
             SELECT 1 FROM calc_return_tasks b JOIN tasks tk ON tk.id = b.task_id
              WHERE b.request_id = n.id
                AND tk.origin = 'calc_return' AND tk.entity_type = n.entity_type AND tk.entity_id = n.entity_id
                AND tk.assignee_id = ${managerUserId}::uuid AND tk.status = 'open'
           )`
    : sql`false`;
  const rows = (await db.execute(sql`
    WITH RECURSIVE linked AS (
      SELECT root_request_id AS root, request_id AS id, created_at
        FROM agent_calc_links
       WHERE manager_user_id = ${managerUserId}::uuid AND peer_id = ${String(peerId)}::bigint
    ), roots AS (
      SELECT root, max(created_at) AS linked_at FROM linked GROUP BY root
       ORDER BY max(created_at) DESC
       ${limit === null ? sql`` : sql`LIMIT ${limit}`}
    ), seeds AS (
      SELECT r.root, r.root AS id FROM roots r
      UNION
      SELECT l.root, l.id FROM linked l JOIN roots r ON r.root = l.root
    ), tree AS (
      SELECT root, id, 0 AS depth FROM seeds
      UNION ALL
      SELECT t.root, c.id, t.depth + 1
        FROM calc_requests c JOIN tree t ON c.supersedes_request_id = t.id
       WHERE t.depth < 64
    )
    SELECT r.root::text AS root, r.linked_at, n.id::text AS newest_id, n.requested_at, n.section,
           n.completed_at, n.return_reason, n.entity_type, n.entity_id::text AS entity_id,
           d.client_id::text AS deal_client_id,
           coalesce(d.code, l.name) AS card_label,
           coalesce((SELECT ds.kind FROM deal_stages ds WHERE ds.id = d.stage_id), (SELECT ls.kind FROM lead_stages ls WHERE ls.id = l.stage_id)) = 'open' AS card_open,
           ${returnTaskOpen} AS return_task_open,
           EXISTS (SELECT 1 FROM tree t JOIN calc_requests c ON c.id = t.id WHERE t.root = r.root AND c.completed_at IS NULL) AS any_open,
           ARRAY(SELECT DISTINCT t.id::text FROM tree t WHERE t.root = r.root) AS member_ids
      FROM roots r
      CROSS JOIN LATERAL (
        SELECT c.* FROM tree t JOIN calc_requests c ON c.id = t.id
         WHERE t.root = r.root ORDER BY c.requested_at DESC, c.id DESC LIMIT 1
      ) n
      LEFT JOIN deals d ON n.entity_type = 'deal' AND d.id = n.entity_id
      LEFT JOIN leads l ON n.entity_type = 'lead' AND l.id = n.entity_id
     ORDER BY r.linked_at DESC
  `)) as unknown as {
    root: string;
    linked_at: string | Date;
    newest_id: string;
    requested_at: string | Date;
    section: string | null;
    completed_at: string | Date | null;
    return_reason: string | null;
    entity_type: string;
    entity_id: string;
    deal_client_id: string | null;
    card_label: string | null;
    card_open: boolean | null;
    return_task_open: boolean;
    any_open: boolean;
    member_ids: string[] | null;
  }[];
  return rows.map((r) => ({
    root: r.root,
    linkedAt: new Date(r.linked_at),
    newestId: r.newest_id,
    newestRequestedAt: new Date(r.requested_at),
    section: r.section ?? null,
    status: r.any_open || r.completed_at === null ? 'open' : r.return_reason ? 'returned' : 'answered',
    entityType: r.entity_type,
    entityId: r.entity_id,
    dealClientId: r.deal_client_id,
    cardLabel: r.card_label,
    memberIds: [...new Set(r.member_ids ?? [])],
    endedAt: r.completed_at === null ? null : new Date(r.completed_at),
    cardOpen: r.card_open === true,
    returnTaskOpen: r.return_task_open === true,
  }));
}

/** The whole context for a run. */
/** The newest draft he APPROVED this week that priced or asked a road (review R1) — a pending or rejected one quoted nobody. */
export async function lastQuoteFor(managerUserId: string, peerId: bigint): Promise<LastQuote | null> {
  const [quoted] = await db
    .select({
      memory: sql<unknown>`${agentDrafts.policy}->'memory'`,
      at: agentDrafts.createdAt,
      // Every part of the turn, in part order — each is its own chat line (1b). `${agentDrafts}.id`, never
      // `agentDrafts.id`: inside the subquery an unqualified `"id"` is the outbox row's own (#128).
      sent: sql<{ text: string; tg: string | null }[] | null>`(SELECT json_agg(json_build_object('text', o.body, 'tg', o.tg_message_id::text) ORDER BY ${partNoOf('o')}, o.queued_at) FROM agent_outbox o WHERE o.draft_id = ${agentDrafts}.id)`,
      body: sql<string | null>`coalesce(${agentDrafts.finalBody}, ${agentDrafts.proposedBody})`,
      edited: sql<boolean>`(${agentDrafts.finalBody} IS NOT NULL AND ${agentDrafts.finalBody} IS DISTINCT FROM ${agentDrafts.proposedBody})`,
    })
    .from(agentDrafts)
    .where(
      and(
        eq(agentDrafts.managerUserId, managerUserId),
        eq(agentDrafts.peerId, peerId),
        eq(agentDrafts.status, 'approved'),
        gte(agentDrafts.createdAt, new Date(Date.now() - 7 * 86_400_000)),
        sql`${agentDrafts.policy}->'memory'->>'quotedRoad' IS NOT NULL`,
      ),
    )
    .orderBy(desc(agentDrafts.createdAt))
    .limit(1);
  if (!quoted) return null;
  // No outbox row (a draft approved before the outbox kept one): the draft's own words, as one message.
  const echoes: QuoteEcho[] = quoted.sent?.length
    ? quoted.sent.map((e) => ({ text: e.text, tgMessageId: e.tg === null ? null : BigInt(e.tg) }))
    : quoted.body === null
      ? []
      : [{ text: quoted.body, tgMessageId: null }];
  return lastQuoteOf(quoted.memory, quoted.at, { echoes, edited: quoted.edited === true });
}

export async function loadContext(managerUserId: string, peerId: bigint, anchorTgMessageId: bigint | null): Promise<AgentContext> {
  const [identity, windows] = await Promise.all([chatIdentity(managerUserId, peerId), chatMessages(managerUserId, peerId)]);
  // Every rule below counts the RECENT window; only the prompt and the citations read `history` (#1622).
  const { history, recent: messages } = windows;
  // What was read off this window's files, and the figures a «ha» confirmed put on that very line (stage 2a) — before
  // any rule below reads what the customer said.
  const senses = await sensesOf(managerUserId, peerId, messages);
  // Our last ANSWER and the customer's lines since it (stage 1b P2): a holding line — «…javobini shu yerga yozaman» —
  // answered nothing, so the run that finally answers still reads the question it stood after (last-out.ts).
  const lastOut = lastAnswerOut(messages);
  const burst = burstSince(messages);
  const anchor =
    anchorTgMessageId === null
      ? ([...messages].reverse().find((m) => m.direction === 'in') ?? null)
      : (messages.find((m) => m.tgMessageId === anchorTgMessageId) ?? null);
  const [conv] = await db
    .select({ locale: agentConversations.locale })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, managerUserId), eq(agentConversations.peerId, peerId)));
  // The chat's calculations by CHAIN (SPEC-P2-v2 §1.7): a correction the VED opened reads «open» while it is written,
  // never «answered» off the request it replaces.
  const calcs = await chatCalcChains(managerUserId, peerId, CONTEXT_CHAINS);
  const lastQuote = await lastQuoteFor(managerUserId, peerId);
  // A lead chat's stage (§3.4): a client chat prints none — its lead is the won one.
  const leadStage = identity.clientId === null && identity.leadId !== null ? await leadStageOf(identity.leadId) : null;
  // The record (stage 1b P2) and the stage it prints — derived from the facts above, never from the model.
  const record = await loadRecord(managerUserId, peerId, {
    client: identity.clientId !== null,
    cargoClientIds: identity.cargoAllowed ? identity.codes.map((c) => c.id) : [],
    calcOpen: calcs.some((c) => c.status === 'open'),
    priced: lastQuote !== null || calcs.some((c) => c.status === 'answered'),
  });
  return {
    managerUserId,
    peerId,
    messages,
    history,
    anchor,
    burst,
    lastOut,
    identity,
    storedLocale: (conv?.locale as AgentLocale | null) ?? null,
    customerScript: customerScriptOf(messages),
    measures: measureCandidates(messages),
    openCalcs: calcs.map((c) => ({
      requestId: c.newestId,
      section: c.section,
      createdAt: c.linkedAt,
      // Words, never the answer's amount (leak-10): the model learns that a
      // price exists, not what it is.
      status: c.status,
    })),
    ruleDecision: identity.ruleDecision,
    lastQuote,
    leadStage,
    record,
    readings: senses?.readings ?? null,
    readbacks: senses?.readbacks ?? [],
  };
}

/**
 * The recent window's readings with what the customer said of each, and every confirmed sheet written onto the line
 * that confirmed it. Null one migration behind 0160. The windows share their objects, so the older part of the chat
 * the model reads carries the same line.
 */
async function sensesOf(
  managerUserId: string,
  peerId: bigint,
  messages: readonly ChatMessage[],
): Promise<{ readings: ChatReading[]; readbacks: ReadbackView[] } | null> {
  if (!(await agentSensesReady())) return null;
  const kept = messages.flatMap((m) => (m.files ?? []).map((f) => ({ m, f })));
  const [views, readbacks] = await Promise.all([readingsOf(kept.map((k) => k.f.attachmentId)), chatReadbacks(managerUserId, peerId)]);
  for (const b of readbacks) {
    if (b.status !== 'confirmed') continue;
    const line = messages.find((m) => m.direction === 'in' && m.tgMessageId === b.answerTgMessageId);
    if (line) line.confirmed = sheetLine(b.sheet) || null;
  }
  let n = 0;
  const readings = kept.flatMap(({ m, f }): ChatReading[] => {
    const v = views.get(f.attachmentId);
    if (!v) return [];
    // The newest answer about this file; a second look made since is a new set of figures nobody has answered.
    const said = readbacks.filter((b) => b.attachmentIds.includes(f.attachmentId) && (b.status === 'confirmed' || b.status === 'corrected')).at(-1);
    const answered = said && !(said.status === 'corrected' && v.escalated && said.answeredAt !== null && v.createdAt.getTime() >= said.answeredAt.getTime());
    return [
      {
        ...v,
        ref: `R${++n}`,
        messageRef: m.ref,
        fileName: f.fileName,
        direction: m.direction,
        state: answered ? (said.status as 'confirmed' | 'corrected') : 'unconfirmed',
      },
    ];
  });
  return { readings, readbacks };
}

/** The customer's read papers in one state — what a sheet is made of. */
export function papersIn(ctx: Pick<AgentContext, 'readings'>, state: ChatReading['state']): (SheetPaper & { exact: boolean })[] {
  return (ctx.readings ?? [])
    .filter((r) => r.direction === 'in' && r.status === 'done' && r.result !== null && r.state === state)
    .map((r) => ({ attachmentId: r.attachmentId, result: r.result!, exact: r.exact }));
}

/** The lead's stage — its name and kind, nothing else (never the lost reason). Null for a lead that is gone. */
export async function leadStageOf(leadId: string): Promise<{ name: string; kind: string } | null> {
  const rows = (await db.execute(sql`
    SELECT s.name, s.kind FROM leads l JOIN lead_stages s ON s.id = l.stage_id WHERE l.id = ${leadId}::uuid
  `)) as unknown as { name: string; kind: string }[];
  return [...rows][0] ?? null;
}

