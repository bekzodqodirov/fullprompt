import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { leadWonUsdSql } from './won-money';
import { ledgerAlias, signedUsdSql } from '../finance/ledger-sql';
import { randomUUID } from 'node:crypto';
import { v5 as uuidv5 } from 'uuid';
import { z } from 'zod';
import { db, type Db, type Tx } from '../../platform/db/client';
import {
  clients,
  crmActivities,
  deals,
  leads,
  leadSources,
  leadStages,
  lostReasons,
  users,
} from '../../platform/db/schema';
import { diffFields, writeAudit, type AuditContext } from '../../platform/audit/service';
import { AUDIT_VIA_AI, isUuidShaped } from '../../platform/audit/fields';
import { emitEvent } from '../../platform/events/service';
import { createClient } from '../../platform/clients/service';
import { likeNeedle, parseQuery } from '../search/query';
import { clearsFollowUp, closedAtFor, reasonAllowed, stageWrite } from './stage-law';
import { orderForMove, topOfColumn, type BoardTable } from './board-place';
import { isUniqueViolation } from '../../platform/db/errors';
import { logger } from '../../platform/logger';
import { clipUnits } from '../../platform/text/clip';
import { isServerBehind } from '../../platform/db/errors';
import { ftlReady, leadIsFtl, notifyFtlMarked, setLeadFtlTx } from '../ftl/service';
import { leadDealMoveRefusal, type FtlDoor } from '../ftl/door';
import type { LoadMode } from '../ftl/sql';
import { aboutClientsOf } from './lead-about';
import { isAgentSource } from './agent-source';
import { machineStageVerdict } from './forward-stage';
import { machineMayTouch } from '../agent/machine-owner';
import { getSetting } from '../../platform/settings/service';
import { machineHands } from '../../platform/settings/agent-seat';
import type { AddressCardOutcome } from '../client-card/address-card';
import type { SmsOutcome } from '../client-sms/text';

/**
 * The funnel's own board-order table (0075).
 *
 * The tie-break is `updated_at DESC` because that is the order this board has
 * always shown, and it is what an unplaced card still falls back to — the
 * numbers took over the ordering, they did not change what «unordered» means.
 */
const LEAD_BOARD: BoardTable = { table: leads, tieBreak: sql`updated_at DESC` };

/**
 * Phase 7 hears the funnel through this one door. Every path that changes a
 * lead's stage announces it — the board's move, the edit form, conversion —
 * or a rule watching «entered stage X» would fire on some moves and sleep
 * through others depending on WHICH button did it.
 */
async function announceLeadStage(
  lead: { id: string; name: string; ownerId: string | null },
  stageId: string,
  ctx: AuditContext,
): Promise<void> {
  const stage = await db.query.leadStages.findFirst({ where: eq(leadStages.id, stageId) });
  await emitEvent(db, {
    type: 'LeadStageChanged',
    payload: {
      leadId: lead.id,
      leadName: lead.name,
      stageId,
      stageName: stage?.name ?? '',
      stageKind: stage?.kind ?? 'open',
      ownerId: lead.ownerId,
    },
    entityType: 'lead',
    entityId: lead.id,
    actorId: ctx.actorId,
  });
}

/**
 * CRM (Phase 2.3) — the sales job BEFORE a client code exists, and the record
 * of every conversation after it does.
 *
 * Deliberately narrow. The client registry, the Telegram cabinet, the money
 * ledger and profit-per-client already exist and are not rebuilt here. What
 * was missing is three things a kargo business actually loses money on:
 * people who asked about prices and were never called back, a client who
 * quietly stopped sending cargo, and a conversation nobody wrote down.
 *
 * There are still NO tariffs (DECISIONS #108): a price is agreed per
 * shipment, so a lead carries a note about what was quoted, not a price list.
 */

export class CrmError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const OPTIONAL_DATE = DATE.optional().or(z.literal(''));

// --- Dictionaries the owner maintains -------------------------------------

export const sourceSchema = z.object({
  name: z.string().trim().min(2).max(120),
  sortOrder: z.number().int().min(0).max(10_000).default(100),
  active: z.boolean().default(true),
});

/** Compiled Tailwind classes, so the palette cannot be free-form. */
export const STAGE_COLORS = ['gray', 'blue', 'green', 'amber', 'red', 'purple', 'teal'] as const;

export const stageSchema = sourceSchema.extend({
  /** The only part the code reasons about; the NAME is the owner's to choose. */
  kind: z.enum(['open', 'won', 'lost']).default('open'),
  color: z.enum(STAGE_COLORS).default('gray'),
});

export async function listSources(includeInactive = false) {
  return db
    .select()
    .from(leadSources)
    .where(includeInactive ? undefined : eq(leadSources.active, true))
    .orderBy(asc(leadSources.sortOrder), asc(leadSources.name));
}

export async function listStages(includeInactive = false) {
  return db
    .select()
    .from(leadStages)
    .where(includeInactive ? undefined : eq(leadStages.active, true))
    .orderBy(asc(leadStages.sortOrder), asc(leadStages.name));
}

export async function saveSource(
  input: z.infer<typeof sourceSchema> & { id?: string },
  ctx: AuditContext,
) {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  const values = { name: input.name, sortOrder: input.sortOrder, active: input.active };
  const sourceId = input.id;
  const [row] = await catchTakenName(() =>
    sourceId
      ? db.update(leadSources).set(values).where(eq(leadSources.id, sourceId)).returning()
      : db.insert(leadSources).values(values).returning(),
  );
  if (!row) throw new CrmError('not_found');
  await writeAudit(db, ctx, {
    entityType: 'lead_source',
    entityId: row.id,
    action: input.id ? 'update' : 'create',
    after: values,
  });
  return row;
}

/**
 * The lost-reason dictionary (0076). One list for BOTH funnels — «narx
 * qimmat» kills a lead and a deal the same way, and two lists would make the
 * analytics page's breakdown add across two spellings of one answer.
 */
export async function listLostReasons(includeInactive = false) {
  return db
    .select()
    .from(lostReasons)
    .where(includeInactive ? undefined : eq(lostReasons.active, true))
    .orderBy(asc(lostReasons.sortOrder), asc(lostReasons.label));
}

export async function activeLostReasonLabels(): Promise<string[]> {
  const rows = await listLostReasons();
  return rows.map((row) => row.label);
}

/** Any dictionary write, with a taken name turned into a coded refusal. */
async function catchTakenName<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (isUniqueViolation(err)) throw new CrmError('name_taken');
    throw err;
  }
}

export async function saveLostReason(
  input: { id?: string; label: string; sortOrder: number; active: boolean },
  ctx: AuditContext,
) {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  const label = input.label.trim();
  if (label.length < 2) throw new CrmError('reason_required');
  const values = { label, sortOrder: input.sortOrder, active: input.active };
  // `lost_reasons_label_unique` is ON lower(label), so «Narx» collides with
  // «narx» — which is precisely the pair the owner cannot tell apart on his
  // own screen, and precisely why the answer must be a sentence and not the
  // error page (#472).
  const [row] = await catchTakenName(() =>
    input.id
      ? db.update(lostReasons).set(values).where(eq(lostReasons.id, input.id)).returning()
      : db.insert(lostReasons).values(values).returning(),
  );
  if (!row) throw new CrmError('not_found');
  await writeAudit(db, ctx, {
    entityType: 'lost_reason',
    entityId: row.id,
    action: input.id ? 'update' : 'create',
    after: values,
  });
  return row;
}

export async function saveStage(
  input: z.infer<typeof stageSchema> & { id?: string },
  ctx: AuditContext,
) {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  const values = {
    name: input.name,
    kind: input.kind,
    color: input.color,
    sortOrder: input.sortOrder,
    active: input.active,
  };
  const row = await db.transaction(async (tx) => {
    const [saved] = input.id
      ? await tx.update(leadStages).set(values).where(eq(leadStages.id, input.id)).returning()
      : await tx.insert(leadStages).values(values).returning();
    if (!saved) throw new CrmError('not_found');
    // A funnel with no won stage silently breaks conversion; a funnel with no
    // open stage leaves nowhere to put a new lead. Checked INSIDE the
    // transaction so a refusal rolls the change back — validating after the
    // write left the funnel in exactly the state it had just refused.
    const remaining = await tx.select().from(leadStages).where(eq(leadStages.active, true));
    for (const required of ['open', 'won'] as const) {
      if (!remaining.some((stage) => stage.kind === required)) {
        throw new CrmError(`needs_${required}`);
      }
    }
    return saved;
  });
  await writeAudit(db, ctx, {
    entityType: 'lead_stage',
    entityId: row.id,
    action: input.id ? 'update' : 'create',
    after: values,
  });
  return row;
}

/**
 * Reorder the funnel in one go (owner: "etaplarni qo'shib-ayirish imkoni").
 *
 * Takes the stage ids in the order the owner arranged them and rewrites
 * `sort_order` from that, so dragging a stage between two others never has to
 * renumber by hand and two stages can never share a position.
 */
export async function reorderStages(ids: string[], ctx: AuditContext) {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  await db.transaction(async (tx) => {
    for (const [index, stageId] of ids.entries()) {
      await tx
        .update(leadStages)
        .set({ sortOrder: (index + 1) * 10 })
        .where(eq(leadStages.id, stageId));
    }
  });
  await writeAudit(db, ctx, {
    entityType: 'lead_stage',
    entityId: ids[0] ?? '00000000-0000-0000-0000-000000000000',
    action: 'update',
    after: { order: ids },
  });
}

/**
 * Remove a stage, moving whatever sits in it somewhere else first.
 *
 * Deleting a stage that still holds leads would either orphan them or hide
 * them from every screen, so the caller must say where they go — and the
 * funnel must still have an open and a won stage when the dust settles.
 */
export async function deleteStage(id: string, moveToId: string, ctx: AuditContext) {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  if (id === moveToId) throw new CrmError('same_stage');
  const target = await db.query.leadStages.findFirst({ where: eq(leadStages.id, moveToId) });
  if (!target) throw new CrmError('stage_not_found');
  // Deleting a column must not silently DECIDE its leads: a won landing needs
  // a client and a deal per lead, a lost one a reason — neither can be
  // answered by a mass move (round 107).
  if (target.kind !== 'open') throw new CrmError('move_target_closed');

  await db.transaction(async (tx) => {
    await tx.update(leads).set({ stageId: moveToId }).where(eq(leads.stageId, id));
    await tx.delete(leadStages).where(eq(leadStages.id, id));
    const remaining = await tx.select().from(leadStages).where(eq(leadStages.active, true));
    for (const required of ['open', 'won'] as const) {
      if (!remaining.some((stage) => stage.kind === required)) {
        throw new CrmError(`needs_${required}`);
      }
    }
  });

  await writeAudit(db, ctx, {
    entityType: 'lead_stage',
    entityId: id,
    action: 'delete',
    after: { movedTo: moveToId },
  });
}

/** How many leads sit in each stage — shown before a stage can be removed. */
export async function stageUsage() {
  const rows = await db
    .select({ stageId: leads.stageId, n: sql<number>`count(*)` })
    .from(leads)
    .groupBy(leads.stageId);
  return Object.fromEntries(rows.map((row) => [row.stageId, Number(row.n)]));
}

// --- Leads ------------------------------------------------------------------

export const leadSchema = z.object({
  name: z.string().trim().min(2).max(200),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  company: z.string().trim().max(200).optional().or(z.literal('')),
  sourceId: z.string().uuid().optional().or(z.literal('')),
  stageId: z.string().uuid().optional().or(z.literal('')),
  ownerId: z.string().uuid().optional().or(z.literal('')),
  note: z.string().trim().max(4000).optional().or(z.literal('')),
  /**
   * The SERVICE price, written after the hisoblatish stage (round 71 — the
   * owner's answer overriding #108's "no price on a lead"): the number that
   * rides with the lead into won/lost, and into the deal's quote when the won
   * lead opens its job. Null means "not quoted yet", which is most leads.
   */
  quotedAmount: z.number().nonnegative().nullable().optional(),
  quotedCurrency: z.enum(['USD', 'UZS', 'CNY']).nullable().optional(),
  quotedVolumeM3: z.number().nonnegative().nullable().optional(),
  quotedWeightKg: z.number().nonnegative().nullable().optional(),
  nextActionAt: OPTIONAL_DATE,
  nextActionNote: z.string().trim().max(500).optional().or(z.literal('')),
});
/** The mode beside the validated fields, never inside them — see `DealInput` (0135). */
export type LeadInput = z.infer<typeof leadSchema> & { load?: { mode: LoadMode; door: FtlDoor } };

/** The first open stage, used when a lead is created without one. */
export async function defaultStageId() {
  const stages = await listStages();
  const first = stages.find((stage) => stage.kind === 'open') ?? stages[0];
  if (!first) throw new CrmError('no_stages');
  return first.id;
}

/**
 * The lead's quote, written as the DATABASE will hand it back: numeric(14,2)
 * returns trailing-zero strings ("1500.00"), and `diffFields` compares
 * strings — write "1500" where postgres stores "1500.00" and every later
 * save would audit a phantom change and reshuffle the board (#503's lesson,
 * one table over). A currency without an amount is noise, so it clears with
 * the price.
 */
/**
 * A sealed price is a fact about what the client was told, so the ✏️ form may
 * not quietly overwrite it (docs/VED.md law 2).
 *
 * The check is a CHANGE check and not a presence check, and #171 is why: the
 * form posts every field it renders, so a locked quote re-posts its own
 * values as hidden inputs and an ordinary save — a corrected phone number,
 * say — must not become a refusal. Only a DIFFERENT number is refused, and
 * the door back is «Qayta hisoblash», which mints a new calculation.
 *
 * Dynamically imported: `calc/workspace` reaches this module through
 * `calc/service`, and a static import would close the circle.
 */
export async function quoteLockedFor(
  entityType: 'lead' | 'deal',
  entityId: string,
): Promise<number | null> {
  // Locked only while the writer stands (below); a writer that no longer
  // stands still NAMES its job — the card's «Narx» links it (his 2026-10-27,
  // «qayta hisoblash kerak bo'lganda qidirib qolinyabti»).
  const writer = await quoteWriterFor(entityType, entityId);
  return writer?.stands ? writer.amount : null;
}

/** Which job wrote the price on a card, and whether it still stands. */
export interface QuoteWriter {
  kind: 'seal' | 'offer';
  /** The job — a seal's request, or an offer's (through its anchor). */
  requestId: string | null;
  amount: number;
  stands: boolean;
}

/**
 * The writer of the number on a card — `quoteLockedFor`'s rule, said once:
 * the lock is this answer while it stands, the «Narx» link is its job
 * whether it stands or not. A card's number someone typed by hand has no
 * writer the link may claim: the caller compares the amounts.
 */
export async function quoteWriterFor(
  entityType: 'lead' | 'deal',
  entityId: string,
): Promise<QuoteWriter | null> {
  try {
    const { standingAnchorsFor, lastReleasedOfferFor } = await import('../calc/workspace');
    // What is LOCKED is the number on the CARD, and only while whatever wrote
    // it still stands (review ved-money-1).
    //
    // Two writers put a price on `quoted_amount`: sealCalc stamps the floor at
    // seal time, and an offer stamps the CLIENT price when it is made or
    // released (phase D — law 4 says the client pays the VED price plus the
    // upsale, and every revenue surface reads that column). The ✏️ form
    // re-posts what the card renders (#171), so the lock must hold exactly that
    // number: returning the floor beside a released offer refused every later
    // save on a quoted card, for ever.
    //
    // LATER WRITER WINS, by the clock, because that is how the column was
    // written. A card carries several jobs (0085 dropped one-open-per-card),
    // so the writer is the newest seal of ANY job against the newest released
    // offer of any job — and when that writer no longer stands (a correction
    // replaced its job) nothing is locked, even if an OLDER job's seal still
    // stands: that job's floor is not the number the card shows, and holding
    // it refused every ✏️ save for as long as the correction stayed open, and
    // for ever when it ended as an answer or a hand-back (neither rewrites the
    // card). «What stands» is the 🧮 panel's own list (ved-correctness-4).
    const anchors = await standingAnchorsFor(entityType, entityId);
    // The card's newest seal, standing or not: `deadSeal` IS currentSealFor
    // when it no longer stands, and otherwise the newest is the head of the
    // standing list (newest first).
    const seal = anchors.deadSeal ?? anchors.seals[0] ?? null;
    const offered = await lastReleasedOfferFor(entityType, entityId);
    if (offered && (!seal || offered.at >= seal.sealedAt)) {
      return { kind: 'offer', requestId: offered.requestId, amount: offered.price, stands: offered.stands };
    }
    if (!seal) return null;
    return { kind: 'seal', requestId: seal.requestId, amount: seal.totalUsd, stands: !anchors.deadSeal };
  } catch (err) {
    // Deploy morning: this module works without 0086, and the lock is a
    // safeguard rather than a gate — its absence must not take the card down.
    if (!isServerBehind(err)) throw err;
    logger.error({ err, entityType, entityId }, '[crm] quote lock: server behind');
    return null;
  }
}

const sameMoney = (a: number | null, b: string | null) =>
  a === null ? b === null : b !== null && Math.abs(a - Number(b)) < 0.005;

/**
 * The number on the card IS its writer's — and so the «Narx» row may link
 * that job. A figure typed by hand since (or never written by a job) is
 * nobody's calculation and gets no link: a link to a calc whose number is
 * not on the card would send the VED to the wrong job.
 */
export function writerWroteCard(writer: QuoteWriter | null, quotedAmount: string | null): writer is QuoteWriter {
  return writer !== null && quotedAmount !== null && sameMoney(writer.amount, quotedAmount);
}

/**
 * `quoteWriterFor` + `writerWroteCard` as ONE SQL predicate over a DEAL (0153,
 * docs/TAX-REFUND-BITIMSIZ.md §J7 (i)): the number on the card was written by a
 * calculation — the LATER of the deal's newest seal (by `sealed_at`, standing
 * or not: a superseded seal whose figure is still on the card was never typed
 * by hand) and its newest RELEASED offer (by the moment it reached the card,
 * `coalesce(approved_at, offered_at)`; an offer wins a tie, exactly as
 * `quoteWriterFor`'s `>=`), compared with `quotedExpr` to the half-cent
 * (`sameMoney`). No writer, or no number on the card → false.
 *
 * The bitimsiz sentence asks this to tell «narx hisob-kitobdan» from «qo‘lda
 * yozilgan»; an integration test pins it against the JS pair on literal
 * fixtures (bitimsiz-state.integration.test.ts). Raw table names with private
 * aliases, so it embeds in any correlated subquery (#128).
 */
export function cardWrittenByCalcSql(dealIdExpr: SQL, quotedExpr: SQL): SQL {
  return sql`coalesce((
    SELECT abs(cww.amount - (${quotedExpr})) < 0.005
      FROM (
        (SELECT cwv.total_usd AS amount, cwv.sealed_at AS at, 0 AS pri
           FROM calc_versions cwv JOIN calc_requests cwr ON cwr.id = cwv.request_id
          WHERE cwr.entity_type = 'deal' AND cwr.entity_id = ${dealIdExpr}
          ORDER BY cwv.sealed_at DESC LIMIT 1)
        UNION ALL
        (SELECT cwo.client_price_usd, coalesce(cwo.approved_at, cwo.offered_at), 1
           FROM calc_offers cwo
          WHERE cwo.entity_type = 'deal' AND cwo.entity_id = ${dealIdExpr}
            AND (NOT cwo.below_floor OR cwo.approved_at IS NOT NULL)
          ORDER BY coalesce(cwo.approved_at, cwo.offered_at) DESC LIMIT 1)
      ) cww
     ORDER BY cww.at DESC, cww.pri DESC
     LIMIT 1
  ), false)`;
}

function quoteValues(input: LeadInput) {
  const money = (n: number | null | undefined) => (n == null ? null : n.toFixed(2));
  const size = (n: number | null | undefined) => (n == null ? null : n.toFixed(3));
  const priced = input.quotedAmount !== null && input.quotedAmount !== undefined;
  return {
    quotedAmount: money(input.quotedAmount),
    quotedCurrency: priced ? (input.quotedCurrency ?? 'USD') : null,
    quotedVolumeM3: size(input.quotedVolumeM3),
    quotedWeightKg: size(input.quotedWeightKg),
  };
}

/**
 * Somebody already in the funnel who looks like this one.
 *
 * The owner: «CRM da lead dublicat bo'lmasligiga e'tibor ber, kimdir uje bor
 * leadni kirgazsa bu uje borligini ogohlantirsin». Two sellers taking the same
 * enquiry is not a data problem, it is two people ringing one customer about
 * one shipment — which is the exact harm the funnel's ownership rule exists to
 * prevent (#200).
 *
 * The PHONE is the only strong match and it is compared the way the whole app
 * compares phones: the last nine digits, so «+998 90 123 45 67» and
 * «901234567» are one person. The name is a weak match and is used only when
 * there is no phone to go on — two «Aziz»es are common and refusing them would
 * teach people to click past the warning.
 *
 * OPEN leads only: a lost lead coming back IS a new enquiry, and a won one is
 * already a client. Never blocks — it hands back who it found and the caller
 * decides. A duplicate that a person has looked at and still wants is a
 * legitimate record; one nobody was told about is the bug.
 */
export async function similarLeads(input: { phone?: string | null; name?: string }) {
  const digits = (input.phone ?? '').replace(/[^0-9]/g, '').slice(-9);
  const name = (input.name ?? '').trim();
  if (digits.length < 9 && name.length < 3) return [];

  const open = await db
    .select({ id: leadStages.id })
    .from(leadStages)
    .where(eq(leadStages.kind, 'open'));
  if (open.length === 0) return [];

  const match =
    digits.length === 9
      ? sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 9) = ${digits}`
      : sql`lower(${leads.name}) = lower(${name})`;

  return db
    .select({
      id: leads.id,
      name: leads.name,
      phone: leads.phone,
      ownerName: users.fullName,
    })
    .from(leads)
    .leftJoin(users, eq(leads.ownerId, users.id))
    .where(
      and(
        match,
        inArray(
          leads.stageId,
          open.map((row) => row.id),
        ),
      ),
    )
    .orderBy(desc(leads.updatedAt))
    .limit(5);
}

/**
 * `system: true` = nobody pressed anything.
 *
 * An advert lead has no author, and `leads.created_by` was NOT NULL until
 * migration 0065 precisely because until now every lead came from a person.
 * Naming the round-robin owner as the author would put a sentence in the audit
 * trail that nobody said, so the column is left null and the option has to be
 * asked for explicitly — an actorless call from a screen is still a bug.
 */
export interface SystemOpts {
  system?: true;
}

/**
 * The client-finding agent's source is written by the agent's door alone
 * (docs/AGENT-FEED.md §1). The lead form hides it (`personPickableSources`),
 * so a posted `sourceId` naming it — on a person's create, or on an edit that
 * moves a lead ONTO it — is a forged post (#514): refused here, because a
 * hand-made lead tagged «Agent (qidiruv)» counts in the agent's figures on
 * /crm/tahlil and holds its AI replies to the agent's window (DECISIONS #1569).
 * The record's OWN source is never refused: the form re-posts it (#171).
 */
async function refuseAgentSourceByHand(sourceId: string | undefined, currentId: string | null): Promise<void> {
  if (!sourceId || sourceId === currentId) return;
  const [row] = await db.select({ key: leadSources.key }).from(leadSources).where(eq(leadSources.id, sourceId));
  if (isAgentSource(row?.key)) throw new CrmError('source_not_pickable');
}

export async function createLead(input: LeadInput, ctx: AuditContext, opts?: SystemOpts) {
  if (!ctx.actorId && !opts?.system) throw new CrmError('unauthenticated');
  if (!opts?.system) await refuseAgentSourceByHand(input.sourceId, null);
  const stageId = input.stageId || (await defaultStageId());
  // A lead cannot be BORN decided (round 107). Won demands the convert dialog
  // — a client and a deal — and lost demands a written reason; the create form
  // offers neither, so a closed stageId arriving here is a forged post (#514),
  // not a person's choice. The picker stopped offering them in the same round.
  if (input.stageId) {
    const stage = await db.query.leadStages.findFirst({ where: eq(leadStages.id, stageId) });
    if (!stage) throw new CrmError('stage_not_found');
    if (stage.kind === 'won') throw new CrmError('convert_required');
    if (stage.kind === 'lost') throw new CrmError('reason_required');
  }
  // LTL / FTL (0135, his 2a) — asked about the very owner the INSERT writes.
  const markFtl = input.load?.mode === 'ftl';
  if (markFtl) {
    if (!(await ftlReady())) throw new CrmError('server_behind');
    const owner = input.ownerId || ctx.actorId || null;
    const refusal = leadDealMoveRefusal(input.load!.door, { before: false, after: true, ownerBefore: owner, ownerAfter: owner });
    if (refusal) throw new CrmError(refusal);
  }
  const row = await insertLeadTx(db, input, ctx, stageId);
  if (markFtl) {
    await setLeadFtlTx(db, row.id, true, { actorId: input.load!.door.actorId, office: input.load!.door.office });
  }
  await writeAudit(db, ctx, {
    entityType: 'lead',
    entityId: row.id,
    action: 'create',
    after: { name: input.name, phone: input.phone, stageId, ...(markFtl ? { freightMode: 'ftl' } : {}) },
  });
  if (markFtl && !input.load!.door.office) {
    await notifyFtlMarked({ kind: 'lead', id: row.id, actorId: input.load!.door.actorId }).catch((err) =>
      logger.error({ err, leadId: row.id }, '[ftl] FtlMarked notice failed'),
    );
  }
  return row;
}

/**
 * The lead row itself, on whichever handle the caller holds — `createLead` on
 * the pool, the calc landing inside the transaction that writes the lead,
 * its «about» row and its note as one fact (docs/UCH-BAND.md §7, judge
 * conc-7: three separate commits left a lead with no side row, and the next
 * request minted a second one). The stage is resolved by the caller, BEFORE
 * any transaction (#714); the audit row is the caller's (it knows the FTL
 * half). Every column a person's create writes, written the same way.
 */
export async function insertLeadTx(exec: Db | Tx, input: LeadInput, ctx: AuditContext, stageId: string) {
  const [row] = await exec
    .insert(leads)
    .values({
      name: input.name,
      phone: input.phone || null,
      company: input.company || null,
      sourceId: input.sourceId || null,
      stageId,
      // An unassigned lead is the one nobody calls, so it defaults to whoever
      // entered it rather than to nobody. A machine is not a "whoever": an
      // inbound lead with no free seller stays unowned on purpose, and
      // `followUps` shows an unclaimed one to everybody (round 74's rule).
      ownerId: input.ownerId || ctx.actorId,
      note: input.note || null,
      ...quoteValues(input),
      nextActionAt: input.nextActionAt || null,
      nextActionNote: input.nextActionNote || null,
      createdBy: ctx.actorId,
      // A new lead belongs at the top of its column — which is where it has
      // always appeared, back when «top» only meant «most recently touched».
      // Numbering it here rather than leaving it NULL keeps the whole column
      // comparable, so the first card somebody drags past it lands where they
      // dropped it instead of under everything unplaced.
      boardOrder: await topOfColumn(exec, LEAD_BOARD, stageId),
    })
    .returning();
  return row!;
}

export async function updateLead(id: string, input: LeadInput, ctx: AuditContext) {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  const before = await db.query.leads.findFirst({ where: eq(leads.id, id) });
  if (!before) throw new CrmError('not_found');
  await refuseAgentSourceByHand(input.sourceId, before.sourceId);
  // The business columns, WITHOUT `updatedAt`: a fresh Date never equals the
  // stored one, so diffing a value set that carries it always reports a change.
  const movedStage = (input.stageId || before.stageId) !== before.stageId;
  /**
   * The form's own stage change takes the lead off the day screen, exactly as
   * the board's does — unless the seller typed a NEW date in the same save
   * (`clearsFollowUp`, one home for both doors). His item 4's first sentence.
   */
  const dropFollowUp = clearsFollowUp({
    moved: movedStage,
    typedAt: input.nextActionAt || null,
    storedAt: before.nextActionAt,
  });
  const values = {
    name: input.name,
    phone: input.phone || null,
    company: input.company || null,
    sourceId: input.sourceId || null,
    stageId: input.stageId || before.stageId,
    ownerId: input.ownerId || null,
    note: input.note || null,
    ...quoteValues(input),
    nextActionAt: dropFollowUp ? null : input.nextActionAt || null,
    nextActionNote: dropFollowUp ? null : input.nextActionNote || null,
  };

  const sealedTotal = await quoteLockedFor('lead', id);
  if (sealedTotal !== null && !sameMoney(sealedTotal, values.quotedAmount)) {
    throw new CrmError('quote_sealed');
  }

  // LTL / FTL (0135, his 2a), decided on the values about to be WRITTEN: a
  // mode change, or an owner change on a lead that is FTL before or after,
  // needs the door — and a save that carries none fails CLOSED (#790).
  const ftlOn = await ftlReady();
  if (!ftlOn && input.load?.mode === 'ftl') throw new CrmError('server_behind');
  const wasFtl = ftlOn ? await leadIsFtl(db, id) : false;
  const willFtl = input.load ? input.load.mode === 'ftl' : wasFtl;
  if (willFtl !== wasFtl || ((wasFtl || willFtl) && values.ownerId !== before.ownerId)) {
    if (!input.load) throw new CrmError('ftl_office_only');
    const refusal = leadDealMoveRefusal(input.load.door, {
      before: wasFtl,
      after: willFtl,
      ownerBefore: before.ownerId,
      ownerAfter: values.ownerId,
    });
    if (refusal) throw new CrmError(refusal);
  }

  /*
   * The funnel's law, asked by the SECOND door too.
   *
   * This form writes `stage_id` from a `<select>` of every stage, and until
   * round 83 it neither demanded a reason for «Yo'qotildi» nor cleared the
   * one a revived lead was still carrying. It carries no reason box, so
   * passing none is what makes the shared rule refuse it — the board keeps
   * the only door that can lose a lead, because it is the only one that asks
   * why. Only on an actual MOVE: an ordinary save on a lead that is already
   * lost must not be a refusal, and must not wipe its reason either.
   */
  let lostReason: string | null | undefined;
  let closedAt: Date | null | undefined;
  if (values.stageId !== before.stageId) {
    const stage = await db.query.leadStages.findFirst({
      where: eq(leadStages.id, values.stageId),
    });
    if (!stage) throw new CrmError('stage_not_found');
    const law = stageWrite(stage.kind, null);
    if (!law.ok) throw new CrmError(law.reason);
    // Winning demands the dialog — a client and a deal — and this form has
    // neither (round 107). The picker stopped offering won stages in the same
    // round, so reaching this line is a forged post, not a person's choice.
    if (stage.kind === 'won') throw new CrmError('convert_required');
    lostReason = law.lostReason;
    closedAt = closedAtFor(stage.kind, new Date());
  }

  const [row] = await db
    .update(leads)
    .set({
      ...values,
      ...(lostReason === undefined ? {} : { lostReason }),
      ...(closedAt === undefined ? {} : { closedAt }),
      // A stage changed from the ✏️ form is still an arrival: this door says
      // nothing about position, so the card goes to the top of where it lands
      // exactly as the board's own move does. Left alone otherwise — an
      // ordinary save must not reshuffle the column somebody arranged.
      ...(values.stageId !== before.stageId
        ? { boardOrder: await topOfColumn(db, LEAD_BOARD, values.stageId) }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(leads.id, id))
    .returning();
  // The form writes nine columns; the audit used to record three fixed ones,
  // so correcting a phone here left no trace while correcting it inline did —
  // and every save wrote a row whose before equalled its after. The trail says
  // what changed, or it says nothing.
  const diff = diffFields(before, values);
  if (diff) {
    await writeAudit(db, ctx, {
      entityType: 'lead',
      entityId: id,
      action: 'update',
      before: diff.before,
      after: diff.after,
    });
  }
  if (willFtl !== wasFtl) {
    const door = input.load!.door;
    await setLeadFtlTx(db, id, willFtl, { actorId: door.actorId, office: door.office });
    await writeAudit(db, ctx, {
      entityType: 'lead',
      entityId: id,
      action: 'update',
      before: { freightMode: wasFtl ? 'ftl' : 'ltl' },
      after: { freightMode: willFtl ? 'ftl' : 'ltl' },
    });
    if (willFtl && !door.office) {
      await notifyFtlMarked({ kind: 'lead', id, actorId: door.actorId }).catch((err) =>
        logger.error({ err, leadId: id }, '[ftl] FtlMarked notice failed'),
      );
    }
  }
  if (values.stageId !== before.stageId) await announceLeadStage(row!, values.stageId, ctx);
  if (values.ownerId !== before.ownerId) await announceOwnerChange(id, values.ownerId, ctx.actorId);
  return row!;
}

/**
 * Hand a lead to somebody, and nothing else.
 *
 * `updateLead` replaces every field it is given, so using it to change one
 * would blank the other nine unless the caller re-sent them — which is fine
 * for a form that HAS them all and wrong for a bulk action that has an id and
 * a name. The audit row says exactly what changed, which is the point.
 */
export async function setLeadOwner(
  id: string,
  ownerId: string | null,
  ctx: AuditContext,
  /**
   * Handing an FTL lead to somebody else is the office's (0135, his 2a) — a
   * seller's FTL mark lands on whoever owns the job, so a bulk «Biriktirish»
   * must not move one. Absent = not the office: the sweep refuses that lead
   * and goes on with the rest.
   */
  door: FtlDoor | null = null,
) {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  const before = await db.query.leads.findFirst({ where: eq(leads.id, id) });
  if (!before) throw new CrmError('not_found');
  if (before.ownerId === ownerId) return;
  if (!door?.office && (await ftlReady()) && (await leadIsFtl(db, id))) throw new CrmError('ftl_office_only');
  await db.update(leads).set({ ownerId, updatedAt: new Date() }).where(eq(leads.id, id));
  await writeAudit(db, ctx, {
    entityType: 'lead',
    entityId: id,
    action: 'update',
    before: { ownerId: before.ownerId },
    after: { ownerId },
  });
  await announceOwnerChange(id, ownerId, ctx.actorId);
}

/**
 * A lead handed over while its advert clock still runs is announced to the
 * new owner (0113, the design judge's MISSING item) — or the owner's
 * 15-minute reminder would name a seller who was never told. After the write
 * and in a catch of its own: a Telegram hiccup must not refuse a handover.
 * Dynamic import, because `inbound-notify` reads this module.
 */
async function announceOwnerChange(leadId: string, ownerId: string | null, actorId: string | null) {
  try {
    const { announceReassigned } = await import('./inbound-notify');
    await announceReassigned(leadId, ownerId, actorId);
  } catch (err) {
    logger.error({ err, leadId }, '[inbound] reassignment push failed');
  }
}

/**
 * Move a lead along the funnel.
 *
 * A lost stage demands a reason — "why did we lose them" is the only thing
 * that makes a lost-deal list worth reading a year later — and moving back
 * out of lost clears it rather than leaving a stale explanation attached.
 *
 * `place` is the DRAG, and only the drag: it names the card the moved one
 * landed above, so a drop inside one column is a real move (round 96, the
 * owner's «qaysi ketma ketlikda qoysa usha saqlanib qoladgan»). Every other
 * caller — the one-tap button, the ⋯ sheet, a bulk sweep, an automation rule,
 * the cargo trigger — passes nothing and lands at the top of the destination.
 */
export async function moveLead(
  id: string,
  stageId: string,
  reason: string,
  ctx: AuditContext,
  place?: { beforeId: string | null },
  opts?: {
    /**
     * Only `winLead` sets this, and no server ACTION exposes it (a public
     * action taking a `viaConvert` argument would BE the bypass — any browser
     * can call an action with arbitrary arguments). The guard below is what
     * makes the convert dialog mandatory rather than polite.
     */
    viaConvert?: boolean;
  },
) {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, id) });
  if (!lead) throw new CrmError('not_found');
  const stage = await db.query.leadStages.findFirst({ where: eq(leadStages.id, stageId) });
  if (!stage) throw new CrmError('stage_not_found');
  const law = stageWrite(stage.kind, reason);
  if (!law.ok) throw new CrmError(law.reason);
  // Winning is not a drag, it is a handover (round 107, owner: «kod ochish
  // majburiy bo'lsin yokida eski klient kodga biriktirib bitimga o'tish
  // kerak»): a real move into a won stage must come through `winLead`, which
  // settles the client and opens the deal first. A same-column drag inside
  // won stays a reorder — deciding nothing is exactly what it does.
  if (stage.kind === 'won' && stage.id !== lead.stageId && !opts?.viaConvert)
    throw new CrmError('convert_required');
  // Once the owner has written his list, «why we lost» is one of ITS answers —
  // the pickers offer only those, so anything else arriving here is a forged
  // post. An empty list keeps free text legal (day one, and every test fixture
  // written before the dictionary existed).
  if (law.lostReason !== null && !reasonAllowed(law.lostReason, await activeLostReasonLabels()))
    throw new CrmError('lost_reason_not_listed');

  if (await writeLeadStageTx(db, lead, stage, law.lostReason, ctx, place)) {
    await announceLeadStage(lead, stageId, ctx);
  }
}

/**
 * The stage write itself — the column, its board order, the close clock, the
 * follow-up — and its audit row, on whichever handle the caller holds:
 * `moveLead` on the pool, the win's split inside the transaction that writes
 * its deals (docs/UCH-BAND.md §7: the won stage is written INSIDE, so a
 * calculation cannot land on the lead between the split and the move). It
 * never announces — the stage event is the caller's, after the commit.
 * Answers whether it was a real move.
 */
async function writeLeadStageTx(
  exec: Db | Tx,
  lead: { id: string; stageId: string; nextActionAt: string | null },
  stage: Pick<typeof leadStages.$inferSelect, 'id' | 'kind'>,
  lostReason: string | null,
  ctx: AuditContext,
  place?: { beforeId: string | null },
  /**
   * The AI seller's own move (SPEC-P2-v2 §3.3) — internal, set by `moveLeadByMachine` alone and reachable from no
   * server action. The seller's booked call date is KEPT (the machine moving a card is not the seller's call), and
   * the audit row names the machine: `via: 'ai'` and the account it spoke from, under a NULL actor — never the holder
   * as actor, or the History would net it into his own edits and the first-contact clock would count it as his.
   */
  machine?: { holderId: string },
): Promise<boolean> {
  const id = lead.id;
  const stageId = stage.id;
  const boardOrder = await orderForMove(exec, LEAD_BOARD, stageId, id, place);
  await exec
    .update(leads)
    .set({
      stageId,
      lostReason,
      boardOrder,
      // Only a real move decides anything: a drag inside the won column is a
      // re-order, not a second win, and must not move the month it counts in.
      ...(stageId !== lead.stageId
        ? {
            closedAt: closedAtFor(stage.kind, new Date()),
            // `clearsFollowUp` with no typed date always answers true here —
            // the board posts none. Asked rather than restated so the rule
            // has one home with the form door (#513). The machine's move keeps
            // the seller's date (§3.3): it is not a call anybody made.
            ...(!machine && clearsFollowUp({ moved: true, storedAt: lead.nextActionAt })
              ? { nextActionAt: null, nextActionNote: null }
              : {}),
            // Moving the card IS the work (owner's answer, go-live day):
            // «bosqichni o'zgartirgan zahoti avtomatik tushsin — bugun
            // qo'ng'iroq qildim deb hisoblansin». So a real move clears the
            // follow-up, and the lead leaves «bugun qo'ng'iroq» without
            // anybody opening the ✏️ form to re-date it by hand. Setting a
            // NEW date is the seller's own decision, made from the day
            // screen's «ertaga» or on the card.
          }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(leads.id, id));
  // Only a real move is a fact about the lead. A card dragged one place up its
  // own column is a fact about how somebody likes to look at the board — the
  // sidebar being collapsed, not the stage changing — and auditing it would
  // write a row whose before equals its after, which the history renders as a
  // change with no lines in it (#502).
  if (stageId === lead.stageId) return false;
  await writeAudit(exec, ctx, {
    entityType: 'lead',
    entityId: id,
    action: 'update',
    before: { stageId: lead.stageId },
    after: machine ? { stageId, lostReason, via: AI_STAGE_VIA, holder: machine.holderId } : { stageId, lostReason },
  });
  return true;
}

/** The audit `via` of the AI seller's own stage move (§3.3) — what the History calls «AI sotuvchi», what part 3 counts. */
export const AI_STAGE_VIA = AUDIT_VIA_AI;

/** Which stage setting the machine moves a lead to (SPEC-P2-v2 §3.1's closed enum, never a key from a caller). */
export type MachineStage = 'calc' | 'ai_contacted' | 'ai_quoted';

const MACHINE_STAGE_KEYS = {
  calc: 'crm_calc_stage',
  ai_contacted: 'crm_ai_contacted_stage',
  ai_quoted: 'crm_ai_quoted_stage',
} as const satisfies Record<MachineStage, string>;

export type MachineMoveResult =
  | { moved: true; stageId: string }
  | { moved: false; reason: 'not_configured' | 'target_closed' | 'current_closed' | 'not_mine' | 'not_forward' | 'lead_gone' };

/**
 * The AI seller moves a lead (SPEC-P2-v2 §3.2, his item 4 ⭐: forward only, between OPEN stages — «Yutildi» mints a
 * code and «Yo'qotildi» needs a reason, both stay a person's). An INTERNAL entry: no server action reaches it
 * (`moveLeadAction` passes no options — the `viaConvert` rule), its callers are the machine's own steps.
 *
 * The stage setting and the stage list are read on the pool BEFORE the transaction (a `getSetting` inside one is
 * #714). Inside: the lead's row locked ALONE (#1585), the decision taken on the LOCKED row (`machineStageVerdict`:
 * the current stage still open, the target active and open and strictly further down, and `machineMayTouch` with
 * the holder — the OUTBOX row's account, passed in, never the config read now), then the one stage writer with the
 * machine's options. So a `winLead` that committed won, a seller's drag to Yo'qotildi with a reason, or a
 * `setLeadOwner` to a colleague between the caller's read and this write leaves the lead as the person left it; two
 * machine moves landing in reverse order cannot walk the card backwards. The stage event goes out after the commit
 * under a NULL actor, so «entered stage» rules still fire (an owner or a fixed assignee; «whoever did it» finds
 * nobody, as for the stale sweep). A lead that is gone is done, not retried.
 */
export async function moveLeadByMachine(
  leadId: string,
  want: MachineStage,
  opts: { holderId: string },
): Promise<MachineMoveResult> {
  const wanted = await getSetting(MACHINE_STAGE_KEYS[want]);
  if (!wanted) return { moved: false, reason: 'not_configured' };
  const stages = await db
    .select({ id: leadStages.id, sortOrder: leadStages.sortOrder, kind: leadStages.kind, active: leadStages.active })
    .from(leadStages);
  const hands = await machineHands(opts.holderId);
  const out = await db.transaction(async (tx) => {
    const [lead] = await tx
      .select({ id: leads.id, name: leads.name, ownerId: leads.ownerId, stageId: leads.stageId, nextActionAt: leads.nextActionAt })
      .from(leads)
      .where(eq(leads.id, leadId))
      .for('update');
    if (!lead) return { result: { moved: false, reason: 'lead_gone' } as MachineMoveResult, lead: null };
    const verdict = machineStageVerdict({
      stages,
      currentStageId: lead.stageId,
      wantedId: String(wanted),
      mayTouch: machineMayTouch({ kind: 'lead', ownerId: lead.ownerId }, hands),
    });
    if (!verdict.move) return { result: { moved: false, reason: verdict.reason } as MachineMoveResult, lead: null };
    const stage = stages.find((row) => row.id === verdict.stageId)!;
    const moved = await writeLeadStageTx(tx, lead, stage, null, { actorId: null }, undefined, { holderId: opts.holderId });
    return moved
      ? { result: { moved: true, stageId: verdict.stageId } as MachineMoveResult, lead }
      : { result: { moved: false, reason: 'not_forward' } as MachineMoveResult, lead: null };
  });
  if (out.lead && out.result.moved) await announceLeadStage(out.lead, out.result.stageId, { actorId: null });
  return out.result;
}

/**
 * Winning a lead, whole (round 107, owner: «yutdi deganda bitim yangi ochilib
 * ketsin … kod ochish majburiy bo'lsin yokida eski klient kodga biriktirib
 * bitimga o'tish kerak»). ONE landing for every won door — the board's drag,
 * the ⋯ sheet, the card's stage fold and the card's convert panel — because
 * `moveLead` refuses a won stage that did not come through here.
 *
 * The client is settled and written onto the lead FIRST, on its own, so a
 * failure after that point leaves a lead whose retry lands in the «already
 * has a client» path and mints nothing twice (`createClient` opens its own
 * transaction; a wrapper holding a connection across it is #714's freeze).
 *
 * Then ONE transaction writes every deal the win opens (his Q5 a,
 * 2026-10-27, «har so'rovga yangi bitim»; docs/UCH-BAND.md §7): the lead's
 * calculations are grouped by SALE (`calc/win-split.ts`), the sale that wrote
 * the lead's own number opens the MAIN deal with that number, every other
 * sale still open or standing opens a deal of its own, priced by its own
 * writer, and dead history goes with the main deal. Each job and each offer
 * moves with its sale, and the won stage is written in the same commit — the
 * requests and the lead are locked first and re-read, and a plan made on
 * facts that moved meanwhile is refused `changed` rather than half-applied.
 *
 * The deals' ids derive from the dialog's TOKEN (uuidv5), so a double press
 * or a retry converges on the deals the first attempt wrote (judge conc-6).
 *
 * A lead that already carries a client (born from the Telegram tray, or won
 * once and revived) skips the mint and STILL opens a deal: a re-won enquiry
 * is a new job, and pressing the dialog's confirm is what says so.
 *
 * Attaching to a code that already carries another lead is allowed since
 * 0136 (his 2026-10-27 «crmdan bitimga yutildi deb otkazganda bitim bor deb
 * qaytaryabti»): a repeat customer's new enquiry is won onto the code it
 * belongs to, and that is a new deal on it. A lead ABOUT a colleague's client
 * (`lead_about_client`) may only be won onto THAT client (judge money-8).
 */
export interface WinLeadResult {
  clientId: string;
  clientCode: string;
  dealId: string;
  dealCode: string;
  /** True when a brand-new client card was created (the banner leads with the code). */
  minted: boolean;
  /** The deals the lead's OTHER sales opened, beside the main one. */
  otherDeals: { id: string; code: string }[];
  /** Who got the new code's address card (0152) — only on the press that MINTED it. */
  addressCard?: AddressCardOutcome;
  /**
   * The presser IS the new code's seller (review W-1) — a seller winning his
   * own lead, or an unowned one: the dialog then says the outcome TO him.
   */
  addressCardSelf?: boolean;
  /** Whether the new code goes to the client by SMS (0178) — only on the press that MINTED it. */
  sms?: SmsOutcome;
}

/** The win's deals, named by its token: the main deal, and one per other sale (by its oldest request). */
export function winDealId(token: string, leadId: string, sale: string): string {
  return uuidv5(`win:${leadId}:${sale}`, token);
}

export async function winLead(
  id: string,
  input: {
    /** The won stage pressed; defaults to the funnel's won stage. */
    stageId?: string;
    /** Attach to an existing client by the CODE a person typed (mode B). */
    attachCode?: string;
    /** Mint (mode A): optional typed code + editable name. */
    clientCode?: string;
    name?: string;
    salesManagerId?: string;
    /** One per opening of the dialog; absent = no convergence across presses. */
    token?: string;
    /** The AI's «Kod ochish» sends the customer the code and the address itself: a seller's card to forward would be a second. */
    addressCard?: 'skip';
  },
  ctx: AuditContext,
): Promise<WinLeadResult> {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, id) });
  if (!lead) throw new CrmError('not_found');

  const stages = await listStages();
  const won = input.stageId
    ? stages.find((stage) => stage.id === input.stageId && stage.kind === 'won')
    : stages.find((stage) => stage.kind === 'won');
  if (!won) throw new CrmError('stage_not_found');

  const token = input.token && isUuidShaped(input.token) ? input.token : randomUUID();
  const mainDealId = winDealId(token, id, 'main');
  // A press that already landed (a double tap, a retry after a blink): the
  // main deal exists, so the win happened — answer it, write nothing.
  const landed = await db.query.deals.findFirst({ where: eq(deals.id, mainDealId) });
  if (landed) return wonAlready(landed);

  let clientId = lead.clientId;
  let clientCode: string;
  let minted = false;
  let addressCard: AddressCardOutcome | undefined;
  let sms: SmsOutcome | undefined;
  // The minted code's seller, kept: the dialog says the address card's
  // outcome to him in the second person when he is the one who pressed.
  let sellerId: string | null = null;
  const about = lead.clientId ? undefined : (await aboutClientsOf([id])).get(id);
  if (clientId) {
    const existing = await db.query.clients.findFirst({ where: eq(clients.id, clientId) });
    if (!existing) throw new CrmError('client_not_found');
    clientCode = existing.clientCode;
  } else if (input.attachCode?.trim()) {
    // Attach by CODE, resolved here and only here: the form posts the code a
    // person typed, never a uuid it could forge (#514). Inactive is a refusal
    // — a retired code taking a new job is exactly the mistake being typed.
    const code = input.attachCode.trim().toUpperCase();
    const existing = await db.query.clients.findFirst({
      where: sql`upper(${clients.clientCode}) = ${code}`,
    });
    if (!existing) throw new CrmError('client_not_found');
    if (!existing.active) throw new CrmError('client_inactive');
    if (about && about.clientId !== existing.id) throw new CrmError('lead_about_client');
    clientId = existing.id;
    clientCode = existing.clientCode;
  } else {
    // A lead about a colleague's client is that client's job: a fresh code
    // for it would be a second customer card for one person, owned by the
    // wrong seller (judge money-8).
    if (about) throw new CrmError('lead_about_client');
    sellerId = input.salesManagerId || lead.ownerId || ctx.actorId;
    const client = await createClient(
      {
        clientCode: input.clientCode?.trim() ?? '',
        name: input.name?.trim() || lead.company || lead.name,
        phones: lead.phone ? [lead.phone] : [],
        // Round 91's money scope keys every seller read on this column — a
        // client minted without it is invisible to the seller who just won it.
        salesManagerId: sellerId,
        messengerNote: '',
        notes: lead.note ?? '',
        active: true,
      },
      ctx,
    );
    clientId = client.id;
    clientCode = client.clientCode;
    minted = true;
  }

  if (!lead.clientId) {
    // The client lands on the lead BEFORE the deals and the move, so a failure
    // in either leaves a retry that finds the client and mints nothing twice.
    try {
      await db
        .update(leads)
        .set({ clientId, updatedAt: new Date() })
        .where(eq(leads.id, id));
    } catch (err) {
      // 0136 dropped `leads_client_unique`, so after it nothing here is
      // unique. A 23505 is the one-migration-behind morning — the new code
      // against the old index — and says so in words (judge deploy-1).
      if (isUniqueViolation(err)) throw new CrmError('server_behind');
      throw err;
    }
    // 0152: the new code's address card, HERE and nowhere later (judge R7).
    // Before this write a throw would leave the lead clientless and the retry
    // would mint a second code; after the deal transaction a `changed` or any
    // later throw would retry with the client already on the lead — `minted`
    // false — and the card would never go. Right after the client lands on
    // the lead it goes exactly once, and on the pool (no transaction is held
    // here). It never throws. `convertLeadAction` reaches it through here too.
    if (minted && input.addressCard !== 'skip') {
      const { sendNewClientCard } = await import('../client-card/address-card');
      addressCard = await sendNewClientCard(clientId!, ctx.actorId);
    }
    // The client's own SMS (0178), for the card's reason in the card's place — and for the AI's codes too (his 2 a).
    if (minted) {
      const { sendNewClientSms } = await import('../client-sms/service');
      sms = await sendNewClientSms(clientId!, ctx.actorId);
    }
    await writeAudit(db, ctx, {
      entityType: 'lead',
      entityId: id,
      action: 'update',
      after: minted ? { convertedTo: clientId, clientCode } : { attachedTo: clientId, clientCode },
    });
    // The prospect's kept calls (0063) follow the person onto the code —
    // dynamic import: the calls module is a leaf and this is its only door in.
    const { rekeyLeadCalls } = await import('../calls/service');
    await rekeyLeadCalls(id, clientId);
    // …and the conversation with them (0064). Both halves of «what do we have
    // on this person» follow the same person onto the same code, or the client
    // card would show the calls and not the chat.
    const { rekeyLeadChats } = await import('./chat-lead');
    await rekeyLeadChats(id, clientId);
  }

  // Everything pooled BEFORE the transaction (#714): the client's seller for
  // the owner, the FTL probe, the lead's jobs and the plan made from them, and
  // the goods that name a sale's own deal.
  const [{ createDealInTx }, { rekeyLeadCalcJobsTx }, split] = await Promise.all([
    import('../deals/service'),
    import('../calc/service'),
    import('../calc/win-split'),
  ]);
  const client = await db.query.clients.findFirst({ where: eq(clients.id, clientId) });
  if (!client) throw new CrmError('client_not_found');
  // `createDeal`'s own chain, resolved once for every deal of the win.
  const ownerId = lead.ownerId ?? ctx.actorId ?? client.salesManagerId ?? null;
  const [{ agentMoneyReady, agentQuotesReady }, { rekeyLeadConcessionsTx, rekeyLeadQuotesTx }] = await Promise.all([
    import('../agent/config'),
    import('../agent/quotes'),
  ]);
  const [jobs, writer, ftlOn, quotesOn, moneyOn] = await Promise.all([
    split.leadJobsFor(db, id),
    quoteWriterFor('lead', id),
    ftlReady(),
    agentQuotesReady(),
    agentMoneyReady(),
  ]);
  const plan = split.planWinSplit(jobs, writerWroteCard(writer, lead.quotedAmount) ? writer.requestId : null);
  const digest = split.jobsDigest(jobs);
  const goods = await saleGoods(plan.own.flat().map((job) => job.id));
  const others = plan.own.map((sale) => ({
    // Named by the sale's smallest request id: the same sale on a retry.
    id: winDealId(token, id, `sale:${sale.map((job) => job.id).sort()[0]}`),
    requestIds: sale.map((job) => job.id),
    quote: split.saleQuote(sale),
    title: split.saleTitle(sale, goods, client.clientCode),
  }));

  const outcome = await db.transaction(async (tx) => {
    // Requests first, in id order, then the lead: a calculation landing on
    // this lead takes the lead FOR SHARE (`openCalcRequest`), so once the lead
    // is ours no job can join it until the split commits (judge conc-8).
    await tx.execute(sql`
      SELECT id FROM calc_requests
       WHERE entity_type = 'lead' AND entity_id = ${id}::uuid
       ORDER BY id FOR UPDATE`);
    const lockedRows = (await tx.execute(sql`
      SELECT stage_id::text AS stage_id, quoted_amount::text AS quoted_amount,
             next_action_at::text AS next_action_at
        FROM leads WHERE id = ${id}::uuid FOR UPDATE`)) as unknown as {
      stage_id: string;
      quoted_amount: string | null;
      next_action_at: string | null;
    }[];
    const locked = lockedRows[0];
    if (!locked) throw new CrmError('not_found');
    // Two presses that both passed the check above: the second waited on the
    // lock and finds the first one's deal.
    const already = (await tx.execute(sql`SELECT 1 FROM deals WHERE id = ${mainDealId}::uuid`)) as unknown as unknown[];
    if ([...already].length > 0) return 'already' as const;
    // The plan was made on the pool; it stands only if the facts did.
    const again = await split.leadJobsFor(tx, id);
    if (split.jobsDigest(again) !== digest || !sameMoneyOrBothNull(locked.quoted_amount, lead.quotedAmount)) {
      throw new CrmError('changed');
    }

    // ALWAYS a deal — that is the owner's sentence, and the lead's quote is
    // the price the main deal opens with. Per-column null mapping, because
    // numeric comes back a string and `Number(null)` is 0: a lead with NO
    // price must not become a deal «quoted $0 by <actor> today».
    await createDealInTx(
      tx,
      {
        clientId: clientId!,
        quotedAmount: lead.quotedAmount === null ? null : Number(lead.quotedAmount),
        quotedCurrency: lead.quotedAmount === null ? null : (lead.quotedCurrency ?? 'USD'),
        quotedVolumeM3: lead.quotedVolumeM3 === null ? null : Number(lead.quotedVolumeM3),
        quotedWeightKg: lead.quotedWeightKg === null ? null : Number(lead.quotedWeightKg),
      },
      ctx,
      // The lead's FTL travels with its quote (his 1a), marker and all — the
      // lead's door was asked when it was set, so the presser of «Yutildi» is
      // not asked again AFTER the client has already been written (#882).
      { id: mainDealId, clientCode: client.clientCode, ownerId, ftlOn, carryFtlFromLead: id },
    );
    for (const other of others) {
      // Priced by the sale's own writer, stamped with who gave that price and
      // when — never the presser of «Yutildi» today (judge money-4).
      await createDealInTx(
        tx,
        {
          clientId: clientId!,
          title: other.title ?? undefined,
          quotedAmount: other.quote?.amount ?? null,
          quotedCurrency: other.quote ? 'USD' : null,
          quotedVolumeM3: other.quote?.volumeM3 ?? null,
          quotedWeightKg: other.quote?.weightKg ?? null,
        },
        ctx,
        {
          id: other.id,
          clientCode: client.clientCode,
          ownerId,
          ftlOn,
          carryFtlFromLead: id,
          quoteStamp: other.quote ? { at: other.quote.at, by: other.quote.by } : undefined,
        },
      );
    }
    const routes = [
      { dealId: mainDealId, requestIds: plan.main.map((job) => job.id) },
      ...others.map((other) => ({ dealId: other.id, requestIds: other.requestIds })),
    ];
    await rekeyLeadCalcJobsTx(tx, id, routes);
    // The prices the AI told on this lead follow the same split (0164).
    if (moneyOn) await rekeyLeadConcessionsTx(tx, id, routes, mainDealId);
    if (quotesOn) await rekeyLeadQuotesTx(tx, id, routes, mainDealId);
    const moved = await writeLeadStageTx(
      tx,
      {
        id,
        stageId: locked.stage_id,
        nextActionAt: locked.next_action_at,
      },
      won,
      null,
      ctx,
    );
    return moved ? ('moved' as const) : ('stayed' as const);
  });

  if (outcome === 'already') {
    const deal = await db.query.deals.findFirst({ where: eq(deals.id, mainDealId) });
    if (!deal) throw new CrmError('failed');
    return wonAlready(deal);
  }
  if (outcome === 'moved') await announceLeadStage(lead, won.id, ctx);

  const codes = await db
    .select({ id: deals.id, code: deals.code })
    .from(deals)
    .where(inArray(deals.id, [mainDealId, ...others.map((other) => other.id)]));
  const codeOf = new Map(codes.map((row) => [row.id, row.code]));
  return {
    clientId: clientId!,
    clientCode: client.clientCode,
    dealId: mainDealId,
    dealCode: codeOf.get(mainDealId) ?? '',
    minted,
    otherDeals: others.map((other) => ({ id: other.id, code: codeOf.get(other.id) ?? '' })),
    ...(addressCard ? { addressCard, addressCardSelf: sellerId === ctx.actorId } : {}),
    ...(sms ? { sms } : {}),
  };
}

/** A win that already landed, answered from its main deal. */
async function wonAlready(deal: { id: string; code: string; clientId: string }): Promise<WinLeadResult> {
  const client = await db.query.clients.findFirst({ where: eq(clients.id, deal.clientId) });
  return {
    clientId: deal.clientId,
    clientCode: client?.clientCode ?? '',
    dealId: deal.id,
    dealCode: deal.code,
    minted: false,
    otherDeals: [],
  };
}

/** Each request's goods names, in their order — what names a sale's own deal. */
async function saleGoods(requestIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (requestIds.length === 0) return out;
  const rows = (await db.execute(sql`
    SELECT request_id::text AS request_id, name FROM calc_request_items
     WHERE request_id IN (${sql.join(
       requestIds.map((rid) => sql`${rid}::uuid`),
       sql`, `,
     )})
     ORDER BY request_id, seq`)) as unknown as { request_id: string; name: string }[];
  for (const row of rows) out.set(row.request_id, [...(out.get(row.request_id) ?? []), row.name]);
  return out;
}

function sameMoneyOrBothNull(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return sameMoney(Number(a), b);
}

/**
 * What the board's search box matches, as ONE fragment.
 *
 * Exported and shared because the rows and the COUNTS have to be filtered by
 * the same question: the closed columns show a slice and the header prints the
 * true total (#447), so a filter that reaches the cards and not the totals
 * turns «+3 · show all» into «+143 · show all» on a column matching two.
 *
 * The needles are the global search's own (`likeNeedle`, `parseQuery`), so
 * typing a name into the board finds what typing it into ⌘K finds.
 */
export function leadTextWhere(q?: string) {
  const text = q?.trim();
  if (!text) return undefined;
  const like = likeNeedle(text);
  const phone = parseQuery(text).phone;
  return phone
    ? sql`(${leads.name} ILIKE ${like} OR ${leads.company} ILIKE ${like} OR right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 9) = ${phone})`
    : sql`(${leads.name} ILIKE ${like} OR ${leads.company} ILIKE ${like})`;
}

/**
 * Everything the board's filter panel can ask (round 71).
 *
 * ONE builder consumed by `listLeads` AND `closedLeadCounts`, which is #513's
 * rule with more fields: the closed columns show a slice and the header
 * prints the true total, so any filter that reaches the cards and not the
 * counts turns the «+N · show all» footer into a lie.
 *
 * Ranges are numbers from the URL; dates are `YYYY-MM-DD` strings bound with
 * an explicit `::date` (a bare Date beside a raw fragment is #156). A range
 * over the quote naturally EXCLUDES unquoted leads — NULL answers no
 * comparison — which is what «narxi 500$ dan baland» means.
 */
export interface LeadBoardFilters {
  ownerId?: string;
  stageId?: string;
  /** The board's search box. */
  q?: string;
  sourceId?: string;
  /** Created-at bounds, inclusive, the typist's calendar days. */
  createdFrom?: string;
  createdTo?: string;
  amountMin?: number;
  amountMax?: number;
  volMin?: number;
  volMax?: number;
  kgMin?: number;
  kgMax?: number;
  /**
   * Text sought across the card's WRITTEN record: the lead's own note and
   * every lenta entry (calls, meetings, notes). Deliberately NOT the Telegram
   * messages: those are scoped per manager (#383), and a shared board whose
   * result set differed by viewer — or leaked a chat's words through a
   * card's presence — would break the rule that made them private.
   */
  lenta?: string;
}

export function leadBoardWhere(filters: LeadBoardFilters) {
  const where = [];
  // «Meniki» means mine AND the ones nobody has taken (round 74).
  //
  // A lead with no owner used to appear on NO seller's board: the personal
  // scope asks `owner_id = me`, and «Hammasi» needs `crm.leads.view_all`,
  // which a seller does not have. On his real data 27 of 383 leads (7 %) are
  // unowned — at 100 leads a day that is ~7 every day landing where nobody
  // is looking. They are everybody's until somebody claims one, which is how
  // a shared inbox has to behave; the alternative is a pile that only grows.
  if (filters.ownerId) {
    where.push(or(eq(leads.ownerId, filters.ownerId), isNull(leads.ownerId))!);
  }
  if (filters.stageId) where.push(eq(leads.stageId, filters.stageId));
  const text = leadTextWhere(filters.q);
  if (text) where.push(text);
  if (filters.sourceId) where.push(eq(leads.sourceId, filters.sourceId));
  // Tashkent's days (R5): `::date` against a timestamptz is a UTC midnight,
  // so a lead that arrived at 02:00 on the 16th fell outside «dan 16th».
  if (filters.createdFrom) {
    where.push(sql`${leads.createdAt} >= ((${filters.createdFrom}::date)::timestamp AT TIME ZONE 'Asia/Tashkent')`);
  }
  // Inclusive: «to 15th» means through the 15th's midnight, not up to it.
  if (filters.createdTo) {
    where.push(sql`${leads.createdAt} < ((${filters.createdTo}::date + 1)::timestamp AT TIME ZONE 'Asia/Tashkent')`);
  }
  if (filters.amountMin !== undefined) where.push(sql`${leads.quotedAmount} >= ${filters.amountMin}`);
  if (filters.amountMax !== undefined) where.push(sql`${leads.quotedAmount} <= ${filters.amountMax}`);
  if (filters.volMin !== undefined) where.push(sql`${leads.quotedVolumeM3} >= ${filters.volMin}`);
  if (filters.volMax !== undefined) where.push(sql`${leads.quotedVolumeM3} <= ${filters.volMax}`);
  if (filters.kgMin !== undefined) where.push(sql`${leads.quotedWeightKg} >= ${filters.kgMin}`);
  if (filters.kgMax !== undefined) where.push(sql`${leads.quotedWeightKg} <= ${filters.kgMax}`);
  const lenta = filters.lenta?.trim();
  if (lenta) {
    const like = likeNeedle(lenta);
    // EXISTS, not a join: several matching entries must not multiply the
    // card, and (entity_type, entity_id) is the lenta's own index.
    where.push(
      sql`(${leads.note} ILIKE ${like} OR EXISTS (
        SELECT 1 FROM crm_activities a
        WHERE a.entity_type = 'lead' AND a.entity_id = ${leads.id} AND a.note ILIKE ${like}
      ))`,
    );
  }
  return where;
}

/**
 * How many OPEN cards one column carries (round 74).
 *
 * The open half used to share ONE cap of 300 across every column, sorted by
 * stage order — so the first stage took all 300 and every column after it
 * rendered empty. Measured at 36,000 leads: «Yangi 300», then five columns
 * saying 0 while each held ~4,500. At 100 leads a day that is a matter of
 * days, and it arrives as a screen that lies rather than as an error.
 *
 * Forty is two screens of scrolling in one column; the header prints the
 * true total beside it and the «+N» footer opens the rest.
 */
export const OPEN_PER_STAGE = 40;

export async function listLeads(
  filters: LeadBoardFilters & {
    openOnly?: boolean;
    /** Only the finished ones — what the board shows a recent slice of. */
    closedOnly?: boolean;
    limit?: number;
    /** Open cards per COLUMN. Ignored unless `openOnly`. */
    perStage?: number;
  },
) {
  // In SQL, never over the fetched array: the closed slice is capped at 20 and
  // each open column at `perStage`, so filtering afterwards would search the
  // newest twenty and answer «nothing found» about a database that has it.
  const where = leadBoardWhere(filters);
  if (filters.openOnly) where.push(eq(leadStages.kind, 'open'));
  if (filters.closedOnly) where.push(ne(leadStages.kind, 'open'));

  // The open board is capped PER COLUMN, which a single LIMIT cannot express.
  // One extra query names the surviving ids — the typed select below is then
  // the same one every other caller gets, so nothing downstream had to change.
  if (filters.openOnly) {
    const perStage = filters.perStage ?? OPEN_PER_STAGE;
    const ranked = await db.execute<{ id: string }>(sql`
      SELECT id FROM (
        SELECT ${leads.id} AS id,
               row_number() OVER (
                 PARTITION BY ${leads.stageId}
                 ORDER BY ${leads.boardOrder} ASC NULLS FIRST, ${leads.updatedAt} DESC
               ) AS rn
        FROM ${leads}
        INNER JOIN ${leadStages} ON ${leadStages.id} = ${leads.stageId}
        ${where.length ? sql`WHERE ${and(...where)}` : sql``}
      ) ranked
      WHERE rn <= ${perStage}
    `);
    if (ranked.length === 0) return [];
    where.push(
      inArray(
        leads.id,
        ranked.map((row) => row.id),
      ),
    );
  }

  return db
    .select({
      lead: leads,
      stageName: leadStages.name,
      stageKind: leadStages.kind,
      stageOrder: leadStages.sortOrder,
      sourceName: leadSources.name,
      ownerName: users.fullName,
      clientCode: clients.clientCode,
    })
    .from(leads)
    .innerJoin(leadStages, eq(leads.stageId, leadStages.id))
    .leftJoin(leadSources, eq(leads.sourceId, leadSources.id))
    .leftJoin(users, eq(leads.ownerId, users.id))
    .leftJoin(clients, eq(leads.clientId, clients.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(
      // The owner's own order first (0075), «last touched» only where nobody
      // has placed a card. THE SAME two keys rank the per-stage cap above — a
      // cap ordered differently from the board sends forty cards and then
      // draws a different forty, so a card dragged low would vanish rather
      // than sink (#513's rule wearing a slice's clothes).
      //
      // The closed half is cut by `limit`, so its order also decides which
      // cards survive. Round 47 sorted it by date to stop the slice being
      // «whichever leads sit in the earliest column» — and the numbers are
      // per-column ranks, so that stays true: what arrives is the top of
      // every closed column rather than all of one.
      ...(filters.closedOnly
        ? [sql`${leads.boardOrder} ASC NULLS FIRST`, desc(leads.updatedAt)]
        : [
            asc(leadStages.sortOrder),
            sql`${leads.boardOrder} ASC NULLS FIRST`,
            desc(leads.updatedAt),
          ]),
    )
    .limit(filters.limit ?? 300);
}

/**
 * How many OPEN leads each column really holds (round 74).
 *
 * The twin of `closedLeadCounts`, and the reason the funnel can be capped per
 * column without lying: the cards are a slice, the header is the truth. Same
 * builder as the rows (#513) — a filter the counts do not hear turns every
 * column header into a lie on a filtered board.
 */
export async function openLeadCounts(
  filters: LeadBoardFilters,
): Promise<Record<string, number>> {
  const where = [eq(leadStages.kind, 'open'), ...leadBoardWhere(filters)];
  const rows = await db
    .select({ stageId: leads.stageId, n: sql<number>`count(*)` })
    .from(leads)
    .innerJoin(leadStages, eq(leads.stageId, leadStages.id))
    .where(and(...where))
    .groupBy(leads.stageId);
  return Object.fromEntries(rows.map((row) => [row.stageId, Number(row.n)]));
}

/**
 * How many finished leads each closed stage really holds (round 47).
 *
 * The board shows a recent slice of them — the owner: «lost bo'lganlar va
 * yutuq bo'lganlar juda chalg'itadi» — and a column that shows twelve of a
 * hundred and forty must still SAY a hundred and forty, or the funnel is
 * lying about the year's work. Scoped the same way the board is.
 */
export async function closedLeadCounts(
  filters: LeadBoardFilters,
): Promise<Record<string, number>> {
  // The SAME builder as the rows (#513): a filter the counts do not hear
  // turns the «+N · show all» footer into a lie on a filtered board.
  const where = [ne(leadStages.kind, 'open'), ...leadBoardWhere(filters)];
  const rows = await db
    .select({ stageId: leads.stageId, n: sql<number>`count(*)` })
    .from(leads)
    .innerJoin(leadStages, eq(leads.stageId, leadStages.id))
    .where(and(...where))
    .groupBy(leads.stageId);
  return Object.fromEntries(rows.map((row) => [row.stageId, Number(row.n)]));
}

// --- Contact history --------------------------------------------------------

export const activitySchema = z.object({
  /** Client-generated when files were attached BEFORE saving (pre-binding). */
  id: z.string().uuid().optional(),
  entityType: z.enum(['lead', 'client', 'deal']),
  entityId: z.string().uuid(),
  kind: z.enum(['call', 'meeting', 'message', 'note']),
  note: z.string().trim().min(1).max(4000),
  happenedAt: OPTIONAL_DATE,
  /** Setting the next call in the same breath as logging this one. */
  nextActionAt: OPTIONAL_DATE,
  nextActionNote: z.string().trim().max(500).optional().or(z.literal('')),
});

export async function addActivity(
  input: z.infer<typeof activitySchema>,
  ctx: AuditContext,
  opts?: SystemOpts,
) {
  if (!ctx.actorId && !opts?.system) throw new CrmError('unauthenticated');
  const row = await insertActivityTx(db, input, ctx);

  // The follow-up date lives on the lead/client, not on the log line: there
  // must be exactly one answer to "when are we calling them next".
  if (input.nextActionAt !== undefined) {
    const patch = {
      nextActionAt: input.nextActionAt || null,
      nextActionNote: input.nextActionNote || null,
      updatedAt: new Date(),
    };
    if (input.entityType === 'lead') {
      await db.update(leads).set(patch).where(eq(leads.id, input.entityId));
    } else {
      await db.update(clients).set(patch).where(eq(clients.id, input.entityId));
    }
  }

  return row;
}

/**
 * The log line and its audit row, on whichever handle the caller holds —
 * `addActivity` on the pool, the calc landing inside the transaction that
 * writes the CARD and its note as one fact (docs/UCH-BAND.md §7, judge
 * conc-1: «the note exists» iff «its card exists», so a retried save finds
 * its card through the note).
 */
export async function insertActivityTx(
  exec: Db | Tx,
  input: Pick<z.infer<typeof activitySchema>, 'id' | 'entityType' | 'entityId' | 'kind' | 'note' | 'happenedAt'>,
  ctx: AuditContext,
) {
  const [row] = await exec
    .insert(crmActivities)
    .values({
      ...(input.id ? { id: input.id } : {}),
      entityType: input.entityType,
      entityId: input.entityId,
      kind: input.kind,
      note: input.note,
      happenedAt: input.happenedAt ? new Date(`${input.happenedAt}T12:00:00Z`) : new Date(),
      createdBy: ctx.actorId,
    })
    .returning();
  await writeAudit(exec, ctx, {
    entityType: `crm_${input.entityType}_activity`,
    entityId: input.entityId,
    action: 'create',
    // Never through an emoji: a UTF-16 cut through one is a lone half that
    // the audit's jsonb refuses — after the note itself was written, so the
    // landing that called this stood half-done (review, 2026-10-24).
    after: { kind: input.kind, note: clipUnits(input.note, 200) },
  });
  return row!;
}

export async function listActivities(entityType: 'lead' | 'client', entityId: string, limit = 100) {
  return db
    .select({ activity: crmActivities, authorName: users.fullName })
    .from(crmActivities)
    .leftJoin(users, eq(crmActivities.createdBy, users.id))
    .where(and(eq(crmActivities.entityType, entityType), eq(crmActivities.entityId, entityId)))
    .orderBy(desc(crmActivities.happenedAt))
    .limit(limit);
}

// --- The two lists a sales manager opens in the morning ----------------------

export interface FollowUp {
  kind: 'lead' | 'client';
  id: string;
  title: string;
  subtitle: string | null;
  dueOn: string;
  note: string | null;
  ownerId: string | null;
}

/**
 * Everything due today or overdue, leads and clients in ONE list.
 *
 * Split across two screens it would be two things to remember; the point of
 * the feature is that there is a single answer to "who am I calling today".
 */
export async function followUps(asOf: string, ownerId?: string): Promise<FollowUp[]> {
  const leadRows = await db
    .select({
      id: leads.id,
      name: leads.name,
      company: leads.company,
      phone: leads.phone,
      dueOn: leads.nextActionAt,
      note: leads.nextActionNote,
      ownerId: leads.ownerId,
    })
    .from(leads)
    // The stage is joined for ONE reason, and it is the defect the owner
    // reported on go-live day («call today bo'lib yig'ilib turibti … ular
    // bilan ishlash boshlagandan keyin ham o'sha yerda turibti»): this list
    // had no stage filter at all, so a lead moved to WON or LOST — a job
    // finished, a customer gone — kept its old follow-up date and sat on the
    // call list for ever. Every advert lead arrives booked for TODAY
    // (`inbound.ts`), so the pile grows by itself.
    .innerJoin(leadStages, eq(leads.stageId, leadStages.id))
    .where(
      and(
        isNotNull(leads.nextActionAt),
        lte(leads.nextActionAt, asOf),
        isNull(leads.clientId),
        eq(leadStages.kind, 'open'),
        // Mine OR unclaimed — the board's rule (round 74), and now load-bearing:
        // a lead that arrives from an advert is booked for today and handed to
        // whoever's turn it is, but when nobody is in the rotation it has no
        // owner at all, and a call list that only knows «owner_id = me» would
        // put it on nobody's screen. The client half deliberately does NOT
        // widen: a client follow-up is a date a person typed on a card, so it
        // already belongs to somebody.
        ownerId ? or(eq(leads.ownerId, ownerId), isNull(leads.ownerId)) : undefined,
      ),
    );

  const clientRows = await db
    .select({
      id: clients.id,
      code: clients.clientCode,
      name: clients.name,
      dueOn: clients.nextActionAt,
      note: clients.nextActionNote,
      ownerId: clients.salesManagerId,
    })
    .from(clients)
    .where(
      and(
        isNotNull(clients.nextActionAt),
        lte(clients.nextActionAt, asOf),
        eq(clients.active, true),
        ownerId ? eq(clients.salesManagerId, ownerId) : undefined,
      ),
    );

  return [
    ...leadRows.map((row) => ({
      kind: 'lead' as const,
      id: row.id,
      title: row.name,
      subtitle: row.company ?? row.phone,
      dueOn: row.dueOn!,
      note: row.note,
      ownerId: row.ownerId,
    })),
    ...clientRows.map((row) => ({
      kind: 'client' as const,
      id: row.id,
      title: `${row.code} · ${row.name}`,
      subtitle: null,
      dueOn: row.dueOn!,
      note: row.note,
      ownerId: row.ownerId,
    })),
  ].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

export class FollowUpError extends Error {
  constructor(public readonly code: 'not_found' | 'not_yours') {
    super(code);
  }
}

/**
 * `setFollowUp`'s door on its own: the row when this person may close or
 * postpone its follow-up, a `FollowUpError` when not. Exported for the one
 * caller that must ask the question WITHOUT writing a date — the advert
 * lead's «📞 Bog'landim» with a callback the seller already booked (0113):
 * the press must refuse whom the ✓ refuses, and must not wipe Thursday.
 */
export async function followUpDoor(
  kind: 'lead' | 'client',
  id: string,
  ctx: AuditContext & { viewAll?: boolean },
): Promise<{ nextActionAt: string | null }> {
  if (!ctx.actorId) throw new CrmError('unauthenticated');
  const row =
    kind === 'lead'
      ? await db.query.leads.findFirst({ where: eq(leads.id, id) })
      : await db.query.clients.findFirst({ where: eq(clients.id, id) });
  if (!row) throw new FollowUpError('not_found');

  const owner = 'ownerId' in row ? row.ownerId : row.salesManagerId;
  // A lead nobody has claimed is on everybody's list (round 74), so anyone
  // whose list showed it may also clear it.
  const mine = owner === ctx.actorId || (kind === 'lead' && owner === null);
  if (!ctx.viewAll && !mine) throw new FollowUpError('not_yours');
  return row;
}

/**
 * Close or postpone one row of «bugun qo'ng'iroq», from the day screen.
 *
 * The list had no action at all: the only way to take a name off it was to
 * open the card, unfold the ✏️ form and re-date it by hand, which is why the
 * owner watched it fill up instead of empty («yig'ilib turibti»). One tap is
 * the whole fix — `until: null` means «done, nothing scheduled», a date means
 * «not today, then».
 *
 * Ownership is re-derived here rather than trusted from the screen: the row
 * arrived as an id in a form post, and the list this action serves is
 * per-person. The rule matches `followUps`' own — mine, or unclaimed for a
 * lead — so the button can never reach a colleague's call.
 */
export async function setFollowUp(
  kind: 'lead' | 'client',
  id: string,
  until: string | null,
  ctx: AuditContext & { viewAll?: boolean },
): Promise<void> {
  const row = await followUpDoor(kind, id, ctx);

  const table = kind === 'lead' ? leads : clients;
  await db
    .update(table)
    .set({
      nextActionAt: until,
      // The note belongs to the date that carried it: keeping «call about the
      // Guangzhou quote» against a cleared follow-up would put a stale
      // sentence on the card for ever.
      ...(until === null ? { nextActionNote: null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(table.id, id));

  await writeAudit(db, ctx, {
    entityType: kind,
    entityId: id,
    action: 'update',
    before: { nextActionAt: row.nextActionAt },
    after: { nextActionAt: until },
  });
}

/**
 * Clients who used to send cargo and have stopped.
 *
 * This is the report a repeat-business kargo company loses the most money to:
 * nobody notices a regular going quiet, because nothing happens — no receipt,
 * no alert, no row anywhere. "Last cargo" is the last confirmed receipt, so a
 * client whose boxes are still in transit is not counted as dormant.
 */
export async function dormantClients(days: number, ownerId?: string) {
  const rows = await db
    .select({
      id: clients.id,
      code: clients.clientCode,
      name: clients.name,
      ownerId: clients.salesManagerId,
      ownerName: users.fullName,
      lastReceiptAt: sql<string | null>`(
        SELECT max(r.received_at) FROM receipts r
        WHERE r.client_id = ${clients}.id AND r.status = 'confirmed'
      )`,
      receiptCount: sql<number>`(
        SELECT count(*) FROM receipts r
        WHERE r.client_id = ${clients}.id AND r.status = 'confirmed'
      )`,
      balanceUsd: sql<string>`coalesce((
        SELECT sum(${signedUsdSql(ledgerAlias('ct'))})
        FROM client_transactions ct
        WHERE ct.client_id = ${clients}.id AND ct.voided_at IS NULL
      ), 0)`,
    })
    .from(clients)
    .leftJoin(users, eq(clients.salesManagerId, users.id))
    .where(and(eq(clients.active, true), ownerId ? eq(clients.salesManagerId, ownerId) : undefined));

  const cutoff = Date.now() - days * 86_400_000;
  return rows
    // A client who never sent anything is not "dormant" — they are a lead who
    // was opened as a card, and mixing the two would bury the real signal.
    .filter((row) => row.lastReceiptAt && new Date(row.lastReceiptAt).getTime() < cutoff)
    .map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      ownerId: row.ownerId,
      ownerName: row.ownerName,
      lastReceiptAt: row.lastReceiptAt!,
      daysQuiet: Math.floor((Date.now() - new Date(row.lastReceiptAt!).getTime()) / 86_400_000),
      receiptCount: Number(row.receiptCount),
      balanceUsd: Math.round(Number(row.balanceUsd) * 100) / 100,
    }))
    .sort((a, b) => b.daysQuiet - a.daysQuiet);
}

/** Funnel counts per stage, plus how each SOURCE actually converted. */
export async function funnelReport(ownerId?: string) {
  const scope = ownerId ? eq(leads.ownerId, ownerId) : undefined;

  const byStage = await db
    .select({
      stageId: leadStages.id,
      name: leadStages.name,
      kind: leadStages.kind,
      sortOrder: leadStages.sortOrder,
      n: sql<number>`count(${leads.id})`,
    })
    .from(leadStages)
    .leftJoin(leads, and(eq(leads.stageId, leadStages.id), scope))
    .groupBy(leadStages.id, leadStages.name, leadStages.kind, leadStages.sortOrder)
    // Same tiebreak as `listStages` above: a tie leaves the order to Postgres.
    .orderBy(asc(leadStages.sortOrder), asc(leadStages.name));

  const bySource = await db
    .select({
      name: sql<string>`coalesce(${leadSources.name}, '—')`,
      total: sql<number>`count(*)`,
      won: sql<number>`count(*) FILTER (WHERE ${leadStages.kind} = 'won')`,
      lost: sql<number>`count(*) FILTER (WHERE ${leadStages.kind} = 'lost')`,
      /**
       * The money behind a source, added in round 86b because «which advert
       * pays» was answerable only in lead COUNTS — and a channel bringing
       * half as many jobs at four times the size is the one to spend on.
       * Round 71 gave a lead its own quote; this is the first report to read
       * it. WON only: a quote on an open lead is a hope, and on a lost one it
       * is a price somebody refused.
       */
      wonUsd: leadWonUsdSql(),
    })
    .from(leads)
    .innerJoin(leadStages, eq(leads.stageId, leadStages.id))
    .leftJoin(leadSources, eq(leads.sourceId, leadSources.id))
    .where(scope)
    .groupBy(sql`coalesce(${leadSources.name}, '—')`)
    .orderBy(sql`count(*) DESC`);

  return {
    stages: byStage.map((row) => ({ ...row, n: Number(row.n) })),
    sources: bySource.map((row) => {
      const total = Number(row.total);
      const won = Number(row.won);
      return {
        name: row.name,
        total,
        won,
        lost: Number(row.lost),
        wonUsd: Math.round(Number(row.wonUsd ?? 0) * 100) / 100,
        // Conversion counts only DECIDED leads: an open lead is not a failure
        // yet, and counting it as one makes a young source look terrible.
        decided: won + Number(row.lost),
        winRate: won + Number(row.lost) ? Math.round((won / (won + Number(row.lost))) * 1000) / 10 : 0,
      };
    }),
  };
}

/** Follow-ups are one query away from the home screen; keep the shape stable. */
export async function openLeadCount(ownerId?: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(leads)
    .innerJoin(leadStages, eq(leads.stageId, leadStages.id))
    .where(
      and(
        eq(leadStages.kind, 'open'),
        isNull(leads.clientId),
        ownerId ? or(eq(leads.ownerId, ownerId), isNull(leads.ownerId)) : undefined,
      ),
    );
  return Number(row?.n ?? 0);
}
