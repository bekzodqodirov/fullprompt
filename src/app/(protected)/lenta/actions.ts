'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requestMeta } from '@/modules/platform/auth/session';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { getActor } from '@/modules/platform/rbac/authorize';
import {
  addNote,
  deleteNote,
  pinNote,
  type LentaOwner,
  type NoteActor,
  type NoteRefusal,
  type NoteResult,
} from '@/modules/wms/lenta/notes';

export type LentaRefusal = NoteRefusal | 'validation' | 'unauthenticated' | 'server_behind' | 'offline';
export type LentaAnswer = { ok: true } | { ok: false; error: LentaRefusal };

const ids = {
  id: z.string().uuid(),
  owner: z.object({ kind: z.enum(['batch', 'pickup']), id: z.string().uuid() }),
};
const addInput = z.object({ ...ids, body: z.string() });
const pinInput = z.object({ ...ids, pinned: z.boolean() });
const deleteInput = z.object(ids);

/** The door of each write is `wms/lenta/notes.ts`'s own; this only says who presses and turns a throw into words. */
async function press<T extends { owner: LentaOwner }>(
  parsed: z.SafeParseReturnType<unknown, T>,
  write: (actor: NoteActor, input: T) => Promise<NoteResult>,
): Promise<LentaAnswer> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'unauthenticated' };
  if (!parsed.success) return { ok: false, error: 'validation' };
  try {
    const result = await write(actor, parsed.data);
    if (result.ok) revalidatePath(`/${parsed.data.owner.kind === 'batch' ? 'batches' : 'zavod'}/${parsed.data.owner.id}/lenta`);
    return result;
  } catch (err) {
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    logger.error({ err, owner: parsed.data.owner }, '[lenta] note not saved');
    return { ok: false, error: 'offline' };
  }
}

export async function addNoteAction(input: z.input<typeof addInput>): Promise<LentaAnswer> {
  return press(addInput.safeParse(input), addNote);
}

export async function pinNoteAction(input: z.input<typeof pinInput>): Promise<LentaAnswer> {
  return press(pinInput.safeParse(input), pinNote);
}

export async function deleteNoteAction(input: z.input<typeof deleteInput>): Promise<LentaAnswer> {
  return press(deleteInput.safeParse(input), async (actor, { id }) => deleteNote(actor, id, await requestMeta()));
}
