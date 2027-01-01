import { isUuidShaped } from '@/modules/platform/audit/fields';
import { logger } from '@/modules/platform/logger';
import { authenticateCabinet, initDataFrom } from '@/modules/wms/client-cabinet/miniapp';
import { clientSideOn, MAX_CLIENT_FILE_BYTES, uploadInvoiceOffer } from '@/modules/wms/receipts/client-side';

/** The client's invoice from the cabinet (0183) — an offer a colleague takes or returns. The signed chat is the identity. */
export const dynamic = 'force-dynamic';
const NO_STORE = { 'cache-control': 'no-store, private' };
const refuse = (why: string, status: number) => Response.json({ error: why }, { status, headers: NO_STORE });

export async function POST(request: Request) {
  const auth = await authenticateCabinet(initDataFrom(request));
  if (!auth.ok) return refuse(auth.reason, auth.status);
  // Refused by its own length before the body is read into memory.
  if (Number(request.headers.get('content-length') ?? 0) > MAX_CLIENT_FILE_BYTES + 64 * 1024) return refuse('size', 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const receiptId = form?.get('receiptId');
  if (!(file instanceof File) || typeof receiptId !== 'string' || !isUuidShaped(receiptId)) return refuse('validation', 400);
  if (file.size > MAX_CLIENT_FILE_BYTES) return refuse('size', 413);
  try {
    if (!(await clientSideOn())) return refuse('off', 409);
    const out = await uploadInvoiceOffer(auth.chatId, receiptId, {
      name: file.name,
      type: file.type,
      body: Buffer.from(await file.arrayBuffer()),
    });
    return out.ok ? Response.json({ ok: true }, { headers: NO_STORE }) : refuse(out.why, 409);
  } catch (err) {
    logger.error({ err, chatId: String(auth.chatId) }, 'cabinet invoice failed');
    return refuse('failed', 500);
  }
}
