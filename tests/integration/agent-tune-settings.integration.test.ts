import 'dotenv/config';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import { agentConfig, auditLog, roles, settings, userRoles, users } from '@/modules/platform/db/schema';
import {
  readAgentEscalateMinutes,
  readAgentHoldingOn,
  readAgentTurnMaxParts,
  readAgentWorkTime,
} from '@/modules/platform/settings/service';
import { __restoreAgentConfig, readAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { holdingFor } from '@/modules/wms/agent/holding';
import {
  SignalSettingError,
  setEscalateMinutes,
  setHoldingOn,
  setTurnMaxParts,
  setWorkTime,
} from '@/modules/wms/agent/signal-settings';
import { kimgaPanel } from '@/modules/wms/agent/signal-page';

/**
 * Stage 1b's five tuning keys get their writers and their boxes (STAGE-1B-1C.md §3.4: «through `mayTuneAuto`, as 1a's
 * hold keys»). /admin/settings has shown them read-only since the kernel and promised «/suhbatlar/ai da
 * o'zgartiriladi»; this file is that door against a real database:
 *
 *  - who may tune — the layer's holder or a super_admin, nobody else (`mayTuneAuto`);
 *  - a value its key's shape refuses is refused in its own words, and NOTHING is written (both halves of «Ish vaqti»
 *    included: a good start with a bad day writes neither);
 *  - a phone's «09:00 – 19:00» is the stored «09:00-19:00» (the avia days' fold), never a guess at another time;
 *  - a save that moves nothing writes nothing — no row, no audit line (#502), and a value typed into the table by hand
 *    as text is not a change either;
 *  - one save, ONE audit row, naming exactly the keys that moved;
 *  - what the page's boxes start from is what the machine obeys: the holding gate reads the switch through the page's
 *    own reader (#513), so a hand-typed "true" the box shows ticked is ticked for `holdingFor` too.
 *
 * The nine keys and agent_config are CONFIGURATION (#183): put back in afterAll. Fixture users are deactivated, never
 * deleted (the audit FK). Every audit read is bound to a user minted by this run (#1883).
 */

const SUFFIX = String(Date.now()).slice(-6);
const KEYS = ['agent_escalate_minutes', 'agent_work_hours', 'agent_work_days', 'agent_turn_max_parts', 'agent_holding_on',
  'agent_quote_card', 'agent_quote_valid_days', 'agent_quote_pdf', 'agent_low_quote_keep_usd', 'agent_discount_buttons'] as const;

const ids = { holder: '', boss: '', plain: '' };
let superRoleId = '';
let configSnapshot: AgentConfig | null = null;
let stored: (typeof settings.$inferSelect)[] = [];

async function minted(label: string, n: number): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99893${SUFFIX}${String(n).padStart(2, '0')}`, fullName: `Sozlash ${label} ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  return u!.id;
}

const holder = () => ({ id: ids.holder, roles: [] as string[] });
const boss = () => ({ id: ids.boss, roles: ['super_admin'] });
const plain = () => ({ id: ids.plain, roles: [] as string[] });
const ctxOf = (actor: { id: string }) => ({ actorId: actor.id });

const refusedWith = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return 'not refused';
  } catch (err) {
    return err instanceof SignalSettingError ? err.code : 'other';
  }
};

/** The five keys' rows as they stand — `{}` for a key that has no row (its default reads). */
async function rows(): Promise<Record<string, unknown>> {
  const found = await db.select({ key: settings.key, value: settings.value }).from(settings).where(inArray(settings.key, [...KEYS]));
  return Object.fromEntries(found.map((r) => [r.key, r.value]));
}

/**
 * The five rows as postgres holds them — the jsonb's own text and who last wrote it. Read raw because drizzle's jsonb
 * reader parses a string twice: a stored "30" (text) comes back as the number 30, so only the row's text can show
 * whether a save rewrote it.
 */
async function rawRows(): Promise<Record<string, { text: string; by: string | null }>> {
  const found = (await db.execute(
    sql`select key, value::text as text, updated_by as by from settings where key in (${sql.join(KEYS.map((k) => sql`${k}`), sql`, `)})`,
  )) as unknown as { key: string; text: string; by: string | null }[];
  return Object.fromEntries(found.map((r) => [r.key, { text: r.text, by: r.by }]));
}

/** A row exactly as a person typing into the table leaves it: its own jsonb text, nobody's name on it. */
async function typedByHand(key: (typeof KEYS)[number], jsonText: string): Promise<void> {
  await db.execute(sql`insert into settings (key, value) values (${key}, ${jsonText}::jsonb)`);
}

/** This run's settings audit rows by one person, oldest first. */
async function auditsBy(actorId: string) {
  return db
    .select({ before: auditLog.before, after: auditLog.after })
    .from(auditLog)
    .where(and(eq(auditLog.entityType, 'settings'), eq(auditLog.actorId, actorId)))
    .orderBy(sql`${auditLog.createdAt} ASC`);
}

/**
 * The rows a test writes itself: the holder's earlier tests audited too, and `audit_log` takes no DELETE, so each test
 * marks where it starts and reads only what came after.
 */
async function auditsFrom(actorId: string) {
  const mark = (await auditsBy(actorId)).length;
  return async () => (await auditsBy(actorId)).slice(mark);
}

beforeAll(async () => {
  configSnapshot = await readAgentConfig();
  stored = await db.select().from(settings).where(inArray(settings.key, [...KEYS]));
  ids.holder = await minted('egasi', 1);
  ids.boss = await minted('rahbar', 2);
  ids.plain = await minted('oddiy', 3);
  const r = await db.query.roles.findFirst({ where: eq(roles.code, 'super_admin') });
  superRoleId = r!.id;
  await db.insert(userRoles).values({ userId: ids.boss, roleId: superRoleId });
  await db.update(agentConfig).set({ ownerUserId: ids.holder }).where(eq(agentConfig.id, 1));
});

beforeEach(async () => {
  // Every test starts from the shipped defaults: no row for any of the five.
  await db.delete(settings).where(inArray(settings.key, [...KEYS]));
});

afterAll(async () => {
  await __restoreAgentConfig(configSnapshot);
  await db.delete(settings).where(inArray(settings.key, [...KEYS]));
  if (stored.length > 0) await db.insert(settings).values(stored);
  const fixture = [ids.holder, ids.boss, ids.plain].filter(Boolean);
  if (superRoleId) await db.delete(userRoles).where(and(eq(userRoles.roleId, superRoleId), inArray(userRoles.userId, fixture)));
  if (fixture.length > 0) await db.update(users).set({ active: false }).where(inArray(users.id, fixture));
});

describe('who may tune stage 1b (`mayTuneAuto`)', () => {
  it('a colleague who is neither the holder nor a super_admin is refused at every box, and nothing is written', async () => {
    expect(await refusedWith(() => setEscalateMinutes(plain(), '20', ctxOf(plain())))).toBe('forbidden');
    expect(await refusedWith(() => setWorkTime(plain(), { hours: '08:00-17:00', days: '1-5' }, ctxOf(plain())))).toBe('forbidden');
    expect(await refusedWith(() => setTurnMaxParts(plain(), '1', ctxOf(plain())))).toBe('forbidden');
    expect(await refusedWith(() => setHoldingOn(plain(), false, ctxOf(plain())))).toBe('forbidden');
    expect(await rows()).toEqual({});
    expect(await auditsBy(ids.plain)).toEqual([]);
  });

  it('the holder (no role at all) and a super_admin (not the holder) both may', async () => {
    expect(await setEscalateMinutes(holder(), '20', ctxOf(holder()))).toBe(20);
    expect(await setTurnMaxParts(boss(), '2', ctxOf(boss()))).toBe(2);
    expect(await readAgentEscalateMinutes()).toBe(20);
    expect(await readAgentTurnMaxParts()).toBe(2);
  });

  it('the page offers the boxes to exactly those two — and starts them from what is stored', async () => {
    await setEscalateMinutes(holder(), '45', ctxOf(holder()));
    await setWorkTime(holder(), { hours: '08:30-18:00', days: '1-5' }, ctxOf(holder()));
    const asHolder = await kimgaPanel(holder(), { ownerUserId: ids.holder });
    expect([asHolder.tuneEditable, asHolder.escalateMinutes, asHolder.workTime]).toEqual([true, 45, { hours: '08:30-18:00', days: '1-5' }]);
    // The holder tunes; naming the AI's people stays a super_admin's (`mayGovernAgent`).
    expect(asHolder.editable).toBe(false);
    expect((await kimgaPanel(boss(), { ownerUserId: ids.holder })).tuneEditable).toBe(true);
    expect((await kimgaPanel(plain(), { ownerUserId: ids.holder })).tuneEditable).toBe(false);
  });
});

describe('a shape its key refuses is refused in its own words, and nothing is written', () => {
  it('the deputy’s minutes: whole, 5 to 240', async () => {
    for (const bad of ['4', '241', '1.5', '05', '', 'o‘n besh', '-15']) {
      expect(await refusedWith(() => setEscalateMinutes(holder(), bad, ctxOf(holder()))), bad).toBe('bad_escalate');
    }
    expect(await rows()).toEqual({});
    expect(await setEscalateMinutes(holder(), ' 5 ', ctxOf(holder()))).toBe(5);
    expect(await setEscalateMinutes(holder(), '240', ctxOf(holder()))).toBe(240);
  });

  it('the working time: each half in its own words, and a bad half writes the good one neither', async () => {
    const audits = await auditsFrom(ids.holder);
    for (const bad of ['19:00-09:00', '09:00-09:00', '9-19', '24:00-25:00', '09:00', '9:00-19:00']) {
      expect(await refusedWith(() => setWorkTime(holder(), { hours: bad, days: '1-5' }, ctxOf(holder()))), bad).toBe('bad_work_hours');
    }
    for (const bad of ['6-1', '0-5', '1-8', '1', 'Du-Sha']) {
      expect(await refusedWith(() => setWorkTime(holder(), { hours: '08:00-17:00', days: bad }, ctxOf(holder()))), bad).toBe('bad_work_days');
    }
    expect(await rows()).toEqual({});
    expect(await audits()).toEqual([]);
  });

  it('a phone’s dashes and spaces are the stored shape; Sunday alone and the whole week are shapes too', async () => {
    expect(await setWorkTime(holder(), { hours: ' 08:30 – 18:00 ', days: '1 — 5' }, ctxOf(holder()))).toEqual({ hours: '08:30-18:00', days: '1-5' });
    expect(await rows()).toEqual({ agent_work_hours: '08:30-18:00', agent_work_days: '1-5' });
    expect(await readAgentWorkTime()).toEqual({ hours: { startMin: 510, endMin: 1080 }, days: { from: 1, to: 5 } });
    expect(await setWorkTime(holder(), { hours: '00:00-23:59', days: '7-7' }, ctxOf(holder()))).toEqual({ hours: '00:00-23:59', days: '7-7' });
    expect(await setWorkTime(holder(), { hours: '09:00-19:00', days: '1-7' }, ctxOf(holder()))).toEqual({ hours: '09:00-19:00', days: '1-7' });
  });

  it('the messages a reply may take: 1, 2 or 3', async () => {
    for (const bad of ['0', '4', '1.5', '', 'uch']) {
      expect(await refusedWith(() => setTurnMaxParts(holder(), bad, ctxOf(holder()))), bad).toBe('bad_turn_parts');
    }
    expect(await rows()).toEqual({});
    expect(await setTurnMaxParts(holder(), '1', ctxOf(holder()))).toBe(1);
    expect(await readAgentTurnMaxParts()).toBe(1);
  });

  it('the holding line stores a boolean, and only `true` is on', async () => {
    expect(await setHoldingOn(holder(), false, ctxOf(holder()))).toBe(false);
    expect((await rows()).agent_holding_on).toBe(false);
    expect(await readAgentHoldingOn()).toBe(false);
    expect(await setHoldingOn(holder(), true, ctxOf(holder()))).toBe(true);
    expect((await rows()).agent_holding_on).toBe(true);
    expect(await readAgentHoldingOn()).toBe(true);
  });
});

describe('what is written: only what moved, in one audit row', () => {
  it('a save that moves nothing writes nothing — no row, no audit line', async () => {
    const audits = await auditsFrom(ids.holder);
    // The shipped defaults, posted back exactly as the boxes show them.
    await setEscalateMinutes(holder(), '15', ctxOf(holder()));
    await setWorkTime(holder(), { hours: '09:00-19:00', days: '1-6' }, ctxOf(holder()));
    await setTurnMaxParts(holder(), '3', ctxOf(holder()));
    await setHoldingOn(holder(), true, ctxOf(holder()));
    expect(await rows()).toEqual({});
    expect(await audits()).toEqual([]);
  });

  it('a value typed into the table by hand as text is the same value, not a change', async () => {
    const audits = await auditsFrom(ids.holder);
    await typedByHand('agent_escalate_minutes', '"30"');
    await typedByHand('agent_holding_on', '"false"');
    await typedByHand('agent_work_hours', '"08:30-18:00"');
    expect(await readAgentEscalateMinutes()).toBe(30);
    expect(await readAgentHoldingOn()).toBe(false);
    await setEscalateMinutes(holder(), '30', ctxOf(holder()));
    await setHoldingOn(holder(), false, ctxOf(holder()));
    await setWorkTime(holder(), { hours: '08:30 – 18:00', days: '1-6' }, ctxOf(holder()));
    // Untouched: the same text, still nobody's.
    expect(await rawRows()).toEqual({
      agent_escalate_minutes: { text: '"30"', by: null },
      agent_holding_on: { text: '"false"', by: null },
      agent_work_hours: { text: '"08:30-18:00"', by: null },
    });
    expect(await audits()).toEqual([]);
  });

  it('one save, one audit row, naming exactly the keys that moved (the days stayed, so the days are not in it)', async () => {
    const audits = await auditsFrom(ids.holder);
    await setWorkTime(holder(), { hours: '08:30-18:00', days: '1-6' }, ctxOf(holder()));
    expect(await rows()).toEqual({ agent_work_hours: '08:30-18:00' });
    expect(await audits()).toEqual([{ before: { agent_work_hours: '09:00-19:00' }, after: { agent_work_hours: '08:30-18:00' } }]);
    // Both halves moved: one row, both keys.
    await setWorkTime(holder(), { hours: '10:00-20:00', days: '2-6' }, ctxOf(holder()));
    expect(await audits()).toEqual([
      { before: { agent_work_hours: '09:00-19:00' }, after: { agent_work_hours: '08:30-18:00' } },
      {
        before: { agent_work_hours: '08:30-18:00', agent_work_days: '1-6' },
        after: { agent_work_hours: '10:00-20:00', agent_work_days: '2-6' },
      },
    ]);
  });

  it('a value nobody can read shows its default, and saving the default repairs it', async () => {
    await typedByHand('agent_escalate_minutes', '"7.5"');
    await typedByHand('agent_work_days', '"Du-Sha"');
    // What the box starts from is what the escalation obeys: the default, never the unreadable text.
    expect(await readAgentEscalateMinutes()).toBe(15);
    const panel = await kimgaPanel(holder(), { ownerUserId: ids.holder });
    expect([panel.escalateMinutes, panel.workTime]).toEqual([15, { hours: '09:00-19:00', days: '1-6' }]);
    await setEscalateMinutes(holder(), '15', ctxOf(holder()));
    await setWorkTime(holder(), { hours: '09:00-19:00', days: '1-6' }, ctxOf(holder()));
    expect(await rawRows()).toEqual({
      agent_escalate_minutes: { text: '15', by: ids.holder },
      agent_work_days: { text: '"1-6"', by: ids.holder },
    });
  });
});

describe('the holding gate obeys the switch the page shows (#513)', () => {
  // `holdingFor`'s second question is the switch; anyone but the agent's holder then stops at `agent_off`, so the
  // answer says which way the switch was read without arming anything.
  const ask = () => ({ key: 'question' as const, locale: 'uz' as const, managerUserId: ids.plain, peerId: BigInt(`93${SUFFIX}01`), now: new Date(), beside: 0 });

  it('off by the box: `off`', async () => {
    await setHoldingOn(holder(), false, ctxOf(holder()));
    expect(await holdingFor(ask())).toEqual({ ok: false, refusal: 'off' });
  });

  it('a value nobody can read is the default for both — the box shows it ticked, so the gate is on', async () => {
    // Before the one reader the gate asked «is it exactly true?» and stopped here while the box stood ticked.
    await typedByHand('agent_holding_on', '"ha"');
    expect(await readAgentHoldingOn()).toBe(true);
    expect(await holdingFor(ask())).toEqual({ ok: false, refusal: 'agent_off' });
    await db.execute(sql`update settings set value = '1'::jsonb where key = 'agent_holding_on'`);
    expect(await readAgentHoldingOn()).toBe(true);
    expect(await holdingFor(ask())).toEqual({ ok: false, refusal: 'agent_off' });
  });

  it('a hand-typed "false" is off for both', async () => {
    await typedByHand('agent_holding_on', '"false"');
    expect(await readAgentHoldingOn()).toBe(false);
    expect(await holdingFor(ask())).toEqual({ ok: false, refusal: 'off' });
  });

  it('no row at all is the shipped «on» for both', async () => {
    expect(await readAgentHoldingOn()).toBe(true);
    expect(await holdingFor(ask())).toEqual({ ok: false, refusal: 'agent_off' });
  });
});
