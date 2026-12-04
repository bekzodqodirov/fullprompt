/**
 * Which deal «🧮 Hisoblatishga yuborish» sends a prixod's job on (0153,
 * docs/TAX-REFUND-BITIMSIZ.md §J9; his 13a: «no open deal → a new deal opens by
 * itself; open deals → the seller picks one or «yangi bitim»»).
 *
 * ONE pure ranking, asked by the send page when it draws the choice and by the
 * action when it re-derives it — so the page can never offer a deal the press
 * refuses, and a press can never use a deal the page did not offer. No
 * imports: the client form reads the same answer (#513).
 *
 * The rules, each a way a press used to go wrong in design:
 *  - a deal whose calculation is DONE or RUNNING (`ok` / `in_calc`) is never
 *    offered for a NEW job — a second VED job for one cargo is the duplicate
 *    his rota pays for. It is offered as «🔗 Faqat biriktirish»: the prixod
 *    goes onto it and no request is opened;
 *  - an empty SHELL (open, no price, no lines, no other prixod, no request —
 *    the deal round 111 opens with every client code) is THE deal to use:
 *    when every open deal is a shell, the newest is taken without asking
 *    (13a — «no open deal» in all but name); beside real deals it is
 *    preselected; and «Yangi bitim» is not offered beside an untouched shell,
 *    so the press never mints a second empty deal next to the first;
 *  - the prixod's OWN deal, when it stands on one, is fixed: closed →
 *    `deal_not_open`, its job running → `already_in_calc`, priced by a
 *    calculation → `deal_has_calc`.
 *
 * `deals` are the client's OPEN deals the presser may use (the door, asked per
 * target by the caller — `mayHisoblatish`); `mayNew` is the door with no
 * target (a new deal).
 */

export type HisobDealState = 'shell' | 'no_calc' | 'in_calc' | 'ok';

export interface HisobDealIn {
  id: string;
  state: HisobDealState;
  /** ISO — the newest shell is the one taken. */
  createdAt: string;
}

export interface HisobOwnDeal {
  id: string;
  open: boolean;
  /** The prixod's own state on it (`calcStatesFor`): never `no_deal` here. */
  state: 'no_calc' | 'in_calc' | 'ok';
}

export type HisobChoiceRefusal =
  | 'deal_not_open'
  | 'deal_has_calc'
  | 'already_in_calc'
  | 'not_your_cargo'
  | 'calc_elsewhere';

/**
 * The prixod's own deal as the ranking reads it, from the sentence's state
 * (`calcStatesFor`) — ONE mapping for the page, the press and the tests: a
 * `closed` own deal is refused by `open` before its state is read, and
 * `no_deal` cannot reach here with an own deal.
 */
export function hisobOwnIn(
  own: { id: string; open: boolean } | null,
  state: 'no_deal' | 'closed' | 'in_calc' | 'ok' | 'no_calc' | null | undefined,
): HisobOwnDeal | null {
  if (!own) return null;
  const read = state === 'in_calc' || state === 'ok' ? state : 'no_calc';
  return { id: own.id, open: own.open, state: read };
}

/**
 * The client's calculation standing on ANOTHER card (the sentence's
 * `elsewhere`) — a deal-less prixod is then told «🔗 shu bitimga ulang», and
 * the press opens no second job for one cargo (J0.6, §J7; the as-built review
 * found the page and the press ignoring it).
 */
export interface HisobElsewhere {
  kind: 'deal' | 'lead';
  id: string;
}

export type HisobChoice =
  | { kind: 'refused'; reason: HisobChoiceRefusal }
  /** The prixod's own deal — fixed. */
  | { kind: 'own'; dealId: string }
  /** Only shells: the newest, without asking (13a). */
  | { kind: 'auto'; dealId: string }
  /** No deal at all: a new one opens by itself (13a). */
  | { kind: 'new' }
  | {
      kind: 'choose';
      /** Deals a NEW job may go on — shells first, then the newest. */
      send: string[];
      /** Deals with a calculation of their own: «🔗 Faqat biriktirish». */
      linkOnly: string[];
      /** The shell to use, when there is one. */
      preselect: string | null;
      /** «Yangi bitim» — never beside an untouched shell. */
      allowNew: boolean;
    };

const newestFirst = (a: HisobDealIn, b: HisobDealIn) =>
  a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1;

export function hisobDealChoices(
  deals: readonly HisobDealIn[],
  own: HisobOwnDeal | null,
  opts: { mayNew: boolean; elsewhere: HisobElsewhere | null },
): HisobChoice {
  if (own) {
    if (!own.open) return { kind: 'refused', reason: 'deal_not_open' };
    if (own.state === 'in_calc') return { kind: 'refused', reason: 'already_in_calc' };
    if (own.state === 'ok') return { kind: 'refused', reason: 'deal_has_calc' };
    return { kind: 'own', dealId: own.id };
  }
  if (opts.elsewhere) {
    // A calculation already stands for this client on another card: no new
    // job — only «🔗 Faqat biriktirish» onto the deal that holds it. A lead
    // holds no prixod (wait until it is a deal), and a deal this presser may
    // not use is not his to attach to: both are no holder in `deals`.
    const elsewhereId = opts.elsewhere.id;
    const holder = deals.find((d) => d.id === elsewhereId);
    if (!holder) return { kind: 'refused', reason: 'calc_elsewhere' };
    return { kind: 'choose', send: [], linkOnly: [holder.id], preselect: null, allowNew: false };
  }
  const sorted = [...deals].sort(newestFirst);
  const shells = sorted.filter((d) => d.state === 'shell');
  const real = sorted.filter((d) => d.state === 'no_calc');
  const linkOnly = sorted.filter((d) => d.state === 'ok' || d.state === 'in_calc').map((d) => d.id);
  if (sorted.length === 0) return opts.mayNew ? { kind: 'new' } : { kind: 'refused', reason: 'not_your_cargo' };
  if (shells.length === sorted.length) return { kind: 'auto', dealId: shells[0]!.id };
  const send = [...shells, ...real].map((d) => d.id);
  const allowNew = opts.mayNew && shells.length === 0;
  if (send.length === 0 && linkOnly.length === 0 && !allowNew) return { kind: 'refused', reason: 'not_your_cargo' };
  return { kind: 'choose', send, linkOnly, preselect: shells[0]?.id ?? null, allowNew };
}

/**
 * The press's own sentence asked AGAIN under the client's lock, inside the
 * job's transaction (`openCalcRequest`'s `sentFromRecheck`, the as-built
 * review's fixes reviewed): the prixod as it stands NOW, after this press put
 * it on `target`. `null` = the job may open. The same refusals the ranking
 * gives a fresh page, in its words:
 *  - its own deal is no longer `target` → `deal_changed`;
 *  - `target` is closed / running / priced → `deal_not_open` /
 *    `already_in_calc` / `deal_has_calc`;
 *  - a press that started with NO own deal, while the client's calculation
 *    now stands on another card → `calc_elsewhere` (the page would have
 *    offered only «🔗 Faqat biriktirish» — a colleague's job on his other
 *    prixod opened a moment ago). A prixod that stood on its own deal is
 *    ranked by that deal alone, as `hisobDealChoices` does.
 */
export function hisobRecheckRefusal(
  now: {
    state: 'no_deal' | 'closed' | 'in_calc' | 'ok' | 'no_calc';
    dealId: string | null;
    elsewhere: boolean;
  } | null,
  target: string,
  startedOwnless: boolean,
): string | null {
  if (!now || now.dealId !== target) return 'deal_changed';
  switch (now.state) {
    case 'no_deal':
      return 'deal_changed';
    case 'closed':
      return 'deal_not_open';
    case 'in_calc':
      return 'already_in_calc';
    case 'ok':
      return 'deal_has_calc';
    case 'no_calc':
      return startedOwnless && now.elsewhere ? 'calc_elsewhere' : null;
  }
}

/** What the press posts as its deal. */
export type HisobDealPick =
  | { kind: 'own' }
  | { kind: 'deal'; id: string }
  | { kind: 'link'; id: string }
  | { kind: 'new' };

/**
 * Does the posted pick stand on the choice the server derives NOW? `null` =
 * it does; otherwise the refusal to say. A deal offered for a new job that has
 * since become link-only is `deal_has_calc`; anything else the page did not
 * offer is `deal_changed`.
 */
export function hisobPickRefusal(choice: HisobChoice, pick: HisobDealPick): string | null {
  if (choice.kind === 'refused') return choice.reason;
  switch (pick.kind) {
    case 'own':
      return choice.kind === 'own' ? null : 'deal_changed';
    case 'new':
      return choice.kind === 'new' || (choice.kind === 'choose' && choice.allowNew) ? null : 'deal_changed';
    case 'deal':
      if (choice.kind === 'auto') return choice.dealId === pick.id ? null : 'deal_changed';
      if (choice.kind !== 'choose') return 'deal_changed';
      if (choice.send.includes(pick.id)) return null;
      return choice.linkOnly.includes(pick.id) ? 'deal_has_calc' : 'deal_changed';
    case 'link':
      return choice.kind === 'choose' && choice.linkOnly.includes(pick.id) ? null : 'deal_changed';
  }
}

/**
 * The deals the page drew, as ONE string the press carries back: each deal's
 * id AND its state, and the own deal's. A deal sealed, answered or opened
 * meanwhile moves the string, and the press answers `deal_changed` instead of
 * acting on a list nobody is looking at (`dealsSeen`).
 */
export function hisobDealsSeen(deals: readonly HisobDealIn[], own: HisobOwnDeal | null): string {
  const rows = deals.map((d) => `${d.id}:${d.state}`).sort();
  const head = own ? `own:${own.id}:${own.open ? 'open' : 'closed'}:${own.state}` : 'own:-';
  return [head, ...rows].join('|');
}
