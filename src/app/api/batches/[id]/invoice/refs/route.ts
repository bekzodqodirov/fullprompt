import { parseTypedMoney } from '@/modules/wms/calc/money-input';
import { normalizeTnved } from '@/modules/wms/calc/units';
import { invoiceDraftReady } from '@/modules/wms/documents/invoice-draft-ready';
import { findRefs } from '@/modules/wms/documents/invoice-refs';
import { guardBatchDocument } from '@/modules/wms/documents/route-guard';
import { tashkentDay } from '@/modules/platform/time/tashkent';

export const dynamic = 'force-dynamic';

/**
 * «Baza» on an invoice row: the declarations of its code nearest to the value
 * typed. No value, no list — the reference is chosen FOR the goods' own price.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const refused = await guardBatchDocument(id, ['ved.docs', 'plans.manage']);
  if (refused) return refused;
  if (!(await invoiceDraftReady())) return Response.json({ error: 'server_behind' }, { status: 503 });

  const query = new URL(request.url).searchParams;
  const figure = (name: string) => parseTypedMoney(query.get(name) ?? '') ?? 0;
  const code = normalizeTnved(query.get('code') ?? '');
  if (!code || 'problem' in code) return Response.json({ error: 'no_code' }, { status: 400 });
  const price = figure('price');
  if (!(price > 0)) return Response.json({ error: 'no_price' }, { status: 400 });
  const answer = await findRefs(
    {
      code: code.code,
      unit: (query.get('unit') ?? '').slice(0, 20),
      quantity: figure('quantity'),
      netto: figure('netto'),
      price,
      name: (query.get('name') ?? '').slice(0, 500),
      q: (query.get('q') ?? '').slice(0, 100),
      old: query.get('old') === '1',
    },
    tashkentDay(),
  );
  return Response.json(answer, { headers: { 'cache-control': 'private, no-store' } });
}
