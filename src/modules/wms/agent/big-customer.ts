import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentSignals, users } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { seatUserIds } from '../../platform/settings/agent-seat';
import { AGENT_BIG_CUSTOMER_M3_MAX, getSetting } from '../../platform/settings/service';
import { botActorFor } from '../../platform/telegram/staff-bot';
import { tashkentMonth } from '../../platform/time/tashkent';
import { canLogInSql } from '../../platform/users/login';
import { ftlReady } from '../ftl/service';
import { receiptIsFtlSql } from '../ftl/sql';
import { stampedCartonsSql } from '../staff/cargo';
import { handClientInTx, handedText } from '../staff/handover';
import { monthRange } from '../staff/month';
import { mayGovernAgent } from './config';
import { designatedRows } from './designations';
import { agentPageUrl, sendSignal } from './signals';

/**
 * «Katta mijoz» (stage 5 P5): an AI client who grew big is ASKED about, never moved by the machine. The pair from
 * «Kim javob beradi» gets one message a month per client, and one tap hands him to the first person of
 * «Katta mijoz kimga o'tadi».
 *
 * Big = this Tashkent month's stamped cargo reached `agent_big_customer_m3_month`, or he gave a full truck this month
 * (a prixod marked FTL, or a deal marked FTL before its cargo came). Zero means the whole thing is off, the FTL half
 * included: the shipped value is 0, so nothing is asked until the owner types a number.
 *
 * The message says cubic metres and never money: the deputy need not have the money sight.
 */

/** Pure: who is asked about. `minM3` 0 = nobody. */
export function isBigCustomer(row: { m3: number; ftl: boolean }, minM3: number): boolean {
  return minM3 > 0 && (row.ftl || row.m3 >= minM3);
}

const kub = (m3: number) => String(Math.round(m3 * 10) / 10);

export function bigCustomerText(input: { code: string; m3: number; ftl: boolean; toName: string | null }): string {
  const cargo = [input.m3 > 0 ? `shu oy ${kub(input.m3)} kub` : null, input.ftl ? 'butun fura (FTL) bergan' : null]
    .filter(Boolean)
    .join(', ');
  const head = `📈 Katta mijoz: ${input.code}\n${cargo}. Hozir AI hisobida.`;
  return input.toName !== null
    ? `${head}\n${input.toName}ga o‘tkazilsinmi?`
    : `${head}\nO‘tkazishga odam tanlanmagan: «Kim javob beradi» bo‘limida «Katta mijoz kimga o‘tadi» ro‘yxatini to‘ldiring.`;
}

async function minM3(): Promise<number> {
  const value = Number(await getSetting('agent_big_customer_m3_month'));
  return Number.isFinite(value) && value > 0 && value <= AGENT_BIG_CUSTOMER_M3_MAX ? value : 0;
}

interface SeatClient {
  /** The AI number the client card names — the hand-over compares against it, so it must be that one. */
  seatId: string;
  clientId: string;
  code: string;
  m3: number;
  ftl: boolean;
}

/** The seat's own clients with cargo or an FTL deal this month — the seller as the client card has him NOW. */
async function seatClientsOf(seatIds: readonly string[], month: string): Promise<SeatClient[]> {
  const range = monthRange(month);
  const ftl = await ftlReady();
  const rows = (await db.execute(sql`
    WITH cargo AS (
      SELECT c.client_id, sum(c.m3) AS m3,
             ${ftl ? sql`bool_or(${receiptIsFtlSql(sql`c.receipt_id`)})` : sql`false`} AS ftl
        FROM (${stampedCartonsSql({ ...range, who: 'stamped', load: 'all' })}) c
       GROUP BY c.client_id
    ), jobs AS (
      ${
        ftl
          ? sql`SELECT DISTINCT d.client_id FROM deal_ftl f JOIN deals d ON d.id = f.deal_id
                 WHERE f.marked_at >= ${range.from.toISOString()}::timestamptz
                   AND f.marked_at < ${range.to.toISOString()}::timestamptz`
          : sql`SELECT NULL::uuid AS client_id WHERE false`
      }
    )
    SELECT cl.id, cl.sales_manager_id AS seat_id, cl.client_code AS code, coalesce(cargo.m3, 0)::float8 AS m3,
           (coalesce(cargo.ftl, false) OR jobs.client_id IS NOT NULL) AS ftl
      FROM clients cl
      LEFT JOIN cargo ON cargo.client_id = cl.id
      LEFT JOIN jobs ON jobs.client_id = cl.id
     WHERE cl.sales_manager_id IN (${sql.join(seatIds.map((id) => sql`${id}::uuid`), sql`, `)})
       AND (cargo.client_id IS NOT NULL OR jobs.client_id IS NOT NULL)
     ORDER BY 4 DESC, cl.client_code`)) as unknown as {
    id: string;
    seat_id: string;
    code: string;
    m3: number;
    ftl: boolean;
  }[];
  return [...rows].map((row) => ({ clientId: row.id, seatId: row.seat_id, code: row.code, m3: Number(row.m3), ftl: row.ftl === true }));
}

/** The daily sweep. Answers how many clients were asked about. */
export async function sweepBigCustomers(now: Date = new Date()): Promise<number> {
  const min = await minM3();
  if (min === 0) return 0;
  const seatIds = await seatUserIds();
  if (seatIds.length === 0) return 0;
  const month = tashkentMonth(now);
  const big = (await seatClientsOf(seatIds, month)).filter((row) => isBigCustomer(row, min));
  if (big.length === 0) return 0;
  const to = (await designatedRows('big_customer', db)).find((row) => !seatIds.includes(row.userId))?.userId ?? null;
  const [person] = to ? await db.select({ name: users.fullName }).from(users).where(eq(users.id, to)) : [];
  let asked = 0;
  for (const row of big) {
    const text = bigCustomerText({ ...row, toName: person?.name ?? null });
    const said = await sendSignal(
      {
        topic: 'big_customer',
        audience: 'supervisor',
        managerUserId: row.seatId,
        peerId: 0n,
        leadId: null,
        clientId: row.clientId,
        facts: { to, code: row.code, m3: row.m3, ftl: row.ftl, month },
        dedupeKey: `big_customer:${row.clientId}:${month}`,
        extra: { ask: 'big_customer', canPass: to !== null },
      },
      () => (to === null ? `${text}\n${agentPageUrl('kimga')}` : text),
    );
    if (said.claimed) asked += 1;
  }
  if (asked > 0) logger.info({ asked, month }, '[agent] big customers asked about');
  return asked;
}

/** What the bot answers the press with: a toast, and the line the message is settled with (null = leave it as it is). */
export interface BigCustomerAnswer {
  toast: string;
  line: string | null;
}

type Settled = 'handed' | 'stayed' | 'moved_already' | 'already' | 'receiver_gone';

/**
 * One press. The presser comes from the CHAT, never from the button: the people the question goes to (the topic's OWN
 * rows — not `maySpeakForSeat`, which asks whether the seat holds the agent today, and a client can be passed on while
 * it does not), or whoever governs the agent.
 */
export async function answerBigCustomer(chatId: bigint, signalId: string, pass: boolean): Promise<BigCustomerAnswer> {
  const actor = await botActorFor(chatId);
  if (!actor) return { toast: 'Ulanmagan', line: null };
  const [signal] = await db
    .select()
    .from(agentSignals)
    .where(and(eq(agentSignals.id, signalId), eq(agentSignals.topic, 'big_customer')));
  if (!signal || signal.clientId === null) return { toast: 'Topilmadi', line: null };
  if (!mayGovernAgent(actor) && !(await designatedRows('supervisor', db)).some((row) => row.userId === actor.id)) {
    return { toast: 'Bu sizning huquqingizda emas', line: null };
  }
  const facts = signal.facts as { to?: string | null; code?: string };
  const toId = pass ? (facts.to ?? null) : null;
  if (pass && toId === null) return { toast: 'O‘tkazishga odam tanlanmagan', line: null };
  const clientId = signal.clientId;

  const outcome = await db.transaction(async (tx): Promise<Settled> => {
    // The row is the lock: two taps in one second are one answer.
    const [row] = await tx.select({ facts: agentSignals.facts }).from(agentSignals).where(eq(agentSignals.id, signalId)).for('update');
    if (!row || (row.facts as { answer?: unknown }).answer !== undefined) return 'already';
    let settled: Settled = 'stayed';
    if (toId !== null) {
      const [person] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, toId), canLogInSql()));
      // Nothing is written: the question stands, and the client is not given to somebody who has left.
      if (!person) return 'receiver_gone';
      const moved = await handClientInTx(tx, { clientId, seatId: signal.managerUserId, toId }, { actorId: actor.id });
      settled = moved.result === 'handed' ? 'handed' : 'moved_already';
      if (settled === 'handed') {
        await queueStaffTelegram(tx, {
          userIds: [toId],
          type: 'AgentSignal',
          text: handedText(moved.code!, clientId),
          extra: { managerUserId: signal.managerUserId, peerId: '0' },
        });
      }
    }
    await tx
      .update(agentSignals)
      .set({
        facts: sql`${agentSignals.facts} || ${JSON.stringify({ answer: settled, by: actor.id, at: new Date().toISOString() })}::jsonb`,
      })
      .where(eq(agentSignals.id, signalId));
    return settled;
  });

  if (outcome === 'handed') await kickTelegramDrain();
  const by = ` — ${actor.fullName}`;
  const answers: Record<Settled, BigCustomerAnswer> = {
    handed: { toast: '✅ O‘tkazildi', line: `🤝 O‘tkazildi${by}` },
    stayed: { toast: '✅ AIda qoldi', line: `🤖 AIda qoldi${by}` },
    moved_already: { toast: 'Mijoz allaqachon boshqa xodimda', line: 'Mijoz allaqachon boshqa xodimga berilgan' },
    already: { toast: 'Allaqachon javob berilgan', line: 'Allaqachon javob berilgan' },
    receiver_gone: { toast: 'Tanlangan xodim tizimga kira olmaydi — ro‘yxatni yangilang', line: null },
  };
  return answers[outcome];
}
