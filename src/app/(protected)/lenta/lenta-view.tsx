import type { ReactNode } from 'react';
import Link from 'next/link';
import { asc, and, eq } from 'drizzle-orm';
import { getFormatter, getTranslations } from 'next-intl/server';
import { AttachmentsPanel, type AttachmentItem } from '@/components/attachments-panel';
import { Panel } from '@/components/panel';
import { auditFieldLabel, formatAuditValue } from '@/modules/platform/audit/fields';
import { db } from '@/modules/platform/db/client';
import { attachments } from '@/modules/platform/db/schema';
import type { LentaLine } from '@/modules/wms/batches/lenta-lines';
import { mayDeleteNote, notesFor, type LentaNote, type LentaOwner, type NoteActor } from '@/modules/wms/lenta/notes';
import { NoteActions, NoteComposer, OwnFiles } from './controls';

/** How many entries stand open; the rest are one press away. */
const OPEN_ENTRIES = 60;

export type LentaShow = 'hammasi' | 'note' | 'tarix';
export const lentaShow = (tur: string | undefined): LentaShow => (tur === 'note' || tur === 'tarix' ? tur : 'hammasi');

type Entry = { at: Date; id: string } & ({ note: LentaNote } | { line: LentaLine });

/** A fold of somebody else's files: the prixods', the factories'. */
export interface LentaFileFold {
  testId: string;
  title: string;
  groups: { id: string; label: string; href?: string; entityType: string; files: AttachmentItem[] }[];
}

/**
 * «Lenta» as it is drawn for a truck and for a factory trip (docs/PARTIYA-LENTA.md): write a note, the pinned ones, the
 * files, one timeline. The page behind it has judged the reader and read the history; what differs between the two is
 * handed in as words.
 */
export async function LentaView(props: {
  owner: LentaOwner;
  /** The page's own address, without a query. */
  href: string;
  actor: NoteActor;
  canWrite: boolean;
  show: LentaShow;
  history: LentaLine[];
  words: { noteHint: string; files: string };
  folds: LentaFileFold[];
  /** Between the own files and the folds (a truck's client invoices). */
  children?: ReactNode;
  hasExtraFiles?: boolean;
  /** A line whose words the owner's page knows better. */
  say?: (line: LentaLine) => string | null;
}) {
  const { owner, href, actor, canWrite, show, history, words, folds } = props;
  const [t, ta, format, notes, files] = await Promise.all([
    getTranslations('batchLenta'),
    getTranslations('audit'),
    getFormatter(),
    notesFor(owner),
    db
      .select({
        id: attachments.id,
        fileName: attachments.fileName,
        contentType: attachments.contentType,
        kind: attachments.kind,
        uploadedBy: attachments.uploadedBy,
      })
      .from(attachments)
      .where(and(eq(attachments.entityType, owner.kind), eq(attachments.entityId, owner.id)))
      .orderBy(asc(attachments.createdAt)),
  ]);

  const pinned = (notes ?? []).filter((note) => note.pinnedAt);
  const entries: Entry[] = [
    ...(show === 'tarix' ? [] : (notes ?? []).filter((note) => !note.pinnedAt)).map((note) => ({ at: note.createdAt, id: note.id, note })),
    ...(show === 'note' ? [] : history).map((line) => ({ at: line.at, id: line.id, line })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  const when = (at: Date) => format.dateTime(at, { dateStyle: 'short', timeStyle: 'short' });
  const sentence = (line: LentaLine): string => {
    const own = props.say?.(line);
    if (own) return own;
    if (line.key === 'other' && line.field) {
      const { label, item } = auditFieldLabel(line.field.key);
      const name = label ? ta(`fields.${label}`) : line.field.key;
      return t('lines.other', { what: `${item ? `${name} · ${item}` : name}: ${formatAuditValue(line.field.after)}` });
    }
    return t(`lines.${line.key}`, line.params);
  };

  const noteCard = (note: LentaNote) => (
    <div className="rounded-lg border border-line bg-warn/10 p-3 text-sm" data-testid="lenta-note">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold">
          {note.pinnedAt ? '📌' : '📝'} {note.authorName}
        </span>
        <span className="ml-auto text-xs text-ink-500">{when(note.createdAt)}</span>
      </div>
      <p className="mt-1 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{note.body}</p>
      {canWrite && (
        <NoteActions owner={owner} id={note.id} pinned={note.pinnedAt !== null} deletable={mayDeleteNote(actor, note.authorId)} />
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
    { key: 'hammasi', href, label: t('filterAll') },
    { key: 'note', href: `${href}?tur=note`, label: t('filterNotes') },
    { key: 'tarix', href: `${href}?tur=tarix`, label: t('filterHistory') },
  ];

  return (
    <>
      {(canWrite || pinned.length > 0 || notes === null) && (
        <section className="card space-y-3" data-testid="lenta-notes">
          {notes === null ? (
            <p className="text-sm text-warn">{t('behind')}</p>
          ) : (
            canWrite && <NoteComposer owner={owner} hint={words.noteHint} />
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
        <h2 className="section-title">{words.files}</h2>
        {files.length === 0 && !props.hasExtraFiles && !canWrite && <p className="text-sm text-ink-500">{t('filesEmpty')}</p>}
        <OwnFiles
          owner={owner}
          initial={files}
          editable={canWrite && actor.permissions.has('receipts.edit')}
          attachable={canWrite}
          removableIds={files.filter((file) => file.uploadedBy === actor.id).map((file) => file.id)}
        />
        {props.children}
        {folds
          .filter((fold) => fold.groups.length > 0)
          .map((fold) => (
            <Panel
              key={fold.testId}
              title={`📎 ${fold.title}`}
              badge={String(fold.groups.reduce((sum, group) => sum + group.files.length, 0))}
              testId={fold.testId}
            >
              <div className="space-y-2 px-3 pb-3">
                {fold.groups.map((group) => (
                  <div key={group.id}>
                    {group.href ? (
                      <Link href={group.href} className="text-sm font-semibold text-brand-700 underline">
                        {group.label}
                      </Link>
                    ) : (
                      <p className="text-sm font-semibold">{group.label}</p>
                    )}
                    <AttachmentsPanel entityType={group.entityType} entityId={group.id} initial={group.files} editable={false} />
                  </div>
                ))}
              </div>
            </Panel>
          ))}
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
    </>
  );
}
