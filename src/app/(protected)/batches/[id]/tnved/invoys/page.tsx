import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { mayOpenBatchCard, mayOpenBatchVed } from '@/modules/wms/batches/card-door';
import { loadBatchHead } from '@/modules/wms/batches/card-head';
import { cargoSig, draftLines } from '@/modules/wms/documents/invoice-draft';
import { lawsForCodes } from '@/modules/wms/documents/invoice-laws';
import { docsForCodes } from '@/modules/wms/docrules/service';
import { truckDirections } from '@/modules/wms/docrules/rule';
import { onDate } from '@/modules/wms/calc/dictionaries';
import { uzsPerUsd } from '@/modules/wms/calc/uzs-rate';
import { getSetting } from '@/modules/platform/settings/service';
import { invoiceDraftReady } from '@/modules/wms/documents/invoice-draft-ready';
import { linePhotos, savedDraft } from '@/modules/wms/documents/invoice-draft-service';
import { invoiceModel, mergeQuery, parseMergeParam } from '@/modules/wms/documents/invoice-rows';
import { invoiceSourceRows } from '@/modules/wms/documents/ved-xlsx';
import { BatchCard, batchTabMetadata } from '../../batch-card';
import { InvoiceEditor, type EditorLine } from './invoice-editor';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return batchTabMetadata((await params).id, 'bojxona');
}

/** «Invoysni tahrirlash» — the truck's invoice, corrected in the system (docs/FURA-INVOYSI.md). */
export default async function InvoiceEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ merge?: string }>;
}) {
  const { id } = await params;
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!mayOpenBatchVed(actor.permissions)) redirect('/');
  const head = await loadBatchHead(id);
  if (!head || !mayOpenBatchCard(actor, head.batch)) notFound();
  const t = await getTranslations('furaInvoys');
  const format = await getFormatter();
  const back = `/batches/${id}/tnved`;

  const [ready, source, saved] = await Promise.all([invoiceDraftReady(), invoiceSourceRows(id), savedDraft(id)]);
  if (!source) notFound();
  const merge = saved ? null : ((await searchParams).merge ?? null);
  const lines = draftLines(source.rows, saved?.lines ?? null, parseMergeParam(merge));
  const photos = await linePhotos(lines);
  // The estimate's two inputs beside the rates: the BHM and the day's so'm, the VED calculator's own.
  const docDirs = truckDirections(head.originCountry, head.destCountry);
  const [laws, docMap, bhm, fx] = await Promise.all([
    lawsForCodes(lines.map((line) => line.code)),
    docDirs.length > 0 ? docsForCodes(lines.map((line) => line.code)) : new Map(),
    getSetting('bhm_uzs'),
    uzsPerUsd(onDate()),
  ]);
  const docs = Object.fromEntries(docMap);
  // Rows of one code under different names: offered as one row, before the
  // first save only — afterwards the rows are the person's.
  const model = saved ? null : invoiceModel(source.rows, parseMergeParam(merge));
  const chosen = new Set((merge ?? '').split(','));

  const rows: EditorLine[] = lines.map((line) => ({
    key: line.key,
    sig: cargoSig(line),
    saved: line.saved,
    fresh: saved !== null && !line.saved,
    gone: line.gone,
    changed: line.changed,
    name: line.name,
    code: line.code,
    unit: line.unit,
    quantity: line.quantity,
    places: line.places,
    netto: line.netto,
    brutto: line.brutto,
    price: line.price,
    ref: line.ref,
    system: line.system
      ? { unit: line.system.unit, quantity: line.system.quantity, places: line.system.places, kg: line.system.kgTenths / 10 }
      : null,
    marks: line.marks,
    into: line.into,
    scope: line.scope,
    taxRefund: line.taxRefund,
    estimate: line.estimate,
    photoId: photos.get(line.key) ?? null,
    m3: line.m3,
  }));

  return (
    <BatchCard head={head} actor={actor} active="bojxona">
      <div className="space-y-3">
        <div className="space-y-1">
          <Link href={back} className="text-sm font-semibold text-brand-700 underline">
            ← {t('back')}
          </Link>
          <h2 className="text-lg font-bold">✏️ {t('title')}</h2>
          <p className="text-sm text-ink-500">{t('onlyPaper')}</p>
          {saved && (
            <p className="text-sm text-good" data-testid="invoice-saved">
              ✅ {t('savedBy', {
                name: saved.updatedBy ?? '—',
                when: format.dateTime(saved.updatedAt, { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Tashkent' }),
              })}
            </p>
          )}
        </div>
        {!ready ? (
          <p className="rounded-lg bg-warn/10 p-3 text-sm font-semibold text-warn">⚠ {t('errors.server_behind')}</p>
        ) : (
          <>
            {model && model.groups.length > 0 && (
              <details className="card max-w-3xl p-3 text-sm" data-testid="invoice-merge-links">
                <summary className="cursor-pointer font-semibold">🔗 {t('mergeTitle', { n: model.groups.length })}</summary>
                <ul className="mt-2 space-y-2">
                  {model.groups.map((group) => {
                    const on = chosen.has(group.key);
                    const next = new Set(chosen);
                    if (on) next.delete(group.key);
                    else next.add(group.key);
                    return (
                      <li key={group.key} className="flex flex-wrap items-center gap-2">
                        <span className="font-mono">{group.code}</span>
                        <Link
                          href={`${back}/invoys${mergeQuery(model, next) ?? ''}`}
                          replace
                          scroll={false}
                          className="btn-secondary btn-sm"
                        >
                          {on ? t('unmerge') : t('merge')}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
            {rows.length === 0 ? (
              <p className="card p-4 text-ink-500">{t('empty')}</p>
            ) : (
              // A save re-seeds the boxes: the rows' own ids are the server's from then on.
              <InvoiceEditor
                key={`${saved?.rev ?? 0}|${merge ?? ''}`}
                batchId={id}
                rev={saved?.rev ?? 0}
                merge={merge}
                today={tashkentDay()}
                docs={docs}
                docDirs={docDirs}
                lines={rows}
                laws={laws}
                bhmUzs={bhm == null ? null : Number(bhm)}
                fxUzsPerUsd={fx?.rate ?? null}
              />
            )}
          </>
        )}
      </div>
    </BatchCard>
  );
}
