import { and, desc, eq, isNull } from 'drizzle-orm';
import { writeAudit } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { isServerBehind } from '../../platform/db/errors';
import { batches, batchNotes, pickups, users } from '../../platform/db/schema';
import type { ScopedActor } from '../../platform/rbac/scope';
import { mayOpenBatchCard, mayWriteBatchLenta } from '../batches/card-door';
import { mayOpenPickupLenta, mayWritePickupLenta } from '../pickups/lenta-door';

/**
 * The notes of a truck or a factory trip — the ONE writer of `batch_notes` (0157, 0158; docs/PARTIYA-LENTA.md): typed to be remembered, so nobody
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

/** Whose «Lenta» a note stands in. */
export type LentaOwner = { kind: 'batch' | 'pickup'; id: string };

export type NoteRefusal = 'not_found' | 'forbidden' | 'empty' | 'too_long';
export type NoteResult = { ok: true } | { ok: false; error: NoteRefusal };
interface NoteMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export interface LentaNote {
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
export async function notesFor(owner: LentaOwner): Promise<LentaNote[] | null> {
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
      .where(and(eq(ownerColumn(owner.kind), owner.id), isNull(batchNotes.deletedAt)))
      .orderBy(desc(batchNotes.createdAt), desc(batchNotes.id));
  } catch (err) {
    if (isServerBehind(err)) return null;
    throw err;
  }
}

const ownerColumn = (kind: LentaOwner['kind']) => (kind === 'batch' ? batchNotes.batchId : batchNotes.pickupId);

async function writerRefusal(actor: NoteActor, owner: LentaOwner): Promise<NoteRefusal | null> {
  if (owner.kind === 'pickup') {
    const trip = await db.query.pickups.findFirst({ where: eq(pickups.id, owner.id), columns: { destWarehouseId: true } });
    if (!trip || !mayOpenPickupLenta(actor, trip.destWarehouseId)) return 'not_found';
    return mayWritePickupLenta(actor, trip.destWarehouseId) ? null : 'forbidden';
  }
  const batch = await db.query.batches.findFirst({
    where: eq(batches.id, owner.id),
    columns: { originWarehouseId: true, destWarehouseId: true },
  });
  if (!batch || !mayOpenBatchCard(actor, batch)) return 'not_found';
  return mayWriteBatchLenta(actor) ? null : 'forbidden';
}

export async function addNote(
  actor: NoteActor,
  input: { id: string; owner: LentaOwner; body: string },
): Promise<NoteResult> {
  const body = input.body.trim();
  if (!body) return { ok: false, error: 'empty' };
  if (body.length > NOTE_MAX) return { ok: false, error: 'too_long' };
  const refusal = await writerRefusal(actor, input.owner);
  if (refusal) return { ok: false, error: refusal };
  // The id is the form's: the same press sent twice (its answer lost on the road) is the same note.
  await db
    .insert(batchNotes)
    .values({
      id: input.id,
      ...(input.owner.kind === 'batch' ? { batchId: input.owner.id } : { pickupId: input.owner.id }),
      body,
      createdBy: actor.id,
    })
    .onConflictDoNothing({ target: batchNotes.id });
  const stored = await db.query.batchNotes.findFirst({
    where: and(eq(batchNotes.id, input.id), eq(ownerColumn(input.owner.kind), input.owner.id)),
  });
  return stored?.createdBy === actor.id ? { ok: true } : { ok: false, error: 'not_found' };
}

/** 📌 — any writer: which note matters is the truck's (the trip's) question, not the author's. */
export async function pinNote(actor: NoteActor, input: { id: string; pinned: boolean }): Promise<NoteResult> {
  const note = await standingNote(input.id);
  if (!note) return { ok: false, error: 'not_found' };
  const refusal = await writerRefusal(actor, note.owner);
  if (refusal) return { ok: false, error: refusal };
  await db
    .update(batchNotes)
    .set(input.pinned ? { pinnedAt: new Date(), pinnedBy: actor.id } : { pinnedAt: null, pinnedBy: null })
    .where(and(eq(batchNotes.id, input.id), isNull(batchNotes.deletedAt)));
  return { ok: true };
}

/** Hides the note and leaves its trace: WHOSE note went and who took it away, never the text. */
export async function deleteNote(actor: NoteActor, id: string, meta: NoteMeta = {}): Promise<NoteResult> {
  const note = await standingNote(id);
  if (!note) return { ok: false, error: 'not_found' };
  const refusal = await writerRefusal(actor, note.owner);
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
      { entityType: note.owner.kind, entityId: note.owner.id, action: 'update', after: { noteDeleted: { author: note.authorName, noteId: id } } },
    );
  });
  return { ok: true };
}

async function standingNote(id: string) {
  const [row] = await db
    .select({ batchId: batchNotes.batchId, pickupId: batchNotes.pickupId, createdBy: batchNotes.createdBy, authorName: users.fullName })
    .from(batchNotes)
    .innerJoin(users, eq(batchNotes.createdBy, users.id))
    .where(and(eq(batchNotes.id, id), isNull(batchNotes.deletedAt)));
  if (!row) return undefined;
  const owner: LentaOwner = row.batchId ? { kind: 'batch', id: row.batchId } : { kind: 'pickup', id: row.pickupId! };
  return { owner, createdBy: row.createdBy, authorName: row.authorName };
}
