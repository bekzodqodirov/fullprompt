import { inArray } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentReadings } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { agentSensesReady } from './config';
import { readingCardLine, type ReadingResult } from './read-file';
import { readReasonWords } from './read-reasons';

/**
 * «👁 packing list · 3 qator · …» under the file it was read from (stage 2a), on every screen that draws a bubble.
 *
 * Derived at render, never written onto the message, and never shown to the customer. One statement per surface over
 * the rows that surface already drew — `web-thread.ts`' shape — and a failure draws the thread without the lines.
 */

export interface ReadingLine {
  attachmentId: string;
  text: string;
  /** Offered to the account's own holder and to whoever runs the agent, once per reading. */
  mayMark: boolean;
  marked: boolean;
}

interface FiledMessage {
  id: string;
  photos?: readonly { id: string }[];
  audios?: readonly { id: string }[];
  files?: readonly { id: string }[];
}

/** Nothing was looked at because reading is switched off: that is the switch's news, not the file's. */
const SILENT_REASONS: ReadonlySet<string> = new Set(['eyes_off', 'ears_off']);

const attachmentsOf = (m: FiledMessage) => [...(m.photos ?? []), ...(m.audios ?? []), ...(m.files ?? [])].map((a) => a.id);

/** One reading as the staff read it; null = nothing worth a line. */
export function readingLineText(row: { status: string; reason: string | null; result: unknown }): string | null {
  if (row.reason && SILENT_REASONS.has(row.reason)) return null;
  if (row.status === 'queued' || row.status === 'reading') return '👁 AI o‘qiyapti…';
  if (row.status === 'done') return row.result ? `👁 ${readingCardLine(row.result as ReadingResult)}` : null;
  return `👁 o‘qilmadi — ${readReasonWords(row.reason)}`;
}

/** Message id → its files' lines. `marker` null = a surface with no «Noto‘g‘ri o‘qidi» (the dock, the card panel). */
export async function readingLinesFor(
  messages: readonly FiledMessage[],
  marker: { id: string; all: boolean } | null = null,
): Promise<Map<string, ReadingLine[]>> {
  const ids = [...new Set(messages.flatMap(attachmentsOf))];
  if (ids.length === 0) return new Map();
  try {
    if (!(await agentSensesReady())) return new Map();
    const rows = await db
      .select({
        attachmentId: agentReadings.attachmentId,
        managerUserId: agentReadings.managerUserId,
        status: agentReadings.status,
        reason: agentReadings.reason,
        result: agentReadings.result,
        feedback: agentReadings.feedback,
      })
      .from(agentReadings)
      .where(inArray(agentReadings.attachmentId, ids));
    const lines = new Map<string, ReadingLine>();
    for (const row of rows) {
      const text = readingLineText(row);
      if (!text) continue;
      const marked = row.feedback !== null;
      lines.set(row.attachmentId, {
        attachmentId: row.attachmentId,
        text,
        marked,
        mayMark: !marked && row.status === 'done' && marker !== null && (marker.all || marker.id === row.managerUserId),
      });
    }
    const out = new Map<string, ReadingLine[]>();
    for (const m of messages) {
      const own = attachmentsOf(m).flatMap((id) => lines.get(id) ?? []);
      if (own.length > 0) out.set(m.id, own);
    }
    return out;
  } catch (err) {
    logger.warn({ err }, '[agent-read] reading lines not read');
    return new Map();
  }
}
