import { z } from 'zod';
import { logger } from '@/modules/platform/logger';
import { authenticateCabinet, initDataFrom } from '@/modules/wms/client-cabinet/miniapp';
import { answerClientAsk } from '@/modules/wms/receipts/client-confirm';
import { askKeepersToReweigh, clientSideOn, sayCustoms } from '@/modules/wms/receipts/client-side';

/**
 * The client's two answers from the cabinet (0183): «to'g'ri / xato bor» and «pod klyuch / o'zim». The bot's own writers;
 * the identity is the signed chat, so a receipt id in the body opens nothing that is not his (#273).
 */
export const dynamic = 'force-dynamic';
const NO_STORE = { 'cache-control': 'no-store, private' };
const body = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('check'), receiptId: z.string().uuid(), verdict: z.enum(['yes', 'no']), tag: z.string().regex(/^[0-9a-f]{8}$/) }),
  z.object({ kind: z.literal('customs'), receiptId: z.string().uuid(), customs: z.enum(['ours', 'client']) }),
]);

export async function POST(request: Request) {
  const auth = await authenticateCabinet(initDataFrom(request));
  if (!auth.ok) return Response.json({ error: auth.reason }, { status: auth.status, headers: NO_STORE });
  const raw = await request.text().catch(() => '');
  let parsed: z.SafeParseReturnType<unknown, z.infer<typeof body>> | null = null;
  try {
    parsed = raw.length <= 500 ? body.safeParse(JSON.parse(raw)) : null;
  } catch {
    parsed = null;
  }
  if (!parsed?.success) return Response.json({ error: 'validation' }, { status: 400, headers: NO_STORE });
  const input = parsed.data;
  try {
    if (!(await clientSideOn())) return Response.json({ error: 'off' }, { status: 409, headers: NO_STORE });
    if (input.kind === 'customs') {
      const outcome = await sayCustoms({ chatId: auth.chatId, receiptId: input.receiptId, customs: input.customs });
      return Response.json({ outcome }, { headers: NO_STORE });
    }
    const answer = await answerClientAsk({ chatId: auth.chatId, receiptId: input.receiptId, verdict: input.verdict, tag: input.tag });
    if (answer.outcome === 'recorded' && answer.verdict === 'no' && answer.scope === 'full') {
      await askKeepersToReweigh(answer.facts.receiptId, `${answer.facts.clientCode} · prixod ${answer.facts.receiptNumber}`);
    }
    return Response.json({ outcome: answer.outcome }, { headers: NO_STORE });
  } catch (err) {
    logger.error({ err, chatId: String(auth.chatId) }, 'cabinet answer failed');
    return Response.json({ error: 'failed' }, { status: 500, headers: NO_STORE });
  }
}
