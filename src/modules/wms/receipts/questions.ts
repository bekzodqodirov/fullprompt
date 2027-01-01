import { sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { receiptQuestions } from '../../platform/db/schema';
import { writeAudit } from '../../platform/audit/service';
import { isUuidShaped } from '../../platform/audit/fields';
import { logger } from '../../platform/logger';
import { cardLink } from '../../platform/notifications/links';
import { usersWithRoles } from '../../platform/notifications/service';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { seatUserIds } from '../../platform/settings/agent-seat';
import { calendarDaysBetween, tashkentDay } from '../../platform/time/tashkent';
import { canLogInSql } from '../../platform/users/login';
import { receiptRefileFacts } from '../deals/service';
import { receiptPapers, type ReceiptDocItem } from '../docrules/receipt';
import type { DocKind } from '../docrules/rule';
import { setClientInvoice } from './client-invoice';
import { clientInvoiceReady, clientInvoiceRefsReady } from './client-invoice-ready';
import { invoiceHomeSql } from './client-invoice-sql';
import { CLIENT_INVOICE_TYPE } from './client-invoice-words';
import { clientSideReady } from './client-side-ready';
import { vedsToday } from './client-ved';
import { clientConfirmsReady, lotChecksReady } from './lot-check-ready';
import { clientDisputeSql, lotCheckStateSql, lotClientJoinSql, lotClientOnSql, lotTarkibJoinSql, lotTarkibOnSql } from './lot-check-sql';
import { logists } from './deputy';
import { lotGoodsShownSql } from './lot-name';
import {
  askerOf,
  daysLate,
  SPECIAL_KINDS,
  owedOn,
  unasked,
  vedToday,
  type Owed,
  type Answers,
  type Question,
  type SpecialKind,
  type Turn,
} from './question-rules';
import { questionsReady } from './questions-ready';
import { setTaxRefund } from './tax-refund';
import { mayMarkTaxRefund, TaxRefundError, type TaxRefundActor, type TaxRefundFacts, type TaxRefundRefusal } from './tax-refund-door';
import { isTrackStage, trackAllows } from './tax-refund-track-rules';
import { taxRefundReady, taxRefundTracksReady } from './taxrefund-ready';
import { workReady } from './work-ready';

/**
 * The four questions of a prixod (0180, docs/PRIXOD-TARTIBI.md): who answers,
 * what stands, whose turn it is. The ONE writer of `receipt_questions`.
 *
 * Two answers are other tables' facts and stay theirs: «tax refund: ha» is
 * `setTaxRefund`, «mijoz o'zi rastamojka qiladi» is `setClientInvoice` — their
 * after-papers messages, locks and history come with them. This file stores
 * only what those cannot say.
 */
export type QuestionRefusal = TaxRefundRefusal | 'too_short' | 'reason' | 'not_yet';
export class QuestionError extends Error {
  constructor(public readonly code: QuestionRefusal) {
    super(code);
  }
}

export interface AnswerPatch {
  goods?: string | null;
  customs?: 'ours' | 'client' | null;
  tax?: 'yes' | 'no' | null;
  special?: SpecialKind[] | null;
}

export interface QuestionCtx {
  actor: TaxRefundActor;
  ip?: string | null;
  userAgent?: string | null;
}

/** The admin and the VED send a prixod back; the logist and the sellers do not judge the answers. */
export function maySendBack(actor: TaxRefundActor): boolean {
  return !actor.warehouseScoped && actor.permissions.has('ved.docs');
}

const uuidList = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

async function factsOf(receiptId: string): Promise<TaxRefundFacts> {
  if (!isUuidShaped(receiptId)) throw new QuestionError('not_found');
  if (!(await questionsReady()) || !(await taxRefundReady()) || !(await clientInvoiceReady())) {
    throw new QuestionError('server_behind');
  }
  const read = await receiptRefileFacts(receiptId);
  if (!read) throw new QuestionError('not_found');
  return { ...read.facts, status: read.status, voided: read.voided };
}

/** The door of every answer, asked alone — the client's file is taken or returned through it (client-side.ts). */
export async function assertMayAnswer(receiptId: string, ctx: QuestionCtx): Promise<void> {
  if (!mayMarkTaxRefund(ctx.actor, await factsOf(receiptId))) throw new QuestionError('not_allowed');
}

/**
 * Answers one or more questions, and — with an empty patch — says «tuzatdim»
 * to the VED who sent it back: any write by the asking side takes the return
 * off. The four being answered starts the VED's day.
 */
export async function answerQuestions(receiptId: string, patch: AnswerPatch, ctx: QuestionCtx): Promise<void> {
  const facts = await factsOf(receiptId);
  if (!mayMarkTaxRefund(ctx.actor, facts)) throw new QuestionError('not_allowed');
  const goods = patch.goods === undefined ? undefined : (patch.goods ?? '').trim().slice(0, 2000) || null;
  if (goods && goods.length < 2) throw new QuestionError('too_short');
  const special = patch.special && SPECIAL_KINDS.filter((kind) => patch.special!.includes(kind));

  try {
    if (patch.tax !== undefined) await setTaxRefund(receiptId, patch.tax === 'yes', ctx);
    if (patch.customs !== undefined) await setClientInvoice(receiptId, patch.customs === 'client', ctx);
  } catch (err) {
    if (err instanceof TaxRefundError) throw new QuestionError(err.code);
    throw err;
  }

  const clientSays = await clientSideReady();
  const back = await db.transaction(async (tx) => {
    const [row] = (await tx.execute(sql`
      SELECT status, voided_at IS NOT NULL AS voided, warehouse_id::text AS warehouse_id
        FROM receipts WHERE id = ${receiptId}::uuid FOR NO KEY UPDATE
    `)) as unknown as { status: string; voided: boolean; warehouse_id: string }[];
    if (!row || !mayMarkTaxRefund(ctx.actor, { ...facts, status: row.status, voided: row.voided })) {
      throw new QuestionError('not_allowed');
    }
    // «Pod klyuch» said here outranks a «mijoz o'zi» set on the truck's card, which has no mark for the untick to find.
    if (patch.customs === 'ours') {
      await tx.execute(sql`
        UPDATE receipts SET customs_by_client = NULL WHERE id = ${receiptId}::uuid AND customs_by_client IS TRUE
      `);
    }
    await tx.insert(receiptQuestions).values({ receiptId, updatedBy: ctx.actor.id }).onConflictDoNothing();
    const [was] = await tx.select().from(receiptQuestions).where(sql`${receiptQuestions.receiptId} = ${receiptId}::uuid`);
    const next = {
      goods: goods === undefined ? was!.goods : goods,
      customsOurs: patch.customs === undefined ? was!.customsOurs : patch.customs === 'ours',
      taxNo: patch.tax === undefined ? was!.taxNo : patch.tax === 'no',
      special: special === undefined ? was!.special : special,
    };
    await tx
      .update(receiptQuestions)
      .set({ ...next, returnedAt: null, returnedBy: null, returnReason: null, updatedAt: new Date(), updatedBy: ctx.actor.id })
      .where(sql`${receiptQuestions.receiptId} = ${receiptId}::uuid`);
    await stampComplete(tx, receiptId, ctx.actor.id);
    // A colleague has answered who clears customs: what the client said about it is settled (0183).
    if (patch.customs !== undefined && clientSays) {
      await tx.execute(sql`UPDATE receipt_client_says SET settled_at = now() WHERE receipt_id = ${receiptId}::uuid AND settled_at IS NULL`);
    }

    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const line = (key: string, a: string | null, b: string | null) => {
      if (a !== b) {
        before[key] = a;
        after[key] = b;
      }
    };
    line('askGoods', was!.goods, next.goods);
    line('askCustoms', was!.customsOurs ? 'pod klyuch' : null, next.customsOurs ? 'pod klyuch' : null);
    line('askTax', was!.taxNo ? '✖' : null, next.taxNo ? '✖' : null);
    line('askSpecial', specialMark(was!.special as SpecialKind[] | null), specialMark(next.special as SpecialKind[] | null));
    line('askReturned', was!.returnReason, null);
    if (Object.keys(after).length > 0) {
      await writeAudit(tx, auditCtx(ctx, row.warehouse_id), {
        entityType: 'receipt',
        entityId: receiptId,
        action: 'update',
        before,
        after,
      });
    }
    return was!.returnedBy;
  });

  await ledger(receiptId);
  if (back && back !== ctx.actor.id) {
    await tell(receiptId, [back], ctx.actor.id, (name) => [`✅ ${name}: savolingizga javob yozildi`, 'Endi navbat sizda.']);
  }
}

/** The VED cannot write the tarkib from what was answered: the turn goes back, with the reason. */
export async function sendBack(receiptId: string, reason: string, ctx: QuestionCtx): Promise<void> {
  if (!maySendBack(ctx.actor)) throw new QuestionError('not_allowed');
  const facts = await factsOf(receiptId);
  if (facts.status !== 'confirmed' || facts.voided) throw new QuestionError('not_allowed');
  const why = reason.trim().slice(0, 500);
  if (why.length < 3) throw new QuestionError('reason');
  const [row] = await questionRows({ receiptIds: [receiptId], now: new Date() });
  if (!row) throw new QuestionError('not_found');
  if (row.returned || row.unasked.length > 0) throw new QuestionError('not_yet');
  await db.transaction(async (tx) => {
    await tx.insert(receiptQuestions).values({ receiptId, updatedBy: ctx.actor.id }).onConflictDoNothing();
    const moved = await tx
      .update(receiptQuestions)
      .set({ returnedAt: new Date(), returnedBy: ctx.actor.id, returnReason: why, completedAt: null, completedBy: null })
      .where(sql`${receiptQuestions.receiptId} = ${receiptId}::uuid AND ${receiptQuestions.returnedAt} IS NULL`)
      .returning({ id: receiptQuestions.receiptId });
    if (moved.length === 0) return;
    await writeAudit(tx, auditCtx(ctx, null), {
      entityType: 'receipt',
      entityId: receiptId,
      action: 'update',
      before: { askReturned: null },
      after: { askReturned: why },
    });
  });
  await ledger(receiptId);
  await tell(receiptId, await askersFor(row.askerId), ctx.actor.id, (name) => [
    `↩️ ${name}: VEDga ma’lumot yetmadi`,
    `Sabab: ${why}`,
    'Mijozdan so‘rab, shu yerda yoki prixod kartasida yozing.',
  ], true);
}

/** The day's ledger (0184) hears of a turn that moved — late import: it reads this file. */
const ledger = async (receiptId: string) => (await import('./work-ledger')).syncQuietly(receiptId);

const auditCtx = (ctx: QuestionCtx, warehouseId: string | null) => ({
  actorId: ctx.actor.id,
  ip: ctx.ip ?? null,
  userAgent: ctx.userAgent ?? null,
  warehouseId,
});

const MARKS: Record<SpecialKind, string> = { battery: '🔋', liquid: '💧', powder: '🧂', brand: '®️' };
const specialMark = (kinds: SpecialKind[] | null) =>
  kinds === null ? null : kinds.length === 0 ? '✖' : kinds.map((kind) => MARKS[kind]).join(' ');

/** «All four answered» off the tables themselves — the two facts that live elsewhere included. */
async function stampComplete(tx: Tx, receiptId: string, by: string): Promise<void> {
  await tx.execute(sql`
    UPDATE receipt_questions q
       SET completed_at = CASE WHEN x.done THEN coalesce(q.completed_at, now()) END,
           completed_by = CASE WHEN x.done THEN coalesce(q.completed_by, ${by}::uuid) END
      FROM (SELECT (rq.goods IS NOT NULL OR NOT EXISTS (
                      SELECT 1 FROM receipt_lots l WHERE l.receipt_id = r.id
                         AND NOT EXISTS (SELECT 1 FROM lot_composition_lines g WHERE g.lot_id = l.id)))
               AND rq.special IS NOT NULL
               AND (rq.tax_no OR EXISTS (SELECT 1 FROM receipt_tax_refund t WHERE t.receipt_id = r.id))
               AND (rq.customs_ours OR r.customs_by_client IS TRUE
                    OR EXISTS (SELECT 1 FROM receipt_client_invoice i WHERE i.receipt_id = r.id)) AS done
              FROM receipts r JOIN receipt_questions rq ON rq.receipt_id = r.id
             WHERE r.id = ${receiptId}::uuid) x
     WHERE q.receipt_id = ${receiptId}::uuid
  `);
}

/** Who hears that a question is theirs: the seller, else the malumotchi — and while nobody holds that role, the admins. */
async function askersFor(sellerId: string | null): Promise<string[]> {
  if (sellerId) return [sellerId];
  const clerks = await usersWithRoles(['info_clerk']);
  return clerks.length > 0 ? clerks : usersWithRoles(['super_admin', 'admin']);
}

async function tell(
  receiptId: string,
  userIds: string[],
  exceptUserId: string,
  words: (name: string) => string[],
  ask = false,
): Promise<void> {
  try {
    const [prixod] = (await db.execute(sql`
      SELECT coalesce(c.client_code, r.unclaimed_marking, '?') AS code, r.number
        FROM receipts r LEFT JOIN clients c ON c.id = r.client_id WHERE r.id = ${receiptId}::uuid
    `)) as unknown as { code: string; number: string | null }[];
    const link = cardLink('receipt', receiptId);
    await notifyStaffTelegram({
      userIds,
      exceptUserId,
      type: 'ReceiptQuestions',
      text: [...words(`${prixod?.code ?? '?'} · prixod ${prixod?.number ?? ''}`.trim()), ...(link ? [link] : [])].join('\n'),
      extra: ask ? { receiptId, ask } : { receiptId },
    });
  } catch (err) {
    logger.warn({ err, receiptId }, '[questions] message failed — the answer stands');
  }
}

export interface QuestionRow {
  receiptId: string;
  number: string | null;
  clientId: string | null;
  code: string | null;
  clientName: string | null;
  goodsName: string;
  warehouse: string;
  boxes: number;
  kg: number;
  m3: number;
  receivedAt: Date;
  answers: Answers;
  unasked: Question[];
  returned: { reason: string; by: string | null } | null;
  noTarkib: number;
  noCode: number;
  lots: number;
  /** The papers its codes and the client's words ask for, the worst first. */
  papers: ReceiptDocItem[];
  /** The tax refund's stage, `none` before there is a group; null when it is no refund. */
  refund: string | null;
  owed: Owed[];
  turn: Turn;
  /** The seller who asks; null = the malumotchi. */
  askerId: string | null;
  askerName: string | null;
  /** Today's logists: the stand-in while there is one. */
  logistIds: string[];
  /** Who holds the malumotchi role — alone or beside another job; nobody = the admins' own list (`isClerk`). */
  clerks: string[];
  /** The VED who works it today, and whom the client is tied to when that is somebody else. */
  vedId: string | null;
  vedName: string | null;
  insteadOf: string | null;
  /** Days past the deadline of whoever's turn it is. */
  late: number;
  /** When that turn began. */
  since: Date;
  /** The client was last asked: «so'radim, javob bermadi» (0184). */
  askedAt: Date | null;
}

interface RawRow {
      has_invoice: boolean; refund: string | null;
      receipt_id: string; number: string | null; client_id: string | null; client_code: string | null;
      unclaimed_marking: string | null; client_name: string | null; warehouse: string; received_at: string;
      by_client: boolean; tax_yes: boolean; goods: string | null; customs_ours: boolean; tax_no: boolean;
      special: SpecialKind[] | null; completed_at: string | null; returned_at: string | null; return_reason: string | null;
      returned_by: string | null; lots: number; boxes: number; kg: number; m3: number; goods_name: string;
      no_tarkib: number; no_code: number; manager_id: string | null; manager_name: string | null; manager_sells: boolean;
      tied_to: string | null; client_asked_at: string | null;
}

/**
 * The prixods still in China — on a shelf there, or on a truck between two
 * Chinese warehouses — with whose turn each is; or exactly `receiptIds`,
 * wherever they are (the card). One statement, no per-row read (#432).
 */
export async function questionRows(input: { receiptIds?: readonly string[]; now: Date }, exec: Db | Tx = db): Promise<QuestionRow[]> {
  if (!(await questionsReady()) || !(await taxRefundReady()) || !(await clientInvoiceReady())) return [];
  const ids = input.receiptIds?.filter((id) => isUuidShaped(id));
  if (ids && ids.length === 0) return [];
  const seats = await seatUserIds();
  const tracks = await taxRefundTracksReady();
  const refs = await clientInvoiceRefsReady();
  const asks = await workReady();
  const { team, away } = await vedsToday();
  const here = ids
    ? sql`SELECT r.id AS receipt_id FROM receipts r WHERE r.id IN (${uuidList(ids)})`
    : sql`
      SELECT DISTINCT l.receipt_id
        FROM boxes b
        JOIN receipt_lots l ON l.id = b.lot_id
        LEFT JOIN warehouses w ON w.id = b.current_warehouse_id
        LEFT JOIN batches t ON t.id = b.current_batch_id AND t.status IN ('in_transit', 'arrived')
        LEFT JOIN warehouses d ON d.id = t.dest_warehouse_id
       WHERE b.status NOT IN ('issued', 'lost', 'void')
         AND CASE WHEN t.id IS NOT NULL THEN d.country = 'CN' ELSE w.country = 'CN' END`;
  const rows = (await exec.execute(sql`
    WITH here AS MATERIALIZED (${here}),
    lots AS (
      SELECT l.receipt_id, count(*)::int AS lots, sum(l.box_count)::int AS boxes,
             sum(l.total_weight_kg)::float8 AS kg, sum(l.total_volume_m3)::float8 AS m3,
             (array_agg(${lotGoodsShownSql(sql`l`)} ORDER BY l.seq))[1] AS goods_name,
             (count(*) FILTER (WHERE g.n IS NULL))::int AS no_tarkib,
             (count(*) FILTER (WHERE g.bare > 0))::int AS no_code
        FROM receipt_lots l
        LEFT JOIN LATERAL (
          SELECT count(*) AS n, count(*) FILTER (WHERE x.tnved_code IS NULL) AS bare
            FROM lot_composition_lines x WHERE x.lot_id = l.id HAVING count(*) > 0
        ) g ON true
       WHERE l.receipt_id IN (SELECT receipt_id FROM here)
       GROUP BY l.receipt_id
    )
    SELECT r.id::text AS receipt_id, r.number, r.client_id::text AS client_id, c.client_code, r.unclaimed_marking,
           c.name AS client_name, w.code AS warehouse, r.received_at::text AS received_at,
           r.customs_by_client IS TRUE OR i.receipt_id IS NOT NULL AS by_client,
           EXISTS (SELECT 1 FROM attachments f WHERE f.entity_type = ${CLIENT_INVOICE_TYPE}
                      AND f.entity_id = ${invoiceHomeSql(sql`r.id`, refs)}) AS has_invoice,
           ${tracks ? sql`(SELECT k.stage FROM tax_refund_tracks k WHERE k.receipt_id = r.id)` : sql`NULL::text`} AS refund,
           tr.receipt_id IS NOT NULL AS tax_yes,
           q.goods, coalesce(q.customs_ours, false) AS customs_ours, coalesce(q.tax_no, false) AS tax_no, q.special,
           q.completed_at::text AS completed_at, q.returned_at::text AS returned_at, q.return_reason, rb.full_name AS returned_by,
           l.lots, l.boxes, l.kg, l.m3, l.goods_name, l.no_tarkib, l.no_code,
           m.id::text AS manager_id, m.full_name AS manager_name,
           (m.id IS NOT NULL AND ${canLogInSql('m')} AND NOT EXISTS (
              SELECT 1 FROM user_roles ur JOIN roles ro ON ro.id = ur.role_id
               WHERE ur.user_id = m.id AND ro.code = 'super_admin')) AS manager_sells,
           cv.user_id::text AS tied_to,
           ${asks ? sql`(SELECT aw.client_asked_at::text FROM receipt_ask_waits aw WHERE aw.receipt_id = r.id)` : sql`NULL::text`} AS client_asked_at
      FROM here h
      JOIN receipts r ON r.id = h.receipt_id
      JOIN lots l ON l.receipt_id = r.id
      JOIN warehouses w ON w.id = r.warehouse_id
      LEFT JOIN clients c ON c.id = r.client_id
      LEFT JOIN users m ON m.id = c.sales_manager_id
      LEFT JOIN client_veds cv ON cv.client_id = r.client_id
      LEFT JOIN receipt_questions q ON q.receipt_id = r.id
      LEFT JOIN users rb ON rb.id = q.returned_by
      LEFT JOIN receipt_tax_refund tr ON tr.receipt_id = r.id
      LEFT JOIN receipt_client_invoice i ON i.receipt_id = r.id
     WHERE r.status = 'confirmed' AND r.voided_at IS NULL
     ORDER BY r.received_at, r.number
  `)) as unknown as RawRow[];
  const [first] = (await exec.execute(sql`
    SELECT (value #>> '{}')::timestamptz::text AS at FROM settings WHERE key = 'prixod_questions_since'
  `)) as unknown as { at: string }[];
  const clerks = await clerkNames();
  const start = first ? new Date(first.at).getTime() : 0;
  const names = new Map(
    (
      (await exec.execute(sql`
        SELECT id::text AS id, full_name AS name FROM users WHERE id IN (SELECT user_id FROM client_veds)
      `)) as unknown as { id: string; name: string }[]
    ).map((row) => [row.id, row.name]),
  );
  const goodsRows = (await exec.execute(sql`
    SELECT l.receipt_id::text AS receipt_id, g.tnved_code AS code, g.name
      FROM receipt_lots l JOIN lot_composition_lines g ON g.lot_id = l.id
     WHERE g.tnved_code IS NOT NULL AND l.receipt_id IN (${
       rows.length > 0 ? uuidList([...rows].map((r) => r.receipt_id)) : sql`NULL`
     })
  `)) as unknown as { receipt_id: string; code: string; name: string }[];
  const papers = await receiptPapers(
    [...rows].map((r) => ({
      id: r.receipt_id,
      lines: [...goodsRows].filter((g) => g.receipt_id === r.receipt_id).map(({ code, name }) => ({ code, name })),
      special: r.special,
      clientClears: r.by_client,
    })),
  );
  const objections = await objectionsOn([...rows].map((r) => r.receipt_id), exec);
  const logistIds = await logists(input.now);
  const today = tashkentDay(input.now);
  return [...rows].map((row) => {
    const answers: Answers = {
      goods: row.goods,
      customs: row.by_client ? 'client' : row.customs_ours ? 'ours' : null,
      tax: row.tax_yes ? 'yes' : row.tax_no ? 'no' : null,
      special: row.special,
    };
    const mine = papers.get(row.receipt_id) ?? [];
    const open = mine.filter((item) => item.open);
    const facts = {
      answers,
      returned: row.returned_at !== null,
      lots: row.lots,
      noTarkib: row.no_tarkib,
      noCode: row.no_code,
      openPapers: open.length,
      noInvoice: answers.customs === 'client' && !row.has_invoice,
      objection: objections.has(row.receipt_id),
      refundWaits: tracks && row.tax_yes && !trackAllows(isTrackStage(row.refund) ? row.refund : 'none', 'papers'),
    };
    const owed = owedOn(facts);
    const turn: Turn = owed[0]?.owner ?? 'done';
    const askerId = askerOf({
      managerId: row.manager_id,
      managerSells: row.manager_sells && !seats.includes((row.manager_id ?? '').toLowerCase()),
    });
    const vedId = row.client_id ? vedToday(row.tied_to, row.client_id, team, away) : null;
    const received = new Date(row.received_at);
    // The turn began at the return, at the last answer or at the cargo's arrival — and never before this work existed.
    const began = turn === 'ask' ? row.returned_at : row.completed_at;
    const since = began ? new Date(began) : new Date(Math.max(received.getTime(), start));
    return {
      receiptId: row.receipt_id,
      number: row.number,
      clientId: row.client_id,
      code: row.client_code ?? row.unclaimed_marking,
      clientName: row.client_name,
      goodsName: row.goods_name,
      warehouse: row.warehouse,
      boxes: row.boxes,
      kg: Number(row.kg),
      m3: Number(row.m3),
      receivedAt: received,
      answers,
      unasked: unasked(facts),
      returned: row.returned_at ? { reason: row.return_reason ?? '', by: row.returned_by } : null,
      noTarkib: row.no_tarkib,
      noCode: row.no_code,
      lots: row.lots,
      turn,
      askerId,
      askerName: askerId ? row.manager_name : null,
      clerks,
      logistIds,
      vedId,
      vedName: vedId ? (names.get(vedId) ?? null) : null,
      insteadOf: vedId !== row.tied_to && row.tied_to ? (names.get(row.tied_to) ?? null) : null,
      since,
      askedAt: row.client_asked_at ? new Date(row.client_asked_at) : null,
      papers: mine,
      refund: row.tax_yes ? (row.refund ?? 'none') : null,
      owed,
      // The logist's stages have no agreed day; a paper somebody is fetching is late once its own date has passed.
      late: turn === 'done' || turn === 'logist' ? 0 : onlyPapers(owed) ? paperLate(open, daysLate(since, input.now), today) : daysLate(since, input.now),
    };
  });
}

/** Prixods with a lot whose «xato» from the client still stands — the lot card's own sentence (`lotCheckStateSql`, a ❌ nothing vouches past). */
async function objectionsOn(ids: string[], exec: Db | Tx): Promise<Set<string>> {
  if (ids.length === 0 || !(await lotChecksReady()) || !(await clientConfirmsReady())) return new Set();
  const refs = { lot: sql`l`, receipt: sql`r`, check: sql`lc` };
  const rows = (await exec.execute(sql`
    SELECT DISTINCT l.receipt_id::text AS id
      FROM receipt_lots l
      JOIN receipts r ON r.id = l.receipt_id
      JOIN ${lotClientJoinSql()} ON ${lotClientOnSql(sql`l`)}
      LEFT JOIN lot_checks lc ON lc.lot_id = l.id
      LEFT JOIN ${lotTarkibJoinSql()} ON ${lotTarkibOnSql(sql`l`)}
     WHERE l.receipt_id IN (${uuidList(ids)}) AND ${clientDisputeSql(refs)} AND ${lotCheckStateSql(refs)} = 'none'
  `)) as unknown as { id: string }[];
  return new Set([...rows].map((row) => row.id));
}

const onlyPapers = (owed: Owed[]) => owed[0]?.step === 'papers';

/** Papers nobody has taken up are late like any work; one being fetched is late by its own date, or not at all. */
function paperLate(open: ReceiptDocItem[], days: number, today: string): number {
  return Math.max(
    ...open.map((item) =>
      item.check?.state === 'waiting' && !item.check.stale
        ? item.check.due ? Math.max(0, calendarDaysBetween(item.check.due, today)) : 0
        : days,
    ),
  );
}

/** The people holding the malumotchi role today. */
async function clerkNames(): Promise<string[]> {
  const ids = await usersWithRoles(['info_clerk']);
  if (ids.length === 0) return [];
  const rows = (await db.execute(sql`
    SELECT full_name AS name FROM users WHERE id IN (${uuidList(ids)}) ORDER BY full_name
  `)) as unknown as { name: string }[];
  return [...rows].map((row) => row.name);
}

/**
 * Is the malumotchi's work this reader's? The role alone or added to any other
 * job — and, while nobody holds it, the admins': work no person has is the
 * work that gets lost (the owner decides later who takes it, 2027-01-01).
 */
export function isClerk(actor: { roles: readonly string[] }, clerks: readonly string[]): boolean {
  return actor.roles.includes('info_clerk') || (clerks.length === 0 && ['super_admin', 'admin'].some((role) => actor.roles.includes(role)));
}

/** Who may open the list: everybody a prixod's turn can fall on, and the logist who waits for them. */
export function mayOpenQuestions(actor: Pick<TaxRefundActor, 'permissions'>): boolean {
  return ['receipts.ask', 'ved.docs', 'plans.manage', 'crm.leads'].some((code) => actor.permissions.has(code));
}

/**
 * Whose rows a reader gets. The office and the malumotchi see all of them; a
 * seller sees his own clients' prixods and nobody else's.
 */
export function visibleRows(rows: QuestionRow[], actor: TaxRefundActor): QuestionRow[] {
  const all = ['receipts.ask', 'ved.docs', 'plans.manage'].some((code) => actor.permissions.has(code));
  return all ? rows : rows.filter((row) => row.askerId === actor.id);
}

/**
 * «Meniki»: the seller's unanswered prixods; the VED's tarkibs and papers; the logist's refunds; for the
 * malumotchi every prixod with no seller to ask, and a seller's once he is
 * late (the owner's «hop» to «1 kunda javob ololmasa, malumotchiga o'tadi»).
 */
export function isMine(row: QuestionRow, actor: TaxRefundActor, clerk: boolean): boolean {
  const owes = (owner: Owed['owner']) => row.owed.some((one) => one.owner === owner);
  if (owes('ved') && row.vedId === actor.id) return true;
  if (owes('ask') && (row.askerId === actor.id || (clerk && (row.askerId === null || (row.turn === 'ask' && row.late > 0))))) return true;
  // The refund is the logist's: whoever plans the trucks and does not hold the VED's work.
  return owes('logist') && (row.logistIds.includes(actor.id) || (actor.permissions.has('plans.manage') && !actor.permissions.has('ved.docs')));
}

/** The home row's two figures — the same list `/savollar` opens on. */
export async function myPrixodWork(actor: TaxRefundActor & { roles: readonly string[] }): Promise<{ mine: number; late: number }> {
  const rows = await questionRows({ now: new Date() });
  const clerk = isClerk(actor, rows[0]?.clerks ?? []);
  const mine = visibleRows(rows, actor).filter((row) => isMine(row, actor, clerk));
  return { mine: mine.length, late: mine.filter((row) => row.late > 0).length };
}

/** One paper answered or tied on the prixod's own list: the office's door, over the goods as the SERVER reads them. */
export async function paperDoor(receiptId: string, kind: DocKind, ctx: QuestionCtx): Promise<ReceiptDocItem | undefined> {
  const facts = await factsOf(receiptId);
  if (facts.status !== 'confirmed' || facts.voided || !mayAnswerPapers(ctx.actor)) throw new QuestionError('not_allowed');
  const [row] = await questionRows({ receiptIds: [receiptId], now: new Date() });
  return row?.papers.find((item) => item.kind === kind);
}

/** The VED fetches the papers; the logist sends the cargo and may say they are here (the truck's list has the same two). */
export function mayAnswerPapers(actor: TaxRefundActor): boolean {
  return !actor.warehouseScoped && (actor.permissions.has('ved.docs') || actor.permissions.has('plans.manage'));
}
