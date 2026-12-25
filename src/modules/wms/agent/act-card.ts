import type { AuditContext } from '../../platform/audit/service';
import { clipText } from '../../platform/telegram/format';
import { logger } from '../../platform/logger';
import type { ActChoice, DecideActOutcome } from './acts';
import { duplicatesTail, idTail } from './closing';
import type { OpenCodeFacts, ResendRefusal } from './open-code';
import { STAFF_TEXT_CAP } from '../../platform/notifications/staff-html';

/**
 * The card a person opens a code from (stage 1c, P6; wording §6): who, his own words that he ships, the warehouse, and
 * EVERY message the customer will get — the presser sends them by pressing, so he reads them first. It stands in the
 * case card's place (`case-card.ts drawCaseCard`, kind `act`): the same rows, climb and redraw, other words and buttons.
 */

/** Why an act did not go, in the presser's words: the machine's codes never reach a card (fenced by the tests). */
export const ACT_REFUSAL_WORDS: Record<string, string> = {
  taken_over: 'suhbat odamda',
  expired: 'bir hafta ichida bosilmadi',
  has_client: 'bu mijozning kodi allaqachon bor',
  no_lead: 'lid topilmadi',
  lead_closed: 'lid yopilgan',
  not_ours: 'lid boshqa sotuvchiniki',
  lead_about_client: 'lid boshqa mijoz haqida ochilgan — karta orqali hal qiling',
  fact_gone: 'ombor manzili bilimlar sahifasida o‘zgargan — AI qayta so‘raydi',
  duplicate_client: 'bu raqamda mijoz bor — kartadan tanlang',
  client_not_found: 'mijoz topilmadi',
  client_inactive: 'bu mijoz kodi o‘chirilgan',
  not_found: 'lid topilmadi',
  changed: 'lid shu orada o‘zgardi — qayta urinib ko‘ring',
  stage_not_found: 'voronkada «yutildi» bosqichi yo‘q',
  server_behind: 'server yangilanmagan',
  bad_input: 'so‘rov o‘qilmadi',
  busy: 'tizim band edi',
  lost: 'server qayta ishga tushgan payt uzilib qoldi',
  failed: 'tizim xatosi',
};

export const actWhy = (code: string | null): string => ACT_REFUSAL_WORDS[code ?? 'failed'] ?? ACT_REFUSAL_WORDS.failed!;

export interface OpenCodeCardInput {
  act: OpenCodeFacts;
  /** What the case's wait leads to, or that this copy climbed to the deputy — the case card's own line. */
  note: string | null;
  link: string | null;
}

function headOf(a: OpenCodeFacts): string {
  const who = clipText(a.leadName?.trim() || '—', 60);
  switch (a.status) {
    case 'asked':
      return `🆕 Kod ochishga tayyor · ${who}`;
    case 'approved':
      return `⏳ Kod ochilyapti · ${who}`;
    case 'done':
      if (a.open?.cancelled) return `↩️ Kod bekor qilindi: ${a.result?.clientCode ?? '—'} · ${who}`;
      return a.result?.minted === false
        ? `✅ ${a.result.clientCode} ga biriktirildi · ${who}`
        : `✅ Kod ochildi: ${a.result?.clientCode ?? '—'} · ${who}`;
    case 'refused':
      return `✖ Kod ochilmadi · ${who}`;
    default:
      return `⛔ Kod ochilmadi — ${actWhy(a.error)} · ${who}`;
  }
}

export function openCodeCardText(c: OpenCodeCardInput): string {
  const { act } = c;
  const lines = [headOf(act)];
  if (act.status === 'asked' && c.note) lines.push(`ℹ️ ${c.note}`);
  lines.push('', act.phone ? `📞 ${act.phone}` : '📵 raqam yashirin — kod telefonsiz ochiladi');
  if (act.commitLine) lines.push(`Mijoz: «${clipText(act.commitLine.replace(/\s+/gu, ' ').trim(), 300)}»`);
  if (act.air) lines.push('✈️ Avia — manzil yuborilmaydi, o‘zingiz yozasiz');
  else if (act.warehouse) lines.push(`Ombor: ${act.warehouse}`);
  if (act.status === 'asked') {
    for (const d of act.duplicates) lines.push(`⚠️ Bu raqamda mijoz bor: ${d.code} — ${clipText(d.name, 60)}`);
    if (act.factGone) lines.push('⚠️ Ombor manzili bilimlar sahifasidan o‘chirilgan');
    lines.push('', 'Mijozga ketadi:', act.blocks.join('\n—\n'));
  }
  if (act.open?.awaited && !act.open.cancelled) lines.push('📦 «Kutilayotgan yuk»ga yozildi — logist ko‘radi');
  if (act.open && !act.open.cancelled) {
    lines.push('', 'Kod xato bo‘lsa, yuk yoki to‘lov kelguncha bekor qilish mumkin. Raqam baribir qayta ishlatilmaydi.');
  }
  const tail = c.link ? `\n\n🔗 ${c.link}` : '';
  return clipText(lines.join('\n'), STAFF_TEXT_CAP - tail.length) + tail;
}

/** At most this many «biriktirish» buttons: the card names every duplicate, the page opens the rest. */
const DUP_BUTTONS = 5;

/** What the staff bot draws the buttons from (`staff-bot.ts`, type `AgentCase` with an `act`). */
export function openCodeExtra(act: OpenCodeFacts): Record<string, unknown> {
  return {
    // A code already open is taken back from its own card (stage 5): the row of the register, never the act.
    codeOpen: act.open && !act.open.cancelled ? { id: act.open.id, kind: 'tap' } : null,
    act: {
      id: act.actId,
      dups: act.duplicates.slice(0, DUP_BUTTONS).map((d) => ({ tail: idTail(d.id), code: d.code })),
      dupTail: act.duplicates.length > 0 ? duplicatesTail(act.duplicates.map((d) => d.id)) : null,
    },
  };
}

export interface ActPressAnswer {
  toast: string;
  reply?: string;
}

const DECIDE_WORDS: Record<string, string> = {
  server_behind: '⚠️ Server yangilanmagan',
  act_gone: 'ℹ️ Bu so‘rov allaqachon hal bo‘lgan',
  forbidden: '⛔ Bu so‘rovga siz javob bermaysiz',
  not_an_act: 'ℹ️ Bu so‘rov endi yo‘q',
  no_executor: 'ℹ️ Bu so‘rov endi yo‘q',
};

function wordsOf(r: DecideActOutcome): ActPressAnswer {
  if (r.ok) {
    if (r.status === 'refused') return { toast: '✖ Kod ochilmadi' };
    const code = String(r.result.clientCode ?? '');
    if (r.result.draftId === null) {
      const words = `✅ Kod ochildi: ${code} — lekin mijozga xabar yozilmadi, o‘zingiz yuboring`;
      return { toast: words, reply: words };
    }
    return { toast: `✅ Kod ochildi: ${code} — xabar mijozga ketyapti` };
  }
  if (r.refusal === 'choose') return { toast: '⚠️ Bu raqamda mijoz bor — kartadagi tugmalardan tanlang' };
  if (r.refusal === 'cancelled' || r.refusal === 'failed') return { toast: `⛔ Kod ochilmadi — ${actWhy(r.error)}` };
  return { toast: DECIDE_WORDS[r.refusal]! };
}

/** A press on the card — decided, then every copy drawn again from what stands now. */
export async function pressOpenCode(
  actor: { id: string },
  actId: string,
  verdict: 'approve' | 'refuse',
  choice: ActChoice,
  ctx: AuditContext,
): Promise<ActPressAnswer> {
  const { ACTS, decideAct } = await import('./acts');
  const r = await decideAct(actor, actId, verdict, ctx, ACTS, choice);
  if (r.ok || r.refusal !== 'forbidden') await redrawActCard(actId);
  return wordsOf(r);
}

/** The same card, reached from the register's row — a cancel is pressed on that. */
export async function redrawActCardOf(openId: string): Promise<void> {
  const { codeOpenById } = await import('./code-opens');
  const row = await codeOpenById(openId);
  if (row?.actId) await redrawActCard(row.actId);
}

async function redrawActCard(actId: string): Promise<void> {
  try {
    const { caseOfActRow } = await import('./open-code');
    const caseId = await caseOfActRow(actId);
    if (!caseId) return;
    const { refreshCaseCard } = await import('./case-card');
    await refreshCaseCard(caseId);
  } catch (err) {
    logger.warn({ err, actId }, '[agent] act card not redrawn');
  }
}

const RESEND_WORDS: Record<ResendRefusal, string> = {
  server_behind: '⚠️ Server yangilanmagan',
  act_gone: 'ℹ️ Bu kod topilmadi',
  forbidden: '⛔ Buni siz yubormaysiz',
  still_going: 'ℹ️ Xabar hali navbatda',
  already_sent: 'ℹ️ Mijozga allaqachon yetgan',
  failed: '⛔ Yozilmadi — mijozga o‘zingiz yozing',
};

export async function pressResend(actor: { id: string }, actId: string, ctx: AuditContext): Promise<ActPressAnswer & { gone: boolean }> {
  const { resendClosing } = await import('./open-code');
  const r = await resendClosing(actor, actId, ctx);
  if (r.ok) return { toast: `🔁 ${r.code}: xabar mijozga qayta ketyapti`, gone: true };
  return { toast: RESEND_WORDS[r.refusal], gone: r.refusal === 'already_sent' || r.refusal === 'act_gone' };
}
