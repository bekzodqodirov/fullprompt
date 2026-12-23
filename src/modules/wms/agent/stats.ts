/**
 * How often his ✅ means «the machine was right» (review fit-10) — the number
 * spec §11's phase-2 gate reads («≥ 90 % over ≥ 50»), so it must not flatter.
 *
 * A draft ends in seven statuses and only some are DECISIONS. A superseded
 * one (the customer wrote again) and an expired one (nobody pressed anything
 * in 24 h) say nothing about the reply's quality, so they are printed BESIDE
 * the rate and never enter it: a rate over only the drafts he chose to touch
 * would be a rate over the easy ones. A ✏️ that rewrote the text is NOT an
 * approval — counting «edited» as approved would hide a full rewrite — and his
 * own answer (🙋, or a reply from his phone) is a refusal of the draft in all
 * but name. So:
 *
 *   rate = sentUnchanged ÷ (sentUnchanged + sentEdited + rejected + answeredHimself)
 *
 * «Sent» is the reply that LEFT: an approved row whose send was cancelled
 * (the kill switch, a newer message, the night) or failed is his decision but
 * not a delivered one, so it is counted apart too — as is one still on its
 * way. A price reply (`kind = 'price'`) is HIS typed price rendered by code,
 * not the model's words, and stays out of the rate (printed beside).
 *
 * Pure: the page reads the rows, this counts them, a unit test pins it.
 */

export interface StatsDraftRow {
  status: string;
  kind: string;
  /** He typed his own text (`final_body` is set). */
  edited: boolean;
  /** The approved reply's outbox status, or null when there is none. */
  outboxStatus: string | null;
  category: string | null;
  /**
   * «O'zi yuborish» pressed it (0145 `agent_auto_verdicts.state = 'pressed'`):
   * nobody DECIDED it, so it is counted apart and never in the rate — or the
   * gate would grade itself (§18.3). REQUIRED: every reader says.
   */
  autoSent: boolean;
  /**
   * Written by a run the OWNER's side started (`agent_runs.trigger` other than `inbound`, spec SPEC-P1-v2 §3.7): a
   * reply made from his own ✍️ answer or after his «📝 Tuzatish», a hand-back's question. Such a draft is approved
   * unchanged almost by construction — he has just told the AI what to write — so it is counted apart and never in
   * the rate, or the «80 %» record would grade his own words. REQUIRED: every reader says.
   */
  ownerTriggered: boolean;
  /**
   * Born APPROVED by the code with nobody's press (stage 1b P2: a holding line, holding.ts — `policy.system =
   * 'holding'`): no verdict row and the holder as `decided_by`, so it would read «he sent it unchanged» and grade the
   * machine with its own sentence. Counted apart, never in the rate. REQUIRED: every reader says.
   */
  systemBorn: boolean;
}

export interface StatsCounts {
  sentUnchanged: number;
  sentEdited: number;
  rejected: number;
  answeredHimself: number;
  /** The denominator: the four above. */
  decided: number;
  /** sentUnchanged ÷ decided, or null when nothing was decided yet. */
  rate: number | null;
}

export interface AgentStats extends StatsCounts {
  superseded: number;
  expired: number;
  /** Still pending or being edited. */
  live: number;
  /** Approved, the reply not yet out (held to its step clock, or sending). */
  onTheWay: number;
  /** Approved, and the send was cancelled, failed, expired or ended unknown. */
  approvedNotSent: number;
  /** His typed prices, decided — never in the rate. */
  price: number;
  /** Replies the machine pressed by itself («o'zi yuborish») — never in the rate, never decided. */
  autoSent: number;
  /** Drafts an owner-started run wrote (his answer, his lesson, a hand-back) — never in the rate (§3.7). */
  ownerTriggered: number;
  /** Drafts the code wrote approved with nobody's press (a holding line, stage 1b P2) — never in the rate. */
  systemBorn: number;
  byCategory: Record<string, StatsCounts>;
}

// `parked`: a later part of a turn waiting for the one before it (stage 1b P1) — the page reads the turn's status
// (`turnStatusSql`, which reads it `agent`), so this is the belt for a reader that hands a part's own status.
const ON_THE_WAY = new Set(['agent', 'sending', 'parked']);

function emptyCounts(): StatsCounts {
  return { sentUnchanged: 0, sentEdited: 0, rejected: 0, answeredHimself: 0, decided: 0, rate: null };
}

function finish(c: StatsCounts): StatsCounts {
  const decided = c.sentUnchanged + c.sentEdited + c.rejected + c.answeredHimself;
  return { ...c, decided, rate: decided > 0 ? c.sentUnchanged / decided : null };
}

type Bucket = 'sentUnchanged' | 'sentEdited' | 'rejected' | 'answeredHimself';

export function agentStats(rows: readonly StatsDraftRow[]): AgentStats {
  const total = emptyCounts();
  const byCategory: Record<string, StatsCounts> = {};
  let superseded = 0;
  let expired = 0;
  let live = 0;
  let onTheWay = 0;
  let approvedNotSent = 0;
  let price = 0;
  let autoSent = 0;
  let ownerTriggered = 0;
  let systemBorn = 0;

  const add = (row: StatsDraftRow, bucket: Bucket) => {
    total[bucket] += 1;
    const key = row.category ?? 'other';
    const c = (byCategory[key] ??= emptyCounts());
    c[bucket] += 1;
  };

  for (const row of rows) {
    // First: whatever became of it, the machine pressed it — no decision of his to count.
    if (row.autoSent) {
      autoSent += 1;
      continue;
    }
    // …and a line the code sent with nobody's press — a holding line answers nothing he decided.
    if (row.systemBorn) {
      systemBorn += 1;
      continue;
    }
    // Next: a reply written to his own answer or lesson measures HIM, not the machine — whatever became of it.
    if (row.ownerTriggered) {
      ownerTriggered += 1;
      continue;
    }
    if (row.status === 'pending' || row.status === 'editing') {
      live += 1;
      continue;
    }
    if (row.status === 'superseded') {
      superseded += 1;
      continue;
    }
    if (row.status === 'expired') {
      expired += 1;
      continue;
    }
    if (row.kind === 'price') {
      price += 1;
      continue;
    }
    if (row.status === 'rejected') add(row, 'rejected');
    else if (row.status === 'taken_over') add(row, 'answeredHimself');
    else if (row.status === 'approved') {
      if (row.outboxStatus === 'sent') add(row, row.edited ? 'sentEdited' : 'sentUnchanged');
      else if (row.outboxStatus === null || ON_THE_WAY.has(row.outboxStatus)) onTheWay += 1;
      else approvedNotSent += 1;
    }
  }

  return {
    ...finish(total),
    superseded,
    expired,
    live,
    onTheWay,
    approvedNotSent,
    price,
    autoSent,
    ownerTriggered,
    systemBorn,
    byCategory: Object.fromEntries(Object.entries(byCategory).map(([key, c]) => [key, finish(c)])),
  };
}
