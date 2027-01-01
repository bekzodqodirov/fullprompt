import { eq } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { db } from '../db/client';
import { attachments } from '../db/schema';
import { purgeAttachment } from '../files/service';
import { unsafeByContent, unsafeByName } from '../files/unsafe';
import { logger } from '../logger';
import { chatLocaleFor } from './cabinet-locale';
import { fileOf, isFileRefusal, saveBotFile, type BotFileRefusal } from './calc-files';
import { clientLabels } from './client-labels';
import { parseClientSide } from './client-side-callback';
import { answerPress } from './press';
import { staffForChat } from './staff-bot';
import { armWait, dropWait, readWait, waitVerdict, type WaitKind } from './waits';

/**
 * The client's answers about a prixod in the bot (0183, docs/PRIXOD-TARTIBI.md part 4). Every rule is wms's
 * (`receipts/client-side.ts`); here are the buttons, the half hour in which the next files are the invoice, and the words.
 */
const KIND: WaitKind = 'client_invoice';
const TTL_MS = 30 * 60_000;
const FILE_NS = '6f0b0a53-3f0e-4f0e-9b53-0183c11e0183';
interface InvoiceWait {
  receiptId: string;
}
type Reply = (text: string, extra?: Record<string, unknown>) => Promise<{ message_id: number; date: number }>;
interface PressCtx {
  reply: Reply;
  answerCallbackQuery: (other?: { text?: string }) => Promise<unknown>;
}
type FileCtx = { reply: Reply; message: { message_id: number; date: number; media_group_id?: string } & Record<string, unknown> };
const rules = () => import('../../wms/receipts/client-side');

/** One press. Answered exactly once, whatever happens. */
export async function clientSidePress(ctx: PressCtx, chatId: number, data: string): Promise<void> {
  const press = parseClientSide(data);
  const t = clientLabels(await chatLocaleFor(BigInt(chatId)).catch(() => null));
  let toast: string | undefined = t.confirmStale;
  let ask = false;
  try {
    if (press) {
      const { invoiceWanted, sayCustoms } = await rules();
      if (press.op === 'i') {
        const wanted = await invoiceWanted(BigInt(chatId), press.receiptId);
        ask = wanted.ok;
        toast = wanted.ok ? undefined : { unknown: t.confirmStale, ours: t.sideNotNeeded, full: t.sideFull }[wanted.why];
      } else {
        const customs = press.op === 'o' ? 'ours' : 'client';
        const said = await sayCustoms({ chatId: BigInt(chatId), receiptId: press.receiptId, customs });
        toast = { said: t.sideThanks, known: t.sideKnown, unknown: t.confirmStale }[said];
        // «O'zim qilaman» — then the invoice is his to send, asked for while he is here.
        ask = said === 'said' && customs === 'client' && (await invoiceWanted(BigInt(chatId), press.receiptId)).ok;
      }
    }
  } catch (err) {
    logger.error({ err, chatId: String(chatId) }, '[client-side] press failed');
    toast = t.confirmFailed;
    ask = false;
  }
  await answerPress(ctx, toast);
  if (!ask || !press) return;
  // A chat that is ALSO a staff chat: its files are the staff bot's business, so the cabinet is the door.
  if (await staffForChat(BigInt(chatId))) {
    await ctx.reply(t.sideInCabinet);
    return;
  }
  const { clientSides } = await rules();
  const number = (await clientSides([press.receiptId])).get(press.receiptId)?.number ?? '';
  const prompt = await ctx.reply(`${t.sideSendNow} ${number}`.trim());
  armWait<InvoiceWait>(chatId, KIND, { receiptId: press.receiptId }, TTL_MS, prompt.date);
}

const acked = new Map<number, string>();

/** A file from a client who was asked for his invoice. False = not ours: it goes to his manager like any other. */
export async function clientInvoiceFile(ctx: FileCtx, chatId: number): Promise<boolean> {
  const wait = readWait<InvoiceWait>(chatId, KIND);
  const file = fileOf(ctx.message);
  if (!wait || !file) return false;
  const verdict = waitVerdict(wait, ctx.message.date, true);
  if (verdict === 'expired') dropWait(chatId, KIND);
  if (verdict !== 'answers') return false;
  const t = clientLabels(await chatLocaleFor(BigInt(chatId)).catch(() => null));
  const { receiptId } = wait.payload;
  const { invoiceWanted, isInvoiceFile, offerArrived, offerUploader } = await rules();
  const wanted = await invoiceWanted(BigInt(chatId), receiptId);
  if (!wanted.ok) {
    dropWait(chatId, KIND);
    await ctx.reply({ unknown: t.confirmStale, ours: t.sideNotNeeded, full: t.sideFull }[wanted.why]);
    // Nothing is lost: the file still reaches a person.
    return false;
  }
  const name = file.fileName ?? 'fayl';
  if (!file.isPhoto && (!isInvoiceFile(name, file.mime ?? '') || unsafeByName(name, file.mime ?? ''))) {
    await ctx.reply(t.sideNotType);
    return true;
  }
  // The row is this MESSAGE's: one delivered twice finds it and tells nobody again.
  const id = uuidv5(`${receiptId}:${chatId}:${ctx.message.message_id}`, FILE_NS);
  const [known] = await db.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, id)).limit(1);
  if (known) return true;
  const uploadedBy = await offerUploader(receiptId);
  const saved = uploadedBy
    ? await saveBotFile(
        ctx,
        {
          entityType: 'client_invoice_offer',
          entityId: receiptId,
          uploadedBy,
          namePrefix: 'invoys',
          id,
          keyName: `tg${String(chatId).replace('-', 'n')}m${ctx.message.message_id}`,
          asPaper: true,
        },
        file,
      ).catch((err: unknown): BotFileRefusal => {
        logger.warn({ err, receiptId }, '[client-side] file not stored');
        return { refused: 'download_failed' };
      })
    : ({ refused: 'download_failed' } as const);
  if (isFileRefusal(saved)) {
    await ctx.reply({ too_big: t.sideTooBig, too_large: t.sideTooBig, unsupported: t.sideNotType, download_failed: t.sideFailed }[saved.refused]);
    return true;
  }
  if (unsafeByContent(saved.body)) {
    await purgeAttachment(saved.attachmentId);
    await ctx.reply(t.sideNotType);
    return true;
  }
  await offerArrived({
    receiptId,
    fileName: saved.fileName ?? name,
    from: { chatId, messageId: ctx.message.message_id },
  });
  // An album is one thing sent: thanked once.
  const album = ctx.message.media_group_id;
  if (!album || acked.get(chatId) !== album) await ctx.reply(t.sideGot);
  if (album) acked.set(chatId, album);
  return true;
}
