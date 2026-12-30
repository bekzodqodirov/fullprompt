import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { clients, clientSms } from '../../platform/db/schema';
import { clearSignal, raiseSignal } from '../../platform/diagnostics/signals';
import { logger } from '../../platform/logger';
import { SETTINGS_AUDIT_ID } from '../../platform/settings/service';
import { sendSms, smsConfigured, type SmsAnswer } from '../../platform/sms/provider';
import { smsBody, smsHour, SMS_HOURS, smsHoursValid, smsPhoneOf, smsTextValid, uzbekNumber, type SmsError, type SmsHours, type SmsOutcome } from './text';

/**
 * The client's SMS with their code (0178, the owner, 2026-12-30). A new code is told about by itself, once, whoever
 * opened it — a person or the AI; an old client only by the button on the card. Ships switched off.
 *
 * Called at the doors that MINT a code and never in `createClient`: the import opens the whole book through that one,
 * and would send — and pay for — 1,700 of these.
 */
let ready = false;
/** Is 0178 there? Remembered once it is. */
export async function clientSmsReady(): Promise<boolean> {
  if (ready) return true;
  const rows = (await db.execute(sql`SELECT to_regclass('public.client_sms') IS NOT NULL AS ok`)) as unknown as { ok: boolean }[];
  ready = rows[0]?.ok === true;
  return ready;
}

// ---- the switch and the approved words

/** One settings row, changed on /admin/sms alone — so not in SETTING_DEFAULTS, which /admin/settings draws as boxes. */
const KEY = 'client_sms';
export interface SmsConfig {
  on: boolean;
  /** The approved text, `{code}` where the code goes. */
  text: string | null;
  hours: SmsHours;
}

const textOf = (raw: unknown): string | null => (typeof raw === 'string' && smsTextValid(raw) ? raw : null);

export async function smsConfig(): Promise<SmsConfig> {
  const rows = (await db.execute(sql`SELECT value FROM settings WHERE key = ${KEY}`)) as unknown as { value: unknown }[];
  const v = (rows[0]?.value ?? {}) as Partial<Record<keyof SmsConfig, unknown>>;
  const hours = v.hours as SmsHours | undefined;
  return { on: v.on === true, text: textOf(v.text), hours: hours && smsHoursValid(hours) ? { from: hours.from, to: hours.to } : SMS_HOURS };
}

export type SaveSmsRefusal = 'bad_text' | 'bad_hours' | 'not_configured' | 'no_text';
export async function saveSmsConfig(next: SmsConfig, ctx: AuditContext): Promise<SaveSmsRefusal | null> {
  if (next.text !== null && !smsTextValid(next.text)) return 'bad_text';
  if (!smsHoursValid(next.hours)) return 'bad_hours';
  if (next.on && !smsConfigured()) return 'not_configured';
  if (next.on && next.text === null) return 'no_text';
  const before = await smsConfig();
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO settings (key, value, updated_by, updated_at)
      VALUES (${KEY}, ${JSON.stringify(next)}::text::jsonb, ${ctx.actorId}::uuid, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
    await writeAudit(tx, ctx, { entityType: 'settings', entityId: SETTINGS_AUDIT_ID, action: 'update', before: { [KEY]: before }, after: { [KEY]: next } });
  });
  return null;
}

// ---- queueing

/**
 * The SMS for a code just opened. Never throws: a code goes on the cartons, and a retry of the press mints a second.
 */
export async function sendNewClientSms(
  clientId: string,
  actorId: string | null,
  now: Date = new Date(),
): Promise<SmsOutcome> {
  try {
    if (!(await clientSmsReady())) return 'off';
    const config = await smsConfig();
    if (!config.on) return 'off';
    const [client] = await db.select({ phones: clients.phones }).from(clients).where(eq(clients.id, clientId));
    if (!client) return 'failed';
    const phone = smsPhoneOf(client.phones);
    if (!phone) return 'no_phone';
    const notBefore = smsHour(now, config.hours);
    await db
      .insert(clientSms)
      .values({ clientId, kind: 'auto', phone, notBefore, queuedBy: actorId })
      .onConflictDoNothing();
    return notBefore > now ? 'waiting' : 'queued';
  } catch (err) {
    logger.error({ err, clientId }, '[client-sms] not queued');
    return 'failed';
  }
}

export type HandOutcome = 'sent' | 'waiting' | 'too_soon' | 'forbidden' | 'server_behind' | SmsError;
/** How long a second press waits: two people on one card, or an impatient thumb, must not pay twice. */
const AGAIN_MS = 10 * 60_000;

/** «SMS yuborish» on the card, inside the hours; outside them it waits like a new code's. One already waiting IS the one. */
export async function sendClientSmsByHand(clientId: string, actorId: string, now: Date = new Date()): Promise<HandOutcome> {
  if (!(await clientSmsReady())) return 'server_behind';
  if (!smsConfigured()) return 'not_configured';
  const notBefore = smsHour(now, (await smsConfig()).hours);
  const picked = await db.transaction(async (tx) => {
    const [client] = await tx
      .select({ phones: clients.phones, active: clients.active })
      .from(clients)
      .where(eq(clients.id, clientId))
      .for('no key update');
    if (!client?.active) return 'inactive' as const;
    const phone = smsPhoneOf(client.phones);
    if (!phone) return 'no_phone' as const;
    const [last] = await tx
      .select()
      .from(clientSms)
      .where(and(eq(clientSms.clientId, clientId), inArray(clientSms.status, ['pending', 'sending', 'sent', 'unknown'])))
      .orderBy(desc(clientSms.createdAt))
      .limit(1);
    if (last?.status === 'pending') return { id: last.id };
    const asked = last?.sentAt ?? last?.claimedAt ?? last?.createdAt;
    if (last?.status === 'sending' || (asked && Date.now() - asked.getTime() < AGAIN_MS)) return 'too_soon' as const;
    const [row] = await tx
      .insert(clientSms)
      .values({ clientId, kind: 'hand', phone, notBefore, queuedBy: actorId })
      .returning({ id: clientSms.id });
    return { id: row!.id };
  });
  if (typeof picked === 'string') return picked;
  return notBefore > now ? 'waiting' : deliver(picked.id);
}

/** The owner's own proof, before the switch: the real template, to a number he types, with the code GS000. */
export async function sendTestSms(rawPhone: string, actorId: string): Promise<HandOutcome> {
  if (!(await clientSmsReady())) return 'server_behind';
  const phone = uzbekNumber(rawPhone);
  if (!phone) return 'no_phone';
  const [row] = await db.insert(clientSms).values({ kind: 'test', phone, queuedBy: actorId }).returning({ id: clientSms.id });
  return deliver(row!.id);
}

// ---- sending

/** The service, replaceable by a test. */
let service: typeof sendSms = sendSms;
export function __setSmsService(next: typeof sendSms | null): void {
  service = next ?? sendSms;
}

export const SMS_SIGNAL = 'sms:stopped';
/** A fault of the account stops every SMS, not one: a new code's own waits for it this long. */
const WAIT_FOR_US_MS = 3 * 86_400_000;
const RETRY_MS = 15 * 60_000;
/** The send has its own leash; a claim this old belongs to a process that died with the request out. */
const LOST_MS = 5 * 60_000;

/** Claims ONE row and sends it. */
async function deliver(id: string): Promise<HandOutcome> {
  const [row] = await db
    .update(clientSms)
    .set({ status: 'sending', claimedAt: sql`now()`, attempts: sql`${clientSms.attempts} + 1` })
    .where(and(eq(clientSms.id, id), eq(clientSms.status, 'pending')))
    .returning();
  if (!row) return 'too_soon';
  const settle = async (set: Partial<typeof clientSms.$inferInsert>) => {
    await db.update(clientSms).set(set).where(and(eq(clientSms.id, id), eq(clientSms.status, 'sending')));
  };
  const fail = async (error: SmsError): Promise<SmsError> => {
    await settle({ status: 'failed', error });
    return error;
  };
  const again = (error: SmsError) => settle({ status: 'pending', error, notBefore: new Date(Date.now() + RETRY_MS) });

  let answer: SmsAnswer | { ok: false; why: 'not_configured'; detail: null } = { ok: false, why: 'not_configured', detail: null };
  let phone = row.phone;
  try {
    let code = 'GS000';
    if (row.clientId) {
      // The card as it stands NOW: a number corrected overnight, a code opened by mistake and cancelled.
      const [client] = await db
        .select({ code: clients.clientCode, phones: clients.phones, active: clients.active })
        .from(clients)
        .where(eq(clients.id, row.clientId));
      if (!client?.active) return await fail('inactive');
      code = client.code;
      const live = smsPhoneOf(client.phones);
      if (!live) return await fail('no_phone');
      phone = live;
      if (phone !== row.phone) await settle({ phone });
    }
    const { text } = await smsConfig();
    if (smsConfigured() && text !== null) {
      // One name per attempt: after a clear refusal a new one, or the service would answer with that refusal for ever.
      const sms = { phone, text: smsBody(text, code), id: `${row.id}.${row.attempts}` };
      answer = await service(sms);
      // Under the same name a message that did go out is only confirmed: no second SMS, no second payment.
      if (!answer.ok && answer.why === 'unsure') answer = await service(sms);
    }
  } catch (err) {
    // `sendSms` throws nothing once the request is out, so this one never left.
    logger.error({ err, id }, '[client-sms] not sent');
    await again('later');
    return 'later';
  }
  if (answer.ok) {
    await settle({ status: 'sent', sentAt: new Date(), error: null, providerRef: answer.ref });
    await clearSignal(SMS_SIGNAL);
    return answer.scheduled ? 'waiting' : 'sent';
  }
  if (answer.why === 'unsure') {
    await settle({ status: 'unknown', error: 'unknown' });
    return 'unknown';
  }
  // Only a new code's own waits: a person who pressed is told, and presses again.
  const waits = row.kind === 'auto' && answer.why !== 'rejected' && Date.now() - row.createdAt.getTime() < WAIT_FOR_US_MS;
  if (waits) await again(answer.why);
  else await fail(answer.why);
  if (row.kind === 'auto' && answer.why !== 'later') await tellAdmins(answer.why, answer.detail);
  return answer.why;
}

const FAULT: Record<'not_configured' | 'key' | 'balance' | 'rejected', string> = {
  not_configured: 'SMS xizmati kaliti yoki SMS matni yozilmagan.',
  key: 'SMS xizmati kalitni qabul qilmadi yoki akkaunt bloklangan.',
  balance: 'SMS xizmati hisobida pul tugagan. To‘ldirsangiz, kutayotgan SMSlar o‘zi ketadi.',
  rejected: 'SMS xizmati matnni rad etdi: shablon tasdiqlanganini va matn unga aynan mosligini tekshiring.',
};

/** Said once while it stands; the next SMS that goes through takes it back. */
async function tellAdmins(why: keyof typeof FAULT, detail: string | null): Promise<void> {
  try {
    if (!(await raiseSignal(SMS_SIGNAL, why))) return;
    const [{ usersWithPermission }, { notifyStaffTelegram }] = await Promise.all([
      import('../../platform/notifications/service'),
      import('../../platform/notifications/staff'),
    ]);
    await notifyStaffTelegram({
      userIds: await usersWithPermission('admin.settings.manage'),
      type: 'SmsStopped',
      text: ['📱 Mijozlarga SMS ketmayapti', FAULT[why], ...(detail ? [`Xizmat javobi: ${detail}`] : []), `${(process.env.APP_URL ?? '').replace(/\/$/, '')}/admin/sms`].join('\n'),
    });
  } catch (err) {
    logger.error({ err }, '[client-sms] the fault was not told');
  }
}

/** Every minute, one message at a time. */
export async function sweepClientSms(now: Date = new Date()): Promise<number> {
  if (!(await clientSmsReady())) return 0;
  await db
    .update(clientSms)
    .set({ status: 'unknown', error: 'unknown' })
    .where(and(eq(clientSms.status, 'sending'), sql`${clientSms.claimedAt} < now() - ${`${LOST_MS} milliseconds`}::interval`));
  const due = and(eq(clientSms.status, 'pending'), sql`${clientSms.notBefore} <= ${now.toISOString()}::timestamptz`);
  const { on, hours } = await smsConfig();
  // Switched off with some still waiting: they are not kept for the day it is switched on again.
  if (!on) {
    await db.update(clientSms).set({ status: 'failed', error: 'off' }).where(and(due, eq(clientSms.kind, 'auto')));
  }
  // One put off at the end of the day, or a server that was down: still not outside the hours.
  if (smsHour(now, hours) > now) return 0;
  const rows = await db.select({ id: clientSms.id }).from(clientSms).where(due).orderBy(clientSms.createdAt).limit(100);
  let sent = 0;
  for (const { id } of rows) {
    const outcome = await deliver(id);
    if (outcome === 'sent') sent += 1;
    // The account itself is refused, or nobody answers: the rest would only meet the same.
    if (outcome === 'key' || outcome === 'balance' || outcome === 'not_configured' || outcome === 'later') break;
  }
  return sent;
}

// ---- reading

export type SmsRow = typeof clientSms.$inferSelect;

export async function smsOfClient(clientId: string, limit = 3): Promise<SmsRow[]> {
  if (!(await clientSmsReady())) return [];
  return db.select().from(clientSms).where(eq(clientSms.clientId, clientId)).orderBy(desc(clientSms.createdAt)).limit(limit);
}

export async function recentSms(limit = 30): Promise<(SmsRow & { code: string | null })[]> {
  const rows = await db
    .select({ sms: clientSms, code: clients.clientCode })
    .from(clientSms)
    .leftJoin(clients, eq(clients.id, clientSms.clientId))
    .orderBy(desc(clientSms.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r.sms, code: r.code }));
}
