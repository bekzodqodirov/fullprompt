import { lawsForCodes } from '@/modules/wms/documents/invoice-laws';
import { guardBatchDocument } from '@/modules/wms/documents/route-guard';

export const dynamic = 'force-dynamic';

/** The rates of codes typed on the open invoice — the page itself carries those it was drawn with. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const refused = await guardBatchDocument(id, ['ved.docs', 'plans.manage']);
  if (refused) return refused;
  const codes = (new URL(request.url).searchParams.get('codes') ?? '').split(',').slice(0, 200);
  return Response.json(await lawsForCodes(codes), { headers: { 'cache-control': 'private, no-store' } });
}
