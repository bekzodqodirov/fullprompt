import { sql, type SQL } from 'drizzle-orm';
import { db, type Tx } from '../../platform/db/client';
import { CLIENT_ACTIVE_STATUSES } from '../boxes/active';
import { isAnswerSql } from '../calc/credit';
import { outrankingAnswerSql } from '../calc/version-set';
import { openRequestSql } from '../calc/service';
import { cardWrittenByCalcSql } from '../crm/service';
import { leadAboutReady } from '../crm/lead-about';
import { ownDealSql } from './deal-state';
import { sentFromReady } from './taxrefund-ready';

/**
 * «Bitimsiz / hisobsiz yuk» — the ONE sentence (0153, the owner's 2026-12-03
 * «qaysi yuklariga bitim biriktirmagan va bitim hisob-kitob orqali
 * hisoblanganini ogohlantirib turadgan»; docs/TAX-REFUND-BITIMSIZ.md §J7). The
 * list, both home rows, the svodka line, the morning message, «Prixod keldi»,
 * the card's deal cell and the send page all read THIS — never a restatement.
 *
 * A prixod's state, in this order:
 * - `no_deal` — it stands on no deal of its OWN (`ownDealSql`, `ownDealOf`'s
 *   twin: a deal a client correction left on the row is another client's);
 * - `closed` — its own deal is WON or LOST: the sale's price question is
 *   closed, nobody can open a job on it (the send page refuses
 *   `deal_not_open`), so it is neither warned, listed, nagged nor offered «🧮»
 *   (the as-built review: a ⚠️ with a door that only opens onto a refusal,
 *   every morning, for ever);
 * - `in_calc` — its own deal has an OPEN request (an open correction too):
 *   ⏳, listed, never nagged;
 * - `ok` — the deal's CURRENT price came from a VED calculation (his 9a, said
 *   to him in those words): (i) the card's number IS its writer's
 *   (`cardWrittenByCalcSql` — a seal's or a released offer's, standing or
 *   not), or (ii) an answer («Готово») on the deal that still STANDS
 *   (`isAnswerSql` — a $0/NaN pre-0093 answer is NOT a price — that nobody
 *   superseded, and that no newer answer and no later seal on the same card
 *   has outranked: `answerFloorStandsSql`'s own two outranking clauses — the
 *   review found a hand-typed figure on a sealed card read `ok` through an
 *   older answer, #1470's dead answer standing again). Not listed. §J7's third
 *   clause — «a request this prixod was SENT to is sealed or answered» — is
 *   WITHDRAWN (the as-built review): it read `ok` on a deal the prixod had been
 *   re-filed onto, and on a sealed card a person had since overwritten by hand;
 *   once tied to the own deal and to a standing answer it is (i) or (ii)
 *   already, so it says nothing of its own;
 * - `no_calc` — everything else on an own deal: ⚠️, with `typed` telling «narx
 *   qo‘lda yozilgan» from «narx yo‘q».
 *
 * Plus a CONTEXT, `elsewhere`: the client's newest calculation standing on
 * ANOTHER open deal of his, or on an open LEAD about him — never a figure (law
 * 4). A `no_deal` prixod with one is told «🔗 shu bitimga ulang», never «🧮»
 * (a second VED job for one cargo is the duplicate his rota pays for, §J7).
 *
 * Every reference sits on an alias (#128 — the drizzle `openRequests` export
 * renders `"calc_requests"."completed_at"`, which postgres refuses once the
 * table is aliased); the options are REQUIRED, each a probe the caller asked
 * BEFORE its statement (and before any transaction, #714).
 */
export const CALC_STATES = ['no_deal', 'closed', 'in_calc', 'ok', 'no_calc'] as const;
export type CalcState = (typeof CALC_STATES)[number];

/** The states that are warned about (❌ / ⚠️) — ⏳ is listed, never counted or nagged. */
export const CALC_STATES_WARNED: readonly CalcState[] = ['no_deal', 'no_calc'];

export interface CalcStateOpts {
  /**
   * 0153's `calc_request_receipts` is there (`sentFromReady()`). The sentence itself
   * reads no 0153 table (its sent-from clause was withdrawn); callers carry this to gate
   * «🧮 Hisoblatishga yuborish», whose page and press need the table.
   */
  sentFrom: boolean;
  /** 0136's `lead_about_client` is there (`leadAboutReady()`). */
  leadAbout: boolean;
}

/** Both probes, on the pool — call BEFORE building a statement and before any transaction. */
export async function calcStateOptions(): Promise<CalcStateOpts> {
  const [sentFrom, leadAbout] = await Promise.all([sentFromReady(), leadAboutReady()]);
  return { sentFrom, leadAbout };
}

const ALIAS = /^[a-z_][a-z0-9_]*$/i;
function alias(name: string): string {
  if (!ALIAS.test(name)) throw new Error(`calc-state: bad alias ${name}`);
  return name;
}

/**
 * The state as a CASE over the receipt alias `r` (a `receipts` row). Every
 * subquery carries its own private aliases.
 */
export function calcStateCaseSql(receiptAlias: string): SQL {
  const r = sql.raw(alias(receiptAlias));
  return sql`CASE
    WHEN NOT EXISTS (SELECT 1 FROM deals csd WHERE ${ownDealSql(receiptAlias, 'csd')})
      THEN 'no_deal'
    WHEN NOT EXISTS (
      SELECT 1 FROM deals csk JOIN deal_stages csks ON csks.id = csk.stage_id AND csks.kind = 'open'
       WHERE ${ownDealSql(receiptAlias, 'csk')}
    ) THEN 'closed'
    WHEN EXISTS (
      SELECT 1 FROM calc_requests cso
       WHERE cso.entity_type = 'deal' AND cso.entity_id = ${r}.deal_id AND ${openRequestSql('cso')}
    ) THEN 'in_calc'
    WHEN ${cardWrittenByCalcSql(sql`${r}.deal_id`, sql`(SELECT csq2.quoted_amount FROM deals csq2 WHERE csq2.id = ${r}.deal_id)`)}
      OR EXISTS (
        SELECT 1 FROM calc_requests csa
         WHERE csa.entity_type = 'deal' AND csa.entity_id = ${r}.deal_id AND ${isAnswerSql('csa')}
           AND NOT EXISTS (SELECT 1 FROM calc_requests css WHERE css.supersedes_request_id = csa.id)
           AND NOT EXISTS (
             SELECT 1 FROM calc_requests csn
              WHERE csn.entity_type = 'deal' AND csn.entity_id = csa.entity_id
                AND ${outrankingAnswerSql('csn')} AND csn.completed_at > csa.completed_at
           )
           AND NOT EXISTS (
             SELECT 1 FROM calc_versions csv JOIN calc_requests csvr ON csvr.id = csv.request_id
              WHERE csvr.entity_type = 'deal' AND csvr.entity_id = csa.entity_id
                AND csv.sealed_at > csa.completed_at
           )
      )
      THEN 'ok'
    ELSE 'no_calc'
  END`;
}

/** The own deal carries a number on its card (for `no_calc`'s line: «qo‘lda yozilgan» vs «narx yo‘q»). */
export function calcTypedSql(receiptAlias: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM deals ctd WHERE ${ownDealSql(alias(receiptAlias), 'ctd')} AND ctd.quoted_amount IS NOT NULL
  )`;
}

/**
 * `LEFT JOIN LATERAL (…) <as> ON true` — the client's newest calculation
 * standing ELSEWHERE: on another OPEN deal of his (not the prixod's own), or on
 * an OPEN lead (`leads.client_id`, and `lead_about_client` only when that
 * table is there). Columns: `<as>.kind` ('deal' | 'lead'), `<as>.id`,
 * `<as>.label` (the deal's code / the lead's name), `<as>.owner_name`,
 * `<as>.state` ('open' — ⏳, or 'done' — sealed or answered). A request handed
 * back with no price is neither and is not counted. NEVER a figure (law 4).
 */
export function calcElsewhereLateralSql(
  receiptAlias: string,
  opts: Pick<CalcStateOpts, 'leadAbout'>,
  as: string,
): SQL {
  const r = sql.raw(alias(receiptAlias));
  const out = sql.raw(alias(as));
  const live = (c: string) =>
    sql`(${sql.raw(c)}.completed_at IS NULL OR ${sql.raw(c)}.current_version_no > 0 OR ${isAnswerSql(c)})`;
  // The client's leads, driven FROM THE CLIENT so both halves ride an index
  // (`leads.client_id`, `lead_about_client.client_id`). The first spelling was
  // `ewl.client_id = r.client_id OR EXISTS (… lead_about_client …)`, which no
  // index can serve: per listed prixod it walked every live lead calculation
  // in the company — measured by the as-built review at 13.4 s for the office
  // list and 5.5 s for one seller's HOME row with ~3k open leads, linear in a
  // set that only grows (sealed jobs stay «live»).
  const leadsOfClient = opts.leadAbout
    ? sql`(SELECT ewk.id FROM leads ewk WHERE ewk.client_id = ${r}.client_id
           UNION
           SELECT ewa.lead_id FROM lead_about_client ewa WHERE ewa.client_id = ${r}.client_id)`
    : sql`(SELECT ewk.id FROM leads ewk WHERE ewk.client_id = ${r}.client_id)`;
  return sql`LEFT JOIN LATERAL (
    SELECT ew.kind, ew.id, ew.label, ew.owner_name, ew.state
      FROM (
        SELECT 'deal'::text AS kind, ewd.id, ewd.code AS label, ewu.full_name AS owner_name,
               CASE WHEN ewc.completed_at IS NULL THEN 'open' ELSE 'done' END AS state,
               ewc.requested_at AS at
          FROM deals ewd
          JOIN deal_stages ewds ON ewds.id = ewd.stage_id AND ewds.kind = 'open'
          JOIN calc_requests ewc ON ewc.entity_type = 'deal' AND ewc.entity_id = ewd.id
          LEFT JOIN users ewu ON ewu.id = ewd.owner_id
         WHERE ewd.client_id = ${r}.client_id
           AND ewd.id IS DISTINCT FROM ${r}.deal_id
           AND ${live('ewc')}
        UNION ALL
        SELECT 'lead'::text AS kind, ewl.id, ewl.name AS label, ewlu.full_name AS owner_name,
               CASE WHEN ewlc.completed_at IS NULL THEN 'open' ELSE 'done' END AS state,
               ewlc.requested_at AS at
          FROM ${leadsOfClient} ewx
          JOIN leads ewl ON ewl.id = ewx.id
          JOIN lead_stages ewls ON ewls.id = ewl.stage_id AND ewls.kind = 'open'
          JOIN calc_requests ewlc ON ewlc.entity_type = 'lead' AND ewlc.entity_id = ewl.id
          LEFT JOIN users ewlu ON ewlu.id = ewl.owner_id
         WHERE ${live('ewlc')}
      ) ew
     ORDER BY ew.at DESC
     LIMIT 1
  ) ${out} ON true`;
}

/**
 * The prixods the sentence is ABOUT (his 10a / 11a): confirmed, not voided,
 * with a client (unclaimed cargo has its own home — `unclaimedReport`, «❓
 * Egasiz yuk» — §J7), and at least one carton still ours to answer for
 * (`CLIENT_ACTIVE_STATUSES`, imported — never a literal list), anywhere, with
 * no date floor.
 */
export function bitimsizCargoSql(receiptAlias: string): SQL {
  const r = sql.raw(alias(receiptAlias));
  const live = sql.join(
    CLIENT_ACTIVE_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );
  return sql`(${r}.status = 'confirmed' AND ${r}.voided_at IS NULL AND ${r}.client_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM receipt_lots bcl JOIN boxes bcb ON bcb.lot_id = bcl.id
       WHERE bcl.receipt_id = ${r}.id AND bcb.status IN (${live})
    ))`;
}

export interface CalcElsewhere {
  kind: 'deal' | 'lead';
  id: string;
  /** The deal's code, or the lead's name. */
  label: string;
  ownerName: string | null;
  state: 'open' | 'done';
}

export interface CalcStateFacts {
  receiptId: string;
  state: CalcState;
  /** The own deal carries a number on its card. */
  typed: boolean;
  /** The prixod's OWN deal — null on `no_deal`. */
  dealId: string | null;
  dealCode: string | null;
  elsewhere: CalcElsewhere | null;
}

/**
 * The state of each of these prixods — one statement, on `exec` (the pool, or
 * a caller's transaction: `receiptDealInTx` asks it on the confirm's own
 * handle).
 * Prixods outside `bitimsizCargoSql` are still answered (the card asks about
 * any prixod it draws); the caller decides what to draw.
 */
export async function calcStatesFor(
  exec: typeof db | Tx,
  receiptIds: readonly string[],
  opts: CalcStateOpts,
): Promise<Map<string, CalcStateFacts>> {
  const out = new Map<string, CalcStateFacts>();
  if (receiptIds.length === 0) return out;
  const rows = (await exec.execute(sql`
    SELECT r.id::text AS receipt_id,
           ${calcStateCaseSql('r')} AS state,
           ${calcTypedSql('r')} AS typed,
           od.id::text AS deal_id, od.code AS deal_code,
           ew.kind AS ew_kind, ew.id::text AS ew_id, ew.label AS ew_label,
           ew.owner_name AS ew_owner, ew.state AS ew_state
      FROM receipts r
      LEFT JOIN deals od ON ${ownDealSql('r', 'od')}
      ${calcElsewhereLateralSql('r', opts, 'ew')}
     WHERE r.id IN (${sql.join(
       receiptIds.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})
  `)) as unknown as {
    receipt_id: string;
    state: CalcState;
    typed: boolean;
    deal_id: string | null;
    deal_code: string | null;
    ew_kind: 'deal' | 'lead' | null;
    ew_id: string | null;
    ew_label: string | null;
    ew_owner: string | null;
    ew_state: 'open' | 'done' | null;
  }[];
  for (const row of rows) {
    out.set(row.receipt_id, {
      receiptId: row.receipt_id,
      state: row.state,
      typed: row.state === 'no_calc' && row.typed === true,
      dealId: row.deal_id,
      dealCode: row.deal_code,
      elsewhere:
        row.ew_kind && row.ew_id
          ? {
              kind: row.ew_kind,
              id: row.ew_id,
              label: row.ew_label ?? '',
              ownerName: row.ew_owner,
              state: row.ew_state === 'open' ? 'open' : 'done',
            }
          : null,
    });
  }
  return out;
}
