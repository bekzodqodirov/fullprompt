import { logger } from '../logger';
import { answerPress } from './press';
import {
  askKeyboard,
  askRefused,
  askText,
  RECEIPT_ASK_SAY,
  specialOf,
  type AskOp,
  type AskView,
} from './receipt-ask';
import { editMarkup } from './send';
import { botActorFor } from './staff-bot';
import { armWait, dropWait, flushWaitWrites, readWait, waitVerdict, type WaitKind } from './waits';

/** Half an hour to type the goods, from the prompt's own date. */
const GOODS_TTL_MS = 30 * 60_000;
/** A typed line past the window is told so for two hours, then belongs to the chat again. */
const TOLD_S = 2 * 3600;
const KIND: WaitKind = 'receipt_goods';
interface GoodsWait {
  receiptId: string;
  promptId: number;
}

interface AskCtx {
  reply: (text: string, extra?: Record<string, unknown>) => Promise<{ message_id: number; date: number }>;
}
interface PressCtx extends AskCtx {
  answerCallbackQuery: (other?: { text?: string }) => Promise<unknown>;
  editMessageText: (text: string, extra?: Record<string, unknown>) => Promise<unknown>;
}

const origin = () => {
  const base = (process.env.APP_URL ?? '').trim().replace(/\/+$/, '');
  return base.startsWith('https://') ? base : null;
};
const sent = (view: AskView) => [askText(view), { reply_markup: askKeyboard(view, origin()) }] as const;

/** Every button of a prixod's questions. Awaited on the poller: one small write, and the next press must see it. */
export async function askPress(ctx: PressCtx, chatId: bigint, op: AskOp, receiptId: string): Promise<void> {
  const actor = await botActorFor(chatId);
  if (!actor) {
    await answerPress(ctx, RECEIPT_ASK_SAY.notLinked);
    return;
  }
  const { askCard, writeAskAnswer } = await import('../../wms/receipts/ask-bot');
  if (op === 'o' || op === 'g') {
    const card = await askCard(actor, receiptId);
    if (!card.ok) {
      await answerPress(ctx, askRefused(card.error));
      return;
    }
    await answerPress(ctx);
    if (op === 'o') {
      await ctx.reply(...sent(card.view));
      return;
    }
    const prompt = await ctx.reply(RECEIPT_ASK_SAY.goods(card.view.title), { reply_markup: { force_reply: true } });
    // Armed AFTER the prompt, at its own date: a text written before it is no answer.
    armWait<GoodsWait>(chatId, KIND, { receiptId, promptId: prompt.message_id }, GOODS_TTL_MS, prompt.date);
    return;
  }
  if (op === 'ia' || op === 'ix') {
    const { settleAskInvoice } = await import('../../wms/receipts/ask-bot');
    const done = await settleAskInvoice(actor, receiptId, op === 'ia');
    await answerPress(ctx, done.ok ? (op === 'ia' ? '✅ Invoys qabul qilindi' : 'Mijozdan qayta so‘raladi') : askRefused(done.error));
    // The message keeps its words; the questions card comes under it.
    if (done.ok) await ctx.reply(...sent(done.view));
    return;
  }
  if (op === 'w') {
    const { markAskWaiting } = await import('../../wms/receipts/ask-bot');
    const done = await markAskWaiting(actor, receiptId);
    await answerPress(ctx, done.ok ? '⏳ Belgilandi, ertaga yana so‘rang' : askRefused(done.error));
    if (done.ok) await ctx.editMessageText(...sent(done.view)).catch((err: unknown) => logger.debug({ err }, '[ask] card not redrawn'));
    return;
  }
  const out = await writeAskAnswer(actor, receiptId, (now) => {
    const special = specialOf(op);
    if (special) {
      const kinds = now.special ?? [];
      const next = [...kinds.filter((kind) => kind !== special.kind), ...(special.on ? [special.kind] : [])];
      // The last one taken back is «not asked» again, never «none of them»: that has its own button.
      return { special: next.length > 0 ? next : null };
    }
    if (op === 's0') return { special: [] };
    if (op === 'cu' || op === 'cc') return { customs: op === 'cu' ? 'ours' : 'client' };
    return { tax: op === 'ty' ? 'yes' : 'no' };
  });
  if (!out.ok) {
    await answerPress(ctx, askRefused(out.error));
    return;
  }
  await answerPress(ctx, '✅');
  // The same answer pressed twice changes nothing: Telegram refuses the edit, and that is no failure.
  await ctx.editMessageText(...sent(out.view)).catch((err: unknown) => logger.debug({ err }, '[ask] card not redrawn'));
}

/** Is this chat's next text the goods of a prixod? A wait armed later than this one outranks it. */
function standingGoods(chatId: bigint) {
  const wait = readWait<GoodsWait>(chatId, KIND);
  if (!wait) return null;
  const later = (['task', 'agent_edit', 'agent_price', 'agent_code', 'agent_answer', 'agent_lesson', 'agent_case'] as const)
    .some((kind) => (readWait(chatId, kind)?.armedAt ?? 0) > wait.armedAt);
  return later ? null : wait;
}

/** The typed goods. False = not ours, the ladder goes on. */
export async function askTyped(
  ctx: AskCtx,
  chatId: bigint,
  message: { text: string; date: number; replyTo: number | null },
): Promise<boolean> {
  const wait = standingGoods(chatId);
  if (!wait || (message.replyTo !== null && message.replyTo !== wait.payload.promptId)) return false;
  const verdict = waitVerdict(wait, message.date, true);
  if (verdict === 'early') return false;
  if (verdict === 'expired') {
    dropWait(chatId, KIND);
    // An hour-old prompt must not eat a lookup; only what replies to it, or follows it closely, is told.
    if (message.replyTo === null && message.date - wait.expiresAt > TOLD_S) return false;
    await ctx.reply(RECEIPT_ASK_SAY.late);
    return true;
  }
  if (message.text.trim().length < 2) {
    await ctx.reply(RECEIPT_ASK_SAY.short);
    return true;
  }
  const actor = await botActorFor(chatId);
  if (!actor) return false;
  dropWait(chatId, KIND);
  await flushWaitWrites();
  const { writeAskAnswer } = await import('../../wms/receipts/ask-bot');
  const out = await writeAskAnswer(actor, wait.payload.receiptId, () => ({ goods: message.text }));
  await editMarkup({ chatId, messageId: wait.payload.promptId }).catch(() => undefined);
  if (out.ok) await ctx.reply(...sent(out.view));
  else await ctx.reply(askRefused(out.error));
  return true;
}
