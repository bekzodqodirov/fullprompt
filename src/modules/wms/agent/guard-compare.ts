import type { AutoRefusal } from './auto-gate';
import type { PolicyCode } from './policy';

/**
 * The old rules beside the new checker on one reply (stage 3b §4.7): who would have stopped it. PURE.
 *
 * Only the rules the checker is meant to REPLACE are weighed against it — the ones that read words (`words`). A rule
 * that checks data stays whatever the checker says (`data`: a moved price, another client's code, a duplicate send),
 * so a reply one of those holds is held by both sides and is no disagreement. `circumstance` says nothing about the
 * reply at all: the AI is off, it is night, he asked to see this kind first.
 *
 * Both maps are `satisfies Record<…>`: a rule born tomorrow does not compile until somebody says which it is.
 */
type Side = 'words' | 'data' | 'circumstance';

export const GATE_SIDE = {
  not_armed: 'circumstance',
  agent_off: 'circumstance',
  not_reply: 'circumstance',
  not_pending: 'circumstance',
  // The four carriers: what they carry is judged by its own code below.
  blocked: 'circumstance',
  warnings: 'circumstance',
  notes: 'data',
  needs_owner: 'data',
  actions: 'data',
  calc_claim_unbacked: 'data',
  final_price: 'words',
  payment_unbacked: 'data',
  calc_identity: 'data',
  calc_foreign: 'data',
  calc_refused: 'data',
  calc_recent: 'data',
  calc_file_missing: 'data',
  money: 'words',
  money_unread: 'words',
  numeral_unread: 'words',
  estimate_unnamed: 'words',
  estimate_moved: 'data',
  tariff_unconfirmed: 'data',
  foreign_destination: 'data',
  destination_unsaid: 'words',
  markup_unconfirmed: 'data',
  calc_price_moved: 'data',
  calc_owner_priced: 'data',
  calc_person_offer: 'data',
  owner_figure: 'data',
  owner_personal: 'data',
  answer_stale: 'data',
  complaint: 'data',
  right_asks: 'circumstance',
  // A colleague's answer (stage 3a): his own choice to see it first says nothing about the words; whose cargo it is
  // about and what it carries for the pair are facts.
  colleague_relay: 'circumstance',
  colleague_unproven: 'data',
  colleague_for_pair: 'data',
  // A price from Horgos waits for a person whatever its words are (stage 4 P1).
  west_price: 'data',
  status_unbacked: 'data',
  language: 'words',
  ready_text_unapproved: 'data',
  media: 'data',
  too_long: 'data',
  stranger: 'circumstance',
  prospect: 'circumstance',
  chat_off: 'circumstance',
  human_active: 'circumstance',
  chat_muted: 'circumstance',
  not_work_account: 'circumstance',
  night: 'circumstance',
  loop: 'circumstance',
  daily_cap: 'circumstance',
  budget_spent: 'circumstance',
  sending_disabled: 'circumstance',
  listener_behind: 'circumstance',
} as const satisfies Record<AutoRefusal, Side>;

export const POLICY_SIDE = {
  text_unapproved: 'data',
  prose_fact: 'data',
  permit_missing: 'data',
  block_layout: 'data',
  number_unverifiable: 'words',
  number_unsourced: 'words',
  promise: 'words',
  too_long: 'data',
  questions: 'circumstance',
  empty: 'data',
  memory_missing: 'data',
  wrong_script: 'data',
  other_client_code: 'data',
  system_code: 'data',
  foreign_phone: 'data',
  staff_name: 'data',
  canary: 'data',
  ai_denial: 'data',
  url: 'data',
  mention: 'data',
  map_unasked: 'data',
  fingerprint: 'data',
  url_cap: 'data',
  estimate_unhedged: 'words',
  warehouse_condition: 'words',
  gloss_missing: 'data',
  avia_address: 'words',
  avia_maybe: 'data',
  // A price from Horgos beside another warehouse's address (stage 4 P1): which warehouse it is, is a fact.
  origin_address: 'data',
  // A figure read off a file and not yet confirmed (stage 2a): where it came from is a fact, not a wording.
  unconfirmed_reading: 'data',
} as const satisfies Record<PolicyCode, Side>;

export type Disagree = 'none' | 'old_stop_new_go' | 'old_go_new_stop';

export interface OldSide {
  /** The word rules that would have stopped it — the ones on trial. */
  words: string[];
  /** The rules that stay whatever is decided. */
  kept: string[];
}

const sideOf = (map: Readonly<Record<string, Side>>, code: string): Side =>
  // A code this file has never heard of (a row of an older or newer build) is a rule that stays: never on trial.
  Object.hasOwn(map, code) ? map[code]! : 'data';

/** `gate`: the stored verdict's reasons; `policy`: the codes of the draft's blocks and warnings. */
export function oldSideOf(gate: readonly string[], policy: readonly string[]): OldSide {
  const out: OldSide = { words: [], kept: [] };
  for (const [map, codes] of [
    [GATE_SIDE, gate],
    [POLICY_SIDE, policy],
  ] as const) {
    for (const code of codes) {
      const side = sideOf(map, code);
      if (side === 'words') out.words.push(code);
      if (side === 'data') out.kept.push(code);
    }
  }
  return { words: [...new Set(out.words)].sort(), kept: [...new Set(out.kept)].sort() };
}

export function disagreeOf(old: OldSide, reviewStops: boolean): Disagree {
  if (old.kept.length > 0) return 'none';
  const oldStops = old.words.length > 0;
  if (oldStops === reviewStops) return 'none';
  return oldStops ? 'old_stop_new_go' : 'old_go_new_stop';
}
