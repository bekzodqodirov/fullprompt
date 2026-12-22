import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __setTelegramTransport } from '@/modules/platform/telegram/send';
import { buttonsFor, parseCallback, settleRetiredApproval } from '@/modules/platform/telegram/staff-bot';
import { read } from '../fixtures/source-shape';

/**
 * The permission to hand cargo to a debtor (phase 6, 0104, 0114) left with the
 * ban it opened (the owner, 2026-12-22, 1b: «ruxsat so'rash YO'Q»). What is
 * left of it is in people's CHATS: a request sent last week still carries
 * «✅ Ruxsat / ⛔ Yo‘q». Whoever presses one is answered in words — nothing is
 * looked up, nothing is decided — and the message says so under its own text.
 *
 * REWRITTEN with the round: this file pinned the wording of
 * `DebtApprovalRequested` / `DebtApprovalDecided` in four languages and the
 * dashboard's two approval rows. Nothing writes, renders or counts them now.
 * The whole press, through the handler chain and a database, is
 * staff-bot.integration's.
 */
const ID = '01234567-89ab-cdef-0123-456789abcdef';
const SENTENCE = 'Endi ruxsat kerak emas — yuk ruxsatsiz beriladi';

describe('an old «Ruxsat / Yo‘q» press', () => {
  const posted: { method: string; body: Record<string, unknown> }[] = [];
  const savedToken = process.env.TELEGRAM_BOT_TOKEN;

  beforeEach(() => {
    posted.length = 0;
    process.env.TELEGRAM_BOT_TOKEN = '7000001:TEST';
    __setTelegramTransport(async (url, init) => {
      posted.push({ method: url.split('/').at(-1)!, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 33 } }), { status: 200 });
    });
  });
  afterEach(() => {
    __setTelegramTransport(null);
    if (savedToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = savedToken;
  });

  it('is still recognised — an unparsed press spins for fifteen seconds and answers nobody', () => {
    expect(parseCallback(`a:1:${ID}`)).toMatchObject({ kind: 'approval' });
    expect(parseCallback(`a:0:${ID}`)).toMatchObject({ kind: 'approval' });
  });

  it('keeps the message’s text, adds the sentence and leaves no button on it', async () => {
    await settleRetiredApproval(8_300_000_001n, {
      messageId: 33,
      text: '🔐 So‘rov: qarzdorga yuk berish\nMijoz: GS301 (Aziz <3>)',
    });
    expect(posted).toHaveLength(1);
    expect(posted[0]!.method).toBe('editMessageText');
    const { body } = posted[0]!;
    expect(body).toMatchObject({ chat_id: 8_300_000_001, message_id: 33 });
    // Typed out, the customer's own «<» escaped: what the reader sees is the
    // question he was asked and, under it, that nobody is asked any more.
    expect(body.text).toBe(
      `<b>🔐 So‘rov: qarzdorga yuk berish</b>\nMijoz: GS301 (Aziz &lt;3&gt;)\n\nℹ️ ${SENTENCE}`,
    );
    // An edit that names no keyboard takes the old one off — the link with it:
    // /approvals is a redirect now.
    expect(body.reply_markup).toBeUndefined();
  });

  it('no message is born with those buttons again', () => {
    expect(buttonsFor('DebtApprovalRequested', { approvalId: ID })).toBeNull();
  });

  it('is answered FIRST and whoever presses — no staff lookup, no grant, no service (source shape)', () => {
    const handlers = read('src/modules/platform/telegram/staff-handlers.ts');
    const at = handlers.indexOf("if (parsed.kind !== 'approval') return;");
    expect(at, 're-anchor: the approval guard').toBeGreaterThan(-1);
    const press = handlers.slice(at, handlers.indexOf('bot.on(', at));
    const answered = press.indexOf('await answerPress(ctx, NO_APPROVAL_NEEDED)');
    expect(answered, 're-anchor: answerPress').toBeGreaterThan(-1);
    // Off the poller (#706) and after the answer: the phone's spinner stops
    // before any edit is made.
    expect(press.indexOf('void settleRetiredApproval(')).toBeGreaterThan(answered);
    expect(press).not.toMatch(/staffForChat|permissionsOf|import\(/);
    expect(read('src/modules/platform/telegram/staff-bot.ts')).toContain(`export const NO_APPROVAL_NEEDED = '${SENTENCE}';`);
  });

  it('a request still waiting to be sent on deploy day is settled by the drain, not sent (source shape)', () => {
    // The behaviour is staff-drain.integration's; what no send can show is the
    // LIST: a kind missing from it goes out as a bare type name and a link.
    const drain = read('src/modules/platform/notifications/service.ts');
    expect(drain).toContain(
      "const RETIRED_TYPES = new Set(['DebtApprovalRequested', 'DebtApprovalDecided', 'DebtReleased']);",
    );
    expect(drain).toContain('if (RETIRED_TYPES.has(notification.type)) {');
  });
});
