import { db } from '../../platform/db/client';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { isUuidShaped } from '../../platform/audit/fields';
import { AGENT_CONFIG_AUDIT_ID, mayGovernAgent } from './config';
import { designatedPeople } from './designation-reach';
import { isAgentTopic } from './designations';

/**
 * «Sinov kartasi» (stage 3a §4.6): one harmless message to one chosen person, so the road to him is proven before a
 * customer depends on it. It goes only to somebody STORED for the topic — the button is not a way to write to anybody —
 * and a person the bot cannot reach is refused in words instead of queued into silence. A type of its own, never
 * `AgentSignal`: that one names a customer's chat and asks to be pressed «Tekshirdim», and this names nobody.
 */

export type TestCardRefusal = 'forbidden' | 'test_nobody' | 'test_no_chat';

export class TestCardError extends Error {
  constructor(public readonly code: TestCardRefusal) {
    super(code);
  }
}

/** Staff cards are written in Uzbek, as every card of the AI's is; nothing in it can be mistaken for a customer. */
export const TEST_CARD_TEXT =
  '🔔 Sinov kartasi\nAI sotuvchi mijozning savolini shu yerga yuboradi. Hozir hech narsa qilish shart emas — karta sizga yetib keldi.\nOchiq savollarni /aiquti buyrug‘i ko‘rsatadi.';

export async function sendTestCard(
  actor: { id: string; roles: readonly string[] },
  topic: string,
  userId: string,
  ctx: AuditContext,
): Promise<{ name: string }> {
  if (!mayGovernAgent(actor)) throw new TestCardError('forbidden');
  if (!isAgentTopic(topic) || !isUuidShaped(userId)) throw new TestCardError('test_nobody');
  const person = (await designatedPeople()).get(topic)!.find((p) => p.id === userId);
  if (!person || person.noLogin) throw new TestCardError('test_nobody');
  if (person.noChat) throw new TestCardError('test_no_chat');
  await notifyStaffTelegram({ userIds: [person.id], type: 'AgentTestCard', text: TEST_CARD_TEXT });
  await writeAudit(db, ctx, {
    entityType: 'agent_designations',
    entityId: AGENT_CONFIG_AUDIT_ID,
    action: 'update',
    after: { testCard: topic, userId: person.id },
  });
  return { name: person.name };
}
