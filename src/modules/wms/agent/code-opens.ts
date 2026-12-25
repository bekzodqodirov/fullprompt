import { eq, sql } from 'drizzle-orm';
import { isUuidShaped } from '../../platform/audit/fields';
import { db } from '../../platform/db/client';
import { agentActs, agentCodeOpens, clients, deals, tgChatRules } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { agentSeatUserId, seatUserIds } from '../../platform/settings/agent-seat';
import type { ActChat } from './acts';
import { agentClosingReady } from './config';
import { chatProof } from './context';
import type { OpenCodeResult } from './open-code';

/**
 * The register of the client codes the AI's number opened (stage 5, 0167) — the ONE writer of `agent_code_opens`'
 * births. A row is what «Bekor qilish», the idle sweep and the day's count stand on. Only a MINTED code has one: a
 * client a person ATTACHED existed before the AI and is never the AI's to close.
 */
export type CodeOpenRow = typeof agentCodeOpens.$inferSelect;
type ActRow = typeof agentActs.$inferSelect;

/** Whether the chat itself vouches for this client's number — a card shows it, and nothing here decides on it. */
async function proofFor(chat: Pick<ActChat, 'managerUserId' | 'peerId'>, clientId: string): Promise<'phone' | 'cabinet' | 'none'> {
  const [rule] = await db
    .select({ phone: tgChatRules.peerPhone })
    .from(tgChatRules)
    .where(sql`${tgChatRules.managerUserId} = ${chat.managerUserId}::uuid AND ${tgChatRules.peerId} = ${chat.peerId}`)
    .limit(1);
  const proof = await chatProof(chat.managerUserId, chat.peerId, [clientId], rule?.phone ?? null);
  return proof === 'phone' || proof === 'cabinet' ? proof : 'none';
}

/** Whose hand opened it: the customer's own «Ha» on the act (stage 5 P1) — or a person's tap. */
export async function openedHow(actId: string): Promise<{ openedBy: 'machine' | 'tap'; yesTgMessageId: bigint | null }> {
  const [row] = await db.select({ yes: sql<string | null>`${agentActs.input} #>> '{confirm,yes}'` }).from(agentActs).where(eq(agentActs.id, actId));
  return row?.yes ? { openedBy: 'machine', yesTgMessageId: BigInt(row.yes) } : { openedBy: 'tap', yesTgMessageId: null };
}

/**
 * Written right after the win, on its own statement: the code is open whatever happens here, so a failure is logged and
 * never undoes it. `ON CONFLICT DO NOTHING` — a second execution of the act, or the lost-act sweep, finds the first row.
 */
export async function recordOpen(
  chat: Pick<ActChat, 'managerUserId' | 'peerId' | 'leadId'>,
  actId: string,
  won: Pick<OpenCodeResult, 'clientId' | 'clientCode' | 'dealId' | 'minted'>,
  how: { openedBy: 'machine' | 'tap'; yesTgMessageId?: bigint | null },
): Promise<string | null> {
  if (!won.minted) return null;
  try {
    if (!(await agentClosingReady())) return null;
    const [row] = await db
      .insert(agentCodeOpens)
      .values({
        actId,
        clientId: won.clientId,
        clientCode: won.clientCode,
        leadId: chat.leadId,
        dealId: won.dealId,
        openedBy: how.openedBy,
        proof: await proofFor(chat, won.clientId),
        yesTgMessageId: how.yesTgMessageId == null ? null : Number(how.yesTgMessageId),
      })
      .onConflictDoNothing({ target: agentCodeOpens.clientId })
      .returning({ id: agentCodeOpens.id });
    return row?.id ?? null;
  } catch (err) {
    logger.error({ err, actId }, '[agent] a code opened, its register row was not written');
    return null;
  }
}

/**
 * The same row for an act the sweep found done after a crash. Whether the client was MINTED is read off its age — the
 * deal survives the crash, the flag does not — and a client older than the act is somebody's own.
 */
export async function recordLostOpen(act: Pick<ActRow, 'id' | 'managerUserId' | 'peerId' | 'input' | 'createdAt'>, won: OpenCodeResult): Promise<void> {
  const [client] = await db.select({ createdAt: clients.createdAt }).from(clients).where(eq(clients.id, won.clientId));
  if (!client || client.createdAt.getTime() < act.createdAt.getTime()) return;
  const lead = (act.input as { chat?: { leadId?: unknown } }).chat?.leadId;
  const chat = { managerUserId: act.managerUserId, peerId: act.peerId, leadId: typeof lead === 'string' ? lead : null };
  await recordOpen(chat, act.id, { ...won, minted: true }, await openedHow(act.id));
}

/**
 * The number that answers for a code today, given the one it was opened on (null — its chat was purged): an AI number
 * retired by a move to the reserve speaks no more, and what it opened is the current number's pair's to decide.
 */
export async function seatInCharge(openedOn: string | null): Promise<string | null> {
  const [current, seats] = await Promise.all([agentSeatUserId(), seatUserIds()]);
  if (openedOn === null) return current;
  return current !== null && seats.includes(openedOn.toLowerCase()) ? current : openedOn;
}

export async function codeOpenById(id: string): Promise<CodeOpenRow | null> {
  if (!isUuidShaped(id) || !(await agentClosingReady())) return null;
  const [row] = await db.select().from(agentCodeOpens).where(eq(agentCodeOpens.id, id));
  return row ?? null;
}

export async function codeOpenOfAct(actId: string): Promise<CodeOpenRow | null> {
  if (!isUuidShaped(actId) || !(await agentClosingReady())) return null;
  const [row] = await db.select().from(agentCodeOpens).where(eq(agentCodeOpens.actId, actId));
  return row ?? null;
}

/** Every deal the win opened: a split win opens several, and a cancel that lost one would leave the others standing. */
export async function openDealsOf(clientId: string): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    SELECT d.id::text AS id FROM ${deals} d JOIN deal_stages s ON s.id = d.stage_id
     WHERE d.client_id = ${clientId}::uuid AND s.kind = 'open' ORDER BY d.created_at, d.id`);
  return rows.map((r) => r.id);
}
