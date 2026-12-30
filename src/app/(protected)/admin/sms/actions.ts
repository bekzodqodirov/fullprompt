'use server';

import { revalidatePath } from 'next/cache';
import { requestMeta } from '@/modules/platform/auth/session';
import { logger } from '@/modules/platform/logger';
import { authorize } from '@/modules/platform/rbac/authorize';
import { saveSmsConfig, sendTestSms, type HandOutcome, type SaveSmsRefusal } from '@/modules/wms/client-sms/service';

/** «Mijozlarga SMS» (0178): the settings admin's, asked by each action as by the page. */
export async function saveSmsAction(input: { on: boolean; text: string }): Promise<{ error: SaveSmsRefusal | 'failed' | null }> {
  const actor = await authorize('admin.settings.manage');
  const text = String(input?.text ?? '').replace(/\s+/gu, ' ').trim() || null;
  try {
    const error = await saveSmsConfig({ on: input?.on === true, text }, { actorId: actor.id, ...(await requestMeta()) });
    revalidatePath('/admin/sms');
    return { error };
  } catch (err) {
    logger.error({ err }, '[client-sms] settings not saved');
    return { error: 'failed' };
  }
}

export async function testSmsAction(input: { phone: string }): Promise<{ outcome: HandOutcome }> {
  const actor = await authorize('admin.settings.manage');
  try {
    const outcome = await sendTestSms(String(input?.phone ?? ''), actor.id);
    revalidatePath('/admin/sms');
    return { outcome };
  } catch (err) {
    logger.error({ err }, '[client-sms] test failed');
    return { outcome: 'unknown' };
  }
}
