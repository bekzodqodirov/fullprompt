import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { clients, clientSms } from '../../platform/db/schema';
import { clearSignal, raiseSignal } from '../../platform/diagnostics/signals';
import { logger } from '../../platform/logger';
import { SETTINGS_AUDIT_ID } from '../../platform/settings/service';
import { sendSms, smsConfigured, smsFate, type SmsAnswer } from '../../platform/sms/provider';
import { smsBody, smsHour, smsPhoneOf, smsTextValid, uzbekNumber, type SmsError, type SmsOutcome } from './text';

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
}

const textOf = (raw: unknown): string | null => (typeof raw === 'string' && smsTextValid(raw) ? raw : null);

export async function smsConfig(): Promise<SmsConfig> {
  const rows = (await db.execute(sql`SELECT value FROM settings WHERE key = ${KEY}`)) as unknown as { value: unknown }[];
  const v = (rows[0]?.value ?? {}) as Partial<Record<keyof SmsConfig, unknown>>;
  return { on: v.on === true, text: textOf(v.text) };
}

export type SaveSmsRefusal = 'bad_text' | 'not_configured' | 'no_text';
export async function saveSmsConfig(next: SmsConfig, ctx: AuditContext): Promise<SaveSmsRefusal | null> {
  if (next.text !== null && !smsTextValid(next.text)) return 'bad_text';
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
    if (!(await clientSmsReady()) || !(await smsConfig()).on) return 'off';
    const [client] = await db.select({ phones: clients.phones }).from(clients).where(eq(clients.id, clientId));
    if (!client) return 'failed';
    const phone = smsPhoneOf(client.phones);
    if (!phone) return 'no_phone';
    const notBefore = smsHour(now);
    await db
      .insert(clientSms)
      .values({ clientId, kind: 'auto', phone, notBefore, queuedBy: actorId })
      .onConflictDoNothing();
    return notBefore > now ? 'morning' : 'queued';
  } catch (err) {
    logger.error({ err, clientId }, '[client-sms] not queued');
    return 'failed';
  }
}

export type HandOutcome = 'sent' | 'too_soon' | 'forbidden' | 'server_behind' | SmsError;
/** How long a second press waits: two people on one card, or an impatient thumb, must not pay twice. */
const AGAIN_MS = 10 * 60_000;

/** «SMS yuborish» on the card. One still waiting for the morning IS the one sent; never a second beside it. */
export async function sendClientSmsByHand(clientId: string, actorId: string): Promise<HandOutcome> {
  if (!(await clientSmsReady())) return 'server_behind';
  if (!smsConfigured()) return 'not_configured';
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
      .where(and(eq(clientSms.clientId, clientId), inArray(clientSms.status, ['pending', 'sending', 'sent', 'delivered', 'unknown'])))
      .orderBy(desc(clientSms.createdAt))
      .limit(1);
    if (last?.status === 'pending') return { id: last.id };
    const asked = last?.sentAt ?? last?.claimedAt ?? last?.createdAt;
    if (last?.status === 'sending' || (asked && Date.now() - asked.getTime() < AGAIN_MS)) return 'too_soon' as const;
    const [row] = await tx
      .insert(clientSms)
      .values({ clientId, kind: 'hand', phone, queuedBy: actorId })
      .returning({ id: clientSms.id });
    return { id: row!.id };
  });
  if (typeof picked === 'string') return picked;
  return deliver(picked.id);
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
const REAL = { send: sendSms, fate: smsFate };
let service: { send: typeof sendSms; fate: typeof smsFate } = REAL;
export function __setSmsService(next: Partial<typeof REAL> | null): void {
  service = { ...REAL, ...next };
}

export const SMS_SIGNAL = 'sms:stopped';
/** A fault of the account stops every SMS, not one: a new code's own waits for it this long. */
const WAIT_FOR_US_MS = 3 * 86_400_000;
const RETRY_MS = 15 * 60_000;
/** An unclear answer is asked again soon, and not for ever. */
const UNSURE_MS = 2 * 60_000;
const UNSURE_TRIES = 6;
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
  const again = (error: SmsError, ms: number) => settle({ status: 'pending', error, notBefore: new Date(Date.now() + ms) });

  let answer: SmsAnswer | { ok: false; why: 'not_configured'; detail: null } = { ok: false, why: 'not_configured', detail: null };
  let { phone, body } = row;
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
      if (body === null) {
        const live = smsPhoneOf(client.phones);
        if (!live) return await fail('no_phone');
        phone = live;
      }
    }
    if (smsConfigured()) {
      if (body === null) {
        const { text } = await smsConfig();
        // Fixed before the service hears of it: every later try must repeat these exact words to this very number.
        body = text === null ? null : smsBody(text, code);
        if (body !== null) await settle({ phone, body });
      }
      if (body !== null) answer = await service.send({ key: row.sendKey, phone, text: body });
    }
  } catch (err) {
    logger.error({ err, id }, '[client-sms] not sent');
    await again('later', RETRY_MS);
    return 'later';
  }
  if (answer.ok) {
    await settle({ status: 'sent', sentAt: new Date(), error: null, providerRef: answer.ref });
    await clearSignal(SMS_SIGNAL);
    return 'sent';
  }
  if (answer.why === 'unsure') {
    if (row.attempts >= UNSURE_TRIES) await settle({ status: 'unknown', error: 'unknown' });
    else await again('unsure', UNSURE_MS);
    return 'unsure';
  }
  // Only a new code's own waits: a person who pressed is told, and presses again.
  const waits = row.kind === 'auto' && answer.why !== 'rejected' && Date.now() - row.createdAt.getTime() < WAIT_FOR_US_MS;
  if (waits) {
    // Nothing was sent: the next try is a new message, with whatever the card and the text say by then.
    await settle({ body: null, sendKey: randomUUID() });
    await again(answer.why, RETRY_MS);
  }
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
    .set({ status: 'pending', error: 'unsure' })
    .where(and(eq(clientSms.status, 'sending'), sql`${clientSms.claimedAt} < now() - ${`${LOST_MS} milliseconds`}::interval`));
  const due = and(eq(clientSms.status, 'pending'), sql`${clientSms.notBefore} <= ${now.toISOString()}::timestamptz`);
  // Switched off with some still waiting: they are not kept for the day it is switched on again.
  if (!(await smsConfig()).on) {
    await db.update(clientSms).set({ status: 'failed', error: 'off' }).where(and(due, eq(clientSms.kind, 'auto'), sql`${clientSms.error} IS DISTINCT FROM 'unsure'`));
  }
  const rows = await db.select({ id: clientSms.id }).from(clientSms).where(due).orderBy(clientSms.createdAt).limit(100);
  let sent = 0;
  for (const { id } of rows) {
    const outcome = await deliver(id);
    if (outcome === 'sent') sent += 1;
    // The account itself is refused, or nobody answers: the rest would only meet the same.
    if (outcome === 'key' || outcome === 'balance' || outcome === 'not_configured' || outcome === 'later') break;
  }
  await checkDelivered();
  return sent;
}

/** «Did it reach the phone», asked for a day, each ten minutes. */
async function checkDelivered(): Promise<void> {
  if (!smsConfigured()) return;
  const rows = await db
    .select({ id: clientSms.id, ref: clientSms.providerRef })
    .from(clientSms)
    .where(
      and(
        eq(clientSms.status, 'sent'),
        isNotNull(clientSms.providerRef),
        sql`${clientSms.sentAt} > now() - interval '1 day'`,
        sql`(${clientSms.checkedAt} IS NULL OR ${clientSms.checkedAt} < now() - interval '10 minutes')`,
      ),
    )
    .orderBy(clientSms.sentAt)
    .limit(20);
  for (const { id, ref } of rows) {
    const fate = await service.fate(ref!);
    await db
      .update(clientSms)
      .set({
        checkedAt: new Date(),
        ...(fate === 'delivered' ? { status: 'delivered' as const } : fate === 'failed' ? { status: 'failed' as const, error: 'undelivered' } : {}),
      })
      .where(and(eq(clientSms.id, id), eq(clientSms.status, 'sent')));
  }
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
