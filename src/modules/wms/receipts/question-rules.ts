import { calendarDaysBetween, tashkentDay } from '../../platform/time/tashkent';

/**
 * Whose turn a prixod is (0180, docs/PRIXOD-TARTIBI.md) — pure, and the ONE
 * home: the card, the list and the tests ask the same functions.
 *
 *   the four questions → the client's seller, or the malumotchi;
 *   the tarkib, its TNVED codes and the papers both borders ask → his VED;
 *   the tax refund → the logist;
 *   nothing left → «done»: the prixod is «Tayyor».
 */

/** Goods that need a paper before anybody knows their TNVED code. */
export const SPECIAL_KINDS = ['battery', 'liquid', 'powder', 'brand'] as const;
export type SpecialKind = (typeof SPECIAL_KINDS)[number];

export const QUESTIONS = ['goods', 'customs', 'tax', 'special'] as const;
export type Question = (typeof QUESTIONS)[number];

export interface Answers {
  /** What the client said is inside; a prixod whose every lot has a tarkib is answered without it. */
  goods: string | null;
  customs: 'ours' | 'client' | null;
  tax: 'yes' | 'no' | null;
  /** null = not asked, [] = none of them. */
  special: SpecialKind[] | null;
}

export interface WorkFacts {
  answers: Answers;
  returned: boolean;
  lots: number;
  /** Lots with no tarkib written. */
  noTarkib: number;
  /** Lots whose tarkib has a line without a TNVED code. */
  noCode: number;
  /** Papers asked and not finished (docrules/receipt.ts). */
  openPapers: number;
  /** The client clears it himself and his invoice is not on it. */
  noInvoice: boolean;
  /** It is a tax refund whose papers are not ready for the border (`trackAllows`). */
  refundWaits: boolean;
  /** The client said «xato» about what he was shown, and nobody has settled it. */
  objection: boolean;
}

/** Who owes it. */
export type Owner = 'ask' | 'ved' | 'logist';
export type Turn = Owner | 'done';
export type Step = Question | 'fix' | 'tarkib' | 'code' | 'papers' | 'invoice' | 'refund' | 'objection';
export interface Owed {
  owner: Owner;
  step: Step;
}

export function unasked(facts: Pick<WorkFacts, 'answers' | 'lots' | 'noTarkib'>): Question[] {
  const { goods, customs, tax, special } = facts.answers;
  const out: Question[] = [];
  if (goods === null && !(facts.lots > 0 && facts.noTarkib === 0)) out.push('goods');
  if (customs === null) out.push('customs');
  if (tax === null) out.push('tax');
  if (special === null) out.push('special');
  return out;
}

/**
 * Everything still owed on a prixod before it is «Tayyor», in the order it is
 * done. The VED's work waits for the answers; the refund and the client's
 * invoice wait for nobody, so more than one person can owe at once.
 */
export function owedOn(facts: WorkFacts): Owed[] {
  const questions = unasked(facts).map((step): Owed => ({ owner: 'ask', step }));
  if (facts.returned) questions.unshift({ owner: 'ask', step: 'fix' });
  const out = [...questions];
  if (questions.length === 0) {
    if (facts.noTarkib > 0) out.push({ owner: 'ved', step: 'tarkib' });
    if (facts.noCode > 0) out.push({ owner: 'ved', step: 'code' });
    if (facts.openPapers > 0) out.push({ owner: 'ved', step: 'papers' });
  }
  if (facts.noInvoice) out.push({ owner: 'ask', step: 'invoice' });
  if (facts.objection) out.push({ owner: 'logist', step: 'objection' });
  if (facts.refundWaits) out.push({ owner: 'logist', step: 'refund' });
  return out;
}

/** Whose name the prixod stands under: the first who owes. The VED before a missing invoice, which has its own line. */
export function turnOf(facts: WorkFacts): Turn {
  return owedOn(facts)[0]?.owner ?? 'done';
}

/**
 * Days past the deadline: each side has ONE day after the day its turn began
 * (the owner's «hop» to «sotuvchi 1 kun, keyin VED 1 kun»), in Tashkent days.
 * 0 = in time.
 */
export function daysLate(since: Date, now: Date): number {
  return Math.max(0, calendarDaysBetween(tashkentDay(since), tashkentDay(now)) - 1);
}

/**
 * Who asks the client: his seller — unless nobody sells to him, his seller
 * cannot sign in, or the «seller» is a super admin's account or the AI's (116
 * clients stand on the owner's own accounts; he answered that the malumotchi
 * asks those). null = the malumotchi.
 */
export function askerOf(client: { managerId: string | null; managerSells: boolean }): string | null {
  return client.managerId !== null && client.managerSells ? client.managerId : null;
}

/**
 * The VED who works a client's cargo TODAY: the one the client is tied to, or
 * — while that one is away, or has left (`team` is who may work now) — a colleague, the same one for the same client all
 * the while, so nobody's half-done prixod changes hands twice. Everybody away
 * = the tie stands: a name to ring is better than nobody.
 */
export function vedToday(tiedTo: string | null, clientId: string, team: readonly string[], away: ReadonlySet<string>): string | null {
  if (tiedTo === null || (team.includes(tiedTo) && !away.has(tiedTo))) return tiedTo;
  const here = [...team].filter((id) => !away.has(id)).sort();
  if (here.length === 0) return tiedTo;
  let sum = 0;
  for (const ch of clientId) sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  return here[sum % here.length]!;
}

/**
 * Shares clients out among a team: the busiest client first, each to whoever
 * has the least work so far (`load` = what they already hold), so three VEDs
 * end with equal prixods and not merely equal client counts.
 */
export function shareOut(
  clients: readonly { id: string; prixods: number }[],
  team: readonly string[],
  load: ReadonlyMap<string, { prixods: number; clients: number }> = new Map(),
): Map<string, string> {
  const out = new Map<string, string>();
  if (team.length === 0) return out;
  const held = new Map(team.map((id) => [id, { ...(load.get(id) ?? { prixods: 0, clients: 0 }) }]));
  const order = [...clients].sort((a, b) => b.prixods - a.prixods || (a.id < b.id ? -1 : 1));
  for (const client of order) {
    const [id, mine] = [...held].sort(
      // A client who has sent nothing weighs nothing: by prixods alone every idle client would land on one person.
      ([a, x], [b, y]) =>
        (client.prixods > 0 ? x.prixods - y.prixods : 0) || x.clients - y.clients || x.prixods - y.prixods || (a < b ? -1 : 1),
    )[0]!;
    mine.prixods += client.prixods;
    mine.clients += 1;
    out.set(client.id, id);
  }
  return out;
}
