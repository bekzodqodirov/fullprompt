import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { hitWords } from '../agent/card';
import { designated } from '../agent/designations';
import { mailPageUrl } from './config';
import { mailRunOf } from './types';
import type { MailDraft, MailMessage, MailThread } from './store';

/** What a person is told of a letter: who wrote, what the AI answers, what is wrong with it. */

/** Longer than this and the bot's copy would be cut: a letter is approved only where all of it can be read. */
const ANSWER_ON_CARD = 2_200;
const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`);

export const DRAFT_ERRORS: Record<string, string> = {
  ai_failed: 'AI javob yoza olmadi',
  ai_off: 'AI ulanmagan',
  daily_cap: 'bugungi xatlar chegarasi tugadi',
  sender_cap: 'bu manzildan bugun juda ko‘p xat keldi',
  unread_letter: 'xat ochilmadi (juda katta yoki buzilgan)',
  stalled: 'AI javobni yozib tugatmadi',
};

export function mailCardText(t: MailThread, letter: MailMessage | null, d: MailDraft): { text: string; sendable: boolean } {
  const run = mailRunOf(d.run);
  const sendable = d.status === 'pending' && run.blocks.length === 0 && d.body !== '' && [...d.body].length <= ANSWER_ON_CARD;
  const lines = [
    `📧 ${t.fromName ? `${t.fromName} · ` : ''}${t.fromAddress}`,
    `Mavzu: ${t.subject || '—'}`,
    ...(letter ? ['', `Mijoz: ${clip(letter.body || '(matnsiz xat)', 600)}`] : []),
    ...(d.error && d.status === 'failed' ? ['', `⚠ ${DRAFT_ERRORS[d.error] ?? d.error}. Javobni sahifada o‘zingiz yozing.`] : []),
    ...(d.body ? ['', `🤖 AI javobi: ${clip(d.body, ANSWER_ON_CARD)}`] : []),
    ...(d.glossUz ? ['', `O‘zbekchasi: ${clip(d.glossUz, 900)}`] : []),
    ...(d.question ? ['', `❓ AI sizdan so‘rayapti: ${clip(d.question, 500)}`] : []),
    ...(run.actions.some((a) => a.type === 'calc_submit') ? ['', '🧮 Yuborsangiz, hisoblatish VEDga ham ketadi.'] : []),
    ...run.blocks.map((h) => `⛔ ${hitWords(h)}`),
    ...run.warnings.map((h) => `⚠ ${hitWords(h)}`),
    ...run.notes.map((n) => `ℹ️ ${n}`),
    '',
    mailPageUrl(t.id),
  ];
  return { text: lines.join('\n'), sendable };
}

export async function sayMail(t: MailThread, letter: MailMessage | null, d: MailDraft): Promise<void> {
  try {
    const { text, sendable } = mailCardText(t, letter, d);
    await notifyStaffTelegram({ userIds: await designated('supervisor'), type: 'AgentMail', text, extra: { mailDraftId: d.id, sendable } });
  } catch (err) {
    logger.error({ err, draftId: d.id }, '[mail] card not sent');
  }
}
