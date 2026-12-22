import { and, desc, eq, isNull } from 'drizzle-orm';
import { writeAudit } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { isServerBehind } from '../../platform/db/errors';
import { batches, batchNotes, users } from '../../platform/db/schema';
import type { ScopedActor } from '../../platform/rbac/scope';
import { mayOpenBatchCard, mayWriteBatchLenta } from './card-door';

/**
 * The truck's notes — the ONE writer of `batch_notes` (0155, docs/PARTIYA-LENTA.md): typed to be remembered, so nobody
 * is messaged (his 1.3 a; the question that needs an answer is «Savol-javob», which does message). Every writer
 * re-asks the door itself: a page that hid the box proves nothing about a post.
 */
export const NOTE_MAX = 4000;

export interface NoteActor extends ScopedActor {
  id: string;
  fullName: string;
  roles: readonly string[];
  permissions: ReadonlySet<string>;
}

export type NoteRefusal = 'not_found' | 'forbidden' | 'empty' | 'too_long';
export type NoteResult = { ok: true } | { ok: false; error: NoteRefusal };
interface NoteMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export interface BatchNote {
  id: string;
  body: string;
  createdAt: Date;
  authorId: string;
  authorName: string;
  pinnedAt: Date | null;
}

/** The author, or an admin (his 1.4 a). */
export function mayDeleteNote(actor: Pick<NoteActor, 'id' | 'roles'>, authorId: string): boolean {
  return actor.id === authorId || actor.roles.includes('super_admin') || actor.roles.includes('admin');
}

/** Standing notes, newest first; `null` while the server's schema is one migration behind — the history still draws. */
export async function batchNotesFor(batchId: string): Promise<BatchNote[] | null> {
  try {
    return await db
      .select({
        id: batchNotes.id,
        body: batchNotes.body,
        createdAt: batchNotes.createdAt,
        authorId: batchNotes.createdBy,
        authorName: users.fullName,
        pinnedAt: batchNotes.pinnedAt,
      })
      .from(batchNotes)
      .innerJoin(users, eq(batchNotes.createdBy, users.id))
      .where(and(eq(batchNotes.batchId, batchId), isNull(batchNotes.deletedAt)))
      .orderBy(desc(batchNotes.createdAt), desc(batchNotes.id));
  } catch (err) {
    if (isServerBehind(err)) return null;
    throw err;
  }
}

async function writerRefusal(actor: NoteActor, batchId: string): Promise<NoteRefusal | null> {
  const batch = await db.query.batches.findFirst({
    where: eq(batches.id, batchId),
    columns: { originWarehouseId: true, destWarehouseId: true },
  });
  if (!batch || !mayOpenBatchCard(actor, batch)) return 'not_found';
  return mayWriteBatchLenta(actor) ? null : 'forbidden';
}

export async function addBatchNote(actor: NoteActor, input: { id: string; batchId: string; body: string }): Promise<NoteResult> {
  const body = input.body.trim();
  if (!body) return { ok: false, error: 'empty' };
  if (body.length > NOTE_MAX) return { ok: false, error: 'too_long' };
  const refusal = await writerRefusal(actor, input.batchId);
  if (refusal) return { ok: false, error: refusal };
  // The id is the form's: the same press sent twice (its answer lost on the road) is the same note.
  await db
    .insert(batchNotes)
    .values({ id: input.id, batchId: input.batchId, body, createdBy: actor.id })
    .onConflictDoNothing({ target: batchNotes.id });
  const stored = await db.query.batchNotes.findFirst({ where: eq(batchNotes.id, input.id) });
  return stored?.batchId === input.batchId && stored.createdBy === actor.id ? { ok: true } : { ok: false, error: 'not_found' };
}

/** 📌 — any writer: which note matters is the truck's question, not the author's. */
export async function pinBatchNote(actor: NoteActor, input: { id: string; pinned: boolean }): Promise<NoteResult> {
  const note = await standingNote(input.id);
  if (!note) return { ok: false, error: 'not_found' };
  const refusal = await writerRefusal(actor, note.batchId);
  if (refusal) return { ok: false, error: refusal };
  await db
    .update(batchNotes)
    .set(input.pinned ? { pinnedAt: new Date(), pinnedBy: actor.id } : { pinnedAt: null, pinnedBy: null })
    .where(and(eq(batchNotes.id, input.id), isNull(batchNotes.deletedAt)));
  return { ok: true };
}

/** Hides the note and leaves its trace: WHOSE note went and who took it away, never the text. */
export async function deleteBatchNote(actor: NoteActor, id: string, meta: NoteMeta = {}): Promise<NoteResult> {
  const note = await standingNote(id);
  if (!note) return { ok: false, error: 'not_found' };
  const refusal = await writerRefusal(actor, note.batchId);
  if (refusal) return { ok: false, error: refusal };
  if (!mayDeleteNote(actor, note.createdBy)) return { ok: false, error: 'forbidden' };
  await db.transaction(async (tx) => {
    const [gone] = await tx
      .update(batchNotes)
      .set({ deletedAt: new Date(), deletedBy: actor.id })
      .where(and(eq(batchNotes.id, id), isNull(batchNotes.deletedAt)))
      .returning({ id: batchNotes.id });
    if (!gone) return; // two presses: one line in the history
    await writeAudit(
      tx,
      { actorId: actor.id, ...meta },
      { entityType: 'batch', entityId: note.batchId, action: 'update', after: { noteDeleted: { author: note.authorName, noteId: id } } },
    );
  });
  return { ok: true };
}

async function standingNote(id: string) {
  const [row] = await db
    .select({ batchId: batchNotes.batchId, createdBy: batchNotes.createdBy, authorName: users.fullName })
    .from(batchNotes)
    .innerJoin(users, eq(batchNotes.createdBy, users.id))
    .where(and(eq(batchNotes.id, id), isNull(batchNotes.deletedAt)));
  return row;
}
