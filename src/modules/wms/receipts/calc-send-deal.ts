import { sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { db } from '../../platform/db/client';
import { violatedUnique } from '../../platform/db/errors';
import type { AuditContext } from '../../platform/audit/service';
import { insertActivityTx } from '../crm/service';
import { ftlReady } from '../ftl/service';

/**
 * The deal «🧮 Hisoblatishga yuborish» opens when a prixod has none (0153,
 * docs/TAX-REFUND-BITIMSIZ.md §J9 (1)) — born WITH the job's note, in ONE
 * transaction: the bot's coded landing's shape (`landCodedCard`,
 * calc/intake-land.ts). «The note exists» is then «its deal exists», so the
 * note id the page minted is the press's retry key: a retry finds the deal
 * through `cardOfNote` and finishes on it, and a TWIN of the press (two taps
 * of one form) cannot mint two deals — the deal's id is derived from the note
 * id, so the second INSERT meets the first's primary key and stands down.
 *
 * Everything pooled — the FTL probe, the client's code — is read BEFORE the
 * transaction (#714); the owner is the caller's (`hisobDealOwner`), written
 * exactly as given.
 */
const HISOB_DEAL_NS = '6a1c9e0b-7d55-4f0e-9b8e-0153a5ad0b5e';

/** The deal a send's note mints — the same id for every twin of one press. */
export function hisobDealIdFor(noteId: string): string {
  return uuidv5(`hisob-deal:${noteId}`, HISOB_DEAL_NS);
}

/**
 * Mint the deal and write the note on it. `null` = a twin of this very press
 * committed the deal first (its primary key or the note's): the caller reads
 * the card back through `cardOfNote` and goes on from there.
 */
export async function mintHisobDeal(input: {
  noteId: string;
  noteText: string;
  clientId: string;
  title: string;
  ownerId: string | null;
  ctx: AuditContext;
}): Promise<{ id: string; code: string } | null> {
  const [client, ftlOn] = await Promise.all([
    db.query.clients.findFirst({ where: (c, { eq }) => eq(c.id, input.clientId), columns: { clientCode: true } }),
    ftlReady(),
  ]);
  if (!client) return null;
  const { createDealInTx } = await import('../deals/service');
  const dealId = hisobDealIdFor(input.noteId);
  try {
    return await db.transaction(async (tx) => {
      const id = await createDealInTx(
        tx,
        { clientId: input.clientId, title: input.title, ownerId: input.ownerId },
        input.ctx,
        { clientCode: client.clientCode, ownerId: input.ownerId, ftlOn, id: dealId },
      );
      await insertActivityTx(
        tx,
        { id: input.noteId, kind: 'note', note: input.noteText, entityType: 'deal', entityId: id },
        input.ctx,
      );
      const [fresh] = (await tx.execute(sql`SELECT code FROM deals WHERE id = ${id}::uuid`)) as unknown as {
        code: string;
      }[];
      return { id, code: fresh?.code ?? '—' };
    });
  } catch (err) {
    const key = violatedUnique(err);
    if (key === 'deals_pkey' || key === 'crm_activities_pkey') return null;
    throw err;
  }
}
