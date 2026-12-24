import { MASKED_PRICE, maskMoney } from './numbers';
import type { CardSight } from './speakers';

/**
 * What a CASE may show to whoever it is routed to (stage 3a §5.7, law 4) — the one home of it: the routed card, the
 * colleague's page, the calculation's own thread and the inbox all print a case through `caseTextFor`.
 *
 * Three questions, each closed by default. OUR lines (the machine's, a colleague's) carry our prices: they are the
 * pair's to read and nobody else's. The CUSTOMER's lines are read as written by whoever reads client prices — the
 * office, and a seller about HIS OWN customer; to a seller about somebody else's, and to a calculator, every money
 * figure is masked and the rest of the line stands. The question itself is the machine's own words, which the tool
 * already refuses to let carry money (`caseQuestionRefusal`); it is masked all the same, for a case stored before.
 *
 * The pair's own 1b card (case-card.ts) keeps masking for everybody and does not come through here.
 */

/** As WHAT this person was called: one of the pair, the customer's own seller, or a colleague the topic names. */
export type CaseRole = 'pair' | 'seller' | 'colleague';

export interface CaseLine {
  text: string;
  from: 'customer' | 'us';
}

export interface CaseText {
  question: string;
  lines: readonly CaseLine[];
}

/** A colleague cannot open the chat, so the pair's «(narx — suhbatda)» would send him somewhere he may not go. */
export const MASKED_SUM = '(summa)';

/** Pure: does this reader read the customer's figures as they were written? */
export function readsCaseMoney(sight: CardSight, role: CaseRole): boolean {
  return sight === 'all' || (sight === 'own' && role === 'seller');
}

export function caseTextFor(c: CaseText, recipient: { sight: CardSight }, role: CaseRole): CaseText {
  const lines = role === 'pair' ? c.lines : c.lines.filter((l) => l.from === 'customer');
  const seen = readsCaseMoney(recipient.sight, role);
  const word = role === 'pair' ? MASKED_PRICE : MASKED_SUM;
  // A reader without the sight never gets OUR line either, masked or not: a price said in words («skidka berdik»)
  // is no figure a mask could find.
  const drawn = seen ? lines : lines.filter((l) => l.from === 'customer');
  const mask = (t: string) => (seen ? t : maskMoney(t, word));
  return { question: mask(c.question), lines: drawn.map((l) => ({ ...l, text: mask(l.text) })) };
}
