import type { ActPosition } from './acts';
import type { AutoCategory } from './auto-categories';

/**
 * «Huquqlar» (stage 3b, docs/ai-toliq/qurish/STAGE-3B.md §6.3): what the machine may do by itself, one row per ACTION,
 * in his four positions. `RIGHTS` is the list; a row of `agent_action_rights` (0159) is his choice, and ONE writer
 * stores it (`acts.setActionRight`, reached through rights.ts `setRight`).
 *
 * **While the old guard decides, a stored row only TIGHTENS it.** «So'rab» on an action keeps every reply that performs
 * it back for his ✅ (the gate's `right_asks`); «O'zi» and «Nazoratda» add no permission of their own — every rule of
 * `autoVerdict` still has to pass, and a price or a calculation still needs its tick. So a mistake in this file can
 * hold a reply that could have gone, and can never let one go that the old rules hold.
 *
 * A missing row is today's behaviour exactly.
 *
 * PURE — the gate and the page import it; the stored rows are read and written in rights.ts.
 */

/** What a reply performs, read off facts the gate already has — never off the model's own label. */
export interface RightFacts {
  actionTypes: readonly string[];
  tools: readonly { name: string; ok: boolean; estimate?: boolean }[];
  ledger: readonly { origin?: string | null; tool?: string | null }[];
  systemAck: boolean;
  honestLine: boolean;
  /** The words state one of OUR receiving addresses in China (policy `statesChinaAddress`, over every reading). */
  chinaAddress: boolean;
}

export interface OpenRight {
  positions: readonly ActPosition[];
  /** What the row reads while nobody chose — the position today's code already gives it. */
  default: ActPosition;
  /** The old layer's box this action also needs («O'zi yuborish» ticks). */
  tick?: AutoCategory;
  group: RightGroup;
  performs: (f: RightFacts) => boolean;
}

export interface LockedRight {
  position: ActPosition;
  group: RightGroup;
  /** `fixed` — his own answer, no stage changes it; `later` — its stage opens the row. */
  lock: 'fixed' | 'later';
}

export const RIGHT_GROUPS = ['words', 'facts', 'money', 'acts', 'person'] as const;
export type RightGroup = (typeof RIGHT_GROUPS)[number];

const CHOICES = ['ozi', 'nazoratda', 'sorab'] as const satisfies readonly ActPosition[];

const ranTool = (f: RightFacts, name: string) => f.tools.some((t) => t.name === name && t.ok);
const vouched = (f: RightFacts, name: string) => f.ledger.some((l) => l.origin === 'tool' && l.tool === name);
/** An estimate that ANSWERED, or a figure of it in the words — a refusal («1 kub dan kam») is no price told. */
const priced = (f: RightFacts, name: string) => f.tools.some((t) => t.name === name && t.ok && t.estimate) || vouched(f, name);

const NAMED = {
  say_ai: { positions: CHOICES, default: 'ozi', group: 'words', performs: (f) => f.honestLine },
  media_line: { positions: CHOICES, default: 'ozi', group: 'words', performs: (f) => f.systemAck },
  quote_fact: {
    positions: CHOICES,
    default: 'ozi',
    group: 'facts',
    performs: (f) => ranTool(f, 'kb_search') || f.ledger.some((l) => l.origin === 'kb'),
  },
  tell_status: { positions: CHOICES, default: 'ozi', group: 'facts', performs: (f) => ranTool(f, 'cargo_status') },
  tell_china_address: { positions: CHOICES, default: 'nazoratda', group: 'facts', performs: (f) => f.chinaAddress },
  tell_table_price: {
    positions: CHOICES,
    default: 'ozi',
    tick: 'price',
    group: 'money',
    performs: (f) => priced(f, 'yolkira_estimate'),
  },
  tell_avia_price: {
    positions: CHOICES,
    default: 'ozi',
    tick: 'price',
    group: 'money',
    performs: (f) => priced(f, 'avia_estimate'),
  },
  tell_calc_price: {
    positions: CHOICES,
    default: 'ozi',
    tick: 'calc_price',
    group: 'money',
    performs: (f) => ranTool(f, 'calc_price') || vouched(f, 'calc_price'),
  },
  submit_calc: {
    positions: CHOICES,
    default: 'ozi',
    tick: 'calc',
    group: 'acts',
    performs: (f) => f.actionTypes.includes('calc_submit'),
  },
  /**
   * Stage 6. Both ship «So‘rab» = as before: the customer's balance waits for a press, a discount is a card with
   * buttons. Opened, the balance goes only as `balanceMayGoAlone` lets it, and a discount only out of the markup.
   */
  tell_balance: { positions: CHOICES, default: 'sorab', group: 'money', performs: (f) => ranTool(f, 'own_balance') },
  give_discount: {
    positions: CHOICES,
    default: 'sorab',
    group: 'money',
    performs: (f) => f.tools.some((t) => t.name === 'concede' && t.ok && t.estimate),
  },
} as const satisfies Record<string, OpenRight>;

/** The rights he may change today. `talk` is the reply that performs none of the others. */
export const RIGHTS = {
  talk: {
    positions: CHOICES,
    default: 'ozi',
    group: 'words',
    performs: (f: RightFacts) => !Object.values(NAMED).some((r) => r.performs(f)),
  },
  ...NAMED,
} as const satisfies Record<string, OpenRight>;

export type RightKey = keyof typeof RIGHTS;
export const RIGHT_KEYS = Object.keys(RIGHTS) as RightKey[];

export const isRightKey = (raw: string): raw is RightKey => Object.prototype.hasOwnProperty.call(RIGHTS, raw);

/** Drawn on the page so the list is WHOLE, with no select: his own standing answers, and rows a later stage opens. */
export const LOCKED_RIGHTS = {
  ask_owner: { position: 'ozi', group: 'acts', lock: 'fixed' },
  holding_line: { position: 'ozi', group: 'words', lock: 'fixed' },
  big_cargo_signal: { position: 'ozi', group: 'acts', lock: 'fixed' },
  complaint_reply: { position: 'sorab', group: 'person', lock: 'later' },
  relay_person_figure: { position: 'sorab', group: 'person', lock: 'fixed' },
  tell_avia_address: { position: 'odam', group: 'facts', lock: 'fixed' },
  tell_other_city_price: { position: 'odam', group: 'money', lock: 'fixed' },
  tell_rail_price: { position: 'odam', group: 'money', lock: 'fixed' },
  /** A truck priced from Horgos: the gate's `west_price` keeps every one for a person's press. */
  tell_west_price: { position: 'sorab', group: 'money', lock: 'later' },
  /** Never the AI's own words: a colleague types it and stage 3a carries it letter for letter (`relay_answer`). */
  tell_card_number: { position: 'odam', group: 'money', lock: 'fixed' },
  first_message: { position: 'odam', group: 'acts', lock: 'later' },
} as const satisfies Record<string, LockedRight>;

export type LockedKey = keyof typeof LOCKED_RIGHTS;

/** Every action a reply performs — never empty: a reply that performs nothing else is `talk`. */
export function rightsOf(facts: RightFacts): RightKey[] {
  return RIGHT_KEYS.filter((k) => (RIGHTS[k] as OpenRight).performs(facts));
}

export interface RightUse {
  /** `relay_answer` is an entry of the act registry (acts.ts), not of `RIGHTS`: a reply that carries a colleague's answer uses it. */
  action: RightKey | 'relay_answer';
  position: ActPosition;
}

/** What the gate judges and the ledger records: each action this reply performs, at the position it stands on. */
export function rightUsesOf(facts: RightFacts, stored: ReadonlyMap<RightKey, ActPosition>): RightUse[] {
  return rightsOf(facts).map((action) => ({ action, position: stored.get(action) ?? RIGHTS[action].default }));
}

/** Whether a position keeps the machine's hands off — everything that is not «does it». */
export const asksFirst = (p: ActPosition): boolean => p !== 'ozi' && p !== 'nazoratda';

/**
 * The position IN FORCE, for the screen: his row (or today's default), and never better than the old box beneath it —
 * a price whose tick is off is asked, whatever the row says.
 */
export function inForce(
  key: RightKey,
  stored: ReadonlyMap<RightKey, ActPosition>,
  categories: readonly string[],
): { position: ActPosition; chosen: boolean; tickOff: boolean } {
  const spec = RIGHTS[key] as OpenRight;
  const own = stored.get(key) ?? spec.default;
  const tickOff = spec.tick !== undefined && !categories.includes(spec.tick);
  return { position: tickOff && !asksFirst(own) ? 'sorab' : own, chosen: stored.has(key), tickOff };
}

/** The rights on one old box: opening one must not open the other by itself. */
export const siblingsOf = (key: RightKey): RightKey[] => {
  const tick = (RIGHTS[key] as OpenRight).tick;
  return tick === undefined ? [] : RIGHT_KEYS.filter((k) => k !== key && (RIGHTS[k] as OpenRight).tick === tick);
};
