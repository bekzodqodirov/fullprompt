'use server';

import { revalidatePath } from 'next/cache';
import { authorize, AuthError, getActor } from '@/modules/platform/rbac/authorize';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { requestMeta } from '@/modules/platform/auth/session';
import { isServerBehind } from '@/modules/platform/db/errors';
import { isBehindOnBasisCheck } from '@/modules/wms/calc/basis';
import { DUTY_UNITS, type BazaBasis, type DutyMode, type DutyUnit } from '@/modules/wms/calc/pricing';
import { logger } from '@/modules/platform/logger';
import { checkLgota, saveLgota, setLgotaActive, type LgotaInput } from '@/modules/wms/calc/lgota';
import { applyLgota } from '@/modules/wms/calc/lgota-apply';
import { addDocRule, markDocRule, type DocRuleInput } from '@/modules/wms/docrules/service';
import {
  CalcError,
  finishCalcRequest,
  openCalcRequest,
  releaseCalcRequest,
  requestAsks,
  returnCalcRequest,
  takeCalcRequest,
  type CalcItemInput,
} from '@/modules/wms/calc/service';
import {
  confirmAllGroups,
  confirmGroup,
  deleteExtra,
  deleteItem,
  proposeGroups,
  pullBazasFromDictionary,
  pullRatesFromDictionary,
  recalcFromSealed,
  recordOffer,
  saveExtra,
  saveTable,
  sealCalc,
  setCargoFacts,
  setFeeOverride,
  setFreightZone,
  setGroupRates,
  setRequestCertificate,
  type TableItemEdit,
  type TableNewItem,
  type TableSaveResult,
} from '@/modules/wms/calc/workspace';
import {
  onDate,
  ratesFor,
  saveBaza,
  savePriceBook,
  saveRates,
} from '@/modules/wms/calc/dictionaries';
import { landingItems } from '@/modules/wms/calc/intake';
import { isCalcSection } from '@/modules/wms/calc/labels';
import { canWriteDeal } from '@/modules/wms/deals/service';
import { mayEditDealTerms } from '@/modules/wms/deals/door';
import { canReadTg } from '@/modules/wms/crm/conversations';
import { mayApproveBelowFloor, mayOffer } from '@/modules/wms/calc/upsale-scope';

export interface CalcFormState {
  ok?: boolean;
  error?: string;
}

/**
 * The table's answer: a refusal NAMES the row (`seq`) — one bare code over
 * a 100-row save is the owner's «mujmal» complaint rebuilt — and a success
 * carries what the sticky bar announces (freshly minted groups, so a typo'd
 * code surfaces as a surprise one-item group; and how many pre-coded items
 * the sweep placed).
 */
export interface TableSaveFields {
  minted?: string[];
  swept?: number;
  added?: number;
  merged?: string[];
  measuresCleared?: number[];
  measuresDropped?: number[];
  basisSuspect?: number[];
  /** Rows whose unit the law cannot hold (0125) — named, never rewritten. */
  basisConflict?: number[];
  /** New rows a retry carried again and the server already held (phase 0). */
  alreadySaved?: number;
  /** Rows the customs import filled — the bar says «📥 N qator». */
  importFilled?: number[];
  /** Rows a SEALED calculation answered — the bar says «🧠 N qator». Kept
   * apart from `importFilled` because the two sources answer with different
   * authority: a person sealed one, a quarterly file merely contains the
   * other. */
  memoryFilled?: number[];
  /** Rows the `calc_bazas` book filled — round 2's fill (the bar says «📖 N
   * qator» once it lands); always empty in the kernel. */
  dictionaryFilled?: number[];
  /** Old rows whose seller's unit word moved a number to its own column. */
  unitsMoved?: { seq: number; to: string; note: string }[];
  /** Rows whose seller's word is a carton count or unknown — the VED answers. */
  sellerUnitUnresolved?: { seq: number; word: string }[];
  /** «avto» prices stamped with no unit on the screen. */
  basisStamped?: { seq: number; basis: BazaBasis }[];
}

/**
 * A UNION, so a success always carries the rev the save committed at — the
 * screen settles exactly the drafts it posted once a refresh reaches it (the
 * phone round, D3), and a success with no rev is not a shape that compiles.
 */
export type TableFormState =
  | ({ ok: true; error?: undefined; seq?: undefined; rev: number } & TableSaveFields)
  | {
      ok?: undefined;
      error: string;
      /** The row the refusal names — NEGATIVE for a ghost (new) row. */
      seq?: number;
    };

/**
 * The server-behind line, said the same way by every door here: the postgres
 * code (42P01 a missing table, 42703 a missing column) and, in `err`'s own
 * message, the relation — never one migration's number, which named 0085 for
 * every missing table long after 0085 was everyone's (review p6-adv-4).
 */
function logServerBehind(err: unknown): void {
  const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : null;
  logger.error({ err, code }, '[calc] server behind — a migration not applied');
}

/**
 * Every door into the queue.
 *
 * All four VED actions gate on `ved.docs` — the queue's own grant — and every
 * id that arrives on a form is re-derived or re-checked in the service, never
 * trusted: an `assigneeId` is not accepted anywhere at all (the queue decides
 * who calculates), and the section is validated against the bot's own list
 * rather than defaulted, because a control that renders as chosen and posts
 * nothing is the shape #171 keeps finding.
 */
async function run(
  permission: 'ved.docs',
  work: (ctx: { actorId: string } & Record<string, unknown>) => Promise<unknown>,
  revalidate: string,
): Promise<CalcFormState> {
  let who;
  try {
    who = await authorize(permission);
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  const meta = await requestMeta();
  try {
    await work({ actorId: who.id, ...meta });
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code };
    // Deploy morning: the app can be a release ahead of the migration (#472's
    // rule). This module's tables began in 0085 and keep growing (0139's
    // calc_amendments is read by four of these doors), so the line names the
    // code and leaves the relation to postgres's own message in `err`.
    if (isServerBehind(err)) {
      logServerBehind(err);
      return { error: 'server_behind' };
    }
    // …and 0125's widened basis CHECKs (the dictionary's m³ baza comes
    // through here): by constraint NAME, never a blanket 23514.
    if (isBehindOnBasisCheck(err)) {
      logger.error({ err }, '[calc] server behind — migration 0125 not applied');
      return { error: 'server_behind' };
    }
    throw err;
  }
  revalidatePath(revalidate);
  revalidatePath('/hisoblash');
  return { ok: true };
}

export async function takeCalcAction(id: string, revalidate: string): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => takeCalcRequest(id, ctx), revalidate);
}

export async function releaseCalcAction(id: string, revalidate: string): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => releaseCalcRequest(id, ctx), revalidate);
}

export async function returnCalcAction(
  id: string,
  reason: string,
  revalidate: string,
): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => returnCalcRequest(id, reason, ctx), revalidate);
}

/**
 * «Готово» — the figure travels as the TEXT the VED typed (review
 * ved-correctness-13): the service parses it, because only it can tell an
 * empty box from «1200$». Both notes travel as typed too; the service trims.
 */
export async function finishCalcAction(
  id: string,
  answer: { amountText: string; currency: string; note: string; internalNote: string },
  revalidate: string,
  /**
   * The revision the page was drawn at (docs/SAKKIZ-R3.md §10A, P6): an
   * ARGUMENT, because none of the VED's four doors is a form post. Required
   * here and in the service, so no caller can forget it.
   */
  sawRev: number,
): Promise<CalcFormState> {
  return run(
    'ved.docs',
    (ctx) =>
      finishCalcRequest(
        id,
        {
          amountText: String(answer.amountText ?? ''),
          currency: answer.currency,
          note: answer.note,
          internalNote: String(answer.internalNote ?? ''),
        },
        ctx,
        sawRev,
      ),
    revalidate,
  );
}

export interface SubmitCalcInput {
  entityType: 'deal' | 'lead';
  entityId: string;
  section: string;
  fromCity: string;
  toCity: string;
  weightKg: number | null;
  volumeM3: number | null;
  goods: CalcItemInput[];
  noteId: string;
  noteText: string;
  revalidate: string;
}

/**
 * What the landed request still owes, as the form prints it under ✅ (judge
 * UX13) — the same lines and fields the VED's chips name, read back from the
 * STORED rows with the book's law. Plain data: the form words it.
 */
export interface SendAsks {
  missing: string[];
  lines: {
    row: number;
    label: string;
    pinned: { unit: string; why: 'baza' | 'duty' | 'excise'; rate: number | null }[];
    anyMeasure: boolean;
  }[];
}

export type SubmitCalcState = CalcFormState & { asks?: SendAsks };

/**
 * The seller's door — «Hisoblatishga yuborish» on a lead or deal card.
 *
 * Asking for a price is the SELLER's move (17a, the karta precedent): on a
 * deal it asks `mayEditDealTerms` — the deal-write list minus `ved.docs` — and
 * a lead is held to the lead card's own rule (`crm.leads`), so a seller cannot
 * open a request against a colleague's prospect they could not even open. The
 * VED reads the card and works its positions; the bot's «🧮 Hisoblatish» stays
 * open to all staff (G4) and is not an action.
 *
 * Called with an object rather than a FormData because the files are uploaded
 * separately (a server action's body caps at 1 MB, #291) and the caller keeps
 * its typed values across a refusal (#377).
 */
export async function submitCalcAction(input: SubmitCalcInput): Promise<SubmitCalcState> {
  const actor = await getActor();
  if (!actor) return { error: 'unauthenticated' };
  if (!canWriteDeal(actor.permissions)) return { error: 'forbidden' };
  if (input.entityType === 'deal' && !mayEditDealTerms(actor.permissions)) {
    return { error: 'deal_terms_only' };
  }
  if (!isCalcSection(input.section)) return { error: 'bad_section' };
  if (input.entityType !== 'deal' && input.entityType !== 'lead') return { error: 'validation' };
  if (input.entityType === 'lead' && !actor.permissions.has('crm.leads')) {
    return { error: 'forbidden' };
  }
  const meta = await requestMeta();
  let asks: SendAsks | undefined;
  try {
    const opened = await openCalcRequest(
      {
        entityType: input.entityType,
        entityId: input.entityId,
        section: input.section,
        fromCity: input.fromCity,
        toCity: input.toCity,
        weightKg: input.weightKg,
        volumeM3: input.volumeM3,
        // Through the one home every door lands its items by — with the
        // line weights STATED: the form has its own «Netto, kg» cell, and
        // the total box is BRUTTO, so the old «one line takes the shipment's
        // weight» wrote brutto into the netto column under the per-kg baza
        // and the «kamida $X/kg» floor (judge MR-7, UX6, TT-14). The door
        // routes every unit and shape-checks every code (`door-row.ts`).
        items: landingItems({ weightKg: input.weightKg, goods: input.goods, lineWeightsStated: true }),
        note: input.noteId ? { id: input.noteId, text: input.noteText } : null,
        source: 'card',
        // Not a bot door (docs/IKKI-ESHIK.md §0.1): the card form keeps today's behaviour.
        intakeDoor: null,
      },
      { actorId: actor.id, ...meta },
    );
    // A twin of this very form (two presses, one pre-minted note) opened it
    // first: what it got from the note's key until the note lock (K2), and
    // no second pass.
    if (opened.existing) return { error: 'note_taken' };
    // The AI VED hodimi looks at it — same sender, same queue, same rev
    // ticket as the bot's door. Only the bot had this until now, so which of
    // three buttons a seller pressed decided whether the machine ever saw
    // their cargo.
    const { queueCalcPrefill } = await import('@/modules/wms/calc/prefill-queue');
    await queueCalcPrefill({ requestId: opened.id, staffId: actor.id, section: input.section });
    // What the VED will ask, said NOW (UX13). Its own catch: the request is
    // already queued, and a failed read must not turn a sent job into an
    // error on the seller's screen.
    try {
      const read = await requestAsks(opened.id);
      asks = {
        missing: read.missing,
        lines: read.lines.map((l) => ({
          row: l.seq,
          label: l.name,
          pinned: l.pinned.map((n) => ({ unit: n.unit, why: n.why, rate: n.rate })),
          anyMeasure: l.anyMeasure,
        })),
      };
    } catch (err) {
      logger.warn({ err, requestId: opened.id }, '[calc] send: what-is-missing read failed');
    }
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code };
    if (isServerBehind(err)) {
      logServerBehind(err);
      return { error: 'server_behind' };
    }
    throw err;
  }
  revalidatePath(input.revalidate);
  revalidatePath('/hisoblash');
  return { ok: true, asks };
}

// ---------------------------------------------------------------------------
// Phase B — the workspace, the dictionaries and the seal
// ---------------------------------------------------------------------------

/**
 * Every workspace door is `ved.docs` and re-derives what it is given.
 *
 * A group id, an item seq and an extra id all arrive from a form, and every
 * one of them is checked against the REQUEST in the service before it is
 * written — a hand-posted id must not move one customer's cargo into
 * another's calculation. The tariff is the exception in the other direction:
 * it is read here and written only under `admin.dictionaries.manage`, because
 * the VED must not be able to rewrite the list price his own discount is
 * measured against.
 */
const ws = (id: string) => `/hisoblash/${id}`;

export async function setZoneAction(id: string, zone: string): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => setFreightZone(id, zone || null, ctx), ws(id));
}

/**
 * The cargo facts the VED types when the bot's reading came back empty.
 *
 * Same door as every other workspace write (`ved.docs`); the SERVICE
 * validates, because a number posted from a form is a claim (#531).
 */
export async function setCargoFactsAction(
  id: string,
  input: {
    fromCity: string | null;
    toCity: string | null;
    weightKg: number | null;
    volumeM3: number | null;
  },
): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => setCargoFacts(id, input, ctx), ws(id));
}

export async function setCertificateAction(id: string, has: boolean): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => setRequestCertificate(id, has, ctx), ws(id));
}

/** The table door — `run()`'s gate and catches, plus the row-naming answer. */
async function runTable(
  work: (ctx: { actorId: string } & Record<string, unknown>) => Promise<TableSaveResult>,
  revalidate: string,
): Promise<TableFormState> {
  let who;
  try {
    who = await authorize('ved.docs');
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  const meta = await requestMeta();
  let result: TableSaveResult;
  try {
    result = await work({ actorId: who.id, ...meta });
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code, seq: err.seq };
    if (isServerBehind(err)) {
      logServerBehind(err);
      return { error: 'server_behind' };
    }
    if (isBehindOnBasisCheck(err)) {
      logger.error({ err }, '[calc] server behind — migration 0125 not applied');
      return { error: 'server_behind' };
    }
    throw err;
  }
  revalidatePath(revalidate);
  revalidatePath('/hisoblash');
  return {
    ok: true,
    minted: result.minted,
    swept: result.swept,
    added: result.added,
    merged: result.merged,
    measuresCleared: result.measuresCleared,
    measuresDropped: result.measuresDropped,
    basisSuspect: result.basisSuspect,
    basisConflict: result.basisConflict,
    alreadySaved: result.alreadySaved,
    importFilled: result.importFilled,
    memoryFilled: result.memoryFilled,
    dictionaryFilled: result.dictionaryFilled,
    rev: result.rev,
  };
}

/** ONE door for the whole save — edits AND new rows in one transaction, so a
 * row born with code + baza + measure prices on its first save. */
export async function saveTableAction(
  id: string,
  input: { items: TableItemEdit[]; adds: TableNewItem[]; sawRev?: number },
): Promise<TableFormState> {
  // The revision the grid was drawn at (review lmp-1): a seller's addition
  // written after it refuses the save. A tab from before this release posts
  // none and saves as it always did.
  const sawRev = typeof input.sawRev === 'number' ? input.sawRev : undefined;
  return runTable(
    (ctx) => saveTable(id, { items: input.items, adds: input.adds }, ctx, sawRev !== undefined ? { sawRev } : undefined),
    ws(id),
  );
}

export async function deleteItemAction(id: string, itemId: string): Promise<TableFormState> {
  return runTable(async (ctx) => {
    const { rev } = await deleteItem(id, itemId, ctx);
    return {
      minted: [],
      swept: 0,
      added: 0,
      merged: [],
      measuresCleared: [],
      measuresDropped: [],
      basisSuspect: [],
      basisConflict: [],
      alreadySaved: 0,
      importFilled: [],
      memoryFilled: [],
      dictionaryFilled: [],
      unitsMoved: [],
      sellerUnitUnresolved: [],
      basisStamped: [],
      rev,
    };
  }, ws(id));
}

/**
 * The declaration fee for THIS request, when the automatic tier is wrong.
 *
 * `setFeeOverride` has existed since 0091 with no door on any screen (audit
 * A29), while the per-GROUP fee box that did exist charged the same fee again
 * inside every group (A2). This is the one fee door: null = the VMQ-55 scale
 * decides.
 */
export async function setFeeOverrideAction(
  id: string,
  feeOverrideUsd: number | null,
): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => setFeeOverride(id, feeOverrideUsd, ctx), ws(id));
}

const DUTY_MODES: readonly DutyMode[] = ['advalor', 'specific', 'max', 'plus'];
const isDutyMode = (v: unknown): v is DutyMode => DUTY_MODES.includes(v as DutyMode);
const isDutyUnit = (v: unknown): v is DutyUnit => (DUTY_UNITS as readonly string[]).includes(v as string);

/**
 * The ⚙ door. Every field beyond the two percentages and the two lgotas is
 * OPTIONAL, and ABSENT is a different answer from null (judge TT-6): a fold
 * that does not post the shape keeps the group's shape, one that posts no
 * certificate keeps the group's answer, and `hasCertificate: null` is «the
 * request's answer». A shape or unit off its list is a forged post, refused
 * before it reaches a CHECK as a white page.
 *
 * `source` is NOT posted: `setGroupRates` derives it — a group the book wrote
 * stays the book's while its law is unchanged (the lgota, the excise and the
 * certificate are not the book's columns).
 */
export async function setRatesAction(
  id: string,
  groupId: string,
  input: {
    label: string;
    tnvedCode: string;
    dutyPct: number | null;
    vatPct: number | null;
    dutyFree: boolean;
    vatFree: boolean;
    dutyMode?: DutyMode;
    dutySpecific?: number | null;
    dutyUnit?: DutyUnit | null;
    excisePct?: number | null;
    exciseSpecific?: number | null;
    exciseUnit?: DutyUnit | null;
    hasCertificate?: boolean | null;
  },
): Promise<CalcFormState> {
  if (input.dutyMode !== undefined && !isDutyMode(input.dutyMode)) return { error: 'rate_range' };
  for (const unit of [input.dutyUnit, input.exciseUnit]) {
    if (unit !== undefined && unit !== null && !isDutyUnit(unit)) return { error: 'rate_range' };
  }
  if (
    input.hasCertificate !== undefined &&
    input.hasCertificate !== null &&
    typeof input.hasCertificate !== 'boolean'
  ) {
    return { error: 'validation' };
  }
  return run(
    'ved.docs',
    (ctx) =>
      setGroupRates(
        groupId,
        {
          label: input.label,
          tnvedCode: input.tnvedCode,
          dutyPct: input.dutyPct,
          vatPct: input.vatPct,
          dutyFree: input.dutyFree,
          vatFree: input.vatFree,
          ...(input.dutyMode !== undefined ? { dutyMode: input.dutyMode } : {}),
          ...(input.dutySpecific !== undefined ? { dutySpecific: input.dutySpecific } : {}),
          ...(input.dutyUnit !== undefined ? { dutyUnit: input.dutyUnit } : {}),
          ...(input.excisePct !== undefined ? { excisePct: input.excisePct } : {}),
          ...(input.exciseSpecific !== undefined ? { exciseSpecific: input.exciseSpecific } : {}),
          ...(input.exciseUnit !== undefined ? { exciseUnit: input.exciseUnit } : {}),
          ...(input.hasCertificate !== undefined ? { hasCertificate: input.hasCertificate } : {}),
        },
        ctx,
      ),
    ws(id),
  );
}

/**
 * «Take the rates from the dictionary» reads the dictionary HERE.
 *
 * It used to accept duty/vat/fee from the browser and stamp them
 * `source: 'dictionary'` — so a hand-posted call could write any rate at all
 * and label it as the dictionary's word, which is precisely the provenance
 * `rate_source` exists to record. The browser now sends only which group; the
 * numbers come from the same reader the screen displayed.
 */
export async function pullRatesAction(id: string, groupId: string): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => pullRatesFromDictionary(groupId, ctx), ws(id));
}

/** «Qo'llash» — one act's lowered duty onto one block (0173). */
export async function applyLgotaAction(id: string, groupId: string, lgotaId: string): Promise<CalcFormState> {
  if (!isUuidShaped(groupId) || !isUuidShaped(lgotaId)) return { error: 'lgota_gone' };
  return run('ved.docs', (ctx) => applyLgota(groupId, lgotaId, ctx), ws(id));
}

const DICT = '/hisoblash/lugatlar';

/** The dictionary of papers by code (0176). */
export async function addDocRuleAction(input: DocRuleInput): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => addDocRule(input, ctx), DICT);
}

export async function markDocRuleAction(id: string, change: 'check' | 'on' | 'off'): Promise<CalcFormState> {
  if (!isUuidShaped(id) || !['check', 'on', 'off'].includes(change)) return { error: 'doc_gone' };
  return run('ved.docs', (ctx) => markDocRule(id, change, ctx), DICT);
}

export async function saveLgotaAction(id: string | null, input: LgotaInput): Promise<CalcFormState> {
  if (id !== null && !isUuidShaped(id)) return { error: 'lgota_gone' };
  return run('ved.docs', (ctx) => saveLgota(id, input, ctx), DICT);
}

export async function checkLgotaAction(id: string): Promise<CalcFormState> {
  if (!isUuidShaped(id)) return { error: 'lgota_gone' };
  return run('ved.docs', (ctx) => checkLgota(id, ctx), DICT);
}

export async function setLgotaActiveAction(id: string, active: boolean): Promise<CalcFormState> {
  if (!isUuidShaped(id)) return { error: 'lgota_gone' };
  return run('ved.docs', (ctx) => setLgotaActive(id, active, ctx), DICT);
}

export async function pullBazasAction(
  id: string,
): Promise<CalcFormState & { filled?: number; skipped?: number }> {
  let counts: { filled: number; skipped: number } = { filled: 0, skipped: 0 };
  const state = await run(
    'ved.docs',
    async (ctx) => {
      counts = await pullBazasFromDictionary(id, ctx);
    },
    ws(id),
  );
  // A skipped hit is not an error — the dictionary's basis is one this row
  // cannot measure — but the person must hear the count, not a silence.
  return state.ok ? { ...state, ...counts } : state;
}

export async function confirmGroupAction(
  id: string,
  groupId: string,
  /** Which card the ✅ was pressed on — the phone's is its own record (A18). */
  via: 'single' | 'phone',
  /** The revision the screen was drawn at (P6, §10A) — required. */
  sawRev: number,
): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => confirmGroup(groupId, ctx, via, sawRev), ws(id));
}

export async function confirmAllAction(id: string, sawRev: number): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => confirmAllGroups(id, ctx, sawRev), ws(id));
}

export async function saveExtraAction(
  id: string,
  input: { id?: string; costTypeId: string; label: string; amountUsd: number; note: string },
): Promise<CalcFormState> {
  return run(
    'ved.docs',
    (ctx) =>
      saveExtra(
        id,
        {
          id: input.id || undefined,
          costTypeId: input.costTypeId || null,
          label: input.label,
          amountUsd: input.amountUsd,
          note: input.note || null,
        },
        ctx,
      ),
    ws(id),
  );
}

export async function deleteExtraAction(id: string, extraId: string): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => deleteExtra(extraId, ctx), ws(id));
}

export async function sealAction(
  id: string,
  input: {
    discountUsd: number;
    discountReason: string;
    bandOverrideMin: number | null;
    bandOverrideReason: string;
    /** The fee the screen showed (P2.6) — absent from a tab opened on the
     * build before this one, and then never compared (judge MR-24). */
    sawFeeUsd?: number | null;
    /** The revision the screen was drawn at (P6, §10A) — required, unlike
     * the fee: an action id is per build, so no older page can post here. */
    sawRev: number;
  },
): Promise<CalcFormState> {
  return run(
    'ved.docs',
    (ctx) =>
      sealCalc(
        id,
        {
          discountUsd: input.discountUsd,
          discountReason: input.discountReason.trim() || null,
          bandOverrideMin: input.bandOverrideMin,
          bandOverrideReason: input.bandOverrideReason.trim() || null,
          ...(input.sawFeeUsd !== undefined ? { sawFeeUsd: input.sawFeeUsd } : {}),
          sawRev: input.sawRev,
        },
        ctx,
      ),
    ws(id),
  );
}

/**
 * «Qayta hisoblash» — a correction, which is a NEW request.
 *
 * Gated on `admin.settings.manage` (#170, no new permission code): a sealed
 * price is what the client was told, so re-opening the question is the
 * owner's call and not the calculator's. The seller and the VED both see the
 * button's absence rather than a refusal.
 */
export async function recalcAction(
  id: string,
): Promise<CalcFormState & { newId?: string; relawed?: string[]; remeasure?: number[] }> {
  let who;
  try {
    who = await authorize('admin.settings.manage');
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  const meta = await requestMeta();
  try {
    const fresh = await recalcFromSealed(id, { actorId: who.id, ...meta });
    revalidatePath('/hisoblash');
    revalidatePath(ws(id));
    // What the re-read book moved travels with the answer, so the new
    // request can name it once on its first load (P2.2).
    return { ok: true, newId: fresh.id, relawed: fresh.relawed, remeasure: fresh.remeasure };
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code };
    if (isServerBehind(err)) return { error: 'server_behind' };
    throw err;
  }
}

export async function saveBazaAction(input: {
  name: string;
  label: string;
  tnvedCode: string;
  bazaUsd: number;
  basis: BazaBasis;
  effectiveDate: string;
}): Promise<CalcFormState> {
  return run(
    'ved.docs',
    (ctx) =>
      saveBaza(
        {
          name: input.name,
          label: input.label,
          tnvedCode: input.tnvedCode.trim() || null,
          bazaUsd: input.bazaUsd,
          basis: input.basis,
          effectiveDate: input.effectiveDate,
          note: null,
        },
        ctx,
      ),
    '/hisoblash/lugatlar',
  );
}

export async function saveRatesAction(input: {
  tnvedCode: string;
  dutyPct: number;
  vatPct: number;
  effectiveDate: string;
  /** 'correction' when the workspace's «lug'atga yozish» taught it (law 6). */
  source?: 'manual' | 'correction';
  /**
   * The law's SHAPE (P2.1, judge MR-14). ABSENT carries the shape of the row
   * that answers the code today — the commonest post, and the one that must
   * never strip a floor; only an explicit 'advalor' («foiz») removes it.
   */
  dutyMode?: DutyMode;
  dutySpecific?: number | null;
  dutyUnit?: DutyUnit | null;
}): Promise<CalcFormState> {
  if (input.dutyMode !== undefined && !isDutyMode(input.dutyMode)) return { error: 'rate_range' };
  if (input.dutyUnit !== undefined && input.dutyUnit !== null && !isDutyUnit(input.dutyUnit)) {
    return { error: 'rate_range' };
  }
  return run(
    'ved.docs',
    (ctx) =>
      saveRates(
        {
          tnvedCode: input.tnvedCode,
          dutyPct: input.dutyPct,
          vatPct: input.vatPct,
          effectiveDate: input.effectiveDate,
          source: input.source,
          ...(input.dutyMode !== undefined ? { dutyMode: input.dutyMode } : {}),
          ...(input.dutySpecific !== undefined ? { dutySpecific: input.dutySpecific } : {}),
          ...(input.dutyUnit !== undefined ? { dutyUnit: input.dutyUnit } : {}),
        },
        ctx,
      ),
    '/hisoblash/lugatlar',
  );
}

/**
 * What the book says for a code TODAY — the RatesForm's prefill (judge
 * MR-14): once a code is typed the form shows the row that answers it
 * (heading included), so «lug'atdagidek» is a value a person can SEE before
 * they save over it. A read, gated like the screen it serves.
 */
export async function lookupRatesAction(code: string): Promise<
  CalcFormState & {
    row?: {
      tnvedCode: string;
      dutyPct: number;
      vatPct: number;
      dutyMode: DutyMode;
      dutySpecific: number | null;
      dutyUnit: DutyUnit | null;
    } | null;
  }
> {
  try {
    await authorize('ved.docs');
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  const clean = String(code ?? '').replace(/\D/g, '');
  if (!/^\d{4,10}$/.test(clean)) return { ok: true, row: null };
  const hit = await ratesFor(clean, onDate());
  return {
    ok: true,
    row: hit
      ? {
          tnvedCode: hit.tnvedCode,
          dutyPct: hit.dutyPct,
          vatPct: hit.vatPct,
          dutyMode: hit.dutyMode,
          dutySpecific: hit.dutySpecific,
          dutyUnit: hit.dutyUnit,
        }
      : null,
  };
}

/**
 * The freight tariff is written under `admin.dictionaries.manage` — the
 * cost-types door — and NOT under `ved.docs`.
 *
 * The VED gives the discount, and a discount only means anything against a
 * list price somebody else owns. His own screen shows the tariff read-only.
 */
export async function proposeAction(id: string): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => proposeGroups(id, ctx), `/hisoblash/${id}`);
}

// ---------------------------------------------------------------------------
// Phase C — the offer and the price book
// ---------------------------------------------------------------------------

export interface OfferFormState extends CalcFormState {
  /** The recorded offer's id — what the PDF link is keyed on (phase 4). */
  id?: string;
  text?: string | null;
  pending?: boolean;
  belowFloor?: boolean;
  delivered?: boolean;
  /** Linked, but the seller's own mutes hold the text (see `OfferResult.muted`). */
  muted?: boolean;
}

/**
 * «Mijozga taklif» — the SELLER's door, not the queue's.
 *
 * Gated exactly as `submitCalcAction` is: the people who quote customers are
 * the people who work cards, so `ved.docs` would be the wrong grant here (a
 * calculator does not talk to the client, and every seller would be locked
 * out of their own offer). The card is named by the caller so the lead branch
 * can be held to the lead card's own rule, and the service then proves the
 * sealed version really belongs to that card.
 */
export async function makeOfferAction(
  // Phase 4: the offer stands on a sealed version OR a Готово answer — the
  // form posts whichever anchor the panel rendered, and `recordOffer`
  // re-derives every admission server-side.
  anchor: { versionId: string } | { requestId: string },
  input: {
    clientPriceUsd: number;
    locale: 'uz' | 'ru' | 'en';
    clientName: string | null;
    belowFloorReason?: string;
    entityType: 'deal' | 'lead';
    entityId: string;
    revalidate: string;
  },
): Promise<OfferFormState> {
  const actor = await getActor();
  if (!actor) return { error: 'unauthenticated' };
  if (!canWriteDeal(actor.permissions)) return { error: 'forbidden' };
  // Law 4: the client price is the SELLER's to enter. This comment's own
  // sibling in `makeOfferAction`'s doc says a calculator does not talk to the
  // customer, and `canWriteDeal` carries `ved.docs`, so it had to be said in
  // code as well as in prose.
  if (!mayOffer(actor)) return { error: 'forbidden' };
  if (input.entityType !== 'deal' && input.entityType !== 'lead') return { error: 'validation' };
  if (input.entityType === 'lead' && !actor.permissions.has('crm.leads')) {
    return { error: 'forbidden' };
  }
  if (input.locale !== 'uz' && input.locale !== 'ru' && input.locale !== 'en') {
    return { error: 'validation' };
  }
  const meta = await requestMeta();
  try {
    const res = await recordOffer(
      anchor,
      {
        clientPriceUsd: input.clientPriceUsd,
        locale: input.locale,
        clientName: input.clientName,
        belowFloorReason: input.belowFloorReason,
        // Law 4: below-floor is admin-only. Asked HERE, where the permission
        // set lives, and handed down — the services take an actor id and
        // never a permission set.
        mayApprove: mayApproveBelowFloor(actor),
        expect: { entityType: input.entityType, entityId: input.entityId },
      },
      { actorId: actor.id, ...meta },
    );
    revalidatePath(input.revalidate);
    return {
      ok: true,
      id: res.id,
      text: res.text,
      belowFloor: res.belowFloor,
      delivered: res.delivered,
      muted: res.muted,
      pending: res.pending,
    };
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code };
    // 0087 is this release's migration, and the offer ledger is its table.
    if (isServerBehind(err)) {
      logger.error({ err }, '[calc] server behind — migration 0087 not applied');
      return { error: 'server_behind' };
    }
    throw err;
  }
}

/**
 * The price book is a DICTIONARY, so it is written where the other three are.
 *
 * `ved.docs` and not `admin.dictionaries.manage`: this is the VED's own memory
 * of what a code was quoted at, the same hand that types a baza. The freight
 * tariff stays the exception — a discount only means something against a list
 * price its giver cannot move.
 */
export async function savePriceBookAction(input: {
  tnvedCode: string;
  label: string;
  priceUsd: number;
  unit: 'm3' | 'kg';
  effectiveDate: string;
}): Promise<CalcFormState> {
  return run('ved.docs', (ctx) => savePriceBook(input, ctx), '/hisoblash/lugatlar');
}

/**
 * The THIRD door — «Hisoblatishga yuborish» from a CRM Telegram thread
 * (owner, 2026-08-25). Same write gate as `submitCalcAction` — asking for a
 * price is the seller's move — PLUS the tg read fence, because the material is
 * a conversation and `threadMaterial` re-loads it under the viewer's own
 * scope. Two steps: the first press reads, the second lands; the material is
 * rebuilt server-side on BOTH.
 *
 * The deal-terms line closes BOTH non-lead kinds (17a, G4): the deal thread,
 * and the client chat on /suhbatlar, whose landing may mint a deal — the VED
 * cannot create deals, and the bot's «🧮 Hisoblatish» is his door.
 */
function threadCalcGate(
  actor: NonNullable<Awaited<ReturnType<typeof getActor>>>,
  entity: import('@/modules/wms/calc/from-thread').ThreadCalcEntity,
  section: string,
): CalcFormState | null {
  if (!canReadTg(actor)) return { error: 'forbidden' };
  if (!canWriteDeal(actor.permissions)) return { error: 'forbidden' };
  // A lead's CLIENT thread (0136) is the lead's door while it is open; once
  // won it mints the client a deal — still a terms door, because the lead
  // side below demands `crm.leads`, which is one of the terms permissions.
  const onLead = entity.kind === 'lead' || entity.kind === 'lead_client';
  if (!onLead && !mayEditDealTerms(actor.permissions)) {
    return { error: 'deal_terms_only' };
  }
  if (!isCalcSection(section)) return { error: 'bad_section' };
  if (onLead && !actor.permissions.has('crm.leads')) return { error: 'forbidden' };
  return null;
}

export async function threadCalcAnalyzeAction(input: {
  entity: import('@/modules/wms/calc/from-thread').ThreadCalcEntity;
  section: import('@/modules/wms/calc/intake').CalcSection;
  messageIds: string[];
}): Promise<CalcFormState & { preview?: import('@/modules/wms/calc/from-thread').ThreadCalcPreview }> {
  const actor = await getActor();
  if (!actor) return { error: 'unauthenticated' };
  const refused = threadCalcGate(actor, input.entity, input.section);
  if (refused) return refused;
  try {
    const { threadCalcAnalyze } = await import('@/modules/wms/calc/from-thread');
    const preview = await threadCalcAnalyze(actor, input);
    return { ok: true, preview };
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code };
    if (isServerBehind(err)) return { error: 'server_behind' };
    throw err;
  }
}

export async function threadCalcSendAction(input: {
  entity: import('@/modules/wms/calc/from-thread').ThreadCalcEntity;
  section: import('@/modules/wms/calc/intake').CalcSection;
  messageIds: string[];
  noteId: string;
  facts?: import('@/modules/wms/calc/intake').CalcFacts | null;
  steps?: string[] | null;
}): Promise<CalcFormState & { landed?: { kind: 'deal' | 'lead'; id: string } }> {
  const actor = await getActor();
  if (!actor) return { error: 'unauthenticated' };
  const refused = threadCalcGate(actor, input.entity, input.section);
  if (refused) return refused;
  const meta = await requestMeta();
  try {
    const { threadCalcSend } = await import('@/modules/wms/calc/from-thread');
    const landed = await threadCalcSend(actor, input, { actorId: actor.id, ...meta });
    revalidatePath('/hisoblash');
    return { ok: true, landed: { kind: landed.kind, id: landed.id } };
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code };
    if (isServerBehind(err)) return { error: 'server_behind' };
    throw err;
  }
}
