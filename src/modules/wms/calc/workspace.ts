import { and, asc, desc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import {
  agentOffers,
  calcExtras,
  calcGroups,
  calcOffers,
  calcRequestItems,
  calcRequests,
  calcVersions,
  costTypes,
  deals,
  fxRates,
  leads,
  receipts,
  tasks,
  telegramLinks,
  users,
} from '@/modules/platform/db/schema';
import { writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { AUDIT_VIA_AI } from '@/modules/platform/audit/fields';
import { agentFullP2Ready } from '../agent/config';
import { getSetting } from '@/modules/platform/settings/service';
import { isUniqueViolation } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { recordAiPass } from './ai-cost';
import { stampCalcLinksTx, stampSentFromTx } from './link';
import { sentFromOn } from '../receipts/taxrefund-ready';
import { itemNameNorm, memoryProvenanceFor, sealedMemoryFor } from './memory';
import { aiConfigured } from '@/modules/platform/ai/model';
import { notifyStaffTelegram, userName } from '@/modules/platform/notifications/staff';
import { usersWithRoles } from '@/modules/platform/notifications/service';
import { cardLink } from '@/modules/platform/notifications/links';
import {
  bazaStaleCutoff as staleCutoffToday,
  bazasFor,
  deeperRatesFor,
  onDate,
  ratesForCodes,
  tariffFor,
  tariffZones,
  type RatesRow,
} from './dictionaries';
import { exciseAnswered, exciseMayApply, exciseUnitsFor } from './excise';
import { answerFloorStandsSql, currentVersionSql, notSupersededSql } from './version-set';
import { autoBasisFor, basisConflicts, defaultBasisFor, healPairKept, pairUnitFor, statedPairOf } from './basis';
import { normalizeRowUnit, pendingUnitOf } from './units';
import { lgotasForCodes } from './lgota';
import type { LgotaView } from './lgota-rule';
import {
  BASIS_FOR_UNIT,
  importRowForCode,
  lockImportRowsInTx,
  isFullCode,
  suggestImportBaza,
  unitsForRow,
  type ImportBazaRow,
} from '../customs/import-baza';
import { batchEndSql, batchesForCodes } from '../customs/import-service';
import { productKey } from '../tnved/service';
import {
  groupMeasure,
  groupQuantity,
  mergeProposals,
  planBatches,
  type DraftGroup,
  type ProposedGroup,
} from './grouping';
import {
  customsFor,
  freightFor,
  isBazaBasis,
  isNumber,
  pricedGroupOf,
  requestCustomsFor,
  sectionParts,
  totalsFor,
  type BazaBasis,
  type BazaSource,
  type CalcSectionName,
  type CustomsResult,
  type DutyMode,
  type DutyUnit,
  type FeeResult,
  type FreightBand,
  type FreightResult,
  type MeasureUnit,
  type PricedItem,
} from './pricing';
import {
  CalcError,
  MAX_CALC_ITEMS,
  calcDueMinutes,
  nextVedAssigneeInTx,
  requestLabel,
  vedRotaPool,
} from './service';
import { childStateSql } from './chain';
import { intakeDoorSql, parseIntakeDoor, stampIntakeDoorInTx } from './intake-door';
import { guessedZoneFor } from './zone-guess';
import { isKnownTariffZone } from './tariff-rule';
import { zoneHasRows } from './tariff-read';
import { volumeIsLinesSum } from './line-totals';
import { advanceHandsOffInTx } from './hands-off';
import { amendedSinceSql, refuseIfAmendedSinceInTx } from './amended-since';
import { isAnswer, isAnswerSql } from './credit';
import { createTask } from '@/modules/platform/tasks/service';
import { retireTaskCopiesSoon } from '@/modules/platform/notifications/retire-tasks';
import { kickPriceChannel } from './channel-queue';
import { forgetUpsaleLiability } from './liability-memo';
import {
  aiRecoded,
  keepRecodeMark,
  lawOffBook,
  sealCounters,
  unchangedFromProposal,
  warningsForGroup,
  type CalcWarningKind,
  type ProposalSnapshot,
} from './warnings';

/**
 * The calculation workspace (docs/VED.md phase B) — the screen that replaces
 * the Excel, and the SEAL that turns its numbers into a document.
 *
 * The whole file is built on one distinction. A price on this screen is a
 * DRAFT: it is recomputed from the dictionaries on every render, and a
 * dictionary corrected this morning changes it. A price in `calc_versions` is
 * a FACT: it is written once, carries the tariff row and every rate that made
 * it, and nothing ever edits it — which is what makes «the client was quoted
 * this» answerable a year later. The seal is the one door between them.
 *
 * The second rule, inherited from the review, is that **the model never
 * reaches a sealed number**. A proposal fills labels, codes and groupings; the
 * rates and bazas it estimates are stored in `ai_*` columns that the
 * arithmetic in `pricing.ts` cannot even name, and a group must be confirmed
 * by a person before the seal will take it.
 */

/** How long a sealed quote stands. The owner's answer: «1 oy bo'lgani yaxshi». */
export const QUOTE_VALID_DAYS_DEFAULT = 30;

const toNum = (v: string | null) => (v === null ? null : Number(v));

/** A typo is refused before it is stored — see `dictionaries.ts` for why. */
function mustBeNumber(...values: (number | null | undefined)[]): void {
  for (const v of values) {
    if (v === null || v === undefined) continue;
    if (!isNumber(v)) throw new CalcError('bad_number');
  }
}

// ---------------------------------------------------------------------------
// Reading the workspace
// ---------------------------------------------------------------------------

export interface WorkspaceItem extends PricedItem {
  /** The immutable address (phase 3): seqs are re-minted after a delete, so
   * drafts and edits key on the id or a stranded draft lands on new cargo. */
  id: string;
  /** The SELLER's own unit word («шт», «кг», «компл») — display only (his
   * 20a). The engine never reads it: what a baza is per is `bazaBasis`. */
  unit: string | null;
  tnvedCode: string | null;
  note: string | null;
  groupId: string | null;
  bazaSource: BazaSource;
  /** The customs-import row this baza was taken from — the provenance behind
   * the «📥 taxmin» chip, and what the picker re-opens on. */
  importRowId: string | null;
  /** The sealed answer this baza was copied from (0096) — the 🧠 chip's
   * title. Null on every other source. */
  memoryFrom: { sealedAt: string; sealedByName: string | null } | null;
  /** WHY the model chose this declaration and not the one beside it (0096,
   * owed since #909). Words, never a number. */
  bazaReason: string | null;
  /** The dictionary's current answer, offered even when a value is typed. */
  dictionaryBaza: { bazaUsd: number; basis: BazaBasis; effectiveDate: string; stale: boolean } | null;
  /**
   * Is the baza ON THIS ROW old (2026-10-09, P2.10c)? Law 5's 90-day rule,
   * asked of whichever source supplied the number: a dictionary baza by its
   * in-force row's date, an import fill by the END of the quarter its file
   * describes, a memory fill by the day it was sealed. Only the dictionary
   * carried a stale flag until now, so a nine-month-old declaration priced a
   * job wearing the same chip as last week's. A CHIP (P3 draws it), not a
   * warning kind; a typed baza is the VED's own word and never stale.
   */
  bazaStale: boolean;
}

export interface WorkspaceGroup {
  id: string;
  seq: number;
  label: string;
  tnvedCode: string | null;
  dutyPct: number | null;
  vatPct: number | null;
  feeUsd: number | null;
  /** The law's shape (VED 2.0): stored NULL reads as 'advalor'. */
  dutyMode: DutyMode;
  dutySpecific: number | null;
  dutyUnit: DutyUnit | null;
  excisePct: number | null;
  /** Specific excise (0131) — $ per `exciseUnit`; see PricedGroup. */
  exciseSpecific: number | null;
  exciseUnit: DutyUnit | null;
  /** The group's own answer — null inherits the request's. */
  hasCertificate: boolean | null;
  /** Resolved: the group's answer, else the request's. What the engine used. */
  effectiveCertificate: boolean;
  /** The REQUEST's answer — what «so‘rovdagidek» means on the ⚙ fold, and
   * what the footer compares a group's own answer against (P2.5). */
  requestCertificate: boolean;
  rateSource: 'dictionary' | 'typed' | null;
  dutyFree: boolean;
  vatFree: boolean;
  aiProposed: boolean;
  aiConfidence: 'high' | 'medium' | 'low' | null;
  aiDutyPct: number | null;
  confirmedAt: Date | null;
  confirmedByName: string | null;
  /** How it was confirmed, and what stood on the screen when it was (phase E). */
  confirmVia: 'single' | 'bulk' | null;
  confirmedWarnings: CalcWarningKind[] | null;
  /** What needs a second look RIGHT NOW — recomputed every render. */
  warnings: CalcWarningKind[];
  note: string | null;
  items: WorkspaceItem[];
  quantity: number | null;
  unit: string | null;
  weightKg: number | null;
  volumeM3: number | null;
  customs: CustomsResult;
  /** What the rates dictionary says today, for the «pull» button. */
  dictionaryRates: {
    dutyPct: number;
    vatPct: number;
    feeUsd: number;
    dutyMode: DutyMode;
    dutySpecific: number | null;
    dutyUnit: DutyUnit | null;
    /** The stored code that answered — a prefix when the group's own code
     * has no row of its own (6403 answering for 6403520000). */
    matchedCode: string;
    effectiveDate: string;
    /** The law's own condition on this row, when it has one — rendered as a
     * visible warn chip, and recorded by the confirm (`rate_noted`). */
    note: string | null;
  } | null;
  /**
   * Law 7's second half: how this code's lgota was decided the LAST time a
   * person sealed it — the offered default, never an applied one. Non-null
   * only when the last decision carried an exemption; declining one is
   * ordinary typing, forgetting one is the error this exists to catch.
   * `sealedAt` is that seal's day, printed on the chip: «o'tgan safar» is a
   * claim about WHEN, and the reader decides whether it still applies.
   */
  lgotaLast: { dutyFree: boolean; vatFree: boolean; sealedAt: string } | null;
  /** The acts that lower this code's duty today (0173) — shown, never applied
   * by a read. */
  lgotas: LgotaView[];
  /**
   * What a SHORT code's heading hides (P2.3): the first deeper in-force row
   * under the typed code whose law differs from the one pricing the group
   * («8528 → 852872…: 10 %, kamida $15/dona»). Null when the code is full,
   * or every row under it carries the same law. Drives `code_heading`.
   */
  codeHeading: {
    code: string;
    dutyPct: number;
    vatPct: number;
    dutyMode: DutyMode;
    dutySpecific: number | null;
    dutyUnit: DutyUnit | null;
  } | null;
}

export interface WorkspaceExtra {
  id: string;
  seq: number;
  costTypeId: string | null;
  label: string;
  amountUsd: number;
  note: string | null;
}

export interface Workspace {
  requestId: string;
  /**
   * The revision clock, read by loadWorkspace's FIRST query — the seal and
   * the confirm doors compare exactly this value under FOR UPDATE, so a
   * capture taken any later would pass on a torn snapshot.
   */
  rev: number;
  /**
   * The revision the machine's pass or the seller's own addition left (0139).
   * Equal to `rev` = no person has written since; null = not known (a request
   * before 0139, a correction). Read off the same first query as `rev`.
   */
  handsoffRev: number | null;
  /** Is there an ANTHROPIC key on this server at all? The ✨ button is not
   * drawn without one: «ИИ не ответил» on a keyless server is an invitation
   * to press again, and the honest word belongs before the press (audit A25). */
  aiConfigured: boolean;
  /**
   * When a LIVE AI pass holds the request (`ai_proposal_started_at` inside
   * the ten-minute window) — every table write is refused `ai_running` until
   * it lets go, and the screen must say so BEFORE a press rather than answer
   * one with a refusal nobody can explain (the minutes after a Telegram
   * «landed» notice are exactly when a phone opens the job). Null otherwise.
   */
  aiRunningSince: Date | null;
  /** The fee's raw inputs, shipped so the browser can run the SAME pure
   * assembly the server does (live sums). null = unset / no rate in the book. */
  bhmUzs: number | null;
  fxUzsPerUsd: number | null;
  /** The day of the UZS rate the fee was converted at — printed beside the
   * fee's inputs. ADDED beside `fxUzsPerUsd`, never folded into it: the live
   * bar passes that number straight into `requestCustomsFor` (judge TT-9). */
  fxDate: string | null;
  section: CalcSectionName | null;
  parts: { customs: boolean; freight: boolean; extras: boolean };
  weightKg: number | null;
  volumeM3: number | null;
  /**
   * The stored m³ IS the Σ of the lines (at 3 decimals, half-up,
   * `linesVolumeM3`'s own rounding). Derived at read time and never stored;
   * the one home for «did this m³ come from the lines» (docs/SAKKIZ-R2.md
   * K13). A total the seller typed that equals the Σ reads true as well — the
   * label then tells the truth about the numbers.
   */
  volumeFromLines: boolean;
  density: number | null;
  freightZone: string | null;
  zones: string[];
  guessedZone: string | null;
  fromCity: string | null;
  groups: WorkspaceGroup[];
  ungrouped: WorkspaceItem[];
  extras: WorkspaceExtra[];
  costTypeOptions: { id: string; name: string }[];
  freight: FreightResult | null;
  customsUsd: number | null;
  extrasUsd: number;
  /** The request's certificate answer — the groups inherit it. */
  hasCertificate: boolean;
  /**
   * The per-DECLARATION customs fee (VMQ-55's BHM scale), computed once for
   * the request and folded into `customsUsd` — never per group, or a
   * three-group job would pay it three times. null on a yolkira quote.
   */
  fee: FeeResult | null;
  feeOverrideUsd: number | null;
  totals: ReturnType<typeof totalsFor> | null;
  /** Everything standing between this screen and «Muhrlash». */
  blockers: SealBlocker[];
  /** Σ over the groups against what the seller declared (they can disagree). */
  reconcile: { groupKg: number | null; groupM3: number | null; mismatch: boolean };
  sealedVersion: SealedVersion | null;
  completedAt: Date | null;
}

export type SealBlocker =
  | { kind: 'section_missing' }
  | { kind: 'no_groups' }
  | { kind: 'ungrouped_items'; count: number }
  | { kind: 'groups_unconfirmed'; count: number }
  | {
      kind: 'customs';
      groupSeq: number;
      groupLabel: string;
      reason: string;
      itemLabel?: string;
      /** The engine's refusal detail (2026-10-09): WHICH row, which figure, why
       * («Stol: sof og‘irlik (kg) yo‘q — boj kamida $0.4/kg»). */
      itemSeq?: number;
      unit?: string;
      half?: 'baza' | 'duty' | 'excise';
      rate?: number | null;
    }
  | { kind: 'freight'; reason: string }
  | { kind: 'fee'; reason: string }
  | { kind: 'totals'; reason: string }
  | { kind: 'customs_on_yolkira' };

// The zone guess moved to its own leaf (docs/SAKKIZ-R2.md K1) so the bot's
// reply and the tariff answer can ask it without the whole workspace; it is
// re-exported here because the screen and its tests have always asked here.
export { guessZone, guessedZoneFor } from './zone-guess';

/**
 * The draft, as the screen sees it.
 *
 * `opts` is what the VED has typed but not yet sealed — the band override and
 * the discount. They belong HERE and not only in `sealCalc`, because the
 * blockers are computed from this draft: without them, a load at a density
 * the tariff cannot price refuses, and the override whose entire purpose is
 * to rescue exactly that load could never be reached. The screen previews
 * with the same call the seal validates with, so the two cannot disagree.
 */
/**
 * The last sealed lgota decision per TNVED code (law 7: «the dictionary
 * remembers the last state as the offered default»).
 *
 * This is what a PERSON decided, not what an act allows (`calc_lgotas`,
 * lgota.ts) — the exemption is per-CALC, so the memory is the sealed record itself: the newest sealed
 * request carrying the code, excluding the one being worked on. One grouped
 * query for all codes (#432), and only a LAST decision that carried an
 * exemption comes back — offering «no lgota» as a default would nag every
 * ordinary group.
 *
 * The newest decision is chosen FIRST and only then kept if it exempts
 * (2026-10-09, P2.10b — reproduced before it was fixed). The filter used to
 * run before the `DISTINCT ON`, so a May seal «Bojdan ozod» (one client's
 * investment-project exemption) stayed «o'tgan safar» after a September seal
 * of the same code with no lgota at all — and one press then took the whole
 * duty, and the add-duty with it, off a different client's job.
 */
async function lgotaLastByCode(
  codes: string[],
  excludeRequestId: string,
): Promise<Map<string, { dutyFree: boolean; vatFree: boolean; sealedAt: string }>> {
  const out = new Map<string, { dutyFree: boolean; vatFree: boolean; sealedAt: string }>();
  const list = [...new Set(codes)].filter(Boolean);
  if (list.length === 0) return out;
  const rows = await db.execute<{ tnved_code: string; duty_free: boolean; vat_free: boolean; sealed_at: string }>(sql`
    SELECT last.tnved_code, last.duty_free, last.vat_free, last.sealed_at
      FROM (
        SELECT DISTINCT ON (g.tnved_code) g.tnved_code, g.duty_free, g.vat_free, v.sealed_at
          FROM calc_groups g
          JOIN calc_versions v ON v.request_id = g.request_id
         WHERE g.tnved_code IN (${sql.join(list.map((c) => sql`${c}`), sql`, `)})
           AND g.request_id <> ${excludeRequestId}::uuid
         ORDER BY g.tnved_code, v.sealed_at DESC
      ) last
     WHERE last.duty_free OR last.vat_free
  `);
  // A raw execute hands a timestamptz back as TEXT (#923): kept as text, cut
  // to the day the chip prints.
  for (const r of rows) {
    out.set(r.tnved_code, {
      dutyFree: r.duty_free,
      vatFree: r.vat_free,
      sealedAt: new Date(r.sealed_at).toISOString().slice(0, 10),
    });
  }
  return out;
}

/**
 * When each import row's QUARTER ended — the age `bazaStale` reads for an
 * import-filled baza. One query over the rows the workspace carries (#432),
 * through the batch-end rule the 📥 picker's «newest» is decided by (#513).
 */
async function importRowEnds(rowIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(rowIds)].filter((v) => /^\d+$/.test(v));
  if (ids.length === 0) return out;
  const rows = await db.execute<{ id: string; ended: string }>(sql`
    SELECT r.id::text AS id, ${batchEndSql(sql`b`)}::text AS ended
      FROM customs_import_rows r
      JOIN customs_import_batches b ON b.id = r.batch_id
     WHERE r.id IN (${sql.join(ids.map((id) => sql`${id}::bigint`), sql`, `)})
  `);
  for (const r of rows) out.set(r.id, String(r.ended).slice(0, 10));
  return out;
}

export async function loadWorkspace(
  requestId: string,
  opts: { overrideDensity?: number | null; discountUsd?: number } = {},
): Promise<Workspace | null> {
  const request = await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, requestId) });
  if (!request) return null;

  const [groupRows, itemRows, extraRows, costTypeRows, sealed] = await Promise.all([
    db.select().from(calcGroups).where(eq(calcGroups.requestId, requestId)).orderBy(asc(calcGroups.seq)),
    db
      .select()
      .from(calcRequestItems)
      .where(eq(calcRequestItems.requestId, requestId))
      .orderBy(asc(calcRequestItems.seq)),
    db.select().from(calcExtras).where(eq(calcExtras.requestId, requestId)).orderBy(asc(calcExtras.seq)),
    db
      .select({ id: costTypes.id, name: costTypes.name })
      .from(costTypes)
      .where(eq(costTypes.active, true))
      .orderBy(asc(costTypes.name)),
    currentVersion(requestId),
  ]);

  const date = onDate();
  const groupCodes = groupRows.map((g) => (g.tnvedCode ?? '').trim()).filter(Boolean);
  const [bazas, rates, deeper, tariff, zones, confirmers, lgotaLast, lgotas, bhmSetting, fx, importEnds] =
    await Promise.all([
      bazasFor(itemRows.map((i) => i.name), date),
      ratesForCodes(groupCodes, date),
      deeperRatesFor(groupCodes, date),
      tariffFor(date),
      tariffZones(date),
      namesOf(groupRows.map((g) => g.confirmedBy).filter((v): v is string => v !== null)),
      lgotaLastByCode(groupCodes, requestId),
      lgotasForCodes(groupCodes, date),
      getSetting('bhm_uzs'),
      uzsPerUsd(date),
      importRowEnds(
        itemRows
          .filter((i) => i.bazaSource === 'import' && i.importRowId !== null)
          .map((i) => String(i.importRowId)),
      ),
    ]);
  const fxUzsPerUsd = fx?.rate ?? null;
  // The 🧠 chip's title, for the memory-filled rows only — one query, and
  // none at all on a request the memory never answered.
  const memoryProv = await memoryProvenanceFor(
    itemRows.map((i) => i.memoryItemId).filter((v): v is string => v !== null),
  );
  const bhmUzs = bhmSetting == null ? null : Number(bhmSetting);

  // The cutoff's one home (K12) — dictionaries.ts; computed once per read.
  const bazaStaleCutoff = staleCutoffToday();
  /** Law 5's age rule, asked of the source that supplied THIS row's number. */
  const staleFor = (i: (typeof itemRows)[number], dictStale: boolean): boolean => {
    if (i.bazaUsd === null) return false;
    if (i.bazaSource === 'dictionary') return dictStale;
    if (i.bazaSource === 'import') {
      const ended = i.importRowId === null ? undefined : importEnds.get(String(i.importRowId));
      return ended !== undefined && ended <= bazaStaleCutoff;
    }
    if (i.bazaSource === 'memory') {
      const p = i.memoryItemId === null ? undefined : memoryProv.get(i.memoryItemId);
      return p !== undefined && onDate(p.sealedAt) <= bazaStaleCutoff;
    }
    return false;
  };
  const items: WorkspaceItem[] = itemRows.map((i) => {
    const dict = bazas.get(normalise(i.name));
    const dictStale = dict ? dict.effectiveDate <= bazaStaleCutoff : false;
    return {
      id: i.id,
      seq: i.seq,
      label: i.name,
      quantity: toNum(i.quantity),
      weightKg: toNum(i.weightKg),
      volumeM3: toNum(i.volumeM3),
      unit: i.unit,
      tnvedCode: i.tnvedCode,
      note: i.note,
      groupId: i.groupId,
      bazaUsd: toNum(i.bazaUsd),
      bazaBasis: (i.bazaBasis as BazaBasis | null) ?? null,
      bazaSource: (i.bazaSource as BazaSource) ?? null,
      importRowId: i.importRowId === null ? null : String(i.importRowId),
      bazaReason: i.bazaReason,
      memoryFrom: (() => {
        const p = i.memoryItemId === null ? undefined : memoryProv.get(i.memoryItemId);
        return p ? { sealedAt: p.sealedAt.toISOString(), sealedByName: p.sealedByName } : null;
      })(),
      measureUnit: (i.measureUnit as MeasureUnit | null) ?? null,
      measureQty: toNum(i.measureQty),
      dictionaryBaza: dict
        ? {
            bazaUsd: dict.bazaUsd,
            basis: dict.basis,
            effectiveDate: dict.effectiveDate,
            // Law 5 puts the stale ⚠ where a stale baza actually PRICES a job
            // — the workspace — not only on the dictionary screen. Same
            // 90-day rule as /hisoblash/lugatlar.
            stale: dictStale,
          }
        : null,
      bazaStale: staleFor(i, dictStale),
    };
  });

  const section = (request.section as CalcSectionName | null) ?? null;
  const parts = section ? sectionParts(section) : { customs: true, freight: true, extras: true };

  const groups: WorkspaceGroup[] = groupRows.map((g) => {
    const mine = items.filter((i) => i.groupId === g.id);
    const qty = groupQuantity(mine.map((i) => ({ quantity: i.quantity, unit: i.unit })));
    // The group's own certificate answer wins; a group that says nothing
    // inherits the request's — a sborniy truck mixes senders, and one
    // certificate-less sender must not flip the whole declaration.
    const effectiveCertificate = g.hasCertificate ?? request.hasCertificate;
    // Through the SHARED mapper (pricing.ts): the live browser recompute
    // builds its PricedGroup the same way, and the parameter name forces the
    // EFFECTIVE certificate on both — the raw override would silently drop
    // the add-duty from whichever side picked it.
    const priced = pricedGroupOf({
      seq: g.seq,
      label: g.label,
      tnvedCode: g.tnvedCode,
      dutyPct: toNum(g.dutyPct),
      vatPct: toNum(g.vatPct),
      feeUsd: toNum(g.feeUsd),
      // Stored NULL reads as 'advalor' — every group sealed before 0091
      // keeps meaning exactly what it meant.
      dutyMode: (g.dutyMode as DutyMode | null) ?? 'advalor',
      dutySpecific: toNum(g.dutySpecific),
      dutyUnit: (g.dutyUnit as DutyUnit | null) ?? null,
      excisePct: toNum(g.excisePct),
      // 0131: the specific excise, «$ har birlikka» — the engine prices it by
      // the row's measure in this unit (pricing.ts).
      exciseSpecific: toNum(g.exciseSpecific),
      exciseUnit: (g.exciseUnit as DutyUnit | null) ?? null,
      effectiveCertificate,
      dutyFree: g.dutyFree,
      vatFree: g.vatFree,
    });
    const dictRates = g.tnvedCode ? rates.get(g.tnvedCode.trim()) : undefined;
    // P2.3: the first deeper row whose law differs from the one pricing this
    // group — the book's answer for the code, else the group's own law.
    const reference =
      dictRates ??
      (priced.dutyPct !== null && priced.vatPct !== null
        ? {
            dutyPct: priced.dutyPct,
            vatPct: priced.vatPct,
            dutyMode: priced.dutyMode,
            dutySpecific: priced.dutySpecific,
            dutyUnit: priced.dutyUnit,
          }
        : null);
    const hidden =
      g.tnvedCode && reference
        ? (deeper.get(g.tnvedCode.trim()) ?? []).find((row) => lawOffBook(reference, row))
        : undefined;
    return {
      id: g.id,
      ...priced,
      hasCertificate: g.hasCertificate,
      effectiveCertificate,
      requestCertificate: request.hasCertificate,
      rateSource: (g.rateSource as 'dictionary' | 'typed' | null) ?? null,
      aiProposed: g.aiProposed,
      aiConfidence: (g.aiConfidence as 'high' | 'medium' | 'low' | null) ?? null,
      aiDutyPct: toNum(g.aiDutyPct),
      confirmedAt: g.confirmedAt,
      confirmedByName: g.confirmedBy ? (confirmers.get(g.confirmedBy) ?? null) : null,
      confirmVia: (g.confirmVia as 'single' | 'bulk' | null) ?? null,
      confirmedWarnings: (g.confirmedWarnings as CalcWarningKind[] | null) ?? null,
      warnings: warningsForGroup({
        dictionaryRates: dictRates
          ? {
              dutyPct: dictRates.dutyPct,
              vatPct: dictRates.vatPct,
              feeUsd: dictRates.feeUsd,
              dutyMode: dictRates.dutyMode,
              dutySpecific: dictRates.dutySpecific,
              dutyUnit: dictRates.dutyUnit,
            }
          : null,
        dictionaryNote: dictRates?.note ?? null,
        rateSource: (g.rateSource as 'dictionary' | 'typed' | null) ?? null,
        dutyPct: toNum(g.dutyPct),
        vatPct: toNum(g.vatPct),
        dutyMode: priced.dutyMode,
        dutySpecific: priced.dutySpecific,
        aiProposed: g.aiProposed,
        aiConfidence: (g.aiConfidence as 'high' | 'medium' | 'low' | null) ?? null,
        aiDutyPct: toNum(g.aiDutyPct),
        dutyUnit: priced.dutyUnit,
        headingHidesLaws: hidden !== undefined,
        exciseUnanswered: exciseMayApply(g.tnvedCode) && !exciseAnswered(priced),
        items: mine.map((i) => ({
          hasDictionaryBaza: i.dictionaryBaza !== null,
          bazaSource: i.bazaSource,
          bazaUsd: i.bazaUsd,
          bazaBasis: i.bazaBasis,
          dictionaryBaza: i.dictionaryBaza
            ? { bazaUsd: i.dictionaryBaza.bazaUsd, basis: i.dictionaryBaza.basis }
            : null,
          bazaReason: i.bazaReason,
        })),
      }),
      note: g.note,
      items: mine,
      quantity: qty.quantity,
      unit: qty.unit,
      weightKg: groupMeasure(mine.map((i) => i.weightKg)),
      volumeM3: groupMeasure(mine.map((i) => i.volumeM3)),
      customs: customsFor(priced, mine),
      dictionaryRates: dictRates
        ? {
            dutyPct: dictRates.dutyPct,
            vatPct: dictRates.vatPct,
            feeUsd: dictRates.feeUsd,
            dutyMode: dictRates.dutyMode,
            dutySpecific: dictRates.dutySpecific,
            dutyUnit: dictRates.dutyUnit,
            matchedCode: dictRates.tnvedCode,
            effectiveDate: dictRates.effectiveDate,
            note: dictRates.note,
          }
        : null,
      lgotaLast: (g.tnvedCode && lgotaLast.get(g.tnvedCode.trim())) || null,
      lgotas: (g.tnvedCode && lgotas.get(g.tnvedCode.trim())) || [],
      codeHeading: hidden
        ? {
            code: hidden.tnvedCode,
            dutyPct: hidden.dutyPct,
            vatPct: hidden.vatPct,
            dutyMode: hidden.dutyMode,
            dutySpecific: hidden.dutySpecific,
            dutyUnit: hidden.dutyUnit,
          }
        : null,
    };
  });

  const weightKg = toNum(request.weightKg);
  const volumeM3 = toNum(request.volumeM3);

  // Freight is not computed at all for a rastamojka quote. A zero freight
  // line and no freight line total the same and read very differently on a
  // sheet the client holds.
  const freight = parts.freight
    ? freightFor(tariff, {
        zone: request.freightZone,
        weightKg,
        volumeM3,
        overrideDensity: opts.overrideDensity ?? null,
      })
    : null;

  // The per-declaration fee (VMQ-55) and the request-grain sum, through the
  // ONE pure assembly the live browser recompute also runs (`requestCustomsFor`
  // — no partial sums, fee only when every group prices).
  const feeOverrideUsd = toNum(request.feeOverrideUsd);
  const assembled = parts.customs
    ? requestCustomsFor({
        customs: groups.map((g) => g.customs),
        ungroupedCount: items.filter((i) => i.groupId === null).length,
        bhmUzs,
        fxUzsPerUsd,
        feeOverrideUsd,
      })
    : null;
  const fee = assembled?.fee ?? null;
  const customsUsd = parts.customs ? assembled!.customsUsd : 0;
  const extrasUsd = extraRows.reduce((sum, e) => sum + Number(e.amountUsd), 0);

  const totals =
    section && customsUsd !== null && (!parts.freight || freight?.ok)
      ? totalsFor({
          section,
          customsUsd,
          freightUsd: freight?.ok ? freight.listUsd : 0,
          extrasUsd,
          discountUsd: opts.discountUsd ?? 0,
          weightKg,
          volumeM3,
        })
      : null;

  const groupKg = groupMeasure(groups.map((g) => g.weightKg));
  const groupM3 = groupMeasure(groups.map((g) => g.volumeM3));
  /**
   * Is the Σ above the WHOLE of what it is being compared against?
   *
   * `groupMeasure` returns the sum of whatever items carry the measure and
   * null only when none do, so a partially-measured request produces a
   * partial Σ that LOOKS like a total — and `disagrees` then fires on the
   * shortfall. Two ways to be partial: an item with no figure, and an item
   * in no group at all, which is the normal state of every request the VED
   * is half-way through coding. Both make the two sides incomparable, and
   * «not yet» is the honest answer, not «they disagree».
   *
   * The module already decided this one file over: `groupPerUnit`
   * (calc/history.ts) refuses unless EVERY item carries the measure, because
   * dividing by a partial Σ «prints roughly three times the true rate». This
   * is the same arithmetic and now the same rule.
   */
  const covered = (pick: (i: WorkspaceItem) => number | null) =>
    items.length > 0 && items.every((i) => i.groupId !== null && pick(i) !== null);

  return {
    requestId,
    rev: request.rev,
    handsoffRev: request.handsoffRev,
    bhmUzs,
    fxUzsPerUsd,
    fxDate: fx?.effectiveDate ?? null,
    section,
    parts,
    weightKg,
    volumeM3,
    // Every item, grouped or not: a Σ over some of the lines is not the
    // shipment's (linesVolumeM3 is all-or-nothing for exactly this reason).
    volumeFromLines: volumeIsLinesSum(volumeM3, items),
    density: weightKg !== null && volumeM3 !== null && volumeM3 > 0 ? weightKg / volumeM3 : null,
    freightZone: request.freightZone,
    // A request already on a zone no longer offered (a mistyped one, docs/TARIF-ROYXAT.md D6) keeps it as an
    // option: a select that cannot render the stored value shows «— tanlang —» over a job that still prices and
    // seals from that zone's rows (judge MR-6, #171's shape). Picking it again is refused by `setFreightZone`.
    zones: request.freightZone && !zones.includes(request.freightZone) ? [...zones, request.freightZone] : zones,
    guessedZone: guessedZoneFor(request.fromCity, zones),
    fromCity: request.fromCity,
    groups,
    ungrouped: items.filter((i) => i.groupId === null),
    extras: extraRows.map((e) => ({
      id: e.id,
      seq: e.seq,
      costTypeId: e.costTypeId,
      label: e.label,
      amountUsd: Number(e.amountUsd),
      note: e.note,
    })),
    costTypeOptions: costTypeRows,
    freight,
    customsUsd,
    extrasUsd,
    hasCertificate: request.hasCertificate,
    fee,
    feeOverrideUsd,
    totals,
    blockers: blockersFor({ section, parts, groups, items, freight, fee, totals }),
    reconcile: {
      groupKg,
      groupM3,
      // Freight reads the REQUEST's totals and customs reads the GROUPS', so
      // nothing else would tell the VED the two disagree — but only once
      // both sides are measuring the same cargo.
      //
      // The VOLUME alone (2026-10-09, judge MR-8). A line's weight is NETTO
      // (the baza and the per-kg floor are declared on it) and the shipment's
      // is BRUTTO (the truck carries the cartons too), so Σ lines sits 5-15 %
      // under the request's kg BY CONSTRUCTION — compared at 1 %, the warning
      // stood on every complete job, and a warning that is always on is read
      // by nobody. Cubic metres are one measure on both sides.
      mismatch: covered((i) => i.volumeM3) && disagrees(groupM3, volumeM3),
    },
    sealedVersion: sealed,
    aiConfigured: aiConfigured(),
    aiRunningSince: aiClaimLive(request.aiProposalStartedAt) ? request.aiProposalStartedAt : null,
    completedAt: request.completedAt,
  };
}

const disagrees = (a: number | null, b: number | null) =>
  a !== null && b !== null && b > 0 && Math.abs(a - b) / b > 0.01;

/**
 * UZS per one USD on the day — the fee scale is written in so'm and this
 * screen prices in USD. Deliberately NOT `costing.rateFor`: that one falls
 * back to the earliest row ever recorded (a cost predating the rate book
 * still has to convert into something), and this module's rule is that a
 * missing rate is a refusal, never an invented number.
 */
export async function uzsPerUsd(date: string): Promise<{ rate: number; effectiveDate: string } | null> {
  const [hit] = await db
    .select({ rateToUsd: fxRates.rateToUsd, effectiveDate: fxRates.effectiveDate })
    .from(fxRates)
    .where(and(eq(fxRates.currency, 'UZS'), lte(fxRates.effectiveDate, date)))
    .orderBy(desc(fxRates.effectiveDate))
    .limit(1);
  if (!hit) return null;
  const usdPerUzs = Number(hit.rateToUsd);
  // The rate's own DAY rides beside it (P2.6): «÷ 12 650 (kurs 09.10.2026)»
  // is the line that lets the VED see a stale rate before the client does.
  return usdPerUzs > 0 ? { rate: 1 / usdPerUzs, effectiveDate: String(hit.effectiveDate) } : null;
}

function blockersFor(w: {
  section: CalcSectionName | null;
  parts: { customs: boolean; freight: boolean; extras: boolean };
  groups: WorkspaceGroup[];
  items: WorkspaceItem[];
  freight: FreightResult | null;
  fee: FeeResult | null;
  totals: ReturnType<typeof totalsFor> | null;
}): SealBlocker[] {
  const out: SealBlocker[] = [];
  if (!w.section) out.push({ kind: 'section_missing' });

  if (w.parts.customs) {
    if (w.groups.length === 0) out.push({ kind: 'no_groups' });
    const ungrouped = w.items.filter((i) => i.groupId === null).length;
    if (ungrouped > 0) out.push({ kind: 'ungrouped_items', count: ungrouped });
    // Law 1: an unconfirmed group is still the model's opinion.
    const unconfirmed = w.groups.filter((g) => g.confirmedAt === null).length;
    if (unconfirmed > 0) out.push({ kind: 'groups_unconfirmed', count: unconfirmed });
    for (const g of w.groups) {
      if (!g.customs.ok) {
        out.push({
          kind: 'customs',
          groupSeq: g.seq,
          groupLabel: g.label,
          reason: g.customs.reason,
          itemLabel: g.customs.itemLabel,
          itemSeq: g.customs.itemSeq,
          unit: g.customs.unit,
          half: g.customs.half,
          rate: g.customs.rate,
        });
      }
    }
  } else if (w.groups.length > 0) {
    // A yolkira quote that carries customs groups is a section chosen wrongly.
    out.push({ kind: 'customs_on_yolkira' });
  }

  if (w.parts.freight && w.freight && !w.freight.ok) {
    out.push({ kind: 'freight', reason: w.freight.reason });
  }
  if (w.fee && !w.fee.ok) out.push({ kind: 'fee', reason: w.fee.reason });
  if (w.totals && !w.totals.ok) out.push({ kind: 'totals', reason: w.totals.reason });
  return out;
}

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

/** Every write refuses once the request is closed — a sealed price is a fact. */
async function assertOpen(requestId: string): Promise<typeof calcRequests.$inferSelect> {
  const row = await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, requestId) });
  if (!row) throw new CalcError('not_found');
  if (row.completedAt) throw new CalcError('already_closed');
  return row;
}

export async function setFreightZone(requestId: string, zone: string | null, ctx: AuditContext) {
  const zones = await tariffZones(onDate());
  if (zone !== null && !zones.includes(zone)) throw new CalcError('zone_unknown');
  await mutateRequest(requestId, async (tx) => {
    await tx.update(calcRequests).set({ freightZone: zone }).where(eq(calcRequests.id, requestId));
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      after: { freightZone: zone },
    });
  });
}

/**
 * The cargo facts a QUOTE cannot be made without — typed by the VED.
 *
 * The owner's report, and it is the one that made the whole module dead-end
 * for him: «agar AI kub kilolarni bermagan bo'lsa lekin materiallarda bo'lsa,
 * ularni VED hodimi o'zi kirgiza olmayabti». The screen has printed
 * «⚠ Yetishmayapti: og'irlik, hajm» since phase A and offered NOTHING to fill
 * it: the request's own weight, volume and route arrive from the bot's
 * reading and nowhere else, so a photograph the model could not read left a
 * job that could never be priced — freight has no density and the band lookup
 * has no answer — and the only way out was «Готово» with a typed figure.
 * `setFreightZone` next door was the shape of the missing door all along.
 *
 * NOT a confirmation clear: a ✅ blesses a group's RATES and BAZAS, and the
 * shipment's weight is neither. It DOES move the rev clock, because it moves
 * what a seal would seal — the freight band is looked up at the arrived
 * density (#764).
 */
export async function setCargoFacts(
  requestId: string,
  input: {
    fromCity: string | null;
    toCity: string | null;
    weightKg: number | null;
    volumeM3: number | null;
  },
  ctx: AuditContext,
): Promise<void> {
  const patch = cargoPatchOf(input);
  await mutateRequest(requestId, async (tx) => {
    await tx.update(calcRequests).set(patch).where(eq(calcRequests.id, requestId));
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      after: { cargoFacts: patch },
    });
  });
}

/**
 * The cargo facts' one validation, as a PATCH: only the keys present are
 * returned, each in its column's shape. `setCargoFacts` posts all four;
 * `saveTable`'s `cargo` (the add door, docs/SAKKIZ-R3.md K15) posts only what
 * a table answer set, so an absent key is untouched there.
 */
export function cargoPatchOf(input: {
  fromCity?: string | null;
  toCity?: string | null;
  weightKg?: number | null;
  volumeM3?: number | null;
}): { fromCity?: string | null; toCity?: string | null; weightKg?: string | null; volumeM3?: string | null } {
  mustBeNumber(input.weightKg, input.volumeM3);
  for (const v of [input.weightKg, input.volumeM3]) {
    if (v === null || v === undefined) continue;
    if (!(v > 0)) throw new CalcError('measure_positive');
    // numeric(12,3) holds nine whole digits; past it the UPDATE dies 22003
    // as a white page rather than as a sentence (#867's rule).
    if (v >= 1e9) throw new CalcError('bad_number');
  }
  const city = (raw: string | null) => (raw ?? '').trim().slice(0, 120) || null;
  const measure = (v: number | null) => (v === null ? null : v.toFixed(3));
  return {
    ...(input.fromCity !== undefined ? { fromCity: city(input.fromCity) } : {}),
    ...(input.toCity !== undefined ? { toCity: city(input.toCity) } : {}),
    ...(input.weightKg !== undefined ? { weightKg: measure(input.weightKg) } : {}),
    ...(input.volumeM3 !== undefined ? { volumeM3: measure(input.volumeM3) } : {}),
  };
}

export async function createGroup(
  requestId: string,
  input: { label: string; tnvedCode?: string | null },
  ctx: AuditContext,
): Promise<string> {
  return mutateRequest(requestId, async (tx) => {
    const seq = await nextSeq(tx, calcGroups, requestId);
    const [row] = await tx
      .insert(calcGroups)
      .values({
        requestId,
        seq,
        label: input.label.trim() || '—',
        tnvedCode: input.tnvedCode?.trim() || null,
      })
      .returning({ id: calcGroups.id });
    await writeAudit(tx, ctx, {
      entityType: 'calc_group',
      entityId: row!.id,
      action: 'create',
      after: { requestId, ...input },
    });
    return row!.id;
  });
}

/**
 * Deleting a group RE-PARENTS its items rather than orphaning them.
 *
 * The FK is `ON DELETE SET NULL`, so the cargo survives either way — but it
 * survives as «ungrouped», which is a seal blocker with a count on it, and
 * that is the only version a person can act on.
 */
export async function deleteGroup(groupId: string, ctx: AuditContext) {
  const group = await db.query.calcGroups.findFirst({ where: eq(calcGroups.id, groupId) });
  if (!group) throw new CalcError('not_found');
  await mutateRequest(group.requestId, async (tx) => {
    await tx.delete(calcGroups).where(eq(calcGroups.id, groupId));
    await writeAudit(tx, ctx, {
      entityType: 'calc_group',
      entityId: groupId,
      action: 'delete',
      before: { requestId: group.requestId, label: group.label },
    });
  });
}

export async function moveItemToGroup(
  requestId: string,
  itemSeq: number,
  groupId: string | null,
  ctx: AuditContext,
) {
  await mutateRequest(requestId, async (tx) => {
    if (groupId) {
      const [group] = await tx
        .select({ requestId: calcGroups.requestId })
        .from(calcGroups)
        .where(eq(calcGroups.id, groupId));
      // Re-proved server-side: a hand-posted id must not move cargo between
      // two customers' calculations.
      if (!group || group.requestId !== requestId) throw new CalcError('group_foreign');
    }
    const [was] = await tx
      .select({ groupId: calcRequestItems.groupId })
      .from(calcRequestItems)
      .where(and(eq(calcRequestItems.requestId, requestId), eq(calcRequestItems.seq, itemSeq)));
    const [moved] = await tx
      .update(calcRequestItems)
      .set({ groupId })
      .where(and(eq(calcRequestItems.requestId, requestId), eq(calcRequestItems.seq, itemSeq)))
      .returning({ id: calcRequestItems.id });
    // Both ends of the move: a group that gained or lost cargo is a group whose
    // customs figure changed, so neither may keep a ✅ from before it did.
    if (moved) {
      const ends = [groupId, was?.groupId && was.groupId !== groupId ? was.groupId : null].filter(
        (v): v is string => !!v,
      );
      await unconfirmInTx(tx, ends);
    }
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      after: { itemSeq, groupId },
    });
  });
}

/**
 * The group's rates.
 *
 * `source` is the fence law 1 rests on: the column's CHECK allows
 * 'dictionary' and 'typed' and NOTHING else, so a model's estimate has
 * nowhere to land however the call arrives. Changing a rate also clears the
 * confirmation — the person who confirmed did not confirm these numbers.
 *
 * `source` is DERIVED when the caller does not state it (2026-10-09, judge
 * TT-6 — the ⚙ action used to hardcode 'typed'). A group the BOOK wrote stays
 * the book's while the law posted is the law it holds: ticking «QQSdan ozod»,
 * pressing «lgota (o'tgan safar)», answering the excise or the certificate
 * changes no rate, and re-stamping 'typed' over it silenced `rate_noted` (the
 * law's own condition) and offered «lug'atga yozish» for a number the book
 * already had. Only a changed code, percentage or shape is a person's typing.
 */
export async function setGroupRates(
  groupId: string,
  input: {
    tnvedCode: string | null;
    dutyPct: number | null;
    vatPct: number | null;
    dutyFree: boolean;
    vatFree: boolean;
    /** Absent = derived (above). `pullRatesFromDictionary` states
     * 'dictionary' — it read the book itself. */
    source?: 'dictionary' | 'typed';
    /** Absent = keep the group's stored shape (a rate edit is not a shape
     * edit). 'advalor' explicitly is how the specific half is removed. */
    dutyMode?: DutyMode;
    dutySpecific?: number | null;
    dutyUnit?: DutyUnit | null;
    /**
     * The excise, as ONE shape (0131): all three absent = keep the stored
     * answer; `excisePct` alone (0 = «aksiz yo'q») = ad valorem; a
     * `exciseSpecific` + `exciseUnit` pair = per unit, with `excisePct`
     * null; all three null = unanswered. Both shapes at once is refused.
     */
    excisePct?: number | null;
    exciseSpecific?: number | null;
    exciseUnit?: DutyUnit | null;
    /** Absent = keep; null = «inherit the request»; a boolean = this group's
     * own answer (a sborniy truck mixes senders). */
    hasCertificate?: boolean | null;
    label?: string;
    note?: string | null;
  },
  ctx: AuditContext,
  /** The machine's compare-and-set (`mutateRequest`'s, with its hands-off
   * stamp); a screen passes none. */
  opts: { expectRev?: number; handsOff?: boolean } = {},
) {
  const found = await db.query.calcGroups.findFirst({
    where: eq(calcGroups.id, groupId),
    columns: { requestId: true },
  });
  if (!found) throw new CalcError('not_found');
  mustBeNumber(input.dutyPct, input.vatPct, input.dutySpecific, input.excisePct, input.exciseSpecific);
  for (const pct of [input.dutyPct, input.vatPct, input.excisePct]) {
    if (pct !== null && pct !== undefined && (pct < 0 || pct > 100)) {
      throw new CalcError('rate_range');
    }
  }
  // numeric(14,4) holds ten whole digits; past it the UPDATE dies 22003 as a
  // white page rather than a sentence (#867's rule).
  if (
    input.exciseSpecific !== undefined &&
    input.exciseSpecific !== null &&
    (input.exciseSpecific < 0 || input.exciseSpecific >= 1e10)
  ) {
    throw new CalcError('rate_range');
  }

  await mutateRequest(found.requestId, async (tx) => {
  // Re-read under the lock — the pool row above only located the request.
  const [group] = await tx.select().from(calcGroups).where(eq(calcGroups.id, groupId));
  if (!group) throw new CalcError('not_found');

  const dutyMode = input.dutyMode ?? ((group.dutyMode as DutyMode | null) ?? 'advalor');
  let dutySpecific =
    input.dutySpecific !== undefined ? input.dutySpecific : toNum(group.dutySpecific);
  let dutyUnit =
    input.dutyUnit !== undefined ? input.dutyUnit : ((group.dutyUnit as DutyUnit | null) ?? null);
  if (dutyMode === 'advalor') {
    // The pair CHECK: an advalor group carries no specific half.
    dutySpecific = null;
    dutyUnit = null;
  } else if (dutySpecific === null || !(dutySpecific >= 0) || dutyUnit === null) {
    throw new CalcError('rate_range');
  }

  // The excise's one shape (0131's CHECKs, said as refusals in words).
  const exciseTouched =
    input.excisePct !== undefined || input.exciseSpecific !== undefined || input.exciseUnit !== undefined;
  let excisePct = toNum(group.excisePct);
  let exciseSpecific = toNum(group.exciseSpecific);
  let exciseUnit = (group.exciseUnit as DutyUnit | null) ?? null;
  if (exciseTouched) {
    excisePct = input.excisePct ?? null;
    exciseSpecific = input.exciseSpecific ?? null;
    exciseUnit = input.exciseUnit ?? null;
    if (excisePct !== null && (exciseSpecific !== null || exciseUnit !== null)) {
      throw new CalcError('excise_shape');
    }
    if ((exciseSpecific === null) !== (exciseUnit === null)) throw new CalcError('excise_shape');
  }
  // A specific excise counts in a unit the row can hold beside its law: kg,
  // the piece counts, or the law's OWN pair — never a second pair (judge S4).
  // Asked of the FINAL law, so a recode under a standing excise is caught too.
  if (exciseUnit !== null && !exciseUnitsFor(dutyUnit).includes(exciseUnit)) {
    throw new CalcError('excise_unit');
  }

  const code = input.tnvedCode?.trim() || null;
  const dutyPctNew = input.dutyPct === null ? null : Number(input.dutyPct.toFixed(3));
  const vatPctNew = input.vatPct === null ? null : Number(input.vatPct.toFixed(3));
  const specificNew = dutySpecific === null ? null : Number(dutySpecific.toFixed(4));
  const lawUnchanged =
    code === ((group.tnvedCode ?? '').trim() || null) &&
    dutyPctNew === toNum(group.dutyPct) &&
    vatPctNew === toNum(group.vatPct) &&
    dutyMode === ((group.dutyMode as DutyMode | null) ?? 'advalor') &&
    specificNew === toNum(group.dutySpecific) &&
    dutyUnit === ((group.dutyUnit as DutyUnit | null) ?? null);
  const source =
    input.source ?? (group.rateSource === 'dictionary' && lawUnchanged ? 'dictionary' : 'typed');

  await tx
    .update(calcGroups)
    .set({
      label: input.label?.trim() || group.label,
      tnvedCode: code,
      dutyPct: input.dutyPct === null ? null : input.dutyPct.toFixed(3),
      vatPct: input.vatPct === null ? null : input.vatPct.toFixed(3),
      // THE GROUP CARRIES NO FEE (audit A2). The declaration's BHM scale
      // pays it once per REQUEST (#858) and `customsFor` was adding this
      // column INSIDE every group on top of it — the same fee twice, or N
      // times on an N-group truck. No screen posts one any more, and saving a
      // group's rates is what clears a legacy number.
      feeUsd: null,
      dutyMode: dutyMode === 'advalor' ? null : dutyMode,
      dutySpecific: dutySpecific === null ? null : dutySpecific.toFixed(4),
      dutyUnit,
      excisePct: excisePct === null ? null : excisePct.toFixed(3),
      exciseSpecific: exciseSpecific === null ? null : exciseSpecific.toFixed(4),
      exciseUnit,
      hasCertificate: input.hasCertificate !== undefined ? input.hasCertificate : group.hasCertificate,
      rateSource: source,
      dutyFree: input.dutyFree,
      vatFree: input.vatFree,
      note: input.note ?? group.note,
      // The SECOND writer of the confirmation clear, and the one a fix aimed
      // at `unconfirm()` alone would miss — all four columns, per the pair
      // CHECK 0089 added.
      confirmedBy: null,
      confirmedAt: null,
      confirmVia: null,
      confirmedWarnings: null,
    })
    .where(eq(calcGroups.id, groupId));

  await writeAudit(tx, ctx, {
    entityType: 'calc_group',
    entityId: groupId,
    action: 'update',
    before: {
      dutyPct: group.dutyPct,
      vatPct: group.vatPct,
      feeUsd: group.feeUsd,
      dutyFree: group.dutyFree,
      vatFree: group.vatFree,
      excisePct: group.excisePct,
      exciseSpecific: group.exciseSpecific,
      exciseUnit: group.exciseUnit,
      hasCertificate: group.hasCertificate,
      rateSource: group.rateSource,
    },
    after: { ...input, rateSource: source },
  });
  }, opts);
}

export async function setItemBaza(
  requestId: string,
  itemSeq: number,
  input: { bazaUsd: number | null; basis: BazaBasis | null; source: 'dictionary' | 'typed' },
  ctx: AuditContext,
) {
  mustBeNumber(input.bazaUsd);
  if (input.bazaUsd !== null && !(input.bazaUsd > 0)) throw new CalcError('baza_positive');
  if (input.basis !== null && !isBazaBasis(input.basis)) throw new CalcError('bad_basis');
  await mutateRequest(requestId, async (tx) => {
    // saveTable's own basis rule (0125), restated for the one door that is
    // not the table: a basis without a price is a CHOICE and stands; a price
    // without a basis is «auto» and takes the law's default from the row's
    // group as it is NOW; null with null clears the whole pair. This door
    // runs no measure pass — like `setGroupRates`, the stored pair
    // reconciles on the next Saqlash.
    let basis = input.basis;
    if (input.bazaUsd !== null && basis === null) {
      const [row] = await tx
        .select({
          dutyUnit: calcGroups.dutyUnit,
          quantity: calcRequestItems.quantity,
          weightKg: calcRequestItems.weightKg,
          measureUnit: calcRequestItems.measureUnit,
          measureQty: calcRequestItems.measureQty,
        })
        .from(calcRequestItems)
        .leftJoin(calcGroups, eq(calcGroups.id, calcRequestItems.groupId))
        .where(and(eq(calcRequestItems.requestId, requestId), eq(calcRequestItems.seq, itemSeq)));
      // The same «avto» the save's measure pass stamps — split, this door
      // stamped «per piece» on a row the pass would have called m².
      basis = autoBasisFor(
        { dutyUnit: row?.dutyUnit ?? null },
        {
          quantity: row?.quantity == null ? null : Number(row.quantity),
          weightKg: row?.weightKg == null ? null : Number(row.weightKg),
          measureUnit: (row?.measureUnit as MeasureUnit | null) ?? null,
          measureQty: row?.measureQty == null ? null : Number(row.measureQty),
        },
      );
    }
    // The stored reason, under the request's lock: this door moves the price
    // and never the code, so an AI recode mark stays (`keepRecodeMark`).
    const [stood] = await tx
      .select({ bazaReason: calcRequestItems.bazaReason })
      .from(calcRequestItems)
      .where(and(eq(calcRequestItems.requestId, requestId), eq(calcRequestItems.seq, itemSeq)));
    const [changed] = await tx
      .update(calcRequestItems)
      .set({
        bazaUsd: input.bazaUsd === null ? null : input.bazaUsd.toFixed(4),
        bazaBasis: basis,
        bazaSource: input.bazaUsd === null ? null : input.source,
        // The whole provenance moves together (0094, widened by 0096):
        // whatever this writes, the number is no longer the import's and no
        // longer a sealed calculation's — leaving either behind is #896's
        // defect, a chip naming a source that did not supply the figure. The
        // ONE exception is the AI recode mark, a fact about the CODE.
        importRowId: null,
        memoryItemId: null,
        bazaReason: keepRecodeMark(stood?.bazaReason, null),
      })
      .where(and(eq(calcRequestItems.requestId, requestId), eq(calcRequestItems.seq, itemSeq)))
      .returning({ groupId: calcRequestItems.groupId });
    // The confirmation was about NUMBERS, and this is one of them. Changing a
    // baza under a confirmed group left the ✅ standing over a figure nobody
    // had looked at — the same rule `setGroupRates` already applies to a rate.
    if (changed?.groupId) await unconfirmInTx(tx, [changed.groupId]);
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      after: { itemSeq, baza: input },
    });
  });
}

/**
 * Take a group's rates from the rates dictionary.
 *
 * The numbers are read HERE and never accepted from the caller: `rate_source`
 * records where a rate came from, and an action that stamps 'dictionary' onto
 * whatever it was handed makes that column a lie.
 */
export async function pullRatesFromDictionary(
  groupId: string,
  ctx: AuditContext,
  /** The proposal tail's compare-and-set, handed on to `setGroupRates`. */
  opts: { expectRev?: number; handsOff?: boolean } = {},
): Promise<void> {
  const group = await db.query.calcGroups.findFirst({ where: eq(calcGroups.id, groupId) });
  if (!group) throw new CalcError('not_found');
  // The lock and the clock ride the delegate: setGroupRates opens the
  // request tx itself.
  const code = (group.tnvedCode ?? '').trim();
  if (!code) throw new CalcError('code_required');

  const hit = (await ratesForCodes([code], onDate())).get(code);
  if (!hit) throw new CalcError('rates_not_in_dictionary');

  await setGroupRates(
    groupId,
    {
      tnvedCode: code,
      dutyPct: hit.dutyPct,
      vatPct: hit.vatPct,
      dutyMode: hit.dutyMode,
      dutySpecific: hit.dutySpecific,
      dutyUnit: hit.dutyUnit,
      dutyFree: group.dutyFree,
      vatFree: group.vatFree,
      source: 'dictionary',
    },
    ctx,
    opts,
  );
}

/**
 * The request's certificate answer — the door the «sertifikat» chip presses.
 *
 * Flipping it re-prices every group that INHERITS it (the additional duty
 * appears or vanishes), so those groups lose their ✅ — the person who
 * confirmed did not confirm these numbers. A group carrying its own answer
 * keeps both its answer and its confirmation.
 */
export async function setRequestCertificate(
  requestId: string,
  hasCertificate: boolean,
  ctx: AuditContext,
) {
  const request = await assertOpen(requestId);
  if (request.hasCertificate === hasCertificate) return;
  await mutateRequest(requestId, async (tx) => {
    await tx
      .update(calcRequests)
      .set({ hasCertificate })
      .where(eq(calcRequests.id, requestId));
    const inheriting = await tx
      .select({ id: calcGroups.id })
      .from(calcGroups)
      .where(and(eq(calcGroups.requestId, requestId), isNull(calcGroups.hasCertificate)));
    await unconfirmInTx(tx, inheriting.map((g) => g.id));
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      before: { hasCertificate: request.hasCertificate },
      after: { hasCertificate },
    });
  });
}

/** The typed per-declaration fee override — null returns to the computed tier. */
export async function setFeeOverride(
  requestId: string,
  feeOverrideUsd: number | null,
  ctx: AuditContext,
) {
  mustBeNumber(feeOverrideUsd);
  if (feeOverrideUsd !== null && feeOverrideUsd < 0) throw new CalcError('rate_range');
  await mutateRequest(requestId, async (tx) => {
    await tx
      .update(calcRequests)
      .set({ feeOverrideUsd: feeOverrideUsd === null ? null : feeOverrideUsd.toFixed(2) })
      .where(eq(calcRequests.id, requestId));
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      after: { feeOverrideUsd },
    });
  });
}

/**
 * Fill every item that has no baza from the dictionary, in one pass.
 *
 * A hit is applied only when its basis is RESOLVABLE on that row — see the
 * rule in the loop (0125). Since the m² box follows the BASIS (`pairUnitFor`)
 * a «plitka» row stored per m² is no longer stranded on an advalor item: the
 * row grows its O'lchov line and refuses «o'lchov yo'q» until the VED types
 * the count. Like `setGroupRates`, this door runs no measure pass — the
 * stored pair reconciles on the next Saqlash.
 */
export async function pullBazasFromDictionary(
  requestId: string,
  ctx: AuditContext,
): Promise<{ filled: number; skipped: number }> {
  await assertOpen(requestId);
  const items = await db
    .select()
    .from(calcRequestItems)
    .where(and(eq(calcRequestItems.requestId, requestId), isNull(calcRequestItems.bazaUsd)));
  if (items.length === 0) return { filled: 0, skipped: 0 };
  const [bazas, groupRows] = await Promise.all([
    bazasFor(items.map((i) => i.name), onDate()),
    db
      .select({ id: calcGroups.id, dutyUnit: calcGroups.dutyUnit })
      .from(calcGroups)
      .where(eq(calcGroups.requestId, requestId)),
  ]);
  const unitByGroup = new Map(groupRows.map((g) => [g.id, g.dutyUnit]));

  const fills: { id: string; groupId: string | null; bazaUsd: number; basis: BazaBasis }[] = [];
  let skipped = 0;
  for (const item of items) {
    const hit = bazas.get(normalise(item.name));
    if (!hit) continue;
    // 0125: a row's own basis is free (his 18a), so the book's unit lands on
    // any row — EXCEPT a row whose unit the VED already chose (an unpriced
    // row's stored basis is always a choice, never a stamp) when the book
    // prices it per something else, and a unit the row's law cannot hold
    // (a pair unit on a juft/litr/m² code). Both are counted and reported.
    const chosen = (item.bazaBasis as BazaBasis | null) ?? null;
    const law = item.groupId !== null ? (unitByGroup.get(item.groupId) ?? null) : null;
    const resolvable = (chosen === null || hit.basis === chosen) && !basisConflicts(law, hit.basis);
    if (!resolvable) {
      skipped += 1;
      continue;
    }
    fills.push({ id: item.id, groupId: item.groupId, bazaUsd: hit.bazaUsd, basis: hit.basis });
  }
  if (fills.length === 0) return { filled: 0, skipped };

  await mutateRequest(requestId, async (tx) => {
    // The reasons as they stand under the lock — never the pool read above:
    // a person who recoded a row meanwhile has already cleared its mark.
    const stood = await tx
      .select({ id: calcRequestItems.id, bazaReason: calcRequestItems.bazaReason })
      .from(calcRequestItems)
      .where(inArray(calcRequestItems.id, fills.map((f) => f.id)));
    const reasonOf = new Map(stood.map((r) => [r.id, r.bazaReason]));
    for (const f of fills) {
      await tx
        .update(calcRequestItems)
        // The provenance goes with the price it explained (0094): a row the
        // dictionary just re-priced is no longer wearing the import's
        // number, and a stale `import_row_id` would keep the «📥 taxmin»
        // chip on a baza the book supplied. The pull never moves a code, so
        // an AI recode mark stays (`keepRecodeMark`).
        .set({
          bazaUsd: f.bazaUsd.toFixed(4),
          bazaBasis: f.basis,
          bazaSource: 'dictionary',
          importRowId: null,
          memoryItemId: null,
          bazaReason: keepRecodeMark(reasonOf.get(f.id), null),
        })
        .where(and(eq(calcRequestItems.id, f.id), isNull(calcRequestItems.bazaUsd)));
    }
    // The same rule `setItemBaza` applies one item at a time. A baza is one
    // of the numbers the ✅ was about, and filling a blank one changes the
    // group's customs figure exactly as retyping one does.
    await unconfirmInTx(tx, fills.map((f) => f.groupId).filter((v): v is string => !!v));
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      after: { bazasPulled: fills.length, bazasSkipped: skipped },
    });
  });
  return { filled: fills.length, skipped };
}

export async function confirmGroup(
  groupId: string,
  ctx: AuditContext,
  /**
   * WHICH DOOR pressed it (audit A18).
   *
   * The phone card and the desktop row call the same function, and the record
   * used to say 'single' for both — so a ✅ that was pressed beside the duty,
   * the VAT and the ✨ chips and a ✅ pressed on a card that shows none of
   * them read identically to phase E1. They are different facts about how
   * carefully a rate was blessed, and E1 exists to measure exactly that.
   * Required since P6: a default ahead of `sawRev` would make every caller
   * spell it anyway.
   */
  via: 'single' | 'phone',
  /**
   * The revision the VED's SCREEN was drawn at (docs/SAKKIZ-R3.md §10A, P6).
   * REQUIRED, never optional: an optional one fails open (#790), and a
   * required one made every caller a compile error that named itself.
   */
  sawRev: number,
) {
  const group = await db.query.calcGroups.findFirst({ where: eq(calcGroups.id, groupId) });
  if (!group) throw new CalcError('not_found');
  // What stood on the screen at this moment, recorded now because it cannot
  // be recovered later: the dictionaries move, so re-deriving the warnings a
  // month from now asks a different question about a different world.
  const warnings = await warningsNow(group.requestId);
  await mutateRequest(group.requestId, async (tx, locked) => {
    // A seller's addition written after the screen was drawn (P6): the ✅
    // would bless figures the VED never saw as «what stood on the screen».
    // First, under the lock, before anything is written.
    await refuseIfAmendedSinceInTx(tx, group.requestId, sawRev);
    // The clock: a save committing after the warnings were computed makes
    // that list a description of numbers that no longer stand — refuse, the
    // screen re-renders, the person presses again over the truth.
    if (locked.rev !== warnings.rev) throw new CalcError('conflict');
    const [row] = await tx
      .update(calcGroups)
      .set({
        confirmedBy: ctx.actorId ?? null,
        confirmedAt: new Date(),
        confirmVia: via,
        confirmedWarnings: warnings.byGroup.get(groupId) ?? [],
      })
      // A re-press is a no-op, never a re-stamp: the first press's who/when/
      // warnings are the record E1 reads.
      .where(and(eq(calcGroups.id, groupId), isNull(calcGroups.confirmedAt)))
      .returning({ id: calcGroups.id });
    if (row) {
      await writeAudit(tx, ctx, {
        entityType: 'calc_group',
        entityId: groupId,
        action: 'update',
        after: { confirmed: true },
      });
    }
  });
}

export async function confirmAllGroups(
  requestId: string,
  ctx: AuditContext,
  /** The revision the VED's screen was drawn at — required (P6, §10A). */
  sawRev: number,
): Promise<number> {
  const warnings = await warningsNow(requestId);
  // ONE transaction under the request lock, with the SAME clock check as the
  // single door — bulk is the COMMON press, and a save landing between the
  // warnings compute and the stamps would otherwise record lists describing
  // numbers that no longer stand (the drift E1's record exists to prevent).
  const rows = await mutateRequest(requestId, async (tx, locked) => {
    // The single door's P6 refusal, at the same place: a bulk ✅ over a
    // seller's addition the screen never showed blesses all of it at once.
    await refuseIfAmendedSinceInTx(tx, requestId, sawRev);
    if (locked.rev !== warnings.rev) throw new CalcError('conflict');
    const pending = await tx
      .select({ id: calcGroups.id })
      .from(calcGroups)
      .where(and(eq(calcGroups.requestId, requestId), isNull(calcGroups.confirmedAt)));
    const now = new Date();
    const out: { id: string }[] = [];
    for (const group of pending) {
      // Per group, because the list each one was confirmed over is its own —
      // and 'bulk' is a different act from 'single', which is exactly what
      // the owner's «ko'rmasdan tasdiqlagan» question is about.
      const [row] = await tx
        .update(calcGroups)
        .set({
          confirmedBy: ctx.actorId ?? null,
          confirmedAt: now,
          confirmVia: 'bulk',
          confirmedWarnings: warnings.byGroup.get(group.id) ?? [],
        })
        .where(and(eq(calcGroups.id, group.id), isNull(calcGroups.confirmedAt)))
        .returning({ id: calcGroups.id });
      if (row) out.push(row);
    }
    if (out.length > 0) {
      await writeAudit(tx, ctx, {
        entityType: 'calc_request',
        entityId: requestId,
        action: 'update',
        after: { confirmedGroups: out.length },
      });
    }
    return out;
  });
  return rows.length;
}

export async function saveExtra(
  requestId: string,
  input: { id?: string; costTypeId: string | null; label: string; amountUsd: number; note: string | null },
  ctx: AuditContext,
): Promise<string> {
  mustBeNumber(input.amountUsd);
  if (!(input.amountUsd >= 0)) throw new CalcError('amount_range');
  const label = input.label.trim();
  if (!label) throw new CalcError('label_required');

  return mutateRequest(requestId, async (tx) => {
    if (input.id) {
      const [existing] = await tx.select().from(calcExtras).where(eq(calcExtras.id, input.id));
      if (!existing || existing.requestId !== requestId) throw new CalcError('not_found');
      await tx
        .update(calcExtras)
        .set({
          costTypeId: input.costTypeId,
          label,
          amountUsd: input.amountUsd.toFixed(2),
          note: input.note,
        })
        .where(eq(calcExtras.id, input.id));
      await writeAudit(tx, ctx, { entityType: 'calc_extra', entityId: input.id, action: 'update', after: input });
      return input.id;
    }

    const seq = await nextSeq(tx, calcExtras, requestId);
    const [row] = await tx
      .insert(calcExtras)
      .values({
        requestId,
        seq,
        costTypeId: input.costTypeId,
        label,
        amountUsd: input.amountUsd.toFixed(2),
        note: input.note,
      })
      .returning({ id: calcExtras.id });
    await writeAudit(tx, ctx, { entityType: 'calc_extra', entityId: row!.id, action: 'create', after: input });
    return row!.id;
  });
}

export async function deleteExtra(extraId: string, ctx: AuditContext) {
  const extra = await db.query.calcExtras.findFirst({ where: eq(calcExtras.id, extraId) });
  if (!extra) throw new CalcError('not_found');
  await mutateRequest(extra.requestId, async (tx) => {
    await tx.delete(calcExtras).where(eq(calcExtras.id, extraId));
    await writeAudit(tx, ctx, {
      entityType: 'calc_extra',
      entityId: extraId,
      action: 'delete',
      before: { label: extra.label, amountUsd: extra.amountUsd },
    });
  });
}

/**
 * Land a model proposal as draft groups. Refuses once anything is confirmed.
 *
 * Only the blocks the proposal is ABOUT are replaced (2026-10-09, P2.10d): a
 * block holding a CODED row — a code from the sealed memory, the intake's
 * book or a person — stays with its law, its lgota and its certificate, and a
 * proposed code that matches it joins it rather than minting a twin. It used
 * to delete every group and re-create the model's, so the memory's 6403
 * became the model's 6402 and a VED's typed lgota on an unconfirmed block
 * died with the block. A draft with no code places nothing: the row stays
 * ungrouped, where the sweep and the blocker can see it.
 */
export async function applyProposal(
  requestId: string,
  drafts: DraftGroup[],
  ctx: AuditContext,
  /**
   * The machine's compare-and-set (K14): `proposeGroups` hands the revision
   * its claim was taken at. A person's save inside a claim that went stale
   * mid-call (`AI_CLAIM_STALE_MS`) is then `conflict`, never deleted and
   * re-grouped under them. The screen's ✨ passes none. `handsOff`: the
   * machine's own write moves the hands-off stamp with the clock.
   */
  opts: { expectRev?: number; handsOff?: boolean } = {},
): Promise<{ rev: number }> {
  const rev = await db.transaction(async (tx) => {
    // Its OWN flow holds the AI claim it would otherwise refuse on; the lock
    // still serializes it against saves (it deletes and recreates groups —
    // unlocked, a concurrent save's items UPDATE hits a deleted group's FK
    // and the whole save dies with a raw 23503).
    const locked = await lockRequestInTx(tx, requestId, { ignoreAiClaim: true });
    if (opts.expectRev !== undefined && locked.rev !== opts.expectRev) throw new CalcError('conflict');
    const confirmed = await tx
      .select({ id: calcGroups.id })
      .from(calcGroups)
      .where(and(eq(calcGroups.requestId, requestId), sql`${calcGroups.confirmedAt} IS NOT NULL`))
      .limit(1);
    if (confirmed.length > 0) throw new CalcError('groups_confirmed');

    const standing = await tx
      .select({ id: calcGroups.id, seq: calcGroups.seq, tnvedCode: calcGroups.tnvedCode })
      .from(calcGroups)
      .where(eq(calcGroups.requestId, requestId));
    const holders = await tx
      .select({ groupId: calcRequestItems.groupId })
      .from(calcRequestItems)
      .where(
        and(
          eq(calcRequestItems.requestId, requestId),
          sql`${calcRequestItems.groupId} IS NOT NULL`,
          sql`btrim(coalesce(${calcRequestItems.tnvedCode}, '')) <> ''`,
        ),
      );
    const kept = new Set(holders.map((h) => h.groupId!));
    const drop = standing.filter((g) => !kept.has(g.id)).map((g) => g.id);
    if (drop.length > 0) await tx.delete(calcGroups).where(inArray(calcGroups.id, drop));
    const keptByCode = new Map<string, string>();
    for (const g of standing) {
      const code = (g.tnvedCode ?? '').trim();
      if (kept.has(g.id) && code && !keptByCode.has(code)) keptByCode.set(code, g.id);
    }

    let seq = standing.filter((g) => kept.has(g.id)).reduce((m, g) => Math.max(m, g.seq), 0) + 1;
    for (const draft of drafts) {
      const code = (draft.tnvedCode ?? '').trim();
      if (!code || draft.itemSeqs.length === 0) continue;
      const home = keptByCode.get(code);
      if (home) {
        await tx
          .update(calcRequestItems)
          .set({ groupId: home })
          .where(and(eq(calcRequestItems.requestId, requestId), inArray(calcRequestItems.seq, draft.itemSeqs)));
        continue;
      }
      const [row] = await tx
        .insert(calcGroups)
        .values({
          requestId,
          seq: seq++,
          label: draft.label,
          tnvedCode: draft.tnvedCode,
          aiProposed: draft.aiProposed,
          aiConfidence: draft.confidence,
          // Recorded for phase E's «confirmed over a warning» list. The
          // arithmetic in pricing.ts cannot name this column.
          aiDutyPct: draft.aiDutyPct === null ? null : draft.aiDutyPct.toFixed(3),
          // The model's own words, kept whole (phase E1). A code alone cannot
          // answer «did the VED change anything» — moving one carton between
          // two groups is the commonest correction there is and touches no
          // rate at all, so the MEMBERSHIP has to be in the snapshot. The key
          // is spelled `aiDutyPct` deliberately: `tests/unit/ai-advisory.test`
          // asserts this function never mentions a bare `dutyPct:`, which is
          // law 1's third fence — the model must not be able to reach a
          // number the arithmetic reads.
          aiProposal: {
            tnvedCode: draft.tnvedCode,
            aiDutyPct: draft.aiDutyPct,
            itemSeqs: draft.itemSeqs,
          },
          note: draft.note,
        })
        .returning({ id: calcGroups.id });
      if (draft.itemSeqs.length > 0) {
        await tx
          .update(calcRequestItems)
          .set({ groupId: row!.id })
          .where(
            and(
              eq(calcRequestItems.requestId, requestId),
              inArray(calcRequestItems.seq, draft.itemSeqs),
            ),
          );
      }
    }
    await bumpRevInTx(tx, requestId);
    // The bump is `rev + 1` under this transaction's FOR UPDATE.
    if (opts.handsOff && opts.expectRev !== undefined) {
      await advanceHandsOffInTx(tx, requestId, opts.expectRev, locked.rev + 1);
    }
    return locked.rev + 1;
  });

  await writeAudit(db, ctx, {
    entityType: 'calc_request',
    entityId: requestId,
    action: 'update',
    after: { aiGroups: drafts.length },
  });
  return { rev };
}

// ---------------------------------------------------------------------------
// The seal
// ---------------------------------------------------------------------------

export interface SealedVersion {
  id: string;
  requestId: string;
  versionNo: number;
  sealedAt: Date;
  sealedByName: string | null;
  validUntil: Date;
  expired: boolean;
  section: CalcSectionName;
  customsUsd: number;
  freightUsd: number;
  extrasUsd: number;
  discountUsd: number;
  discountReason: string | null;
  bandOverrideMin: number | null;
  bandOverrideReason: string | null;
  totalUsd: number;
  perM3Usd: number | null;
  perKgUsd: number | null;
  weightKg: number | null;
  volumeM3: number | null;
  freightZone: string | null;
  freightBandMin: number | null;
  freightRate: number | null;
  freightPerKg: boolean | null;
  freightListUsd: number | null;
  breakdown: unknown;
}

export interface SealInput {
  discountUsd: number;
  discountReason: string | null;
  bandOverrideMin: number | null;
  bandOverrideReason: string | null;
  /**
   * The declaration fee the SCREEN showed at the press (P2.6) — a number, or
   * null when the fee was blocked there. `undefined` means the caller did not
   * say (a machine, or a tab opened on the build before this one, judge
   * MR-24) and is never compared: read as null it would refuse every seal
   * from an open tab during the deploy window.
   */
  sawFeeUsd?: number | null;
  /**
   * The revision the VED's SCREEN was drawn at (docs/SAKKIZ-R3.md §10A, P6).
   * REQUIRED, unlike `sawFeeUsd`: the clock CAS below compares the seal's own
   * press-time compute, which already includes a seller's addition that
   * landed after the page loaded — only the screen's revision can tell. A
   * page from an older build cannot call this build's action at all (action
   * ids are per build), so there is no «posted none» case to tolerate.
   */
  sawRev: number;
}

/**
 * Seal the calculation: the one door between a draft and a fact.
 *
 * The version number comes OUT of the closing update rather than being read
 * first, so two people pressing «Muhrlash» at the same second cannot both
 * write version 3 — the second finds no row to close and is told the request
 * is already answered. `getSetting` is read BEFORE the transaction opens,
 * because a pooled call inside `db.transaction` deadlocks the pool.
 */
export async function sealCalc(
  requestId: string,
  input: SealInput,
  ctx: AuditContext,
): Promise<{ versionNo: number; totalUsd: number }> {
  // The two «say why» rules are checked before anything is loaded: they are
  // facts about the request being made, not about the cargo.
  mustBeNumber(input.discountUsd, input.bandOverrideMin);
  if (input.discountUsd < 0) throw new CalcError('amount_range');
  if (input.discountUsd > 0 && !input.discountReason?.trim()) throw new CalcError('discount_reason_required');
  if (input.bandOverrideMin !== null && !input.bandOverrideReason?.trim()) {
    throw new CalcError('band_reason_required');
  }
  if (input.sawFeeUsd !== undefined) mustBeNumber(input.sawFeeUsd);

  // Priced with exactly what is being sealed. The override belongs in the
  // draft, not only here: a load at a density his tariff does not cover
  // refuses, and the override exists to rescue precisely that load — computed
  // afterwards, the blockers would refuse the seal before the override was
  // ever considered, and the button could never be used.
  const workspace = await loadWorkspace(requestId, {
    overrideDensity: input.bandOverrideMin,
    discountUsd: input.discountUsd,
  });
  if (!workspace) throw new CalcError('not_found');
  if (workspace.completedAt) throw new CalcError('already_closed');
  if (!canSeal(workspace)) throw new CalcError('not_ready');

  const section = workspace.section;
  if (!section) throw new CalcError('section_required');
  const parts = sectionParts(section);
  // A band override is a statement about the ROAD (P2.8). A rastamojka seal
  // has none: the override moved no money, yet it was stored on the version
  // and announced to the owner and the accountant as «Tarif bandi
  // o'zgartirildi» — a concession that did not exist. Reproduced first.
  if (!parts.freight && input.bandOverrideMin !== null) throw new CalcError('band_no_freight');
  if (parts.freight && !workspace.freightZone) throw new CalcError('freight_zone_required');
  // The fee the screen showed, against the fee this seal is about to lock
  // (P2.6): the UZS rate or the BHM setting can move between the render and
  // the press, and the seal must not lock a customs figure nobody saw. To
  // the CENT (the kernel's rounding moved some fees by one), null === null,
  // and not at all where the section has no customs half.
  if (parts.customs && input.sawFeeUsd !== undefined) {
    const now = workspace.fee?.ok ? workspace.fee.feeUsd : null;
    const saw = input.sawFeeUsd;
    const same = now === null || saw === null ? now === saw : Math.abs(now - saw) < 0.005;
    if (!same) throw new CalcError('conflict');
  }

  const freight = workspace.freight;
  if (parts.freight && !freight?.ok) throw new CalcError('freight_missing');
  const totals = workspace.totals;
  if (!totals?.ok) throw new CalcError('not_ready');

  const validDays = Number(
    (await getSetting('quote_valid_days')) ?? QUOTE_VALID_DAYS_DEFAULT,
  );
  const validUntil = new Date(Date.now() + validDays * 86_400_000);

  const request = await db.query.calcRequests.findFirst({
    where: eq(calcRequests.id, requestId),
    columns: { supersedesRequestId: true },
  });
  const superseded = request?.supersedesRequestId ?? null;

  const breakdown = {
    groups: workspace.groups.map((g) => ({
      seq: g.seq,
      label: g.label,
      tnvedCode: g.tnvedCode,
      dutyPct: g.dutyPct,
      vatPct: g.vatPct,
      feeUsd: g.feeUsd,
      // VED 2.0: the law's shape rides into the snapshot, so a sealed MAX
      // price goes on explaining its own floor after the dictionary moves.
      // Readers of OLD breakdowns must tolerate their absence (advalor).
      dutyMode: g.dutyMode,
      dutySpecific: g.dutySpecific,
      dutyUnit: g.dutyUnit,
      excisePct: g.excisePct,
      // 0131's specific excise, beside the percentage — absent on every
      // older breakdown, and every reader tolerates that.
      exciseSpecific: g.exciseSpecific,
      exciseUnit: g.exciseUnit,
      hasCertificate: g.effectiveCertificate,
      dutyFree: g.dutyFree,
      vatFree: g.vatFree,
      rateSource: g.rateSource,
      aiProposed: g.aiProposed,
      aiConfidence: g.aiConfidence,
      quantity: g.quantity,
      unit: g.unit,
      weightKg: g.weightKg,
      volumeM3: g.volumeM3,
      customs: g.customs.ok ? g.customs : null,
      items: g.items.map((i) => ({
        seq: i.seq,
        label: i.label,
        quantity: i.quantity,
        weightKg: i.weightKg,
        // Added in phase C, when `PricedItem` had no volume — so the snapshot
        // the migration calls «the whole snapshot … so phase E can compare»
        // could not answer «how many m³ of this item». Since 0125 an m³ baza
        // PRICES from it. Every reader must still tolerate an OLD breakdown
        // that lacks it.
        volumeM3: i.volumeM3,
        bazaUsd: i.bazaUsd,
        bazaBasis: i.bazaBasis,
        bazaSource: i.bazaSource,
        // Phase 3's measure pair — absent on every older breakdown, and
        // every reader tolerates that.
        measureUnit: i.measureUnit,
        measureQty: i.measureQty,
      })),
    })),
    extras: workspace.extras,
    tariffRow: freight?.ok ? freight.band : null,
    density: workspace.density,
    // Round 2 (§7.2.8): the stored m³ IS the Σ of the lines — derived at
    // read time (K13) and recorded here beside the volume the version row
    // carries, because a seal outlives the lines it was read from. Absent
    // on every older breakdown = unknown.
    volumeFromLines: workspace.volumeFromLines,
    // VED 2.0: what the declaration paid VMQ-55, and under which certificate
    // answer. `fee` is inside `customsUsd` already — this is its receipt.
    hasCertificate: workspace.hasCertificate,
    // The fee's RECEIPT, with its inputs (P2.6): the BHM, the rate and the
    // rate's day it was converted at, so a sealed fee explains itself after
    // the setting and the rate book have both moved. Readers of older
    // breakdowns tolerate the absence of all three.
    fee: workspace.fee?.ok
      ? {
          ...workspace.fee,
          bhmUzs: workspace.bhmUzs,
          fxUzsPerUsd: workspace.fxUzsPerUsd,
          fxDate: workspace.fxDate,
        }
      : null,
  };

  // A group is the AI's when the model PROPOSED it — or when the pick RECODED
  // one of its rows (round 2, law-money-4): the declaration's code chose the
  // duty law, and a group minted by that recode's regroup carries
  // `ai_proposed` false, so without the second half it counted as nobody's
  // model. The recode is read off `baza_reason` (`aiRecoded`, one home).
  const aiGroupsSealed = workspace.groups.filter(
    (g) => g.aiProposed || g.items.some((i) => aiRecoded(i.bazaReason)),
  ).length;
  // `aiProposed` and not `aiConfidence` alone: `mergeProposals` mints the
  // orphan group — the cargo the model did not place — with confidence 'low'
  // and `aiProposed: false`, so counting confidence by itself inflates «how
  // much of this was still the model's» by a group nobody's model touched.
  const lowConfidenceSealed = workspace.groups.filter(
    (g) => g.aiProposed && g.aiConfidence === 'low',
  ).length;

  // Phase E1's three counters. A sealed version is immutable and its
  // `breakdown` is a snapshot of numbers — these three are questions about
  // the DICTIONARIES, which will have moved by the time anybody reads them.
  const proposals = await db
    .select({ id: calcGroups.id, aiProposal: calcGroups.aiProposal })
    .from(calcGroups)
    .where(eq(calcGroups.requestId, requestId));
  const proposalById = new Map(proposals.map((p) => [p.id, (p.aiProposal as ProposalSnapshot | null) ?? null]));
  const counters = sealCounters(
    workspace.groups.map((g) => ({
      warnings: g.warnings,
      // Blind = the model proposed it, said so with low confidence, nothing
      // was edited, and the dictionary could not have corrected it.
      blind:
        g.warnings.includes('ai_low_confidence') &&
        unchangedFromProposal(proposalById.get(g.id) ?? null, {
          tnvedCode: g.tnvedCode,
          dutyPct: g.dutyPct,
          itemSeqs: g.items.map((i) => i.seq),
        }),
    })),
  );

  // «🧮 Hisoblatishga yuborish»'s link back (0153, §J1/§J10): may the seal
  // name `calc_request_receipts`? Pooled, so asked HERE, before the
  // transaction (#714), and carried in as the branded ticket — one migration
  // behind it reads «off» and the seal is today's seal.
  const sentFrom = await sentFromOn();

  const result = await db.transaction(async (tx) => {
    // The clock CAS (phase 3): the compute above ran on the pool —
    // loadWorkspace cannot move inside a tx (#714) — so this is where the
    // seal learns whether the workspace it computed still stands. Every
    // mutator bumps `rev` under the same lock; a moved clock means somebody
    // saved between the compute and this line, and sealing the pre-save
    // snapshot would lock a price nobody is looking at onto a client card.
    const locked = await lockRequestInTx(tx, requestId);
    // P6: a seller's addition written after the VED's screen was drawn. The
    // CAS on the next line cannot see it — `workspace` was computed at the
    // PRESS, over the seller's figures — so the seal would lock a price for
    // goods nobody on the screen looked at.
    await refuseIfAmendedSinceInTx(tx, requestId, input.sawRev);
    if (locked.rev !== workspace.rev) throw new CalcError('conflict');
    const closed = await tx
      .update(calcRequests)
      .set({
        completedAt: new Date(),
        completedBy: ctx.actorId ?? null,
        completedVia: 'sealed',
        currentVersionNo: sql`${calcRequests.currentVersionNo} + 1`,
        rev: sql`${calcRequests.rev} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(calcRequests.id, requestId), isNull(calcRequests.completedAt)))
      .returning({
        versionNo: calcRequests.currentVersionNo,
        entityType: calcRequests.entityType,
        entityId: calcRequests.entityId,
        requestedBy: calcRequests.requestedBy,
        taskId: calcRequests.taskId,
      });
    const row = closed[0];
    if (!row) throw new CalcError('already_closed');

    /**
     * THE SEAL CLOSES THE VED'S TASK (audit A20).
     *
     * `endRequest` closes it on the other three endings — Готово, qaytarish,
     * pozitsiyalar — and the seal never did, because it closes the request
     * with its own UPDATE. So every sealed job left a red priority-1 task on
     * the VED's /bugun and in the owner's task counts until somebody pressed
     * «✅ Bajarildi» by hand, which then found no open request to end.
     * MEASURED: five such tasks on a database with five sealed requests.
     */
    if (row.taskId) {
      await tx
        .update(tasks)
        .set({
          status: 'done',
          doneAt: new Date(),
          doneBy: ctx.actorId ?? null,
          result: 'Muhrlandi',
          updatedAt: new Date(),
        })
        .where(and(eq(tasks.id, row.taskId), eq(tasks.status, 'open')));
    }

    const [inserted] = await tx.insert(calcVersions).values({
      requestId,
      versionNo: row.versionNo,
      sealedBy: ctx.actorId!,
      validUntil,
      section,
      weightKg: workspace.weightKg === null ? null : workspace.weightKg.toFixed(3),
      volumeM3: workspace.volumeM3 === null ? null : workspace.volumeM3.toFixed(4),
      density: workspace.density === null ? null : workspace.density.toFixed(4),
      customsUsd: totals.customsUsd.toFixed(2),
      freightUsd: totals.freightUsd.toFixed(2),
      extrasUsd: totals.extrasUsd.toFixed(2),
      totalUsd: totals.totalUsd.toFixed(2),
      perM3Usd: totals.perM3Usd === null ? null : totals.perM3Usd.toFixed(2),
      perKgUsd: totals.perKgUsd === null ? null : totals.perKgUsd.toFixed(4),
      freightZone: freight?.ok ? freight.band.zone : null,
      freightBandMin: freight?.ok ? freight.band.minDensity.toFixed(2) : null,
      freightRate: freight?.ok ? freight.band.priceUsd.toFixed(4) : null,
      freightPerKg: freight?.ok ? freight.band.perKg : null,
      freightListUsd: freight?.ok ? freight.listUsd.toFixed(2) : null,
      bandOverrideMin: input.bandOverrideMin === null ? null : input.bandOverrideMin.toFixed(2),
      bandOverrideReason: input.bandOverrideReason,
      discountUsd: totals.discountUsd.toFixed(2),
      discountReason: input.discountReason,
      aiGroupsSealed,
      lowConfidenceSealed,
      warnedGroups: counters.warnedGroups,
      aiBlindGroups: counters.aiBlindGroups,
      aiRateTakenGroups: counters.aiRateTakenGroups,
      breakdown,
    }).returning({ id: calcVersions.id });

    // A correction ADOPTS the cargo the request it supersedes was measuring
    // (phase E1). Re-pointing at `recalcFromSealed` time was refused: that
    // function inserts a request with no version at all, so the cargo would
    // hang off a PRICELESS request — permanently, if the correction is then
    // abandoned through `endRequest('returned')`. Here there is a price by
    // construction, because this statement runs after the version's INSERT.
    if (superseded) {
      await tx
        .update(receipts)
        // An unconfirmed guess changes hands with the cargo, and the sealer of
        // THIS version may be a different person from the one who was asked
        // about it (0119): asking again is the only way the right VED sees it.
        // A confirmed link keeps its record — nobody is asked twice about an
        // answer.
        .set({
          calcRequestId: requestId,
          calcLinkNotifiedAt: sql`CASE WHEN ${receipts.calcLinkConfirmedAt} IS NULL THEN NULL ELSE ${receipts.calcLinkNotifiedAt} END`,
        })
        .where(eq(receipts.calcRequestId, superseded));
    }

    // The cargo that arrived WHILE this calculation was being worked on
    // (0119). Before this, a prixod confirmed between the request and the seal
    // was never suggested at all — the only stamp doors were the receipt's own
    // confirm and a re-file, and at both moments there was no sealed price to
    // stamp. Inside the seal's transaction on `tx` only (#714), and BEFORE the
    // deals UPDATE below: receipts → deals is `linkReceipt`'s lock order too,
    // so the two can never wait on each other in opposite directions. The
    // receipt-count doors meet a «band» for these milliseconds, stated.
    if (row.entityType === 'deal') {
      // The prixods a person SENT this job from — first, and whatever the
      // window guess below answers (a deal already holding another standing
      // seal is the repeat client's normal case, and there it says nothing).
      // Its own statement; a sent prixod it stamps is then no longer
      // «unlinked» to the guess.
      await stampSentFromTx(tx, requestId, sentFrom);
      await stampCalcLinksTx(tx, row.entityId);
    }

    // Law 2: the price lands on the card LOCKED. Writing it here is what
    // makes «the seller cannot change it» a fact about the data rather than
    // a fact about which buttons happen to be on screen today.
    if (row.entityType === 'lead') {
      // `leads` carries no quoted_at/quoted_by — the version holds who and
      // when, and it is the only record that cannot be edited afterwards.
      await tx
        .update(leads)
        .set({
          quotedAmount: totals.totalUsd.toFixed(2),
          quotedCurrency: 'USD',
          quotedVolumeM3: workspace.volumeM3 === null ? null : workspace.volumeM3.toFixed(3),
          quotedWeightKg: workspace.weightKg === null ? null : workspace.weightKg.toFixed(3),
          updatedAt: new Date(),
        })
        .where(eq(leads.id, row.entityId));
    } else {
      await tx
        .update(deals)
        .set({
          quotedAmount: totals.totalUsd.toFixed(2),
          quotedCurrency: 'USD',
          quotedVolumeM3: workspace.volumeM3 === null ? null : workspace.volumeM3.toFixed(3),
          quotedWeightKg: workspace.weightKg === null ? null : workspace.weightKg.toFixed(3),
          quotedAt: new Date(),
          quotedBy: ctx.actorId ?? null,
          updatedAt: new Date(),
        })
        .where(eq(deals.id, row.entityId));
    }

    return {
      versionNo: row.versionNo,
      versionId: inserted!.id,
      validUntil,
      requestedBy: row.requestedBy,
      entityType: row.entityType,
      entityId: row.entityId,
      taskId: row.taskId,
    };
  });

  // The price channel's claim (his F, 2026-10-07) — FIRST after the commit:
  // `announceSeal` below awaits Telegram, so a restart in that window must
  // not cost the row. Its own
  // catch: a channel that cannot be told must never undo a seal (#472), and
  // the drain's net picks up a row this misses.
  await import('./channel-queue')
    .then((m) => m.queuePriceChannelPost({ kind: 'seal', requestId, versionId: result.versionId }))
    .catch((err) => logger.error({ err, requestId }, '[price-channel] not queued'));

  // The task the seal just closed stops offering its «✅ Bajarildi» in
  // Telegram (review integration-5) — `endRequest`, the release and the take
  // all retire their task's copies, and the seal closed its task with its own
  // UPDATE and retired nothing, so the VED's chat kept a live button for a job
  // that was already sealed. After the commit, never inside it (#714), and
  // off the request (the void form, #706).
  if (result.taskId) retireTaskCopiesSoon({ taskIds: [result.taskId], outcome: 'done' });

  // Caught (review P2-3): the seal has COMMITTED, so a throw here undoes
  // nothing — it only tells the VED «error» about a price that is locked,
  // turns his second press into `already_closed`, and skips every message
  // below it: the requester's and the card owner's «🧮 Hisob tayyor», the
  // owners' concession notice, the agent's answer. None of those is ever
  // re-sent. The row that failed is said in the log instead.
  await writeAudit(db, ctx, {
    entityType: 'calc_request',
    entityId: requestId,
    action: 'update',
    after: {
      sealed: result.versionNo,
      totalUsd: totals.totalUsd,
      discountUsd: totals.discountUsd,
      bandOverrideMin: input.bandOverrideMin,
    },
  }).catch((err) => logger.error({ err, requestId }, '[calc] seal audit not written'));

  // 0096: the seal is the company's answer, so it teaches the code memory
  // too. `tnved_assignments` is the EXACT-key half (`productKey` = the same
  // normalisation `itemNameNorm` uses) — the intake reads it before anything
  // else and lands a repeat product already coded; `sealedMemoryFor` is the
  // fuzzy half beside it and carries the baza. Source 'manual': a person
  // sealed this, whatever proposed it, and 'ai' here would tell the next
  // reader a machine chose the code.
  //
  // AFTER the transaction and in its own catch: `saveTnved` runs on the POOL
  // and writes its own audit row, so calling it inside the seal's tx is
  // #714's freeze, and a memory that failed to learn must never undo a seal.
  await rememberSealedCodes(workspace, ctx).catch((err) =>
    logger.error({ err, requestId }, '[calc] code memory not updated'),
  );

  await announceSeal(result, totals, input, ctx, requestId).catch((err) =>
    logger.error({ err, requestId }, '[calc] seal notify failed'),
  );

  return { versionNo: result.versionNo, totalUsd: totals.totalUsd };
}

/**
 * What the seal teaches the exact-key code memory.
 *
 * One row per DISTINCT product name that carries a code — a request with the
 * same name twice teaches once, and the last write wins, which is the same
 * row either way. A name without a code teaches nothing (a yolkira seal has
 * no codes at all), and an unreadable code is skipped rather than throwing:
 * `saveTnved` refuses anything that is not 4-10 digits, and one bad row must
 * not stop the rest of the request from being remembered.
 */
async function rememberSealedCodes(workspace: Workspace, ctx: AuditContext): Promise<void> {
  const { saveTnved } = await import('../tnved/service');
  const seen = new Set<string>();
  // Every item of the request: a grouped one AND an ungrouped one — the code
  // is on the ITEM (phase 2), and a group is only how it is priced.
  const all = [...workspace.groups.flatMap((g) => g.items), ...workspace.ungrouped];
  for (const item of all) {
    const code = (item.tnvedCode ?? '').trim();
    const name = item.label.trim();
    if (!code || !name) continue;
    const key = itemNameNorm(name);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      await saveTnved({ nameZh: name, nameRu: null, code, source: 'manual' }, ctx);
    } catch (err) {
      logger.warn({ err, code }, '[calc] one sealed code not remembered');
    }
  }
}

/**
 * Who hears about a seal.
 *
 * The requester always — it is their answer. The owner and anyone who may
 * override money hear about a CONCESSION, which is the owner's own rule:
 * «skidka berilganda biz bilishimiz kerak». A band override is announced the
 * same way, because it moves the same money by another name.
 */
async function announceSeal(
  result: { versionId: string; validUntil: Date; requestedBy: string; entityType: string; entityId: string },
  totals: { totalUsd: number; discountUsd: number; perM3Usd: number | null },
  input: SealInput,
  ctx: AuditContext,
  requestId: string,
) {
  const link = cardLink(result.entityType === 'lead' ? 'lead' : 'deal', result.entityId);
  // The requester's «🧮 Hisob tayyor — V2» — and the card's owner, when that
  // is somebody else — said in full, by a sender that cannot throw (R12): the
  // concession notice below must never be lost to a read for the first
  // message. The V is the CHAIN's, read from the version (D8); the per-m³ is
  // the engine's own figure, the one the version stores (his 9).
  await import('./request-head')
    .then(({ sendCalcPing }) =>
      sendCalcPing({
        requestId,
        requestedBy: result.requestedBy,
        ping: {
          type: 'CalcSealed',
          versionId: result.versionId,
          totalUsd: totals.totalUsd,
          perM3Usd: totals.perM3Usd,
          validUntil: result.validUntil,
        },
        exceptUserId: ctx.actorId ?? null,
      }),
    )
    .catch((err) => logger.error({ err, requestId }, '[calc] seal ping failed'));
  const who = ctx.actorId ? await userName(ctx.actorId) : '—';
  await (await import('../agent/calc-loop')).announceAgentCalcSafe(requestId, 'sealed', {
    amountText: `$${totals.totalUsd.toFixed(2)}`,
  });

  if (totals.discountUsd > 0 || input.bandOverrideMin !== null) {
    // WHO hears about a concession (round 112, his «4c»): the owner, the
    // seller whose job it is, and the accountant — and nobody else. This used
    // to go to `finance.debt_override` holders, a set borrowed from the
    // handover-debt approval that happens to include EVERY seller and every
    // warehouse manager, so one seller's discount was company news. The owner
    // is the admin ROLES (his own accounts carry «bir admin va sotuvchi»,
    // not necessarily super_admin). On a correction `requestedBy` is whoever
    // pressed «Qayta hisoblash», so the ORIGINAL request's seller is added
    // through `supersedesRequestId`, or the person whose price this locks
    // hears nothing (the review's cross-lens find).
    const deciders = await discountAudience(result.requestedBy, requestId);
    const lines = [
      `⚠️ Hisobda chegirma: ${who}`,
      totals.discountUsd > 0
        ? `Chegirma: $${totals.discountUsd.toFixed(2)} — ${input.discountReason ?? '—'}`
        : null,
      input.bandOverrideMin !== null
        ? `Tarif bandi o'zgartirildi: ${input.bandOverrideMin} kg/m³ — ${input.bandOverrideReason ?? '—'}`
        : null,
      `Yakuniy: $${totals.totalUsd.toFixed(2)}`,
      link,
    ].filter(Boolean);
    await notifyStaffTelegram({
      userIds: deciders,
      type: 'CalcDiscounted',
      text: lines.join('\n'),
      exceptUserId: ctx.actorId ?? null,
    });
  }
}


/** The people a sealed concession is reported to — see the call site. */
async function discountAudience(requestedBy: string, requestId: string): Promise<string[]> {
  const [owners, accountants, req] = await Promise.all([
    usersWithRoles(['super_admin', 'admin']),
    usersWithRoles(['accountant']),
    db.query.calcRequests.findFirst({
      where: eq(calcRequests.id, requestId),
      columns: { supersedesRequestId: true },
    }),
  ]);
  const original = req?.supersedesRequestId
    ? await db.query.calcRequests.findFirst({
        where: eq(calcRequests.id, req.supersedesRequestId),
        columns: { requestedBy: true },
      })
    : null;
  return [
    ...new Set(
      [...owners, ...accountants, requestedBy, original?.requestedBy ?? null].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
}


/**
 * «This workspace can be sealed» — ONE predicate for three doors (#513): the
 * seal itself (`not_ready`), the seal button, and — since round 112 — the
 * phase-A «Готово» fallback, which refuses a hand-typed price on a job the
 * VED could have sealed. The typed answer exists for the workspace that
 * cannot price (#775: empty dictionaries); on one that can, it was a way to
 * close the job with a number nobody sealed — no version, no card lock, no
 * floor for the upsale, no discount notice, nothing for E1 to measure.
 */
export function canSeal(workspace: {
  blockers: unknown[];
  totals: { ok: boolean } | null;
}): boolean {
  return workspace.blockers.length === 0 && Boolean(workspace.totals?.ok);
}

export async function currentVersion(requestId: string): Promise<SealedVersion | null> {
  const [row] = await db
    .select()
    .from(calcVersions)
    .where(eq(calcVersions.requestId, requestId))
    .orderBy(desc(calcVersions.versionNo))
    .limit(1);
  if (!row) return null;
  const name = await namesOf([row.sealedBy]);
  return toVersion(row, name.get(row.sealedBy) ?? null);
}

/**
 * The card's price is the VERSION, not `answer_*`.
 *
 * Phase A's `endRequest` writes the answer columns on every ending, so a
 * request that was sealed and then ended some other way would read back the
 * later, emptier answer. The seal writes no `answer_*` at all and this is
 * what the card and the panel ask.
 */
export async function currentSealFor(
  entityType: 'deal' | 'lead',
  entityId: string,
): Promise<SealedVersion | null> {
  const [row] = await db
    .select({ v: calcVersions })
    .from(calcVersions)
    .innerJoin(calcRequests, eq(calcRequests.id, calcVersions.requestId))
    .where(and(eq(calcRequests.entityType, entityType), eq(calcRequests.entityId, entityId)))
    .orderBy(desc(calcVersions.sealedAt))
    .limit(1);
  if (!row) return null;
  const name = await namesOf([row.v.sealedBy]);
  return toVersion(row.v, name.get(row.v.sealedBy) ?? null);
}

/** What a correction answers: the new request, and what the re-read book moved. */
export interface RecalcResult {
  id: string;
  /** Codes the re-read book changed the law of, «6403, 8516». */
  relawed: string[];
  /** Item seqs whose law now counts in another unit — their O'lchov is
   * re-asked on the first Saqlash. */
  remeasure: number[];
}

/**
 * «Qayta hisoblash»: a correction is a NEW request seeded from a PRICED one —
 * a sealed version, or since 2026-10-06 a Готово answer (his 10a, «muhrlanganlar
 * bilan bir xil qoida»).
 *
 * Re-opening the old one by clearing `completed_at` would re-arm the overdue
 * sweep, the clock and the manual «Bajarildi» against a request that already
 * has a price behind it. This is also exactly what an EXPIRED quote needs, so
 * there is one path and not two.
 *
 * The parent must have a price, and the words say which it lacks (review
 * tests-completeness-5): an open parent `not_closed`, a handed-back one
 * `parent_returned`, a price-less one `not_priced`. A parent with a child is
 * refused by how the child ended: open → `recalc_open` («finish that one»),
 * returned or closed price-less → `recalc_returned` (the chain has no way on
 * from here; the door is a NEW request from the card — review
 * ved-correctness-5, which decides tests-completeness-22's exit this way and
 * states it), priced → `recalc_superseded` («recalc from the newest»).
 *
 * The correction lands in the queue like any request (review
 * ved-correctness-1, -19, data-migration-15):
 *   - `requested_by` is the ROOT request's seller, never the admin who
 *     pressed — the correction's CalcSealed / CalcDone must reach the person
 *     who will quote it (one walk up `supersedes_request_id`, which also
 *     repairs chains corrected before this fix);
 *   - it is assigned to whoever PRICED the parent when the rota would hand
 *     them work at all (`vedRotaPool` — never the owner or an admin), else
 *     to the rota, else unassigned (the admin keeps «Olaman»);
 *   - its task opens through `createTask` bound to the request, so the clock
 *     and the holder are the queue's;
 *   - the seller is told the old price no longer stands, which is true by
 *     the money rules as they are: the edge supersedes at the press
 *     (`answerFloorStandsSql`, `payableOffersSql`, unchanged).
 * Corrections made before this round keep their requester and have no task
 * (stated; no backfill here).
 *
 * THE BOOK IS RE-READ (2026-10-09, P2.2). A group whose law came from the
 * dictionary (`rate_source = 'dictionary'`) takes TODAY's row for its code —
 * a correction exists because something moved, and copying the old law would
 * seal yesterday's book under today's date. A TYPED law is a person's word
 * and travels as typed. The book is read on the pool BEFORE the transaction
 * (#714); the codes whose law changed come back in `relawed`, and the rows
 * whose law now counts in another UNIT come back in `remeasure` — this door
 * runs no measure pass (judge MR-15/TT-8), so their pairs wait for the first
 * Saqlash and the new request names them once on its first load.
 */
export async function recalcFromSealed(
  requestId: string,
  ctx: AuditContext,
): Promise<RecalcResult> {
  if (!ctx.actorId) throw new CalcError('unauthenticated');
  const old = await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, requestId) });
  if (!old) throw new CalcError('not_found');
  if (!old.completedAt) throw new CalcError('not_closed');
  if (old.completedVia === 'returned') throw new CalcError('parent_returned');
  // Its name promises a PRICED parent, and `completed_at` alone does not say
  // so: a «lines» ending or a price-less task close stamps it too.
  const [sealed] = await db
    .select({ id: calcVersions.id, sealedBy: calcVersions.sealedBy })
    .from(calcVersions)
    .where(eq(calcVersions.requestId, requestId))
    .orderBy(desc(calcVersions.versionNo))
    .limit(1);
  const answered = isAnswer(old);
  if (!sealed && !answered) throw new CalcError('not_priced');
  // Whoever PRICED it: the sealer of a seal, the answerer of an answer.
  const pricer = sealed ? sealed.sealedBy : old.completedBy;

  // The ROOT's seller — the person every correction in the chain is for.
  const root = await db.execute<{ requested_by: string }>(sql`
    WITH RECURSIVE up AS (
      SELECT id, supersedes_request_id, requested_by, 0 AS depth
        FROM calc_requests WHERE id = ${requestId}::uuid
      UNION ALL
      SELECT r.id, r.supersedes_request_id, r.requested_by, u.depth + 1
        FROM calc_requests r JOIN up u ON r.id = u.supersedes_request_id
       WHERE u.depth < 64
    )
    SELECT requested_by::text AS requested_by FROM up
     WHERE supersedes_request_id IS NULL
     LIMIT 1
  `);
  const seller = root[0]?.requested_by ?? old.requestedBy;

  // Pooled, so BEFORE the transaction (#714).
  const pool = await vedRotaPool();
  // His 5.4 a: a correction goes back to whoever priced it, busy or not. Only
  // a pricer the rota no longer holds (left, signed out) hands it to the rota,
  // and that pick is made inside the transaction, under the rota's lock.
  const pricerHolds = pricer !== null && pool.includes(pricer);
  let assigneeId: string | null = pricerHolds ? pricer : null;
  const dueAt = new Date(Date.now() + calcDueMinutes(old.itemCount, Boolean(old.noteId)) * 60_000);
  // Today's book for the parent's dictionary groups — on the pool, before
  // the tx (#714). The parent is closed, so its groups cannot move meanwhile
  // (every writer refuses `already_closed`).
  const parentGroups = await db
    .select({ tnvedCode: calcGroups.tnvedCode, rateSource: calcGroups.rateSource })
    .from(calcGroups)
    .where(eq(calcGroups.requestId, requestId));
  const book = await ratesForCodes(
    parentGroups
      .filter((g) => g.rateSource === 'dictionary')
      .map((g) => (g.tnvedCode ?? '').trim())
      .filter(Boolean),
    onDate(),
  );
  const relawed: string[] = [];
  const remeasure: number[] = [];

  // A correction starts from the chain's NEWEST link, never from one that
  // already has a child. This is a MONEY fence before it is a numbering one:
  // two children off one parent both stand (`notSupersededSql` sees no child
  // on either), so `payableOffersSql` pays the seller's commission on BOTH,
  // and the cargo link (`stampCalcLink`, «exactly one sealed request») can
  // no longer choose.
  let newId: string;
  /** The card the correction lands on — the parent's as LOCKED, never the pooled copy. */
  let card: { entityType: string; entityId: string };
  try {
    ({ newId, card } = await db.transaction(async (tx) => {
      /**
       * ONE CORRECTION PER PARENT, decided under the PARENT'S LOCK (audit A11).
       *
       * The check used to run on the pool before the insert, so two people
       * pressing «Qayta hisoblash» in the same second both passed it and both
       * inserted — and both children then STOOD: `notSupersededSql` sees no
       * child on either, so `payableOffersSql` pays the seller's commission
       * twice for one sale and `stampCalcLink`'s «exactly one sealed request»
       * can no longer choose which price the cargo was quoted at.
       *
       * `FOR UPDATE` on the parent serialises the two callers; the loser's
       * re-read (a new statement, so a new snapshot in READ COMMITTED) then
       * sees the committed child and gets the sentence. 0096's partial UNIQUE
       * index is the database saying the same thing — and `isUniqueViolation`
       * below maps it to the same word, because a fence nobody translates is a
       * white page.
       */
      //
      // The CARD is read off the locked row too (review 2026-10-27): a won
      // lead moves this very request onto its deal under the same lock, and
      // the pooled `old` would put the correction back on the won lead —
      // superseding the deal's seal from a card no job follows. In the win's
      // order (request, then lead), a lead must still be OPEN to take it.
      // …and its bot door (0141, docs/IKKI-ESHIK.md §0.1), which the
      // correction inherits the way it inherits `source`: the VED re-prices,
      // the seller who chose the door did not change.
      const [locked] = (await tx.execute(sql`
        SELECT entity_type, entity_id::text AS entity_id, ${intakeDoorSql(sql.raw('calc_requests'))} AS door,
               freight_zone
          FROM calc_requests WHERE id = ${requestId}::uuid FOR UPDATE`)) as unknown as {
        entity_type: string;
        entity_id: string;
        door: string | null;
        freight_zone: string | null;
      }[];
      if (!locked) throw new CalcError('not_found');
      // The zone the correction carries (docs/TARIF-ROYXAT.md §6 MONEY-2, then the fixes' review MW-1): the parent's,
      // read off the LOCKED row (a «→ Ko‘chirish» committed since the pooled read moved it), kept while it can still
      // price — a known name, or a mistyped one whose column still stands (his Horgos typed «xorgos», not moved yet:
      // the job was sealed on it and its correction must be priced on the same column). Only a zone a 🗑 took away
      // starts the correction unpicked, rather than carrying a refusal the VED never chose.
      const parentZone = locked.freight_zone;
      const keptZone =
        parentZone === null
          ? null
          : isKnownTariffZone(parentZone) || (await zoneHasRows(tx, parentZone))
            ? parentZone
            : null;
      if (locked.entity_type === 'lead') {
        const open = (await tx.execute(sql`
          SELECT 1 AS ok FROM leads l JOIN lead_stages s ON s.id = l.stage_id
           WHERE l.id = ${locked.entity_id}::uuid AND s.kind = 'open'
             FOR SHARE OF l`)) as unknown as unknown[];
        if ([...open].length === 0) throw new CalcError('lead_closed');
      }
      const [child] = await tx.execute<{ state: string | null }>(sql`
        SELECT ${childStateSql(sql`${requestId}::uuid`)} AS state
      `);
      if (child?.state === 'open') throw new CalcError('recalc_open');
      if (child?.state === 'returned' || child?.state === 'unpriced') {
        throw new CalcError('recalc_returned');
      }
      if (child?.state) throw new CalcError('recalc_superseded');

      if (!pricerHolds) assigneeId = await nextVedAssigneeInTx(tx, pool);
      const [fresh] = await tx
        .insert(calcRequests)
        .values({
          entityType: locked.entity_type,
          entityId: locked.entity_id,
          requestedBy: seller,
          assigneeId,
          itemCount: old.itemCount,
          section: old.section,
          fromCity: old.fromCity,
          toCity: old.toCity,
          weightKg: old.weightKg,
          volumeM3: old.volumeM3,
          source: old.source,
          noteId: old.noteId,
          freightZone: keptZone,
          // VED 2.0 (J19's rule): a correction inherits the certificate answer
          // and the fee override — the sender did not change, only the numbers.
          hasCertificate: old.hasCertificate,
          feeOverrideUsd: old.feeOverrideUsd,
          supersedesRequestId: old.id,
          takenAt: assigneeId ? new Date() : null,
          dueAt,
        })
        .returning({ id: calcRequests.id });
      // A door READ off the row proves the column is there: no probe. NULL
      // (legacy, or 0141 not landed) is the new row's own default.
      const door = parseIntakeDoor(locked.door);
      if (door) await stampIntakeDoorInTx(tx, fresh!.id, door);

      const items = await tx
        .select()
        .from(calcRequestItems)
        .where(eq(calcRequestItems.requestId, requestId))
        .orderBy(asc(calcRequestItems.seq));
      const groups = await tx
        .select()
        .from(calcGroups)
        .where(eq(calcGroups.requestId, requestId))
        .orderBy(asc(calcGroups.seq));

      const groupMap = new Map<string, string>();
      /** Groups whose law now counts in another unit — their rows are named. */
      const unitMoved = new Set<string>();
      for (const g of groups) {
        // A dictionary group takes today's book (P2.2); a typed one, its own.
        const today = g.rateSource === 'dictionary' ? book.get((g.tnvedCode ?? '').trim()) : undefined;
        const law = today
          ? {
              dutyPct: today.dutyPct.toFixed(3),
              vatPct: today.vatPct.toFixed(3),
              dutyMode: today.dutyMode === 'advalor' ? null : today.dutyMode,
              dutySpecific: today.dutySpecific === null ? null : today.dutySpecific.toFixed(4),
              dutyUnit: today.dutyUnit,
            }
          : { dutyPct: g.dutyPct, vatPct: g.vatPct, dutyMode: g.dutyMode, dutySpecific: g.dutySpecific, dutyUnit: g.dutyUnit };
        if (
          today &&
          lawOffBook(
            {
              dutyPct: toNum(g.dutyPct),
              vatPct: toNum(g.vatPct),
              dutyMode: (g.dutyMode as DutyMode | null) ?? 'advalor',
              dutySpecific: toNum(g.dutySpecific),
              dutyUnit: g.dutyUnit,
            },
            today,
          )
        ) {
          const code = (g.tnvedCode ?? '').trim();
          if (!relawed.includes(code)) relawed.push(code);
          if ((g.dutyUnit ?? null) !== (today.dutyUnit ?? null)) unitMoved.add(g.id);
        }
        const [copy] = await tx
          .insert(calcGroups)
          .values({
            requestId: fresh!.id,
            seq: g.seq,
            label: g.label,
            tnvedCode: g.tnvedCode,
            dutyPct: law.dutyPct,
            vatPct: law.vatPct,
            // The group carries no fee (#858): a legacy per-group figure must
            // not ride onto a correction and be charged beside the
            // declaration's own (2026-10-09 audit).
            feeUsd: null,
            // VED 2.0: the law's shape travels with the rates it shapes — a
            // correction that dropped the MAX floor would re-price the job.
            dutyMode: law.dutyMode,
            dutySpecific: law.dutySpecific,
            dutyUnit: law.dutyUnit,
            excisePct: g.excisePct,
            // 0131: the specific excise travels like the percentage — a
            // correction without it re-prices the job without its excise.
            exciseSpecific: g.exciseSpecific,
            exciseUnit: g.exciseUnit,
            hasCertificate: g.hasCertificate,
            rateSource: g.rateSource,
            dutyFree: g.dutyFree,
            vatFree: g.vatFree,
            aiProposed: g.aiProposed,
            // The model's own words go across too. Without them
            // `unchangedFromProposal` answers false for every group of a
            // correction, so `ai_blind_groups` was permanently 0 on exactly
            // the calculations somebody had already had to redo.
            aiProposal: g.aiProposal,
            aiConfidence: g.aiConfidence,
            aiDutyPct: g.aiDutyPct,
            note: g.note,
            // Deliberately NOT copied: a confirmation is a person saying «I
            // have looked at these numbers», and they have not looked at these.
          })
          .returning({ id: calcGroups.id });
        groupMap.set(g.id, copy!.id);
      }

      for (const item of items) {
        if (item.groupId && unitMoved.has(item.groupId)) remeasure.push(item.seq);
        await tx.insert(calcRequestItems).values({
          requestId: fresh!.id,
          seq: item.seq,
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          weightKg: item.weightKg,
          volumeM3: item.volumeM3,
          amount: item.amount,
          currency: item.currency,
          tnvedCode: item.tnvedCode,
          note: item.note,
          groupId: item.groupId ? (groupMap.get(item.groupId) ?? null) : null,
          bazaUsd: item.bazaUsd,
          bazaBasis: item.bazaBasis,
          bazaSource: item.bazaSource,
          // A correction inherits WHERE the price came from, or the chip and
          // the ✅'s `baza_from_import` would vanish the moment somebody
          // re-priced the job (0094). 0096's two memory columns travel with
          // it for the same reason — and `name_norm` besides, or the row this
          // correction seals would be invisible to the next job's memory.
          importRowId: item.importRowId,
          memoryItemId: item.memoryItemId,
          bazaReason: item.bazaReason,
          nameNorm: item.nameNorm ?? itemNameNorm(item.name),
          // Phase 3: a column absent from this explicit list is NULL on every
          // correction — exactly the freshest measures missing (0087's rule).
          measureUnit: item.measureUnit,
          measureQty: item.measureQty,
        });
      }

      const extras = await tx.select().from(calcExtras).where(eq(calcExtras.requestId, requestId));
      for (const extra of extras) {
        await tx.insert(calcExtras).values({
          requestId: fresh!.id,
          seq: extra.seq,
          costTypeId: extra.costTypeId,
          label: extra.label,
          amountUsd: extra.amountUsd,
          note: extra.note,
        });
      }

      return { newId: fresh!.id, card: { entityType: locked.entity_type, entityId: locked.entity_id } };
    }));
  } catch (err) {
    // 0096's partial UNIQUE index, said in the office's words. The lock above
    // decides it first; this is the answer when two callers reach the INSERT
    // from different processes in the same instant.
    if (isUniqueViolation(err)) throw new CalcError('recalc_open');
    throw err;
  }

  // Both caught (review P2F-1, the seal's rule P2-3): the correction is
  // COMMITTED, so a throw here undoes nothing — it would only cost the
  // holder his task («Olaman» then answers `already_yours`), the seller
  // «🔄 … qayta hisoblanmoqda», the agent's notice and the channel's kick,
  // and a second press answers `recalc_open`. A row that failed is logged.
  await writeAudit(db, ctx, {
    entityType: 'calc_request',
    entityId: newId,
    action: 'create',
    after: { supersedes: requestId, relawed, remeasure },
  }).catch((err) => logger.error({ err, newId }, '[calc] recalc audit not written'));
  // The CARD's own row too, in the same vocabulary as every other calc
  // ending, so the seller's History tab says the price was reopened.
  await writeAudit(db, ctx, {
    entityType: card.entityType,
    entityId: card.entityId,
    action: 'update',
    after: { calcRecalc: newId, calcRequest: requestId },
  }).catch((err) => logger.error({ err, newId }, '[calc] recalc card audit not written'));

  // Caught (R12): the correction is committed, and the task's title must not
  // throw it away with the ping behind it.
  const label = await requestLabel(card.entityType, card.entityId).catch((err: unknown) => {
    logger.error({ err, newId }, '[calc] correction label not read');
    return '—';
  });
  // The task: what puts the correction on the holder's /bugun and phone,
  // bound to the request so no task door can move its clock or close it
  // (docs/VED-TARIX.md §8). After the commit, never inside it (#714); a
  // failure leaves a request «Olaman» can still give a task — a task with no
  // request would be the ghost.
  if (assigneeId) {
    try {
      const task = await createTask(
        {
          title: `Hisoblash: ${label} (${old.itemCount})`,
          note: '',
          typeId: null,
          assigneeId,
          dueAt: dueAt.toISOString(),
          priority: 1,
          entityType: card.entityType,
          entityId: card.entityId,
          repeatUnit: null,
          repeatEvery: 1,
        },
        ctx,
        { origin: 'calc', boundId: newId },
      );
      await db
        .update(calcRequests)
        .set({ taskId: task.id, updatedAt: new Date() })
        .where(eq(calcRequests.id, newId));
    } catch (err) {
      logger.error({ err, newId }, '[calc] correction task creation failed');
    }
  }
  await import('./request-head')
    .then(({ sendCalcPing }) =>
      sendCalcPing({
        requestId: newId,
        ping: { type: 'CalcRecalc' },
        requestedBy: seller,
        exceptUserId: ctx.actorId,
      }),
    )
    .catch((err) => logger.error({ err, newId }, '[calc] recalc notify failed'));
  await (await import('../agent/calc-loop')).announceAgentCalcSafe(newId, 'recalc');
  // The old price's channel post gets its «qayta hisoblanmoqda» mark — derived
  // by the drain's reconcile from the graph this insert just changed; the
  // kick only makes it soon (his F).
  kickPriceChannel();
  return { id: newId, relawed, remeasure };
}

// ---------------------------------------------------------------------------

async function nextSeq(
  handle: TxHandle | typeof db,
  table: typeof calcGroups | typeof calcExtras,
  requestId: string,
): Promise<number> {
  const [row] = await handle
    .select({ max: sql<number | null>`max(${table.seq})` })
    .from(table)
    .where(eq(table.requestId, requestId));
  return (row?.max ?? 0) + 1;
}

async function namesOf(ids: string[]): Promise<Map<string, string>> {
  const list = [...new Set(ids)];
  if (list.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, fullName: users.fullName })
    .from(users)
    .where(inArray(users.id, list));
  return new Map(rows.map((r) => [r.id, r.fullName]));
}

/**
 * Today's warnings for every group of a request, keyed by group id.
 *
 * Reads the workspace rather than restating the query, so the list recorded
 * at confirm time is the same list the screen was showing (#513).
 */
async function warningsNow(
  requestId: string,
): Promise<{ byGroup: Map<string, CalcWarningKind[]>; rev: number }> {
  const w = await loadWorkspace(requestId);
  // The rev rides the SAME loadWorkspace call — a capture read any later
  // would let a save land between the compute and the capture and pass.
  return { byGroup: new Map((w?.groups ?? []).map((g) => [g.id, g.warnings])), rev: w?.rev ?? -1 };
}

const normalise = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

function toVersion(row: typeof calcVersions.$inferSelect, sealedByName: string | null): SealedVersion {
  return {
    id: row.id,
    requestId: row.requestId,
    versionNo: row.versionNo,
    sealedAt: row.sealedAt,
    sealedByName,
    validUntil: row.validUntil,
    // Expiry is decided at READ time, never by a sweep — `issue_approvals`'
    // rule, and the reason a quote does not need a nightly job to go stale.
    expired: row.validUntil.getTime() < Date.now(),
    section: row.section as CalcSectionName,
    customsUsd: Number(row.customsUsd),
    freightUsd: Number(row.freightUsd),
    extrasUsd: Number(row.extrasUsd),
    discountUsd: Number(row.discountUsd),
    discountReason: row.discountReason,
    bandOverrideMin: toNum(row.bandOverrideMin),
    bandOverrideReason: row.bandOverrideReason,
    totalUsd: Number(row.totalUsd),
    perM3Usd: toNum(row.perM3Usd),
    perKgUsd: toNum(row.perKgUsd),
    weightKg: toNum(row.weightKg),
    volumeM3: toNum(row.volumeM3),
    freightZone: row.freightZone,
    freightBandMin: toNum(row.freightBandMin),
    freightRate: toNum(row.freightRate),
    freightPerKg: row.freightPerKg,
    freightListUsd: toNum(row.freightListUsd),
    breakdown: row.breakdown,
  };
}

export { isUniqueViolation, type FreightBand };

// ---------------------------------------------------------------------------
// The proposal
// ---------------------------------------------------------------------------

/**
 * How long a held AI claim is believed.
 *
 * ONE constant for the two places that ask (#513): the claim that TAKES the
 * request and the workspace lock that REFUSES while somebody holds it. If the
 * lock healed sooner than the claim, an edit would land under a pass still
 * running; if the claim healed sooner than the lock, the pass would be
 * refused by a lock it had itself been granted.
 */
export const AI_CLAIM_STALE_MS = 10 * 60_000;

/**
 * Is an AI claim still holding the request? ONE home for the window, asked by
 * the workspace lock, the screen's chip and the clock probe.
 *
 * Takes TEXT as well as a Date on purpose: a raw `tx.execute` hands a
 * timestamptz back as a string whatever its generic type says (#923), and a
 * `.getTime()` on that string is a TypeError inside the lock. A value that
 * does not read as a time is NOT a claim — a garbage stamp must never brick
 * the table.
 */
export function aiClaimLive(startedAt: Date | string | null, now = Date.now()): boolean {
  if (startedAt === null) return false;
  const at = new Date(startedAt).getTime();
  return Number.isFinite(at) && now - at < AI_CLAIM_STALE_MS;
}

/**
 * The request's clock as the phone's probe reads it (his B6 a — «boshqa kishi
 * hozirgina o'zgartirdi»): one indexed pool read, never inside a transaction
 * (#714), typed by drizzle so the claim arrives as a Date. Null when the
 * request does not exist.
 */
export async function requestClock(
  requestId: string,
): Promise<{ rev: number; aiRunning: boolean; closed: boolean } | null> {
  const [row] = await db
    .select({
      rev: calcRequests.rev,
      completedAt: calcRequests.completedAt,
      aiProposalStartedAt: calcRequests.aiProposalStartedAt,
    })
    .from(calcRequests)
    .where(eq(calcRequests.id, requestId))
    .limit(1);
  if (!row) return null;
  return { rev: row.rev, aiRunning: aiClaimLive(row.aiProposalStartedAt), closed: row.completedAt !== null };
}

/**
 * «AI taklif qilsin» — the model groups the goods, and nothing more.
 *
 * What comes back is labels, TNVED codes and a grouping. What does NOT come
 * back is a price: the rates and bazas it estimates are recorded in `ai_*`
 * columns whose values the arithmetic cannot reach, and every group lands
 * unconfirmed, which is a seal blocker. So the worst a bad proposal can do is
 * put the wrong words in front of a person who has to press «Tasdiqlash»
 * before anything is worth money.
 *
 * The request is CLAIMED for the duration (`ai_proposal_started_at`, set in a
 * `WHERE … IS NULL` update): two people pressing the button do not both spend
 * a model call on the same thousand goods. The claim is released in `finally`
 * — a call that failed must not lock the button until the next deploy.
 */
export async function proposeGroups(
  requestId: string,
  ctx: AuditContext,
  /**
   * `expectRev` — the background pass's revision chain (docs/SAKKIZ-R2.md
   * K14, review P1-R2). The claim is taken only at that revision, and every
   * write after it — the proposal and the whole pricing tail — compares the
   * revision the machine's own previous write left: a person's save in
   * either gap is `conflict`, which writes nothing. The screen's ✨ passes
   * none, and nothing about it changes. `handsOff` rides the chain to every
   * write that moves the clock (docs/SAKKIZ-R3.md K15).
   */
  opts: { expectRev?: number; handsOff?: boolean } = {},
): Promise<{
  groups: number;
  batches: number;
  failed: number;
  ratesPulled: number;
  codesStamped: number;
  importFilled: number;
  memoryFilled: number;
  dictionaryFilled: number;
  /** The revision the machine's own last write left — null when no chain
   * was asked for. The pass carries it on instead of re-reading the clock,
   * which would adopt a person's save as the machine's base. */
  rev: number | null;
}> {
  await assertOpen(requestId);

  const claimed = await db
    .update(calcRequests)
    .set({ aiProposalStartedAt: new Date() })
    .where(
      and(
        eq(calcRequests.id, requestId),
        // The chain's revision, in the claim itself: a check before the call
        // leaves the milliseconds between it and this UPDATE open.
        opts.expectRev === undefined ? undefined : eq(calcRequests.rev, opts.expectRev),
        or(
          isNull(calcRequests.aiProposalStartedAt),
          // …or the holder is GONE. The release lives in a `finally`, which
          // runs for a refusal and a thrown call and not for a killed
          // process — and this app is restarted on every deploy, with a bot
          // dispatching this pass in the background. Without the window a
          // single unlucky restart answered `ai_running` to that request for
          // ever, with no sweep and no reaper anywhere to clear it. Same
          // window `lockRequestInTx` already heals on, from the same
          // constant, so the two cannot drift apart (#513).
          lt(calcRequests.aiProposalStartedAt, new Date(Date.now() - AI_CLAIM_STALE_MS)),
        ),
      ),
    )
    .returning({ id: calcRequests.id });
  if (claimed.length === 0) {
    // Which clause refused: a person's save since the chain's revision is
    // `conflict` (they are working here), a live claim is `ai_running`.
    if (opts.expectRev !== undefined) {
      const [now] = await db.select({ rev: calcRequests.rev }).from(calcRequests).where(eq(calcRequests.id, requestId));
      if (now && now.rev !== opts.expectRev) throw new CalcError('conflict');
    }
    throw new CalcError('ai_running');
  }

  try {
    /** The revision the machine's own writes stand on — the claim's, then
     * each write's own. Undefined: no chain (the screen's ✨). */
    let chain = opts.expectRev;
    const all = await db
      .select()
      .from(calcRequestItems)
      .where(eq(calcRequestItems.requestId, requestId))
      .orderBy(asc(calcRequestItems.seq));
    if (all.length === 0) throw new CalcError('no_items');
    /**
     * The model is asked ONLY about rows nobody has coded (P2.10d, reproduced
     * before it was fixed). The owner's own order is «memory first»: a code
     * the sealed memory, the intake's book or a person put on a row is this
     * company's answer, and the model re-deciding it turned the memory's 6403
     * into its own 6402 — and the bot then priced the model's guess. Nothing
     * uncoded is nothing to ask: the model step is skipped, no call is
     * billed, and the pricing tail below still runs.
     */
    const items = all.filter((i) => !(i.tnvedCode ?? '').trim());
    let drafts: ReturnType<typeof mergeProposals> = [];
    let batchCount = 0;
    let failed = 0;
    if (items.length > 0) {
      const { proposeGoodsGrouping, TnvedError } = await import('../tnved/service');
      const batches = planBatches(items.length);
      batchCount = batches.length;
      const results: { offset: number; groups: ProposedGroup[] | null }[] = [];
      for (const batch of batches) {
        const slice = items.slice(batch.offset, batch.offset + batch.count);
        try {
          // Round 2 (§7.5): the weight, the volume, the measure pair and the
          // note travel with the name — a hint about material and purpose
          // («100% полиэстер», «150 кг на 300 шт»), never a price.
          const answer = await proposeGoodsGrouping(
            slice.map((i) => ({
              name: i.name,
              quantity: toNum(i.quantity),
              unit: i.unit,
              weightKg: toNum(i.weightKg),
              volumeM3: toNum(i.volumeM3),
              measure:
                i.measureUnit !== null && i.measureQty !== null ? `${Number(i.measureQty)} ${i.measureUnit}` : null,
              note: i.note,
            })),
          );
          results.push({ offset: batch.offset, groups: answer.groups });
          // One ledger row per model call (0096), so a real week of this can
          // be read as a bill. Never throws — see `recordAiPass`.
          if (answer.usage) {
            await recordAiPass({
              requestId,
              staffId: ctx.actorId ?? null,
              kind: 'grouping',
              model: answer.usage.model,
              inputTokens: answer.usage.inputTokens,
              outputTokens: answer.usage.outputTokens,
            });
          }
        } catch (err) {
          // NO KEY IS NOT «THE MODEL DID NOT ANSWER» (audit A25). Every other
          // failure here is per-batch and survivable; a missing key is a fact
          // about the SERVER that no later batch can improve, and swallowing it
          // sent the VED «ИИ не ответил» — a sentence that invites pressing
          // again — while the honest word existed two lines away in every
          // bundle. Rethrown unchanged, and the button is not even drawn when
          // `workspace.aiConfigured` is false.
          if (err instanceof TnvedError && err.code === 'ai_not_configured') {
            throw new CalcError('ai_not_configured');
          }
          // A call the model ANSWERED counts, whatever was made of the answer
          // (2.9 c): a refusal, a cut-off answer, an unreadable one and «no
          // valid group» all carry the usage the response reported. A call
          // with no answer (a timeout, the network) carries none and is not
          // counted — a dead key must not spend the day's cap as «budget».
          if (err instanceof TnvedError && err.usage) {
            await recordAiPass({
              requestId,
              staffId: ctx.actorId ?? null,
              kind: 'grouping',
              model: err.usage.model,
              inputTokens: err.usage.inputTokens,
              outputTokens: err.usage.outputTokens,
            });
          }
          // A batch that failed costs its own goods, not the whole file: eight
          // hundred classified beats a thousand left for the manager.
          failed += 1;
          logger.error({ err, requestId, offset: batch.offset }, '[calc] ai batch failed');
          results.push({ offset: batch.offset, groups: null });
        }
      }
      if (failed === batches.length) throw new CalcError('ai_failed');

      drafts = mergeProposals(results, items.map((i) => i.seq));
      const applied = await applyProposal(
        requestId,
        drafts,
        ctx,
        chain === undefined ? {} : { expectRev: chain, handsOff: opts.handsOff },
      );
      if (chain !== undefined) chain = applied.rev;
    }
    // …and then the proposal is turned into a CALCULATION.
    //
    // MEASURED before it was written (a probe on a real request): the
    // proposal alone leaves a group carrying the code and NOTHING else —
    // `duty_pct` and `vat_pct` null, so `customsFor` refuses `rates_missing`
    // — and it never stamps the item's own `tnved_code`, so phase 2's «the
    // code on the row is what groups and prices it» machinery and 0094's
    // customs-import baza fill both stay asleep. Pressing ✨ therefore
    // produced a request nobody could price, over a book of 1,853 seeded
    // PP-3818 rates that answers for nearly every code: the VED had to pull
    // each group's rates by hand and retype every code the model had found.
    //
    // Both halves go through doors that already exist, and NEITHER lets the
    // model reach a number: `pullRatesFromDictionary` writes the BOOK's rate
    // for the code (source 'dictionary'), and `saveTable` writes the model's
    // CODE onto the row exactly as a person typing it would — which is also
    // what makes the import fill fire. Law 1's fence is untouched:
    // `applyProposal` still writes no rate column at all.
    // THE CLAIM COMES OFF FIRST, and it has to.
    //
    // The tail writes through `pullRatesFromDictionary` and `saveTable`, and
    // BOTH take `lockRequestInTx`, which refuses on exactly the claim this
    // function is holding — so the tail ran, was refused `ai_running` on
    // every group, and logged it as «this code has no dictionary rate».
    // Measured, not read: the whole pricing half was dead in production and
    // green in the tests, because the test called the tail directly with no
    // claim held (#531, a third time in this module).
    //
    // Releasing here rather than threading `ignoreAiClaim` through two more
    // public doors is not a shortcut, it is what the claim MEANS: its stated
    // job is that «two people pressing the button do not both spend a model
    // call on the same thousand goods», and by this line that call is spent.
    // What guards the writes from here on is the rev clock and `FOR UPDATE`,
    // which is what guards every other writer. The `finally` still runs — the
    // release is an idempotent UPDATE — so a throw in the tail cannot strand
    // the claim. With a chain (the background pass), the tail compares the
    // revision at every write: a person's save in the unclaimed seconds after
    // this line is `conflict`, never the machine's next base (review P1-R2).
    await releaseAiClaim(requestId);
    const priced = await priceProposedGroups(
      requestId,
      ctx,
      chain === undefined ? {} : { expectRev: chain, handsOff: opts.handsOff },
    );
    return { groups: drafts.length, batches: batchCount, failed, ...priced };
  } finally {
    await releaseAiClaim(requestId);
  }
}

/** Idempotent, because both the happy path and the `finally` call it. */
async function releaseAiClaim(requestId: string): Promise<void> {
  await db
    .update(calcRequests)
    .set({ aiProposalStartedAt: null })
    .where(eq(calcRequests.id, requestId));
}

/**
 * Turn a landed proposal into something the engine can price.
 *
 * Two steps, in this order and for a reason: the rates come FIRST because
 * the group's `duty_unit` is what says which of the customs file's units may
 * price a row (0094's `unitsForRow`), and the item codes come second because
 * `saveTable` is the ONE writer that runs the sweep, the measure pass and
 * the import fill together.
 *
 * A code the dictionary has never heard of is SKIPPED, not fatal: the model
 * proposes codes for a living, and one it invented must cost its own group's
 * rates and never the other nine groups' — `proposeGroups`'s own batch rule,
 * one level down.
 *
 * Exported for the integration test alone: `proposeGroups` needs a model and
 * this container has no key, so the behaviour is proven by driving the tail
 * directly and the CALL is pinned by `tests/unit/proposal-wire.test.ts`.
 */
export async function priceProposedGroups(
  requestId: string,
  ctx: AuditContext,
  /** The revision chain `proposeGroups` hands on (review P1-R2) — compared at
   * every write here; absent, no write compares. `handsOff` rides with it. */
  opts: { expectRev?: number; handsOff?: boolean } = {},
): Promise<{
  ratesPulled: number;
  codesStamped: number;
  importFilled: number;
  memoryFilled: number;
  dictionaryFilled: number;
  /** The revision this tail's own last write left — the chain's, untouched
   * when it wrote nothing; null without a chain. */
  rev: number | null;
}> {
  let chain = opts.expectRev;
  const groups = await db
    .select({
      id: calcGroups.id,
      tnvedCode: calcGroups.tnvedCode,
      dutyPct: calcGroups.dutyPct,
      vatPct: calcGroups.vatPct,
    })
    .from(calcGroups)
    .where(eq(calcGroups.requestId, requestId));

  let ratesPulled = 0;
  for (const g of groups) {
    if (!(g.tnvedCode ?? '').trim()) continue;
    if (g.dutyPct !== null && g.vatPct !== null) continue;
    try {
      await pullRatesFromDictionary(g.id, ctx, chain === undefined ? {} : { expectRev: chain, handsOff: opts.handsOff });
      ratesPulled += 1;
      // `setGroupRates` writes through `mutateRequest`, which moves the clock
      // exactly once: the chain's next revision. A miscount here could only
      // make the next write `conflict` — the machine standing down, never
      // writing over a person.
      if (chain !== undefined) chain += 1;
    } catch (err) {
      // Only the rate LOOKUP's own refusals belong here. Anything else — a
      // lock, a closed request, a bad number — is a fact about the request
      // and not about this code, and swallowing it under «no dictionary
      // rate» is how a dead pricing half read as a book with holes in it.
      if (!(err instanceof CalcError)) throw err;
      if (err.code !== 'rates_not_in_dictionary' && err.code !== 'code_required') throw err;
      logger.info(
        { requestId, groupId: g.id, code: g.tnvedCode, reason: err.code },
        '[calc] proposed code has no dictionary rate',
      );
    }
  }

  // The item's own code — phase 2's grain, and what 0094's import fill keys
  // on. Through `saveTable`, never a bare UPDATE: the sweep, the measure
  // pass, the rev clock and the baza suggestion all ride that one door.
  const items = await db
    .select({
      id: calcRequestItems.id,
      seq: calcRequestItems.seq,
      tnvedCode: calcRequestItems.tnvedCode,
      groupId: calcRequestItems.groupId,
    })
    .from(calcRequestItems)
    .where(eq(calcRequestItems.requestId, requestId));
  const codeOfGroup = new Map(groups.map((g) => [g.id, (g.tnvedCode ?? '').trim()]));
  const edits = items
    .filter((i) => {
      const code = i.groupId ? (codeOfGroup.get(i.groupId) ?? '') : '';
      return code !== '' && (i.tnvedCode ?? '') !== code;
    })
    .map((i) => ({ id: i.id, seq: i.seq, tnvedCode: codeOfGroup.get(i.groupId!)! }));
  if (edits.length === 0) {
    return { ratesPulled, codesStamped: 0, importFilled: 0, memoryFilled: 0, dictionaryFilled: 0, rev: chain ?? null };
  }

  const saved = await saveTable(
    requestId,
    { items: edits, adds: [] },
    ctx,
    chain === undefined ? undefined : { expectRev: chain, handsOff: opts.handsOff },
  );
  return {
    ratesPulled,
    codesStamped: edits.length,
    importFilled: saved.importFilled.length,
    // The same save fills from the memory and (round 2) the book — counted,
    // so the pass's outcome does not undercount where its bazas came from.
    memoryFilled: saved.memoryFilled.length,
    dictionaryFilled: saved.dictionaryFilled.length,
    rev: chain === undefined ? null : saved.rev,
  };
}

// ---------------------------------------------------------------------------
// The table (VED 2.0 phase 2) — one save, auto-grouping by TNVED code
// ---------------------------------------------------------------------------

/**
 * The Excel-table workspace's one write door.
 *
 * The owner's pain this phase exists for: «gruh yasab ulanga tovarlarni
 * ulash juda ish kop». A group stops being a thing a person CREATES — the
 * VED types a TNVED code on the item row and the item lands in that code's
 * group by itself, find-or-create, with the PP-3818 rates pulled from the
 * dictionary at mint. One save carries a hundred cells (per-cell round
 * trips at 100 items is the freeze round 108 measured), so everything runs
 * in ONE transaction opened with `FOR UPDATE` on the request row — the
 * judge's finding: `assertOpen` is a check, not a lock, and two saves
 * minting seqs off the same max(seq) collide on the unique index.
 *
 * TX LAW (#714/#725): nothing inside the transaction calls a pooled
 * helper — the dictionary rates are read BEFORE the tx, the audit rides
 * the tx handle, and the confirmation clears are inline (all FOUR columns,
 * or `calc_groups_confirm_pair_check` 23514s the next press).
 */
export interface TableItemEdit {
  /** The immutable address: seqs are re-minted after a delete (max+1), so an
   * edit keyed by seq could land a stranded draft on DIFFERENT cargo. */
  id: string;
  /** Display order — a refusal names the row by it. */
  seq: number;
  name?: string;
  quantity?: number | null;
  weightKg?: number | null;
  volumeM3?: number | null;
  tnvedCode?: string | null;
  note?: string | null;
  /** The amount in the row's pair unit (juft/litr/m²/sm³). The UNIT is never
   * posted — the server stamps it by `pairUnitFor`: the law's pair unit when
   * the code has one, else the row's own pair BASIS (an m² baza on an advalor
   * code); a posted unit could disagree with the code it rides. */
  measureQty?: number | null;
  /**
   * The unit a measure was STATED in, when nothing else names one (2026-10-09,
   * docs/RASTAMOJKA-TUZATISH.md P3.0): a seller's or a paste's «120 m²» on an
   * uncoded or advalor row. Honoured only where neither the law nor the
   * basis names a different pair — the law still wins.
   */
  measureUnit?: MeasureUnit | null;
  /** The unit «avto» SHOWED when a price was typed with no unit chosen —
   * posted by the screens only; the machine posts none (judge MR-17). */
  shownBasis?: BazaBasis;
  /** The seller's unit WORD — posted only to dismiss it («Bu dona»: null), so
   * a carton or an unknown word stops asking (2026-10-09). */
  unit?: string | null;
  /**
   * The row's baza (0125's four states — `bazaUsd` undefined leaves it alone):
   * - an amount + a basis — priced per that unit, the VED's word;
   * - an amount + NULL basis — «avto»: the stored basis stands, and a row
   *   with none takes the law's default from its FINAL group (18a), stamped
   *   inside the measure pass — never from the pre-tx dictionary read, since
   *   a typed code can join a group whose law a person typed;
   * - NULL amount + a basis — no price yet, but the unit is CHOSEN and stands
   *   (the snap-back the owner reported had a second costume here: a unit
   *   picked on an unpriced row posted nothing and vanished on Saqlash);
   * - NULL + NULL — clears amount, basis and source together.
   */
  bazaUsd?: number | null;
  bazaBasis?: BazaBasis | null;
  /** A row PICKED out of the customs import. The id is a claim: the server
   * re-reads that row, refuses one that does not price this very code, and
   * takes the PRICE and the BASIS from the file — never from the browser
   * (the `pullRates` rule, #778). A posted `bazaUsd` is ignored when this is
   * set; clearing the baza clears this with it. */
  importRowId?: string | null;
  /**
   * The model's one-line REASON for choosing this declaration (0096).
   *
   * SERVER-SIDE ONLY — the browser never posts it, and there is no input for
   * it: it is what the machine said about its own pick, not a field a person
   * edits. A typed baza clears it, like every other half of the provenance.
   */
  bazaReason?: string | null;
  /**
   * What the screen SHOWED under this edit's cells at the press — the stored
   * values of exactly the fields the draft stands on (review PHONE-2). The
   * phone sheet's B6 look is a probe before the post, and a colleague's save
   * landing between that look and this commit would otherwise be overwritten
   * unseen; compared under the request lock, a row that moved since is
   * refused `changed_under` naming it, and the screen brings the change in.
   * Not a lock: the next press, with the change on the screen, carries what
   * it then showed. The grid posts none (its silence is by design), and
   * neither does the machine.
   */
  expect?: TableExpect;
}

/** The stored values an edit was made over — `RowBase` on the screen. */
export type TableExpect = Partial<{
  label: string;
  tnvedCode: string | null;
  quantity: number | null;
  weightKg: number | null;
  volumeM3: number | null;
  note: string | null;
  measureUnit: MeasureUnit | null;
  measureQty: number | null;
  bazaUsd: number | null;
  bazaBasis: BazaBasis | null;
}>;

/**
 * Did the stored row move under what the screen showed? Only the fields the
 * expectation names; numbers at the column's own scale, text trimmed (an
 * empty note is no note). A field that is not a known one, or a value of the
 * wrong shape, counts as moved — a crafted expectation refuses, it never
 * waves a write through.
 */
export function movedUnder(
  expect: TableExpect,
  stored: {
    name: string;
    tnvedCode: string | null;
    quantity: string | null;
    weightKg: string | null;
    volumeM3: string | null;
    note: string | null;
    measureUnit: string | null;
    measureQty: string | null;
    bazaUsd: string | null;
    bazaBasis: string | null;
  },
): boolean {
  const scaled = (v: number | string | null, places: number) =>
    v === null ? null : Number(Number(v).toFixed(places));
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : v === null ? '' : undefined);
  for (const [key, value] of Object.entries(expect)) {
    if (value === undefined) continue;
    switch (key) {
      case 'label':
        if (text(value) !== stored.name.trim()) return true;
        break;
      case 'tnvedCode':
      case 'note':
        if (text(value) !== (stored[key] ?? '').trim()) return true;
        break;
      case 'quantity':
      case 'weightKg':
      case 'volumeM3':
      case 'measureQty':
      case 'bazaUsd': {
        // A number off the wire, never a numeric string read as one (a NaN or
        // an Infinity can equal no stored figure, so it reads as moved anyway).
        if (value !== null && typeof value !== 'number') return true;
        const places = key === 'measureQty' || key === 'bazaUsd' ? 4 : 3;
        if (scaled(value, places) !== scaled(stored[key], places)) return true;
        break;
      }
      case 'measureUnit':
      case 'bazaBasis':
        if ((value ?? null) !== (stored[key] ?? null)) return true;
        break;
      default:
        return true;
    }
  }
  return false;
}

/**
 * Every refusal `saveTable` and the functions it calls can throw, by code —
 * read off the throw sites and pinned by `tests/unit/save-table-refusal.test.ts`,
 * which walks them with TypeScript's parser, so a new refusal in the save is
 * a red test until it is named here. The add door words each one
 * (`AMEND_REFUSAL: Record<SaveTableRefusal, string>`, docs/SAKKIZ-R3.md §2.4),
 * so a missing sentence is a compile error rather than a code on a phone.
 */
export type SaveTableRefusal =
  | 'ai_running'
  | 'already_closed'
  | 'amended_since'
  | 'bad_basis'
  | 'bad_code'
  | 'bad_number'
  | 'basis_shown_changed'
  | 'baza_positive'
  | 'changed_under'
  | 'conflict'
  | 'import_row_missing'
  | 'measure_positive'
  | 'name_required'
  | 'not_found'
  | 'too_many_items';

/** What a save really wrote of the measures — the add door's words read it,
 * so a figure the law dropped is never said «yozildi» (regression-16). */
export type SaveTableApplied = Pick<TableSaveResult, 'measuresDropped' | 'measuresCleared' | 'basisConflict'>;

export interface TableSaveResult {
  /** Freshly minted codes, so the bar can say «+N yangi kod: …» — a typo'd
   * code shows up as a surprise one-item block instead of pricing silently
   * off a prefix match. */
  minted: string[];
  /** Coded-but-ungrouped items the SWEEP placed (intake prefills codes from
   * the TNVED memory, so the commonest request arrives pre-coded with
   * nothing dirty — any save heals the backlog). */
  swept: number;
  added: number;
  /** Legacy same-code duplicate groups this save merged — only ever when
   * their whole rate column set is identical, and always announced. */
  merged: string[];
  /** Rows whose measure pair was CLEARED because the required unit changed —
   * a quantity is a statement IN a unit, and the unit changed. Named, never
   * silent. */
  measuresCleared: number[];
  /** Rows whose posted measure was DROPPED — the code needs no extended
   * unit. Never a whole-save refusal: the box was on the screen in good
   * faith (a new row's law shape is unknowable before the save). */
  measuresDropped: number[];
  /** PRICED rows recoded or added in THIS save whose basis is not the one
   * the new law counts in (0125's A2: a priced row keeps the unit its price
   * was typed in — a number typed «per dona» does not silently become «per
   * juft»). Advisory and NAMED, never a silent rewrite (#171 inverted); an
   * unpriced row simply follows the new code. */
  basisSuspect: number[];
  /** Rows whose basis the law cannot hold (a pair unit on a juft/litr/m²
   * code, after a recode or a file pick): the law's own pair stands, the
   * engine refuses `measure_missing` naming the row, and the select shows
   * ⚠ until a person picks a unit that fits. Never rewritten silently. */
  basisConflict: number[];
  /** New rows whose client id this request ALREADY holds — a retried save
   * whose first answer was lost. Skipped, so a goods line is never written
   * twice (phase 0 of the phone round). */
  alreadySaved: number;
  /** Rows whose EMPTY baza this save filled from the customs import (0094).
   * Named, never silent — his own rule is that a suggestion the VED cannot
   * see is a price nobody stated: «agar to'g'ri bo'lmasa baza yo'q deb VED
   * hodimi o'zi qo'yadi». */
  importFilled: number[];
  /** …and rows filled from a SEALED calculation (0096): the company's own
   * confirmed price for this product, which outranks the file. Named the
   * same way, for the same reason. */
  memoryFilled: number[];
  /** …and rows the `calc_bazas` book filled — round 2's fill, second after
   * the memory (docs/SAKKIZ-R2.md §7.2). Always empty until it lands (K7). */
  dictionaryFilled: number[];
  /**
   * Old rows whose seller's unit word put a number in the wrong column
   * («120» under «m2» in the piece column, stored before the doors learned
   * units, 2026-10-09): this save MOVED it to the column the word names
   * (`normalizeRowUnit`, the one rule every door uses). Named — the VED
   * checks the row, and the seller's own words stay in its note.
   */
  unitsMoved: { seq: number; to: string; note: string }[];
  /** Rows whose seller's word is a carton count or a word no unit list
   * knows: nothing is moved — the count is the VED's to answer («Bu karobka»
   * / «Bu dona»), never the machine's guess. */
  sellerUnitUnresolved: { seq: number; word: string }[];
  /** «avto» prices this save stamped with no unit the screen had shown — the
   * machine's posts, and a new row whose code's law was unknown when it was
   * typed. Named, so a price is never silently re-unit-ed (judge MR-17). */
  basisStamped: { seq: number; basis: BazaBasis }[];
  /** The request's rev AFTER this save, as the save itself wrote it — the
   * screen settles exactly what it posted once a refresh reaches this rev
   * (the phone round, D3). Required: every constructor must answer. */
  rev: number;
}

const CODE_SHAPE = /^\d{4,10}$/;
/** A client-minted row id (phase 0): the same shape the database mints. */
const CLIENT_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parse a table code cell: '' → null, digits 4-10 → trimmed, else refused. */
function tableCode(raw: string | null | undefined, seq: number): string | null {
  const code = (raw ?? '').trim();
  if (!code) return null;
  if (!CODE_SHAPE.test(code)) throw new CalcError('bad_code', seq);
  return code;
}

function tableMeasure(v: number | null | undefined, seq: number): number | null {
  if (v === null || v === undefined) return null;
  if (!isNumber(v)) throw new CalcError('bad_number', seq);
  if (!(v > 0)) throw new CalcError('measure_positive', seq);
  // numeric(12,3) holds nine digits; past it the INSERT dies 22003 as a
  // white page. The cap sits at the true column boundary.
  if (v >= 1e9) throw new CalcError('bad_number', seq);
  return v;
}

type TxHandle = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The four-column confirmation clear, on the TX handle (never the pool). */
async function unconfirmInTx(tx: TxHandle, groupIds: Iterable<string>) {
  const ids = [...new Set(groupIds)].filter(Boolean);
  if (ids.length === 0) return;
  await tx
    .update(calcGroups)
    .set({ confirmedBy: null, confirmedAt: null, confirmVia: null, confirmedWarnings: null })
    .where(inArray(calcGroups.id, ids));
}

/**
 * Lock the request row and refuse what must be refused, INSIDE the tx.
 *
 * `FOR UPDATE` serializes concurrent saves (seq minting, itemCount, the
 * emptied-group delete all stop racing); the completedAt check re-runs
 * under the lock because assertOpen's answer can go stale between the read
 * and the write; and a LIVE AI proposal claim refuses — applyProposal
 * deletes and recreates every group, so a table edit landing mid-pass would
 * be silently destroyed. The claim counts as live for ten minutes: the
 * pass takes single minutes, and a claim a crashed process left behind must
 * not brick the table for ever.
 */
async function lockRequestInTx(
  tx: TxHandle,
  requestId: string,
  opts: { ignoreAiClaim?: boolean } = {},
): Promise<{ rev: number }> {
  const rows = await tx.execute<{
    id: string;
    completed_at: Date | null;
    ai_proposal_started_at: Date | string | null;
    rev: number;
  }>(
    sql`SELECT id, completed_at, ai_proposal_started_at, rev FROM calc_requests WHERE id = ${requestId}::uuid FOR UPDATE`,
  );
  const row = rows[0];
  if (!row) throw new CalcError('not_found');
  if (row.completed_at) throw new CalcError('already_closed');
  // `ignoreAiClaim` exists for exactly one caller: applyProposal, whose OWN
  // flow holds the claim it would otherwise refuse on. The raw value is TEXT
  // here (a raw execute), which aiClaimLive reads as such.
  if (!opts.ignoreAiClaim && aiClaimLive(row.ai_proposal_started_at)) {
    throw new CalcError('ai_running');
  }
  return { rev: row.rev };
}

/** The revision clock's one writer — every mutator moves it, the seal and
 * the confirm doors compare it. An integer under FOR UPDATE cannot collide
 * the way a millisecond timestamp does. */
async function bumpRevInTx(tx: TxHandle, requestId: string) {
  await tx
    .update(calcRequests)
    .set({ rev: sql`${calcRequests.rev} + 1`, updatedAt: new Date() })
    .where(eq(calcRequests.id, requestId));
}

/**
 * EVERY workspace mutator runs through here (or opens its own tx that calls
 * `lockRequestInTx` + bumps — the table doors' shape): lock the request row
 * FIRST — one lock order everywhere, so no two doors can deadlock — re-check
 * closed/claimed under the lock (assertOpen is a check, not a lock: a door
 * statement queued behind a seal must land as a refusal, never as a ghost
 * edit onto a completed request), run the writes, move the clock.
 * `tests/unit/calc-clock.test.ts` derives the mutator list and holds it here.
 */
async function mutateRequest<T>(
  requestId: string,
  fn: (tx: TxHandle, locked: { rev: number }) => Promise<T>,
  /**
   * `expectRev` — the machine's compare-and-set (K14), under the same lock
   * `saveTable` takes it: the proposal's pricing tail threads it through
   * `pullRatesFromDictionary`, so a person's save landing after the claim is
   * released is `conflict` rather than the machine's next base (review
   * P1-R2). Screens pass none. `handsOff` (with `expectRev`): the machine's
   * own write moves the hands-off stamp along with the clock, in this same
   * transaction (docs/SAKKIZ-R3.md K15).
   */
  opts: { expectRev?: number; handsOff?: boolean } = {},
): Promise<T> {
  return db.transaction(async (tx) => {
    const locked = await lockRequestInTx(tx, requestId);
    if (opts.expectRev !== undefined && locked.rev !== opts.expectRev) throw new CalcError('conflict');
    const out = await fn(tx, locked);
    await bumpRevInTx(tx, requestId);
    // The bump is `rev + 1` under this transaction's FOR UPDATE.
    if (opts.handsOff && opts.expectRev !== undefined) {
      await advanceHandsOffInTx(tx, requestId, opts.expectRev, locked.rev + 1);
    }
    return out;
  });
}

/**
 * Find-or-create groups by code and move the given items, on loaded state.
 *
 * Pure orchestration over tx statements. `rates` was read BEFORE the tx;
 * a code the book does not answer mints with NULL rates and NULL source —
 * 'dictionary' over nulls would be a provenance lie the warnings and E1's
 * counters read as the book's word. Returns what to unconfirm and what got
 * minted; the caller deletes emptied groups AFTER all moves (a group that
 * loses its last item to a sibling in the same save is empty only at the
 * end).
 */
async function autoGroupInTx(
  tx: TxHandle,
  requestId: string,
  state: {
    groups: { id: string; seq: number; tnvedCode: string | null }[];
    /** seq → target code (null = ungroup). */
    moves: Map<number, string | null>;
    itemGroupBySeq: Map<number, string | null>;
    rates: Map<string, RatesRow>;
  },
): Promise<{ minted: { id: string; code: string }[]; touched: Set<string> }> {
  const { groups, moves, itemGroupBySeq, rates } = state;
  const byCode = new Map<string, { id: string }>();
  for (const g of groups) {
    const code = (g.tnvedCode ?? '').trim();
    // First by seq wins — one code, one group; a second same-code group is a
    // legacy arrangement the auto-path never adds to.
    if (code && !byCode.has(code)) byCode.set(code, { id: g.id });
  }
  let nextGroupSeq = groups.reduce((m, g) => Math.max(m, g.seq), 0) + 1;
  const minted: { id: string; code: string }[] = [];
  const touched = new Set<string>();

  for (const [seq, code] of moves) {
    const was = itemGroupBySeq.get(seq) ?? null;
    let target: string | null = null;
    if (code !== null) {
      const existing = byCode.get(code);
      if (existing) {
        target = existing.id;
      } else {
        const hit = rates.get(code) ?? null;
        const [made] = await tx
          .insert(calcGroups)
          .values({
            requestId,
            seq: nextGroupSeq++,
            label: code,
            tnvedCode: code,
            dutyPct: hit ? hit.dutyPct.toFixed(3) : null,
            vatPct: hit ? hit.vatPct.toFixed(3) : null,
            // The fee is the DECLARATION's (customsFeeFor), never a per-code
            // number — same rule as pullRatesFromDictionary.
            feeUsd: null,
            dutyMode: hit && hit.dutyMode !== 'advalor' ? hit.dutyMode : null,
            dutySpecific: hit?.dutySpecific != null ? hit.dutySpecific.toFixed(4) : null,
            dutyUnit: hit?.dutyUnit ?? null,
            rateSource: hit ? 'dictionary' : null,
          })
          .returning({ id: calcGroups.id });
        target = made!.id;
        byCode.set(code, { id: target });
        minted.push({ id: target, code });
      }
    }
    if (was === target) continue;
    await tx
      .update(calcRequestItems)
      .set({ groupId: target })
      .where(and(eq(calcRequestItems.requestId, requestId), eq(calcRequestItems.seq, seq)));
    itemGroupBySeq.set(seq, target);
    // Both ends of the move lose their ✅ — the numbers each was about moved.
    if (was) touched.add(was);
    if (target) touched.add(target);
  }
  return { minted, touched };
}

/** Delete this request's groups that ended the save memberless. Only ever
 * called after every move has landed — and only inside the caller's tx. */
async function pruneEmptyGroupsInTx(
  tx: TxHandle,
  requestId: string,
  candidateIds: Iterable<string>,
): Promise<void> {
  const ids = [...new Set(candidateIds)].filter(Boolean);
  if (ids.length === 0) return;
  await tx.execute(sql`
    DELETE FROM calc_groups g
     WHERE g.request_id = ${requestId}::uuid
       AND g.id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
       AND NOT EXISTS (SELECT 1 FROM calc_request_items i WHERE i.group_id = g.id)
  `);
}

/** count(*) is the arbiter — a cached itemCount under concurrency is how
 * two saves each pass the cap and the label lies (judge #5/#38).
 *
 * It also moves the clock — exactly once per table save and per delete, an
 * empty save included — and answers the rev it wrote, so the screen can
 * settle the drafts it posted at the server's OWN revision (the phone
 * round's D3: a refresh can land a colleague's rev first). */
async function recountItemsInTx(tx: TxHandle, requestId: string): Promise<{ n: number; rev: number }> {
  const rows = await tx.execute<{ n: string }>(
    sql`SELECT count(*) AS n FROM calc_request_items WHERE request_id = ${requestId}::uuid`,
  );
  const n = Number(rows[0]?.n ?? 0);
  const [bumped] = await tx
    .update(calcRequests)
    .set({ itemCount: n, rev: sql`${calcRequests.rev} + 1`, updatedAt: new Date() })
    .where(eq(calcRequests.id, requestId))
    .returning({ rev: calcRequests.rev });
  return { n, rev: bumped!.rev };
}

/**
 * One row's answer from a SEALED calculation, ready to be written (0096).
 *
 * The memory outranks the customs file: the file is what SOMEBODY ELSE
 * declared for this code, the memory is what THIS company confirmed and
 * sealed for this product. Both are still a suggestion the VED can retype.
 */
interface MemoryFill {
  bazaUsd: number;
  basis: BazaBasis;
  memoryItemId: string;
}

/** One row's answer from the customs import, ready to be written. */
interface ImportFill {
  /** The code the suggestion was made FOR — re-checked inside the tx. */
  code: string;
  bazaUsd: number;
  basis: BazaBasis;
  importRowId: string;
}

interface ImportFillPlan {
  byItemId: Map<string, ImportFill>;
  /** Keyed by the add's index, because a ghost row has no id until it is
   * inserted; the insert maps them onto the minted ids. */
  byAddIndex: Map<number, ImportFill>;
}

const EMPTY_FILL_PLAN: ImportFillPlan = { byItemId: new Map(), byAddIndex: new Map() };

/**
 * The import fill's answers ACROSS saves (review perf-4), keyed by the batch
 * that answered and everything the read depends on: the code, the units in
 * their order, the name, the per-piece weight and the similarity threshold.
 *
 * One customs pass saves up to four times (the memory's codes, the
 * grouping's pricing, the sweep straight after it, the pick), and a VED
 * presses «Saqlash» again and again on a request whose empty rows the file
 * cannot fill. Every one of those saves asked the same rows of the same
 * batch the same unbounded trigram scan, on the pool, and got the same
 * answer — the per-save memo spared only twins inside one save.
 *
 * Safe because a READY batch's rows never change: rows are written only
 * while a batch is 'processing', the re-run's wipe comes after its claim
 * (import-service.ts), and a ready batch is only ever deleted whole — after
 * which the chooser stops naming it, so its key is never asked again (a
 * fill planned just before the delete is dropped by the transaction's own
 * re-check of the rows it points at). Bounded, oldest out first; per
 * process, so a restart costs one scan per shape.
 */
const IMPORT_FILL_MEMO_CAP = 2000;
const importFillMemo = new Map<string, ImportFill | null>();

function recallImportFill(key: string): ImportFill | null | undefined {
  const fill = importFillMemo.get(key);
  if (fill === undefined) return undefined;
  // Re-inserted, so the Map's own order is the order of last use.
  importFillMemo.delete(key);
  importFillMemo.set(key, fill);
  return fill;
}

function rememberImportFill(key: string, fill: ImportFill | null): void {
  importFillMemo.delete(key);
  importFillMemo.set(key, fill);
  while (importFillMemo.size > IMPORT_FILL_MEMO_CAP) {
    const oldest = importFillMemo.keys().next().value;
    if (oldest === undefined) break;
    importFillMemo.delete(oldest);
  }
}

/** One row's answer from the `calc_bazas` book (round 2), ready to be written. */
interface DictionaryFill {
  bazaUsd: number;
  basis: BazaBasis;
  /** The `productKey` the book answered for — re-checked inside the tx, so a
   * name this same save renamed is never filled with the old name's price. */
  key: string;
}

/**
 * THE ORDER of the auto-fill — the owner's, in one home (docs/SAKKIZ-R2.md
 * §7.2): what this company SEALED for this product, then what the VED wrote
 * into the BOOK for it, then what somebody else DECLARED for its code. The
 * one fill loop inside `saveTable` walks exactly this list, and
 * `tests/integration/dictionary-fill.integration.test.ts` reorders it to
 * prove the order is load-bearing.
 */
const SOURCES = ['memory', 'dictionary', 'import'] as const;
type FillSource = (typeof SOURCES)[number];

/** The bases a higher source offers a row before the transaction — what lets
 * the import skip a row it could not win anyway (performance-7). */
interface AnsweredAbove {
  byItemId: Map<string, BazaBasis[]>;
  byAddIndex: Map<number, BazaBasis[]>;
}

/**
 * The sealed memory's auto-fill, computed on the POOL before the transaction.
 *
 * Same shape and same discipline as the import's below it: only rows that
 * will end this save BAZA-LESS are asked about, the answer is applied inside
 * the tx only where the state still agrees, and the basis must be one the
 * row's own law allows. A code is NOT required here — the memory is keyed on
 * the product NAME, which is what the owner's sentence is about.
 */
async function suggestMemoryFills(input: {
  requestId: string;
  standing: {
    id: string;
    name: string;
    quantity: string | null;
    weightKg: string | null;
    bazaUsd: string | null;
  }[];
  itemEdits: {
    id: string;
    name?: string;
    quantity?: number | null;
    weightKg?: number | null;
    bazaUsd?: number | null;
  }[];
  withCodes: { name: string; quantity: number | null; weightKg: number | null; bazaUsd: number | null }[];
}): Promise<{ byItemId: Map<string, MemoryFill>; byAddIndex: Map<number, MemoryFill> }> {
  const empty = { byItemId: new Map<string, MemoryFill>(), byAddIndex: new Map<number, MemoryFill>() };
  const num = (v: string | null) => (v === null ? null : Number(v));
  const wants: { key: { kind: 'item'; id: string } | { kind: 'add'; index: number }; name: string }[] = [];

  const editById = new Map(input.itemEdits.map((e) => [e.id, e]));
  for (const row of input.standing) {
    const e = editById.get(row.id);
    const baza = e && e.bazaUsd !== undefined ? e.bazaUsd : num(row.bazaUsd);
    if (baza !== null) continue;
    wants.push({
      key: { kind: 'item', id: row.id },
      name: e && e.name !== undefined ? e.name : row.name,
    });
  }
  input.withCodes.forEach((r, index) => {
    if (r.bazaUsd !== null) return;
    wants.push({ key: { kind: 'add', index }, name: r.name });
  });
  if (wants.length === 0) return empty;

  const hits = await sealedMemoryFor(
    wants.map((w) => w.name),
    { excludeRequestId: input.requestId },
  );
  if (hits.size === 0) return empty;

  const plan = { byItemId: new Map<string, MemoryFill>(), byAddIndex: new Map<number, MemoryFill>() };
  for (const w of wants) {
    const hit = hits.get(itemNameNorm(w.name));
    // A sealed row with no baza remembers a CODE and nothing to price with.
    if (!hit || hit.bazaUsd === null || hit.bazaBasis === null) continue;
    const fill: MemoryFill = {
      bazaUsd: hit.bazaUsd,
      basis: hit.bazaBasis,
      memoryItemId: hit.itemId,
    };
    if (w.key.kind === 'item') plan.byItemId.set(w.key.id, fill);
    else plan.byAddIndex.set(w.key.index, fill);
  }
  return plan;
}

/**
 * The BOOK's auto-fill (round 2, §7.2), computed on the POOL before the
 * transaction — the memory's discipline exactly: every row that will end this
 * save BAZA-LESS is asked, NO code is required (the book is keyed by the
 * product NAME, through the same `productKey` the book itself writes with —
 * never a fourth copy of the name rule), and the answer is applied inside the
 * tx only where the state still agrees. One indexed read for every name, so
 * it is asked for ALL the wants; which source wins is decided in the tx.
 */
async function suggestDictionaryFills(input: {
  standing: { id: string; name: string; bazaUsd: string | null }[];
  itemEdits: { id: string; name?: string; bazaUsd?: number | null }[];
  withCodes: { name: string; bazaUsd: number | null }[];
}): Promise<{ byItemId: Map<string, DictionaryFill>; byAddIndex: Map<number, DictionaryFill> }> {
  const plan = { byItemId: new Map<string, DictionaryFill>(), byAddIndex: new Map<number, DictionaryFill>() };
  const wants: { key: { kind: 'item'; id: string } | { kind: 'add'; index: number }; name: string }[] = [];
  const editById = new Map(input.itemEdits.map((e) => [e.id, e]));
  for (const row of input.standing) {
    const e = editById.get(row.id);
    const baza = e && e.bazaUsd !== undefined ? e.bazaUsd : row.bazaUsd === null ? null : Number(row.bazaUsd);
    if (baza !== null) continue;
    wants.push({ key: { kind: 'item', id: row.id }, name: e && e.name !== undefined ? e.name : row.name });
  }
  input.withCodes.forEach((r, index) => {
    if (r.bazaUsd !== null) return;
    wants.push({ key: { kind: 'add', index }, name: r.name });
  });
  if (wants.length === 0) return plan;

  const book = await bazasFor(
    wants.map((w) => w.name),
    onDate(),
  );
  if (book.size === 0) return plan;
  for (const w of wants) {
    const key = productKey(w.name);
    const hit = book.get(key);
    if (!hit) continue;
    const fill: DictionaryFill = { bazaUsd: hit.bazaUsd, basis: hit.basis, key };
    if (w.key.kind === 'item') plan.byItemId.set(w.key.id, fill);
    else plan.byAddIndex.set(w.key.index, fill);
  }
  return plan;
}

/**
 * The import's auto-fill, computed on the POOL before the transaction.
 *
 * Only rows that will end this save CODED — with a FULL ten-digit code — and
 * BAZA-LESS are asked about: a price the VED typed is never second-guessed, a
 * code-less row has nothing to look up, and a HEADING is never auto-filled
 * (round 2, §7.4: its best row is some subheading's, and only a choice that
 * recodes the row may land one).
 *
 * …and only what the memory and the book LEAVE (performance-7): the import's
 * trigram scan is the costly read of a save, and its answer could only ever
 * be used if a higher source's in-transaction re-check failed. A higher
 * source counts as answering only in a unit this row allows before the tx —
 * a book price «per dona» on a weight-only row answers nothing, and the file
 * is still asked — and «allows» is judged under EVERY law the row can end
 * the save under, the blocks' as well as the book's (review P2-REG-3).
 * Stated: when THIS save's own edits change the row's units inside the tx (a
 * measure posted, a block re-lawed in the same press) and the higher
 * source's unit drops out, the row stays empty for this save; the next save,
 * judging by the laws then standing, asks the import again. `unitsForRow`
 * says which of the file's units may price the row — the law when it pins
 * one, the row's own figures when it does not — so a per-m² declaration can
 * never land on a per-kg row, and the similarity threshold does the rest.
 * His own rule: «agar to'g'ri bo'lmasa baza yo'q deb VED hodimi o'zi
 * qo'yadi.»
 */
async function suggestImportFills(input: {
  standing: {
    id: string;
    name: string;
    tnvedCode: string | null;
    quantity: string | null;
    weightKg: string | null;
    volumeM3: string | null;
    bazaUsd: string | null;
    bazaBasis: string | null;
    measureUnit: string | null;
    measureQty: string | null;
  }[];
  itemEdits: {
    id: string;
    name?: string;
    tnvedCode?: string | null;
    quantity?: number | null;
    weightKg?: number | null;
    volumeM3?: number | null;
    bazaUsd?: number | null;
    bazaBasis?: BazaBasis | null;
    measureQty?: number | null;
  }[];
  withCodes: {
    name: string;
    tnvedCode: string | null;
    quantity: number | null;
    weightKg: number | null;
    volumeM3: number | null;
    bazaUsd: number | null;
    bazaBasis: BazaBasis | null;
    measureUnit?: string | null;
    measureQty?: number | null;
  }[];
  rates: Map<string, RatesRow>;
  /** Rows the memory or the book already answers, with the bases they offer. */
  answered: AnsweredAbove;
  /** The duty unit of every block this request already holds, by its code —
   * the law a row of that code joins in the tx, which a typed override or a
   * block minted before the book moved makes differ from the book's. */
  blockLaws: Map<string, (string | null)[]>;
}): Promise<ImportFillPlan> {
  type Want = {
    key: { kind: 'item'; id: string } | { kind: 'add'; index: number };
    code: string;
    name: string;
    quantity: number | null;
    weightKg: number | null;
    volumeM3: number | null;
    /** The unit the VED CHOSE for this still-unpriced row (0125) — a stored
     * basis on a baza-less row is always a choice, never a stamp. */
    chosen: BazaBasis | null;
    /** A pair the row STATES (2026-10-09) — `unitsForRow` answers in it. */
    statedPair: 'm2' | 'juft' | 'litr' | null;
  };
  const num = (v: string | null) => (v === null ? null : Number(v));
  const wants: Want[] = [];

  const editById = new Map(input.itemEdits.map((e) => [e.id, e]));
  for (const s of input.standing) {
    const e = editById.get(s.id);
    const code = e && e.tnvedCode !== undefined ? e.tnvedCode : s.tnvedCode;
    const baza = e && e.bazaUsd !== undefined ? e.bazaUsd : num(s.bazaUsd);
    if (!code || baza !== null || !isFullCode(code)) continue;
    const storedBasis = isBazaBasis(s.bazaBasis) ? s.bazaBasis : null;
    wants.push({
      key: { kind: 'item', id: s.id },
      code,
      name: e && e.name !== undefined ? e.name : s.name,
      quantity: e && e.quantity !== undefined ? e.quantity : num(s.quantity),
      weightKg: e && e.weightKg !== undefined ? e.weightKg : num(s.weightKg),
      volumeM3: e && e.volumeM3 !== undefined ? e.volumeM3 : num(s.volumeM3),
      chosen: e && e.bazaUsd !== undefined ? (e.bazaBasis ?? null) : storedBasis,
      statedPair: statedPairOf(s.measureUnit, e && e.measureQty !== undefined ? e.measureQty : num(s.measureQty)),
    });
  }
  input.withCodes.forEach((r, index) => {
    if (!r.tnvedCode || r.bazaUsd !== null || !isFullCode(r.tnvedCode)) return;
    wants.push({
      key: { kind: 'add', index },
      code: r.tnvedCode,
      name: r.name,
      quantity: r.quantity,
      weightKg: r.weightKg,
      volumeM3: r.volumeM3,
      chosen: r.bazaBasis,
      statedPair: statedPairOf(r.measureUnit ?? null, r.measureQty ?? null),
    });
  });
  // What the import may price, before it is asked: a row the memory or the
  // book already answers IN A UNIT THIS ROW ALLOWS is the higher source's,
  // and the file's scan for it could only ever be thrown away.
  const unitsOf = (w: Want, dutyUnit: string | null) =>
    unitsForRow({
      dutyUnit,
      chosen: w.chosen,
      hasWeight: w.weightKg !== null && w.weightKg > 0,
      hasQuantity: w.quantity !== null && w.quantity > 0,
      hasVolume: w.volumeM3 !== null && w.volumeM3 > 0,
      statedPair: w.statedPair,
    });
  /**
   * EVERY law the row can end this save under (review P2-REG-3): the book's,
   * for a block this save mints, and that of every block of this code it
   * already holds — the one the tx's fill will actually judge by. A block
   * whose law a person typed, or one minted before the book moved, differs
   * from the book for good; judged by the book alone, a higher source the tx
   * then refuses spared the import on EVERY save, and the row stayed empty
   * for ever where the file would have filled it. So the import is spared
   * only where the higher source wins under all of them.
   */
  const lawsOf = (w: Want) => [input.rates.get(w.code)?.dutyUnit ?? null, ...(input.blockLaws.get(w.code) ?? [])];
  const asking = wants
    .map((w) => ({ w, units: unitsOf(w, input.rates.get(w.code)?.dutyUnit ?? null) }))
    .filter(({ w }) => {
      const above =
        w.key.kind === 'item' ? input.answered.byItemId.get(w.key.id) : input.answered.byAddIndex.get(w.key.index);
      return !above?.some((basis) =>
        lawsOf(w).every((law) => unitsOf(w, law).some((u) => BASIS_FOR_UNIT[u] === basis)),
      );
    });
  if (asking.length === 0) return EMPTY_FILL_PLAN;

  // Which quarter answers is a question PER CODE (round 2, §7.3): the newest
  // file still answers every code it holds five declarations of, and a code
  // it is silent about is answered by the newest file that has enough. An
  // EMPTY map is «nothing imported yet» — the module ships with an empty
  // table, exactly as the four dictionaries do, and a request saved today
  // must behave as it did before.
  const chosen = await batchesForCodes(asking.map(({ w }) => w.code));
  if (chosen.size === 0) return EMPTY_FILL_PLAN;

  const minSimRaw = await getSetting('import_baza_min_sim');
  const minSim = Number(minSimRaw);

  const plan: ImportFillPlan = { byItemId: new Map(), byAddIndex: new Map() };
  // One question per DISTINCT row shape and batch — within this save (a
  // fifty-line invoice repeats the same product under one code, and asking
  // per line is fifty identical trigram scans, #432) and across saves
  // (`importFillMemo`, review perf-4).
  for (const { w, units } of asking) {
    const batchId = chosen.get(w.code)?.batchId;
    if (!batchId) continue;
    // His rule for piece goods: «har bir tovarni ogirligiga qaraymiz». Only
    // meaningful when the row states BOTH a count and a weight.
    const perPiece =
      w.quantity !== null && w.quantity > 0 && w.weightKg !== null && w.weightKg > 0
        ? w.weightKg / w.quantity
        : null;
    const memo = `${batchId}|${minSimRaw ?? ''}|${w.code}|${units.join('+')}|${w.name}|${perPiece ?? ''}`;
    let fill = recallImportFill(memo);
    if (fill === undefined) {
      fill = null;
      // First unit that answers wins; the order IS the preference.
      for (const unit of units) {
        const sug = await suggestImportBaza(
          { tnvedCode: w.code, name: w.name, units: [unit], weightPerUnitKg: perPiece },
          { batchId, minSim: Number.isFinite(minSim) ? minSim : undefined },
        );
        if (!sug.auto) continue;
        fill = {
          code: w.code,
          bazaUsd: sug.auto.pricePerUnitUsd,
          basis: BASIS_FOR_UNIT[unit],
          importRowId: sug.auto.id,
        };
        break;
      }
      rememberImportFill(memo, fill);
    }
    if (!fill) continue;
    if (w.key.kind === 'item') plan.byItemId.set(w.key.id, fill);
    else plan.byAddIndex.set(w.key.index, fill);
  }
  return plan;
}

export async function saveTable(
  requestId: string,
  input: {
    items: TableItemEdit[];
    adds: TableNewItem[];
    /**
     * The shipment's totals and cities as a PATCH (the add door's table
     * answers, docs/SAKKIZ-R3.md K15): only the keys present are written,
     * each by `setCargoFacts`' own rules (`cargoPatchOf`). No `null`: an
     * addition never clears a total or a city.
     */
    cargo?: { weightKg?: number; volumeM3?: number; fromCity?: string; toCity?: string };
  },
  ctx: AuditContext,
  /**
   * `expectRev` — the MACHINE's compare-and-set (docs/SAKKIZ-R2.md K14). A
   * prefill step quotes the revision its own previous write left; a person
   * who saved in between moved it, and the machine's save is then `conflict`
   * and writes nothing. Screens post none: a person's save is never refused
   * for being later than another person's (the phone round's per-cell
   * `expect` is that rule's own door).
   *
   * `handsOff` (with `expectRev`) — the save moves the hands-off stamp from
   * the revision it expected to the one it wrote, in its own transaction.
   * `inTx` runs LAST inside the same transaction, after the clock moved and
   * after the measure pass, and is told what the save really wrote — the add
   * door's thread message and words say exactly that. Nothing on a screen
   * passes either.
   */
  opts?: {
    expectRev?: number;
    handsOff?: boolean;
    inTx?: (tx: TxHandle, rev: number, applied: SaveTableApplied) => Promise<void>;
    /**
     * `sawRev` — a SCREEN's save: the revision its grid was drawn at (review
     * lmp-1). A seller's APPLIED addition newer than that refuses the save
     * `amended_since` (P6's own predicate, `amendedSinceSql`), so a VED's
     * figure typed over the stale screen never overwrites the seller's
     * «2: 50 dona» it never saw. Keyed on `calc_amendments`, never on `rev`
     * moving: another VED's save and the machine's pass still never refuse it
     * — his 2b, the desktop is last-writer-wins between people. The add door
     * and the machine pass none.
     */
    sawRev?: number;
  },
): Promise<TableSaveResult> {
  const cargo = input.cargo ? cargoPatchOf(input.cargo) : null;
  // Validate every cell BEFORE anything is written, naming the row. A ghost
  // (new) row is named by a NEGATIVE seq — the screen renders «yangi qator».
  const itemEdits = input.items.map((e) => ({
    id: e.id,
    seq: e.seq,
    name: e.name === undefined ? undefined : e.name.trim().slice(0, 300),
    quantity: e.quantity === undefined ? undefined : tableMeasure(e.quantity, e.seq),
    weightKg: e.weightKg === undefined ? undefined : tableMeasure(e.weightKg, e.seq),
    volumeM3: e.volumeM3 === undefined ? undefined : tableMeasure(e.volumeM3, e.seq),
    tnvedCode: e.tnvedCode === undefined ? undefined : tableCode(e.tnvedCode, e.seq),
    note: e.note === undefined ? undefined : (e.note ?? '').trim().slice(0, 500) || null,
    measureQty: e.measureQty === undefined ? undefined : tableMeasure(e.measureQty, e.seq),
    measureUnit: e.measureUnit,
    shownBasis: e.shownBasis,
    unit: e.unit === undefined ? undefined : e.unit?.trim().slice(0, 20) || null,
    bazaUsd: e.bazaUsd,
    bazaBasis: e.bazaBasis,
    importRowId: e.importRowId ?? null,
    // Capped like every other free-text field that reaches a column, and it
    // is the MACHINE's text — a browser posts none, so this is only ever the
    // prefill's own sentence.
    bazaReason:
      e.bazaReason === undefined ? null : (e.bazaReason ?? '').trim().slice(0, 300) || null,
  }));
  for (const e of itemEdits) {
    if (e.name !== undefined && !e.name) throw new CalcError('name_required', e.seq);
    checkBazaPair(e, e.seq);
    checkUnitClaims(e, e.seq);
  }
  const adds = input.adds.map((r, i) => {
    const seq = -(i + 1);
    const name = r.name.trim().slice(0, 300);
    if (!name) throw new CalcError('name_required', seq);
    checkBazaPair(r, seq);
    checkUnitClaims(r, seq);
    // A client id is a CLAIM like any other id off a form: it must at least
    // look like one, or a crafted string reaches the uuid column as a 22P02.
    const clientId = r.clientId ?? null;
    if (clientId !== null && !CLIENT_ID_SHAPE.test(clientId)) throw new CalcError('not_found', seq);
    return {
      clientId: clientId === null ? null : clientId.toLowerCase(),
      name,
      quantity: tableMeasure(r.quantity ?? null, seq),
      unit: r.unit?.trim().slice(0, 20) || null,
      weightKg: tableMeasure(r.weightKg ?? null, seq),
      volumeM3: tableMeasure(r.volumeM3 ?? null, seq),
      tnvedCode: tableCode(r.tnvedCode, seq),
      note: r.note?.trim().slice(0, 500) || null,
      measureQty: tableMeasure(r.measureQty ?? null, seq),
      // undefined = «not said» (the server stamps the row's own unit); null
      // would read as «said: none» and clear a stored pair on a retry.
      measureUnit: r.measureUnit,
      shownBasis: r.shownBasis,
      bazaUsd: r.bazaUsd === undefined ? null : r.bazaUsd,
      bazaBasis: r.bazaBasis === undefined ? null : r.bazaBasis,
    };
  });

  // The dictionary reads live OUTSIDE the tx (#714). ONE ratesForCodes over
  // the UNION: every code this save types, every coded-but-ungrouped item
  // already standing (the sweep's targets), the adds' typed codes AND the
  // memory-resolved ones — a partial union mints groups with NULL rates and
  // silently degrades «prices on its first save» to «type them by hand».
  const standing = await db
    .select({
      id: calcRequestItems.id,
      seq: calcRequestItems.seq,
      name: calcRequestItems.name,
      tnvedCode: calcRequestItems.tnvedCode,
      groupId: calcRequestItems.groupId,
      quantity: calcRequestItems.quantity,
      weightKg: calcRequestItems.weightKg,
      volumeM3: calcRequestItems.volumeM3,
      bazaUsd: calcRequestItems.bazaUsd,
      bazaBasis: calcRequestItems.bazaBasis,
      measureUnit: calcRequestItems.measureUnit,
      measureQty: calcRequestItems.measureQty,
    })
    .from(calcRequestItems)
    .where(eq(calcRequestItems.requestId, requestId));
  let withCodes = adds;
  if (adds.length > 0) {
    // The TNVED memory fills codes exactly as openCalcRequest does — an
    // added item must not arrive uncoded while its twin from intake is coded.
    const { tnvedFor, productKey } = await import('../tnved/service');
    const known = await tnvedFor(adds.map((r) => r.name));
    withCodes = adds.map((r) => ({
      ...r,
      tnvedCode: r.tnvedCode || known.get(productKey(r.name))?.tnvedCode || null,
    }));
  }
  const editedCodes = itemEdits.map((e) => e.tnvedCode).filter((c): c is string => !!c);
  // Every standing coded row, not only the ungrouped: the sweep also
  // re-homes a coded row standing in another code's block (P2.10d), and a
  // block it mints must carry the book's law like any other.
  const sweepCodes = standing
    .filter((i) => (i.tnvedCode ?? '').trim())
    .map((i) => i.tnvedCode!.trim());
  const addCodes = withCodes.map((r) => r.tnvedCode).filter((c): c is string => !!c);
  const rates = await ratesForCodes([...editedCodes, ...sweepCodes, ...addCodes], onDate());

  // The picker's claims, resolved on the POOL before the tx (#714). The file
  // answers the price and the basis; the browser only says WHICH row.
  const pickedRows = new Map<string, ImportBazaRow>();
  const pickedIds = [...new Set(itemEdits.map((e) => e.importRowId).filter((v): v is string => !!v))];
  if (pickedIds.length > 0) {
    for (const e of itemEdits) {
      if (!e.importRowId || pickedRows.has(e.importRowId)) continue;
      // The code the row will CARRY after this save — a pick and a recode can
      // ride one press, and the file row must price the code that lands.
      const code = e.tnvedCode !== undefined ? e.tnvedCode : (standing.find((s) => s.id === e.id)?.tnvedCode ?? null);
      if (!code) throw new CalcError('import_row_missing', e.seq);
      const row = await importRowForCode(e.importRowId, code);
      if (!row) throw new CalcError('import_row_missing', e.seq);
      pickedRows.set(e.importRowId, row);
    }
  }
  // The picked price REPLACES whatever the browser posted, and does it here
  // so the edit loop below stays one baza writer.
  for (const e of itemEdits) {
    const row = e.importRowId ? pickedRows.get(e.importRowId) : undefined;
    if (!row) continue;
    e.bazaUsd = row.pricePerUnitUsd;
    e.bazaBasis = row.basis;
  }

  /**
   * The auto-fill, in the owner's order (`SOURCES`): the SEALED memory
   * (0096), then the BOOK (round 2), then the customs import (spec §2.4).
   *
   * What this company sealed for this product beats what the VED wrote into
   * the book for it, and both beat what somebody else declared for the code.
   * All three are suggestions the VED can retype, each is marked on the row,
   * and each is recorded by the ✅. Every plan is computed HERE, on the pool,
   * and applied inside the tx only where the state still agrees (#714) — the
   * import last of the three because it is the costly read, and it is not
   * even asked about a row a higher source already answers.
   */
  const memoryAuto = await suggestMemoryFills({ requestId, standing, itemEdits, withCodes });
  const dictionaryAuto = await suggestDictionaryFills({ standing, itemEdits, withCodes });
  // What may spare the import its read is whatever `SOURCES` puts BEFORE it
  // — read off the one list, so the order has one home here too.
  const answered: AnsweredAbove = { byItemId: new Map(), byAddIndex: new Map() };
  const offer = <K>(into: Map<K, BazaBasis[]>, key: K, basis: BazaBasis) =>
    into.set(key, [...(into.get(key) ?? []), basis]);
  const above = { memory: memoryAuto, dictionary: dictionaryAuto } as const;
  for (const source of SOURCES) {
    if (source === 'import') break;
    for (const [id, fill] of above[source].byItemId) offer(answered.byItemId, id, fill.basis);
    for (const [index, fill] of above[source].byAddIndex) offer(answered.byAddIndex, index, fill.basis);
  }
  // The laws of the blocks this request already holds, by code — on the pool
  // with the rest of the pre-tx reads (#714), for the import's skip.
  const blocks = await db
    .select({ tnvedCode: calcGroups.tnvedCode, dutyUnit: calcGroups.dutyUnit })
    .from(calcGroups)
    .where(eq(calcGroups.requestId, requestId));
  const blockLaws = new Map<string, (string | null)[]>();
  for (const g of blocks) {
    const code = (g.tnvedCode ?? '').trim();
    if (code) blockLaws.set(code, [...(blockLaws.get(code) ?? []), g.dutyUnit]);
  }
  const importAuto = await suggestImportFills({ standing, itemEdits, withCodes, rates, answered, blockLaws });

  return db.transaction(async (tx): Promise<TableSaveResult> => {
    const locked = await lockRequestInTx(tx, requestId);
    // `confirmGroup`'s idiom, under the same lock: a revision that moved since
    // the caller read it means a person has been here.
    if (opts?.expectRev !== undefined && locked.rev !== opts.expectRev) throw new CalcError('conflict');
    // Under the same lock, on this transaction (#714): an addition that
    // committed while the save waited is seen by the next statement. Thrown
    // HERE, by P6's one predicate, so `SaveTableRefusal`'s derived fence reads
    // the code off this body.
    if (opts?.sawRev !== undefined) {
      const [seen] = await tx.execute<{ amended: boolean }>(
        sql`SELECT ${amendedSinceSql(requestId, opts.sawRev)} AS amended`,
      );
      if (seen?.amended) throw new CalcError('amended_since');
    }
    if (cargo && Object.keys(cargo).length > 0) {
      await tx.update(calcRequests).set(cargo).where(eq(calcRequests.id, requestId));
    }

    // Every import row this save will point at, re-read with its batch held
    // against a delete until we commit (review concurrency-10): the picks
    // and the fill were resolved on the pool, and the file may have been
    // deleted since. A person's pick that vanished is refused by its row,
    // exactly as one that had vanished before the read; a FILL that vanished
    // is simply not written — the next save asks the chooser again.
    const importAlive = await lockImportRowsInTx(tx, [
      ...[...pickedRows.values()].map((r) => r.id),
      ...[...importAuto.byItemId.values(), ...importAuto.byAddIndex.values()].map((f) => f.importRowId),
    ]);
    for (const e of itemEdits) {
      const picked = e.importRowId ? pickedRows.get(e.importRowId) : undefined;
      if (picked && !importAlive.has(picked.id)) throw new CalcError('import_row_missing', e.seq);
    }

    const items = await tx
      .select()
      .from(calcRequestItems)
      .where(eq(calcRequestItems.requestId, requestId))
      .orderBy(asc(calcRequestItems.seq));
    const groups = await tx
      .select({ id: calcGroups.id, seq: calcGroups.seq, tnvedCode: calcGroups.tnvedCode })
      .from(calcGroups)
      .where(eq(calcGroups.requestId, requestId))
      .orderBy(asc(calcGroups.seq));
    const byId = new Map(items.map((i) => [i.id, i]));
    const itemGroupBySeq = new Map(items.map((i) => [i.seq, i.groupId]));

    /**
     * Phase 0 of the phone round: a NEW row carries the id its screen minted,
     * so a save whose answer was lost — a phone connection, a second press
     * while the refresh is still on its way — can be pressed again without
     * writing the goods twice. Decided UNDER the request lock, so two presses
     * cannot both find the id absent. An id this request already holds is
     * that same row, saved: skipped, and the retry reads as a save. An id
     * another request holds is not this screen's row at all — refused, like
     * every other foreign id (#864's teleport family).
     */
    const claimed = withCodes.map((r) => r.clientId).filter((v): v is string => v !== null);
    let alreadySaved = 0;
    const skipAdd = new Set<number>();
    /** Rows this request already holds under the posted client id → the add. */
    const retried = new Map<string, (typeof withCodes)[number]>();
    if (claimed.length > 0) {
      const foreign = await tx
        .select({ id: calcRequestItems.id, requestId: calcRequestItems.requestId })
        .from(calcRequestItems)
        .where(inArray(calcRequestItems.id, claimed));
      const ownerOf = new Map(foreign.map((f) => [f.id, f.requestId]));
      const seen = new Set<string>();
      withCodes.forEach((r, index) => {
        if (r.clientId === null) return;
        // The same id twice in ONE post is one row — the primary key would
        // otherwise refuse the second as a 23505 «save_failed».
        if (seen.has(r.clientId)) {
          skipAdd.add(index);
          alreadySaved += 1;
          return;
        }
        seen.add(r.clientId);
        const owner = ownerOf.get(r.clientId);
        if (owner === undefined) return;
        if (owner !== requestId) throw new CalcError('not_found', -(index + 1));
        skipAdd.add(index);
        retried.set(r.clientId, r);
      });
    }
    // A retried row is not inserted again — but it is not simply SKIPPED
    // either: between the lost answer and the second press the VED may have
    // corrected a cell, and skipping the row whole dropped that correction
    // under a bar that read «avval saqlangan» (review units-1). It becomes an
    // ordinary edit of the stored row, posting only the cells that DIFFER,
    // so an unchanged retry is still a no-op that writes nothing and clears
    // no ✅, and a changed cell goes through every rule an edit obeys.
    for (const [rowId, r] of retried) {
      const stored = byId.get(rowId)!;
      const num = (v: string | null) => (v === null ? null : Number(v));
      const storedBasis = (stored.bazaBasis as BazaBasis | null) ?? null;
      const basisMoved = r.bazaBasis !== null && r.bazaBasis !== storedBasis;
      // An add's empty price means «nothing typed», not «clear»: the first
      // save may have filled the row from the memory or the file, and an
      // unchanged retry must not wipe that. Only a price a PERSON typed is
      // taken back by an emptied cell.
      const priceMoved =
        r.bazaUsd === null
          ? (stored.bazaUsd !== null && stored.bazaSource === 'typed') || basisMoved
          : r.bazaUsd !== num(stored.bazaUsd) || basisMoved;
      itemEdits.push({
        id: rowId,
        seq: stored.seq,
        name: r.name !== stored.name ? r.name : undefined,
        quantity: r.quantity !== num(stored.quantity) ? r.quantity : undefined,
        weightKg: r.weightKg !== num(stored.weightKg) ? r.weightKg : undefined,
        volumeM3: r.volumeM3 !== num(stored.volumeM3) ? r.volumeM3 : undefined,
        tnvedCode: r.tnvedCode !== (stored.tnvedCode ?? null) ? r.tnvedCode : undefined,
        note: r.note !== (stored.note ?? null) ? r.note : undefined,
        measureQty: r.measureQty !== num(stored.measureQty) ? r.measureQty : undefined,
        measureUnit: r.measureQty !== num(stored.measureQty) ? r.measureUnit : undefined,
        shownBasis: priceMoved ? r.shownBasis : undefined,
        unit: undefined,
        bazaUsd: priceMoved ? r.bazaUsd : undefined,
        bazaBasis: priceMoved ? r.bazaBasis : undefined,
        importRowId: null,
        bazaReason: null,
      });
    }

    if (items.length + withCodes.length - skipAdd.size > MAX_CALC_ITEMS) {
      throw new CalcError('too_many_items');
    }

    // 1. Field edits, addressed by the immutable id (measures and bazas
    //    unconfirm — the ✅ was about those numbers; a name or note is words).
    const changedCells: { seq: number; field: string; before: unknown; after: unknown }[] = [];
    const touched = new Set<string>();
    /** item id → posted extended-unit qty and, when the screen said it, the
     * unit it was STATED in (absent = the cell was not sent). */
    const postedMeasure = new Map<string, { qty: number | null; unit: MeasureUnit | null | undefined }>();
    /** item id → the unit «avto» SHOWED beside a price typed with none. */
    const shownBy = new Map<string, BazaBasis>();
    /** Rows whose COUNT this save posted — the seller's old word no longer
     * describes that number, so the heal leaves them alone (judge MR-4). */
    const countPosted = new Set<string>();
    /** Rows whose seller word this save DISMISSED («Bu dona») — never healed. */
    const unitPosted = new Set<string>();
    /** Rows whose LAW this save may change — recoded, added, or swept into a
     * group — the only rows A2's «birlikni tekshiring» looks at. */
    const relawed = new Set<string>();
    // The phone's look-then-write, closed (review PHONE-2): an edit made
    // over values the row no longer holds is refused whole, BEFORE anything
    // is written — under the lock, so no save can slip in after the check.
    for (const e of input.items) {
      if (!e.expect) continue;
      const item = byId.get(e.id);
      if (!item || item.requestId !== requestId) throw new CalcError('not_found', e.seq);
      if (movedUnder(e.expect, item)) throw new CalcError('changed_under', e.seq);
    }
    for (const e of itemEdits) {
      const item = byId.get(e.id);
      if (!item || item.requestId !== requestId) throw new CalcError('not_found', e.seq);
      if (e.measureQty !== undefined) postedMeasure.set(item.id, { qty: e.measureQty, unit: e.measureUnit });
      if (e.quantity !== undefined) countPosted.add(item.id);
      if (e.unit !== undefined) unitPosted.add(item.id);
      if (e.bazaUsd !== undefined && e.bazaUsd !== null && (e.bazaBasis ?? null) === null && e.shownBasis) {
        shownBy.set(item.id, e.shownBasis);
      }
      const patch: Record<string, unknown> = {};
      const put = (field: string, before: unknown, after: unknown) => {
        patch[field] = after;
        changedCells.push({ seq: e.seq, field, before, after });
      };
      if (e.name !== undefined && e.name !== item.name) {
        put('name', item.name, e.name);
        // The memory searches on `name_norm` (0096), so it is written by the
        // same statement that writes the name it describes — never by a
        // trigger, which the audit row and the transaction cannot see.
        patch.nameNorm = itemNameNorm(e.name);
      }
      if (e.note !== undefined && e.note !== item.note) put('note', item.note, e.note);
      // Only ever a DISMISSAL («Bu dona»): the word stops asking, the count
      // stays the VED's — words, not a measure, so no ✅ clears.
      if (e.unit !== undefined && e.unit !== (item.unit ?? null)) put('unit', item.unit, e.unit);
      let measuresMoved = false;
      const num = (v: string | null) => (v === null ? null : Number(v));
      if (e.quantity !== undefined && e.quantity !== num(item.quantity)) {
        put('quantity', num(item.quantity), e.quantity);
        patch.quantity = e.quantity === null ? null : e.quantity.toFixed(3);
        measuresMoved = true;
      }
      if (e.weightKg !== undefined && e.weightKg !== num(item.weightKg)) {
        put('weightKg', num(item.weightKg), e.weightKg);
        patch.weightKg = e.weightKg === null ? null : e.weightKg.toFixed(3);
        measuresMoved = true;
      }
      if (e.volumeM3 !== undefined && e.volumeM3 !== num(item.volumeM3)) {
        put('volumeM3', num(item.volumeM3), e.volumeM3);
        patch.volumeM3 = e.volumeM3 === null ? null : e.volumeM3.toFixed(3);
        measuresMoved = true;
      }
      // The code lands via the regroup pass, but the COLUMN updates here so
      // the item's own record and its group agree.
      const codeMoved = e.tnvedCode !== undefined && e.tnvedCode !== (item.tnvedCode ?? null);
      /**
       * The AI recode mark follows the CODE, not the price (review P2-LAW-2):
       * a baza written over an unmoved code keeps it (`keepRecodeMark`); a
       * code this edit moves takes it off — a person's recode is theirs, and
       * the pick's own recode posts a fresh mark beside its price.
       */
      const reasonFor = (posted: string | null) => (codeMoved ? posted : keepRecodeMark(item.bazaReason, posted));
      if (codeMoved) {
        put('tnvedCode', item.tnvedCode, e.tnvedCode);
        patch.tnvedCode = e.tnvedCode;
        relawed.add(item.id);
        if (aiRecoded(item.bazaReason)) patch.bazaReason = null;
      }
      // The row's baza — the four states `TableItemEdit` documents (0125).
      // The schema has no pair CHECK, so this writer is the rule; an unchanged
      // pair diffs to nothing, so a re-save re-stamps neither 'typed' nor the
      // ✅-clear.
      if (e.bazaUsd !== undefined) {
        const before = num(item.bazaUsd);
        const beforeBasis = (item.bazaBasis as BazaBasis | null) ?? null;
        if (e.bazaUsd === null) {
          // No price. A posted basis is the VED's CHOICE and stands without
          // one; none clears the whole pair.
          const chosen = e.bazaBasis ?? null;
          if (before !== null || beforeBasis !== chosen) {
            put('baza', { bazaUsd: before, basis: beforeBasis }, chosen === null ? null : { bazaUsd: null, basis: chosen });
            patch.bazaUsd = null;
            patch.bazaBasis = chosen;
            patch.bazaSource = null;
            // The provenance goes with the price it explained — both of them,
            // or a cleared row keeps a 🧠 chip pointing at a price that is no
            // longer on it (the fence in baza-provenance.test.ts).
            patch.importRowId = null;
            patch.memoryItemId = null;
            patch.bazaReason = reasonFor(null);
            measuresMoved = true;
          }
        } else if (
          before !== e.bazaUsd ||
          // A null basis is «avto»: the stored one stands (a priced row keeps
          // the unit its price was typed in — his A2), and a row with none is
          // stamped from its FINAL group in the measure pass below.
          beforeBasis !== (e.bazaBasis ?? beforeBasis) ||
          // A re-pick of the SAME price off a different declaration still
          // moves the provenance — the chip names a row, not a number.
          (e.importRowId !== null && String(item.importRowId ?? '') !== e.importRowId)
        ) {
          const basis = e.bazaBasis ?? beforeBasis;
          put('baza', { bazaUsd: before, basis: beforeBasis }, { bazaUsd: e.bazaUsd, basis });
          patch.bazaUsd = e.bazaUsd.toFixed(4);
          patch.bazaBasis = basis;
          patch.bazaSource = e.importRowId ? 'import' : 'typed';
          patch.importRowId = e.importRowId ? BigInt(e.importRowId) : null;
          patch.memoryItemId = null;
          // The model's words travel with the row it chose, and with nothing
          // else: a person retyping the price clears them — all but the AI
          // recode mark, while the model's code stands (`reasonFor`).
          patch.bazaReason = reasonFor(e.importRowId ? (e.bazaReason ?? null) : null);
          measuresMoved = true;
        }
      }
      if (Object.keys(patch).length > 0) {
        await tx.update(calcRequestItems).set(patch).where(eq(calcRequestItems.id, item.id));
      }
      if (measuresMoved && item.groupId) touched.add(item.groupId);
    }

    // A retry counts as «already saved» only when it changed nothing; one
    // that carried a correction is an edit like any other (review units-1).
    const changedSeqs = new Set(changedCells.map((c) => c.seq));
    for (const rowId of retried.keys()) {
      if (!changedSeqs.has(byId.get(rowId)!.seq)) alreadySaved += 1;
    }

    // 2. Insert the ghost rows — in the SAME tx, so a new row born with
    //    code + baza + measure prices on its first save (the two-tx seam
    //    the audit measured dies here).
    let nextSeqNo = items.reduce((m, i) => Math.max(m, i.seq), 0) + 1;
    const insertedRows: { id: string; seq: number; tnvedCode: string | null }[] = [];
    /** The fill plans re-keyed onto item ids — a ghost row gets its id here. */
    const fillByItem = new Map(importAuto.byItemId);
    const memoryByItem = new Map(memoryAuto.byItemId);
    const dictionaryByItem = new Map(dictionaryAuto.byItemId);
    // A row already saved under its client id is not inserted again; the fill
    // plans stay keyed by the ORIGINAL add index, so each kept row carries it.
    const toInsert = withCodes
      .map((r, index) => ({ ...r, index }))
      .filter((r) => !skipAdd.has(r.index));
    if (toInsert.length > 0) {
      const minted = toInsert.map((r) => ({ ...r, seq: nextSeqNo++ }));
      const inserted = await tx
        .insert(calcRequestItems)
        .values(
          minted.map((r) => ({
            // The screen's own id when it sent one (phase 0) — the database
            // mints one otherwise.
            ...(r.clientId !== null ? { id: r.clientId } : {}),
            requestId,
            seq: r.seq,
            name: r.name,
            quantity: r.quantity === null ? null : r.quantity.toFixed(3),
            unit: r.unit,
            weightKg: r.weightKg === null ? null : r.weightKg.toFixed(3),
            volumeM3: r.volumeM3 === null ? null : r.volumeM3.toFixed(3),
            tnvedCode: r.tnvedCode,
            note: r.note,
            bazaUsd: r.bazaUsd === null ? null : r.bazaUsd.toFixed(4),
            // A chosen basis stands without a price (0125); a priced row with
            // none is «avto» and is stamped from its final group below.
            bazaBasis: r.bazaBasis,
            bazaSource: r.bazaUsd === null ? null : ('typed' as const),
            nameNorm: itemNameNorm(r.name),
          })),
        )
        .returning({ id: calcRequestItems.id, seq: calcRequestItems.seq, tnvedCode: calcRequestItems.tnvedCode });
      // Matched back by the seq this save minted, never by position.
      const mintedBySeq = new Map(minted.map((m) => [m.seq, m]));
      for (const row of inserted) {
        const add = mintedBySeq.get(row.seq)!;
        insertedRows.push(row);
        relawed.add(row.id);
        itemGroupBySeq.set(row.seq, null);
        if (add.measureQty !== null) postedMeasure.set(row.id, { qty: add.measureQty, unit: add.measureUnit });
        if (add.bazaUsd !== null && add.bazaBasis === null && add.shownBasis) shownBy.set(row.id, add.shownBasis);
        const fill = importAuto.byAddIndex.get(add.index);
        if (fill) fillByItem.set(row.id, fill);
        const remembered = memoryAuto.byAddIndex.get(add.index);
        if (remembered) memoryByItem.set(row.id, remembered);
        // A new row typed with a book name is filled on its FIRST save.
        const booked = dictionaryAuto.byAddIndex.get(add.index);
        if (booked) dictionaryByItem.set(row.id, booked);
      }
    }

    // 3. Regroup: the save's typed codes (edits AND adds), PLUS the sweep —
    //    every coded item standing ungrouped (intake prefills codes from the
    //    TNVED memory, so the commonest request arrives pre-coded with
    //    nothing dirty; the judge's blocker: without the sweep, Saqlash
    //    no-ops against the ungrouped blocker for ever).
    const moves = new Map<number, string | null>();
    for (const e of itemEdits) {
      if (e.tnvedCode !== undefined) moves.set(byId.get(e.id)!.seq, e.tnvedCode);
    }
    for (const row of insertedRows) {
      if (row.tnvedCode) moves.set(row.seq, row.tnvedCode);
    }
    let swept = 0;
    // A row's own code is what places it (phase 2), so a CODED row standing
    // in a block of another code — or in a code-less one — is re-homed by the
    // same sweep (2026-10-09, P2.10d). The ✨ pass used to leave exactly that
    // shape: a row showing its code inside a block priced under another, or
    // under none, which no save could ever repair — retyping the same code is
    // no change and posts nothing. Counted into `swept` (judge S8). A row
    // with NO code stays where a person put it: an uncoded row in a coded
    // block is the legacy ⚙ grouping, not a contradiction.
    const codeOfGroup = new Map(groups.map((g) => [g.id, (g.tnvedCode ?? '').trim()]));
    for (const i of items) {
      if (moves.has(i.seq)) continue;
      const code = (i.tnvedCode ?? '').trim();
      if (code && (i.groupId === null || codeOfGroup.get(i.groupId) !== code)) {
        moves.set(i.seq, code);
        swept += 1;
        relawed.add(i.id);
      }
    }
    const grouped = await autoGroupInTx(tx, requestId, { groups, moves, itemGroupBySeq, rates });
    grouped.touched.forEach((id) => touched.add(id));

    // 4. Emptied groups die AFTER all moves (judge: ordering).
    const lostFrom = [...moves.keys()]
      .map((seq) => items.find((i) => i.seq === seq)?.groupId)
      .filter((id): id is string => !!id);
    await pruneEmptyGroupsInTx(tx, requestId, lostFrom);

    // 5. Legacy duplicate same-code groups MERGE — but only when their whole
    //    rate column set is identical. First-by-seq is arbitrary, and the
    //    losing group's typed lgota or certificate override silently dying
    //    under the winner's dictionary numbers would understate customs by
    //    the whole add-duty band; differing duplicates stay as two honest
    //    blocks for a person to resolve.
    const groupsNow = await tx
      .select()
      .from(calcGroups)
      .where(eq(calcGroups.requestId, requestId))
      .orderBy(asc(calcGroups.seq));
    const dupsByCode = new Map<string, (typeof groupsNow)[number][]>();
    for (const g of groupsNow) {
      const code = (g.tnvedCode ?? '').trim();
      if (!code) continue;
      const list = dupsByCode.get(code) ?? [];
      list.push(g);
      dupsByCode.set(code, list);
    }
    const merged: string[] = [];
    for (const [code, list] of dupsByCode) {
      if (list.length < 2) continue;
      const first = list[0]!;
      for (const g of list.slice(1)) {
        if (!sameGroupRates(first, g)) continue;
        await tx
          .update(calcRequestItems)
          .set({ groupId: first.id })
          .where(eq(calcRequestItems.groupId, g.id));
        touched.add(first.id);
        touched.delete(g.id);
        await tx.delete(calcGroups).where(eq(calcGroups.id, g.id));
        if (!merged.includes(code)) merged.push(code);
      }
    }

    // 6. The measure pass — the ONE writer of the pair and of the «avto»
    //    basis, after the regroup and the merge so every item's group (and
    //    thus its law) is FINAL. Written and cleared only TOGETHER, in one
    //    UPDATE per item — the pair CHECK is immediate and a lone half
    //    23514s the whole save.
    const groupsFinal = await tx
      .select({ id: calcGroups.id, dutyUnit: calcGroups.dutyUnit, confirmedAt: calcGroups.confirmedAt })
      .from(calcGroups)
      .where(eq(calcGroups.requestId, requestId));
    const dutyUnitByGroup = new Map(groupsFinal.map((g) => [g.id, g.dutyUnit]));
    const confirmedGroups = new Set(groupsFinal.filter((g) => g.confirmedAt !== null).map((g) => g.id));
    const lawOf = (groupId: string | null) =>
      groupId ? (dutyUnitByGroup.get(groupId) ?? null) : null;
    const itemsNow = await tx
      .select({
        id: calcRequestItems.id,
        seq: calcRequestItems.seq,
        // The book's fill re-checks the NAME it answered for (round 2).
        name: calcRequestItems.name,
        groupId: calcRequestItems.groupId,
        tnvedCode: calcRequestItems.tnvedCode,
        quantity: calcRequestItems.quantity,
        weightKg: calcRequestItems.weightKg,
        volumeM3: calcRequestItems.volumeM3,
        measureUnit: calcRequestItems.measureUnit,
        measureQty: calcRequestItems.measureQty,
        bazaUsd: calcRequestItems.bazaUsd,
        bazaBasis: calcRequestItems.bazaBasis,
        // An AI recode mark a refill keeps (`keepRecodeMark`): the fills
        // never move a code.
        bazaReason: calcRequestItems.bazaReason,
        unit: calcRequestItems.unit,
        note: calcRequestItems.note,
      })
      .from(calcRequestItems)
      .where(eq(calcRequestItems.requestId, requestId))
      // In row order, so every list this pass and the fills name («📖 …: 2,
      // 5») reads in the order the table does — an unordered read hands rows
      // back in whatever order the heap holds them (67b).
      .orderBy(asc(calcRequestItems.seq));
    const measuresCleared: number[] = [];
    const measuresDropped: number[] = [];
    const basisConflict: number[] = [];
    const basisStamped: { seq: number; basis: BazaBasis }[] = [];
    const unitsMoved: TableSaveResult['unitsMoved'] = [];
    const sellerUnitUnresolved: TableSaveResult['sellerUnitUnresolved'] = [];
    for (const item of itemsNow) {
      const law = lawOf(item.groupId);
      const set: Record<string, unknown> = {};
      // THE HEAL (2026-10-09): a row stored before the doors learned units
      // keeps «120» in the piece column under the seller's «m2», and the
      // engine reads it as 120 pieces. The ONE rule every door uses
      // (`normalizeRowUnit`) moves it here, decided by the SCREEN's predicate
      // (`pendingUnitOf`, judge UX7) over the row AS STORED before this save
      // — the sentence the VED read is about that row. Only on a row nobody
      // has priced or confirmed (judge MR-4); never on a word this save
      // dismissed («Bu dona»). A count this save posted stays the VED's and
      // the seller's number still leaves it — «500 kg» typed over with 300
      // pieces keeps both, where skipping the heal moved the VED's 300 into
      // kg on the NEXT save (the shape MR-4 named).
      const before = byId.get(item.id);
      const numOrNull = (v: string | null) => (v === null ? null : Number(v));
      const pending =
        before && !unitPosted.has(item.id)
          ? pendingUnitOf(
              {
                quantity: numOrNull(before.quantity),
                unit: before.unit,
                // The target columns as they stand AFTER this save's edits: a
                // weight the VED typed is the row's, and the seller's figure
                // goes into the note beside it.
                weightKg: numOrNull(item.weightKg),
                volumeM3: numOrNull(item.volumeM3),
                measureUnit: (item.measureUnit as MeasureUnit | null) ?? null,
                measureQty: numOrNull(item.measureQty),
                bazaUsd: numOrNull(item.bazaUsd),
                bazaBasis: item.bazaBasis,
              },
              {
                confirmed: item.groupId !== null && confirmedGroups.has(item.groupId),
                pairKept: (unit) =>
                  healPairKept(law, item.groupId !== null, unit, {
                    weightKg: numOrNull(item.weightKg),
                    measureQty: numOrNull(before.quantity),
                  }),
              },
            )
          : null;
      const withNote = (said: string) => [item.note, said].filter(Boolean).join(' · ').slice(0, 500);
      if (pending?.kind === 'ask') {
        if (countPosted.has(item.id)) {
          // The VED answered the count («Bu karobka» empties it, then the
          // real number) — the word has said its piece and stops asking.
          const note = withNote(pending.result.note);
          Object.assign(set, { unit: null, note });
          item.unit = null;
          item.note = note;
        } else {
          // A carton count or a word nobody's list knows: the count is the
          // VED's to answer, never the machine's guess.
          sellerUnitUnresolved.push({ seq: item.seq, word: pending.word });
        }
      } else if (pending?.kind === 'move') {
        const p = { ...pending.result.patch };
        if (countPosted.has(item.id)) p.quantity = numOrNull(item.quantity);
        // A measure this save posted is written by the pass below, not here.
        if (postedMeasure.has(item.id)) {
          p.measureUnit = (item.measureUnit as MeasureUnit | null) ?? null;
          p.measureQty = numOrNull(item.measureQty);
        }
        const fixed = (v: number | null, places: number) => (v === null ? null : v.toFixed(places));
        const note = withNote(pending.result.note);
        Object.assign(set, {
          quantity: fixed(p.quantity, 3),
          unit: p.unit,
          weightKg: fixed(p.weightKg, 3),
          volumeM3: fixed(p.volumeM3, 3),
          measureUnit: p.measureUnit,
          measureQty: fixed(p.measureQty, 4),
          note,
        });
        // The pass below reads the healed row, not the stored one.
        item.quantity = fixed(p.quantity, 3);
        item.unit = p.unit;
        item.weightKg = fixed(p.weightKg, 3);
        item.volumeM3 = fixed(p.volumeM3, 3);
        item.measureUnit = p.measureUnit;
        item.measureQty = fixed(p.measureQty, 4);
        item.note = note;
        unitsMoved.push({ seq: item.seq, to: pending.to, note: pending.result.note });
      } else if (before && before.unit && countPosted.has(item.id) && !unitPosted.has(item.id)) {
        // A count the VED typed on a row the heal may not touch (priced, or in
        // a confirmed block): the seller's word no longer describes that
        // number. Left standing, it made the row «pending» the moment the
        // price was cleared or the block unconfirmed, and the next save moved
        // the VED's count out of the piece column under the seller's name —
        // MR-4 one save later (review heal-server). The word retires; the
        // seller's figure goes to the note; no number moves.
        const said = normalizeRowUnit({
          quantity: numOrNull(before.quantity),
          unit: before.unit,
          weightKg: numOrNull(before.weightKg),
          volumeM3: numOrNull(before.volumeM3),
          measureUnit: (before.measureUnit as MeasureUnit | null) ?? null,
          measureQty: numOrNull(before.measureQty),
        });
        if (said.moved) {
          const note = withNote(said.note);
          Object.assign(set, { unit: null, note });
          item.unit = null;
          item.note = note;
        }
      }
      // 18a: a price with no basis is «avto» — the law's default, read off
      // the group the row ENDED in. Never off the pre-tx dictionary map: a
      // typed code can join a group whose law a person typed over the book.
      let basis = (item.bazaBasis as BazaBasis | null) ?? null;
      const storedUnit = (item.measureUnit as MeasureUnit | null) ?? null;
      const storedQty = item.measureQty === null ? null : Number(item.measureQty);
      const posted = postedMeasure.get(item.id);
      // A unit the screen STATED beside a posted amount (a paste's «120 m²»,
      // the new row's unit select) counts as the row's statement for «avto».
      const statedUnit = posted && posted.unit !== undefined ? posted.unit : storedUnit;
      const statedQty = posted ? posted.qty : storedQty;
      // What «avto» means for THIS row (2026-10-09): the law first, then a
      // pair the row STATES — the seller's «120 m²» on an advalor code is an
      // m² row, and stamping «per piece» over it priced tiles by the count
      // nobody gave (judge TT-3/MR-3/S2).
      const auto = autoBasisFor(
        { dutyUnit: law },
        {
          quantity: item.quantity === null ? null : Number(item.quantity),
          weightKg: item.weightKg === null ? null : Number(item.weightKg),
          measureUnit: statedUnit,
          measureQty: statedQty,
        },
      );
      if (item.bazaUsd !== null && basis === null) {
        // The unit the screen SHOWED wins when the final law can hold it — a
        // price typed against «kg» is stored per kg, whatever the figures
        // this same save moved (judge MR-17). One the law cannot hold is
        // refused naming the row: a price never silently changes unit.
        const shown = shownBy.get(item.id);
        if (shown !== undefined && basisConflicts(law, shown)) throw new CalcError('basis_shown_changed', item.seq);
        basis = shown ?? auto;
        set.bazaBasis = basis;
        // Kept in step for the fills and the A2 check below, which read
        // this same snapshot.
        item.bazaBasis = basis;
        if (shown === undefined) basisStamped.push({ seq: item.seq, basis });
      }
      // A unit the law cannot hold — named, never rewritten. The law's own
      // pair stands (pairUnitFor answers the law first).
      if (basisConflicts(law, basis)) basisConflict.push(item.seq);
      // Per ITEM now, ungrouped rows included: an m² baza on an advalor code
      // needs its m² count as much as an m² law does.
      // An unpriced row asks in its «avto» unit: a stated pair is the ROW's
      // own figure and stands while nothing (no law pair, no chosen basis)
      // names a different one.
      const required = pairUnitFor(law, basis ?? auto);
      let write: { unit: MeasureUnit; qty: number } | null | undefined;
      if (posted !== undefined && posted.qty !== null && posted.unit) {
        // An amount posted WITH its unit: kept in that unit when it is the
        // one the row asks for, or — while the row has no law yet — as the
        // row's statement (the paste's uncoded «Kafel 120 m²», an uncoded
        // car's sm³). A unit the law or a chosen basis contradicts is a
        // statement about something else: dropped and NAMED (S2, UX12).
        if (posted.unit === required || (required === null && item.groupId === null)) {
          if (storedUnit !== posted.unit || storedQty !== posted.qty) write = { unit: posted.unit, qty: posted.qty };
        } else {
          measuresDropped.push(item.seq);
          if (storedUnit !== null && storedUnit !== required) {
            write = null;
            measuresCleared.push(item.seq);
          }
        }
      } else if (item.groupId === null && posted === undefined) {
        // No group = no law known yet (an uncoded row, or a code the sweep
        // could not place). The pair is a statement about the goods, not a
        // leftover of a law, so it waits for the code untouched — the
        // seller's «Kafel 120 m²» survives every unrelated Saqlash (MR-3).
      } else if (required === null) {
        // Neither the law nor the basis needs an extended unit. A posted qty
        // is DROPPED with a named note (never a whole-save refusal — the box
        // was offered in good faith); a standing pair is cleared and named:
        // keeping «200» under a law (or a basis) that stopped asking for m²
        // is a number nobody stated.
        if (posted !== undefined && posted.qty !== null) measuresDropped.push(item.seq);
        if (storedUnit !== null) {
          write = null;
          measuresCleared.push(item.seq);
        }
      } else if (posted !== undefined) {
        if (posted.qty === null) {
          if (storedUnit !== null) write = null;
        } else if (storedUnit !== required || storedQty !== posted.qty) {
          write = { unit: required, qty: posted.qty };
        }
      } else if (storedUnit !== null && storedUnit !== required) {
        // A recode (or a new basis) changed the required unit under a
        // standing pair — the quantity was a statement in the OLD unit. Clear
        // and name it; re-stamping «200 m²» as «200 litr» would price a
        // number nobody measured.
        write = null;
        measuresCleared.push(item.seq);
      }
      if (write !== undefined) {
        if (write === null) {
          set.measureUnit = null;
          set.measureQty = null;
        } else {
          set.measureUnit = write.unit;
          set.measureQty = write.qty.toFixed(4);
        }
      }
      if (Object.keys(set).length > 0) {
        await tx.update(calcRequestItems).set(set).where(eq(calcRequestItems.id, item.id));
        if (item.groupId) touched.add(item.groupId);
      }
    }

    // 7. The auto-fill — ONE loop, the owner's order (`SOURCES`): the sealed
    //    memory, then the book, then the customs import. AFTER the regroup,
    //    because the group is what says which unit the law prices in, and
    //    every suggestion was made for a unit. Applied only where the pre-tx
    //    state still holds: the baza is still empty, no earlier source filled
    //    the row in this loop, THIS save did not clear it, and the group's
    //    own law still wants this basis (a typed dutyUnit override on a
    //    legacy group can disagree with today's dictionary) — plus each
    //    source's own key: the book's NAME, the file's CODE. Anything else is
    //    left EMPTY for the VED, which is his own rule.
    //
    //    The fills run AFTER the measure pass, which is safe only because
    //    `unitsForRow` never offers an extended unit the pass did not already
    //    ask the row for (one the law pins, or one the VED chose) — pinned by
    //    tests/unit/customs-import-parse.test.ts.
    /** What may price this still-unpriced row: its law, its CHOSEN unit (a
     * baza-less row's stored basis is always a choice), its own figures —
     * `unitsForRow`, deliberately NOT the 📖 button's broader rule. */
    const allowedFor = (item: (typeof itemsNow)[number]) =>
      unitsForRow({
        dutyUnit: lawOf(item.groupId),
        chosen: isBazaBasis(item.bazaBasis) ? item.bazaBasis : null,
        hasWeight: item.weightKg !== null && Number(item.weightKg) > 0,
        hasQuantity: item.quantity !== null && Number(item.quantity) > 0,
        hasVolume: item.volumeM3 !== null && Number(item.volumeM3) > 0,
        statedPair: statedPairOf(item.measureUnit, item.measureQty === null ? null : Number(item.measureQty)),
      });
    /**
     * A person CLEARED this baza in this very save — a null posted over a
     * price that stood when the save began (judged against the rows read
     * under the lock, never the browser's word). The machine does not put it
     * back in the same press: the VED took it off on purpose.
     *
     * A null posted over a row that was ALREADY baza-less is not a clear: it
     * is the screen choosing a UNIT on an unpriced row (`items-table.tsx`
     * posts exactly that when only the unit select moved), and since 0125
     * such a row is filled in the chosen unit in the same save
     * (`calc-basis.integration.test.ts`, «every fill answers a CHOSEN unit»).
     * A persistent «cleared by a person» flag needs a column, and is not this
     * round's: a LATER save by the VED may refill the row, and a later
     * MACHINE save cannot — its revision compare-and-set refuses it.
     */
    const clearedNow = new Set(
      itemEdits
        .filter((e) => e.bazaUsd === null && (byId.get(e.id)?.bazaUsd ?? null) !== null)
        .map((e) => e.id),
    );
    const filledBy: Record<FillSource, number[]> = { memory: [], dictionary: [], import: [] };
    const filledNow = new Set<string>();
    for (const source of SOURCES) {
      for (const item of itemsNow) {
        if (item.bazaUsd !== null || filledNow.has(item.id) || clearedNow.has(item.id)) continue;
        const allows = (basis: BazaBasis) => allowedFor(item).some((u) => BASIS_FOR_UNIT[u] === basis);
        // Each source writes the whole provenance in ONE statement — the
        // price, its unit, who supplied it and the two pointers (the fence in
        // baza-provenance.test.ts reads each `.set({…})` below).
        if (source === 'memory') {
          const fill = memoryByItem.get(item.id);
          if (!fill || !allows(fill.basis)) continue;
          await tx
            .update(calcRequestItems)
            .set({
              bazaUsd: fill.bazaUsd.toFixed(4),
              bazaBasis: fill.basis,
              bazaSource: 'memory',
              memoryItemId: fill.memoryItemId,
              importRowId: null,
              bazaReason: keepRecodeMark(item.bazaReason, null),
            })
            .where(eq(calcRequestItems.id, item.id));
        } else if (source === 'dictionary') {
          const fill = dictionaryByItem.get(item.id);
          // The book answered for a NAME; a row this save renamed is another
          // product until the next save asks the book about it.
          if (!fill || productKey(item.name) !== fill.key || !allows(fill.basis)) continue;
          await tx
            .update(calcRequestItems)
            .set({
              bazaUsd: fill.bazaUsd.toFixed(4),
              bazaBasis: fill.basis,
              bazaSource: 'dictionary',
              importRowId: null,
              memoryItemId: null,
              bazaReason: keepRecodeMark(item.bazaReason, null),
            })
            .where(eq(calcRequestItems.id, item.id));
        } else {
          const fill = fillByItem.get(item.id);
          // The suggestion was made for a CODE; a row recoded since is not
          // the row the file was asked about. A declaration whose file was
          // deleted since the plan is not written (`importAlive`).
          if (
            !fill ||
            !importAlive.has(fill.importRowId) ||
            (item.tnvedCode ?? null) !== fill.code ||
            !allows(fill.basis)
          ) {
            continue;
          }
          await tx
            .update(calcRequestItems)
            .set({
              bazaUsd: fill.bazaUsd.toFixed(4),
              bazaBasis: fill.basis,
              bazaSource: 'import',
              importRowId: BigInt(fill.importRowId),
              memoryItemId: null,
              bazaReason: keepRecodeMark(item.bazaReason, null),
            })
            .where(eq(calcRequestItems.id, item.id));
        }
        filledNow.add(item.id);
        filledBy[source].push(item.seq);
        if (item.groupId) touched.add(item.groupId);
      }
    }
    const memoryFilled = filledBy.memory;
    const dictionaryFilled = filledBy.dictionary;
    const importFilled = filledBy.import;

    // A2 (0125): a PRICED row whose law this save changed keeps the unit its
    // price was typed in — never silently rewritten (#171 inverted), NAMED,
    // so the VED checks it against the unit the new law counts in. Only rows
    // this save re-lawed: a deliberate override on a row nobody touched is
    // not news on every later press. An unpriced row has nothing to check —
    // it follows the new code by itself (its auto basis is stamped at its
    // first price) — and a conflict is already named more loudly above.
    const basisSuspect: number[] = [];
    for (const item of itemsNow) {
      if (!relawed.has(item.id) || item.bazaUsd === null) continue;
      if (basisConflict.includes(item.seq)) continue;
      const law = lawOf(item.groupId);
      const lawBasis = defaultBasisFor({ dutyUnit: law });
      // «The law pins a unit»: kg or a pair unit. dona / 1000_dona / sm³ /
      // advalor default to 'unit' and pin none of the baza.
      if (lawBasis === 'unit') continue;
      if (item.bazaBasis !== lawBasis) basisSuspect.push(item.seq);
    }

    await unconfirmInTx(tx, touched);
    const clock = await recountItemsInTx(tx, requestId);
    if (opts?.handsOff && opts.expectRev !== undefined) {
      await advanceHandsOffInTx(tx, requestId, opts.expectRev, clock.rev);
    }

    // ONE audit row per save, changed cells only — a row per cell is noise
    // and writeAudit(db, …) inside this tx is #714's deadlock.
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      after: {
        tableEdits: changedCells,
        itemsAdded: insertedRows.map((r) => r.seq),
        minted: grouped.minted.map((m) => m.code),
        swept,
        merged,
        measuresCleared,
        measuresDropped,
        basisSuspect,
        basisConflict,
        // The «avto» units this save decided — the audit's cell list shows
        // the posted null, so the stamped answer is recorded here.
        basisStamped,
        alreadySaved,
        importFilled,
        memoryFilled,
        dictionaryFilled,
        unitsMoved,
        sellerUnitUnresolved,
        ...(cargo && Object.keys(cargo).length > 0 ? { cargoFacts: cargo } : {}),
      },
    });
    if (opts?.inTx) await opts.inTx(tx, clock.rev, { measuresDropped, measuresCleared, basisConflict });
    return {
      minted: grouped.minted.map((m) => m.code),
      swept,
      added: insertedRows.length,
      merged,
      measuresCleared,
      measuresDropped,
      basisSuspect,
      basisConflict,
      alreadySaved,
      importFilled,
      memoryFilled,
      dictionaryFilled,
      unitsMoved,
      sellerUnitUnresolved,
      basisStamped,
      rev: clock.rev,
    };
  });
}

/** The whole rate column set, compared null-safe — the merge's gate.
 * Exported for its unit test alone (0131: the specific excise is part of the
 * set — two blocks at $1/litr and none must never fold into one, MR-11). */
export function sameGroupRates(
  a: typeof calcGroups.$inferSelect,
  b: typeof calcGroups.$inferSelect,
): boolean {
  return (
    a.dutyPct === b.dutyPct &&
    a.vatPct === b.vatPct &&
    a.feeUsd === b.feeUsd &&
    a.dutyMode === b.dutyMode &&
    a.dutySpecific === b.dutySpecific &&
    a.dutyUnit === b.dutyUnit &&
    a.excisePct === b.excisePct &&
    a.exciseSpecific === b.exciseSpecific &&
    a.exciseUnit === b.exciseUnit &&
    a.dutyFree === b.dutyFree &&
    a.vatFree === b.vatFree &&
    a.hasCertificate === b.hasCertificate
  );
}

/** A baza posts as a pair of halves, each checked on its own (0125): an
 * amount is a positive finite number; a basis, whenever one is posted, is on
 * the list — off it is a forged post. A null basis beside an amount is
 * «avto», and a basis beside no amount is a choice; neither is refused. */
function checkBazaPair(
  e: { bazaUsd?: number | null; bazaBasis?: BazaBasis | null },
  seq: number,
): void {
  if (e.bazaBasis !== undefined && e.bazaBasis !== null && !isBazaBasis(e.bazaBasis)) {
    throw new CalcError('bad_basis', seq);
  }
  if (e.bazaUsd === undefined || e.bazaUsd === null) return;
  if (!isNumber(e.bazaUsd)) throw new CalcError('bad_number', seq);
  if (!(e.bazaUsd > 0)) throw new CalcError('baza_positive', seq);
  if (e.bazaUsd >= 1e9) throw new CalcError('bad_number', seq);
}

const MEASURE_UNITS: readonly MeasureUnit[] = ['juft', 'litr', 'm2', 'sm3'];

/** The two unit claims a screen may post beside a row (2026-10-09): the unit
 * a measure was STATED in, and the unit «avto» SHOWED. Off their lists they
 * are forged posts, refused naming the row like a forged basis. */
function checkUnitClaims(
  e: { measureUnit?: MeasureUnit | null; shownBasis?: BazaBasis },
  seq: number,
): void {
  if (e.measureUnit !== undefined && e.measureUnit !== null && !MEASURE_UNITS.includes(e.measureUnit)) {
    throw new CalcError('bad_basis', seq);
  }
  if (e.shownBasis !== undefined && !isBazaBasis(e.shownBasis)) throw new CalcError('bad_basis', seq);
}

export interface TableNewItem {
  /** The id the SCREEN minted for this row (phase 0) — a retried save
   * carrying it again is the same row, already written, and is skipped.
   * Optional: a tab opened on an older build still posts without one. */
  clientId?: string | null;
  name: string;
  quantity?: number | null;
  unit?: string | null;
  weightKg?: number | null;
  volumeM3?: number | null;
  tnvedCode?: string | null;
  note?: string | null;
  measureQty?: number | null;
  /** See TableItemEdit.measureUnit — the stated pair of a pasted row. */
  measureUnit?: MeasureUnit | null;
  /** See TableItemEdit.shownBasis. */
  shownBasis?: BazaBasis;
  bazaUsd?: number | null;
  bazaBasis?: BazaBasis | null;
}

export async function deleteItem(requestId: string, itemId: string, ctx: AuditContext): Promise<{ rev: number }> {
  return db.transaction(async (tx) => {
    await lockRequestInTx(tx, requestId);
    const [item] = await tx
      .select()
      .from(calcRequestItems)
      .where(and(eq(calcRequestItems.requestId, requestId), eq(calcRequestItems.id, itemId)));
    if (!item) throw new CalcError('not_found');
    await tx.delete(calcRequestItems).where(eq(calcRequestItems.id, item.id));
    if (item.groupId) {
      // The group's numbers changed; and a group the delete emptied dies —
      // a header with no rows is noise the table would render for ever.
      await unconfirmInTx(tx, [item.groupId]);
      await pruneEmptyGroupsInTx(tx, requestId, [item.groupId]);
    }
    const clock = await recountItemsInTx(tx, requestId);
    await writeAudit(tx, ctx, {
      entityType: 'calc_request',
      entityId: requestId,
      action: 'update',
      before: { itemSeq: item.seq, name: item.name },
      after: { itemDeleted: item.seq },
    });
    return { rev: clock.rev };
  });
}

// ---------------------------------------------------------------------------
// The offer (phase C)
// ---------------------------------------------------------------------------

export interface OfferResult {
  id: string;
  /** NULL while the promise is pending: there is nothing to forward yet. */
  text: string | null;
  belowFloor: boolean;
  /** FALSE when the seller has no linked staff chat — see the comment below. */
  delivered: boolean;
  /**
   * TRUE when the chat is linked but the seller's own profile silences
   * «Operatsiya xabarlari», where this text lives: the row is written `muted`
   * and nothing arrives, so the screen must not say «yuborildi» (round C
   * review, second pass — the founders rule made every past tick count).
   */
  muted?: boolean;
  /** TRUE when a below-floor price is waiting on somebody who may allow it. */
  pending: boolean;
}

/**
 * Record what a seller offered a client, and hand them the text to forward.
 *
 * The price is the SELLER's, not the sealed one. A sealed version is what the
 * calculation cost and, by the owner's law 4, the floor a client price sits
 * above — so an offer built from it prints the company's floor to the
 * customer. Quoting BELOW the floor is allowed here and recorded as
 * `below_floor`; phase D turns that into a lock.
 *
 * Delivery is reported HONESTLY. `notifyStaffTelegram` returns a queued count
 * whether or not the recipient has a linked chat, and the drain later settles
 * an unlinked one as `muted / 'telegram not linked'`, which
 * `notificationProblemCount` deliberately excludes — so a silent success here
 * is exactly how round 104's backup alarm went unnoticed for months. The
 * caller is told, and the screen says so.
 */
export async function recordOffer(
  /**
   * What the promise is measured against — a sealed version (phase C) or a
   * completed request's Готово answer (phase 4). Exactly one, mirroring the
   * table's own CHECK; every admission below is re-derived server-side,
   * because the panel's rendered floor is a browser's claim (judge blocker:
   * a hand-posted requestId of an OPEN request has a NULL answer, Number(null)
   * is 0, and any price clears a $0 floor with the below-floor law bypassed).
   */
  anchor: { versionId: string } | { requestId: string },
  input: {
    clientPriceUsd: number;
    locale: 'uz' | 'ru' | 'en';
    clientName?: string | null;
    /** Mandatory when the price is below the floor — a discount's own rule. */
    belowFloorReason?: string | null;
    /**
     * May this person ALLOW a below-floor promise (law 4)?
     *
     * Passed in rather than derived here, because the services in this module
     * take an actor id and never a permission set — the action asks
     * `mayApproveBelowFloor` and hands down the answer.
     */
    mayApprove?: boolean;
    /**
     * The card the caller believes this version belongs to.
     *
     * The action gates on the CARD (a lead needs `crm.leads`, a deal needs the
     * deal-write list), so it must be able to say which card it checked — and
     * this proves the version is that one. A hand-posted version id belonging
     * to somebody else's prospect reads as `not_found`, which is what it is
     * from where the caller stands.
     */
    expect?: { entityType: 'deal' | 'lead'; entityId: string };
    /**
     * Push the offer text and its sheet to the offerer's own chat (default true — a seller forwards it). FALSE for
     * the AI seller's offer (SPEC-P2-v2 §2.4): the customer already HAS the price — the reply that quoted it went —
     * and a forwardable second «offer» in the holder's chat invites a double send.
     */
    push?: boolean;
    /**
     * The AI seller wrote this offer, for the reply `draftId` that told the customer (SPEC-P2-v2 §2.4a). Its mark
     * (`agent_offers`, 0149) is written in the SAME short transaction as the offer — two INSERTs, no read between
     * them: a crash between two separate writes would leave an unmarked machine offer, and an unmarked offer is
     * payable (fail open on money, refused). Commission is never paid on it (`payableOffersSql({ machineOffers })`).
     */
    /**
     * `owner`: the figure is a PERSON's (stage 4 — the 💵 he typed for this customer), the machine only carried it: a
     * price below the floor is then allowed when that person may allow it (`mayApprove`), and waits for an approver —
     * the row and its mark written, the card untouched — when they may not. Without it a below-floor machine price is
     * refused outright.
     */
    machine?: { draftId: string; owner?: { approvedBy: string } };
  },
  ctx: AuditContext,
): Promise<OfferResult> {
  mustBeNumber(input.clientPriceUsd);
  if (!(input.clientPriceUsd > 0)) throw new CalcError('price_positive');
  if (!ctx.actorId) throw new CalcError('unauthenticated');

  const { offerText } = await import('./offer');
  let request: typeof calcRequests.$inferSelect;
  let floorUsd: number;
  let text: string;
  let versionId: string | null = null;
  let requestId: string | null = null;

  if ('versionId' in anchor) {
    versionId = anchor.versionId;
    const [row] = await db
      .select({ version: calcVersions, request: calcRequests })
      .from(calcVersions)
      .innerJoin(calcRequests, eq(calcRequests.id, calcVersions.requestId))
      .where(eq(calcVersions.id, anchor.versionId))
      .limit(1);
    if (!row) throw new CalcError('not_found');
    if (
      input.expect &&
      (row.request.entityType !== input.expect.entityType ||
        row.request.entityId !== input.expect.entityId)
    ) {
      throw new CalcError('not_found');
    }

    const v = row.version;
    request = row.request;
    floorUsd = Number(v.totalUsd);
    /**
     * THE VERSION MUST STILL STAND (audit A5).
     *
     * The branch checked only that the version exists and belongs to this
     * card — never the two clauses every other money surface carries
     * (`currentVersionSql`, `notSupersededSql`) and never the quote's own
     * clock. So a stale panel, a bookmarked card or a second tab could
     * promise a customer a price off a SUPERSEDED or EXPIRED seal, and
     * `applyOfferToCard` then wrote that stale figure onto the card as the
     * client price. Measured on gsr_ci: both were accepted.
     *
     * The screen already refuses (the panel prints `sealExpiredHint` instead
     * of the form) — this is the server half, because a screen gate alone
     * leaves the action accepting it (#531). Two reads on the pool, both
     * bounded by an index.
     */
    if (v.validUntil.getTime() < Date.now()) throw new CalcError('quote_expired');
    const [newer] = await db
      .select({ id: calcVersions.id })
      .from(calcVersions)
      .where(
        and(eq(calcVersions.requestId, v.requestId), sql`${calcVersions.versionNo} > ${v.versionNo}`),
      )
      .limit(1);
    if (newer) throw new CalcError('superseded');
    const [child] = await db
      .select({ id: calcRequests.id })
      .from(calcRequests)
      .where(eq(calcRequests.supersedesRequestId, v.requestId))
      .limit(1);
    if (child) throw new CalcError('superseded');
    // A concession is the CUSTOMER's (round 112, his «VED xodimi skidka bersa
    // sotuvchi upsale qilish huquqi bo'lmasin»): once the VED has lowered the
    // floor, the seller may not quote ABOVE it and keep the difference. Phase
    // D already pays nothing on a discounted job (`payableOffersSql`), but
    // the PROMISE to the customer was still free to rise — the wrong promise,
    // paid or not. Below the discounted floor is unchanged: that is the
    // approver's own door (law 4). An ANSWER anchor carries no discount, so
    // the rule lives in this branch alone.
    if (Number(v.discountUsd) > 0 && input.clientPriceUsd > floorUsd + 0.009) {
      throw new CalcError('discounted_no_upsale');
    }
    text = offerText(
      {
        clientPriceUsd: input.clientPriceUsd,
        volumeM3: toNum(v.volumeM3),
        weightKg: toNum(v.weightKg),
        section: v.section as CalcSectionName,
        fromCity: row.request.fromCity,
        toCity: row.request.toCity,
        validUntil: v.validUntil,
        clientName: input.clientName ?? null,
      },
      input.locale,
    );
  } else {
    // The ANSWER anchor. Deliberately NOT lockRequestInTx — that door throws
    // `already_closed` for any completed request, and a Готово-answered
    // request is completed by definition; the answer columns are frozen by
    // endRequest, so a plain read is the truth.
    requestId = anchor.requestId;
    const [req] = await db
      .select()
      .from(calcRequests)
      .where(eq(calcRequests.id, anchor.requestId))
      .limit(1);
    if (!req) throw new CalcError('not_found');
    if (
      input.expect &&
      (req.entityType !== input.expect.entityType || req.entityId !== input.expect.entityId)
    ) {
      throw new CalcError('not_found');
    }
    const amount = toNum(req.answerAmount);
    if (req.completedAt === null || amount === null || !(amount > 0)) {
      throw new CalcError('answer_missing');
    }
    // A non-USD floor is not comparable to a USD client price — refused with
    // its own word, never coerced (law 6).
    if (req.answerCurrency !== 'USD') throw new CalcError('answer_not_usd');
    // The answer must still be the card's newest word on price: not
    // superseded, no newer USD answer, no version sealed after it.
    const stands = await db.execute<{ ok: boolean }>(sql`
      SELECT (${answerFloorStandsSql()}) AS ok
        FROM calc_requests r
       WHERE r.id = ${anchor.requestId}::uuid
    `);
    if (!stands[0]?.ok) throw new CalcError('superseded');
    // The seal's own clock (quote_valid_days) gates this door too: a
    // year-old Готово figure must not anchor a fresh promise for ever.
    const validDays = Number((await getSetting('quote_valid_days')) ?? QUOTE_VALID_DAYS_DEFAULT);
    const validUntil = new Date(req.completedAt.getTime() + validDays * 86_400_000);
    if (validUntil.getTime() < Date.now()) throw new CalcError('answer_expired');

    request = req;
    floorUsd = amount;
    text = offerText(
      {
        clientPriceUsd: input.clientPriceUsd,
        volumeM3: toNum(req.volumeM3),
        weightKg: toNum(req.weightKg),
        // Phase A's intake always records a section; the coalesce is for
        // rows minted before it and prints the combined wording.
        section: (req.section ?? 'podklyuch') as CalcSectionName,
        fromCity: req.fromCity,
        toCity: req.toCity,
        validUntil,
        clientName: input.clientName ?? null,
      },
      input.locale,
    );
  }

  const belowFloor = input.clientPriceUsd < floorUsd - 0.009;
  const reason = (input.belowFloorReason ?? '').trim();
  // A below-floor price says WHY, exactly as a discount does. Without it the
  // owner's queue is a list of numbers with nobody's reasoning attached.
  if (belowFloor && !reason) throw new CalcError('below_floor_reason_required');
  // Law 4: below-floor is admin-only. What is locked is the PROMISE and not
  // the record — the row is written either way, because the flag is how the
  // owner sees who is discounting, and a door in front of a seller with a
  // customer on the phone is a door they walk around by not using the screen.
  const approved = belowFloor ? Boolean(input.mayApprove) : true;

  const offerRow = {
    versionId,
    requestId,
    entityType: request.entityType,
    entityId: request.entityId,
    clientPriceUsd: input.clientPriceUsd.toFixed(2),
    belowFloor,
    belowFloorReason: belowFloor ? reason : null,
    approvedAt: approved && belowFloor ? new Date() : null,
    approvedBy: approved && belowFloor ? (input.machine?.owner?.approvedBy ?? ctx.actorId) : null,
    locale: input.locale,
    text,
    offeredBy: ctx.actorId,
  };
  const machine = input.machine;
  const auditEntry = (id: string) => ({
    entityType: 'calc_offer',
    entityId: id,
    action: 'create' as const,
    after: {
      versionId,
      requestId,
      clientPriceUsd: input.clientPriceUsd,
      belowFloor,
      locale: input.locale,
      // The AI seller's own offer (§2.4a): the History names the machine, never a seller's promise.
      ...(machine ? { via: AUDIT_VIA_AI } : {}),
    },
  });
  if (machine) {
    if (belowFloor && !machine.owner) throw new CalcError('below_floor_reason_required');
    // The machine's offer is EVERY write of it in ONE transaction (§2.4a; review crm 0): the offer, its mark, its audit
    // row and the card's price. Its caller (the after-sent job) retries a database error and takes a mark it finds as
    // «written» — so a retry must find everything or nothing, never an offer whose card was not written. A machine's
    // own price is never below the floor (refused just above); a person's 💵 there writes the card only once allowed.
    // It pushes no
    // second «offer» to the holder's chat (§2.4 — the customer already has the price). Every read above is on the
    // pool, before it (#714); nothing is read inside it.
    const saved = await db.transaction(async (tx) => {
      const [row] = await tx.insert(calcOffers).values(offerRow).returning({ id: calcOffers.id });
      await tx.insert(agentOffers).values({ offerId: row!.id, requestId: request.id, draftId: machine.draftId });
      await writeAudit(tx, ctx, auditEntry(row!.id));
      if (approved) await applyOfferToCard(row!.id, request, input.clientPriceUsd, tx);
      return row!;
    });
    forgetUpsaleLiability();
    if (!approved) {
      await notifyApprovers(saved.id, input.clientPriceUsd, floorUsd, reason, ctx);
      return { id: saved.id, text: null, belowFloor, delivered: false, pending: true };
    }
    return { id: saved.id, text, belowFloor, delivered: false, pending: false };
  }
  const [saved] = await db.insert(calcOffers).values(offerRow).returning({ id: calcOffers.id });
  // A new standing offer can change what the sellers are owed (it replaces
  // the job's payable row): the Balans's minute-long memo forgets it (3a).
  forgetUpsaleLiability();

  await writeAudit(db, ctx, auditEntry(saved!.id));

  // A PENDING promise sends nothing and hands back nothing to forward. The
  // row exists — that is the owner's visibility — but until somebody allows
  // it there is no message, no sheet and no price on the card.
  if (!approved) {
    await notifyApprovers(saved!.id, input.clientPriceUsd, floorUsd, reason, ctx);
    return { id: saved!.id, text: null, belowFloor, delivered: false, pending: true };
  }

  await applyOfferToCard(saved!.id, request, input.clientPriceUsd);

  // The customer already has the price (§2.4): no second «offer» lands in the holder's own chat to forward again.
  if (input.push === false) return { id: saved!.id, text, belowFloor, delivered: false, pending: false };

  // The offer goes to the seller's OWN chat as its own message, deliberately
  // carrying no staff URL: the internal notification does that, and this is
  // the string they forward to a customer. The offer's id rides along so the
  // drain sends the SHEET with it — the PDF with the text as its caption, one
  // message the seller forwards whole (his 2026-10-27).
  const linked = await hasLinkedChat(ctx.actorId);
  // `notifyStaffTelegram` answers how many rows it queued — zero when the
  // seller's mutes wrote the row `muted`.
  const queued = linked
    ? await notifyStaffTelegram({
        userIds: [ctx.actorId],
        type: 'CalcOffer',
        text,
        extra: { offerId: saved!.id },
      }).catch((err) => {
        logger.error({ err, versionId, requestId }, '[calc] offer push failed');
        return 1;
      })
    : 0;

  return { id: saved!.id, text, belowFloor, delivered: queued > 0, muted: linked && queued === 0, pending: false };
}

/**
 * The card carries what the CUSTOMER pays, not what the job cost us.
 *
 * `sealCalc` writes the floor onto `quoted_amount`, and every revenue surface
 * reads that column — the funnel report, five places in `salesAnalytics`, the
 * sales snapshot and the board's money line. Law 4 says the client pays the
 * VED price plus the upsale, so leaving the floor there reports the company's
 * own cost as its revenue and leaves the accountant invoicing from memory.
 *
 * The floor itself is untouched on `calc_versions`, which is where law 2's
 * lock actually lives; volume and weight stay as sealed, because they are
 * facts about the cargo and not about the price.
 */
async function applyOfferToCard(
  offerId: string,
  request: typeof calcRequests.$inferSelect,
  clientPriceUsd: number,
  // The machine's offer writes the card inside its own transaction (review crm 0); everyone else on the pool.
  exec: Pick<typeof db, 'update'> = db,
): Promise<void> {
  const set = { quotedAmount: clientPriceUsd.toFixed(2), quotedCurrency: 'USD', updatedAt: new Date() };
  if (request.entityType === 'lead') {
    await exec.update(leads).set(set).where(eq(leads.id, request.entityId));
  } else {
    await exec.update(deals).set(set).where(eq(deals.id, request.entityId));
  }
  logger.info({ offerId, entityId: request.entityId }, '[calc] client price written to card');
}

/**
 * Does this person actually have a Telegram chat we can reach?
 *
 * The SAME question the drain asks before it settles a row as
 * «telegram not linked» (notifications/service.ts:718) — asked here so the
 * screen can say so now, instead of the seller discovering minutes later that
 * nothing arrived and nothing reported it.
 */
async function hasLinkedChat(userId: string): Promise<boolean> {
  const link = await db.query.telegramLinks.findFirst({
    where: and(eq(telegramLinks.userId, userId), eq(telegramLinks.status, 'linked')),
    columns: { id: true },
  });
  return Boolean(link);
}

/**
 * Every offer made against this card, newest first. `byAi`: the AI seller wrote it (its `agent_offers` mark,
 * SPEC-P2-v2 §2.4a) — the list draws «🤖 AI», so a mechanical markup is not read as what a seller told a customer.
 * One migration behind 0149 there are no machine offers, and the list reads exactly as before.
 */
export async function offersFor(
  entityType: 'deal' | 'lead',
  entityId: string,
): Promise<((typeof calcOffers.$inferSelect) & { byAi: boolean })[]> {
  const where = and(eq(calcOffers.entityType, entityType), eq(calcOffers.entityId, entityId));
  if (!(await agentFullP2Ready())) {
    const rows = await db.select().from(calcOffers).where(where).orderBy(desc(calcOffers.offeredAt)).limit(10);
    return rows.map((row) => ({ ...row, byAi: false }));
  }
  const rows = await db
    .select({ offer: calcOffers, aiMark: agentOffers.offerId })
    .from(calcOffers)
    .leftJoin(agentOffers, eq(agentOffers.offerId, calcOffers.id))
    .where(where)
    .orderBy(desc(calcOffers.offeredAt))
    .limit(10);
  return rows.map((row) => ({ ...row.offer, byAi: row.aiMark !== null }));
}

/**
 * Tell whoever may allow a below-floor promise that one is waiting.
 *
 * The audience is `mayApproveBelowFloor`'s own — the same predicate the
 * button asks, so the people who can act on the message are exactly the
 * people who get it. `finance.debt_override` alone would have carried a
 * client price and a margin to every warehouse manager and to competing
 * sellers, which is a leak wearing an alarm's clothes.
 */
async function notifyApprovers(
  offerId: string,
  clientPriceUsd: number,
  floorUsd: number,
  reason: string,
  ctx: AuditContext,
): Promise<void> {
  const { approverIds } = await import('./upsale-scope');
  const userIds = await approverIds();
  if (userIds.length === 0) return;
  const gap = Math.round((floorUsd - clientPriceUsd) * 100) / 100;
  await notifyStaffTelegram({
    userIds,
    type: 'CalcBelowFloor',
    text:
      `⚠️ Tannarxdan past narx ruxsat kutmoqda\n` +
      `Narx: $${clientPriceUsd.toFixed(2)} · tannarx $${floorUsd.toFixed(2)} (−$${gap.toFixed(2)})\n` +
      `Sabab: ${reason}`,
    exceptUserId: ctx.actorId,
  }).catch((err) => logger.error({ err, offerId }, '[calc] below-floor notify failed'));
}

/**
 * Allow a pending below-floor promise, or refuse it.
 *
 * Single-shot, and the claim IS the UPDATE (0082's rule): two admins pressing
 * in the same second must not both release, because releasing is what sends
 * the customer the message. A refusal is recorded rather than deleted — the
 * owner asked to see who is discounting, and a rejected attempt is part of
 * that answer.
 */
export async function releaseOffer(offerId: string, ctx: AuditContext): Promise<OfferResult> {
  if (!ctx.actorId) throw new CalcError('unauthenticated');
  const [claimed] = await db
    .update(calcOffers)
    .set({ approvedAt: new Date(), approvedBy: ctx.actorId })
    .where(
      and(
        eq(calcOffers.id, offerId),
        eq(calcOffers.belowFloor, true),
        isNull(calcOffers.approvedAt),
        // A promise a correction replaced cannot be released: approving it
        // would write a dead quote's price onto a card whose lock already
        // follows the new seal. In the claim's own WHERE, so the check and
        // the win are one statement.
        offerStandsSql(),
      ),
    )
    .returning();
  if (!claimed) {
    const still = await db.query.calcOffers.findFirst({ where: eq(calcOffers.id, offerId) });
    // Name the real refusal: «somebody already decided» and «a correction
    // replaced this quote» need different sentences on the screen.
    if (still && still.belowFloor && !still.approvedAt) throw new CalcError('superseded');
    throw new CalcError('not_pending');
  }
  // Released: the Balans's minute-long memo of the sellers' commissions
  // forgets itself (3a) — the release is a door that moves the payable set.
  forgetUpsaleLiability();

  // The card write resolves the request from the offer's OWN anchor — a
  // request-anchored offer has no version to look through (judge blocker:
  // the version-only lookup silently skipped the card write on release).
  const request = claimed.requestId
    ? await db.query.calcRequests.findFirst({ where: eq(calcRequests.id, claimed.requestId) })
    : (
        await db
          .select({ request: calcRequests })
          .from(calcVersions)
          .innerJoin(calcRequests, eq(calcRequests.id, calcVersions.requestId))
          .where(eq(calcVersions.id, claimed.versionId!))
          .limit(1)
      )[0]?.request;
  if (request) await applyOfferToCard(claimed.id, request, Number(claimed.clientPriceUsd));

  await writeAudit(db, ctx, {
    entityType: 'calc_offer',
    entityId: claimed.id,
    action: 'update',
    after: { approved: true, clientPriceUsd: Number(claimed.clientPriceUsd) },
  });

  // The seller gets the text now — it is the first moment there is one.
  const linked = await hasLinkedChat(claimed.offeredBy);
  const queued = linked
    ? await notifyStaffTelegram({
        userIds: [claimed.offeredBy],
        type: 'CalcOffer',
        text: claimed.text,
        extra: { offerId: claimed.id },
      }).catch((err) => {
        logger.error({ err, offerId }, '[calc] released offer push failed');
        return 1;
      })
    : 0;

  return {
    id: claimed.id,
    text: claimed.text,
    belowFloor: true,
    delivered: queued > 0,
    muted: linked && queued === 0,
    pending: false,
  };
}

/**
 * A RELEASED offer — one whose promise the customer may see.
 *
 * Law 4's below-floor lock puts the wait on the PROMISE: the row is always
 * written (the owner's visibility), while the Telegram text, the PDF, the
 * card's price and the payout all wait on `approved_at`. This fragment is
 * that clause's one home for the offer-shaped reads — the card's price below
 * and the PDF route — so a surface cannot forget the wait the way the PDF
 * route did (found by the whole-module audit: a pending below-floor price
 * rendered as a customer sheet by URL). `payableOffersSql` restates it inside
 * its own documented CTE, where the five rules live together.
 */
export function releasedOfferWhere() {
  return sql`(NOT ${calcOffers.belowFloor} OR ${calcOffers.approvedAt} IS NOT NULL)`;
}

/**
 * The offer's quote still STANDS — its version is the request's newest seal
 * and no correction has superseded the request.
 *
 * The whole-module audit's second confirmed defect: the card-price reader was
 * entity-keyed with no supersession clause, so after a correction sealed on a
 * card that carried a released offer the LOCK answered the old client price
 * while the card carried the new floor — and `updateLead`, which compares the
 * posted value against the lock, refused every later ✏️ save with
 * `quote_sealed` for ever. Money already had this rule (`payableOffersSql`);
 * the card's price now embeds the SAME two clauses, verbatim from
 * version-set.ts, correlated through the offer's own version. #513: the lock
 * and the commission must stop believing a superseded promise on the same day.
 */
export function offerStandsSql() {
  // Phase 4: the offer stands on exactly ONE of two anchors, and each anchor
  // brings its own standing clauses. The version branch is phase D's,
  // unchanged; the answer branch is `answerFloorStandsSql` — this fragment
  // sits under releaseOffer's CLAIM, the quote lock and the cash screen, so a
  // version-only EXISTS here would brick every Готово-anchored below-floor
  // approval (the claim matches nothing) and hide the released price from the
  // lock (judge, phase 4).
  return sql`(
    (${calcOffers}.version_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM calc_versions v
        JOIN calc_requests r ON r.id = v.request_id
       WHERE v.id = ${calcOffers}.version_id
         AND ${currentVersionSql()}
         AND ${notSupersededSql()}
    ))
    OR
    (${calcOffers}.request_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM calc_requests r
       WHERE r.id = ${calcOffers}.request_id
         AND ${answerFloorStandsSql()}
    ))
  )`;
}

/**
 * The newest RELEASED offer on this card, in the order the card column was
 * written, and whether its quote still STANDS.
 *
 * A pending below-floor promise is not a price the customer has been told,
 * so it never reached the card and is not considered at all. A promise a
 * correction replaced DID reach the card — the number is still printed there
 * — so it is returned with `stands: false` rather than skipped: the quote
 * lock asks «who wrote the number the card shows, and does it still stand»,
 * and skipping the dead writer hands it an older one that is not on the card
 * (review ved-money-1).
 *
 * `at` is the moment the price reached the CARD — `approved_at` for a
 * below-floor promise (applyOfferToCard runs at release), `offered_at`
 * otherwise — and the order is by that moment, not by `offered_at`: a
 * promise approved after a newer one was offered wrote the card LAST.
 */
export async function lastReleasedOfferFor(
  entityType: 'deal' | 'lead',
  entityId: string,
): Promise<{ id: string; requestId: string | null; price: number; at: Date; stands: boolean } | null> {
  const [row] = await db
    .select({
      id: calcOffers.id,
      // The offer's JOB, through whichever anchor it carries (0093): a seal's
      // version, or the answered request. Table-qualified on purpose (#128).
      requestId: sql<string | null>`coalesce(${calcOffers}.request_id, (SELECT v.request_id FROM calc_versions v WHERE v.id = ${calcOffers}.version_id))::text`,
      price: calcOffers.clientPriceUsd,
      offeredAt: calcOffers.offeredAt,
      approvedAt: calcOffers.approvedAt,
      stands: sql<boolean>`${offerStandsSql()}`,
    })
    .from(calcOffers)
    .where(
      and(
        eq(calcOffers.entityType, entityType),
        eq(calcOffers.entityId, entityId),
        releasedOfferWhere(),
      ),
    )
    .orderBy(desc(sql`coalesce(${calcOffers.approvedAt}, ${calcOffers.offeredAt})`))
    .limit(1);
  return row
    ? { id: row.id, requestId: row.requestId, price: Number(row.price), at: row.approvedAt ?? row.offeredAt, stands: Boolean(row.stands) }
    : null;
}

// ---------------------------------------------------------------------------
// What stands on a card — one list for the panel, the lock and the answer line
// ---------------------------------------------------------------------------

/** A Готово answer that stands as a floor on its card. */
export interface StandingAnswer {
  requestId: string;
  section: CalcSectionName | null;
  amountUsd: number;
  completedAt: Date;
  byName: string | null;
  /** The door's own clock (`quote_valid_days`) — the answer still stands. */
  expired: boolean;
}

export interface StandingAnchors {
  /** Every current, NOT superseded seal on the card, newest first. */
  seals: SealedVersion[];
  /** Every answer passing `answerFloorStandsSql`, newest first (USD only). */
  answers: StandingAnswer[];
  /** The card's newest seal when it does NOT stand — history, never a door. */
  deadSeal: SealedVersion | null;
}

/**
 * Every price that STANDS on a card (review ved-correctness-4/-6), by the
 * money rules' own clauses: a seal stands when it is its request's current
 * version and nobody superseded the request (`currentVersionSql`,
 * `notSupersededSql`); an answer stands by `answerFloorStandsSql`.
 *
 * A deal carries several jobs (0085), so a standing seal and a standing
 * answer can live on one card — a yo'lkira sealed, a rastamojka answered. The
 * panel draws one door per anchor, each labelled with its section; there is
 * no precedence to state because the money rules already exclude the overlap
 * that matters: an answer older than any seal on the card does not stand
 * (`answerFloorStandsSql`'s last clause), so «any seal outranks the answer»
 * (phase 4) is the same rule, said once. An EXPIRED seal still stands by the
 * edge — its door is the «qayta hisoblating» sentence, not a hidden answer.
 *
 * The panel, `quoteLockedFor` and the card's «Javob berildi» line read this
 * one list, so the card cannot show one price while the lock holds another.
 */
export async function standingAnchorsFor(
  entityType: 'deal' | 'lead',
  entityId: string,
): Promise<StandingAnchors> {
  const standingIds = await db.execute<{ id: string }>(sql`
    SELECT v.id::text AS id
      FROM calc_versions v
      JOIN calc_requests r ON r.id = v.request_id
     WHERE r.entity_type = ${entityType}
       AND r.entity_id = ${entityId}::uuid
       AND ${currentVersionSql()}
       AND ${notSupersededSql()}
  `);
  const ids = standingIds.map((row) => row.id);
  const sealRows = ids.length
    ? await db
        .select()
        .from(calcVersions)
        .where(inArray(calcVersions.id, ids))
        .orderBy(desc(calcVersions.sealedAt))
    : [];
  const answerRows = await db.execute<{
    id: string;
    section: string | null;
    answer_amount: string;
    completed_at: string;
    by_name: string | null;
  }>(sql`
    SELECT r.id::text AS id, r.section, r.answer_amount, r.completed_at, u.full_name AS by_name
      FROM calc_requests r
      LEFT JOIN users u ON u.id = r.completed_by
     WHERE r.entity_type = ${entityType}
       AND r.entity_id = ${entityId}::uuid
       AND ${isAnswerSql('r')}
       AND ${answerFloorStandsSql()}
     ORDER BY r.completed_at DESC
  `);
  const newest = await currentSealFor(entityType, entityId);
  const names = await namesOf(sealRows.map((row) => row.sealedBy));
  const validDays = answerRows.length
    ? Number((await getSetting('quote_valid_days')) ?? QUOTE_VALID_DAYS_DEFAULT)
    : QUOTE_VALID_DAYS_DEFAULT;
  return {
    seals: sealRows.map((row) => toVersion(row, names.get(row.sealedBy) ?? null)),
    answers: answerRows.map((row) => {
      // Raw-execute timestamps are TEXT (#923).
      const completedAt = new Date(row.completed_at);
      return {
        requestId: row.id,
        section: (row.section as CalcSectionName | null) ?? null,
        amountUsd: Number(row.answer_amount),
        completedAt,
        byName: row.by_name,
        expired: completedAt.getTime() + validDays * 86_400_000 < Date.now(),
      };
    }),
    deadSeal: newest && !ids.includes(newest.id) ? newest : null,
  };
}

/**
 * The seller's price as the VED may read it (the owner's 16a — «sotuvchi
 * bergan narxni ham koraversin») — a PROJECTION, never the offer row
 * (review access-money-8).
 *
 * `calc_offers` carries `payout_usd` (the commission actually paid), the
 * below-floor reason and the forwarded text; the house rule for law-4 data is
 * «not fetched at all, not merely not drawn», so this reader selects exactly
 * the six facts 16a names and nothing a client component could serialise to
 * the VED's browser beyond them. The keys are pinned by
 * `calc-offer-wire.test.ts`. No upsale figure is PRINTED from it — but client
 * price minus his own floor is one subtraction away, stated to the owner.
 */
export interface OfferPrice {
  id: string;
  clientPriceUsd: number;
  currency: 'USD';
  offeredAt: Date;
  offeredByName: string | null;
  /** A below-floor promise nobody has allowed yet — «tasdiq kutilmoqda». */
  pendingApproval: boolean;
}

export async function offerPricesFor(
  entityType: 'deal' | 'lead',
  entityId: string,
): Promise<OfferPrice[]> {
  const rows = await db
    .select({
      id: calcOffers.id,
      clientPriceUsd: calcOffers.clientPriceUsd,
      offeredAt: calcOffers.offeredAt,
      offeredByName: users.fullName,
      belowFloor: calcOffers.belowFloor,
      approvedAt: calcOffers.approvedAt,
    })
    .from(calcOffers)
    .leftJoin(users, eq(users.id, calcOffers.offeredBy))
    .where(and(eq(calcOffers.entityType, entityType), eq(calcOffers.entityId, entityId)))
    .orderBy(desc(calcOffers.offeredAt))
    .limit(10);
  return rows.map((row) => ({
    id: row.id,
    clientPriceUsd: Number(row.clientPriceUsd),
    currency: 'USD',
    offeredAt: row.offeredAt,
    offeredByName: row.offeredByName ?? null,
    pendingApproval: row.belowFloor && row.approvedAt === null,
  }));
}
