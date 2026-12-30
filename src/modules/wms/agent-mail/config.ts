import { sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { aiConfigured } from '../../platform/ai/model';
import { db } from '../../platform/db/client';
import { mailAccount } from '../../platform/mail/transport';
import { SETTINGS_AUDIT_ID } from '../../platform/settings/service';
import { mayRunAgent, readAgentConfig } from '../agent/config';
import { designatedRows } from '../agent/designations';

/**
 * The AI's mailbox (the owner, 2026-12-30: «ai agentni emailga ulashimiz kerak … zaproslarga usha yerda javob
 * bersin»). Ships switched off: the address stands in the server's `.env`, the switch and the signature on the page.
 */
let ready = false;
/** Is 0179 there? Remembered once it is. */
export async function mailReady(): Promise<boolean> {
  if (ready) return true;
  const rows = (await db.execute(sql`SELECT to_regclass('public.mail_drafts') IS NOT NULL AS ok`)) as unknown as { ok: boolean }[];
  ready = rows[0]?.ok === true;
  return ready;
}

export const MAIL_PAGE = '/suhbatlar/pochta';
export const mailPageUrl = (threadId?: string): string =>
  `${(process.env.APP_URL ?? '').replace(/\/$/u, '')}${MAIL_PAGE}${threadId ? `/${threadId}` : ''}`;

export interface MailConfig {
  on: boolean;
  /** Answers go without a person's ✅ — only the ones nothing speaks against (`mayGoAlone`). */
  auto: boolean;
  /** What stands under every letter. */
  signature: string;
}
export const FIRST_SIGNATURE = 'GSR LOGISTICS';
export const SIGNATURE_MAX = 500;

/** One settings row, changed on the mail page alone — so not in SETTING_DEFAULTS, which /admin/settings draws as boxes. */
const KEY = 'agent_mail';

export async function mailConfig(): Promise<MailConfig> {
  const rows = (await db.execute(sql`SELECT value FROM settings WHERE key = ${KEY}`)) as unknown as { value: unknown }[];
  const v = (rows[0]?.value ?? {}) as Partial<Record<keyof MailConfig, unknown>>;
  return { on: v.on === true, auto: v.auto === true, signature: typeof v.signature === 'string' ? v.signature : FIRST_SIGNATURE };
}

export type SaveMailRefusal = 'not_configured' | 'no_ai' | 'no_owner' | 'bad_signature';
export async function saveMailConfig(next: MailConfig, ctx: AuditContext): Promise<SaveMailRefusal | null> {
  if (next.signature.length > SIGNATURE_MAX) return 'bad_signature';
  if (next.on) {
    if (!mailAccount()) return 'not_configured';
    if (!aiConfigured()) return 'no_ai';
    if (!(await readAgentConfig())?.ownerUserId) return 'no_owner';
  }
  const before = await mailConfig();
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO settings (key, value, updated_by, updated_at)
      VALUES (${KEY}, ${JSON.stringify(next)}::text::jsonb, ${ctx.actorId}::uuid, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
    await writeAudit(tx, ctx, { entityType: 'settings', entityId: SETTINGS_AUDIT_ID, action: 'update', before: { [KEY]: before }, after: { [KEY]: next } });
  });
  return null;
}

/** Who reads the letters and answers them: whoever opens the AI page, and the pair who speak for the AI. */
export async function mayReadMail(actor: { id: string; roles: readonly string[] }): Promise<boolean> {
  if (mayRunAgent(actor, await readAgentConfig())) return true;
  return (await designatedRows('supervisor', db)).some((row) => row.userId === actor.id);
}
