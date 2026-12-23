import type { ChatMessage } from './context';

/**
 * «What the customer said» — the ONE home (stage 2a, docs/ai-toliq/qurish/STAGE-2.md §4.4).
 *
 * A customer who types «ha» under «Faylingizdan shunday o‘qidim: … 450 kg» has said four hundred and fifty kilos, in
 * two letters. `context.ts` puts the figures that «ha» confirmed on the message as `confirmed` — a line the CODE wrote,
 * in Uzbek Latin, digits and a closed vocabulary — and the two kinds of reader part here:
 *
 *  - a reader of FACTS (measures, sources of a figure, where the cargo starts, the road) asks `saidText`;
 *  - a reader of the customer's LANGUAGE, script or tone asks `typedText`: a Russian who typed «да» wrote Russian,
 *    whatever language the code's line is in.
 *
 * `tests/unit/agent-said-text.test.ts` classifies every read of an inbound body under `agent/`.
 */

type Said = Pick<ChatMessage, 'body'> & { confirmed?: string | null };

/** The customer's words, and the figures their «ha» confirmed. */
export function saidText(m: Said): string {
  return m.confirmed ? (m.body ? `${m.body}\n${m.confirmed}` : m.confirmed) : m.body;
}

/** The customer's own typed words alone. */
export function typedText(m: Said): string {
  return m.body;
}
