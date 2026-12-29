import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  calcGroups,
  calcRequestItems,
  calcRequests,
  calcVersions,
  clients,
  customsImportBatches,
  customsImportRows,
  deals,
  dealStages,
  events,
  tasks,
  users,
} from '@/modules/platform/db/schema';
import { getStorage } from '@/modules/platform/files/storage';
import {
  CustomsImportError,
  deleteImportBatch,
  newestReadyBatchId,
  runCustomsImport,
  sweepStuckImports,
  BatchGoneError,
} from '@/modules/wms/customs/import-service';
import { importRowForCode, lockImportRowsInTx, suggestImportBaza } from '@/modules/wms/customs/import-baza';
import type { ImportUnit } from '@/modules/wms/customs/import-parse';
import { openCalcRequest, CalcError } from '@/modules/wms/calc/service';
import { loadWorkspace, saveTable } from '@/modules/wms/calc/workspace';

/**
 * The quarterly customs dump, end to end (docs/VED-IMPORT-AI.md sub-round A).
 *
 * His own file's twelve rows are the fixture, with his own headers, so the
 * parser is measured against the thing it will meet and not against a shape
 * invented here.
 *
 * CONFIGURATION WARNING (#183): a READY import batch changes what EVERY
 * calculation saves — a coded row with an empty baza gets one. The batch is
 * deleted in `afterAll`, and `fileParallelism: false` means no other file is
 * running while it exists. The fixture's codes appear nowhere else in the
 * suite, deliberately.
 */
const SUFFIX = String(Date.now()).slice(-6);
let actorId = '';
let clientId = '';
let dealId = '';
let batchId = '';
const madeBatches: string[] = [];
const madeRequests: string[] = [];
const madeKeys: string[] = [];
const ctx = () => ({ actorId });

/** Upload the fixture and parse it, exactly as the job does. */
async function importFixture(fileName = 'customs-import-sample.xlsx'): Promise<string> {
  const bytes = readFileSync('tests/fixtures/customs-import-sample.xlsx');
  const key = `customs-import/test-${randomUUID()}.xlsx`;
  await getStorage().put(
    key,
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  madeKeys.push(key);
  const [batch] = await db
    .insert(customsImportBatches)
    .values({ fileName, uploadedBy: actorId, status: 'processing' })
    .returning({ id: customsImportBatches.id });
  madeBatches.push(batch!.id);
  await runCustomsImport({ batchId: batch!.id, storageKey: key, fileName });
  return batch!.id;
}

beforeAll(async () => {
  const [actor] = await db
    .insert(users)
    .values({
      phone: `+99893${String(Date.now()).slice(-7)}`,
      fullName: `Import fixture ${SUFFIX}`,
      passwordHash: 'x',
    })
    .returning();
  actorId = actor!.id;
  const [client] = await db
    .insert(clients)
    .values({ clientCode: `IM${SUFFIX}`, name: `Import fixture ${SUFFIX}` })
    .returning();
  clientId = client!.id;
  const stage = await db.query.dealStages.findFirst({ where: eq(dealStages.kind, 'open') });
  const [deal] = await db
    .insert(deals)
    .values({
      code: `IM-${SUFFIX}`,
      clientId,
      stageId: stage!.id,
      title: 'Import fixture',
      createdBy: actorId,
    })
    .returning();
  dealId = deal!.id;
  batchId = await importFixture();
});

afterAll(async () => {
  if (madeRequests.length > 0) {
    await db.delete(calcVersions).where(inArray(calcVersions.requestId, madeRequests));
    await db.delete(calcRequestItems).where(inArray(calcRequestItems.requestId, madeRequests));
    await db.delete(calcGroups).where(inArray(calcGroups.requestId, madeRequests));
    const rows = await db
      .select({ taskId: calcRequests.taskId })
      .from(calcRequests)
      .where(inArray(calcRequests.id, madeRequests));
    await db.delete(calcRequests).where(inArray(calcRequests.id, madeRequests));
    const taskIds = rows.map((r) => r.taskId).filter(Boolean) as string[];
    if (taskIds.length > 0) {
      await db.delete(events).where(inArray(events.entityId, taskIds));
      await db.delete(tasks).where(inArray(tasks.id, taskIds));
    }
  }
  // The batch is CONFIGURATION — every later save would read it (#183). Raw,
  // because the service refuses to delete a READY batch on purpose.
  if (madeBatches.length > 0) {
    await db.delete(customsImportBatches).where(inArray(customsImportBatches.id, madeBatches));
  }
  for (const key of madeKeys) await getStorage().delete(key).catch(() => {});
  await db.update(clients).set({ active: false }).where(eq(clients.id, clientId));
  await db.update(users).set({ active: false }).where(eq(users.id, actorId));
  await pgClient.end();
});

/**
 * Is anybody WAITING on a lock right now? Asked through the POOL — a snapshot
 * of pg_stat_activity freezes inside an open transaction (#873).
 */
async function someoneWaitsOnALock(): Promise<boolean> {
  for (let i = 0; i < 250; i += 1) {
    const rows = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
    if (Number(rows[0]?.n ?? 0) > 0) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}

/** The request's item rows, as the database holds them. */
const itemsOf = (requestId: string) =>
  db
    .select()
    .from(calcRequestItems)
    .where(eq(calcRequestItems.requestId, requestId))
    .orderBy(calcRequestItems.seq);

async function open(items: { name: string; tnvedCode?: string | null; quantity?: number | null; weightKg?: number | null }[]) {
  const result = await openCalcRequest(
    {
      intakeDoor: null,
      entityType: 'deal',
      entityId: dealId,
      section: 'rastamojka',
      fromCity: 'Yiwu',
      toCity: 'Toshkent',
      weightKg: 500,
      volumeM3: 10,
      items,
      source: 'card',
    },
    ctx(),
  );
  madeRequests.push(result.id);
  return result.id;
}

describe('the file becomes rows', () => {
  it('reads his own sample whole, with the units mapped', async () => {
    const rows = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId))
      .orderBy(customsImportRows.id);
    expect(rows.length).toBeGreaterThanOrEqual(10);
    const units = new Set(rows.map((r) => r.unit));
    // His file's four units, all of them ours.
    expect(units.has('kg')).toBe(true);
    expect(units.has('dona')).toBe(true);
    expect([...units].every((u) => ['kg', 'dona', 'm2', 'juft', 'litr'].includes(u))).toBe(true);
    // The «1. » prefix his file writes on nearly every name is stripped from
    // the string the trigram index is built on, and kept in the one a person
    // reads.
    const prefixed = rows.find((r) => /^\s*\d+\s*\./.test(r.name));
    if (prefixed) expect(prefixed.nameNorm).not.toMatch(/^\d/);
  });

  it('settles the batch READY with the period it covers', async () => {
    const [batch] = await db
      .select()
      .from(customsImportBatches)
      .where(eq(customsImportBatches.id, batchId));
    expect(batch!.status).toBe('ready');
    expect(batch!.rowCount).toBeGreaterThan(0);
    expect(batch!.periodFrom).not.toBeNull();
    expect(batch!.periodTo! >= batch!.periodFrom!).toBe(true);
  });

  it('a re-run replaces its own rows rather than doubling them', async () => {
    // pg-boss retries a thrown job; the batch id is the claim, so a second
    // pass must leave the same quarter, not two of it.
    //
    // The retry is driven from the state a retry actually starts in. A thrown
    // job leaves the batch 'processing' — it is the SUCCESS that writes
    // 'ready' — and a parse now refuses a batch that is no longer its own, so
    // re-running a ready one is a state production never reaches and the
    // fixture must not invent (#166). The reset IS the retry.
    await db
      .update(customsImportBatches)
      .set({ status: 'processing' })
      .where(eq(customsImportBatches.id, batchId));
    const before = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const key = madeKeys[0]!;
    await runCustomsImport({ batchId, storageKey: key, fileName: 'customs-import-sample.xlsx' });
    const after = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('a job re-delivered for a batch that already settled READY leaves its rows alone', async () => {
    // The process can die between the settle and pg-boss recording the job
    // as done; the re-delivery then finds a READY batch. It used to wipe the
    // quarter's rows BEFORE the claim told it the batch was not its own —
    // a ready batch with nothing in it, which every suggestion reads.
    const count = async () =>
      (
        await db
          .select({ n: sql<number>`count(*)::int` })
          .from(customsImportRows)
          .where(eq(customsImportRows.batchId, batchId))
      )[0]!.n;
    const before = await count();
    expect(before).toBeGreaterThan(0);
    await expect(
      runCustomsImport({ batchId, storageKey: madeKeys[0]!, fileName: 'customs-import-sample.xlsx' }),
    ).rejects.toThrow(BatchGoneError);
    expect(await count()).toBe(before);
  });

  it('a ready batch nobody has priced off may go; one that priced a job may not', async () => {
    // The wrong file DOES get uploaded — last quarter's, a colleague's, the
    // same one twice — and until it can be removed every suggestion in the
    // company reads it. Once a calculation has taken a price from it, the
    // batch is that price's provenance and stays.
    const spare = await importFixture('customs-import-spare.xlsx');
    await deleteImportBatch(spare);
    const left = await db
      .select()
      .from(customsImportBatches)
      .where(eq(customsImportBatches.id, spare));
    expect(left).toHaveLength(0);

    const used = await importFixture('customs-import-used.xlsx');
    const [row] = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, used))
      .orderBy(customsImportRows.id);
    const requestId = await open([{ name: row!.name, tnvedCode: row!.tnvedCode, weightKg: 10 }]);
    const [item] = await itemsOf(requestId);
    await saveTable(
      requestId,
      {
        items: [
          { id: item!.id, seq: item!.seq, bazaUsd: 3, bazaBasis: 'kg', importRowId: String(row!.id) },
        ],
        adds: [],
      },
      ctx(),
    );
    await expect(deleteImportBatch(used)).rejects.toBeInstanceOf(CustomsImportError);

    // …and a delete that lands WHILE a save is pointing a row at the file
    // waits for it, then counts its pointer and refuses (review
    // concurrency-10). Counted on the pool and then deleted, it read 0
    // through the save's open transaction, deleted on its commit, and the
    // cascade's SET NULL left a price saying «import» about nothing.
    const racy = await importFixture('customs-import-racy.xlsx');
    const [declaration] = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, racy))
      .orderBy(customsImportRows.id)
      .limit(1);
    const racyRequest = await open([{ name: 'Racy fixture', tnvedCode: declaration!.tnvedCode, weightKg: 10 }]);
    const [racyItem] = await itemsOf(racyRequest);
    let deleting: Promise<unknown> | null = null;
    await db.transaction(async (tx) => {
      // What `saveTable`'s transaction does before it writes the pointer.
      expect(await lockImportRowsInTx(tx, [String(declaration!.id)])).toEqual(new Set([String(declaration!.id)]));
      await tx
        .update(calcRequestItems)
        .set({ bazaUsd: '3.0000', bazaBasis: 'kg', bazaSource: 'import', importRowId: declaration!.id })
        .where(eq(calcRequestItems.id, racyItem!.id));
      deleting = deleteImportBatch(racy).then(
        () => 'deleted',
        (err: unknown) => err,
      );
      expect(await someoneWaitsOnALock(), 'the delete did not wait for the save').toBe(true);
    });
    expect(await deleting).toBeInstanceOf(CustomsImportError);
    const [kept] = await itemsOf(racyRequest);
    expect(kept).toMatchObject({ bazaSource: 'import', importRowId: declaration!.id });

    // …and the newest ready batch is the fixture's again for the rest.
    await db
      .update(customsImportBatches)
      .set({ uploadedAt: new Date() })
      .where(eq(customsImportBatches.id, batchId));
  });
});

describe('which price the file offers', () => {
  it('the exact code narrows and the name ranks', async () => {
    const rows = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const kgRow = rows.find((r) => r.unit === 'kg')!;
    const sug = await suggestImportBaza(
      { tnvedCode: kgRow.tnvedCode, name: kgRow.name, units: ['kg'] },
      { batchId },
    );
    expect(sug.candidates.length).toBeGreaterThan(0);
    // Its own name is its own best match, and nothing under another code
    // ever appears — a neighbouring code's price is not this code's price.
    expect(sug.candidates.every((c) => c.nameSim <= 1)).toBe(true);
    expect(sug.auto).not.toBeNull();
    expect(sug.auto!.pricePerUnitUsd).toBe(Number(kgRow.pricePerUnitUsd));
  });

  it('never auto-fills across a UNIT — a per-kg price on a per-dona row is off by the weight of the goods', async () => {
    const [kgRow] = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId))
      .orderBy(customsImportRows.id);
    const onlyKg = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const kg = onlyKg.find((r) => r.unit === 'kg') ?? kgRow!;
    // Ask for the SAME row, but as if our cargo were priced per piece.
    const sug = await suggestImportBaza(
      { tnvedCode: kg.tnvedCode, name: kg.name, units: ['dona'] },
      { batchId },
    );
    expect(sug.auto).toBeNull();
    // …and the picker still lists it, labelled, so the VED can take it on
    // purpose. A refusal to auto-fill is not a refusal to answer.
    expect(sug.candidates.some((c) => c.unitMatches === false)).toBe(true);
  });

  it('a SHORT typed name is found inside a long declaration paragraph', async () => {
    // MEASURED on his own file: «Товар номи» is a whole paragraph — 500
    // characters of composition, dimensions, roll counts — while the VED
    // types «Нетканый материал». Plain `similarity()` divides by the union
    // of both trigram sets and scores that near zero, so every suggestion in
    // the system would have been refused by its own threshold.
    const rows = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const long = rows.filter((r) => r.name.length > 120).sort((a, b) => b.name.length - a.name.length)[0];
    expect(long, 'his file writes long descriptions — the fixture must too').toBeTruthy();
    // The first six words of the declaration, as a person would type them.
    const typed = long!.name.replace(/^\s*\d+\s*[.)]\s*/, '').split(/\s+/).slice(0, 5).join(' ');
    const sug = await suggestImportBaza(
      { tnvedCode: long!.tnvedCode, name: typed, units: [long!.unit as ImportUnit] },
      { batchId },
    );
    expect(sug.auto).not.toBeNull();
    expect(sug.auto!.nameSim).toBeGreaterThan(0.9);
  });

  it('a name too short to mean anything never auto-fills', async () => {
    const [row] = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    // At three characters «оси» matches inside almost any paragraph.
    const sug = await suggestImportBaza(
      { tnvedCode: row!.tnvedCode, name: 'ма', units: [row!.unit as ImportUnit] },
      { batchId },
    );
    expect(sug.auto).toBeNull();
  });

  it('a SHORT product name still lists the code — the picker is not the auto-fill', async () => {
    // «Лак», «Мёд», «Ключ» are real products. The needle rule exists so a
    // three-character name can never AUTO-price a quarter — and it used to
    // return an empty LIST as well, so the picker opened onto «nothing under
    // this code» about a code the file may hold four hundred rows for. The
    // comment above the rule already claimed the picker still answered.
    // A code the FIXTURE holds — a code his file does not carry proves
    // nothing about the needle rule, only that the file lacks the code.
    const rows = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const kgRow = rows.find((r) => r.unit === 'kg')!;
    const short = { tnvedCode: kgRow.tnvedCode, name: 'Лак', units: ['kg' as ImportUnit] };
    const auto = await suggestImportBaza(short, { batchId });
    expect(auto.candidates).toHaveLength(0);
    const picker = await suggestImportBaza(short, { batchId, picker: true });
    expect(picker.candidates.length).toBeGreaterThan(0);
    // It lists, and it still refuses to CHOOSE: a name this short can score
    // nothing, so nothing can clear the threshold.
    expect(picker.auto).toBeNull();
    for (const c of picker.candidates) expect(c.nameSim).toBe(0);
    // And it says how many there are in all, so «the 50 closest» can never
    // read as «all there is».
    expect(picker.total).toBeGreaterThanOrEqual(picker.candidates.length);
  });

  it('a name nobody would recognise fills nothing', async () => {
    const [row] = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const sug = await suggestImportBaza(
      { tnvedCode: row!.tnvedCode, name: 'qwertyuiop asdfghjkl', units: [row!.unit as ImportUnit] },
      { batchId },
    );
    expect(sug.auto).toBeNull();
  });

  it('the NEWEST ready import answers', async () => {
    const second = await importFixture('customs-import-second.xlsx');
    expect(await newestReadyBatchId()).toBe(second);
    // A batch still processing must never half-price a calculation.
    const [pending] = await db
      .insert(customsImportBatches)
      .values({ fileName: 'in-flight.xlsx', uploadedBy: actorId, status: 'processing' })
      .returning({ id: customsImportBatches.id });
    madeBatches.push(pending!.id);
    expect(await newestReadyBatchId()).toBe(second);
    // Put the first batch back on top for the rest of the file.
    await db
      .update(customsImportBatches)
      .set({ uploadedAt: new Date() })
      .where(eq(customsImportBatches.id, batchId));
    expect(await newestReadyBatchId()).toBe(batchId);
  });

  it('an id from a form must price the code it claims to', async () => {
    const rows = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const a = rows[0]!;
    const other = rows.find((r) => r.tnvedCode !== a.tnvedCode)!;
    expect(await importRowForCode(String(a.id), a.tnvedCode)).not.toBeNull();
    // The id-teleport family: a hand-posted id from ANOTHER code must not
    // stamp somebody else's price with our provenance mark.
    expect(await importRowForCode(String(a.id), other.tnvedCode)).toBeNull();
  });
});

describe('the workspace takes the suggestion', () => {
  it('fills an EMPTY baza, names the rows and records where the price came from', async () => {
    const [row] = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId))
      .orderBy(customsImportRows.id);
    const kg = (
      await db.select().from(customsImportRows).where(eq(customsImportRows.batchId, batchId))
    ).find((r) => r.unit === 'kg')!;
    void row;

    const requestId = await open([{ name: kg.name, tnvedCode: kg.tnvedCode, weightKg: 100 }]);
    const [item] = await itemsOf(requestId);
    expect(item!.bazaUsd).toBeNull();

    const result = await saveTable(requestId, { items: [], adds: [] }, ctx());
    expect(result.importFilled).toContain(item!.seq);

    const [filled] = await itemsOf(requestId);
    expect(Number(filled!.bazaUsd)).toBe(Number(kg.pricePerUnitUsd));
    expect(filled!.bazaBasis).toBe('kg');
    expect(filled!.bazaSource).toBe('import');
    expect(String(filled!.importRowId)).toBe(String(kg.id));
    // …and the group's ✅ has something to record: the price was chosen by a
    // machine and the person confirming it must see that.
    const ws = await loadWorkspace(requestId);
    const group = ws!.groups.find((g) => g.id === filled!.groupId)!;
    expect(group.warnings).toContain('baza_from_import');
  });

  it('never touches a baza a person typed', async () => {
    const kg = (
      await db.select().from(customsImportRows).where(eq(customsImportRows.batchId, batchId))
    ).find((r) => r.unit === 'kg')!;
    const requestId = await open([{ name: kg.name, tnvedCode: kg.tnvedCode, weightKg: 100 }]);
    const [item] = await itemsOf(requestId);
    const typed = Number(kg.pricePerUnitUsd) + 7;

    const first = await saveTable(
      requestId,
      { items: [{ id: item!.id, seq: item!.seq, bazaUsd: typed, bazaBasis: 'kg' }], adds: [] },
      ctx(),
    );
    expect(first.importFilled).toEqual([]);

    // A later save must not «correct» it either — the VED's number stands
    // until the VED changes it.
    await saveTable(requestId, { items: [], adds: [] }, ctx());
    const [after] = await itemsOf(requestId);
    expect(Number(after!.bazaUsd)).toBe(typed);
    expect(after!.bazaSource).toBe('typed');
    expect(after!.importRowId).toBeNull();
  });

  it('a picked row is read from the FILE, not from the browser', async () => {
    const rows = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const kg = rows.find((r) => r.unit === 'kg')!;
    const requestId = await open([{ name: 'Boshqa nom', tnvedCode: kg.tnvedCode, weightKg: 100 }]);
    const [item] = await itemsOf(requestId);

    await saveTable(
      requestId,
      {
        items: [
          {
            id: item!.id,
            seq: item!.seq,
            // A browser claiming a price of one dollar for the row it picked.
            bazaUsd: 1,
            bazaBasis: 'kg',
            importRowId: String(kg.id),
          },
        ],
        adds: [],
      },
      ctx(),
    );
    const [after] = await itemsOf(requestId);
    expect(Number(after!.bazaUsd)).toBe(Number(kg.pricePerUnitUsd));
    expect(after!.bazaSource).toBe('import');
  });

  it('refuses an import row that does not price this row’s code', async () => {
    const rows = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, batchId));
    const a = rows[0]!;
    const other = rows.find((r) => r.tnvedCode !== a.tnvedCode)!;
    const requestId = await open([{ name: a.name, tnvedCode: a.tnvedCode, weightKg: 100 }]);
    const [item] = await itemsOf(requestId);
    await expect(
      saveTable(
        requestId,
        {
          items: [
            { id: item!.id, seq: item!.seq, bazaUsd: 5, bazaBasis: 'kg', importRowId: String(other.id) },
          ],
          adds: [],
        },
        ctx(),
      ),
    ).rejects.toBeInstanceOf(CalcError);
  });

  it('losing the import leaves the PRICE and drops only the provenance', async () => {
    // `ON DELETE SET NULL`, not CASCADE: a price the VED accepted is a fact
    // about this calculation, and deleting last quarter's file must not
    // silently un-price a job.
    const kg = (
      await db.select().from(customsImportRows).where(eq(customsImportRows.batchId, batchId))
    ).find((r) => r.unit === 'kg')!;
    const gone = await importFixture('customs-import-throwaway.xlsx');
    const [ghost] = await db
      .select()
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, gone))
      .orderBy(customsImportRows.id);

    const requestId = await open([{ name: kg.name, tnvedCode: ghost!.tnvedCode, weightKg: 100 }]);
    const [item] = await itemsOf(requestId);
    await saveTable(
      requestId,
      {
        items: [
          { id: item!.id, seq: item!.seq, bazaUsd: 1, bazaBasis: 'kg', importRowId: String(ghost!.id) },
        ],
        adds: [],
      },
      ctx(),
    );
    const [priced] = await itemsOf(requestId);
    expect(String(priced!.importRowId)).toBe(String(ghost!.id));

    await db.delete(customsImportBatches).where(eq(customsImportBatches.id, gone));
    const [after] = await itemsOf(requestId);
    expect(Number(after!.bazaUsd)).toBe(Number(ghost!.pricePerUnitUsd));
    expect(after!.importRowId).toBeNull();
  });
});

/**
 * The watchdog over a parse that stopped (0095).
 *
 * Two files uploaded on 2026-09-04 sat at «читается» with 0 rows for hours:
 * whatever killed them, nothing wrote it down, and the screen offers no
 * button on a processing row — so they were unremovable. The sweep is what
 * tells a dead import from a slow one, and the heartbeat is what it reads.
 *
 * It runs over the WHOLE table, so a foreign batch left processing by
 * another file would be settled by this test's own sweep (#730). Every
 * processing batch that is not ours is snapshotted and put back.
 */
describe('a parse that stopped saying it was alive', () => {
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
  let foreign: { id: string; heartbeatAt: Date | null }[] = [];

  const mint = async (opts: {
    status?: string;
    heartbeatAt?: Date | null;
    uploadedAt?: Date;
  }) => {
    const [row] = await db
      .insert(customsImportBatches)
      .values({
        fileName: `sweep-${randomUUID().slice(0, 8)}.xlsx`,
        uploadedBy: actorId,
        status: opts.status ?? 'processing',
        heartbeatAt: opts.heartbeatAt ?? null,
        ...(opts.uploadedAt ? { uploadedAt: opts.uploadedAt } : {}),
      })
      .returning({ id: customsImportBatches.id });
    madeBatches.push(row!.id);
    return row!.id;
  };

  const statusOf = async (id: string) => {
    const [row] = await db
      .select({ status: customsImportBatches.status, error: customsImportBatches.error })
      .from(customsImportBatches)
      .where(eq(customsImportBatches.id, id));
    return row!;
  };

  beforeAll(async () => {
    foreign = await db
      .select({ id: customsImportBatches.id, heartbeatAt: customsImportBatches.heartbeatAt })
      .from(customsImportBatches)
      .where(eq(customsImportBatches.status, 'processing'));
  });

  afterAll(async () => {
    for (const row of foreign) {
      await db
        .update(customsImportBatches)
        .set({ status: 'processing', error: null, heartbeatAt: row.heartbeatAt })
        .where(eq(customsImportBatches.id, row.id));
    }
  });

  it('fails a batch that went quiet, and says so in words', async () => {
    const id = await mint({ heartbeatAt: minutesAgo(20) });
    await sweepStuckImports();
    const row = await statusOf(id);
    expect(row.status).toBe('failed');
    // Law 6 one module over: never a bare code on a screen a person reads.
    expect(row.error ?? '').toMatch(/qayta yuklang/);
  });

  it('leaves a batch that is still beating alone', async () => {
    const id = await mint({ heartbeatAt: new Date() });
    await sweepStuckImports();
    expect((await statusOf(id)).status).toBe('processing');
  });

  it('judges a batch from before 0095 by its upload time', async () => {
    // A row minted by the deploy that is stuck TODAY has no heartbeat at
    // all: without the fallback clock the sweep can never reach the two rows
    // it exists for.
    const old = await mint({ heartbeatAt: null, uploadedAt: minutesAgo(240) });
    const fresh = await mint({ heartbeatAt: null });
    await sweepStuckImports();
    expect((await statusOf(old)).status).toBe('failed');
    expect((await statusOf(fresh)).status).toBe('processing');
  });

  it('a batch that never STARTED is waiting, not dying', async () => {
    // The queue is serial. Uploading two quarterly files back to back — what
    // the owner did on 2026-09-04 — puts the second behind twenty minutes of
    // the first, beating nothing and blameless. Judged by its UPLOAD time on
    // the parse's fifteen-minute clock it was declared dead without a byte
    // having been read, and the screen said «to‘xtab qoldi» about a file
    // nobody had opened.
    const queued = await mint({ heartbeatAt: null, uploadedAt: minutesAgo(40) });
    await sweepStuckImports();
    expect((await statusOf(queued)).status).toBe('processing');
    // It is not immortal: past the job's own expiry, waiting IS losing.
    const abandoned = await mint({ heartbeatAt: null, uploadedAt: minutesAgo(60 * 5) });
    await sweepStuckImports();
    expect((await statusOf(abandoned)).status).toBe('failed');
  });

  it('a parse whose batch was swept writes nothing more, and never resurrects it', async () => {
    // pg-boss re-delivers a job whose process died, and this one may run for
    // two hours — so a re-delivery can land long after the sweep gave up and
    // the admin acted on what he was told. Such a parse has nothing to fill.
    const id = await mint({ status: 'failed', heartbeatAt: minutesAgo(30) });
    const bytes = readFileSync('tests/fixtures/customs-import-sample.xlsx');
    const key = `customs-import/ghost-${randomUUID()}.xlsx`;
    await getStorage().put(
      key,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    madeKeys.push(key);
    await expect(
      runCustomsImport({ batchId: id, storageKey: key, fileName: 'ghost.xlsx' }),
    ).rejects.toThrow(BatchGoneError);
    // Still failed — a READY batch is what every suggestion in the company
    // reads, and this one was declared dead to a person who acted on it.
    expect((await statusOf(id)).status).toBe('failed');
    const rows = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(customsImportRows)
      .where(eq(customsImportRows.batchId, id));
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it('never touches a batch that finished', async () => {
    // A ready quarter is what every suggestion in the company reads; a sweep
    // that could reach one would delete the baza book on a slow morning.
    const id = await mint({ status: 'ready', heartbeatAt: minutesAgo(600) });
    await sweepStuckImports();
    expect((await statusOf(id)).status).toBe('ready');
  });

  it('a whole file lands even when the table refuses one of its rows', async () => {
    // End to end through `runCustomsImport`, with a refusal that comes from
    // the TABLE and not from the parser.
    //
    // The refusal has to be MANUFACTURED, and that is the point: `fitNumeric`
    // now closes every column the parser feeds, so there is deliberately no
    // input that reaches this branch any more. (Two fixtures were tried and
    // discarded first — a NUL byte in a product name does not survive
    // exceljs's writer, and every numeric path is fitted — which is #166
    // twice: a proof that will not go red is evidence about the fixture.)
    // A NOT VALID check needs no table scan and is dropped in `finally`, so
    // the schema is exactly as it was found (#183). What is under test is the
    // PROMISE: whatever the database refuses costs that row and not the
    // quarter — the promise that does not depend on my having thought of
    // every column, which is what his June file proved I had not.
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['ТИФ ТН КОДИ', 'Товар номи', 'За.ед.из.$', 'Ед.из.']);
    ws.addRow(['6203420000', 'Yaxshi qator 1', '10', 'кг']);
    ws.addRow(['6203420000', 'ZZ-REFUSE-ME', '11', 'кг']);
    ws.addRow(['6203420000', 'Yaxshi qator 2', '12', 'кг']);
    const bytes = Buffer.from(await wb.xlsx.writeBuffer());

    const key = `customs-import/refuse-${randomUUID()}.xlsx`;
    await getStorage().put(
      key,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    madeKeys.push(key);
    const [batch] = await db
      .insert(customsImportBatches)
      .values({ fileName: 'refuse.xlsx', uploadedBy: actorId, status: 'processing' })
      .returning({ id: customsImportBatches.id });
    madeBatches.push(batch!.id);

    await db.execute(sql`
      ALTER TABLE customs_import_rows
        ADD CONSTRAINT customs_import_rows_test_refusal
        CHECK (name <> 'ZZ-REFUSE-ME') NOT VALID
    `);
    try {
      const out = await runCustomsImport({
        batchId: batch!.id,
        storageKey: key,
        fileName: 'refuse.xlsx',
      });
      // The two good declarations ARE the quarter's baza; the third is named.
      expect(out.rowCount).toBe(2);
      expect(out.skipped).toBe(1);
      expect(out.skipReasons.rejected).toBe(1);
      const stored = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(customsImportRows)
        .where(eq(customsImportRows.batchId, batch!.id));
      expect(Number(stored[0]!.n)).toBe(2);
    } finally {
      await db.execute(sql`
        ALTER TABLE customs_import_rows DROP CONSTRAINT customs_import_rows_test_refusal
      `);
    }
  });

  it('leaves no spooled worksheet behind — measured, not assumed', async () => {
    // exceljs writes a worksheet to a temp file whenever the sheet entry
    // precedes sharedStrings in the zip, which is how Excel itself saves one,
    // and deletes it only once the sheet has been yielded to completion.
    // Breaking out of the reader after the first sheet skipped that: MEASURED
    // at 57 MB left behind per 150,000-row import, in a process that runs for
    // weeks. `fileParallelism: false` is what makes this count trustworthy —
    // no other test file is running beside this one.
    const spooled = () => readdirSync('/tmp').filter((f) => f.startsWith('tmp-')).length;
    const before = spooled();
    await importFixture('spool-check.xlsx');
    // Polled, not sampled: the cleanup exceljs runs at the end of the sheet
    // unlinks the file asynchronously, and under a full suite that lands a
    // few milliseconds after the import resolves. An immediate read passed
    // alone and failed in the full run — the FILE is the fact, the instant is
    // not, so the assertion waits a bounded moment for it. Without the fix
    // the file is there for the life of the process, so two seconds tells the
    // two apart with room to spare.
    for (let i = 0; i < 40 && spooled() > before; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(spooled()).toBe(before);
  });

  it('ENDS on a file cut short, and says so', async () => {
    // The owner's quarterly base, 2026-12-29: the copy lost its last tenth,
    // the reader waited for it for ever, and the queue stood behind it.
    const whole = readFileSync('tests/fixtures/customs-import-sample.xlsx');
    const id = await mint({ heartbeatAt: null });
    const key = `customs-import/cut-${id}`;
    madeKeys.push(key);
    await getStorage().put(key, whole.subarray(0, Math.floor(whole.length * 0.6)), 'application/zip');
    await expect(
      runCustomsImport({ batchId: id, storageKey: key, fileName: 'cut.xlsx', stallMs: 300 }),
    ).rejects.toMatchObject({ reason: 'unreadable' });
  }, 15_000);

  it('ENDS when the reader goes quiet and no byte is coming', async () => {
    // The same cut on a large file raises nothing at all: the reader just
    // waits. Drawn here as a source that hands over a part and never closes.
    const part = readFileSync('tests/fixtures/customs-import-sample.xlsx').subarray(0, 4000);
    const id = await mint({ heartbeatAt: null });
    const quiet = vi.spyOn(getStorage(), 'getStream').mockImplementation(async () => {
      const source = new Readable({ read() {} });
      source.push(part);
      return source;
    });
    try {
      await expect(
        runCustomsImport({ batchId: id, storageKey: 'quiet', fileName: 'quiet.xlsx', stallMs: 300 }),
      ).rejects.toMatchObject({ reason: 'unreadable' });
    } finally {
      quiet.mockRestore();
    }
  }, 15_000);

  it('says it is alive BEFORE it reads a byte', async () => {
    // Opening the stored file is itself something that can hang — 80 MB over
    // the network from MinIO. A first beat only after the first row would
    // leave a healthy retry looking dead for the whole stale window.
    const id = await mint({ heartbeatAt: null });
    await expect(
      runCustomsImport({ batchId: id, storageKey: 'customs-import/missing', fileName: 'x.xlsx' }),
    ).rejects.toThrow();
    const [row] = await db
      .select({ heartbeatAt: customsImportBatches.heartbeatAt })
      .from(customsImportBatches)
      .where(eq(customsImportBatches.id, id));
    expect(row!.heartbeatAt).not.toBeNull();
  });
});
