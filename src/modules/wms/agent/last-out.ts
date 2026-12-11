/**
 * «A holding line is not an answer» — the ONE home (stage 1b P2, `docs/ai-toliq/qurish/STAGE-1B-1C.md` §4.2).
 *
 * A holding line («Savolingizni aniqlashtiryapman — javobini shu yerga yozaman», holding.ts) is a message of ours that
 * says the answer is still COMING. Every reader that asks «what did we last answer» must step over it, or the run that
 * finally answers finds an empty burst: the customer's question stood BEFORE the holding line, so «his lines since our
 * last out» would be nothing — no customer line on the card, no language for `localeToRemember`, nothing for the
 * policy to source a figure from. So: the burst runs from our last ANSWER (`burstSince`), «did our last message ask»
 * reads our last ANSWER (`lastAnswerOut`), and the tayyor matn's «once per silence» walks over holding lines rather
 * than starting the silence at one (system-reply `toldInSilence`).
 *
 * One reader keeps the RAW last out on purpose (⭐, §4.2): the echo clause (eligibility `echo`) — an auto-responder
 * echoes a holding line within seconds exactly as it echoes an answer, and that line is what it echoes (`lastOutAny`).
 *
 * The mark: a line is a holding line when its row says so — `chatMessages` tags the thread copy of an outbox row whose
 * `part_kind` is `holding`; never by its words (a person may write the same sentence, and his line is an answer).
 * Absent = not a holding line, so a context built by hand, a test fixture or a database one migration behind reads
 * exactly as before.
 *
 * Pure, and imports nothing.
 */

/** What these readers need of a line — `ChatMessage` and system-reply's `UncopiedSend` both carry it. */
export interface OutLine {
  direction: 'in' | 'out';
  /** A system holding line of ours (an outbox row with `part_kind 'holding'`). Absent = not one. */
  holding?: boolean;
}

/** Is this line our ANSWER — one of ours, and not a holding line? */
export function isAnswerOut(line: OutLine): boolean {
  return line.direction === 'out' && line.holding !== true;
}

/** The index of our newest ANSWER in `messages` (oldest first), or -1 when we have answered nothing in them. */
export function lastAnswerIndex(messages: readonly OutLine[]): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) if (isAnswerOut(messages[i]!)) return i;
  return -1;
}

/** Our newest line that is not a holding line — what «our last answer» means to every reader of it but the echo. */
export function lastAnswerOut<M extends OutLine>(messages: readonly M[]): M | null {
  const i = lastAnswerIndex(messages);
  return i >= 0 ? messages[i]! : null;
}

/** Our newest line of any kind, a holding line included — the echo clause's, and nobody else's. */
export function lastOutAny<M extends OutLine>(messages: readonly M[]): M | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i]!.direction === 'out') return messages[i]!;
  return null;
}

/**
 * The customer's lines since our last ANSWER, oldest first — the burst a run answers. A holding line between them
 * does not end it: «I'll write the answer here» told him to wait, it answered nothing.
 */
export function burstSince<M extends OutLine>(messages: readonly M[]): M[] {
  return messages.slice(lastAnswerIndex(messages) + 1).filter((m) => m.direction === 'in');
}
