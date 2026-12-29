import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { TruckClientInvoices } from '@/components/truck-client-invoices';
import { getActor } from '@/modules/platform/rbac/authorize';
import { mayOpenBatchCard, mayOpenBatchLenta, mayWriteBatchLenta } from '@/modules/wms/batches/card-door';
import { loadBatchHead } from '@/modules/wms/batches/card-head';
import { batchHistory } from '@/modules/wms/batches/lenta';
import { papersAboard } from '@/modules/wms/batches/lenta-files';
import { isDocKind } from '@/modules/wms/docrules/rule';
import { roadHolds } from '@/modules/wms/tracking/eta';
import { pinLabel, type CheckpointKey } from '@/modules/wms/tracking/map-data';
import { lentaShow, LentaView } from '../../../lenta/lenta-view';
import { BatchCard, batchTabMetadata } from '../batch-card';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return batchTabMetadata((await params).id, 'lenta');
}

/**
 * «Lenta» — what happened to this truck, its files and its notes in one place (docs/PARTIYA-LENTA.md). The question
 * that needs an ANSWER stays on the first tab: that box messages people, this one is for remembering.
 */
export default async function BatchLentaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tur?: string }>;
}) {
  const { id } = await params;
  const show = lentaShow((await searchParams).tur);
  const actor = await getActor();
  if (!actor) redirect('/login');
  const head = await loadBatchHead(id);
  if (!head) notFound();
  if (!mayOpenBatchCard(actor, head.batch)) notFound();
  if (!mayOpenBatchLenta(actor)) redirect('/');

  const [t, tb, td, history, aboard] = await Promise.all([
    getTranslations('batchLenta'),
    getTranslations('batches'),
    getTranslations('docRules'),
    show === 'note' ? [] : batchHistory(head, actor),
    papersAboard(id, actor),
  ]);
  const held = roadHolds(head.originCode, head.destCode);

  return (
    <BatchCard head={head} actor={actor} active="lenta">
      <LentaView
        owner={{ kind: 'batch', id }}
        href={`/batches/${id}/lenta`}
        actor={actor}
        canWrite={mayWriteBatchLenta(actor)}
        show={show}
        history={history}
        words={{ noteHint: t('noteHint'), files: t('files') }}
        say={(line) => {
          // Stored as kinds, said in the reader's language.
          if (typeof line.params.kinds === 'string') {
            const kinds = line.params.kinds.split(',').map((kind) => (isDocKind(kind) ? td(`kinds.${kind}`) : kind)).join(', ');
            return t(`lines.${line.key}` as 'lines.docReady', { kinds });
          }
          if (line.key !== 'checkpoint') return null;
          const pin = String(line.params.pin);
          const known = ['at_border', 'in_kg', 'in_kz', 'in_uz'].includes(pin);
          return t('lines.checkpoint', { pin: known ? tb(pinLabel(pin as CheckpointKey, held).label) : pin });
        }}
        hasExtraFiles={aboard.clientInvoices.length > 0}
        folds={[
          {
            testId: 'lenta-receipt-files',
            title: t('receiptFiles'),
            groups: aboard.receipts.map((receipt) => ({
              id: receipt.id,
              label: `${receipt.owner} · ${receipt.number}`,
              href: `/receipts/${receipt.id}`,
              entityType: 'receipt',
              files: receipt.files,
            })),
          },
        ]}
      >
        <TruckClientInvoices invoices={aboard.clientInvoices} />
      </LentaView>
    </BatchCard>
  );
}
