import { sttConfigured, transcribe, type Transcript } from '../../platform/ai/transcribe';
import type { ModelTokens } from '../../platform/ai/model';
import { getSetting } from '../../platform/settings/service';
import { holdsNumeral } from './digits';
import type { EyesFile, EyesResult } from './read-ai';
import { flat, type ReadingResult } from './read-file';
import { READ_LIMITS } from './read-limits';
import type { ReadReason } from './read-reasons';
import { claimHearing, eyesOn } from './read-store';

/**
 * The agent's EARS (stage 2b, docs/ai-toliq/qurish/STAGE-2.md §4.6): a voice note, or the sound of a video, written
 * down and — when it holds a figure — put into the same typed rows a paper gives. What was heard is a GUESS as what was
 * read is: its figures reach a price only after the customer's TYPED «ha» (his 13 a), while the question asked in it is
 * answered like a written one.
 */

export interface HearDeps {
  now?: () => Date;
  transcribe?: (audio: Buffer) => Promise<Transcript>;
}

export type Speech =
  | { ok: true; text: string; language: string | null; facts: ReadingResult | null; usage: ModelTokens[]; seconds: number }
  | { ok: false; reason: ReadReason; seconds: number };

/** Ears on: the eyes are (one switch opens the customer's files), he left the voice tick on, and the key is in `.env`. */
export async function earsOn(): Promise<boolean> {
  return sttConfigured() && (await eyesOn()) && (await getSetting('agent_hear_voice')) === true;
}

export async function hear(
  attachmentId: string,
  audio: Buffer,
  seconds: number,
  read: (file: EyesFile, opts: { tier: 'fast' }) => Promise<EyesResult>,
  deps: HearDeps,
): Promise<Speech> {
  if (seconds > READ_LIMITS.voiceMaxSec) return { ok: false, reason: 'too_long', seconds: 0 };
  if ((await claimHearing(attachmentId, seconds, deps.now?.() ?? new Date())) !== 'ok') return { ok: false, reason: 'limit', seconds: 0 };
  const got = await (deps.transcribe ?? transcribe)(audio);
  if (!got.ok) return { ok: false, reason: got.code === 'key' ? 'ears_key' : got.code === 'timeout' ? 'ai_timeout' : 'ears_failed', seconds: 0 };
  const text = flat(got.text, READ_LIMITS.heardChars);
  if (!/\p{L}|\p{N}/u.test(text)) return { ok: false, reason: 'silent', seconds };
  // No figure, nothing to confirm: the words alone are the message, and the customer waits one call less.
  const facts = holdsNumeral(text) ? await read({ kind: 'speech', text }, { tier: 'fast' }) : null;
  return { ok: true, text, language: got.language, facts: facts?.ok ? facts.result : null, usage: facts?.usage ? [facts.usage] : [], seconds };
}

const EMPTY: ReadingResult = {
  paper: 'speech', summary: '', rows: [], totals: null, dims: [], fromPlace: null, toPlace: null, invoiceTotal: null, currency: null, notes: null,
  flags: { rowsFull: false, cut: false, totalsDiffer: false },
};

/** What was heard as a reading; `seen` — the stills of the video it was spoken in. A filmed PAPER keeps its own figures. */
export function heardResult(s: Extract<Speech, { ok: true }>, seen: ReadingResult | null): ReadingResult {
  const heard = { text: s.text, language: s.language };
  if (seen && seen.rows.length > 0) return { ...seen, heard };
  return {
    ...(s.facts ?? EMPTY),
    paper: seen?.paper === 'payment_receipt' ? 'payment_receipt' : 'speech',
    // The words are shown whole; a summary beside them is only ever of the picture.
    summary: seen && seen.paper !== 'talking' ? seen.summary : '',
    heard,
    ...(seen?.video ? { video: seen.video } : {}),
  };
}
