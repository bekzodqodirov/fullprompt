import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import { attachments, auditLog, batchDocChecks, batches, boxes, clients, receiptLots, receipts, tnvedAssignments, tnvedDocRules, users, warehouses } from '@/modules/platform/db/schema';
import { departQuestions } from '@/modules/wms/batches/depart-questions';
import { addDocRule, docsForCodes, listDocRules, markDocRule } from '@/modules/wms/docrules/service';
import { productKey } from '@/modules/wms/tnved/service';
import { addTruckDocFile, setTruckDoc, truckDocs } from '@/modules/wms/docrules/truck';

/** Papers by code on a real truck (0176): a private code family, so the seeded base says nothing here. */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const digits = String(Date.now()).slice(-4);
const CODE = `99${digits}0001`;
const CODE2 = `98${digits}0001`;
let [me, cn, cn2, uz, abroad, inland, receiptId] = ['', '', '', '', '', '', ''];
const ctx = () => ({ actorId: me });

async function rule(kind: string, code: string, partial = false) {
  await addDocRule({ kind, code, partial, goods: 'g', condition: '', act: `T ${SFX}`, actUrl: 'https://lex.uz/x' }, ctx());
}

/** The VED's own code book, by the good's Chinese name. */
const codeFor = (letter: string, code: string) =>
  db.insert(tnvedAssignments).values({ productKey: productKey(`货${letter}${SFX}`), productNameZh: `货${letter}${SFX}`, tnvedCode: code });

beforeAll(async () => {
  me = (await db.query.users.findFirst({ where: eq(users.phone, '+998900000004') }))!.id;
  const wh = async (tag: string, country: string) =>
    (await db.insert(warehouses).values({ code: `${tag}${SFX.slice(0, 4)}`, name: `dr ${tag} ${SFX}`, country, type: country === 'CN' ? 'origin' : 'distribution', timezone: 'Asia/Shanghai', batchPrefix: `${tag}${SFX.slice(0, 4)}` }).returning({ id: warehouses.id }))[0]!.id;
  [cn, cn2, uz] = [await wh('DA', 'CN'), await wh('DB', 'CN'), await wh('DU', 'UZ')];
  const truck = async (tag: string, dest: string) =>
    (await db.insert(batches).values({ code: `DR${tag}-${SFX}`, originWarehouseId: cn, destWarehouseId: dest, status: 'loading', createdBy: me } as never).returning({ id: batches.id }))[0]!.id;
  [abroad, inland] = [await truck('X', uz), await truck('I', cn2)];
  const client = (await db.insert(clients).values({ clientCode: `DR${SFX}`, name: `Dr ${SFX}`, phones: [] }).returning({ id: clients.id }))[0]!.id;
  receiptId = (await db.insert(receipts).values({ number: `DR-${SFX}`, warehouseId: cn, clientId: client, status: 'confirmed', createdBy: me, confirmedAt: new Date(), confirmedBy: me, receivedAt: new Date() }).returning({ id: receipts.id }))[0]!.id;
  const mint = async (letter: string, truckId: string, code: string | null) => {
    const id = (await db.insert(receiptLots).values({ receiptId, seq: letter.charCodeAt(0) - 64, letter, cycleNo: 1, productNameZh: `货${letter}${SFX}`, productNameRu: `Груз ${letter} ${SFX}`, boxCount: 1, dimsMode: 'mixed', totalWeightKg: '10', totalVolumeM3: '0.1' }).returning({ id: receiptLots.id }))[0]!.id;
    if (code) await codeFor(letter, code);
    await db.insert(boxes).values({ lotId: id, seqInLot: 1, shortCode: `DR${SFX}${letter}`, currentWarehouseId: cn, status: 'loading', currentBatchId: truckId } as never);
  };
  await mint('A', abroad, CODE);
  await mint('B', abroad, null);
  await mint('C', inland, CODE);
  await rule('IKR', CODE);
  await rule('X_BAN', CODE.slice(0, 6), true);
  await rule('WASTE', CODE);
}, 60_000);

afterAll(async () => {
  await db.delete(attachments).where(inArray(attachments.entityId, [abroad, inland]));
  await db.delete(batchDocChecks).where(inArray(batchDocChecks.batchId, [abroad, inland]));
  await db.delete(boxes).where(sql`${boxes.shortCode} LIKE ${`DR${SFX}%`}`);
  await db.delete(receiptLots).where(eq(receiptLots.receiptId, receiptId));
  await db.delete(receipts).where(eq(receipts.id, receiptId));
  await db.delete(batches).where(inArray(batches.id, [abroad, inland]));
  await db.delete(clients).where(eq(clients.clientCode, `DR${SFX}`));
  await db.delete(tnvedDocRules).where(eq(tnvedDocRules.act, `T ${SFX}`));
  await db.delete(tnvedAssignments).where(sql`${tnvedAssignments.productNameZh} LIKE ${`%${SFX}`}`);
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, [cn, cn2, uz]));
});

describe('the base', () => {
  it('answers a code, its shorter form and its neighbour', async () => {
    const got = await docsForCodes([CODE, CODE.slice(0, 6), `${CODE.slice(0, 6)}9999`]);
    expect(got.get(CODE)!.needs.map((n) => [n.kind, n.level])).toEqual([['X_BAN', 'maybe'], ['IKR', 'need'], ['WASTE', 'info']]);
    expect(got.get(CODE.slice(0, 6))!.needs.find((n) => n.kind === 'IKR')!.level).toBe('maybe');
    expect(got.get(`${CODE.slice(0, 6)}9999`)!.near).toEqual(['IKR']);
  });
  it('a person adds a checked row; bad input is refused; an off row is not asked', async () => {
    const list = await listDocRules(CODE);
    expect(list.rows.length).toBe(3);
    expect(list.rows.every((r) => r.checked)).toBe(true);
    const bad = { kind: 'IKR', code: CODE, partial: false, goods: '', condition: '', act: 'x', actUrl: '' };
    await expect(addDocRule({ ...bad, kind: 'NOPE' }, ctx())).rejects.toMatchObject({ code: 'doc_kind' });
    await expect(addDocRule({ ...bad, code: '99' }, ctx())).rejects.toMatchObject({ code: 'doc_code' });
    await expect(addDocRule({ ...bad, actUrl: 'javascript:alert(1)' }, ctx())).rejects.toMatchObject({ code: 'lgota_url' });
    const waste = list.rows.find((r) => r.kind === 'WASTE')!;
    await markDocRule(waste.id, 'off', ctx());
    expect((await docsForCodes([CODE])).get(CODE)!.needs.map((n) => n.kind)).not.toContain('WASTE');
    await markDocRule(waste.id, 'on', ctx());
  });
});

describe('a truck', () => {
  it('to Uzbekistan is judged at both borders; one inside China is not judged at all', async () => {
    const docs = (await truckDocs(abroad))!;
    expect(docs.dirs).toEqual(['cn_export', 'uz_import']);
    expect(docs.items.map((i) => [i.kind, i.open])).toEqual([['X_BAN', true], ['IKR', true], ['WASTE', false]]);
    expect(docs.codeless).toEqual([`Груз B ${SFX}`]);
    expect(await truckDocs(inland)).toBeNull();
    expect(await departQuestions(inland)).toBeNull();
  });
  it('«Jo‘natish» asks for the open ones only, and stops asking when all are answered', async () => {
    expect((await departQuestions(abroad))!.docs!.items.map((i) => i.kind)).toEqual(['X_BAN', 'IKR']);
    expect(await setTruckDoc(abroad, 'IKR', 'ready', '', ctx(), true)).toBe('ok');
    expect((await departQuestions(abroad))!.docs!.items.map((i) => i.kind)).toEqual(['X_BAN']);
    // Prohibited goods are passed by an admin or a logist; the VED may only say «these are not they».
    expect(await setTruckDoc(abroad, 'X_BAN', 'ready', '', ctx(), false)).toBe('pass_required');
    expect((await departQuestions(abroad))!.docs!.ban).toBe(true);
    expect(await setTruckDoc(abroad, 'X_BAN', 'not_needed', ' a ', ctx(), true)).toBe('reason_required');
    expect(await setTruckDoc(abroad, 'X_BAN', 'not_needed', 'boshqa modda', ctx(), false)).toBe('ok');
    expect(await setTruckDoc(abroad, 'VET', 'ready', '', ctx(), true)).toBe('gone');
    // The good with no code is still named (0181): nobody could say what it needs.
    const left = (await departQuestions(abroad))!.docs!;
    expect([left.items, left.codeless?.length, left.ban]).toEqual([[], 1, false]);
    const trail = await db.select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.entityId, abroad));
    expect(trail.map((r) => (r.after as { docCheck?: unknown }).docCheck)).toEqual(
      expect.arrayContaining([{ kind: 'IKR', state: 'ready' }, { kind: 'X_BAN', state: 'not_needed', note: 'boshqa modda' }]),
    );
  });
  it('goods that join a kind later re-open it, and the answer can be taken back', async () => {
    await rule('IKR', CODE2);
    await codeFor('B', CODE2);
    const ikr = (await truckDocs(abroad))!.items.find((i) => i.kind === 'IKR')!;
    expect([ikr.open, ikr.check?.stale, ikr.codes.length]).toEqual([true, true, 2]);
    await setTruckDoc(abroad, 'IKR', 'ready', '', ctx(), true);
    expect((await truckDocs(abroad))!.items.find((i) => i.kind === 'IKR')!.open).toBe(false);
    await setTruckDoc(abroad, 'IKR', null, '', ctx(), true);
    expect((await truckDocs(abroad))!.items.find((i) => i.kind === 'IKR')!.open).toBe(true);
  });
  it('the paper itself answers its kind while it is there; under a prohibition it only stands', async () => {
    const upload = async (batchId: string, name: string) =>
      (await db.insert(attachments).values({ entityType: 'batch', entityId: batchId, kind: 'file', fileName: name, contentType: 'application/pdf', sizeBytes: 1, storageKey: `dr/${SFX}${name}`, uploadedBy: me } as never).returning({ id: attachments.id }))[0]!.id;
    const item = async (kind: string) => (await truckDocs(abroad))!.items.find((i) => i.kind === kind)!;
    const ikr = await upload(abroad, 'ikr.pdf');
    expect(await addTruckDocFile(abroad, 'IKR', ikr, ctx())).toBe('ok');
    expect([(await item('IKR')).open, (await item('IKR')).files.map((f) => f.fileName)]).toEqual([false, ['ikr.pdf']]);
    // Another truck's file is no paper of this one.
    expect(await addTruckDocFile(abroad, 'IKR', await upload(inland, 'x.pdf'), ctx())).toBe('gone');
    await db.delete(attachments).where(eq(attachments.id, ikr));
    expect([(await item('IKR')).open, (await item('IKR')).check]).toEqual([true, null]);

    await setTruckDoc(abroad, 'X_BAN', null, '', ctx(), true);
    await addTruckDocFile(abroad, 'X_BAN', await upload(abroad, 'permit.pdf'), ctx());
    expect([(await item('X_BAN')).open, (await item('X_BAN')).files.length]).toEqual([true, 1]);
    await setTruckDoc(abroad, 'X_BAN', 'ready', '', ctx(), true);
    expect((await item('X_BAN')).open).toBe(false);
  });
});
