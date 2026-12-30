'use server';

import { revalidatePath } from 'next/cache';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { mayOpenClientCard } from '@/modules/platform/clients/card-door';
import { logger } from '@/modules/platform/logger';
import { getActor } from '@/modules/platform/rbac/authorize';
import { sendClientSmsByHand, type HandOutcome } from '@/modules/wms/client-sms/service';

/** «📱 SMS yuborish» on the client card (0178): the card's own door, the same people who copy the code by hand. */
export async function sendClientSmsAction(clientId: string): Promise<{ outcome: HandOutcome }> {
  const actor = await getActor();
  if (!actor || !mayOpenClientCard(actor)) return { outcome: 'forbidden' };
  if (!isUuidShaped(String(clientId ?? ''))) return { outcome: 'forbidden' };
  try {
    const outcome = await sendClientSmsByHand(clientId, actor.id);
    revalidatePath(`/admin/clients/${clientId}`);
    return { outcome };
  } catch (err) {
    logger.error({ err, clientId }, '[client-sms] by hand failed');
    return { outcome: 'unknown' };
  }
}
