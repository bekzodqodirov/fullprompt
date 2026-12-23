'use server';

import { revalidatePath } from 'next/cache';
import { isServerBehind } from '../../platform/db/errors';
import { getActor, type Actor } from '../../platform/rbac/authorize';
import { requestMeta } from '../../platform/auth/session';
import { logger } from '../../platform/logger';
import { storeCaseAnswer, type CaseAnswerRefusal } from './case-answer';
import { releaseCase } from './case-route-job';

export type MyQuestionResult = { ok: true } | { ok: false; error: CaseAnswerRefusal | 'unknown'; read?: string };

const PAGE = '/ai-savollar';

/**
 * ✍️ and «↪️ Meniki emas» from `/ai-savollar` — the bot's own two functions. The door is theirs: an open place on THIS
 * question or the pair, asked of the database for the person signed in; the page adds nothing and may add nothing.
 */
export async function myQuestionAnswerAction(caseId: string, text: string): Promise<MyQuestionResult> {
  return guarded(async (actor, ctx) => {
    if (typeof caseId !== 'string' || typeof text !== 'string') return { ok: false, error: 'not_found' };
    const r = await storeCaseAnswer(actor, caseId, text, null, ctx);
    // A question that is gone is not redrawn under his typed words: the refusal is said beside them first.
    if (!r.ok) return { ok: false, error: r.code, ...(r.read ? { read: r.read } : r.contact ? { read: r.contact.read } : {}) };
    revalidatePath(PAGE);
    return { ok: true };
  });
}

export async function myQuestionReleaseAction(caseId: string): Promise<MyQuestionResult> {
  return guarded(async (actor) => {
    if (typeof caseId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(caseId)) return { ok: false, error: 'not_found' };
    const released = await releaseCase(caseId.toLowerCase(), actor.id);
    revalidatePath(PAGE);
    return released ? { ok: true } : { ok: false, error: 'not_live' };
  });
}

async function guarded(
  work: (actor: Actor, ctx: { actorId: string } & Awaited<ReturnType<typeof requestMeta>>) => Promise<MyQuestionResult>,
): Promise<MyQuestionResult> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'not_found' };
  try {
    return await work(actor, { actorId: actor.id, ...(await requestMeta()) });
  } catch (err) {
    if (isServerBehind(err)) return { ok: false, error: 'not_ready' };
    logger.error({ err }, '[agent] /ai-savollar press failed');
    return { ok: false, error: 'unknown' };
  }
}
