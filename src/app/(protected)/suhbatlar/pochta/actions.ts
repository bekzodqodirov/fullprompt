'use server';

import { revalidatePath } from 'next/cache';
import { requestMeta } from '@/modules/platform/auth/session';
import { logger } from '@/modules/platform/logger';
import { getActor } from '@/modules/platform/rbac/authorize';
import { MAIL_PAGE, saveMailConfig, type SaveMailRefusal } from '@/modules/wms/agent-mail/config';
import { askRedraft, pressSend, rejectDraft, sendOwn, type PressOutcome, type RedraftOutcome } from '@/modules/wms/agent-mail/decide';
import { hitWords } from '@/modules/wms/agent/card';
import { mayRunAgent, readAgentConfig } from '@/modules/wms/agent/config';

/** «Pochta» (0179). Who may press is asked by the services themselves; the switch is the AI page's own door. */
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/u.test(v);

export async function saveMailAction(input: { on: boolean; auto: boolean; signature: string }): Promise<{ error: SaveMailRefusal | 'forbidden' | 'failed' | null }> {
  const actor = await getActor();
  if (!actor || !mayRunAgent(actor, await readAgentConfig())) return { error: 'forbidden' };
  try {
    const error = await saveMailConfig(
      { on: input?.on === true, auto: input?.auto === true, signature: String(input?.signature ?? '').trim() },
      { actorId: actor.id, ...(await requestMeta()) },
    );
    revalidatePath(MAIL_PAGE);
    return { error };
  } catch (err) {
    logger.error({ err }, '[mail] settings not saved');
    return { error: 'failed' };
  }
}

export async function sendMailAction(input: { threadId: string; draftId: string | null; body: string }): Promise<{ outcome: PressOutcome | 'failed'; why: string | null }> {
  const actor = await getActor();
  if (!actor || !isId(input?.threadId)) return { outcome: 'forbidden', why: null };
  const ctx = { actorId: actor.id, ...(await requestMeta()) };
  const body = String(input.body ?? '');
  try {
    const p = isId(input.draftId) ? await pressSend({ draftId: input.draftId, actor, body }, ctx) : await sendOwn({ threadId: input.threadId, actor, body }, ctx);
    revalidatePath(`${MAIL_PAGE}/${input.threadId}`);
    return { outcome: p.outcome, why: p.hits?.length ? p.hits.map(hitWords).join('; ') : null };
  } catch (err) {
    logger.error({ err }, '[mail] send failed');
    return { outcome: 'failed', why: null };
  }
}

export async function rejectMailAction(input: { threadId: string; draftId: string }): Promise<{ outcome: 'done' | 'forbidden' | 'gone' | 'failed' }> {
  const actor = await getActor();
  if (!actor || !isId(input?.draftId)) return { outcome: 'forbidden' };
  try {
    const outcome = await rejectDraft(input.draftId, actor, { actorId: actor.id, ...(await requestMeta()) });
    revalidatePath(`${MAIL_PAGE}/${input.threadId}`);
    return { outcome };
  } catch (err) {
    logger.error({ err }, '[mail] not closed');
    return { outcome: 'failed' };
  }
}

export async function redraftMailAction(input: { threadId: string; instruction: string; confirmFiles: boolean }): Promise<{ outcome: RedraftOutcome | 'failed' }> {
  const actor = await getActor();
  if (!actor || !isId(input?.threadId)) return { outcome: 'forbidden' };
  try {
    const outcome = await askRedraft(
      { threadId: input.threadId, actor, instruction: String(input.instruction ?? ''), confirmFiles: input.confirmFiles === true },
      { actorId: actor.id, ...(await requestMeta()) },
    );
    revalidatePath(`${MAIL_PAGE}/${input.threadId}`);
    return { outcome };
  } catch (err) {
    logger.error({ err }, '[mail] redraft not queued');
    return { outcome: 'failed' };
  }
}
