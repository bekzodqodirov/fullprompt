import type { AgentContext, ChatMessage, ChatReading } from './context';
import { papersIn } from './context';
import type { AgentLocale } from './locale';
import { unheard } from './read-file';
import { READ_LIMITS } from './read-limits';
import { readbackBlock, sheetMd5, sheetOf, type ReadSheet } from './read-sheet';
import { ensureReadings, eyesOn } from './read-store';
import type { TurnPart } from './turn';

/**
 * What an inbound run does with the customer's files (stage 2a, docs/ai-toliq/qurish/STAGE-2.md §4.3-§4.4): sees that
 * each is being read, waits a little, and says back what was read until the customer types «ha». The reader itself is a
 * job of its own (read-job.ts): a paper may take two minutes and a reply may not.
 */

/** Every kept file of the burst has a reading or a job for one. True when a new one was made — the context is then read again. */
export async function askForReadings(ctx: AgentContext): Promise<boolean> {
  if (ctx.readings == null || !(await eyesOn())) return false;
  const have = new Set(ctx.readings.map((r) => r.attachmentId));
  const files = ctx.burst.flatMap((m) => m.files ?? []);
  if (files.every((f) => have.has(f.attachmentId))) return false;
  await ensureReadings(ctx, files);
  return true;
}

const inBurst = (ctx: AgentContext): ChatReading[] => {
  const refs = new Set(ctx.burst.map((m) => m.ref));
  return (ctx.readings ?? []).filter((r) => refs.has(r.messageRef));
};

/** The burst's files still being read, and whether the run has waited for them as long as it may. */
export function stillReading(ctx: AgentContext, now: Date): { ids: string[]; waited: boolean } {
  const open = inBurst(ctx).filter((r) => r.status === 'queued' || r.status === 'reading');
  const oldest = Math.min(...open.map((r) => r.createdAt.getTime()));
  return { ids: open.map((r) => r.attachmentId), waited: open.length > 0 && now.getTime() - oldest >= READ_LIMITS.waitCapMs };
}

/**
 * Did the AI read this file as something it may answer about? A payment receipt is a person's, whatever was read of it —
 * and a video of somebody talking that stayed `talking` was not heard (hear.ts makes it `speech`).
 */
export const answerable = (r: ChatReading): boolean =>
  r.status === 'done' && r.result !== null && r.result.paper !== 'payment_receipt' && r.result.paper !== 'talking';

/** A line's medium as the reply must treat it: a video of somebody talking is a voice message with a face. */
export function mediumOf(ctx: Pick<AgentContext, 'readings'>, m: Pick<ChatMessage, 'ref' | 'media'>): ChatMessage['media'] {
  const talks = m.media === 'video' && (ctx.readings ?? []).some((r) => r.messageRef === m.ref && r.result?.paper === 'talking');
  return talks ? 'voice' : m.media;
}

/** The burst's videos whose sound was not heard: read by their pictures, and what was said is still a person's. */
export function unheardVideos(ctx: AgentContext): ChatReading[] {
  return inBurst(ctx).filter((r) => r.status === 'done' && unheard(r.result));
}

/** Is this line's every file read (`BurstMessage.read`)? */
export function lineRead(ctx: Pick<AgentContext, 'readings'>, m: Pick<ChatMessage, 'ref' | 'files'>): boolean {
  if (!m.files || m.files.length === 0) return false;
  const of = (ctx.readings ?? []).filter((r) => r.messageRef === m.ref);
  return of.length === m.files.length && of.every(answerable);
}

/** The burst's files a person has to look at: not opened, not read, or a receipt. */
export function forPerson(ctx: AgentContext): ChatReading[] {
  return inBurst(ctx).filter((r) => r.status === 'failed' || r.status === 'skipped' || (r.status === 'done' && !answerable(r)));
}

/**
 * The «O‘qiganim» block a reply carries now: the figures read and not answered yet, shown at most twice. Null when
 * there is nothing to confirm, or no approved wording in the reply's language.
 */
export function readbackFor(ctx: AgentContext, locale: AgentLocale): { part: TurnPart; sheet: ReadSheet; md5: string } | null {
  const sheet = sheetOf(papersIn(ctx, 'unconfirmed'));
  if (!sheet) return null;
  const md5 = sheetMd5(sheet);
  if ((ctx.readbacks ?? []).filter((b) => b.sheetMd5 === md5).length >= READ_LIMITS.asksPerSheet) return null;
  const body = readbackBlock(sheet, locale);
  return body ? { part: { kind: 'block', body, blockRef: { readback: md5 } }, sheet, md5 } : null;
}
