import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { isUuidShaped } from '../../platform/audit/fields';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentActs, agentConversations, agentDrafts, agentOutbox, clients, kbFacts, leadStages, leads, tgMessages } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { machineHands } from '../../platform/settings/agent-seat';
import type { ActChat, ActCheck, ActChoice, ActExecutor, ActRun } from './acts';
import { openCase } from './cases';
import { codeOpenOfAct } from './code-opens';
import { closingLocaleOf, closingParts, duplicatesTail, idTail, type AddressFact } from './closing';
import { expectCargoOf, storedMeasures, type SaidMeasures } from './code-arrival';
import { lastInboundAt } from './holding';
import { receivingAddressFacts } from './kb';
import type { AgentLocale } from './locale';
import { AGENT_LOCALES } from './locale';
import { machineMayTouch } from './machine-owner';
import { placesOf } from './origin';
import type { OpenedCode } from './record-text';
import { insertTurnRows, mintRandomId, outboxTurnRowFor, withdrawWaitingLoneLines } from './outbox-parts';
import { linkFuseOpen } from './policy-input';
import { releaseAt } from './send-step';
import { sendWindowFor } from './send-window';
import { queueSeatCard } from './seat-cards';
import { maySpeakForSeat } from './speakers';
import { joinParts, type TurnPart } from './turn';

/**
 * «Kod ochish» (stage 1c, P6): the customer says he is shipping, the AI ASKS — the act stands `asked`, its case card
 * goes to the seat's speakers — and a person's one tap opens the client's code (`winLead`, the door every won lead goes
 * through) and sends the customer the code, how to mark the boxes, the warehouse's address and the bot's link. Under
 * `nazoratda` (code-alone.ts, stage 5 P1; not selectable yet) the customer's own «Ha» stands for the tap. No word of the code or the address is
 * ever the model's: it names two of the customer's own lines, and `closing.ts` writes the rest from the knowledge base.
 */

export interface OpenCodeArgs {
  /** The customer's line that says he ships. */
  commitMessageId: string;
  /** The warehouse fact the tool matched to the city he named; null on the flight. */
  factId: string | null;
  /** The flight: the address is a person's to write (17 c). */
  air: boolean;
  locale: AgentLocale;
  /** What he said his cargo measures, for the arrival the warehouse waits for (stage 5 P3). */
  measures: SaidMeasures;
}

/** What an act of this key ends with (`agent_acts.result`). */
export interface OpenCodeResult {
  clientId: string;
  clientCode: string;
  dealId: string;
  minted: boolean;
  /** The closing turn, or null and why it was not written: the code stands either way. */
  draftId: string | null;
  messageRefusal: string | null;
}

export const openCode: ActExecutor = {
  parse(raw) {
    const r = (raw ?? {}) as Partial<Record<keyof OpenCodeArgs, unknown>>;
    if (typeof r.commitMessageId !== 'string' || !isUuidShaped(r.commitMessageId)) return { ok: false, refusal: 'bad_input' };
    const factId = typeof r.factId === 'string' && isUuidShaped(r.factId) ? r.factId.toLowerCase() : null;
    const air = r.air === true;
    // One or the other: a truck with no warehouse is a question to the customer, never an act.
    if ((factId === null) !== air) return { ok: false, refusal: 'bad_input' };
    if (!(AGENT_LOCALES as readonly unknown[]).includes(r.locale)) return { ok: false, refusal: 'bad_input' };
    const args: OpenCodeArgs = { commitMessageId: r.commitMessageId.toLowerCase(), factId, air, locale: r.locale as AgentLocale, measures: storedMeasures(r.measures) };
    return {
      ok: true,
      act: {
        args: { ...args },
        idemKey: (chat) => `open_code:${chat.managerUserId}:${chat.peerId}:${chat.runId ?? `a${chat.anchorTgMessageId}`}`,
        precheck: (chat, handle) => mayOpen(chat, args, handle),
        choose: (chat, choice) => chooseClient(chat, choice),
        execute: (chat, actId, choice) => open(chat, actId, args, choice),
      },
    };
  },
};

/** The lead the code would be opened for, while it is still one the machine may ask about. */
async function mayOpen(chat: ActChat, args: OpenCodeArgs, handle: Db | Tx): Promise<ActCheck> {
  const [conv] = await handle
    .select({ humanUntil: agentConversations.humanUntil })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, chat.managerUserId), eq(agentConversations.peerId, chat.peerId)));
  if (conv?.humanUntil != null && conv.humanUntil.getTime() > Date.now()) return { ok: false, refusal: 'taken_over' };
  if (chat.clientId !== null) return { ok: false, refusal: 'has_client' };
  if (chat.leadId === null) return { ok: false, refusal: 'no_lead' };
  // The chat itself may have been tied to a client by hand since the card was drawn.
  const [line] = await handle
    .select({ clientId: tgMessages.clientId })
    .from(tgMessages)
    .where(chatOf(chat))
    .orderBy(desc(tgMessages.tgMessageId))
    .limit(1);
  if (line?.clientId) return { ok: false, refusal: 'has_client' };
  const [lead] = await handle
    .select({ clientId: leads.clientId, ownerId: leads.ownerId, kind: leadStages.kind })
    .from(leads)
    .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
    .where(eq(leads.id, chat.leadId));
  if (!lead) return { ok: false, refusal: 'no_lead' };
  if (lead.clientId) return { ok: false, refusal: 'has_client' };
  if (lead.kind !== 'open') return { ok: false, refusal: 'lead_closed' };
  if (!machineMayTouch({ kind: 'lead', ownerId: lead.ownerId }, await machineHands(chat.managerUserId, handle))) return { ok: false, refusal: 'not_ours' };
  const { aboutClientsOf } = await import('../crm/lead-about');
  if ((await aboutClientsOf([chat.leadId])).has(chat.leadId)) return { ok: false, refusal: 'lead_about_client' };
  if (args.factId !== null && !(await liveFact(args.factId, handle))) return { ok: false, refusal: 'fact_gone' };
  return { ok: true };
}

async function liveFact(id: string, handle: Db | Tx = db): Promise<AddressFact | null> {
  return (await receivingAddressFacts(handle)).find((f) => f.id === id) ?? null;
}

const chatOf = (chat: { managerUserId: string; peerId: bigint }) =>
  and(eq(tgMessages.managerUserId, chat.managerUserId), eq(tgMessages.peerId, chat.peerId));

export interface DuplicateClient {
  id: string;
  code: string;
  name: string;
}

/** The active clients who already answer to the lead's phone — one person may hold several codes (#407). */
export async function duplicatesOf(leadId: string | null): Promise<DuplicateClient[]> {
  if (!leadId) return [];
  const [lead] = await db.select({ phone: leads.phone }).from(leads).where(eq(leads.id, leadId));
  if (!lead?.phone) return [];
  const { activeClientsByPhone } = await import('../client-cabinet/service');
  const rows = await activeClientsByPhone(lead.phone);
  return rows
    .map((c) => ({ id: c.id, code: c.clientCode, name: c.name }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** A phone that already has a client is never minted over in silence: the presser must have SEEN the list he overrules. */
async function chooseClient(chat: ActChat, choice: ActChoice): Promise<ActCheck> {
  const dups = await duplicatesOf(chat.leadId);
  if (choice.mode === 'attach') {
    return dups.filter((d) => idTail(d.id) === choice.tail).length === 1 ? { ok: true } : { ok: false, refusal: 'duplicate_client' };
  }
  if (dups.length === 0) return { ok: true };
  if (choice.mode === 'confirm' && choice.tail === duplicatesTail(dups.map((d) => d.id))) return { ok: true };
  return { ok: false, refusal: 'duplicate_client' };
}

/** The win, then the customer's messages. A code that opened stays opened: what the messages lack is told to a person. */
async function open(chat: ActChat, actId: string, args: OpenCodeArgs, choice: ActChoice): Promise<ActRun> {
  const leadId = chat.leadId;
  if (!leadId) return { ok: false, refusal: 'no_lead' };
  let attachCode: string | undefined;
  if (choice.mode === 'attach') {
    attachCode = (await duplicatesOf(leadId)).find((d) => idTail(d.id) === choice.tail)?.code;
    if (!attachCode) return { ok: false, refusal: 'duplicate_client' };
  }
  const { CrmError, winLead } = await import('../crm/service');
  const [lead] = await db.select({ ownerId: leads.ownerId }).from(leads).where(eq(leads.id, leadId));
  let won: Awaited<ReturnType<typeof winLead>>;
  try {
    won = await winLead(
      leadId,
      // The act's id is the win's token: a second execution finds the first one's deal and answers it.
      { token: actId, attachCode, salesManagerId: wonOwnerFor(lead, chat.managerUserId), addressCard: 'skip' },
      { actorId: chat.managerUserId },
    );
  } catch (err) {
    if (err instanceof CrmError) return { ok: false, refusal: err.code };
    throw err;
  }
  const { openedHow, recordOpen } = await import('./code-opens');
  const openId = await recordOpen(chat, actId, won, await openedHow(actId));
  await expectCargoOf(openId, won, chat, args);
  const { draftId, refusal } = await sendClosing(chat, actId, args, won, new Date());
  const result: OpenCodeResult = {
    clientId: won.clientId,
    clientCode: won.clientCode,
    dealId: won.dealId,
    minted: won.minted,
    draftId,
    messageRefusal: refusal,
  };
  return { ok: true, result: { ...result } };
}

/** Whose the new client is: the lead's owner — the seat, when nobody was. */
export function wonOwnerFor(lead: { ownerId: string | null } | undefined, holderId: string): string {
  return lead?.ownerId ?? holderId;
}

type ClosingWrite = { draftId: string | null; refusal: string | null };

/** The turn's parts as they would go now: the address off the live fact, the link only where the bot can open for him. */
async function partsFor(
  chat: Pick<ActChat, 'managerUserId' | 'peerId'>,
  args: OpenCodeArgs,
  won: { clientId: string; clientCode: string },
): Promise<{ parts: TurnPart[]; addressLost: boolean }> {
  const fact = args.factId === null ? null : await currentFact(args.factId);
  const { hasLinkablePhone } = await import('../client-card/address-card');
  const [client] = await db.select({ phones: clients.phones }).from(clients).where(eq(clients.id, won.clientId));
  let botUrl: string | null = null;
  if (hasLinkablePhone(client?.phones) && (await linkFuseOpen(chat.managerUserId, chat.peerId))) {
    const { mijozBotLink } = await import('../../platform/telegram/bot');
    botUrl = await mijozBotLink();
  }
  return {
    parts: closingParts({ code: won.clientCode, locale: closingLocaleOf(args.locale), fact, botUrl }),
    addressLost: args.factId !== null && fact === null,
  };
}

/** The fact as it stands: itself while live, else the ONE live warehouse of the same place (he re-typed the address). */
async function currentFact(factId: string): Promise<AddressFact | null> {
  const facts = await receivingAddressFacts();
  const own = facts.find((f) => f.id === factId);
  if (own) return own;
  const [old] = await db.select({ question: kbFacts.question, answer: kbFacts.answer }).from(kbFacts).where(eq(kbFacts.id, factId));
  if (!old) return null;
  const places = placesOf([{ name: old.question ?? '', address: old.answer }]);
  const same = facts.filter((f) => [...placesOf([{ name: f.question ?? '', address: f.answer }])].some((p) => places.has(p)));
  return same.length === 1 ? same[0]! : null;
}

/** Writes the closing turn; never throws — the code is opened, and a lost message is the sweep's alarm. */
async function sendClosing(
  chat: ActChat,
  actId: string,
  args: OpenCodeArgs,
  won: { clientId: string; clientCode: string },
  now: Date,
  drop: ReadonlySet<string> = new Set(),
): Promise<ClosingWrite> {
  try {
    const { parts, addressLost } = await partsFor(chat, args, won);
    const left = parts.filter((p) => !drop.has(p.body));
    if (left.length === 0) return { draftId: null, refusal: 'already_sent' };
    const draftId = await writeClosing(chat, actId, args.locale, won.clientId, left, now);
    return { draftId, refusal: draftId === null ? 'no_line' : addressLost ? 'fact_gone' : null };
  } catch (err) {
    logger.error({ err, actId }, '[agent] the code is open, its message was not written');
    return { draftId: null, refusal: 'failed' };
  }
}

const writeClosing = (chat: Pick<ActChat, 'managerUserId' | 'peerId'>, actId: string, locale: AgentLocale, clientId: string, parts: TurnPart[], now: Date) =>
  writeSystemTurn(chat, { clientId, leadId: null }, locale, parts, { actId }, now);

/**
 * A turn the CODE wrote and no model saw, approved as it is born: the code with its address (`actId`), and the one line
 * that takes a wrong code back (`cancelOf`, code-cancel.ts — under its own key, because every reader of «did the code
 * reach the customer» finds its drafts by `actId`).
 */
export async function writeSystemTurn(
  chat: Pick<ActChat, 'managerUserId' | 'peerId'>,
  who: { clientId: string | null; leadId: string | null },
  locale: AgentLocale,
  parts: TurnPart[],
  mark: { actId: string } | { cancelOf: string },
  now: Date,
): Promise<string | null> {
  const [newest] = await db
    .select({ id: tgMessages.tgMessageId })
    .from(tgMessages)
    .where(and(chatOf(chat), eq(tgMessages.direction, 'in')))
    .orderBy(desc(tgMessages.tgMessageId))
    .limit(1);
  if (!newest) return null;
  const subject = { managerUserId: chat.managerUserId, peerId: chat.peerId, ...who };
  const sendAt = releaseAt(now, await lastInboundAt(subject), await sendWindowFor(subject));
  return db.transaction(async (tx) => {
    // «Kod va manzilni shu yerga yuboraman» still waiting beside the code itself would arrive after it.
    await withdrawWaitingLoneLines(tx, subject);
    const [draft] = await tx
      .insert(agentDrafts)
      .values({
        runId: null,
        ...subject,
        anchorTgMessageId: newest.id,
        kind: 'reply',
        proposedBody: joinParts(parts),
        language: locale,
        category: 'other',
        policy: { system: 'closing', parts, ...mark } as never,
        status: 'approved',
        decidedBy: chat.managerUserId,
        decidedAt: now,
      })
      .returning({ id: agentDrafts.id });
    const draftId = draft!.id;
    await insertTurnRows(
      tx,
      {
        draftId,
        ...subject,
        answersTgMessageId: newest.id,
        queuedBy: chat.managerUserId,
        queuedAt: now,
        nextStepAt: sendAt,
        releaseAt: sendAt.getTime() > now.getTime() ? sendAt : null,
      },
      parts,
      mintRandomId,
    );
    await writeAudit(tx, { actorId: null }, {
      entityType: 'agent_draft',
      entityId: draftId,
      action: 'status_change',
      before: null,
      after: { status: 'approved', via: 'ai_act', system: 'closing', ...mark },
    });
    return draftId;
  });
}

export type AskOpenCode =
  | { ok: true; caseId: string; created: boolean }
  /** The customer himself is asked (`nazoratda`, code-alone.ts): the turn carries the code's own question. */
  | { ok: true; ask: { actId: string } }
  | { ok: false; refusal: string };
type CaseOpened = Exclude<AskOpenCode, { ask: unknown }>;

/**
 * The model's `open_code`, its two lines already resolved: the act, then the case whose card carries the button. One
 * open request per chat — a later run that asks again is told of the first, whatever warehouse it read this time.
 */
export async function askToOpenCode(chat: ActChat, args: OpenCodeArgs): Promise<AskOpenCode> {
  const [waiting] = await db
    .select({ id: agentActs.id, caseId: agentActs.caseId, input: agentActs.input })
    .from(agentActs)
    .where(
      and(
        eq(agentActs.managerUserId, chat.managerUserId),
        eq(agentActs.peerId, chat.peerId),
        eq(agentActs.act, 'open_code'),
        inArray(agentActs.status, ['asked', 'approved']),
      ),
    )
    .limit(1);
  if (waiting?.caseId) return { ok: true, caseId: waiting.caseId, created: false };
  const { askCustomer, confirmOf } = await import('./code-alone');
  // One that waits for the customer's «Ha» is asked of him again below, on what this run read.
  if (waiting && !confirmOf(waiting.input)) return caseOfAct(chat, waiting.id);
  // «✖ Yo'q» stands for a day: the customer's next «ha, yuboraman» is not a second card for the same answer.
  const [refused] = await db
    .select({ id: agentActs.id })
    .from(agentActs)
    .where(
      and(
        eq(agentActs.managerUserId, chat.managerUserId),
        eq(agentActs.peerId, chat.peerId),
        eq(agentActs.act, 'open_code'),
        eq(agentActs.status, 'refused'),
        sql`${agentActs.decidedAt} > now() - interval '1 day'`,
      ),
    )
    .limit(1);
  if (refused) return { ok: false, refusal: 'refused' };
  const alone = await askCustomer(chat, args);
  if (alone) return { ok: true, ask: alone };
  const { cancelAskedActs, performAct } = await import('./acts');
  // A question that never reached him must not answer for the card.
  if (waiting) await cancelAskedActs(db, { actId: waiting.id }, 'asked_again');
  const act = await performAct('open_code', chat, args);
  if (!act.ok) return { ok: false, refusal: act.error ?? act.refusal };
  return caseOfAct(chat, act.actId);
}

/** The act's case, opened under the act's own key — a run that died between the two finds it on the next call. */
export async function caseOfAct(chat: ActChat, actId: string): Promise<CaseOpened> {
  const [lead] = chat.leadId ? await db.select({ name: leads.name }).from(leads).where(eq(leads.id, chat.leadId)) : [];
  const opened = await openCase({
    managerUserId: chat.managerUserId,
    peerId: chat.peerId,
    clientId: chat.clientId,
    leadId: chat.leadId,
    kind: 'act',
    topic: 'supervisor',
    question: caseTitle(lead?.name ?? null),
    anchorTgMessageId: chat.anchorTgMessageId,
    burstSeenAt: chat.burstSeenAt,
    runId: chat.runId,
    dedupeKey: `act:${actId}`,
  });
  const { cancelAskedActs, setActCase } = await import('./acts');
  if (!opened.ok) {
    // An act nobody can press is not left standing: it would answer «already asked» for ever.
    await cancelAskedActs(db, { actId }, opened.refusal);
    return { ok: false, refusal: opened.refusal };
  }
  await setActCase(actId, opened.caseId);
  return { ok: true, caseId: opened.caseId, created: opened.created };
}

/** Digits left out: a customer's Telegram name may be a phone or a price, and the case's text refuses figures. */
function caseTitle(name: string | null): string {
  const plain = (name ?? '').replace(/[\p{N}\p{Sc}]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 80);
  return plain ? `Kod ochish: ${plain}` : 'Kod ochish';
}

/** What a card of this act draws. */
export interface OpenCodeFacts {
  actId: string;
  status: string;
  error: string | null;
  leadName: string | null;
  phone: string | null;
  /** The customer's own words that he ships. */
  commitLine: string | null;
  air: boolean;
  /** The warehouse's question line, as the knowledge page names it. */
  warehouse: string | null;
  factGone: boolean;
  /** The messages, the code's place held by «…» until it is minted. */
  blocks: string[];
  duplicates: DuplicateClient[];
  result: OpenCodeResult | null;
  /** The register's row of the code it opened (stage 5) — null when none stands behind it (attached, or before 0167). */
  open: { id: string; cancelled: boolean; awaited: boolean } | null;
}

export async function openCodeFactsOf(caseId: string): Promise<OpenCodeFacts | null> {
  const [row] = await db
    .select()
    .from(agentActs)
    .where(and(eq(agentActs.caseId, caseId), eq(agentActs.act, 'open_code')))
    .orderBy(desc(agentActs.createdAt))
    .limit(1);
  if (!row) return null;
  const input = row.input as { args?: unknown; chat?: { leadId?: unknown } };
  const args = argsOfAct(input.args);
  if (!args) return null;
  const leadId = typeof input.chat?.leadId === 'string' ? input.chat.leadId : null;
  const [lead] = leadId ? await db.select({ name: leads.name, phone: leads.phone }).from(leads).where(eq(leads.id, leadId)) : [];
  const [line] = await db.select({ body: tgMessages.body }).from(tgMessages).where(eq(tgMessages.id, args.commitMessageId));
  const asked = row.status === 'asked';
  const fact = args.factId === null ? null : await liveFact(args.factId);
  const opened = row.status === 'done' ? await codeOpenOfAct(row.id) : null;
  return {
    actId: row.id,
    status: row.status,
    error: row.error,
    leadName: lead?.name ?? null,
    phone: lead?.phone || null,
    commitLine: line?.body ?? null,
    air: args.air,
    warehouse: fact?.question ?? null,
    factGone: args.factId !== null && fact === null,
    blocks: closingParts({ code: '…', locale: closingLocaleOf(args.locale), fact, botUrl: null }).map((p) => p.body),
    duplicates: asked ? await duplicatesOf(leadId) : [],
    result: row.status === 'done' ? resultOf(row.result) : null,
    open: opened ? { id: opened.id, cancelled: opened.cancelledAt !== null, awaited: opened.expectedArrivalId !== null } : null,
  };
}

/** The card an act is pressed on. */
export async function caseOfActRow(actId: string): Promise<string | null> {
  if (!isUuidShaped(actId)) return null;
  const [row] = await db.select({ caseId: agentActs.caseId }).from(agentActs).where(eq(agentActs.id, actId));
  return row?.caseId ?? null;
}

function argsOfAct(raw: unknown): OpenCodeArgs | null {
  const parsed = openCode.parse(raw);
  return parsed.ok ? (parsed.act.args as unknown as OpenCodeArgs) : null;
}

function resultOf(raw: unknown): OpenCodeResult | null {
  const r = (raw ?? {}) as Partial<OpenCodeResult>;
  return typeof r.clientId === 'string' && typeof r.clientCode === 'string' ? (r as OpenCodeResult) : null;
}

/** The turn's end, as the alarm and the re-send read it. */
type ClosingState = 'going' | 'sent' | 'lost';

/** The act's own messages that REACHED him, and whether anything of its newest turn is still to go. */
async function closingState(actId: string, result: OpenCodeResult): Promise<{ state: ClosingState; sent: Set<string> }> {
  const rows = await db
    .select({ body: agentOutbox.body, status: agentOutbox.status, draftId: agentOutbox.draftId })
    .from(agentOutbox)
    .innerJoin(agentDrafts, eq(agentDrafts.id, agentOutbox.draftId))
    .where(and(eq(agentDrafts.managerUserId, agentOutbox.managerUserId), sql`${agentDrafts.policy} ->> 'actId' = ${actId}`));
  // `unknown` went as far as Telegram and nobody knows (never re-sent by a machine — nor offered to a person as unsent).
  const sent = new Set(rows.filter((r) => r.status === 'sent' || r.status === 'unknown').map((r) => r.body));
  if (rows.some((r) => ['agent', 'parked', 'sending'].includes(r.status))) return { state: 'going', sent };
  const own = result.draftId === null ? [] : rows.filter((r) => r.draftId === result.draftId);
  return { state: own.length > 0 && own.every((r) => sent.has(r.body)) ? 'sent' : 'lost', sent };
}

/** The newest code a tap opened for this chat, and where its message is — the chat's record says it to the model. */
export async function openedCodeOf(managerUserId: string, peerId: bigint): Promise<OpenedCode | null> {
  const [row] = await db
    .select()
    .from(agentActs)
    .where(
      and(eq(agentActs.managerUserId, managerUserId), eq(agentActs.peerId, peerId), eq(agentActs.act, 'open_code'), eq(agentActs.status, 'done')),
    )
    .orderBy(desc(agentActs.createdAt), desc(agentActs.id))
    .limit(1);
  const result = row ? resultOf(row.result) : null;
  if (!row || !result) return null;
  const cancelled = (await codeOpenOfAct(row.id))?.cancelledAt ?? null;
  const state = cancelled ? 'cancelled' : (await closingState(row.id, result)).state;
  const args = argsOfAct((row.input as { args?: unknown }).args);
  return { code: result.clientCode, openedAt: row.doneAt ?? row.createdAt, message: state, noAddress: args?.factId == null };
}

export type ResendRefusal = 'server_behind' | 'act_gone' | 'forbidden' | 'still_going' | 'already_sent' | 'failed';

/** «🔁 Qayta yuborish» under the alarm: the messages that did not reach him, on his newest line, from today's facts. */
export async function resendClosing(
  actor: { id: string },
  actId: string,
  ctx: AuditContext,
  now: Date = new Date(),
): Promise<{ ok: true; code: string } | { ok: false; refusal: ResendRefusal }> {
  const { agentEngineReady } = await import('./config');
  if (!(await agentEngineReady())) return { ok: false, refusal: 'server_behind' };
  if (!isUuidShaped(actId)) return { ok: false, refusal: 'act_gone' };
  const [row] = await db.select().from(agentActs).where(and(eq(agentActs.id, actId), eq(agentActs.act, 'open_code')));
  const result = row?.status === 'done' ? resultOf(row.result) : null;
  const args = argsOfAct((row?.input as { args?: unknown } | undefined)?.args);
  if (!row || !result || !args) return { ok: false, refusal: 'act_gone' };
  if (!(await maySpeakForSeat(actor.id, row.managerUserId))) return { ok: false, refusal: 'forbidden' };
  // A code taken back since the alarm: its messages must never reach him.
  if ((await codeOpenOfAct(actId))?.cancelledAt) return { ok: false, refusal: 'act_gone' };
  const { state, sent } = await closingState(actId, result);
  if (state !== 'lost') return { ok: false, refusal: state === 'going' ? 'still_going' : 'already_sent' };
  // Two presses at once: the one that moves the pointer off the lost turn writes the new one.
  const { rewriteActResult } = await import('./acts');
  const claimed = await rewriteActResult(db, actId, { ...result, draftId: null, messageRefusal: 'resending' }, [
    sql`${agentActs.result} ->> 'draftId' IS NOT DISTINCT FROM ${result.draftId}`,
    sql`${agentActs.result} ->> 'messageRefusal' IS DISTINCT FROM 'resending'`,
  ]);
  if (!claimed) return { ok: false, refusal: 'still_going' };
  const chat: ActChat = {
    managerUserId: row.managerUserId,
    peerId: row.peerId,
    clientId: result.clientId,
    leadId: null,
    anchorTgMessageId: 0n,
    burstSeenAt: null,
    runId: null,
  };
  const wrote = await sendClosing(chat, actId, args, result, now, sent);
  await db.transaction(async (tx) => {
    await rewriteActResult(tx, actId, { ...result, draftId: wrote.draftId, messageRefusal: wrote.refusal });
    await writeAudit(tx, ctx, {
      entityType: 'agent_act',
      entityId: actId,
      action: 'update',
      before: { draftId: result.draftId },
      after: { draftId: wrote.draftId, via: 'ai_act', resent: true },
    });
  });
  if (wrote.draftId === null) return { ok: false, refusal: wrote.refusal === 'already_sent' ? 'already_sent' : 'failed' };
  return { ok: true, code: result.clientCode };
}

/** How long after the code opened a lost message is still worth an alarm. */
const ALARM_DAYS = 7;

/**
 * The minute sweep's net: a code that opened and whose messages did not all reach the customer — a night's restriction,
 * a block, a warehouse fact edited under the queue — is told ONCE per turn, with the button that sends what is missing.
 * The claim is the act's own row (`alarmed` holds the turn it was said about), written in the card's transaction.
 */
export async function alarmLostCodes(now: Date): Promise<number> {
  const { agentEngineReady } = await import('./config');
  if (!(await agentEngineReady())) return 0;
  const since = new Date(now.getTime() - ALARM_DAYS * 86_400_000).toISOString();
  const rows = await db
    .select()
    .from(agentActs)
    .where(and(eq(agentActs.act, 'open_code'), eq(agentActs.status, 'done'), sql`${agentActs.doneAt} > ${since}::timestamptz`))
    .limit(100);
  const { rewriteActResult } = await import('./acts');
  let told = 0;
  for (const row of rows) {
    const result = resultOf(row.result) as (OpenCodeResult & { alarmed?: string }) | null;
    if (!result) continue;
    // «resending» is a press in flight; one whose process died with it stands lost, and says so a sweep later.
    const turn = `${result.draftId ?? 'none'}:${result.messageRefusal ?? ''}`;
    if (result.alarmed === turn) continue;
    const lost = (await closingState(row.id, result)).state === 'lost';
    if (!lost && result.messageRefusal !== 'fact_gone') continue;
    if ((await codeOpenOfAct(row.id))?.cancelledAt) continue;
    const why = result.draftId ? ((await outboxTurnRowFor(result.draftId))?.lastError ?? null) : null;
    const sent = await db.transaction(async (tx) => {
      const claimed = await rewriteActResult(tx, row.id, { ...result, alarmed: turn }, [
        sql`${agentActs.result} ->> 'alarmed' IS DISTINCT FROM ${turn}`,
        sql`${agentActs.result} ->> 'draftId' IS NOT DISTINCT FROM ${result.draftId}`,
      ]);
      if (!claimed) return false;
      await queueSeatCard(
        {
          managerUserId: row.managerUserId,
          type: 'AgentCase',
          text: lostWords(result, lost, why),
          // The chat's ids are what a purge blanks the card by (`purge.ts chatCardsWhere`).
          extra: { live: false, managerUserId: row.managerUserId, peerId: String(row.peerId), ...(lost ? { resendActId: row.id } : {}) },
        },
        tx,
      );
      return true;
    });
    if (sent) told += 1;
  }
  return told;
}

function lostWords(result: OpenCodeResult, lost: boolean, why: string | null): string {
  if (!lost) return `⚠️ Kod ochildi (${result.clientCode}), lekin ombor manzili bilimlar sahifasida topilmadi — mijozga manzilsiz ketdi, o‘zingiz yozing.`;
  return [`⚠️ Kod ochildi (${result.clientCode}), lekin xabar mijozga yetmadi.`, ...(why ? [`Sabab: ${why}`] : [])].join('\n');
}

/** Whether an act whose process died DID open its code (`acts.ts settleLostActs`): the win's own deal is its witness. */
export async function landedOpenCode(row: typeof agentActs.$inferSelect): Promise<OpenCodeResult | null> {
  const chat = (row.input as { chat?: { leadId?: unknown } }).chat;
  if (typeof chat?.leadId !== 'string') return null;
  const { winDealId } = await import('../crm/service');
  const rows = await db.execute<{ deal_id: string; client_id: string; client_code: string }>(sql`
    SELECT d.id AS deal_id, c.id AS client_id, c.client_code
    FROM deals d JOIN clients c ON c.id = d.client_id
    WHERE d.id = ${winDealId(row.id, chat.leadId, 'main')}::uuid`);
  const won = rows[0];
  if (!won) return null;
  const [draft] = await db
    .select({ id: agentDrafts.id })
    .from(agentDrafts)
    .where(and(eq(agentDrafts.managerUserId, row.managerUserId), eq(agentDrafts.peerId, row.peerId), sql`${agentDrafts.policy} ->> 'actId' = ${row.id}`))
    .orderBy(desc(agentDrafts.createdAt))
    .limit(1);
  return { clientId: won.client_id, clientCode: won.client_code, dealId: won.deal_id, minted: true, draftId: draft?.id ?? null, messageRefusal: draft ? null : 'lost' };
}
