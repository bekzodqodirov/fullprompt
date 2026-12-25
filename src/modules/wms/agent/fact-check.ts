import { and, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import {
  agentChatRoads,
  agentDrafts,
  agentFactChecks,
  agentOutbox,
  agentQuotes,
  agentTurnBlocks,
  kbFacts,
} from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { readyTextSettings } from '../../platform/settings/service';
import { addDays, tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { mayArmAuto } from './auto-send';
import { md5 } from './block-texts';
import { agentQuotesReady, agentReadyTextsReady, readAgentConfig } from './config';
import { designated } from './designations';
import { partNoSql } from './outbox-parts';
import type { RightKey } from './right-list';
import { agentPageReaders } from './signals';
import { noteMistake, rightsPageUrl } from './step-down';
import { chatHrefOf, draftsSeenBy, type WebViewer } from './web-page';

/**
 * «Tungi tekshiruv» (stage 3b, second part §4.4): every price, address and status the customer got yesterday, compared
 * with what the system had stored when it was said. It asks no model — a checker that can itself be wrong about a
 * figure is no check. The door is «tayyor matn»; before it is on there is nothing written down to compare with.
 *
 * It never accuses the AI of a person's work: a message a person rewrote is skipped, and a price he typed (💵) has no
 * stored source at all.
 */

export type CheckName = 'rendered_is_sent' | 'numeral_maps' | 'value_vs_source' | 'client_is_chat' | 'road_matches';

/** The act each text performs, for the step-down. */
const BLOCK_ACTION: Record<string, RightKey> = {
  price_truck: 'tell_table_price',
  price_avia: 'tell_avia_price',
  address_cn: 'tell_china_address',
  cargo_status: 'tell_status',
  fact_quote: 'quote_fact',
};
const QUOTE_ACTION: Record<string, RightKey> = { table: 'tell_table_price', avia: 'tell_avia_price', calc: 'tell_calc_price' };

/** Every number a text can be read as: «1 200», «1,200», «1200.50» — both readings of a lone separator. Pure. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.normalize('NFKC').matchAll(/\d(?:[\d\s.,]*\d)?/gu)) {
    const raw = m[0].replace(/\s/gu, '');
    for (const reading of [raw.replace(/,/gu, ''), raw.replace(/[.,]/gu, ''), raw.replace(/\./gu, '').replace(',', '.')]) {
      const n = Number(reading);
      if (Number.isFinite(n)) out.push(n);
    }
  }
  return out;
}

/** Does the message state this quote — its total or its rate, to the dollar? Pure. */
export function statesQuote(body: string, quote: { toldUsd: number; rateUsd: number | null }): boolean {
  const said = numbersIn(body);
  const near = (v: number) => said.some((n) => Math.abs(n - v) < 1);
  return near(quote.toldUsd) || (quote.rateUsd !== null && said.some((n) => Math.abs(n - quote.rateUsd!) < 0.01));
}

export interface BlockFacts {
  kind: string;
  value: Record<string, unknown>;
  rendered: string;
  renderedMd5: string;
  road: string | null;
  sourceRev: string | null;
  /** The message as it went. */
  body: string;
  sentAt: Date;
  /** Whom it went to; null = a lead, which has no cargo and no balance of its own. */
  clientId: string | null;
  /** The owner's fact now; undefined when this text has none. */
  source?: { answer: string; retired: boolean } | null;
  chatRoad: { road: string | null; confirmedAt: Date | null } | null;
}

/** Every question this text can be asked, answered. Pure. */
export function judgeBlock(f: BlockFacts): { name: CheckName; ok: boolean; detail: Record<string, unknown> }[] {
  const out: { name: CheckName; ok: boolean; detail: Record<string, unknown> }[] = [];
  out.push({ name: 'rendered_is_sent', ok: f.body.includes(f.rendered) && md5(f.rendered) === f.renderedMd5, detail: { kind: f.kind } });
  if (f.source !== undefined) {
    // The owner edited or withdrew the fact AFTER it was said: news for him, never a mistake of the reply.
    const changed = f.source === null || f.source.retired || md5(f.source.answer) !== f.sourceRev;
    out.push({ name: 'value_vs_source', ok: true, detail: { kind: f.kind, ...(changed ? { sourceChanged: true } : {}) } });
  }
  const ids = f.value.clientIds;
  if (Array.isArray(ids) && f.clientId !== null) {
    out.push({ name: 'client_is_chat', ok: ids.includes(f.clientId), detail: { kind: f.kind } });
  }
  if (f.kind === 'address_cn') {
    const flight = f.chatRoad?.road === 'air' && f.chatRoad.confirmedAt !== null && f.chatRoad.confirmedAt <= f.sentAt;
    out.push({ name: 'road_matches', ok: f.road === 'road' && !flight, detail: { kind: f.kind } });
  }
  return out;
}

export const factCheckText = (told: number, wrong: number): string =>
  `🧾 Tungi tekshiruv: kecha yuborilgan ${told} ta narx, manzil va holatdan ${wrong} tasi saqlangan matnga mos kelmadi.`;

/** Checks the replies SENT on `day` (default: yesterday, Tashkent). Asked twice, it answers once: each row is unique. */
export async function runFactCheck(now: Date = new Date(), day: string = addDays(tashkentDay(now), -1)): Promise<{ told: number; wrong: number }> {
  const none = { told: 0, wrong: 0 };
  if (!(await agentReadyTextsReady()) || !(await readyTextSettings()).on) return none;
  const config = await readAgentConfig();
  if (!config?.ownerUserId) return none;
  const sentThatDay = and(
    eq(agentOutbox.status, 'sent'),
    gte(agentOutbox.sentAt, tashkentDayStart(day)),
    lt(agentOutbox.sentAt, tashkentDayStart(addDays(day, 1))),
  );
  // A person's own words: what he sent is not the text the code wrote, so there is nothing to compare.
  const asWritten = sql`(${agentDrafts.finalBody} IS NULL OR ${agentDrafts.finalBody} IS NOT DISTINCT FROM ${agentDrafts.proposedBody})`;

  const blocks = await db
    .select({
      block: agentTurnBlocks,
      outboxId: agentOutbox.id,
      body: agentOutbox.body,
      sentAt: agentOutbox.sentAt,
      clientId: agentOutbox.clientId,
      road: agentChatRoads.road,
      confirmedAt: agentChatRoads.confirmedAt,
    })
    .from(agentTurnBlocks)
    .innerJoin(agentOutbox, and(eq(agentOutbox.draftId, agentTurnBlocks.draftId), sql`${partNoSql()} = ${agentTurnBlocks.partNo}`))
    .innerJoin(agentDrafts, eq(agentDrafts.id, agentTurnBlocks.draftId))
    .leftJoin(agentChatRoads, and(eq(agentChatRoads.managerUserId, agentTurnBlocks.managerUserId), eq(agentChatRoads.peerId, agentTurnBlocks.peerId)))
    .where(and(sentThatDay, asWritten));
  const factIds = [...new Set(blocks.flatMap((b) => (b.block.sourceTable === 'kb_facts' && b.block.sourceId ? [b.block.sourceId] : [])))];
  const facts = new Map(
    (factIds.length === 0
      ? []
      : await db.select({ id: kbFacts.id, answer: kbFacts.answer, retiredAt: kbFacts.retiredAt }).from(kbFacts).where(inArray(kbFacts.id, factIds))
    ).map((f) => [f.id, { answer: f.answer, retired: f.retiredAt !== null }]),
  );

  const found: (typeof agentFactChecks.$inferInsert & { draftId: string })[] = [];
  for (const b of blocks) {
    const verdicts = judgeBlock({
      kind: b.block.kind,
      value: b.block.value as Record<string, unknown>,
      rendered: b.block.rendered,
      renderedMd5: b.block.renderedMd5,
      road: b.block.road,
      sourceRev: b.block.sourceRev,
      body: b.body,
      sentAt: b.sentAt!,
      clientId: b.clientId,
      ...(b.block.sourceTable === 'kb_facts' ? { source: facts.get(b.block.sourceId ?? '') ?? null } : {}),
      chatRoad: { road: b.road, confirmedAt: b.confirmedAt },
    });
    for (const v of verdicts) {
      found.push({
        day,
        outboxId: b.outboxId,
        blockId: b.block.id,
        checkName: v.name,
        action: BLOCK_ACTION[b.block.kind] ?? null,
        ok: v.ok,
        detail: v.detail,
        draftId: b.block.draftId,
      });
    }
  }
  if (await agentQuotesReady()) {
    const quotes = await db
      .select({ outboxId: agentOutbox.id, draftId: agentOutbox.draftId, body: agentOutbox.body, kind: agentQuotes.kind, told: agentQuotes.toldUsd, rate: agentQuotes.rateUsd })
      .from(agentQuotes)
      .innerJoin(agentOutbox, eq(agentOutbox.id, agentQuotes.outboxId))
      .innerJoin(agentDrafts, eq(agentDrafts.id, agentOutbox.draftId))
      .where(and(sentThatDay, asWritten, inArray(agentQuotes.kind, ['table', 'avia', 'calc'])));
    for (const q of quotes) {
      found.push({
        day,
        outboxId: q.outboxId,
        blockId: null,
        checkName: 'numeral_maps',
        action: QUOTE_ACTION[q.kind] ?? null,
        ok: statesQuote(q.body, { toldUsd: Number(q.told), rateUsd: q.rate === null ? null : Number(q.rate) }),
        detail: { kind: q.kind },
        draftId: q.draftId,
      });
    }
  }
  if (found.length === 0) return none;

  const fresh = new Set<string>();
  for (const f of found) {
    const row = { day: f.day, outboxId: f.outboxId, blockId: f.blockId, checkName: f.checkName, action: f.action, ok: f.ok, detail: f.detail };
    const [kept] = await db.insert(agentFactChecks).values(row).onConflictDoNothing().returning({ id: agentFactChecks.id });
    if (kept) fresh.add(`${row.outboxId}:${row.blockId ?? ''}:${row.checkName}`);
  }
  const newOnes = found.filter((f) => fresh.has(`${f.outboxId}:${f.blockId ?? ''}:${f.checkName}`));
  const placeOf = (f: { outboxId: string; blockId?: string | null }) => `${f.outboxId}:${f.blockId ?? ''}`;
  const told = new Set(newOnes.map(placeOf)).size;
  const bad = newOnes.filter((f) => !f.ok);
  const wrong = new Set(bad.map(placeOf)).size;
  for (const f of bad) {
    if (f.action) {
      await noteMistake({ draftId: f.draftId, source: 'nightly', by: config.ownerUserId, person: false, action: f.action, note: f.checkName }, now);
    }
  }
  if (wrong > 0) await tellCheck(config, told, wrong);
  logger.info({ day, told, wrong }, '[agent] nightly check');
  return { told, wrong };
}

async function tellCheck(config: { ownerUserId: string | null }, told: number, wrong: number): Promise<void> {
  const people = await designated('supervisor');
  const readers = await agentPageReaders(people, config);
  for (const userId of people) {
    const text = factCheckText(told, wrong);
    await notifyStaffTelegram({ userIds: [userId], type: 'AgentSignal', text: readers.has(userId) ? [text, rightsPageUrl()].join('\n') : text, extra: { managerUserId: config.ownerUserId, peerId: '0' } });
  }
}

// ── the page ────────────────────────────────────────────────────────────────

export interface OpenCheck {
  id: string;
  day: string;
  checkName: string;
  action: string | null;
  chatHref: string | null;
}

/** What the check found and nobody has looked at. No figure in it: the reader opens the chat under his own sight. */
export async function openChecks(viewer: WebViewer, limit = 20): Promise<{ rows: OpenCheck[]; total: number; lastDay: string | null }> {
  if (!(await agentReadyTextsReady())) return { rows: [], total: 0, lastDay: null };
  const open = and(eq(agentFactChecks.ok, false), isNull(agentFactChecks.seenAt), draftsSeenBy(viewer));
  const [rows, [count], [last]] = await Promise.all([
    db
      .select({
        id: agentFactChecks.id,
        day: agentFactChecks.day,
        checkName: agentFactChecks.checkName,
        action: agentFactChecks.action,
        clientId: agentDrafts.clientId,
        leadId: agentDrafts.leadId,
      })
      .from(agentFactChecks)
      .innerJoin(agentOutbox, eq(agentOutbox.id, agentFactChecks.outboxId))
      .innerJoin(agentDrafts, eq(agentDrafts.id, agentOutbox.draftId))
      .where(open)
      .orderBy(desc(agentFactChecks.createdAt))
      .limit(limit),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(agentFactChecks)
      .innerJoin(agentOutbox, eq(agentOutbox.id, agentFactChecks.outboxId))
      .innerJoin(agentDrafts, eq(agentDrafts.id, agentOutbox.draftId))
      .where(open),
    db.select({ day: sql<string | null>`max(${agentFactChecks.day})::text` }).from(agentFactChecks),
  ]);
  return { rows: rows.map(({ clientId, leadId, ...r }) => ({ ...r, chatHref: chatHrefOf({ clientId, leadId }) })), total: Number(count?.n ?? 0), lastDay: last?.day ?? null };
}

/** «Ko'rdim» on one finding — the daily sample's door, asked of the reply's own account. */
export async function markCheckSeen(actor: { id: string; roles: readonly string[] }, id: string, now: Date = new Date()): Promise<'ok' | 'not_found' | 'forbidden' | 'already'> {
  if (!(await agentReadyTextsReady())) return 'not_found';
  const [row] = await db
    .select({ managerUserId: agentOutbox.managerUserId })
    .from(agentFactChecks)
    .innerJoin(agentOutbox, eq(agentOutbox.id, agentFactChecks.outboxId))
    .where(eq(agentFactChecks.id, id));
  if (!row) return 'not_found';
  if (!(await mayArmAuto(actor, row.managerUserId))) return 'forbidden';
  const done = await db
    .update(agentFactChecks)
    .set({ seenBy: actor.id, seenAt: now })
    .where(and(eq(agentFactChecks.id, id), isNull(agentFactChecks.seenAt)))
    .returning({ id: agentFactChecks.id });
  return done.length > 0 ? 'ok' : 'already';
}
