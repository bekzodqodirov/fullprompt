/** The turn as the page prints it: the sentence is `savollar/words.ts`'s (names, the days), the colour is here. */
export interface TurnFace {
  text: string;
  tone: 'good' | 'warn' | 'bad';
}

const TONE: Record<TurnFace['tone'], string> = {
  good: 'bg-good/10 text-good',
  warn: 'bg-warn/10 text-warn',
  bad: 'bg-bad/10 text-bad',
};

/**
 * «✅ Tayyor», or one line per person who still owes something (0180, 0181) —
 * right under the summary on every screen, and a tap goes to what is owed.
 */
export function TurnLines({ turns }: { turns: TurnFace[] }) {
  return (
    <a href="#savollar" className="block space-y-1.5 text-sm" data-testid="receipt-turn">
      {turns.map((turn) => (
        <span key={turn.text} className={`block rounded-lg px-3 py-2 font-semibold [overflow-wrap:anywhere] ${TONE[turn.tone]}`}>
          {turn.text}
        </span>
      ))}
    </a>
  );
}
