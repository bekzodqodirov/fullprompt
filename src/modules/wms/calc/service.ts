import { and, asc, eq, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { db, type Tx } from '@/modules/platform/db/client';
import {
  calcGroups,
  calcOffers,
  calcRequestItems,
  calcRequestReceipts,
  calcRequests,
  calcReturnTasks,
  crmActivities,
  clients,
  dealLines,
  deals,
  leadStages,
  leads,
  tasks,
  users,
} from '@/modules/platform/db/schema';
import { writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { createTask } from '@/modules/platform/tasks/service';
import { notifyStaffTelegram, userName } from '@/modules/platform/notifications/staff';
import { usersWithPermission, usersWithRoles } from '@/modules/platform/notifications/service';
import { canLogInSql } from '@/modules/platform/users/login';
import { tashkentDay, tashkentDayStart } from '@/modules/platform/time/tashkent';
import { logger } from '@/modules/platform/logger';
import { violatedUnique } from '@/modules/platform/db/errors';
import { retireTaskCopiesSoon } from '@/modules/platform/notifications/retire-tasks';
import { clipText } from '@/modules/platform/telegram/format';
import { OPEN_CALC_CAP_PEOPLE, openCalcCapFor } from '@/modules/platform/settings/calc-cap';
import { kickPriceChannel, queuePriceChannelPost } from './channel-queue';
import { insertActivityTx } from '../crm/service';
import { itemNameNorm } from './memory';
import {
  isComplete,
  lineNeeds,
  missingFields,
  typedFigure,
  type CalcFacts,
  type CalcGoodsFact,
  type CalcSection,
  type IntakeDoor,
  type LineNeed,
} from './intake';
import { intakeDoorSql, parseIntakeDoor, stampIntakeDoorInTx, writableIntakeDoor } from './intake-door';
import { bookLawsFor } from './book-laws';
import { doorRow } from './door-row';
import { codedNote, codeRows, type TnvedSource } from './row-coding';
import { linesVolumeM3 } from './line-totals';
import { groupLawsOf, type NeedLaw } from './needs';
import type { AmendBase } from './amend-types';
import { isCalcSection } from './labels';
import type { BazaBasis, DutyMode, DutyUnit, MeasureUnit } from './pricing';
import { parseTypedMoney } from './money-input';
import { childStateSql, type ChildState } from './chain';
import { creditsSql, isAnswer, isAnswerSql } from './credit';
import type { InternalNoteSight } from './control-scope';
import { sentFromReady } from '../receipts/taxrefund-ready';
import { hisobClientLockSql } from './sent-lock';

/**
 * The VED queue (docs/VED.md, phase A).
 *
 * Round 28 built a clock on «hisoblash» and rounds 46/84 deleted its doors;
 * the table survived. This is the reopening, with the request widened from
 * «price this card» into the JOB itself: a section, a route, weight, volume,
 * goods and the materials the seller sent.
 *
 * Three rules decide most of the behaviour here:
 *
 * 1. **A request is a job, not a card state.** The old partial unique index
 *    («one open request per card») was dropped in 0085: the landing rule
 *    sends every repeat client to the same open deal, so keeping it would
 *    have merged Monday's monitors with Thursday's chairs — and the freight
 *    band is computed from TOTAL kg ÷ TOTAL m³, which would silently
 *    misprice both.
 * 2. **The queue owns assignment.** The seller does not pick a VED person
 *    (round 28 made them); the request is handed to whoever is carrying the
 *    fewest open ones, so it has an owner from second zero and the clock
 *    accuses somebody. Any VED person may take it over, and that is audited.
 * 3. **Every speed figure excludes `'returned'`.** A bounce-back ends a
 *    request like any other ending, so without that filter the fastest
 *    calculator in the company is whoever hands everything back.
 */

export class CalcError extends Error {
  /** `seq` names the ROW a table refusal is about — a one-word code over a
   * 100-row save is «mujmal» rebuilt at 100× (phase 2's judge). */
  constructor(
    public readonly code: string,
    public readonly seq?: number,
  ) {
    super(code);
  }
}

/** The owner's range: «1 dan 1000 tagacha tovar». */
export const MAX_CALC_ITEMS = 1000;

/**
 * How many open requests one person may have waiting at once.
 *
 * Not a security fence — twenty trusted people — but a runaway guard: the bot
 * mints a fresh LEAD for every stranger with no phone, so a stuck loop would
 * otherwise open a request (and a lead, and a model call) per press with
 * nothing in the schema to stop it. The constant moved to its one home
 * (platform/settings/calc-cap.ts, SPEC-P2-v2 §1.3), beside the AI seat's own
 * number: every reader asks `openCalcCapFor(requester)` for the figure.
 */
export const MAX_OPEN_PER_REQUESTER = OPEN_CALC_CAP_PEOPLE;

/**
 * The owner's scale, verbatim: «1 dona TNVED kod bo'lsa yarim soat; 2, 3, 10
 * ta — shunga moslanib, maksimum 2 soat».
 *
 * The one addition is the case round 28 never had: a request whose goods live
 * only in a PDF arrives with ZERO lines, and the floor would give it the
 * shortest deadline in the system for the job that needs the most reading.
 * Materials with no goods list get the middle of the scale.
 */
export function calcDueMinutes(itemCount: number, hasMaterials = false): number {
  if (itemCount <= 0) return hasMaterials ? 60 : 30;
  return Math.min(30 * itemCount, 120);
}

/**
 * «Still waiting» — the ONE fragment the queue, its counters and the VED home
 * all filter by, so the number on the home screen and the rows on the screen
 * cannot disagree (#513).
 */
export const openRequests = isNull(calcRequests.completedAt);

/**
 * `openRequests` on an ALIAS, for a raw correlated subquery (0153's bitimsiz
 * sentence). The drizzle export renders `"calc_requests"."completed_at"`,
 * which postgres refuses once the table is aliased — so a raw reader needs its
 * own spelling, and this is it: the column NAME comes from the schema, never
 * typed by hand, and a unit test renders both and asserts they differ only by
 * the qualifier, so «open» keeps one home (§J7, SENT-4).
 */
export function openRequestSql(alias: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`openRequestSql: bad alias ${alias}`);
  return sql.raw(`${alias}.${calcRequests.completedAt.name} is null`);
}

/**
 * Who may be HANDED a calculation by the machine — the queue's rota and the
 * correction's «back to whoever priced it» (review ved-correctness-1) ask
 * this ONE predicate: holds `ved.docs`, can still sign in, and is not an
 * admin or the owner.
 *
 * THE OWNER AND THE ADMINS ARE NOT IN THE ROTA (his «1.1», audit A13).
 * `ved.docs` is held by every admin role as well as by the VED, and the rota
 * puts «never had one» FIRST — so every fresh bot or card request was
 * auto-assigned to the OWNER, minting a timed priority-1 task on him and
 * making the queue read «Взял: Bekzod» on work he was never going to do.
 * Measured on his own data. A correction routed «to whoever priced the
 * parent» would bring that back for every job he sealed himself, so it asks
 * the same subtraction. They keep the manual «Olaman» door.
 *
 * …unless the admin also holds the VED ROLE (his 5.7, 2026-10-21: «adminga
 * ham tushsin agar ved roli ochiq bolsa»). The admin role alone carries
 * `ved.docs` as one grant among all of them and says nothing about who
 * calculates; the `ved_manager` role on the same person is the owner saying
 * that this one does.
 */
export async function vedRotaPool(): Promise<string[]> {
  const [admins, vedRole, holders] = await Promise.all([
    usersWithRoles(['super_admin', 'admin']),
    usersWithRoles(['ved_manager']),
    usersWithPermission('ved.docs'),
  ]);
  const adminIds = new Set(admins);
  const calculators = new Set(vedRole);
  const pool = holders.filter((id) => !adminIds.has(id) || calculators.has(id));
  if (pool.length === 0) return [];
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(canLogInSql(), inArray(users.id, pool)));
  return rows.map((row) => row.id);
}

/**
 * Whose turn it is to calculate, over `vedRotaPool` (his 5.1 c):
 *
 *  1. whoever has the fewest OPEN requests — a free person first;
 *  2. then whoever was handed the fewest TODAY (the Tashkent day);
 *  3. then whoever has waited longest since they were last handed one,
 *     never-had-one first;
 *  4. then the id, so a tie is decided by something that cannot move.
 *
 * Rules 2-4 are the fix for his «faqat Murodga tushgan» (2026-10-21, ~90 % on
 * one person). The old order stopped at rule 1 and then `max(requested_at)`
 * over OPEN requests — and when everybody has nothing open, which is the
 * normal state of a VED team that keeps up, that maximum is NULL for all of
 * them: every candidate tied, and postgres handed back the same first row of
 * the aggregate every time. «Handed» is `coalesce(taken_at, requested_at)`
 * of a request the person HOLDS, so a job taken with «Olaman» counts for its
 * taker and one released with «Bo'shatish» counts for nobody.
 *
 * Inside the caller's transaction, under ONE advisory lock: two requests
 * landing in the same second read the same counts and both went to the same
 * person. The lock makes the second wait for the first's commit, and the
 * count then sees it (a new statement, a new snapshot in READ COMMITTED). The
 * pool is computed BEFORE the transaction by the caller — it reads through
 * the pool (#714).
 *
 * The counting rule is the taqsimot rota's in spirit (`crm/routing.ts` —
 * round 96) and is restated rather than shared: that one answers «whose lead
 * is this», this one «whose calculation is this». When the pool is empty — a
 * company whose only `ved.docs` holders are admins — the request is stored
 * UNASSIGNED, which is an honest state the queue already draws and the
 * overdue sweep already announces to the pool.
 */
export async function nextVedAssigneeInTx(tx: Tx, pool: readonly string[]): Promise<string | null> {
  if (pool.length === 0) return null;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ved-rota'))`);
  const dayStart = tashkentDayStart(tashkentDay()).toISOString();
  const rows = await tx.execute<{ id: string }>(sql`
    SELECT u.id::text AS id
      FROM users u
      LEFT JOIN calc_requests r ON r.assignee_id = u.id
     WHERE u.id IN (${sql.join(pool.map((id) => sql`${id}::uuid`), sql`, `)})
     GROUP BY u.id
     ORDER BY count(r.id) FILTER (WHERE r.completed_at IS NULL) ASC,
              count(r.id) FILTER (
                WHERE coalesce(r.taken_at, r.requested_at) >= ${dayStart}::timestamptz
              ) ASC,
              max(coalesce(r.taken_at, r.requested_at)) ASC NULLS FIRST,
              u.id ASC
     LIMIT 1
  `);
  return rows[0]?.id ?? null;
}

export interface CalcItemInput {
  name: string;
  /** PIECES. A door holding a number in another unit passes its word in
   * `unit`, and the door routes it (`door-row.ts`); a carton count is never
   * pieces — it lives in the note (judge MR-25: no column this round). */
  quantity?: number | null;
  unit?: string | null;
  /** NET kg of this line (2026-10-09: the line's weight is netto). */
  weightKg?: number | null;
  volumeM3?: number | null;
  /** The line's m² / juft / litr / sm³ — the pair 0092 stores, stated by a
   * door that already knows its unit (the card form's table, the AI's unit). */
  measureUnit?: MeasureUnit | null;
  measureQty?: number | null;
  amount?: number | null;
  currency?: string | null;
  tnvedCode?: string | null;
  /**
   * Where `tnvedCode` came from, when a door knows (the bot's reading,
   * docs/IKKI-ESHIK.md §3.1): 'model' lands the row with `AI_CODE_NOTE`.
   * Absent = the row's own, as every other door has always meant it.
   */
  tnvedSource?: TnvedSource;
  note?: string | null;
}

export interface CalcRequestInput {
  entityType: 'deal' | 'lead';
  entityId: string;
  section: CalcSection;
  fromCity?: string | null;
  toCity?: string | null;
  weightKg?: number | null;
  volumeM3?: number | null;
  items: CalcItemInput[];
  /** A note to WRITE — the card path, whose id the files were pre-bound to. */
  note?: { id: string; text: string } | null;
  /** A note already written — the bot path, where `landIntake` wrote it. */
  noteId?: string | null;
  source: 'card' | 'bot';
  /**
   * Which of the bot's two doors the job came in through (0141,
   * docs/IKKI-ESHIK.md §0.1): 'plain' = «🧮 Hisoblatish», 'ai' = «🤖 AI
   * rastamojka», null = no bot door — the card form, the thread door, the AI
   * sotuvchi — which every reader treats exactly as today (§0.2). REQUIRED,
   * not optional: every caller names its door or fails to compile, because
   * an optional one fails OPEN (an absent door would silently read «legacy»
   * on a door that has one).
   */
  intakeDoor: IntakeDoor | null;
  /** Set by the bot, which acts for the staff member who collected. */
  hasMaterials?: boolean;
  /**
   * Has the customer a certificate of origin (0091's column)?
   *
   * The one answer that changes the duty without changing the cargo — the
   * additional duty applies only when there is none — and the seller is who
   * knows. Absent means TRUE, which is the column's own default and the
   * ordinary case; assuming the worse case would quote every job high.
   */
  hasCertificate?: boolean;
  /**
   * The tariff zone, when the person who collected the job CHOSE it (the AI
   * podklyuch door's «qayerdan?» buttons, item 13). Written on the INSERT and
   * not after it: the prefill pass is queued by the landing, and a zone set
   * one statement later loses the race and prices the road as «zona
   * tanlanmagan». A zone the tariff no longer has is dropped to NULL — the
   * seal's own `zone_required` then asks for one, in words.
   */
  freightZone?: string | null;
  /**
   * The seller typed the cube two ways and nobody said which
   * (`CalcFacts.volumeAmbiguous`, review P3-R2): the lines' Σ does not
   * stand in for a total the seller DID state — the column stays empty, so
   * the VED's chip asks, as the summary and the lenta note already did.
   */
  volumeAmbiguous?: boolean;
  /**
   * The prixod this job was SENT FROM («🧮 Hisoblatishga yuborish», 0153,
   * docs/TAX-REFUND-BITIMSIZ.md §J9): a person said which cargo this price is
   * about, so the seal links it back with no date window (`stampSentFromTx`).
   * Written as a `calc_request_receipts` row INSIDE this function's
   * transaction — the probe (`sentFromReady`) asked before it, on the pool
   * (#714) — and on a twin's `existing` path too (ON CONFLICT DO NOTHING).
   * Optional: every other door sends from no prixod. One migration behind, the
   * row is not written and the answer says so (`sentFromWritten: false`).
   */
  sentFromReceiptId?: string | null;
  /**
   * With `sentFromReceiptId`: the press's own sentence, asked again INSIDE
   * this transaction under the client's lock (`calc/sent-lock.ts`) — the
   * state it read on the pool may have been changed by a colleague's press a
   * moment ago. `null` = still true; a code = refused with `CalcError(code)`,
   * nothing written. Runs on `tx` only — never a pooled read (#714).
   */
  sentFromRecheck?: (tx: Tx) => Promise<string | null>;
}

const num = (value: number | null | undefined): string | null =>
  value === null || value === undefined || !Number.isFinite(value) ? null : String(value);

/** Drizzle hands `numeric` over as a STRING; every read boundary coerces once. */
const toNum = (value: string | number | null): number | null =>
  value === null ? null : Number(value);

/**
 * The two refusals a request meets before anything of it is written — ONE
 * home (#513), asked by `openCalcRequest` and by the landing doors that mint a
 * CARD first (calc/intake-land.ts): on main a refusal after the mint left an
 * empty deal behind (the chat door) or a deal holding only the note (the
 * bot), and with a new deal per request that is one more stranded card per
 * press. A pooled count with no lock — a request landing between this and
 * the insert can still refuse after the card exists; that window is a card
 * with its note and no request, which a retry of the same note finishes.
 */
/**
 * Does this lead still take a calculation? A lead's stage KIND decides,
 * whatever its `active` flag — a column switched off on /crm/settings still
 * holds open leads. `openCalcRequest` asks the same `kind = 'open'` (on the
 * pool before anything is written, and again under the row lock); the card's
 * send form and the chat's 🧮 ask THIS, so no door offers what the server
 * refuses (review 2026-10-27).
 */
export async function leadTakesJobs(leadId: string): Promise<boolean> {
  const [row] = await db
    .select({ kind: leadStages.kind })
    .from(leads)
    .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
    .where(eq(leads.id, leadId))
    .limit(1);
  return row?.kind === 'open';
}

export async function calcOpenRefusal(
  requestedBy: string,
  itemCount: number,
): Promise<'too_many_items' | 'too_many_open' | null> {
  if (itemCount > MAX_CALC_ITEMS) return 'too_many_items';
  const mine = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(calcRequests)
    .where(and(eq(calcRequests.requestedBy, requestedBy), openRequests));
  // The seat's own number while it holds, everybody else's 20 (§1.3) — the one function the card, the bot and the
  // page print the figure from.
  return Number(mine[0]?.n ?? 0) >= (await openCalcCapFor(requestedBy)) ? 'too_many_open' : null;
}

/**
 * «A ROOT request carries one of these notes» — the WHERE alone, over any
 * number of notes: the one home of «landed» (docs/SAKKIZ-R3.md §6.2.10). The
 * one-note reader below adds its own ORDER BY and LIMIT to it, and the bot's
 * hydrate (`endedCollections`, intake-ended.ts) asks it over every hydrated
 * note at once, so the two can never mean different things by «landed».
 * Never called with no notes (`IN ()` is not SQL): both callers have one or more.
 */
export function rootNotesWhereSql(noteIds: readonly string[]): SQL {
  return sql`note_id IN (${sql.join(
    noteIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )}) AND supersedes_request_id IS NULL`;
}

/**
 * The ROOT request of a note — the one a landing opened on it, never a
 * correction (a correction copies its parent's `note_id` by design,
 * `recalcFromSealed`). A WHERE fragment that carries its own ORDER BY and
 * LIMIT, so `openCalcRequest`'s in-transaction re-read and the landing's
 * pooled `rootRequestOfNote` cannot disagree about which row is the root
 * (#513).
 */
export function rootOfNoteSql(noteId: string): SQL {
  return sql`${rootNotesWhereSql([noteId])} ORDER BY requested_at LIMIT 1`;
}

/**
 * Open a calculation request and hand it to the queue.
 *
 * Everything pooled — the note, the TNVED memory, the rota — happens BEFORE
 * the transaction, and the task and its Telegram after it: a second
 * connection asked for from inside a transaction is what freezes the whole
 * app (`tests/unit/tx-pool.test.ts`).
 *
 * Idempotent per NOTE (docs/SAKKIZ-R3.md K2): every caller asks
 * `rootRequestOfNote` on the pool first, so only a CONCURRENT twin of one
 * note — two finishers of a landing cut off halfway, two presses of one
 * form — reaches the transaction together. The note's advisory lock is its
 * first statement and the root re-read its second, so the twin waits for the
 * first to commit and then answers `existing` with the request it opened:
 * nothing is inserted and nothing after the transaction runs (the first call
 * made the bound task and said the unassigned ping). A lock and not a unique
 * index, because corrections share their parent's note on purpose.
 */
export async function openCalcRequest(
  input: CalcRequestInput,
  ctx: AuditContext,
): Promise<{ id: string; assigneeId: string | null; existing: boolean; sentFromWritten: boolean }> {
  if (!ctx.actorId) throw new CalcError('unauthenticated');
  const refused = await calcOpenRefusal(ctx.actorId, input.items.length);
  if (refused) throw new CalcError(refused);

  // The card must exist, and its NAME goes in the task title so the VED
  // person knows what they are opening before they open it.
  let label: string;
  if (input.entityType === 'deal') {
    const deal = await db.query.deals.findFirst({ where: eq(deals.id, input.entityId) });
    if (!deal) throw new CalcError('not_found');
    label = deal.code;
  } else {
    const [lead] = await db
      .select({ name: leads.name, kind: leadStages.kind })
      .from(leads)
      .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(eq(leads.id, input.entityId))
      .limit(1);
    if (!lead) throw new CalcError('not_found');
    // A closed lead takes no job, refused BEFORE anything is written — the
    // note and its pre-uploaded files would otherwise land on a card no job
    // follows, and the next press would answer `note_taken` (review
    // 2026-10-27). The transaction asks again under the row lock, for a win
    // that commits between here and there.
    if (lead.kind !== 'open') throw new CalcError('lead_closed');
    label = lead.name;
  }

  // Pooled, so BEFORE the transaction (#714). Dynamic: dictionaries imports
  // this module for CalcError.
  let freightZone: string | null = null;
  if (input.freightZone) {
    const { onDate, tariffZones } = await import('./dictionaries');
    freightZone = (await tariffZones(onDate())).includes(input.freightZone)
      ? input.freightZone
      : null;
  }

  // The materials. On the card path the note is written in the REQUEST's
  // transaction (below), with the id the browser already uploaded files
  // against — so a refusal rolls it back and a retry starts clean — and an id
  // that is already taken is refused rather than adopted, so a posted uuid
  // cannot attach somebody else's note (and its files) to this request.
  let noteId: string | null = input.noteId ?? null;
  if (input.note) {
    const existing = await db.query.crmActivities.findFirst({
      where: eq(crmActivities.id, input.note.id),
      columns: { id: true },
    });
    if (existing) throw new CalcError('note_taken');
    noteId = input.note.id;
  } else if (noteId) {
    // Wherever it came from, the note must sit on the SAME card as the
    // request: the attachment gate widens for `ved.docs` on exactly this
    // link, so a note pointing somewhere else would widen it somewhere else.
    const note = await db.query.crmActivities.findFirst({
      where: eq(crmActivities.id, noteId),
      columns: { entityType: true, entityId: true },
    });
    if (!note || note.entityType !== input.entityType || note.entityId !== input.entityId) {
      throw new CalcError('note_foreign');
    }
  }

  // ONE normalisation for every door (P1.2): the number into the column its
  // unit names, the code shape-checked — the kernel's two rules, applied by
  // `doorRow` and by nothing else, so a card row, a bot row, a thread row
  // and an invoice row of the same goods land the same columns.
  const rows = input.items.map((item) => doorRow(item));
  // The code by the ONE coding function the bot's reading also asks
  // (`row-coding.ts`, docs/IKKI-ESHIK.md §3.1): the row's own, else what a
  // VED sealed, else the exact-key book — the owner's order. A code the
  // collection already carries is the row's own here, with the source it
  // carries: the reading ran the same order before the table asked the
  // code's unit, so this stores the code that unit was asked for. One the
  // model proposed lands with `AI_CODE_NOTE`. Pooled, before the transaction.
  const coded = await codeRows(
    rows.map((row, i) => ({ name: row.name, own: row.tnvedCode, ownSource: input.items[i]!.tnvedSource ?? null, model: null })),
  );
  const items = rows.map((row, i) => ({
    seq: i + 1,
    name: row.name,
    nameNorm: itemNameNorm(row.name),
    quantity: num(row.quantity),
    unit: row.unit,
    weightKg: num(row.weightKg),
    volumeM3: num(row.volumeM3),
    measureUnit: row.measureUnit,
    measureQty: num(row.measureQty),
    amount: num(input.items[i]!.amount),
    currency: input.items[i]!.currency?.slice(0, 8) || null,
    tnvedCode: coded[i]!.code,
    // `memory_item_id` is deliberately NOT written here. It names the seal a
    // BAZA was copied from, and no baza is filled at intake — the workspace's
    // first save does that, under the group's own law, and writes the
    // provenance in the same statement. One column, one fact.
    note: codedNote(row.note, coded[i]!.source),
  }));

  // The shipment's m³: the seller's, else SUMMED from the door-routed lines
  // (his 2.7 b; `linesVolumeM3`, all lines or none). Stored HERE, at the
  // INSERT, and nowhere later (docs/SAKKIZ-R2.md §8.2.3):
  //  - MR-9 keeps a request m³ so the upsale's payout scales on the QUOTED
  //    cube, and the checklist now stops asking a total the lines already
  //    give (`factsVolumeM3`) — a request landed with lines and no stored
  //    total would pay the whole share on the first carton, MR-9's own
  //    failure;
  //  - a later write moves the revision, and the queued pass would stand down.
  // Its provenance is never stored: «qatorlardan» is derived at read time
  // (`Workspace.volumeFromLines`, K13); the audit row below records the fact.
  // A typed 0 is a blank somebody typed over — the checklist's own reading
  // (`factsVolumeM3` sums under it), so the INSERT sums under it too, by the
  // checklist's own rule (`typedFigure`), or the chip and the stored column
  // would disagree. An AMBIGUOUS typed cube is summed under by neither.
  const typedVolume = typedFigure(input.volumeM3);
  const linesVolume = typedVolume === null && !input.volumeAmbiguous ? linesVolumeM3(rows) : null;
  const volumeM3 = num(typedVolume ?? linesVolume ?? input.volumeM3);

  // Pooled, so BEFORE the transaction (#714); the pick itself is inside it.
  const pool = await vedRotaPool();
  // The door, written only once 0141 has landed (§0.4): on an older schema
  // the INSERT leaves it out and every reader reads NULL — never a refused
  // landing. The probe is pooled, so it is asked here, before the transaction.
  const door = await writableIntakeDoor(input.intakeDoor);
  // The prixod it was sent from (0153, §J1): the table's probe is pooled too,
  // so it is asked HERE and the row is written inside the transaction below.
  // «Behind» = nothing is written and the caller is told.
  const sentFrom = input.sentFromReceiptId ? await sentFromReady() : false;
  const hasMaterials = Boolean(noteId) || Boolean(input.hasMaterials);
  const dueAt = new Date(Date.now() + calcDueMinutes(items.length, hasMaterials) * 60_000);

  const opened = await db.transaction(async (tx) => {
    if (noteId) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('calc-note:' || ${noteId}::text))`);
      const [root] = (await tx.execute(sql`
        SELECT id::text AS id, assignee_id::text AS assignee_id FROM calc_requests
         WHERE ${rootOfNoteSql(noteId)}
      `)) as unknown as { id: string; assignee_id: string | null }[];
      if (root) {
        // A twin of the same send: the root names the prixod too (the first
        // press wrote it; a retry after a behind-the-migration first press
        // writes it now).
        if (sentFrom && input.sentFromReceiptId) await insertSentFromTx(tx, root.id, input.sentFromReceiptId, ctx.actorId!);
        return { requestId: root.id, assigneeId: root.assignee_id, existing: true };
      }
    }
    // «🧮 Hisoblatishga yuborish» (0153): ONE job per prixod, and per client
    // what the page would allow. The press's refusals are pool reads before
    // anything is written, and two DIFFERENT forms carry two note ids — so two
    // presses in the same instant both passed them and the rota handed two VEDs
    // one cargo (the as-built review). A lock keyed on the PRIXOD then left two
    // of the client's prixods sent onto one deal, and his second job opened
    // beside the first (the review of the fixes) — so the client's lock, the
    // one the press's move takes too, and under it the same questions asked of
    // committed rows: no open job names the prixod, the prixod still stands
    // on THIS deal, the deal has no open job, and the press's own sentence.
    if (sentFrom && input.sentFromReceiptId) {
      const [standing] = (await tx.execute(sql`
        SELECT client_id::text AS client_id FROM receipts WHERE id = ${input.sentFromReceiptId}::uuid
      `)) as unknown as { client_id: string | null }[];
      if (!standing?.client_id) throw new CalcError('deal_changed');
      await tx.execute(hisobClientLockSql(standing.client_id));
      const [now] = (await tx.execute(sql`
        SELECT r.deal_id::text AS deal_id,
               EXISTS (SELECT 1 FROM calc_request_receipts x JOIN calc_requests q ON q.id = x.request_id
                        WHERE x.receipt_id = r.id AND ${openRequestSql('q')}) AS named,
               EXISTS (SELECT 1 FROM calc_requests q
                        WHERE q.entity_type = ${input.entityType} AND q.entity_id = ${input.entityId}::uuid
                          AND ${openRequestSql('q')}) AS card_busy
          FROM receipts r WHERE r.id = ${input.sentFromReceiptId}::uuid
      `)) as unknown as { deal_id: string | null; named: boolean; card_busy: boolean }[];
      if (!now || now.named || now.card_busy) throw new CalcError('already_in_calc');
      if (input.entityType !== 'deal' || now.deal_id !== input.entityId) throw new CalcError('deal_changed');
      const refused = input.sentFromRecheck ? await input.sentFromRecheck(tx) : null;
      if (refused) throw new CalcError(refused);
    }
    // A request lands on a lead only while it is OPEN, decided under the
    // lead's row lock: a win takes the same row FOR UPDATE while it moves the
    // lead's jobs onto their deals, so a job can no longer slip in between
    // the move and the won stage and be stranded on a won lead whose seal
    // would then write the lead (judge conc-8).
    if (input.entityType === 'lead') {
      const open = (await tx.execute(sql`
        SELECT 1 AS ok FROM leads l JOIN lead_stages s ON s.id = l.stage_id
         WHERE l.id = ${input.entityId}::uuid AND s.kind = 'open'
           FOR SHARE OF l
      `)) as unknown as { ok: number }[];
      if (open.length === 0) throw new CalcError('lead_closed');
    }
    if (input.note) {
      await insertActivityTx(
        tx,
        { id: input.note.id, entityType: input.entityType, entityId: input.entityId, kind: 'note', note: input.note.text },
        ctx,
      );
    }
    // The turn is taken LAST, after the lead's row lock — the order
    // `recalcFromSealed` takes them in — so the rota's lock is never held
    // while a win waits on the lead.
    const assigneeId = await nextVedAssigneeInTx(tx, pool);
    const [row] = await tx
      .insert(calcRequests)
      .values({
        entityType: input.entityType,
        entityId: input.entityId,
        requestedBy: ctx.actorId!,
        assigneeId,
        itemCount: items.length,
        section: input.section,
        fromCity: input.fromCity?.slice(0, 120) || null,
        toCity: input.toCity?.slice(0, 120) || null,
        weightKg: num(input.weightKg),
        volumeM3,
        source: input.source,
        hasCertificate: input.hasCertificate ?? true,
        freightZone,
        noteId,
        takenAt: assigneeId ? new Date() : null,
        dueAt,
        // Hands-off from birth (his 1.9 a): `rev` is 0 at insert, so a request
        // nobody has touched reads «VED hali boshlamagan». A correction does
        // NOT write it (`recalcFromSealed`): that is the VED's own job.
        handsoffRev: 0,
      })
      .returning({ id: calcRequests.id });
    const id = row!.id;
    if (door) await stampIntakeDoorInTx(tx, id, door);
    if (items.length > 0) {
      await tx.insert(calcRequestItems).values(items.map((item) => ({ ...item, requestId: id })));
    }
    if (sentFrom && input.sentFromReceiptId) await insertSentFromTx(tx, id, input.sentFromReceiptId, ctx.actorId!);
    await writeAudit(tx, ctx, {
      entityType: input.entityType,
      entityId: input.entityId,
      action: 'update',
      after: {
        calcRequested: id,
        section: input.section,
        items: items.length,
        dueAt: dueAt.toISOString(),
        ...(linesVolume !== null ? { volumeFromLines: true } : {}),
      },
    });
    return { requestId: id, assigneeId, existing: false };
  }).catch((err: unknown) => {
    // Two presses of one form carry one pre-minted note id. The pooled check
    // above answers the second once the first has COMMITTED; a second that
    // arrives while the first's transaction is still open passes it and meets
    // the note's key here instead — the same answer, not a white page.
    if (input.note && violatedUnique(err) === 'crm_activities_pkey') throw new CalcError('note_taken');
    throw err;
  });
  const { requestId, assigneeId } = opened;
  const sentFromWritten = sentFrom && Boolean(input.sentFromReceiptId);
  if (opened.existing) return { id: requestId, assigneeId, existing: true, sentFromWritten };

  // The task is what puts the job on somebody's /bugun and their phone; it
  // carries the request's own deadline, so the two clocks cannot drift.
  if (assigneeId) {
    try {
      const task = await createTask(
        {
          title: `Hisoblash: ${label} (${items.length})`,
          note: '',
          typeId: null,
          assigneeId,
          dueAt: dueAt.toISOString(),
          priority: 1,
          entityType: input.entityType,
          entityId: input.entityId,
          repeatUnit: null,
          repeatEvery: 1,
        },
        ctx,
        // Bound to the request: the task carries the queue's deadline, and
        // no task door may move it or close the job (docs/VED-TARIX.md §8).
        { origin: 'calc', boundId: requestId },
      );
      await db
        .update(calcRequests)
        .set({ taskId: task.id, updatedAt: new Date() })
        .where(eq(calcRequests.id, requestId));
    } catch (err) {
      // A request with no task is recoverable (the detail screen still shows
      // it and «Olaman» mints one); a task with no request is a ghost on
      // somebody's day screen for ever. Claim first, task second.
      logger.error({ err, requestId }, '[calc] task creation failed');
    }
  } else {
    // Nobody holds `ved.docs`: the work is recorded and the owner is told,
    // because a queue nobody can be given is exactly the thing that would
    // otherwise sit unnoticed.
    const owners = await usersWithRoles(['super_admin']);
    await notifyStaffTelegram({
      userIds: owners,
      type: 'CalcRequested',
      text: `🧮 Hisoblash so'rovi keldi: ${label}\n⚠️ VED xodimi topilmadi — navbatda turibdi`,
      exceptUserId: ctx.actorId,
    }).catch((err) => logger.error({ err, requestId }, '[calc] unassigned notify failed'));
  }

  return { id: requestId, assigneeId, existing: false, sentFromWritten };
}

/**
 * «This request was sent from this prixod» (0153) — inside the opener's own
 * transaction, idempotent (a twin of one send writes nothing twice). Only
 * reached once `sentFromReady()` said yes, before the transaction.
 */
async function insertSentFromTx(tx: Tx, requestId: string, receiptId: string, sentBy: string): Promise<void> {
  await tx
    .insert(calcRequestReceipts)
    .values({ requestId, receiptId, sentBy })
    .onConflictDoNothing();
}

/**
 * Take a request over.
 *
 * The claim IS the UPDATE: two people pressing «Olaman» in the same second
 * must not both mint a task, and a read-then-write leaves the loser holding
 * an open, timed task no request points at (`completeCalcForTask` looks it up
 * by `task_id`, which by then names the winner's).
 */
export async function takeCalcRequest(id: string, ctx: AuditContext): Promise<void> {
  if (!ctx.actorId) throw new CalcError('unauthenticated');
  const rows = await db
    .update(calcRequests)
    .set({ assigneeId: ctx.actorId, takenAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(calcRequests.id, id),
        openRequests,
        sql`${calcRequests.assigneeId} IS DISTINCT FROM ${ctx.actorId}`,
      ),
    )
    .returning({
      taskId: calcRequests.taskId,
      entityType: calcRequests.entityType,
      entityId: calcRequests.entityId,
      requestedBy: calcRequests.requestedBy,
      dueAt: calcRequests.dueAt,
      itemCount: calcRequests.itemCount,
    });
  const won = rows[0];
  if (!won) {
    const row = await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, id) });
    if (!row) throw new CalcError('not_found');
    if (row.completedAt) throw new CalcError('already_closed');
    throw new CalcError('already_yours');
  }

  if (won.taskId) {
    // Moved directly rather than through `reassignTask`: that door asks
    // `canActOnTask` about the PREVIOUS holder's task, and the person taking
    // a request from the queue is authorized by the queue's own gate. Nobody
    // needs telling either — the new assignee is the presser.
    await db
      .update(tasks)
      .set({ assigneeId: ctx.actorId, updatedAt: new Date() })
      .where(and(eq(tasks.id, won.taskId), eq(tasks.status, 'open')));
    // The previous holder's copies say it moved on; the taker's own survive.
    retireTaskCopiesSoon({ taskIds: [won.taskId], outcome: 'reassigned', exceptUserIds: [ctx.actorId] });
  } else {
    try {
      // Its own catch, falling back to «—» (review P2-4): the claim is
      // committed, and a label that could not be read must neither throw out
      // of a take that already happened (R12) nor skip the task — «Olaman» on
      // a request he holds is refused `already_yours`, so the taker could
      // never get the task back (the correction's same rule, workspace.ts).
      const label = await requestLabel(won.entityType, won.entityId).catch((err: unknown) => {
        logger.error({ err, id }, '[calc] take label not read');
        return '—';
      });
      const task = await createTask(
        {
          title: `Hisoblash: ${label} (${won.itemCount})`,
          note: '',
          typeId: null,
          assigneeId: ctx.actorId,
          dueAt: won.dueAt.toISOString(),
          priority: 1,
          entityType: won.entityType,
          entityId: won.entityId,
          repeatUnit: null,
          repeatEvery: 1,
        },
        ctx,
        { origin: 'calc', boundId: id },
      );
      await db
        .update(calcRequests)
        .set({ taskId: task.id, updatedAt: new Date() })
        .where(eq(calcRequests.id, id));
    } catch (err) {
      logger.error({ err, id }, '[calc] task creation on take failed');
    }
  }

  // Caught (review P2F-2, the seal's rule P2-3): the take is COMMITTED, so a
  // throw here would only tell the VED «error» about a take that happened,
  // answer his second press `already_yours`, and cost the requester and the
  // card owner «🙋 Oldi» for good.
  await writeAudit(db, ctx, {
    entityType: won.entityType,
    entityId: won.entityId,
    action: 'update',
    after: { calcTakenBy: ctx.actorId, calcRequest: id },
  }).catch((err) => logger.error({ err, id }, '[calc] take audit not written'));
  // The ping's facts, its taker and its link are read where nothing can
  // throw out of a take that is already committed (request-head.ts, R12).
  // Dynamic: request-head reaches the card doors, which import this file's
  // neighbours.
  await import('./request-head')
    .then(({ sendCalcPing }) =>
      sendCalcPing({
        requestId: id,
        ping: { type: 'CalcTaken', takerId: ctx.actorId },
        requestedBy: won.requestedBy,
        exceptUserId: ctx.actorId,
      }),
    )
    .catch((err) => logger.error({ err, id }, '[calc] taken notify failed'));
}

/**
 * Put a request back in the queue — the honest state when the person holding
 * it cannot do it, and what a cancelled task leaves behind.
 */
export async function releaseCalcRequest(id: string, ctx: AuditContext): Promise<void> {
  if (!ctx.actorId) throw new CalcError('unauthenticated');
  // The PREVIOUS holder's task is read under the row lock, in the same
  // transaction as the release. It used to come back from the UPDATE's own
  // `RETURNING`, under a comment saying that read the row «before the set» —
  // but PostgreSQL 16's RETURNING is the NEW row (OLD in RETURNING arrived in
  // 18), so the task id read back as the NULL just written and every
  // «Bo'shatish» ever pressed left an open priority-1 «Hisoblash: …» on the
  // old holder's /bugun and in the 08:00 digest, pointing at a request that no
  // longer names it.
  const row = await db.transaction(async (tx) => {
    const [held] = await tx
      .select({ entityType: calcRequests.entityType, entityId: calcRequests.entityId, taskId: calcRequests.taskId })
      .from(calcRequests)
      .where(and(eq(calcRequests.id, id), openRequests))
      .for('update');
    if (!held) return null;
    await tx
      .update(calcRequests)
      .set({ assigneeId: null, taskId: null, takenAt: null, updatedAt: new Date() })
      .where(eq(calcRequests.id, id));
    // The task goes with the work. Leaving it open would put a timed job on
    // somebody's /bugun for a calculation they no longer hold — the ghost the
    // take path is careful not to create, arriving through the other door.
    if (held.taskId) {
      await tx
        .update(tasks)
        .set({ status: 'cancelled', result: 'Navbatga qaytarildi', updatedAt: new Date() })
        .where(and(eq(tasks.id, held.taskId), eq(tasks.status, 'open')));
    }
    return held;
  });
  if (!row) throw new CalcError('already_closed');
  // The cancelled task's Telegram copies stop offering its button (after the
  // commit, #714).
  if (row.taskId) retireTaskCopiesSoon({ taskIds: [row.taskId], outcome: 'cancelled' });
  await writeAudit(db, ctx, {
    entityType: row.entityType,
    entityId: row.entityId,
    action: 'update',
    after: { calcReleased: id },
  });
}

/** Shared ending: stamp the request, then close its task DIRECTLY.
 *
 * Never through `completeTask` — that would ricochet back through this
 * module's own hook and stamp `completed_via: 'task'` over the ending that is
 * actually happening, and would send `TaskDone` beside our own message. */
async function endRequest(
  id: string,
  patch: {
    via: 'task' | 'returned' | 'lines';
    actorId: string;
    returnReason?: string | null;
    answerAmount?: number | null;
    answerCurrency?: string | null;
    answerNote?: string | null;
    answerInternalNote?: string | null;
    /**
     * «Готово»'s P6 refusal (docs/SAKKIZ-R3.md §10A): the revision the VED's
     * screen was drawn at. Set, the close happens only while no seller's
     * APPLIED addition is newer than it, and a null answer then means EITHER
     * closed meanwhile OR amended — the caller re-reads to say which. Only
     * `finishCalcRequest` passes it: a hand-back and the task/lines closes
     * write no price.
     */
    notAmendedSince?: number;
  },
): Promise<{
  entityType: string;
  entityId: string;
  requestedBy: string;
  taskId: string | null;
} | null> {
  const now = new Date();
  const set = {
    completedAt: now,
    completedBy: patch.actorId,
    completedVia: patch.via,
    returnReason: patch.returnReason ?? null,
    answerAmount: num(patch.answerAmount ?? null),
    answerCurrency: patch.answerCurrency ?? null,
    answerNote: patch.answerNote ?? null,
    answerInternalNote: patch.answerInternalNote ?? null,
    updatedAt: now,
  };
  const returning = {
    entityType: calcRequests.entityType,
    entityId: calcRequests.entityId,
    requestedBy: calcRequests.requestedBy,
    taskId: calcRequests.taskId,
  };
  let rows: { entityType: string; entityId: string; requestedBy: string; taskId: string | null }[];
  if (patch.notAmendedSince === undefined) {
    rows = await db
      .update(calcRequests)
      .set(set)
      .where(and(eq(calcRequests.id, id), openRequests))
      .returning(returning);
  } else {
    // Dynamic: amended-since.ts throws this file's CalcError (the workspace
    // import's reason, below). Read before the transaction opens.
    const { amendedSinceSql } = await import('./amended-since');
    const unamended = sql`NOT ${amendedSinceSql(id, patch.notAmendedSince)}`;
    /**
     * THE ROW LOCK FIRST, THEN THE UPDATE — two statements, not one.
     *
     * The predicate inside the bare UPDATE is not enough, and it was the
     * first draft (P6, measured on a throwaway pair of tables): the add
     * door's applied write holds this row `FOR UPDATE` while it inserts its
     * amendment, so an UPDATE started meanwhile WAITS for the row — and when
     * the writer commits, READ COMMITTED re-checks the WHERE against the new
     * row version only. The `NOT EXISTS` over `calc_amendments` is evaluated
     * in the statement's ORIGINAL snapshot and cannot see the amendment that
     * committed while it waited: the bare UPDATE closed the job (1 row), the
     * locked shape refused it (0 rows). After `FOR UPDATE` is granted, the
     * UPDATE is a new statement with a new snapshot, and it sees it — the
     * same order the three locked doors keep (`refuseIfAmendedSinceInTx`
     * right after the lock). The task close and every ping stay after the
     * commit, on the pool (#714).
     */
    rows = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM calc_requests WHERE id = ${id}::uuid FOR UPDATE`);
      return tx
        .update(calcRequests)
        .set(set)
        .where(and(eq(calcRequests.id, id), openRequests, unamended))
        .returning(returning);
    });
  }
  const row = rows[0];
  if (!row) return null;
  // A request nobody took has no task, and `eq(tasks.id, null)` would match
  // nothing anyway — the branch says so out loud.
  if (row.taskId) {
    await db
      .update(tasks)
      .set({
        status: 'done',
        doneAt: now,
        doneBy: patch.actorId,
        result: patch.via === 'returned' ? 'Qaytarildi' : 'Hisoblandi',
        updatedAt: now,
      })
      .where(and(eq(tasks.id, row.taskId), eq(tasks.status, 'open')));
    // The job's Telegram copies stop offering a button for a task that is no
    // longer open — after the write, never inside a transaction (#714). A
    // hand-back is not «✅ Bajarildi»: the task's own result reads
    // «Qaytarildi», and nothing was calculated (review integration-5).
    retireTaskCopiesSoon({ taskIds: [row.taskId], outcome: patch.via === 'returned' ? 'cancelled' : 'done' });
  }
  // ONE line for the four doors that end a request (Готово, hand-back,
  // «lines», a task close): when the request is a CORRECTION, its parent's
  // channel post changes what it says, and the drain's reconcile derives how
  // (his F; #531 — a guard on one door leaves the others open).
  kickPriceChannel();
  return row;
}

/** Hand it back: the information is not enough to price the job. */
export async function returnCalcRequest(
  id: string,
  reason: string,
  ctx: AuditContext,
): Promise<void> {
  if (!ctx.actorId) throw new CalcError('unauthenticated');
  const trimmed = reason.trim();
  if (trimmed.length < 3) throw new CalcError('reason_required');
  // By CODE POINTS, as `finishCalcRequest` cuts its notes: `slice` can halve
  // an emoji into a lone surrogate, which jsonb refuses — the request is
  // already closed by then, so the refusal would cost the seller every
  // message below.
  const why = clipText(trimmed, 500);
  const row = await endRequest(id, {
    via: 'returned',
    actorId: ctx.actorId,
    returnReason: why,
  });
  if (!row) throw new CalcError('already_closed');
  // Caught (review P2-3): the request is CLOSED, so a throw here undoes
  // nothing and only costs the seller «↩️ qaytarildi» and the «↩️ Ma'lumot
  // to'ldiring» task — a second press then reads `already_closed` and nobody
  // re-sends either (the seal's same rule, and `finishCalcRequest`'s order).
  await writeAudit(db, ctx, {
    entityType: row.entityType,
    entityId: row.entityId,
    action: 'update',
    after: { calcReturned: id, reason: why },
  }).catch((err) => logger.error({ err, id }, '[calc] return audit not written'));
  await import('./request-head')
    .then(({ sendCalcPing }) =>
      sendCalcPing({
        requestId: id,
        ping: { type: 'CalcReturned', reason: why },
        requestedBy: row.requestedBy,
        exceptUserId: ctx.actorId,
      }),
    )
    .catch((err) => logger.error({ err, id }, '[calc] returned notify failed'));

  /**
   * …and the work lands back on the SELLER's day (owner's item 5, question
   * 5.1 — my recommendation (a), built and stated, because the alternative is
   * a job that exists on nobody's screen).
   *
   * Handing a calculation back closes the VED's task, which is right: it is
   * not their work any more. But nothing opened in its place, so a request
   * waiting on «tovar nomi yetarli emas» sat in the queue with the only
   * record of it a Telegram message somebody scrolls past. The task carries
   * the reason, points at the same card, and is due TOMORROW — a request
   * already waiting has no honest deadline left today.
   *
   * Never fatal: the hand-back itself is committed and audited above, and a
   * failure here must not undo the VED's decision (`requestCalc`'s own rule).
   */
  try {
    const due = new Date();
    due.setUTCDate(due.getUTCDate() + 1);
    due.setUTCHours(23, 59, 59, 999);
    // The label's own catch, as the take's (review P2-4): a title that could
    // not be read must not cost the seller the task.
    const label = await requestLabel(row.entityType, row.entityId).catch((err: unknown) => {
      logger.error({ err, id }, '[calc] return label not read');
      return '—';
    });
    const task = await createTask(
      {
        title: `↩️ Ma'lumot to'ldiring: ${label}`,
        note: why,
        typeId: null,
        assigneeId: row.requestedBy,
        // A DATE and not an instant: `parseDue` treats only a bare
        // `YYYY-MM-DD` as all-day, so a full ISO string became a TIMED
        // deadline at 23:59:59.999Z — which the task list renders on the
        // reader's own calendar, i.e. «21-sentabr 04:59» in Tashkent for a
        // task due tomorrow. The digest slices the date and printed the right
        // day, so the screen and the Telegram message disagreed about one
        // task. The calc clock's own `toISOString()` calls (30-120 minutes)
        // are correctly timed and stay as they are.
        dueAt: due.toISOString().slice(0, 10),
        priority: 1,
        entityType: row.entityType,
        entityId: row.entityId,
        repeatUnit: null,
        repeatEvery: 1,
      },
      ctx,
      // The seller's own to-do from the VED's reason — not a hand-given task
      // the VED tracks in «📤 Men bergan», and not bound to the calc clock.
      { origin: 'calc_return' },
    );
    // …and which request it is for (0149, fix pass 4): the AI seller's hand-back loop closes THIS task, never another
    // job's on the same card. Its own catch — a task with no row is no loop, and the machine never closes it.
    await bindReturnTask(task.id, id).catch((err: unknown) => logger.error({ err, id, taskId: task.id }, '[calc] return task not bound'));
  } catch (err) {
    logger.error({ err, id }, '[calc] return task creation failed');
  }
  // The AI sotuvchi hears it LAST (review regression-3): the seller's task
  // above is the VED's own work and must not wait behind the agent's.
  // Best-effort and queued, never a model run under the VED's button.
  await (await import('../agent/calc-loop')).announceAgentCalcSafe(id, 'returned', { reason: why });
}

/**
 * The ↩️ task's request (0149 `calc_return_tasks`, fix pass 4) — written beside the task, one migration behind nothing
 * (no table: no task is bound, and the loop takes none).
 */
async function bindReturnTask(taskId: string, requestId: string): Promise<void> {
  const { agentFullP2Ready } = await import('../agent/config');
  if (!(await agentFullP2Ready())) return;
  await db.insert(calcReturnTasks).values({ taskId, requestId }).onConflictDoNothing();
}

/**
 * The «↩️ Ma'lumot to'ldiring» task a hand-back opened for ONE returned request, closed by the one who fills the
 * information in (SPEC-P2-v2 §1.5: the AI seller's resubmission lands on the returned request's card and closes its
 * task with «AI ma'lumotni to'ldirib qayta yubordi»). The task's request (`calc_return_tasks`, fix pass 4) says which —
 * a card may hold another job's ↩️ task, whose question nobody answered; and its origin (`calc_return`), card and
 * assignee must agree — never a title. A compare-and-set on 'open', audited under the person the task was for, its
 * Telegram copies retired after the write. Pooled, never inside a transaction (#714). Returns how many it closed.
 */
export async function closeReturnTasks(input: {
  requestId: string;
  entityType: string;
  entityId: string;
  holderId: string;
  result: string;
}): Promise<number> {
  const { agentFullP2Ready } = await import('../agent/config');
  if (!(await agentFullP2Ready())) return 0;
  const now = new Date();
  const closed = await db
    .update(tasks)
    .set({ status: 'done', doneAt: now, doneBy: input.holderId, result: input.result, updatedAt: now })
    .where(
      and(
        inArray(tasks.id, db.select({ id: calcReturnTasks.taskId }).from(calcReturnTasks).where(eq(calcReturnTasks.requestId, input.requestId))),
        eq(tasks.origin, 'calc_return'),
        eq(tasks.entityType, input.entityType),
        eq(tasks.entityId, input.entityId),
        eq(tasks.assigneeId, input.holderId),
        eq(tasks.status, 'open'),
      ),
    )
    .returning({ id: tasks.id });
  for (const t of closed) {
    await writeAudit(db, { actorId: input.holderId }, {
      entityType: 'task',
      entityId: t.id,
      action: 'status_change',
      before: { status: 'open' },
      after: { status: 'done', result: input.result },
    });
  }
  if (closed.length > 0) retireTaskCopiesSoon({ taskIds: closed.map((t) => t.id), outcome: 'done' });
  return closed.length;
}

/** The currencies the fold offers — the answer is typed as the VED read it. */
const ANSWER_CURRENCIES = new Set(['USD', 'UZS', 'CNY']);

/** The column is numeric(14,2): a figure with more integer digits is a 22003. */
const ANSWER_AMOUNT_MAX = 1e12;

/**
 * Done — with the figure the seller is waiting for, and the VED's own note on
 * how it was reached (the owner's 9a).
 *
 * The amount arrives as TEXT and is read HERE (review ved-correctness-13,
 * tests-completeness-2). The fold used to parse it in the browser and post
 * `number | null`, so an empty box and «1200$» both arrived as null — and the
 * job CLOSED with no price and no error, a live defect. Only a server that
 * sees the typing can tell «nothing written» from «written, unreadable».
 *
 * The refusal ORDER is part of the rule (review §13, tests-completeness-1):
 * a closed job says so first; a job that could be SEALED says «Muhrlang»
 * before anything is asked of the amount — the fold on a sealable job must
 * not read «summa majburiy»; then the amount; then the note.
 *
 * The internal note never leaves the calc side: it is written to its own
 * column, audited under the REQUEST (`entity_type = 'calc_request'`, a row no
 * seller's History tab reads), and is absent from the card's audit row, the
 * seller's Telegram and every offer surface — a fence test reads those
 * expressions for it.
 */
export async function finishCalcRequest(
  id: string,
  answer: {
    amountText: string;
    currency?: string | null;
    note?: string | null;
    internalNote: string;
  },
  ctx: AuditContext,
  /**
   * The revision the VED's SCREEN was drawn at (docs/SAKKIZ-R3.md §10A, P6).
   * REQUIRED, never optional — an optional one fails open (#790).
   */
  sawRev: number,
): Promise<void> {
  if (!ctx.actorId) throw new CalcError('unauthenticated');
  const current = await db.query.calcRequests.findFirst({
    where: eq(calcRequests.id, id),
    columns: { id: true, completedAt: true },
  });
  if (!current) throw new CalcError('not_found');
  if (current.completedAt) throw new CalcError('already_closed');
  // Round 112: a job the VED could SEAL is not closed with a typed number. The
  // typed answer is phase A's fallback for a workspace that cannot price
  // (#775); on one that can, it was a way past the seal — no version on the
  // card, no lock, no floor for the upsale, no discount notice, nothing for
  // E1 to measure. Same predicate as the seal and its button (#513). Dynamic
  // import: workspace.ts imports this file's CalcError. `loadWorkspace` runs
  // on the pool and `endRequest` opens no transaction, so #714 is untouched.
  const { loadWorkspace, canSeal } = await import('./workspace');
  const workspace = await loadWorkspace(id);
  if (workspace && canSeal(workspace)) throw new CalcError('seal_instead');

  /**
   * «1 000» IS NOT A NUMBER (audit A3), and «1200$» is not one either.
   *
   * `parseTypedMoney` reads the office's typing (spaces, NBSP, «1,5»,
   * «1,000») and answers null for anything else — never NaN travelling on as
   * a figure. Three refusals, three sentences: nothing written, written but
   * unreadable, and not a price at all (0 or below — 0093's CHECK would
   * refuse it as a 23514 white page).
   */
  const typed = (answer.amountText ?? '').trim();
  if (!typed) throw new CalcError('answer_amount_required');
  const parsed = parseTypedMoney(typed);
  if (parsed === null) throw new CalcError('answer_amount_unreadable');
  // Guard the STORED value, not the typed one (#918, review ved-money-3): the
  // column is numeric(14,2), so «0,004» passes `> 0` in JS and lands as 0.00
  // — 0093's CHECK then refuses it as a raw 23514 white page — and the
  // seller's push and the audit would carry 1200.456 while 1200.46 is stored.
  // Rounded once here, this one figure is what every write below carries.
  const amount = Math.round(parsed * 100) / 100;
  if (!(amount > 0)) throw new CalcError('answer_positive');
  if (amount >= ANSWER_AMOUNT_MAX) throw new CalcError('amount_range');
  // By CODE POINTS (review ved-money-4, Round C's clipText): `slice` can cut
  // an emoji's surrogate pair in half, and the request's audit row carries
  // this text in jsonb, which refuses the lone half (22P02) — after the job
  // is already closed.
  const internalNote = clipText((answer.internalNote ?? '').trim(), 2000);
  if (!internalNote) throw new CalcError('internal_note_required');
  const currency = (answer.currency ?? '').trim().toUpperCase() || 'USD';
  if (!ANSWER_CURRENCIES.has(currency)) throw new CalcError('validation');
  const sellerNote = clipText(answer.note?.trim() ?? '', 2000) || null;

  const row = await endRequest(id, {
    via: 'task',
    actorId: ctx.actorId,
    answerAmount: amount,
    answerCurrency: currency,
    answerNote: sellerNote,
    answerInternalNote: internalNote,
    // P6 (docs/SAKKIZ-R3.md §10A): «Готово» is the only close on exactly the
    // jobs 2.8 b asks a count for (no customs total, so no seal), and the
    // answer becomes the upsale floor, the card's lock, the channel's post
    // and the CalcDone push. A check up here would race exactly the addition
    // it exists for; the close itself carries it.
    notAmendedSince: sawRev,
  });
  if (!row) {
    // Zero rows is two different facts, and the VED must read the right one.
    const stood = await db.query.calcRequests.findFirst({
      where: eq(calcRequests.id, id),
      columns: { completedAt: true },
    });
    if (!stood || stood.completedAt) throw new CalcError('already_closed');
    throw new CalcError('amended_since');
  }
  // The price channel's claim (his F6 a: «Готово» answers too) — right after
  // the job closed, before anything that can throw; its own catch, and the
  // drain's net picks up a row this misses.
  await queuePriceChannelPost({ kind: 'answer', requestId: id }).catch((err) =>
    logger.error({ err, id }, '[price-channel] not queued'),
  );
  // The seller's push goes BEFORE the bookkeeping (review ved-money-4): the
  // job is already closed with its price, so an audit write that throws
  // below must not also swallow the one message that tells the seller — a
  // second press reads «already closed» and nobody would ever send it. Its
  // facts are read inside a sender that cannot throw (R12): the label read
  // that used to stand here, uncaught, was exactly such a throw.
  await import('./request-head')
    .then(({ sendCalcPing }) =>
      sendCalcPing({
        requestId: id,
        requestedBy: row.requestedBy,
        ping: { type: 'CalcDone', amount, currency, sellerNote },
        exceptUserId: ctx.actorId,
      }),
    )
    .catch((err) => logger.error({ err, id }, '[calc] done notify failed'));
  // The AI sotuvchi's own «javob keldi» (0138, regression-5): its own type, no
  // exceptUserId — a no-op unless the agent sent this job. Never throws.
  await (await import('../agent/calc-loop')).announceAgentCalcSafe(id, 'done', { amountText: `${amount} ${currency}` });
  // The CARD's row: the seller reads the card's History tab, so this one
  // carries the figure and nothing of the VED's reasoning.
  await writeAudit(db, ctx, {
    entityType: row.entityType,
    entityId: row.entityId,
    action: 'update',
    after: { calcDone: id, amount },
  });
  // The REQUEST's own row: where the internal note is on the record.
  await writeAudit(db, ctx, {
    entityType: 'calc_request',
    entityId: id,
    action: 'update',
    after: { calcDone: id, amount, currency, calcInternalNote: internalNote },
  });
}

/**
 * The honest end of a DEAL's clock: the calculation was SAVED.
 *
 * Called from `saveLines` AFTER its transaction — a hook inside it would ask
 * the pool for a second connection while one is held, which is what freezes
 * every screen in the app. Guarded on a non-empty save: wiping a deal's lines
 * is not a calculation.
 */
export async function completeCalcForDeal(dealId: string, actorId: string): Promise<void> {
  /**
   * A QUEUE JOB IS NOT ENDED BY THE SELLER'S «POZITSIYALAR» (docs/VED-TARIX.md
   * §8, review ved-correctness-9 — the fourth door).
   *
   * Every request that carries a SECTION came in through the VED queue
   * (0085's job), and the owner's 9a makes its ending a PRICE with an
   * internal note — or a seal, or a hand-back. A seller saving the deal's
   * lines closed such a job with no price and no note, exactly as the three
   * task ✅ doors did, and #531 says a guard on one door leaves the others
   * open. So the 'lines' ending is kept only for a request with no section —
   * the phase-A/round-28 shape it was written for, where the lines WERE the
   * calculation. Stated: such an old row, closed this way, reads «Narxsiz
   * yopildi (pozitsiyalar)» on the closed page.
   *
   * In the QUERY, not after it: a deal carrying an old sectionless request
   * beside a newer queue job still has the old one ended by its lines, and
   * the queue job is not even looked at.
   */
  const open = await db.query.calcRequests.findFirst({
    where: and(
      eq(calcRequests.entityType, 'deal'),
      eq(calcRequests.entityId, dealId),
      openRequests,
      isNull(calcRequests.section),
    ),
    orderBy: asc(calcRequests.requestedAt),
  });
  if (!open) return;
  /**
   * A WORKSPACE IS NOT CLOSED BY SOMEBODY ELSE'S SAVE (audit A14).
   *
   * Phase A's «the calculation was SAVED» ending is from the world where a
   * calculation WAS the deal's goods table: the VED typed the lines, and
   * saving them was the answer. VED 2.0 moved the work into a workspace of
   * groups, rates, bazas and ✅s — and this hook still fired, so a SELLER
   * saving «Позиции» on the card silently closed the VED's half-finished job
   * with no price, no seal and no notification, and every later save by the
   * VED was refused `already_closed` with no way back.
   *
   * A request the VED has touched has groups, or a moved rev clock, or both.
   * Untouched ones keep the old ending, which is still right for the request
   * that has no workspace at all.
   */
  if (open.rev > 0) {
    logger.info(
      { requestId: open.id, dealId },
      '[calc] lines saved on a deal whose calculation is being worked — left open',
    );
    return;
  }
  const [group] = await db
    .select({ id: calcGroups.id })
    .from(calcGroups)
    .where(eq(calcGroups.requestId, open.id))
    .limit(1);
  if (group) {
    logger.info(
      { requestId: open.id, dealId },
      '[calc] lines saved on a deal whose calculation has groups — left open',
    );
    return;
  }
  await endRequest(open.id, { via: 'lines', actorId });
}

/** The clock's other end: the task itself was closed by hand. */
export async function completeCalcForTask(taskId: string, actorId: string): Promise<void> {
  const open = await db.query.calcRequests.findFirst({
    where: and(eq(calcRequests.taskId, taskId), openRequests),
  });
  if (!open) return;
  await endRequest(open.id, { via: 'task', actorId });
}

/**
 * A cancelled task must not park its request for ever: the request goes back
 * to the queue, which is the honest state — the work still needs doing and
 * nobody is holding it.
 */
export async function releaseCalcForTask(taskId: string, actorId: string): Promise<void> {
  const open = await db.query.calcRequests.findFirst({
    where: and(eq(calcRequests.taskId, taskId), openRequests),
  });
  if (!open) return;
  await db
    .update(calcRequests)
    .set({ assigneeId: null, taskId: null, takenAt: null, updatedAt: new Date() })
    .where(eq(calcRequests.id, open.id));
  logger.info({ requestId: open.id, actorId }, '[calc] request released by task cancel');
}

/**
 * A won lead's jobs follow their SALE onto its deal (his Q5 a, 2026-10-27 —
 * «har so'rovga yangi bitim»; docs/UCH-BAND.md §7). `winLead` decides which
 * request goes to which deal (`calc/win-split.ts`) and calls this inside the
 * transaction that writes those deals, so the jobs and their deals commit as
 * one fact.
 *
 * EVERY request moves, never only the open ones. It once filtered
 * `openRequests` while a closed request was only history — but a SEALED
 * request is closed and carries a PRICE, and `currentSealFor` finds a version
 * by the card its request points at, so leaving sealed ones on the lead handed
 * the new deal the number with none of the lock, at exactly the moment a quote
 * becomes the invoice (#778). The won lead keeps its own copy as history; the
 * deal is the live record, and it is the one that must stay locked.
 *
 * …and the OFFERS, which carry their own copy of the card. `recordOffer`
 * denormalises entity_type/entity_id onto `calc_offers` so a card can read its
 * own offers in one indexed query, and moving the request alone left
 * `offersFor('deal', …)` EMPTY — what the seller promised the customer
 * vanished from the only card that still exists (#789, measured, not argued).
 * An offer moves with the job it is ANCHORED to — the request itself (a
 * Готово answer) or one of its versions (a seal) — because with several deals
 * there is no longer one place «every offer of the lead» could go.
 */
export async function rekeyLeadCalcJobsTx(
  tx: Tx,
  leadId: string,
  routes: readonly { dealId: string; requestIds: readonly string[] }[],
): Promise<number> {
  let moved = 0;
  for (const { dealId, requestIds } of routes) {
    if (requestIds.length === 0) continue;
    const ids = sql.join(
      requestIds.map((rid) => sql`${rid}::uuid`),
      sql`, `,
    );
    const rows = await tx
      .update(calcRequests)
      .set({ entityType: 'deal', entityId: dealId, updatedAt: new Date() })
      .where(
        and(
          eq(calcRequests.entityType, 'lead'),
          eq(calcRequests.entityId, leadId),
          inArray(calcRequests.id, [...requestIds]),
        ),
      )
      .returning({ id: calcRequests.id });
    moved += rows.length;
    await tx
      .update(calcOffers)
      .set({ entityType: 'deal', entityId: dealId })
      .where(
        and(
          eq(calcOffers.entityType, 'lead'),
          eq(calcOffers.entityId, leadId),
          sql`(${calcOffers.requestId} IN (${ids})
               OR ${calcOffers.versionId} IN (SELECT v.id FROM calc_versions v WHERE v.request_id IN (${ids})))`,
        ),
      );
  }
  return moved;
}

/**
 * Every job of a lead onto ONE deal, in a transaction of its own — the
 * shorthand a test uses to put a lead's calculations on a deal. Production
 * never calls it: a won lead splits its jobs by sale (`winLead`).
 */
export async function rekeyLeadCalcRequests(leadId: string, dealId: string): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: calcRequests.id })
      .from(calcRequests)
      .where(and(eq(calcRequests.entityType, 'lead'), eq(calcRequests.entityId, leadId)));
    return rekeyLeadCalcJobsTx(tx, leadId, [{ dealId, requestIds: rows.map((row) => row.id) }]);
  });
}

export async function requestLabel(entityType: string, entityId: string): Promise<string> {
  if (entityType === 'deal') {
    const deal = await db.query.deals.findFirst({ where: eq(deals.id, entityId) });
    return deal?.code ?? '—';
  }
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, entityId) });
  return lead?.name ?? '—';
}

/**
 * Tell people a calculation is late — once per request, the moment the sweep
 * first sees it.
 *
 * The claim IS the UPDATE (0082's lesson, three rounds old): a sweep that
 * selects, sends and only then stamps delivers everything twice the day two
 * drains overlap. Everything after the claim is bookkeeping over a set that
 * is already ours.
 */
export async function notifyOverdueCalcs(now = new Date()): Promise<number> {
  const late = (await db
    .update(calcRequests)
    .set({ overdueNotifiedAt: now })
    .where(
      and(
        openRequests,
        lt(calcRequests.dueAt, now),
        isNull(calcRequests.overdueNotifiedAt),
      ),
    )
    .returning({
      id: calcRequests.id,
      entityType: calcRequests.entityType,
      entityId: calcRequests.entityId,
      requestedBy: calcRequests.requestedBy,
      assigneeId: calcRequests.assigneeId,
      itemCount: calcRequests.itemCount,
      dueAt: calcRequests.dueAt,
    })) as {
    id: string;
    entityType: string;
    entityId: string;
    requestedBy: string;
    assigneeId: string | null;
    itemCount: number;
    dueAt: Date;
  }[];
  if (late.length === 0) return 0;

  // Loop-invariant work, hoisted: the same answer on the first row and the
  // hundredth (#432 — count round trips, do not time them).
  const owners = await usersWithRoles(['super_admin']);
  const vedIds = late.some((row) => !row.assigneeId) ? await usersWithPermission('ved.docs') : [];
  const dealIds = late.filter((r) => r.entityType === 'deal').map((r) => r.entityId);
  const leadIds = late.filter((r) => r.entityType === 'lead').map((r) => r.entityId);
  const dealNames = dealIds.length
    ? new Map(
        (
          await db
            .select({ id: deals.id, code: deals.code })
            .from(deals)
            .where(inArray(deals.id, dealIds))
        ).map((r) => [r.id, r.code]),
      )
    : new Map<string, string>();
  const leadNames = leadIds.length
    ? new Map(
        (
          await db
            .select({ id: leads.id, name: leads.name })
            .from(leads)
            .where(inArray(leads.id, leadIds))
        ).map((r) => [r.id, r.name]),
      )
    : new Map<string, string>();

  let sent = 0;
  for (const row of late) {
    const minutesLate = Math.max(1, Math.round((now.getTime() - row.dueAt.getTime()) / 60_000));
    const label =
      (row.entityType === 'deal' ? dealNames.get(row.entityId) : leadNames.get(row.entityId)) ??
      '—';
    // An untaken late request is a TEAM failure, so it reaches the people who
    // could take it. A taken one does not: that person's own task is already
    // red on their day screen.
    const to = [...new Set([row.requestedBy, ...owners, ...(row.assigneeId ? [] : vedIds)])];
    await notifyStaffTelegram({
      userIds: to,
      type: 'CalcOverdue',
      text:
        `🔴 Hisoblash kechikdi: ${label} (${row.itemCount})\n` +
        (row.assigneeId ? `👤 ${await userName(row.assigneeId)}\n` : `⚠️ Hech kim olmagan\n`) +
        `⏱ ${minutesLate} daqiqa kechikdi`,
      exceptUserId: row.assigneeId,
    }).catch((err) => logger.error({ err, requestId: row.id }, '[calc] overdue notify failed'));
    sent += 1;
  }
  return sent;
}

export interface CalcQueueRow {
  id: string;
  entityType: string;
  entityId: string;
  label: string;
  section: string | null;
  fromCity: string | null;
  toCity: string | null;
  weightKg: number | null;
  volumeM3: number | null;
  itemCount: number;
  requestedAt: Date;
  dueAt: Date;
  requesterName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  /** The lead's owner — what `calcCardHref` asks `mayOpenLead` with. */
  leadOwnerId: string | null;
  missing: string[];
  /** Which lines still owe which figure, by the BOOK's law (judge TT-5). */
  lineNeeds: LineNeed[];
  late: boolean;
}

/**
 * The open queue, oldest first.
 *
 * Every join onto a person is a LEFT join: a request nobody has taken is
 * exactly the row this screen exists for, and an inner join would drop it.
 */
export async function calcQueue(now = new Date()): Promise<CalcQueueRow[]> {
  const rows = await db.execute<{
    id: string;
    entity_type: string;
    entity_id: string;
    section: string | null;
    from_city: string | null;
    to_city: string | null;
    weight_kg: string | null;
    volume_m3: string | null;
    item_count: number;
    requested_at: string;
    due_at: string;
    requester_name: string | null;
    assignee_id: string | null;
    assignee_name: string | null;
    label: string | null;
    lead_owner_id: string | null;
  }>(sql`
    SELECT r.id, r.entity_type, r.entity_id, r.section, r.from_city, r.to_city,
           r.weight_kg, r.volume_m3, r.item_count, r.requested_at, r.due_at,
           requester.full_name AS requester_name,
           r.assignee_id, assignee.full_name AS assignee_name,
           coalesce(d.code, l.name) AS label,
           l.owner_id::text AS lead_owner_id
    FROM calc_requests r
    -- Every join onto a person is LEFT: a request nobody has taken is
    -- exactly the row this screen exists for, and an inner join drops it.
    LEFT JOIN users requester ON requester.id = r.requested_by
    LEFT JOIN users assignee ON assignee.id = r.assignee_id
    LEFT JOIN deals d ON r.entity_type = 'deal' AND d.id = r.entity_id
    LEFT JOIN leads l ON r.entity_type = 'lead' AND l.id = r.entity_id
    WHERE r.completed_at IS NULL
    -- Unclaimed first, then oldest: ordered in SQL, never over the array.
    ORDER BY (r.assignee_id IS NOT NULL), r.requested_at ASC
    LIMIT 200
  `);
  const ids = rows.map((row) => row.id);
  const goods = await goodsByRequest(ids);
  // ONE book read for the whole queue (#432), on the pool (#714).
  const laws = await bookLawsFor([...goods.values()].flat().map((g) => g.tnvedCode));
  return rows.map((row) => {
    const facts: CalcFacts = {
      fromCity: row.from_city,
      toCity: row.to_city,
      weightKg: toNum(row.weight_kg),
      volumeM3: toNum(row.volume_m3),
      goods: goods.get(row.id) ?? [],
    };
    return {
      id: row.id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      label: row.label ?? '—',
      section: row.section,
      fromCity: row.from_city,
      toCity: row.to_city,
      weightKg: toNum(row.weight_kg),
      volumeM3: toNum(row.volume_m3),
      itemCount: Number(row.item_count),
      // A raw `db.execute` hands timestamps over as STRINGS — the typed query
      // builder is what returns Dates — so every one is coerced here rather
      // than crashing the first time somebody asks whether it is late.
      requestedAt: new Date(row.requested_at),
      dueAt: new Date(row.due_at),
      requesterName: row.requester_name ?? '—',
      assigneeId: row.assignee_id,
      assigneeName: row.assignee_name,
      leadOwnerId: row.lead_owner_id,
      missing: missingFor(row.section, facts, laws),
      lineNeeds: lineNeedsFor(row.section, facts, laws),
      late: new Date(row.due_at).getTime() < now.getTime(),
    };
  });
}

/**
 * The two numbers the VED home shows, over the SAME fragment the queue reads
 * — a home that advertises a count the screen does not show is worse than a
 * home with no count (#513).
 */
export async function calcQueueCounts(
  now = new Date(),
): Promise<{ open: number; late: number }> {
  const [row] = await db
    .select({
      open: sql<number>`count(*)::int`,
      late: sql<number>`count(*) FILTER (WHERE ${calcRequests.dueAt} < ${now.toISOString()}::timestamptz)::int`,
    })
    .from(calcRequests)
    .where(openRequests);
  return { open: Number(row?.open ?? 0), late: Number(row?.late ?? 0) };
}

/**
 * How a calculation job ENDED — five ways, not three (review
 * ved-correctness-20): a seal, a Готово answer, a hand-back, and a close with
 * NO price at all, which the table holds in two shapes — the seller's
 * «Позиции» save (`lines`, before this round's fourth-door fix) and a task ✅
 * pressed with no figure (`task` without an amount, before 9a). The old
 * closed page printed «Готово» for both price-less ones.
 */
export type CalcEnding = 'sealed' | 'answered' | 'returned' | 'unpriced_lines' | 'unpriced_task';

export function endingOf(row: {
  completedAt: Date | string | null;
  completedVia: string | null;
  answerAmount: number | string | null;
}): CalcEnding | null {
  if (!row.completedAt) return null;
  if (row.completedVia === 'sealed') return 'sealed';
  if (row.completedVia === 'returned') return 'returned';
  if (isAnswer(row)) return 'answered';
  return row.completedVia === 'lines' ? 'unpriced_lines' : 'unpriced_task';
}

export interface RecentClosedRow {
  id: string;
  entityType: string;
  entityId: string;
  label: string;
  leadOwnerId: string | null;
  section: string | null;
  ending: CalcEnding;
  completedAt: Date;
  completedByName: string | null;
}

/**
 * «Oxirgi yakunlanganlar» on the queue (10a's door back in): the last N
 * closed jobs, every ending, newest first — who, when, how, each a link. A
 * VED who answered a job with Готово had no way back to it before the history
 * learned answers; this is the short way.
 */
export async function recentlyClosed(limit = 20): Promise<RecentClosedRow[]> {
  const rows = await db.execute<{
    id: string;
    entity_type: string;
    entity_id: string;
    label: string | null;
    lead_owner_id: string | null;
    section: string | null;
    completed_at: string;
    completed_via: string | null;
    answer_amount: string | null;
    by_name: string | null;
  }>(sql`
    SELECT r.id::text AS id, r.entity_type, r.entity_id::text AS entity_id,
           coalesce(d.code, l.name) AS label, l.owner_id::text AS lead_owner_id,
           r.section, r.completed_at, r.completed_via, r.answer_amount,
           u.full_name AS by_name
      FROM calc_requests r
      LEFT JOIN users u ON u.id = r.completed_by
      LEFT JOIN deals d ON r.entity_type = 'deal' AND d.id = r.entity_id
      LEFT JOIN leads l ON r.entity_type = 'lead' AND l.id = r.entity_id
     WHERE r.completed_at IS NOT NULL
     ORDER BY r.completed_at DESC
     LIMIT ${limit}
  `);
  return rows.map((row) => {
    // Raw-execute timestamps are TEXT (#923).
    const completedAt = new Date(row.completed_at);
    return {
      id: row.id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      label: row.label ?? '—',
      leadOwnerId: row.lead_owner_id,
      section: row.section,
      ending: endingOf({ completedAt, completedVia: row.completed_via, answerAmount: row.answer_amount })!,
      completedAt,
      completedByName: row.by_name,
    };
  });
}

/**
 * The goods, carrying every fact the CHECKLIST asks about.
 *
 * It projected `{name}` alone, which was harmless while the checklist only
 * asked whether goods existed. The moment it grew per-LINE questions, a
 * name-only projection made both of them unanswerable: quantity and weight
 * read null for every item whatever is stored, so «har bir tovarning soni»
 * and «og'irligi» rendered on every rastamojka request for ever — including
 * one the machine had just priced in full. A warning that fires on
 * everything names nothing (#649), introduced into the one surface this
 * round exists to strengthen.
 *
 * 2026-10-09 (judge TT-5): the code, the volume and the whole measure pair
 * too — the checklist now asks the LAW what each line owes, and a volume or
 * a pair is a figure in its own right. In `seq` order, because a line need is
 * named by its row number.
 */
type GoodsFact = CalcGoodsFact & { seq: number };

const storedGoodsFact = (row: typeof calcRequestItems.$inferSelect): GoodsFact => ({
  seq: row.seq,
  itemId: row.id,
  name: row.name,
  quantity: toNum(row.quantity),
  weightKg: toNum(row.weightKg),
  volumeM3: toNum(row.volumeM3),
  measureUnit: (row.measureUnit as MeasureUnit | null) ?? null,
  measureQty: toNum(row.measureQty),
  tnvedCode: row.tnvedCode,
  bazaBasis: (row.bazaBasis as BazaBasis | null) ?? null,
});

async function goodsByRequest(ids: string[]): Promise<Map<string, GoodsFact[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select()
    .from(calcRequestItems)
    .where(inArray(calcRequestItems.requestId, ids))
    .orderBy(asc(calcRequestItems.requestId), asc(calcRequestItems.seq));
  const out = new Map<string, GoodsFact[]>();
  for (const row of rows) {
    const list = out.get(row.requestId) ?? [];
    list.push(storedGoodsFact(row));
    out.set(row.requestId, list);
  }
  return out;
}

/**
 * What is still missing, in the bot's own vocabulary.
 *
 * The checklist is `missingFields` — the pure function the Telegram intake
 * has used since round 37 — so the screen and the bot ask the card the same
 * question. A row written before 0085 has no section and therefore no
 * checklist: nobody ever said what kind of job it was.
 *
 * The facts are STORED rows: nothing is derived from the shipment total
 * (`lineWeightsStated`) — a row the card form landed without a netto weight
 * has none, and a chip calling it complete would contradict the engine. Nor
 * the other way (`totalsStored`, judge regression-3): a stored `volume_m3`
 * of null is what the freight engine refuses `measure_missing` on, so the
 * chip keeps asking it even when the lines would add up.
 */
export function missingFor(
  section: string | null,
  facts: CalcFacts,
  laws: ReadonlyMap<string, NeedLaw>,
): string[] {
  if (!section) return [];
  return missingFields(section as CalcSection, { ...facts, lineWeightsStated: true, totalsStored: true }, laws);
}

/** The lines behind `missingFor`'s `lineNeed` / `itemMeasure` — same facts. */
export function lineNeedsFor(
  section: string | null,
  facts: CalcFacts,
  laws: ReadonlyMap<string, NeedLaw>,
): LineNeed[] {
  if (!section) return [];
  return lineNeeds(section as CalcSection, { ...facts, lineWeightsStated: true, totalsStored: true }, laws);
}

/**
 * What a landed request still owes, read back from its STORED rows — the
 * seller's form prints it under ✅ (judge UX13: «Yuborildi. VED so‘raydi:
 * 2-qator «Kurtka» — soni (dona)»), so the gap is heard at send time and not
 * when the VED hands the job back. Pool reads only.
 *
 * Over `storedRequestFacts` (docs/SAKKIZ-R3.md §10.2.7), the stored request's
 * ONE reader (#513): a GROUPED row answers to its group's law (judge S9) —
 * the rule `checklistFor`, the VED's chips, the add table and the 2.8 b ask
 * already follow. It read the book only, so after the VED retyped a group's
 * law the form's ✅ and the VED's chips named different figures for one row.
 * The card form calls it right after the landing, before anything is
 * grouped, so that ✅ reads exactly as before.
 */
export async function requestAsks(
  requestId: string,
): Promise<{ missing: string[]; lines: (LineNeed & { seq: number })[] }> {
  const stored = await storedRequestFacts(requestId);
  if (!stored) return { missing: [], lines: [] };
  // Every row carries its law already (group's, else the book's): no map.
  const laws = new Map<string, NeedLaw>();
  const goods = stored.facts.goods ?? [];
  return {
    missing: missingFor(stored.base.section, stored.facts, laws),
    lines: lineNeedsFor(stored.base.section, stored.facts, laws).map((l) => ({ ...l, seq: goods[l.index]!.seq! })),
  };
}

export { isComplete };

/**
 * One stored request as the bot reads it (docs/SAKKIZ-R3.md K14) — the add
 * door's base, its table and its asks all read THIS, so what the seller is
 * shown and what the writer compares are one reading (#513).
 *
 * Built on the stored-request reader above (`storedGoodsFact`, `bookLawsFor`,
 * the regression-3 flags `missingFor` forces), never beside it. Each row
 * carries its law: a grouped row its GROUP's (`groupLawsOf`, exactly as the
 * VED page's checklist reads it), an ungrouped one the book's — so a caller
 * needs no laws map of its own. At most four statements on the pool and
 * never `loadWorkspace` (~15, the bazas over every name, the tariff, fx):
 * the press and the reply door await this on the poller (performance-9).
 * Pool reads only (#714).
 *
 * Null: no such request — or one with no section (written before 0085),
 * which has no checklist and nothing a table could ask.
 */
export async function storedRequestFacts(requestId: string): Promise<{
  base: AmendBase;
  facts: CalcFacts;
  /** The bot door it came in through (0141, §0.3) — null = legacy, today's behaviour. */
  door: IntakeDoor | null;
  rev: number;
  handsoffRev: number | null;
  aiPassRev: number | null;
  aiPassAt: Date | null;
  aiPassJob: string | null;
  requestedBy: string;
  completedAt: Date | null;
  completedVia: string | null;
  returnReason: string | null;
  ending: CalcEnding | null;
} | null> {
  const [[row], itemRows, groupRows] = await Promise.all([
    db
      .select({
        entityType: calcRequests.entityType,
        entityId: calcRequests.entityId,
        section: calcRequests.section,
        fromCity: calcRequests.fromCity,
        toCity: calcRequests.toCity,
        weightKg: calcRequests.weightKg,
        volumeM3: calcRequests.volumeM3,
        rev: calcRequests.rev,
        handsoffRev: calcRequests.handsoffRev,
        aiPassRev: calcRequests.aiPassRev,
        aiPassAt: calcRequests.aiPassAt,
        aiPassJob: calcRequests.aiPassJob,
        requestedBy: calcRequests.requestedBy,
        completedAt: calcRequests.completedAt,
        completedVia: calcRequests.completedVia,
        returnReason: calcRequests.returnReason,
        answerAmount: calcRequests.answerAmount,
        // Through the one reader fragment — NULL, not 42703, one migration behind.
        intakeDoor: intakeDoorSql(calcRequests),
        dealCode: deals.code,
        clientCode: clients.clientCode,
        clientName: clients.name,
        leadName: leads.name,
        leadPhone: leads.phone,
        leadKind: leadStages.kind,
      })
      .from(calcRequests)
      .leftJoin(deals, and(eq(calcRequests.entityType, 'deal'), eq(deals.id, calcRequests.entityId)))
      .leftJoin(clients, eq(clients.id, deals.clientId))
      .leftJoin(leads, and(eq(calcRequests.entityType, 'lead'), eq(leads.id, calcRequests.entityId)))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(eq(calcRequests.id, requestId))
      .limit(1),
    db
      .select()
      .from(calcRequestItems)
      .where(eq(calcRequestItems.requestId, requestId))
      .orderBy(asc(calcRequestItems.seq)),
    db
      .select({
        id: calcGroups.id,
        dutyMode: calcGroups.dutyMode,
        dutyUnit: calcGroups.dutyUnit,
        dutySpecific: calcGroups.dutySpecific,
        dutyFree: calcGroups.dutyFree,
        excisePct: calcGroups.excisePct,
        exciseSpecific: calcGroups.exciseSpecific,
        exciseUnit: calcGroups.exciseUnit,
        confirmedAt: calcGroups.confirmedAt,
      })
      .from(calcGroups)
      .where(eq(calcGroups.requestId, requestId)),
  ]);
  if (!row || !isCalcSection(row.section)) return null;
  // The rows through the checklist's own projection (`storedGoodsFact`), in
  // seq order; the group link beside them, which that projection does not
  // carry.
  const stored = itemRows.map(storedGoodsFact);
  const groupOf = new Map(itemRows.map((i) => [i.id, i.groupId]));
  const groups = groupRows.map((g) => ({
    // Stored NULL reads as 'advalor' — the workspace's own reading.
    dutyMode: (g.dutyMode as DutyMode | null) ?? 'advalor',
    dutyUnit: (g.dutyUnit as DutyUnit | null) ?? null,
    dutySpecific: toNum(g.dutySpecific),
    dutyFree: g.dutyFree,
    excisePct: toNum(g.excisePct),
    exciseSpecific: toNum(g.exciseSpecific),
    exciseUnit: (g.exciseUnit as DutyUnit | null) ?? null,
    items: itemRows.filter((i) => i.groupId === g.id).map((i) => ({ seq: i.seq })),
  }));
  const groupLaw = groupLawsOf(groups);
  const confirmedGroups = new Set(groupRows.filter((g) => g.confirmedAt !== null).map((g) => g.id));
  const bookLaws = await bookLawsFor(stored.filter((g) => !groupLaw.has(g.seq)).map((g) => g.tnvedCode));
  const goods = stored.map((g) => ({
    ...g,
    law: groupLaw.get(g.seq) ?? (g.tnvedCode ? (bookLaws.get(g.tnvedCode) ?? null) : null),
  }));

  const facts: CalcFacts = {
    fromCity: row.fromCity,
    toCity: row.toCity,
    weightKg: toNum(row.weightKg),
    volumeM3: toNum(row.volumeM3),
    goods,
    // R2's regression-3: a stored row's weight is its own and a stored total
    // is what the engine prices — nothing derived (`missingFor`'s flags).
    lineWeightsStated: true,
    totalsStored: true,
  };
  const deal = row.entityType === 'deal';
  const door = parseIntakeDoor(row.intakeDoor);
  const clientLabel = deal
    ? [row.clientCode, row.clientName].filter((v): v is string => !!v?.trim()).join(' ') || null
    : [row.leadName, row.leadPhone].filter((v): v is string => !!v?.trim()).join(' ') || null;
  const base: AmendBase = {
    requestId,
    cardLabel: (deal ? row.dealCode : row.leadName) ?? '—',
    entityType: deal ? 'deal' : 'lead',
    entityId: row.entityId,
    leadOpen: deal ? null : row.leadKind === 'open',
    section: row.section,
    door,
    clientLabel,
    openedRev: row.rev,
    items: goods.map((g, k) => ({
      itemId: g.itemId!,
      seq: g.seq,
      name: g.name,
      note: itemRows[k]?.note ?? null,
      quantity: g.quantity ?? null,
      weightKg: g.weightKg ?? null,
      volumeM3: g.volumeM3 ?? null,
      measureUnit: g.measureUnit ?? null,
      measureQty: g.measureQty ?? null,
      tnvedCode: g.tnvedCode ?? null,
      law: g.law,
      confirmed: confirmedGroups.has(groupOf.get(g.itemId!) ?? ''),
    })),
    weightKg: facts.weightKg ?? null,
    volumeM3: facts.volumeM3 ?? null,
    fromCity: row.fromCity,
    toCity: row.toCity,
  };
  return {
    base,
    facts,
    door,
    rev: row.rev,
    handsoffRev: row.handsoffRev,
    aiPassRev: row.aiPassRev,
    aiPassAt: row.aiPassAt,
    aiPassJob: row.aiPassJob,
    requestedBy: row.requestedBy,
    completedAt: row.completedAt,
    completedVia: row.completedVia,
    returnReason: row.returnReason,
    ending: endingOf(row),
  };
}

export interface CalcRequestDetail extends CalcQueueRow {
  /** The revision clock as this read found it — read BEFORE the rows, so it
   * is never newer than what the page prints from this detail; the «Готово»
   * fold's `sawRev` is the older of it and the workspace's (P6, page.tsx). */
  rev: number;
  noteId: string | null;
  source: string | null;
  completedAt: Date | null;
  completedVia: string | null;
  /** Who ENDED it — the sealer, the answerer, the person who handed it back. */
  completedByName: string | null;
  returnReason: string | null;
  answerAmount: number | null;
  answerCurrency: string | null;
  answerNote: string | null;
  /** The stored rows as the checklist reads them — the page re-asks the
   * GROUP's law for a grouped line (judge S9) over these same facts. */
  goodsFacts: (CalcGoodsFact & { seq: number })[];
  items: {
    seq: number;
    name: string;
    quantity: number | null;
    unit: string | null;
    weightKg: number | null;
    volumeM3: number | null;
    amount: number | null;
    currency: string | null;
    tnvedCode: string | null;
    note: string | null;
  }[];
}

/**
 * The VED page's checklist (judge S9): a GROUPED line answers to its group's
 * law — the one ⚙ may have typed and the one the row's cell border reads —
 * and an ungrouped line to the book. `groupLawBySeq` null (no workspace on
 * screen) keeps the book's reading `calcRequestDetail` already made.
 */
export async function checklistFor(
  detail: Pick<CalcRequestDetail, 'section' | 'fromCity' | 'toCity' | 'weightKg' | 'volumeM3' | 'goodsFacts' | 'missing' | 'lineNeeds'>,
  groupLawBySeq: ReadonlyMap<number, NeedLaw> | null,
): Promise<{ missing: string[]; lines: (LineNeed & { seq: number })[] }> {
  const seqOf = (l: LineNeed) => detail.goodsFacts[l.index]?.seq ?? l.index + 1;
  if (!groupLawBySeq) {
    return { missing: detail.missing, lines: detail.lineNeeds.map((l) => ({ ...l, seq: seqOf(l) })) };
  }
  const goods = detail.goodsFacts.map((g) => (groupLawBySeq.has(g.seq) ? { ...g, law: groupLawBySeq.get(g.seq)! } : g));
  const laws = await bookLawsFor(goods.filter((g) => g.law === undefined).map((g) => g.tnvedCode));
  const facts: CalcFacts = {
    fromCity: detail.fromCity,
    toCity: detail.toCity,
    weightKg: detail.weightKg,
    volumeM3: detail.volumeM3,
    goods,
  };
  return {
    missing: missingFor(detail.section, facts, laws),
    lines: lineNeedsFor(detail.section, facts, laws).map((l) => ({ ...l, seq: seqOf(l) })),
  };
}

/** One request, with its goods — the VED person's whole screen. */
export async function calcRequestDetail(
  id: string,
  now = new Date(),
): Promise<CalcRequestDetail | null> {
  const row = await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, id) });
  if (!row) return null;
  const itemRows = await db
    .select()
    .from(calcRequestItems)
    .where(eq(calcRequestItems.requestId, id))
    .orderBy(asc(calcRequestItems.seq));
  const items = itemRows.map((item) => ({
    seq: item.seq,
    name: item.name,
    quantity: toNum(item.quantity),
    unit: item.unit,
    weightKg: toNum(item.weightKg),
    volumeM3: toNum(item.volumeM3),
    amount: toNum(item.amount),
    currency: item.currency,
    tnvedCode: item.tnvedCode,
    note: item.note,
  }));
  // Every fact the checklist asks about, from the ROWS — see `goodsByRequest`.
  const goodsFacts = itemRows.map(storedGoodsFact);
  const facts: CalcFacts = {
    fromCity: row.fromCity,
    toCity: row.toCity,
    weightKg: toNum(row.weightKg),
    volumeM3: toNum(row.volumeM3),
    goods: goodsFacts,
  };
  const [requester, assignee, completer, lead, laws] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, row.requestedBy), columns: { fullName: true } }),
    row.assigneeId
      ? db.query.users.findFirst({
          where: eq(users.id, row.assigneeId),
          columns: { fullName: true },
        })
      : Promise.resolve(null),
    row.completedBy
      ? db.query.users.findFirst({ where: eq(users.id, row.completedBy), columns: { fullName: true } })
      : Promise.resolve(null),
    row.entityType === 'lead'
      ? db.query.leads.findFirst({ where: eq(leads.id, row.entityId), columns: { ownerId: true } })
      : Promise.resolve(null),
    bookLawsFor(itemRows.map((item) => item.tnvedCode)),
  ]);
  return {
    id: row.id,
    entityType: row.entityType,
    entityId: row.entityId,
    label: await requestLabel(row.entityType, row.entityId),
    section: row.section,
    fromCity: row.fromCity,
    toCity: row.toCity,
    weightKg: toNum(row.weightKg),
    volumeM3: toNum(row.volumeM3),
    itemCount: row.itemCount,
    requestedAt: row.requestedAt,
    dueAt: row.dueAt,
    requesterName: requester?.fullName ?? '—',
    assigneeId: row.assigneeId,
    assigneeName: assignee?.fullName ?? null,
    leadOwnerId: lead?.ownerId ?? null,
    missing: missingFor(row.section, facts, laws),
    lineNeeds: lineNeedsFor(row.section, facts, laws),
    goodsFacts,
    late: !row.completedAt && row.dueAt.getTime() < now.getTime(),
    rev: row.rev,
    noteId: row.noteId,
    source: row.source,
    completedAt: row.completedAt,
    completedVia: row.completedVia,
    completedByName: completer?.fullName ?? null,
    returnReason: row.returnReason,
    answerAmount: toNum(row.answerAmount),
    answerCurrency: row.answerCurrency,
    answerNote: row.answerNote,
    items,
  };
}

/**
 * The VED's INTERNAL note on a Готово answer (9a) — its own reader with a
 * REQUIRED sight, so no surface can fetch it without having asked
 * `mayReadCalcInternalNote` (review access-money-10, tests-completeness-12).
 * Null when the request has none (an old answer, a seal, a hand-back).
 */
export async function calcInternalNoteFor(
  requestId: string,
  _sight: InternalNoteSight,
): Promise<string | null> {
  const [row] = await db
    .select({ note: calcRequests.answerInternalNote })
    .from(calcRequests)
    .where(eq(calcRequests.id, requestId))
    .limit(1);
  return row?.note ?? null;
}

/** The open request(s) on one card — what the seller's panel shows. */
export async function openCalcFor(
  entityType: 'deal' | 'lead',
  entityId: string,
  now = new Date(),
): Promise<CalcQueueRow[]> {
  const rows = await db
    .select({
      id: calcRequests.id,
      section: calcRequests.section,
      itemCount: calcRequests.itemCount,
      requestedAt: calcRequests.requestedAt,
      dueAt: calcRequests.dueAt,
      assigneeId: calcRequests.assigneeId,
      assigneeName: users.fullName,
      fromCity: calcRequests.fromCity,
      toCity: calcRequests.toCity,
      weightKg: calcRequests.weightKg,
      volumeM3: calcRequests.volumeM3,
    })
    .from(calcRequests)
    // LEFT: a request nobody has taken must still appear on the card, or the
    // panel says «no request» and the seller sends the same job twice.
    .leftJoin(users, eq(calcRequests.assigneeId, users.id))
    .where(
      and(
        eq(calcRequests.entityType, entityType),
        eq(calcRequests.entityId, entityId),
        openRequests,
      ),
    )
    .orderBy(asc(calcRequests.requestedAt));
  return rows.map((row) => ({
    id: row.id,
    entityType,
    entityId,
    label: '',
    section: row.section,
    fromCity: row.fromCity,
    toCity: row.toCity,
    weightKg: toNum(row.weightKg),
    volumeM3: toNum(row.volumeM3),
    itemCount: row.itemCount,
    requestedAt: row.requestedAt,
    dueAt: row.dueAt,
    requesterName: '',
    assigneeId: row.assigneeId,
    assigneeName: row.assigneeName,
    leadOwnerId: null,
    missing: [],
    lineNeeds: [],
    late: row.dueAt.getTime() < now.getTime(),
  }));
}

/**
 * The deal's own goods lines — «📋 Qatorlar» — as the seller's form prefills
 * from them (UX17, closing the audit's «deal lines never feed a
 * calculation»). A prefill, never a link: nothing later syncs. Ordered as
 * the deal shows them.
 */
export async function dealLinesForCalc(dealId: string): Promise<
  {
    name: string;
    tnvedCode: string | null;
    quantity: number | null;
    unit: string | null;
    weightKg: number | null;
    volumeM3: number | null;
  }[]
> {
  const rows = await db
    .select({
      name: dealLines.description,
      tnvedCode: dealLines.tnvedCode,
      quantity: dealLines.quantity,
      unit: dealLines.unit,
      weightKg: dealLines.quotedWeightKg,
      volumeM3: dealLines.quotedVolumeM3,
    })
    .from(dealLines)
    .where(eq(dealLines.dealId, dealId))
    .orderBy(asc(dealLines.seq));
  return rows.map((r) => ({
    name: r.name,
    tnvedCode: r.tnvedCode,
    quantity: toNum(r.quantity),
    unit: r.unit,
    weightKg: toNum(r.weightKg),
    volumeM3: toNum(r.volumeM3),
  }));
}

/**
 * The card's newest Готово ANSWER — the seller's «what did we quote?» line.
 *
 * Through THE answer predicate (credit.ts): it took `completed_via = 'task'`
 * alone, so a price-less task close read as «Javob: —» on the card (review
 * tests-completeness-3). An explicit projection, never the row: the internal
 * note lives on the same row and this line is drawn on a SELLER's card, so a
 * `select()` of the whole row would carry it into the render (review
 * access-money-22). The keys are pinned by `calc-internal-note-fence.test.ts`.
 *
 * `childState` is the correction off this answer, if any — the line speaks
 * the chain's own words, because the seller's push said «eski narx endi amal
 * qilmaydi» the moment a recalc was pressed.
 */
export interface LastCalcAnswer {
  requestId: string;
  amount: number;
  currency: string | null;
  note: string | null;
  at: Date;
  byName: string | null;
  childState: ChildState | null;
}

export async function lastCalcAnswerFor(
  entityType: 'deal' | 'lead',
  entityId: string,
): Promise<LastCalcAnswer | null> {
  const rows = await db.execute<{
    id: string;
    answer_amount: string;
    answer_currency: string | null;
    answer_note: string | null;
    completed_at: string;
    by_name: string | null;
    child_state: ChildState | null;
  }>(sql`
    SELECT r.id::text AS id, r.answer_amount, r.answer_currency, r.answer_note, r.completed_at,
           u.full_name AS by_name,
           ${childStateSql(sql.raw('r.id'))} AS child_state
      FROM calc_requests r
      LEFT JOIN users u ON u.id = r.completed_by
     WHERE r.entity_type = ${entityType}
       AND r.entity_id = ${entityId}::uuid
       AND ${isAnswerSql('r')}
     ORDER BY r.completed_at DESC
     LIMIT 1
  `);
  const row = rows[0];
  if (!row) return null;
  return {
    requestId: row.id,
    amount: Number(row.answer_amount),
    currency: row.answer_currency,
    note: row.answer_note,
    // Raw-execute timestamps are TEXT (#923).
    at: new Date(row.completed_at),
    byName: row.by_name,
    childState: row.child_state ?? null,
  };
}

export interface CalcSpeedRow {
  assigneeId: string | null;
  assigneeName: string;
  done: number;
  avgMinutes: number | null;
  onTime: number;
  open: number;
}

/**
 * How fast the answers come, per person — on the CREDIT rule (credit.ts).
 *
 * It credited the HOLDER and counted any ending but a hand-back as «done», so
 * a price-less close was an answer and a job the owner sealed himself was
 * the holder's (measured: «VED Demo» four jobs the owner sealed, #513). Now
 * «done» is a PRICE — a seal for its sealer, a Готово answer for its
 * answerer — at the price moment, and a hand-back, a «lines» ending or a
 * price-less close credits nobody. Only «ochiq» stays per HOLDER: that is
 * what open means.
 */
export async function calcSpeed(since: Date): Promise<CalcSpeedRow[]> {
  const rows = await db.execute<{
    person_id: string | null;
    person_name: string | null;
    done: number;
    avg_minutes: number | null;
    on_time: number;
    open: number;
  }>(sql`
    WITH credits AS (${creditsSql()}),
    done AS (
      SELECT person_id,
             count(*)::int AS n,
             avg(extract(epoch FROM (at - requested_at)) / 60) AS avg_minutes,
             count(*) FILTER (WHERE at <= due_at)::int AS on_time
        FROM credits
       WHERE at >= ${since.toISOString()}::timestamptz
       GROUP BY person_id
    ),
    held AS (
      SELECT assignee_id AS person_id, count(*)::int AS n
        FROM calc_requests
       WHERE completed_at IS NULL
       GROUP BY assignee_id
    )
    -- A FULL join: a person with only open work and a person with only
    -- prices this month are both rows. The unassigned pile (NULL) matches no
    -- credit — a credit always names somebody — and stands alone.
    SELECT coalesce(d.person_id, h.person_id)::text AS person_id,
           u.full_name AS person_name,
           coalesce(d.n, 0)::int AS done,
           d.avg_minutes,
           coalesce(d.on_time, 0)::int AS on_time,
           coalesce(h.n, 0)::int AS open
      FROM done d
      FULL JOIN held h ON h.person_id = d.person_id
      LEFT JOIN users u ON u.id = coalesce(d.person_id, h.person_id)
     ORDER BY coalesce(d.n, 0) DESC, u.full_name
  `);
  return rows.map((row) => ({
    assigneeId: row.person_id,
    assigneeName: row.person_name ?? '—',
    done: Number(row.done),
    avgMinutes: row.avg_minutes === null ? null : Math.round(Number(row.avg_minutes)),
    onTime: Number(row.on_time),
    open: Number(row.open),
  }));
}
