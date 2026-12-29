import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { attachments, lotGoodPhotos } from '../../platform/db/schema';
import { purgeAttachment } from '../../platform/files/service';
import { logger } from '../../platform/logger';
import { invoiceDraftReady } from '../documents/invoice-draft-ready';
import { nameKey } from './composition-math';
import { compositionDoor, CompositionError, type CompositionActor } from './lot-composition';

/**
 * A tarkib good's own picture (docs/FURA-INVOYSI.md; the owner, 2026-12-29 —
 * «tovarni tarkibga ham rasm qo'yish imkoni bo'lsin, majburiy emas»).
 *
 * An attachment of its OWN type on the lot, never `receipt_lot`: that type's
 * first photo is what the loader, /stock and the Ostatka Excel draw as the
 * cargo itself. Kept by the good's name, because a tarkib save writes every
 * line anew.
 */
export const LOT_GOOD_TYPE = 'lot_good';

/** lot → `nameKey` → attachment. Empty on a server one migration behind. */
export async function goodPhotosFor(lotIds: readonly string[]): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>();
  if (lotIds.length === 0 || !(await invoiceDraftReady())) return out;
  const rows = await db.select().from(lotGoodPhotos).where(inArray(lotGoodPhotos.lotId, [...lotIds]));
  for (const row of rows) {
    const lot = out.get(row.lotId) ?? new Map<string, string>();
    lot.set(row.nameKey, row.attachmentId);
    out.set(row.lotId, lot);
  }
  return out;
}

const own = (lotId: string, name: string) =>
  and(eq(lotGoodPhotos.lotId, lotId), eq(lotGoodPhotos.nameKey, nameKey(name)));

/** May this person put a picture on this lot's goods — the upload route's question, the tarkib's own door. */
export async function mayPutGoodPhoto(actor: CompositionActor, lotId: string): Promise<boolean> {
  try {
    await compositionDoor(actor, lotId, { requireConfirmed: true });
    return true;
  } catch (err) {
    if (err instanceof CompositionError) return false;
    throw err;
  }
}

/** Put an uploaded picture on a good (null takes it off). The replaced file goes with it. */
export async function setGoodPhoto(
  input: { lotId: string; name: string; attachmentId: string | null },
  actor: CompositionActor,
): Promise<'ok' | 'server_behind' | 'not_found'> {
  await compositionDoor(actor, input.lotId, { requireConfirmed: true });
  if (!(await invoiceDraftReady())) return 'server_behind';
  if (nameKey(input.name) === '') return 'not_found';
  if (input.attachmentId !== null) {
    const file = await db.query.attachments.findFirst({ where: eq(attachments.id, input.attachmentId) });
    if (!file || file.entityType !== LOT_GOOD_TYPE || file.entityId !== input.lotId || file.kind !== 'photo') {
      return 'not_found';
    }
  }
  const [before] = await db.select().from(lotGoodPhotos).where(own(input.lotId, input.name));
  if (input.attachmentId === null) {
    await db.delete(lotGoodPhotos).where(own(input.lotId, input.name));
  } else {
    const set = { attachmentId: input.attachmentId, setBy: actor.id, setAt: new Date() };
    await db
      .insert(lotGoodPhotos)
      .values({ lotId: input.lotId, nameKey: nameKey(input.name), ...set })
      .onConflictDoUpdate({ target: [lotGoodPhotos.lotId, lotGoodPhotos.nameKey], set });
  }
  if (before && before.attachmentId !== input.attachmentId) await purgeAttachment(before.attachmentId);
  return 'ok';
}

/**
 * After a tarkib save: a good corrected in place («krosofka» → «krossovka»)
 * keeps its picture. Same row, old name gone, new name new — anything less
 * plain is left alone. After the commit and never throwing.
 */
export async function carryGoodPhotos(
  lotId: string,
  before: readonly { name: string }[],
  after: readonly { name: string }[],
): Promise<void> {
  try {
    if (before.length !== after.length || !(await invoiceDraftReady())) return;
    const was = new Set(before.map((l) => nameKey(l.name)));
    const is = new Set(after.map((l) => nameKey(l.name)));
    for (const [i, line] of before.entries()) {
      const next = nameKey(after[i]!.name);
      if (is.has(nameKey(line.name)) || was.has(next)) continue;
      // A picture left from an earlier good of that name gives way.
      const [mine] = await db.select().from(lotGoodPhotos).where(own(lotId, line.name));
      if (!mine) continue;
      await db.delete(lotGoodPhotos).where(own(lotId, next));
      await db.update(lotGoodPhotos).set({ nameKey: next }).where(own(lotId, line.name));
    }
  } catch (err) {
    logger.warn({ err, lotId }, '[tarkib] a renamed good lost its picture');
  }
}
