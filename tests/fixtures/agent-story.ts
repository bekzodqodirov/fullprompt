import { and, asc, eq, inArray, like, sql } from 'drizzle-orm';
import { vi } from 'vitest';
import type { CallModel, ModelRequest, ModelResponse } from '@/modules/platform/ai/model';
import { db } from '@/modules/platform/db/client';
import {
  agentActs,
  agentAutoChats,
  agentAutoConfig,
  agentAutoVerdicts,
  agentCaseRoutes,
  agentCases,
  agentConfig,
  agentConversationRecord,
  agentConversations,
  agentDesignations,
  agentDrafts,
  agentOutbox,
  agentRuns,
  agentSendCaps,
  agentSignals,
  agentTakeovers,
  attachments,
  clients,
  deals,
  leads,
  leadStages,
  notifications,
  roles,
  settings,
  telegramLinks,
  tgAccountGuard,
  tgAccounts,
  tgChatRules,
  tgMessageFlags,
  tgMessages,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { readAutoConfig, __restoreAutoConfig, type AutoConfig } from '@/modules/wms/agent/auto-send';
import { agentPress, agentText } from '@/modules/wms/agent/bot-door';
import { handleCaseAnswer } from '@/modules/wms/agent/case-answer-job';
import { handleCaseClosed, handleCaseRoute } from '@/modules/wms/agent/case-route-job';
import {
  __forgetAgentEngineReady,
  __forgetAgentInboxReady,
  __forgetAgentToliq1aReady,
  __restoreAgentConfig,
  readAgentConfig,
  type AgentConfig,
} from '@/modules/wms/agent/config';
import { decideDraft, submitOwnText } from '@/modules/wms/agent/decide';
import { agentSweep, retireOnHumanReply } from '@/modules/wms/agent/jobs';
import { agentStepStore, applyAgentOutcome, dueAgentRow } from '@/modules/wms/agent/outbox-store';
import { JOB_AGENT_EVENT, JOB_AGENT_INBOUND, type AgentCaseAnswerJob, type AgentCaseClosedJob, type AgentCaseRouteJob, type AgentInboundJob } from '@/modules/wms/agent/queues';
import { handleInbound } from '@/modules/wms/agent/run';
import { __restoreSendCaps, readSendCaps, type SendCaps } from '@/modules/wms/agent/send-caps';
import { runAgentStep, type AgentTelegram, type HeadMessage } from '@/modules/wms/agent/send-step';
import { isNudge } from '@/modules/wms/agent/worthy';
import { stampAgentPump } from '@/modules/wms/crm/account-guard';
import { tgErrorKind } from '@/modules/wms/crm/telegram-guard';

/**
 * A CONVERSATION, end to end: the real run (a scripted model), the real press, the real pump and the real minute sweep,
 * on one simulated clock — so a test can say what the CUSTOMER was sent and what the two people's phones showed, which
 * is what a reply that waits while the customer goes on writing is about. The chat is the AI SEAT's (a number nobody
 * reads); its cards go to a «rahbar» and an «o‘rinbosar».
 *
 * Every instant of a story lies in the past (`storyDay`): the code's `new Date()` is the story's, the database's `now()`
 * is not, so whatever the database stamped is put back on the story's clock after every step (`restamp`). The calling
 * file mocks `platform/jobs/boss` `enqueue` into `queue` — a job nobody runs is a test's to run (`jobsRun`).
 *
 * agent_config, agent_auto_config, the designations and six settings are CONFIGURATION (#183): snapshotted in `setup`,
 * put back in `teardown`. Fixture users are deactivated, never deleted (the audit trail points at them).
 */
export interface StoryQueue {
  jobs: { name: string; data: unknown }[];
}

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY_MS = 86_400_000;
export const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);

/**
 * The story's first day, «YYYY-MM-DD» in Tashkent: a Monday–Friday (so the day after it is a working day too) at least
 * two days ago — a story may run over one night and stay in the past, and well inside every seven-day window.
 */
export function storyDay(): string {
  const d = new Date(Date.now() + 5 * HOUR - 2 * DAY_MS);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
/** A Tashkent wall clock of the story → the instant; `next` = the day after. */
export function storyAt(day: string, clock: string, next = 0): Date {
  return plus(new Date(`${day}T${clock}:00+05:00`), next * DAY_MS);
}

export type Step = { name: string; input: Record<string, unknown> };
export type Script = Step[][] | ((n: number, req: ModelRequest) => Step[] | 'text' | 'throw' | Promise<Step[]>);

/** One `compose_reply`, a talk reply unless `extra` says otherwise. */
export function compose(parts: string | string[], extra: Record<string, unknown> = {}): Step {
  return {
    name: 'compose_reply',
    input: {
      reply_needed: true,
      reply_parts: Array.isArray(parts) ? parts : [parts],
      language: 'uz',
      gloss_uz: '',
      category: 'faq',
      confidence: 0.9,
      needs_owner: false,
      owner_question: '',
      next_step: 'qualify',
      actions: [],
      used_fact_ids: [],
      cited_message_refs: [],
      ...extra,
    },
  };
}
/** The model's «nothing to say to this one». */
export const silent = (): Step => compose([], { reply_needed: false });
export const ask = (question: string, ref = '#1', topic?: string): Step => ({
  name: 'ask_owner',
  input: { question, cited_message_refs: [ref], ...(topic ? { topic } : {}) },
});

type Actor = { id: string; roles: string[]; permissions: Set<string> };
type Json = Record<string, unknown>;

export function agentStory(queue: StoryQueue, code: string) {
  const suffix = String(Date.now()).slice(-6);
  const peer = BigInt(`86${suffix}`);
  /** Letters of the run — a text no other chat of the day shares (the same-text fuse). */
  const tag = suffix
    .split('')
    .map((d) => 'abcdefghij'[Number(d)])
    .join('');
  const ids = { seat: '', boss: '', deputy: '', account: '', client: '', lead: '' };
  /** People of the company outside the pair (stage 3a): their phones, their clocks and their clean-up are the story's too. */
  const colleagues: string[] = [];
  const staff = () => [ids.seat, ids.boss, ids.deputy, ...colleagues];
  /** Every lead a story opened (`begin`'s `lead`), put away in `teardown` with what was won off it. */
  const leadIds: string[] = [];
  let agentWas: AgentConfig | null = null;
  let autoWas: AutoConfig | null = null;
  let capsWere: SendCaps | null = null;
  let designationsWere: (typeof agentDesignations.$inferSelect)[] = [];
  const settingsWere = new Map<string, unknown>();
  const KEYS = [
    'tg_sending_enabled',
    'agent_talk_hold_sec',
    'agent_holding_on',
    AGENT_SEAT_KEY,
    'agent_escalate_minutes',
    'agent_work_hours',
    'agent_work_days',
    'agent_night_prices',
    'agent_turn_max_parts',
    'agent_routing',
    'agent_case_open_cap',
    'agent_takeover_ask',
    'agent_complaint_remind_minutes',
  ];
  const envWas = { escalate: process.env.AGENT_ESCALATE, key: process.env.ANTHROPIC_API_KEY };
  let msgSeq = 9000n;
  let botSeq = 80_000;
  let cardSeq = 5000;
  let at = new Date(0);

  const story = {
    ids,
    peer,
    tag,
    /** The chat proves who the customer is (`presents`) — what `cargoAllowed` asks. */
    proven: true,
    /** Everything Telegram took for this chat. */
    sent: [] as { at: Date; body: string }[],
    /** Every notification row that reached a phone; `silent` rings nothing. */
    rings: [] as { at: Date; to: string; silent: boolean; type: string; text: string }[],
    /** The requests the last script was shown. */
    seen: [] as ModelRequest[],
    /** What a relay queued by the sweep (not by `answersCase`) is given to write; null = the job waits in the queue. */
    relayModel: null as CallModel | null,
    /** The model of an inbound job the code itself queued (a redraft, a retry); null = it waits in the queue. */
    inboundModel: null as CallModel | null,
    get now() {
      return at;
    },
    get boss(): Actor {
      return actor(ids.boss);
    },
    get deputy(): Actor {
      return actor(ids.deputy);
    },
    setup,
    begin,
    end,
    teardown,
    model,
    customer,
    runs,
    says,
    edits,
    takesBack,
    passes,
    presses,
    rewrites,
    answersCase,
    byHand,
    does,
    draft,
    verdict,
    live,
    drafts,
    cases,
    outbox,
    cardOf,
    noticesOf,
    putSetting,
    colleague,
    designate,
    presents,
    routes,
    casePhone,
    restamp,
    request: () => JSON.stringify(story.seen.at(-1)?.messages ?? [], (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
  };

  function actor(id: string): Actor {
    return { id, roles: ['super_admin'], permissions: new Set(['crm.leads.view_all', 'finance.reports', 'ved.docs']) };
  }
  const clock = (d: Date) => {
    vi.setSystemTime(d);
  };

  async function rawSetting(key: string): Promise<unknown> {
    const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
    return row ? row.value : null;
  }
  async function putSetting(key: string, value: unknown): Promise<void> {
    if (value === null || value === undefined) await db.delete(settings).where(eq(settings.key, key));
    else await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  }

  async function makeUser(name: string, tail: string, role = 'super_admin'): Promise<string> {
    const [u] = await db
      .insert(users)
      .values({ phone: `+99891${suffix}${tail}`, fullName: `${name} ${code} ${suffix}`, passwordHash: 'x' })
      .returning({ id: users.id });
    const r = await db.query.roles.findFirst({ where: eq(roles.code, role) });
    await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
    return u!.id;
  }

  async function setup(): Promise<void> {
    agentWas = await readAgentConfig();
    autoWas = await readAutoConfig();
    capsWere = await readSendCaps();
    designationsWere = await db.select().from(agentDesignations);
    for (const k of KEYS) settingsWere.set(k, await rawSetting(k));
    __forgetAgentEngineReady();
    __forgetAgentInboxReady();
    __forgetAgentToliq1aReady();
    ids.seat = await makeUser('AI raqami', '51');
    ids.boss = await makeUser('Rahbar', '52');
    ids.deputy = await makeUser('Orinbosar', '53');
    const [acc] = await db
      .insert(tgAccounts)
      .values({
        managerUserId: ids.seat,
        tgPhone: `+99895${suffix}03`,
        sessionEnc: 'v1.x.y.z',
        status: 'active',
        lastSeenAt: new Date(),
        workAccount: true,
      })
      .returning({ id: tgAccounts.id });
    ids.account = acc!.id;
    const [c] = await db
      .insert(clients)
      .values({ clientCode: `${code}${suffix}`, name: `Hikoya mijozi ${suffix}`, phones: [`+99897${suffix}21`], salesManagerId: ids.seat })
      .returning({ id: clients.id });
    ids.client = c!.id;
    await db.delete(agentDesignations);
    await db.insert(agentDesignations).values([
      { topic: 'supervisor', userId: ids.boss, rank: 1 },
      { topic: 'supervisor', userId: ids.deputy, rank: 2 },
    ]);
    await putSetting('tg_sending_enabled', true);
    await putSetting('agent_talk_hold_sec', 0);
    await putSetting('agent_holding_on', true);
    await putSetting(AGENT_SEAT_KEY, ids.seat);
    await putSetting('agent_routing', null);
    await putSetting('agent_case_open_cap', null);
    await putSetting('agent_escalate_minutes', 15);
    await putSetting('agent_work_hours', '09:00-19:00');
    await putSetting('agent_work_days', '1-6');
    process.env.AGENT_ESCALATE = 'on';
    process.env.ANTHROPIC_API_KEY ||= 'test-key';
    __forgetAgentToliq1aReady();
  }

  /** Somebody of the company with this role; `linked: false` — no staff chat, a card to him reaches nobody. */
  async function colleague(name: string, role: string, opts: { linked?: boolean } = {}): Promise<string> {
    const n = 60 + colleagues.length;
    const id = await makeUser(name, String(n), role);
    colleagues.push(id);
    if (opts.linked ?? true)
      await db.insert(telegramLinks).values({ userId: id, telegramChatId: BigInt(`78${suffix}${n}`), status: 'linked' });
    return id;
  }
  /** Who a topic belongs to from now on, in rank order; two in one rank are given as an array. */
  async function designate(topic: string, people: readonly (string | readonly string[])[]): Promise<void> {
    await db.delete(agentDesignations).where(eq(agentDesignations.topic, topic));
    const rows = people.flatMap((p, i) => (typeof p === 'string' ? [p] : p).map((userId) => ({ topic, userId, rank: i + 1 })));
    if (rows.length) await db.insert(agentDesignations).values(rows);
  }
  /**
   * Whose chat it is, as `chatIdentity` reads it. A chat nobody wrote a rule for is the client's by his number (the
   * listener stored its lines so) — PROVEN, the story's default. `false`: a person joined it to the client by hand and
   * Telegram shows another number — the client is known, and nothing proves it is he who writes.
   */
  async function presents(proven: boolean): Promise<void> {
    await db.delete(tgChatRules).where(and(eq(tgChatRules.managerUserId, ids.seat), eq(tgChatRules.peerId, peer)));
    if (!proven)
      await db
        .insert(tgChatRules)
        .values({ managerUserId: ids.seat, peerId: peer, decision: 'include', clientId: ids.client, peerPhone: `+99893${suffix}77` });
    story.proven = proven;
  }
  function routes(caseId: string) {
    return db.select().from(agentCaseRoutes).where(eq(agentCaseRoutes.caseId, caseId)).orderBy(agentCaseRoutes.createdAt, agentCaseRoutes.id);
  }
  /** A question's card on this person's phone now — null: he was never called. */
  async function casePhone(caseId: string, userId: string): Promise<{ text: string; payload: Json; status: string; error: string | null } | null> {
    const [n] = await db
      .select({ payload: notifications.payload, status: notifications.status, error: notifications.error })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentCase'), sql`${notifications.payload}->>'caseId' = ${caseId}`))
      .orderBy(sql`${notifications.createdAt} DESC`)
      .limit(1);
    if (!n) return null;
    const payload = (n.payload ?? {}) as Json;
    return { text: String(payload.text ?? ''), payload, status: n.status, error: n.error };
  }

  /**
   * The chat as if nobody had ever written: the story opens at `start`, the AI armed for talk and prices. `tariff`:
   * «✅ Tarif to‘g‘ri» stands (a price counts its two minutes down and goes), or false — every price waits for a ✅.
   * `prices`: false — the act «Narx» itself is off. `lead`: the chat is a LEAD's (a new open one of the seat's), not the
   * story client's; `phone` null — Telegram hides his number.
   */
  async function begin(start: Date, opts: { tariff?: boolean; prices?: boolean; routing?: 'pair' | 'topics'; lead?: { name: string; phone: string | null } } = {}): Promise<void> {
    vi.useRealTimers();
    await clearChat();
    // Stage 3a's switch: every story written before it plays under the shipped default, which is stage 1b's.
    await putSetting('agent_routing', opts.routing ?? 'pair');
    await putSetting('agent_takeover_ask', null);
    await putSetting('agent_complaint_remind_minutes', null);
    ids.lead = opts.lead ? await makeLead(opts.lead) : '';
    queue.jobs.length = 0;
    story.sent.length = 0;
    story.rings.length = 0;
    story.seen = [];
    story.relayModel = null;
    story.inboundModel = null;
    await db
      .update(agentConfig)
      .set({
        mode: 'shadow',
        ownerUserId: ids.seat,
        sessionExclusiveAt: new Date(),
        sessionExclusiveBy: ids.seat,
        startedAt: new Date(Date.now() - 30 * DAY_MS),
        dailyDraftCap: 150,
        dailyTokenCap: 3_000_000,
        humanPauseMin: 120,
      })
      .where(eq(agentConfig.id, 1));
    await db
      .update(agentAutoConfig)
      .set({
        armedAt: new Date(Date.now() - 25 * DAY_MS),
        armedBy: ids.seat,
        holdSec: 120,
        perDay: null,
        maxChars: 400,
        minConfidence: '0.80',
        categories: ['greeting', 'qualification', 'faq', 'status', ...((opts.prices ?? true) ? ['price'] : [])],
        disarmedAt: null,
        disarmReason: null,
      })
      .where(eq(agentAutoConfig.id, 1));
    // Later than any tariff row this database may hold: what is being tested is the wait, not the tariff's watch.
    const confirmed = (opts.tariff ?? true) ? new Date(Date.now() + DAY_MS) : null;
    await db
      .insert(agentSendCaps)
      .values({ id: 1, tariffConfirmedAt: confirmed })
      .onConflictDoUpdate({ target: agentSendCaps.id, set: { dayCap: null, hourCap: null, tariffConfirmedAt: confirmed } });
    await stampAgentPump(ids.account, true);
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    at = start;
  }
  async function makeLead(l: { name: string; phone: string | null }): Promise<string> {
    const [stage] = await db.select({ id: leadStages.id }).from(leadStages).where(eq(leadStages.kind, 'open')).orderBy(asc(leadStages.sortOrder)).limit(1);
    const [row] = await db
      .insert(leads)
      .values({ name: `${l.name} ${suffix}`, phone: l.phone, stageId: stage!.id, ownerId: ids.seat, createdBy: ids.seat })
      .returning({ id: leads.id });
    leadIds.push(row!.id);
    return row!.id;
  }
  /** Whose the chat's next line is: the story client's, or the lead's — and, once won, the client's it became. */
  async function whose(): Promise<{ clientId: string | null; leadId: string | null }> {
    if (!ids.lead) return { clientId: ids.client, leadId: null };
    const [lead] = await db.select({ clientId: leads.clientId }).from(leads).where(eq(leads.id, ids.lead));
    return lead?.clientId ? { clientId: lead.clientId, leadId: null } : { clientId: null, leadId: ids.lead };
  }
  function end(): void {
    vi.useRealTimers();
  }

  async function clearChat(): Promise<void> {
    const mine = staff();
    await db.delete(agentConversationRecord).where(eq(agentConversationRecord.managerUserId, ids.seat));
    await db.delete(agentActs).where(eq(agentActs.managerUserId, ids.seat));
    await db.delete(agentTakeovers).where(eq(agentTakeovers.managerUserId, ids.seat));
    await db.delete(agentCases).where(eq(agentCases.managerUserId, ids.seat));
    await db.delete(agentOutbox).where(eq(agentOutbox.peerId, peer));
    await db.delete(agentDrafts).where(eq(agentDrafts.peerId, peer));
    await db.delete(agentRuns).where(eq(agentRuns.peerId, peer));
    await db.delete(agentConversations).where(eq(agentConversations.peerId, peer));
    await db.delete(agentAutoChats).where(eq(agentAutoChats.managerUserId, ids.seat));
    await db.delete(agentSignals).where(eq(agentSignals.managerUserId, ids.seat));
    await db.delete(attachments).where(like(attachments.storageKey, `agent-story/${suffix}/%`));
    await db.delete(tgChatRules).where(eq(tgChatRules.peerId, peer));
    story.proven = true;
    await db.delete(tgMessages).where(eq(tgMessages.peerId, peer));
    await db.delete(notifications).where(inArray(notifications.userId, mine));
  }

  async function teardown(): Promise<void> {
    vi.useRealTimers();
    await clearChat();
    await db.delete(tgAccountGuard).where(eq(tgAccountGuard.accountId, ids.account));
    await db.delete(tgAccounts).where(eq(tgAccounts.id, ids.account));
    if (leadIds.length) {
      const won = (await db.select({ id: leads.clientId }).from(leads).where(inArray(leads.id, leadIds))).flatMap((l) => (l.id ? [l.id] : []));
      if (won.length) await db.delete(deals).where(inArray(deals.clientId, won));
      await db.delete(leads).where(inArray(leads.id, leadIds));
      if (won.length) await db.update(clients).set({ active: false, phones: [] }).where(inArray(clients.id, won));
    }
    await db.delete(clients).where(eq(clients.id, ids.client));
    await db.delete(agentDesignations);
    if (designationsWere.length) await db.insert(agentDesignations).values(designationsWere);
    for (const [k, v] of settingsWere) await putSetting(k, v);
    await __restoreAgentConfig(agentWas);
    await __restoreAutoConfig(autoWas);
    if (capsWere) await __restoreSendCaps(capsWere);
    await db
      .update(users)
      .set({ active: false })
      .where(inArray(users.id, staff()));
    await db.delete(telegramLinks).where(inArray(telegramLinks.userId, staff()));
    if (envWas.escalate === undefined) delete process.env.AGENT_ESCALATE;
    else process.env.AGENT_ESCALATE = envWas.escalate;
    if (envWas.key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = envWas.key;
  }

  function model(script: Script): CallModel {
    let n = 0;
    story.seen = [];
    return (async (req: ModelRequest): Promise<ModelResponse> => {
      story.seen.push(req);
      const steps = typeof script === 'function' ? await script(n, req) : script[Math.min(n, script.length - 1)]!;
      n += 1;
      const usage = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };
      if (steps === 'throw') throw new Error('model timeout');
      if (steps === 'text') return { stopReason: 'end_turn', content: [{ type: 'text', text: 'Mijozga javob…' }], usage };
      return {
        stopReason: 'tool_use',
        content: steps.map((s, i) => ({ type: 'tool_use' as const, id: `t${n}_${i}`, name: s.name, input: s.input })),
        usage,
      };
    }) as CallModel;
  }

  /** Whatever the database's clock stamped, back on the story's. */
  async function restamp(on: Date): Promise<void> {
    const cut = plus(on, 5 * MIN).toISOString();
    const to = on.toISOString();
    const set = (table: string, col: string) =>
      db.execute(
        sql`UPDATE ${sql.raw(table)} SET ${sql.raw(col)} = ${to}::timestamptz WHERE ${sql.raw(col)} > ${cut}::timestamptz AND manager_user_id = ${ids.seat}::uuid`,
      );
    for (const [table, col] of [
      ['agent_drafts', 'created_at'],
      ['agent_drafts', 'updated_at'],
      ['agent_drafts', 'decided_at'],
      ['agent_outbox', 'queued_at'],
      ['agent_outbox', 'sent_at'],
      ['agent_cases', 'asked_at'],
      ['agent_cases', 'carded_at'],
      ['agent_cases', 'answered_at'],
      ['agent_cases', 'closed_at'],
      ['agent_runs', 'created_at'],
      ['agent_conversations', 'updated_at'],
      ['agent_conversation_record', 'updated_at'],
      ['agent_acts', 'created_at'],
      ['agent_acts', 'done_at'],
      ['agent_signals', 'created_at'],
      ['tg_messages', 'sent_at'],
    ] as const)
      await set(table, col);
    await db.execute(
      sql`UPDATE agent_outbox SET next_step_at = ${to}::timestamptz WHERE next_step_at > ${cut}::timestamptz AND release_at IS NULL AND status = 'agent' AND manager_user_id = ${ids.seat}::uuid`,
    );
    for (const col of ['created_at', 'pressed_at'])
      await db.execute(
        sql`UPDATE agent_auto_verdicts v SET ${sql.raw(col)} = ${to}::timestamptz WHERE v.${sql.raw(col)} > ${cut}::timestamptz AND EXISTS (SELECT 1 FROM agent_drafts d WHERE d.id = v.draft_id AND d.manager_user_id = ${ids.seat}::uuid)`,
      );
    await db.execute(
      sql`UPDATE notifications SET created_at = ${to}::timestamptz WHERE created_at > ${cut}::timestamptz AND user_id IN (${sql.join(staff().map((id) => sql`${id}::uuid`), sql`, `)})`,
    );
    for (const col of ['created_at', 'notified_at', 'answered_at', 'released_at', 'closed_at'])
      await db.execute(
        sql`UPDATE agent_case_routes r SET ${sql.raw(col)} = ${to}::timestamptz WHERE r.${sql.raw(col)} > ${cut}::timestamptz AND EXISTS (SELECT 1 FROM agent_cases c WHERE c.id = r.case_id AND c.manager_user_id = ${ids.seat}::uuid)`,
      );
  }

  /** The staff drain: every waiting card reaches its reader's phone (the drain's own stamps), ringing unless `silent`. */
  async function phones(on: Date): Promise<void> {
    const rows = await db
      .select()
      .from(notifications)
      .where(inArray(notifications.userId, staff()))
      .orderBy(notifications.createdAt, notifications.id);
    for (const r of rows) {
      const p = (r.payload ?? {}) as { text?: string; draftId?: string; silent?: boolean; shown?: { draftId?: string }; tg?: unknown };
      const redrawn = r.type === 'AgentDraft' && p.shown?.draftId !== p.draftId;
      if (r.status !== 'pending' && !redrawn) continue;
      cardSeq += 1;
      const first = r.status === 'pending';
      const merge: Json = { tg: p.tg ?? { chatId: 7_700_000_000, messageId: cardSeq } };
      if (r.type === 'AgentDraft') Object.assign(merge, { shown: { draftId: p.draftId, at: on.toISOString() }, ...(first ? { rang: !p.silent } : {}) });
      await db
        .update(notifications)
        .set({
          status: 'sent',
          ...(first ? { sentAt: on } : {}),
          payload: sql`${notifications.payload} || ${JSON.stringify(merge)}::jsonb`,
        })
        .where(eq(notifications.id, r.id));
      if (first) story.rings.push({ at: on, to: r.userId, silent: Boolean(p.silent), type: r.type, text: String(p.text ?? '') });
    }
  }

  /** The listener's agent pump from `from` to `to`, a step a second as it finds them. */
  async function pump(from: Date, to: Date): Promise<void> {
    const store = agentStepStore({ accountId: ids.account, caughtUp: () => true, random: () => 0 });
    const account = { id: ids.account, managerUserId: ids.seat, managerName: 'x' };
    let t = from.getTime();
    while (t <= to.getTime()) {
      const now = new Date(t);
      clock(now);
      const row = await dueAgentRow(ids.seat, now);
      if (!row) {
        const [n] = (await db.execute(
          sql`SELECT min(next_step_at) AS at FROM agent_outbox WHERE manager_user_id = ${ids.seat}::uuid AND status IN ('agent','parked')`,
        )) as unknown as { at: string | null }[];
        if (!n?.at) return;
        t = Math.max(t + 1000, new Date(n.at).getTime());
        continue;
      }
      const tg: AgentTelegram = {
        history: async (peerId, limit): Promise<HeadMessage[]> => {
          // What Telegram would show: a line the customer took back is not in the head.
          const rows = await db
            .select({ id: tgMessages.tgMessageId, direction: tgMessages.direction, body: tgMessages.body, media: tgMessages.hasMedia })
            .from(tgMessages)
            .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
            .where(and(eq(tgMessages.managerUserId, ids.seat), eq(tgMessages.peerId, peerId), sql`${tgMessageFlags.deletedAt} IS NULL`))
            .orderBy(sql`${tgMessages.tgMessageId} DESC`)
            .limit(limit);
          return rows.map((r) => ({ id: r.id, out: r.direction === 'out', text: r.body ?? '', media: Boolean(r.media) }));
        },
        readHistory: async () => {},
        setTyping: async () => {},
        markUnread: async () => {},
        upload: async () => ({}),
        sendFile: async () => {
          throw new Error('no file is sent in this suite');
        },
        send: async ({ body, peerId }) => {
          msgSeq += 1n;
          if (peerId === peer) story.sent.push({ at: now, body });
          return { tgMessageId: msgSeq };
        },
      };
      const outcome = await runAgentStep(row, { tg, store, classify: tgErrorKind, isNudge, now: () => now, random: () => 0 });
      await applyAgentOutcome(row, outcome, account, now);
      await restamp(now);
      t += 1000;
    }
  }

  /** pg-boss's half: the relays and the inbound runs the code queued, when the story gave them a model. */
  async function jobsRun(only?: readonly string[]): Promise<void> {
    const taken = queue.jobs.splice(0);
    // What this pass is not for keeps its place: an answer the code put off is the NEXT pass's, with that pass's model.
    if (only) queue.jobs.push(...taken.filter((j) => !only.includes((j.data as { kind?: string }).kind ?? '')));
    for (const job of only ? taken.filter((j) => only.includes((j.data as { kind?: string }).kind ?? '')) : taken) {
      const when = plus(at, 3_000);
      if (job.name === JOB_AGENT_EVENT && (job.data as { kind?: string }).kind === 'case_answer' && story.relayModel) {
        clock(when);
        await handleCaseAnswer(job.data as AgentCaseAnswerJob, { callModel: story.relayModel, now: () => when });
      } else if (job.name === JOB_AGENT_INBOUND && story.inboundModel) {
        clock(when);
        await handleInbound(job.data as AgentInboundJob, { callModel: story.inboundModel, now: () => when });
      } else if (job.name === JOB_AGENT_EVENT && (job.data as { kind?: string }).kind === 'case_route') {
        clock(when);
        await handleCaseRoute(job.data as AgentCaseRouteJob, when);
      } else if (job.name === JOB_AGENT_EVENT && (job.data as { kind?: string }).kind === 'case_closed') {
        clock(when);
        await handleCaseClosed(job.data as AgentCaseClosedJob);
      } else continue;
      await restamp(when);
      await phones(when);
    }
  }

  /** Time passes: the pump and the minute sweep — every minute at first, then every `coarse` minutes. */
  async function passes(until: Date, opts: { dense?: number; coarse?: number } = {}): Promise<void> {
    const dense = plus(at, (opts.dense ?? 5) * MIN).getTime();
    while (at.getTime() < until.getTime()) {
      const next = new Date(Math.min(until.getTime(), at.getTime() + (at.getTime() < dense ? MIN : (opts.coarse ?? 20) * MIN)));
      await pump(plus(at, 1000), next);
      at = next;
      clock(at);
      await agentSweep(at);
      await restamp(at);
      await phones(at);
      await jobsRun();
    }
  }

  /** The customer's line, stored as the listener stores it; no run yet. */
  async function says(when: Date, line: string, opts: { media?: 'voice' | 'file' } = {}): Promise<bigint> {
    if (when.getTime() > at.getTime()) await passes(when);
    at = when;
    clock(when);
    msgSeq += 1n;
    const anchor = msgSeq;
    const [row] = await db
      .insert(tgMessages)
      .values({
        ...(await whose()),
        managerUserId: ids.seat,
        peerId: peer,
        tgMessageId: anchor,
        direction: 'in',
        body: line,
        hasMedia: Boolean(opts.media),
        sentAt: when,
      })
      .returning({ id: tgMessages.id });
    if (opts.media)
      await db.insert(attachments).values({
        entityType: 'tg_message',
        entityId: row!.id,
        kind: 'file',
        storageKey: `agent-story/${suffix}/${row!.id}`,
        fileName: opts.media === 'voice' ? 'voice_1.oga' : 'invoice.pdf',
        contentType: opts.media === 'voice' ? 'audio/ogg' : 'application/pdf',
        sizeBytes: 10,
        uploadedBy: ids.seat,
      });
    return anchor;
  }

  /** The customer corrects a line of his — stored as the listener stores an edit; no run. */
  async function edits(line: bigint, body: string, when: Date): Promise<void> {
    if (when.getTime() > at.getTime()) await passes(when);
    at = when;
    clock(when);
    await db
      .update(tgMessages)
      .set({ body, editedAt: when })
      .where(and(eq(tgMessages.managerUserId, ids.seat), eq(tgMessages.peerId, peer), eq(tgMessages.tgMessageId, line)));
  }

  /** …and takes one back. */
  async function takesBack(line: bigint, when: Date): Promise<void> {
    if (when.getTime() > at.getTime()) await passes(when);
    at = when;
    clock(when);
    const [row] = await db
      .select({ id: tgMessages.id })
      .from(tgMessages)
      .where(and(eq(tgMessages.managerUserId, ids.seat), eq(tgMessages.peerId, peer), eq(tgMessages.tgMessageId, line)));
    await db.insert(tgMessageFlags).values({ messageId: row!.id, deletedAt: when }).onConflictDoUpdate({ target: tgMessageFlags.messageId, set: { deletedAt: when } });
  }

  async function runs(anchor: bigint, when: Date, m: CallModel, attempt?: number) {
    at = when;
    clock(when);
    const out = await handleInbound(
      { managerUserId: ids.seat, peerId: String(peer), anchorTgMessageId: String(anchor), origin: 'live', ...(attempt ? { attempt } : {}) },
      { callModel: m, now: () => when },
    );
    await restamp(when);
    await phones(when);
    await jobsRun();
    return out;
  }

  /** The customer writes at `when`; the run answers twelve seconds later. */
  async function customer(when: Date, line: string, m: CallModel, opts: { media?: 'voice' | 'file' } = {}) {
    const anchor = await says(when, line, opts);
    const out = await runs(anchor, plus(when, 12_000), m);
    return { anchor, out, draftId: out.outcome === 'draft' ? out.draftId : null };
  }

  /** A press of the card by a person, as the bot's door makes it — with the digest the card carries. */
  async function presses(what: 'send' | 'reject' | 'human' | 'edit', draftId: string, by: Actor, when: Date) {
    if (when.getTime() > at.getTime()) await passes(when);
    at = when;
    clock(when);
    const digest = ((await draft(draftId)).policy as { digest?: string }).digest;
    const r = await decideDraft(by as never, draftId, what, digest ? { digest } : {}, { actorId: by.id });
    await restamp(when);
    await phones(when);
    return r;
  }

  /** ✏️ and the words typed after it. */
  async function rewrites(draftId: string, text: string, by: Actor, when: Date) {
    await presses('edit', draftId, by, when);
    const r = await submitOwnText(by as never, draftId, text, { actorId: by.id });
    await restamp(when);
    await phones(when);
    return r;
  }

  /** ✍️ on the question's card and his words; `m` writes the relay five seconds later (null: the job is left queued). */
  async function answersCase(caseId: string, text: string, by: Actor, when: Date, m: CallModel | null) {
    if (when.getTime() > at.getTime()) await passes(when);
    at = when;
    clock(when);
    const press = await agentPress(by.id, 'i', caseId, undefined);
    botSeq += 1;
    queue.jobs.length = 0;
    const receipt = await agentText(by.id, { kind: 'agent_case', payload: { caseId } }, text, botSeq);
    await restamp(when);
    const job = queue.jobs.find((x) => x.name === JOB_AGENT_EVENT)?.data as AgentCaseAnswerJob | undefined;
    if (!job || !m) return { press, receipt, job: job ?? null, out: null };
    queue.jobs.splice(queue.jobs.findIndex((x) => x.data === job), 1);
    at = plus(when, 5_000);
    clock(at);
    const out = await handleCaseAnswer(job, { callModel: m, now: () => at });
    await restamp(at);
    await phones(at);
    await jobsRun(['case_route', 'case_closed']);
    return { press, receipt, job, out };
  }

  /** A person's own line into the chat from the AI's phone. */
  async function byHand(body: string, when: Date): Promise<void> {
    if (when.getTime() > at.getTime()) await passes(when);
    at = when;
    clock(when);
    msgSeq += 1n;
    await db.insert(tgMessages).values({
      ...(await whose()),
      managerUserId: ids.seat,
      peerId: peer,
      tgMessageId: msgSeq,
      direction: 'out',
      body,
      sentAt: when,
    });
    await retireOnHumanReply(ids.seat, peer, msgSeq);
    await restamp(when);
    await phones(when);
  }

  /** Anything else done at `when` — a press of a button this file has no name for — between two steps of the story. */
  async function does<T>(when: Date, what: () => Promise<T>): Promise<T> {
    if (when.getTime() > at.getTime()) await passes(when);
    at = when;
    clock(when);
    const out = await what();
    await restamp(when);
    await phones(when);
    return out;
  }

  async function draft(id: string) {
    const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, id));
    return d!;
  }
  async function verdict(draftId: string) {
    const [v] = await db.select().from(agentAutoVerdicts).where(eq(agentAutoVerdicts.draftId, draftId));
    return v ?? null;
  }
  function drafts() {
    return db.select().from(agentDrafts).where(eq(agentDrafts.peerId, peer)).orderBy(agentDrafts.createdAt, agentDrafts.id);
  }
  async function live() {
    return (await drafts()).find((d) => d.status === 'pending' || d.status === 'editing') ?? null;
  }
  function cases() {
    return db.select().from(agentCases).where(eq(agentCases.managerUserId, ids.seat)).orderBy(agentCases.askedAt);
  }
  function outbox(draftId?: string) {
    return db
      .select()
      .from(agentOutbox)
      .where(draftId ? eq(agentOutbox.draftId, draftId) : eq(agentOutbox.peerId, peer))
      .orderBy(agentOutbox.queuedAt, sql`agent_outbox.part_no`);
  }
  /** The text of a draft's card on a person's phone now. */
  async function cardOf(draftId: string, userId = ids.boss): Promise<string> {
    const [n] = await db
      .select({ payload: notifications.payload })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
    return String((n?.payload as { text?: string } | undefined)?.text ?? '');
  }
  async function noticesOf(userId = ids.boss): Promise<string[]> {
    const rows = await db
      .select({ payload: notifications.payload })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentNotice')))
      .orderBy(notifications.createdAt, notifications.id);
    return rows.map((r) => String((r.payload as { text?: string }).text ?? ''));
  }

  return story;
}
