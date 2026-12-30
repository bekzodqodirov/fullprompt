import { eq } from 'drizzle-orm';
import { aiConfigured, type ModelTokens } from '../../platform/ai/model';
import { db } from '../../platform/db/client';
import { agentReadings } from '../../platform/db/schema';
import { readWithin } from '../../platform/files/read-within';
import { getStorage } from '../../platform/files/storage';
import { unsafeFile } from '../../platform/files/unsafe';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { getSetting } from '../../platform/settings/service';
import { prepareFile, xlsxCellBytes, XLSX_ALL_BUT_MEDIA, XLSX_CELL_XML_MAX, type FileRefusal } from '../receipts/tarkib-file';
import { JOB_AGENT_EVENT, type AgentReadingEvent, type AgentReadJob } from './queues';
import { earsOn, hear, heardResult, type HearDeps } from './hear';
import { readPaper, worthEscalating, type EyesFile, type EyesResult, type EyesTier } from './read-ai';
import { readTable, type ReadingResult } from './read-file';
import { READ_LIMITS } from './read-limits';
import {
  attachmentRow,
  claimReading,
  eyesOn,
  markEscalated,
  planOf,
  reapStalledReadings,
  readingsOf,
  settleReading,
  wakePending,
} from './read-store';
import type { ReadReason } from './read-reasons';

/**
 * One file read (stage 2a, docs/ai-toliq/qurish/STAGE-2.md §4.1), door by door, the cheap ones first: the switch, the
 * name and size from the row, the bytes, what the bytes ARE (a renamed program stops here), an exact table read with no
 * model, the day's count, the model — and one second look by the heavy tier when the first was unsure. Never throws,
 * never inside a transaction: the bytes and the model are network.
 */
export interface ReadDeps extends HearDeps {
  load?: (storageKey: string) => Promise<Buffer>;
  readPaper?: (file: EyesFile, opts: { tier: EyesTier }) => Promise<EyesResult>;
  wake?: (event: AgentReadingEvent) => Promise<void>;
}

const REFUSAL: Record<FileRefusal, ReadReason> = {
  read_unsupported: 'unsupported',
  read_too_large: 'too_large',
  read_broken: 'broken',
  read_old_format: 'unsupported',
  read_encrypted: 'broken',
  read_empty: 'empty',
};

type End =
  | { status: 'done'; reader: 'table' | 'speech' | EyesTier; result: ReadingResult; usage: ModelTokens[]; heardSec?: number }
  | { status: 'failed' | 'skipped'; reason: ReadReason; reader?: 'speech' | EyesTier; usage: ModelTokens[]; heardSec?: number };

async function readOne(attachmentId: string, secondLook: boolean, deps: ReadDeps): Promise<End> {
  const skip = (reason: ReadReason): End => ({ status: 'skipped', reason, usage: [] });
  if (!(await eyesOn())) return skip('eyes_off');
  const row = await attachmentRow(attachmentId);
  if (!row || (row.entityType !== 'tg_message' && row.entityType !== 'mail_message')) return skip('storage');
  const ears = await earsOn();
  const plan = planOf(row, ears);
  if (plan.skip) return skip(plan.skip);
  if (plan.kind !== 'sheet' && plan.kind !== 'pdf' && plan.kind !== 'image' && plan.kind !== 'video' && plan.kind !== 'voice') return skip('unsupported');
  let body: Buffer;
  try {
    body = await readWithin((deps.load ?? ((key) => getStorage().get(key)))(row.storageKey), READ_LIMITS.storageMs);
  } catch (err) {
    logger.warn({ err, attachmentId }, '[agent-read] the file is not in storage');
    return { status: 'failed', reason: 'storage', usage: [] };
  }
  const unsafe = unsafeFile({ fileName: row.fileName, contentType: row.contentType, body });
  if (unsafe) return skip(unsafe);
  // A stranger's workbook is weighed UNPACKED before any reader opens it: a few kilobytes of zip can hold a gigabyte of
  // cells, and the process that would unpack them serves every screen.
  if (plan.kind === 'sheet' && (xlsxCellBytes(body, XLSX_ALL_BUT_MEDIA) ?? 0) > XLSX_CELL_XML_MAX) {
    return { status: 'failed', reason: 'too_large', usage: [] };
  }
  if (plan.kind === 'sheet' && !secondLook) {
    const exact = await readTable(body, row.contentType);
    if (exact) return { status: 'done', reader: 'table', result: exact, usage: [] };
  }
  const read = deps.readPaper ?? readPaper;
  if (plan.kind === 'voice') {
    const { soundOf } = await import('./video');
    const sound = await soundOf(body);
    if (!sound.ok) return { status: 'failed', reason: sound.reason, reader: 'speech', usage: [] };
    if (!sound.sound) return { status: 'failed', reason: 'silent', reader: 'speech', usage: [] };
    const said = await hear(attachmentId, body, sound.seconds, read, deps);
    if (!said.ok) return { status: 'failed', reason: said.reason, reader: 'speech', usage: [], heardSec: said.seconds };
    return { status: 'done', reader: 'speech', result: heardResult(said, null), usage: said.usage, heardSec: said.seconds };
  }
  let file: EyesFile;
  let audio: Buffer | null = null;
  if (plan.kind === 'video') {
    // Before the film is cut, not after: ffmpeg's work for a file nobody will look at is the one server's.
    if (!deps.readPaper && !aiConfigured()) return skip('ai_off');
    const { videoStills } = await import('./video');
    const cut = await videoStills(body, ears ? { audioMaxSec: READ_LIMITS.voiceMaxSec } : {});
    if (!cut.ok) return { status: 'failed', reason: cut.reason, usage: [] };
    file = { kind: 'video', frames: cut.video.frames, seconds: cut.video.seconds, sound: cut.video.sound };
    audio = cut.video.audio;
  } else {
    const prepared = await prepareFile(plan.kind, body, row);
    if (!prepared.ok) return { status: 'failed', reason: REFUSAL[prepared.error], usage: [] };
    file = prepared.file;
  }
  if (!deps.readPaper && !aiConfigured()) return skip('ai_off');

  const first: EyesTier = secondLook || (await getSetting('agent_read_first_tier')) === 'heavy' ? 'heavy' : 'fast';
  const claim = await claimReading(attachmentId, first, deps.now?.() ?? new Date());
  if (claim !== 'ok') return skip('limit');
  let out = await read(file, { tier: first });
  let reader = first;
  const usage = out.usage ? [out.usage] : [];
  if (first === 'fast' && worthEscalating(out) && (await claimReading(attachmentId, 'heavy', deps.now?.() ?? new Date())) === 'ok') {
    await markEscalated(attachmentId);
    const again = await read(file, { tier: 'heavy' });
    if (again.usage) usage.push(again.usage);
    // A second look that failed takes nothing from the first.
    if (again.ok || !out.ok) {
      out = again;
      reader = 'heavy';
    }
  }
  if (audio && file.kind === 'video' && file.seconds !== null) {
    const said = await hear(attachmentId, audio, file.seconds, read, deps);
    if (said.ok) {
      return { status: 'done', reader, result: heardResult(said, out.ok ? out.result : null), usage: [...usage, ...said.usage], heardSec: said.seconds };
    }
    // A sound with no speech on it is a warehouse's noise: nothing was missed.
    if (said.reason === 'silent' && out.ok && out.result.video) out.result.video.sound = false;
    if (out.ok) return { status: 'done', reader, result: out.result, usage, heardSec: said.seconds };
  }
  return out.ok ? { status: 'done', reader, result: out.result, usage } : { status: 'failed', reason: out.code, reader, usage };
}

export async function handleRead(job: AgentReadJob, deps: ReadDeps = {}): Promise<{ status: string; reason?: string; reader?: string }> {
  const started = Date.now();
  const view = (await readingsOf([job.attachmentId])).get(job.attachmentId);
  if (!view || view.status !== 'queued') return { status: 'gone' };
  let end: End;
  try {
    end = await readOne(job.attachmentId, view.escalated, deps);
  } catch (err) {
    logger.error({ err, attachmentId: job.attachmentId }, '[agent-read] failed');
    end = { status: 'failed', reason: 'broken', usage: [] };
  }
  const anchor = await settleReading(job.attachmentId, end);
  logger.info(
    {
      attachmentId: job.attachmentId,
      kind: view.kind,
      status: end.status,
      ...(end.status === 'done' ? { reader: end.reader, paper: end.result.paper, rows: end.result.rows.length } : { reason: end.reason }),
      ms: Date.now() - started,
    },
    '[agent-read] reading',
  );
  if (anchor !== null) await wakeFor(job.attachmentId, anchor, deps);
  return end.status === 'done' ? { status: 'done', reader: end.reader } : { status: end.status, reason: end.reason };
}

/** The line that waited is asked again once NONE of its files is still being read. */
async function wakeFor(attachmentId: string, anchor: bigint, deps: ReadDeps): Promise<void> {
  const [chat] = await db
    .select({ managerUserId: agentReadings.managerUserId, peerId: agentReadings.peerId })
    .from(agentReadings)
    .where(eq(agentReadings.attachmentId, attachmentId));
  if (!chat || (await wakePending(chat.managerUserId, chat.peerId, anchor))) return;
  await sendWake({ ...chat, anchor }, deps);
}

async function sendWake(w: { managerUserId: string; peerId: bigint; anchor: bigint }, deps: ReadDeps): Promise<void> {
  const event: AgentReadingEvent = { kind: 'reading', managerUserId: w.managerUserId, peerId: String(w.peerId), anchorTgMessageId: String(w.anchor) };
  if (deps.wake) return deps.wake(event);
  await enqueue(JOB_AGENT_EVENT, event, { retryLimit: 0 });
}

/** The sweep's net: a reading whose process died is failed in words, and the customer it kept waiting is answered. */
export async function sweepReadings(now: Date, deps: ReadDeps = {}): Promise<number> {
  const waiting = await reapStalledReadings(now);
  const seen = new Set<string>();
  for (const w of waiting) {
    const key = `${w.managerUserId}:${w.peerId}:${w.anchor}`;
    if (seen.has(key) || (await wakePending(w.managerUserId, w.peerId, w.anchor))) continue;
    seen.add(key);
    await sendWake(w, deps);
  }
  return waiting.length;
}
