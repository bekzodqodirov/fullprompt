'use server';

import { revalidatePath } from 'next/cache';
import { eq } from 'drizzle-orm';
import { getActor } from '../../platform/rbac/authorize';
import { db } from '../../platform/db/client';
import { agentReadings } from '../../platform/db/schema';
import { isUuidShaped } from '../../platform/audit/fields';
import { logger } from '../../platform/logger';
import { agentSensesReady, mayRunAgent, readAgentConfig } from './config';
import { markReadingBad } from './read-store';

/**
 * «Noto‘g‘ri o‘qidi» under a file: the row is found by the id and the presser judged against ITS account — the button's
 * own rule asked again, because the id arrived from a browser.
 */
export async function markReadingBadAction(attachmentId: string): Promise<{ ok: boolean }> {
  try {
    const actor = await getActor();
    if (!actor || typeof attachmentId !== 'string' || !isUuidShaped(attachmentId) || !(await agentSensesReady())) return { ok: false };
    const [row] = await db
      .select({ managerUserId: agentReadings.managerUserId, status: agentReadings.status })
      .from(agentReadings)
      .where(eq(agentReadings.attachmentId, attachmentId));
    if (!row || row.status !== 'done') return { ok: false };
    if (row.managerUserId !== actor.id && !mayRunAgent(actor, await readAgentConfig())) return { ok: false };
    const ok = await markReadingBad(attachmentId, actor.id);
    revalidatePath('/suhbatlar', 'layout');
    return { ok };
  } catch (err) {
    logger.error({ err, attachmentId }, '[agent-read] mark failed');
    return { ok: false };
  }
}
