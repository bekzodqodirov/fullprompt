import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { addDays, tashkentDay } from '../../platform/time/tashkent';
import { db, type Tx } from '../../platform/db/client';
import { agentActs, agentCodeOpens, agentOutbox, clients, kbFacts, leads, tgChatRules, tgMessages, tgPeerIndex } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain } from '../../platform/notifications/staff';
import { clipText } from '../../platform/telegram/format';
import { readAgentCodeRules } from '../../platform/settings/service';
import type { ActChat } from './acts';
import { codeQuestion, phoneIsTheirs, saysYes } from './code-proof';
import { agentClosingReady } from './config';
import type { AgentContext } from './context';
import type { OpenCodeArgs } from './open-code';
import { blockRefSql } from './outbox-parts';
import { queueSeatCard } from './seat-cards';
import type { TurnPart } from './turn';

/**
 * A code the machine opens ALONE (stage 5 P1; his 16 b: when the customer commits, at most ten a day, the first weeks
 * each shown the same minute with a tap to take it back). Two bursts: the run asks the code's own question, and the
 * customer's plain «Ha» under it opens the code. Whatever is missing on the way — his number, a free place in the day,
 * a yes that is not plain — goes to a person's card, exactly as «So‘rab» does. The position that turns it on is shown
 * on «Huquqlar» and not yet selectable (`acts.ts` `later`).
 */

/** How long the question waits for its «Ha»; an older yes answers something else. */
const QUESTION_DAYS = 3;

/** What an act that waits for the customer carries in `input.confirm`. */
interface Confirm {
  yes?: string;
  day?: string;
}

export function confirmOf(input: unknown): Confirm | null {
  const c = (input as { confirm?: unknown } | null)?.confirm;
  return c && typeof c === 'object' ? (c as Confirm) : null;
}

const openCodeActs = (chat: { managerUserId: string; peerId: bigint }) =>
  and(eq(agentActs.managerUserId, chat.managerUserId), eq(agentActs.peerId, chat.peerId), eq(agentActs.act, 'open_code'));

/** Acts the customer's own yes set going today — a code taken back counts too: the limit is on OPENING. */
const tookToday = (day: string) =>
  and(eq(agentActs.act, 'open_code'), sql`${agentActs.status} IN ('approved', 'done')`, sql`${agentActs.input} #>> '{confirm,day}' = ${day}`);

async function dayCount(handle: typeof db | Tx, day: string): Promise<number> {
  const [row] = await handle.select({ n: sql<number>`count(*)::int` }).from(agentActs).where(tookToday(day));
  return row?.n ?? 0;
}

/** Is the lead's number the chat's own, and has the machine opened nothing for it or for this chat before? */
async function proven(chat: ActChat): Promise<boolean> {
  if (!chat.leadId) return false;
  const [[lead], [rule], [index], [before]] = await Promise.all([
    db.select({ phone: leads.phone }).from(leads).where(eq(leads.id, chat.leadId)),
    db
      .select({ phone: tgChatRules.peerPhone })
      .from(tgChatRules)
      .where(and(eq(tgChatRules.managerUserId, chat.managerUserId), eq(tgChatRules.peerId, chat.peerId))),
    db
      .select({ hash: tgPeerIndex.phoneHash })
      .from(tgPeerIndex)
      .where(and(eq(tgPeerIndex.managerUserId, chat.managerUserId), eq(tgPeerIndex.peerId, chat.peerId))),
    db
      .select({ id: agentActs.id })
      .from(agentActs)
      .where(and(openCodeActs(chat), eq(agentActs.status, 'done')))
      .limit(1),
  ]);
  if (before || !phoneIsTheirs(lead?.phone ?? null, rule?.phone ?? null, index?.hash ?? null)) return false;
  const digits = lead!.phone!.replace(/\D/g, '').slice(-9);
  const [opened] = await db
    .select({ id: agentCodeOpens.id })
    .from(agentCodeOpens)
    .innerJoin(leads, eq(leads.id, agentCodeOpens.leadId))
    .where(sql`right(regexp_replace(${leads.phone}, '\\D', '', 'g'), 9) = ${digits}`)
    .limit(1);
  if (opened) return false;
  // The other clients on this number: which of them he is, only a person can say.
  const { duplicatesOf } = await import('./open-code');
  return (await duplicatesOf(chat.leadId)).length === 0;
}

/**
 * May the machine ask the CUSTOMER instead of a person? Null = no, and the caller puts the card as before. A question
 * that never went out is taken back for the new one; one he answered with something else is not asked twice in a day.
 */
export async function askCustomer(chat: ActChat, args: OpenCodeArgs, now: Date = new Date()): Promise<{ actId: string } | null> {
  if (args.air || !(await agentClosingReady())) return null;
  const { awaitCustomer, cancelAskedActs, performAct, positionOf } = await import('./acts');
  if ((await positionOf('open_code')) !== 'nazoratda') return null;
  const waiting = await db
    .select({ id: agentActs.id, input: agentActs.input })
    .from(agentActs)
    .where(and(openCodeActs(chat), eq(agentActs.status, 'asked'), isNull(agentActs.caseId)));
  for (const w of waiting) await cancelAskedActs(db, { actId: w.id }, 'asked_again');
  const [saidNo] = await db
    .select({ id: agentActs.id })
    .from(agentActs)
    .where(
      and(
        openCodeActs(chat),
        eq(agentActs.status, 'cancelled'),
        eq(agentActs.error, 'no_yes'),
        gt(agentActs.createdAt, new Date(now.getTime() - 86_400_000)),
      ),
    )
    .limit(1);
  if (saidNo) return null;
  const rules = await readAgentCodeRules();
  if ((await dayCount(db, tashkentDay(now))) >= rules.perDay || !(await proven(chat))) return null;
  const act = await performAct('open_code', chat, args);
  if (!act.ok || act.status !== 'asked') return null;
  await awaitCustomer(act.actId);
  return { actId: act.actId };
}

/** The question as the turn's last part. */
export function questionPart(actId: string, locale: OpenCodeArgs['locale']): TurnPart {
  return { kind: 'block', body: codeQuestion(locale), blockRef: { ask: actId } };
}

export type CustomerAnswer =
  /** Nothing here was asked, or what he wrote is no plain yes: the model answers him. */
  | { kind: 'none' }
  /** He said yes and the code is open (or another run is opening it): the run writes nothing more. */
  | { kind: 'opened' }
  /** He said yes and a person decides: the case whose card goes out. */
  | { kind: 'card'; caseId: string; created: boolean };

const NONE: CustomerAnswer = { kind: 'none' };

/** The customer's next burst, read by the code before the model is asked anything. */
export async function answerToQuestion(ctx: AgentContext, mayAct: () => Promise<boolean>, now: Date = new Date()): Promise<CustomerAnswer> {
  if (ctx.burst.length === 0 || !(await agentClosingReady())) return NONE;
  const chat = { managerUserId: ctx.managerUserId, peerId: ctx.peerId };
  const [act] = await db
    .select()
    .from(agentActs)
    .where(and(openCodeActs(chat), eq(agentActs.status, 'asked'), isNull(agentActs.caseId), sql`${agentActs.input} ? 'confirm'`))
    .orderBy(desc(agentActs.createdAt))
    .limit(1);
  if (!act) return NONE;
  const [sent] = await db
    .select({ tg: agentOutbox.tgMessageId, at: agentOutbox.sentAt })
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.managerUserId, ctx.managerUserId),
        eq(agentOutbox.status, 'sent'),
        sql`${blockRefSql()} ->> 'ask' = ${act.id}`,
      ),
    )
    .limit(1);
  // Not gone out (it waits for a ✅, or a person rewrote the reply): he answered something else.
  if (!sent?.tg || !sent.at) return NONE;
  const asked = sent.tg;
  const { cancelAskedActs } = await import('./acts');
  const leave = async (why: string) => {
    await cancelAskedActs(db, { actId: act.id }, why);
    return NONE;
  };
  if (now.getTime() - sent.at.getTime() > QUESTION_DAYS * 86_400_000) return leave('stale');
  // Anything we wrote after the question — a colleague's own line — and «ha» may answer that instead.
  const [later] = await db
    .select({ id: tgMessages.id })
    .from(tgMessages)
    .where(
      and(
        eq(tgMessages.managerUserId, ctx.managerUserId),
        eq(tgMessages.peerId, ctx.peerId),
        eq(tgMessages.direction, 'out'),
        sql`${tgMessages.tgMessageId} > ${asked}`,
      ),
    )
    .limit(1);
  if (later) return leave('overtaken');
  const burst = ctx.burst.filter((m) => m.tgMessageId > asked);
  // A line written before the question reached him is no answer to it, and the question still stands.
  if (burst.length === 0) return NONE;
  if (burst.length !== ctx.burst.length || !saysYes(burst.map((m) => ({ body: m.body, media: m.media !== null })))) return leave('no_yes');
  if (!(await mayAct())) return card(act);
  const { positionOf, runAskedAct } = await import('./acts');
  const { perDay } = await readAgentCodeRules();
  const day = tashkentDay(now);
  const yes = String(burst.at(-1)!.tgMessageId);
  const out = await runAskedAct(act.id, async (tx) => {
    // One queue for the day's last places: two chats never both read «nine».
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('agent-code-day'))`);
    if ((await positionOf('open_code', tx)) !== 'nazoratda') return 'position';
    if ((await dayCount(tx, day)) >= perDay) return 'day_limit';
    return null;
  }, { yes, day, at: now });
  if (out.ok) {
    await showMachineOpens(now);
    return { kind: 'opened' };
  }
  if (out.refusal === 'act_gone') return { kind: 'opened' };
  // Tied to a client since the question: he has a code, and the model answers him from the chat as it now stands.
  if (out.refusal === 'has_client') return leave('has_client');
  logger.info({ actId: act.id, why: out.refusal, error: out.error }, '[agent] a customer said yes, a person decides');
  return card(act);
}

async function card(act: typeof agentActs.$inferSelect): Promise<CustomerAnswer> {
  const { caseOfAct } = await import('./open-code');
  const { chatOfRow } = await import('./acts');
  const opened = await caseOfAct(chatOfRow(act), act.id);
  return opened.ok ? { kind: 'card', caseId: opened.caseId, created: opened.created } : NONE;
}

/** The run cannot carry the question after all (his ✏️ replaces the reply, a paper is said back first): a person decides. */
export async function cardInstead(actId: string): Promise<{ id: string; created: boolean } | null> {
  const [act] = await db.select().from(agentActs).where(eq(agentActs.id, actId));
  const opened = act ? await card(act) : NONE;
  return opened.kind === 'card' ? { id: opened.caseId, created: opened.created } : null;
}

/** How far back a code the machine opened is still shown: a server down longer than this has older news. */
const SHOW_DAYS = 2;

/**
 * «🆕 Kod ochildi (AI o'zi)» — to the pair, once per code, with «❌ Bekor qilish» under it. Called right after the code
 * opens and by the minute sweep, so a process that died between the two still shows it. After the watched weeks the
 * card comes without a sound.
 */
export async function showMachineOpens(now: Date = new Date()): Promise<number> {
  if (!(await agentClosingReady())) return 0;
  const rows = await db
    .select({
      id: agentCodeOpens.id,
      code: agentCodeOpens.clientCode,
      openedAt: agentCodeOpens.openedAt,
      name: clients.name,
      phone: leads.phone,
      act: agentActs,
    })
    .from(agentCodeOpens)
    .innerJoin(agentActs, eq(agentActs.id, agentCodeOpens.actId))
    .innerJoin(clients, eq(clients.id, agentCodeOpens.clientId))
    .leftJoin(leads, eq(leads.id, agentCodeOpens.leadId))
    .where(
      and(
        eq(agentCodeOpens.openedBy, 'machine'),
        isNull(agentCodeOpens.shownAt),
        isNull(agentCodeOpens.cancelledAt),
        gt(agentCodeOpens.openedAt, new Date(now.getTime() - SHOW_DAYS * 86_400_000)),
      ),
    )
    .orderBy(asc(agentCodeOpens.openedAt), asc(agentCodeOpens.id))
    .limit(50);
  if (rows.length === 0) return 0;
  const rules = await readAgentCodeRules();
  const today = tashkentDay(now);
  const watched = rules.watchFrom === null || today < addDays(rules.watchFrom, rules.watchDays);
  let queued = 0;
  for (const r of rows) {
    const input = r.act.input as { args?: { factId?: unknown }; confirm?: Confirm };
    const [[place], [line]] = await Promise.all([
      typeof input.args?.factId === 'string' ? db.select({ q: kbFacts.question }).from(kbFacts).where(eq(kbFacts.id, input.args.factId)) : [],
      input.confirm?.yes
        ? db
            .select({ body: tgMessages.body })
            .from(tgMessages)
            .where(
              and(
                eq(tgMessages.managerUserId, r.act.managerUserId),
                eq(tgMessages.peerId, r.act.peerId),
                eq(tgMessages.tgMessageId, BigInt(input.confirm.yes)),
              ),
            )
        : [],
    ]);
    const text = [
      "🆕 Kod ochildi (AI o'zi)",
      `${r.code} · ${clipText(r.name, 80)}`,
      ...(r.phone ? [`📞 ${r.phone}`] : []),
      ...(line ? [`Mijoz: «${clipText((line.body ?? '').replace(/\s+/gu, ' ').trim(), 100)}»`] : []),
      ...(place ? [`Ombor: ${place.q}`] : []),
      `Bugun: ${await dayCount(db, confirmOf(r.act.input)?.day ?? tashkentDay(r.openedAt))}/${rules.perDay}`,
      '',
      'Xato bo‘lsa, yuk yoki to‘lov kelguncha bekor qiling.',
    ].join('\n');
    try {
      // The stamp and the card are one commit: a stamp without its card would hide the code for ever.
      queued += await db.transaction(async (tx) => {
        const [mine] = await tx
          .update(agentCodeOpens)
          .set({ shownAt: now })
          .where(and(eq(agentCodeOpens.id, r.id), isNull(agentCodeOpens.shownAt)))
          .returning({ id: agentCodeOpens.id });
        if (!mine) return 0;
        return queueSeatCard(
          {
            managerUserId: r.act.managerUserId,
            type: 'AgentCase',
            text,
            extra: {
              live: false,
              managerUserId: r.act.managerUserId,
              peerId: String(r.act.peerId),
              codeOpen: { id: r.id, kind: 'opened' },
              ...(watched ? {} : { silent: true }),
            },
          },
          tx,
        );
      });
    } catch (err) {
      logger.error({ err, openId: r.id }, '[agent] a code the machine opened was not shown');
    }
  }
  if (queued > 0) await kickTelegramDrain();
  return queued;
}
