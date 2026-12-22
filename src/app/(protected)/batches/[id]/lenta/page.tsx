import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { AttachmentsPanel } from '@/components/attachments-panel';
import { Panel } from '@/components/panel';
import { auditFieldLabel, formatAuditValue } from '@/modules/platform/audit/fields';
import { db } from '@/modules/platform/db/client';
import { attachments, receipts } from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { mayOpenBatchCard, mayOpenBatchLenta, mayWriteBatchLenta } from '@/modules/wms/batches/card-door';
import { loadBatchHead } from '@/modules/wms/batches/card-head';
import { batchHistory } from '@/modules/wms/batches/lenta';
import type { LentaLine } from '@/modules/wms/batches/lenta-lines';
import { batchLots } from '@/modules/wms/batches/lots';
import { batchNotesFor, mayDeleteNote, type BatchNote } from '@/modules/wms/batches/notes';
import { receiptsReadableBy } from '@/modules/wms/receipts/read-door';
import { roadHolds } from '@/modules/wms/tracking/eta';
import { pinLabel, type CheckpointKey } from '@/modules/wms/tracking/map-data';
import { BatchCard, batchTabMetadata } from '../batch-card';
import { NoteActions, NoteComposer, TruckFiles } from './lenta-controls';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return batchTabMetadata((await params).id, 'lenta');
}

/** How many entries stand open; the rest are one press away. */
const OPEN_ENTRIES = 60;

type Entry = { at: Date; id: string } & ({ note: BatchNote } | { line: LentaLine });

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
  const { tur } = await searchParams;
  const actor = await getActor();
  if (!actor) redirect('/login');
  const head = await loadBatchHead(id);
  if (!head) notFound();
  if (!mayOpenBatchCard(actor, head.batch)) notFound();
  if (!mayOpenBatchLenta(actor)) redirect('/');

  const show = tur === 'note' || tur === 'tarix' ? tur : 'hammasi';
  const canWrite = mayWriteBatchLenta(actor);
  const [t, ta, tb, format, notes, history, files, receiptFiles] = await Promise.all([
    getTranslations('batchLenta'),
    getTranslations('audit'),
    getTranslations('batches'),
    getFormatter(),
    batchNotesFor(id),
    show === 'note' ? [] : batchHistory(head, actor.permissions),
    db
      .select({
        id: attachments.id,
        fileName: attachments.fileName,
        contentType: attachments.contentType,
        kind: attachments.kind,
        uploadedBy: attachments.uploadedBy,
      })
      .from(attachments)
      .where(and(eq(attachments.entityType, 'batch'), eq(attachments.entityId, id)))
      .orderBy(asc(attachments.createdAt)),
    filesOfReceipts(id, actor),
  ]);

  const pinned = (notes ?? []).filter((note) => note.pinnedAt);
  const entries: Entry[] = [
    ...(show === 'tarix' ? [] : (notes ?? []).filter((note) => !note.pinnedAt)).map((note) => ({ at: note.createdAt, id: note.id, note })),
    ...history.map((line) => ({ at: line.at, id: line.id, line })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  const when = (at: Date) => format.dateTime(at, { dateStyle: 'short', timeStyle: 'short' });
  const held = roadHolds(head.originCode, head.destCode);
  const sentence = (line: LentaLine): string => {
    if (line.key === 'other' && line.field) {
      const { label, item } = auditFieldLabel(line.field.key);
      const name = label ? ta(`fields.${label}`) : line.field.key;
      return t('lines.other', { what: `${item ? `${name} · ${item}` : name}: ${formatAuditValue(line.field.after)}` });
    }
    if (line.key === 'checkpoint') {
      const pin = String(line.params.pin);
      const known = ['at_border', 'in_kg', 'in_kz', 'in_uz'].includes(pin);
      return t('lines.checkpoint', { pin: known ? tb(pinLabel(pin as CheckpointKey, held).label) : pin });
    }
    return t(`lines.${line.key}`, line.params);
  };

  const noteCard = (note: BatchNote) => (
    <div className="rounded-lg border border-line bg-warn/10 p-3 text-sm" data-testid="lenta-note">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold">
          {note.pinnedAt ? '📌' : '📝'} {note.authorName}
        </span>
        <span className="ml-auto text-xs text-ink-500">{when(note.createdAt)}</span>
      </div>
      <p className="mt-1 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{note.body}</p>
      {canWrite && (
        <NoteActions batchId={id} id={note.id} pinned={note.pinnedAt !== null} deletable={mayDeleteNote(actor, note.authorId)} />
      )}
    </div>
  );
  const list = (part: Entry[]) => (
    <ol className="space-y-2">
      {part.map((entry) =>
        'note' in entry ? (
          <li key={entry.id}>{noteCard(entry.note)}</li>
        ) : (
          <li key={entry.id} className="flex gap-2 border-l-2 border-line pl-3 text-sm" data-testid="lenta-line" data-key={entry.line.key}>
            <span aria-hidden>{entry.line.icon}</span>
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <p>{sentence(entry.line)}</p>
              {entry.line.note && <p className="text-ink-700">«{entry.line.note}»</p>}
              <p className="text-xs text-ink-500">
                {when(entry.at)} · {entry.line.actorName ?? t('system')}
              </p>
            </div>
          </li>
        ),
      )}
    </ol>
  );
  const filters = [
    { key: 'hammasi', href: `/batches/${id}/lenta`, label: t('filterAll') },
    { key: 'note', href: `/batches/${id}/lenta?tur=note`, label: t('filterNotes') },
    { key: 'tarix', href: `/batches/${id}/lenta?tur=tarix`, label: t('filterHistory') },
  ];

  return (
    <BatchCard head={head} actor={actor} active="lenta">
      {(canWrite || pinned.length > 0 || notes === null) && (
        <section className="card space-y-3" data-testid="lenta-notes">
          {notes === null ? (
            <p className="text-sm text-warn">{t('behind')}</p>
          ) : (
            canWrite && <NoteComposer batchId={id} />
          )}
          {pinned.length > 0 && (
            <div className="space-y-2" data-testid="lenta-pinned">
              <h2 className="section-title">{t('pinned')}</h2>
              {pinned.map((note) => (
                <div key={note.id}>{noteCard(note)}</div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="card space-y-2" data-testid="lenta-files">
        <h2 className="section-title">{t('files')}</h2>
        {files.length === 0 && !canWrite && <p className="text-sm text-ink-500">{t('filesEmpty')}</p>}
        <TruckFiles
          batchId={id}
          initial={files}
          editable={canWrite && actor.permissions.has('receipts.edit')}
          attachable={canWrite}
          removableIds={files.filter((file) => file.uploadedBy === actor.id).map((file) => file.id)}
        />
        {receiptFiles.length > 0 && (
          <Panel
            title={`📎 ${t('receiptFiles')}`}
            badge={String(receiptFiles.reduce((sum, receipt) => sum + receipt.files.length, 0))}
            testId="lenta-receipt-files"
          >
            <div className="space-y-2 px-3 pb-3">
              {receiptFiles.map((receipt) => (
                <div key={receipt.id}>
                  <Link href={`/receipts/${receipt.id}`} className="text-sm font-semibold text-brand-700 underline">
                    {receipt.owner} · {receipt.number}
                  </Link>
                  <AttachmentsPanel entityType="receipt" entityId={receipt.id} initial={receipt.files} editable={false} />
                </div>
              ))}
            </div>
          </Panel>
        )}
      </section>

      <section className="card space-y-3" data-testid="lenta-timeline">
        <nav className="flex flex-wrap gap-2">
          {filters.map((filter) => (
            <Link
              key={filter.key}
              href={filter.href}
              aria-current={filter.key === show ? 'true' : undefined}
              className={`${filter.key === show ? 'btn-primary' : 'btn-secondary'} btn-sm`}
              data-testid={`lenta-filter-${filter.key}`}
            >
              {filter.label}
            </Link>
          ))}
        </nav>
        {entries.length === 0 && <p className="text-sm text-ink-500">{t('empty')}</p>}
        {list(entries.slice(0, OPEN_ENTRIES))}
        {entries.length > OPEN_ENTRIES && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-brand-700">
              {t('older', { n: entries.length - OPEN_ENTRIES })}
            </summary>
            <div className="mt-2">{list(entries.slice(OPEN_ENTRIES))}</div>
          </details>
        )}
      </section>
    </BatchCard>
  );
}

/** The papers of the prixods aboard — only the prixods this reader may open: a file's NAME often carries a client. */
async function filesOfReceipts(batchId: string, actor: NonNullable<Awaited<ReturnType<typeof getActor>>>) {
  const lots = await batchLots(batchId);
  const ownerOf = new Map(lots.map((lot) => [lot.receiptId, lot.marking ?? lot.clientCode ?? '?']));
  if (ownerOf.size === 0) return [];
  const rows = await db
    .select({ id: receipts.id, warehouseId: receipts.warehouseId, number: receipts.number })
    .from(receipts)
    .where(inArray(receipts.id, [...ownerOf.keys()]))
    .orderBy(asc(receipts.number));
  const readable = await receiptsReadableBy(actor, rows);
  const open = rows.filter((row) => readable.has(row.id));
  if (open.length === 0) return [];
  const files = await db
    .select({
      id: attachments.id,
      fileName: attachments.fileName,
      contentType: attachments.contentType,
      kind: attachments.kind,
      receiptId: attachments.entityId,
    })
    .from(attachments)
    .where(and(eq(attachments.entityType, 'receipt'), inArray(attachments.entityId, open.map((row) => row.id))))
    .orderBy(asc(attachments.createdAt));
  return open
    .map((row) => ({ ...row, owner: ownerOf.get(row.id) ?? '?', files: files.filter((file) => file.receiptId === row.id) }))
    .filter((row) => row.files.length > 0);
}
