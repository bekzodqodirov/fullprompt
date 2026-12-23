'use server';

import { revalidatePath } from 'next/cache';
import { writeAudit } from '@/modules/platform/audit/service';
import { requestMeta } from '@/modules/platform/auth/session';
import { mayGovernBackup, setBackupTarget } from '@/modules/platform/backup/telegram';
import { db } from '@/modules/platform/db/client';
import { sendBackupNow } from '@/modules/platform/jobs/backup';
import { logger } from '@/modules/platform/logger';
import { getActor } from '@/modules/platform/rbac/authorize';
import { SETTINGS_AUDIT_ID } from '@/modules/platform/settings/service';

export type BackupPressResult = { ok: true } | { ok: false; error: 'forbidden' | 'not_candidate' | 'failed' };

/** «Kimga» — who is handed the company's database every evening. The super admin's to say. */
export async function chooseBackupPersonAction(value: string): Promise<BackupPressResult> {
  const actor = await getActor();
  if (!actor || !mayGovernBackup(actor)) return { ok: false, error: 'forbidden' };
  try {
    const result = await setBackupTarget(actor, String(value), { actorId: actor.id, ...(await requestMeta()) });
    if (result !== 'ok') return { ok: false, error: result };
  } catch (err) {
    logger.error({ err }, '[backup] the recipient was not saved');
    return { ok: false, error: 'failed' };
  }
  revalidatePath('/admin');
  revalidatePath('/');
  return { ok: true };
}

/**
 * «Hozir yuborish». Queued and not awaited: the file may be hundreds of
 * megabytes. Audited, because a press of it exports the whole company.
 */
export async function sendBackupNowAction(): Promise<BackupPressResult> {
  const actor = await getActor();
  if (!actor || !mayGovernBackup(actor)) return { ok: false, error: 'forbidden' };
  try {
    await sendBackupNow();
    await writeAudit(db, { actorId: actor.id, ...(await requestMeta()) }, {
      entityType: 'settings',
      entityId: SETTINGS_AUDIT_ID,
      action: 'export',
      after: { backup_telegram_to: 'hozir yuborish' },
    });
  } catch (err) {
    logger.error({ err }, '[backup] the press was not queued');
    return { ok: false, error: 'failed' };
  }
  return { ok: true };
}
