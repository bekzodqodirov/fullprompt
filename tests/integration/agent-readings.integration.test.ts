import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropDrainKicksSince } from './drain-kicks';
import type { CallModel, ModelRequest, ModelResponse } from '@/modules/platform/ai/model';
import { db } from '@/modules/platform/db/client';
import {
  agentCases, agentConfig, agentConversations, agentDrafts, agentOutbox, agentReadbacks, agentReadings, agentRuns, attachments, clients, notifications, roles, settings,
  tgAccountGuard, tgAccounts, tgMessageFlags, tgMessages, userRoles, users,
} from '@/modules/platform/db/schema';
import { getStorage } from '@/modules/platform/files/storage';
import type { Actor } from '@/modules/platform/rbac/authorize';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import { copyChatFilesToNote, filesMaterialLine } from '@/modules/wms/agent/calc-files';
import { autoFactsFor, type AutoDraftShape } from '@/modules/wms/agent/auto-send';
import { __forgetAgentSensesReady, __pretendAgentSensesBehind, readAgentConfig, __restoreAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { loadContext } from '@/modules/wms/agent/context';
import { insertTurnRows, mintRandomId } from '@/modules/wms/agent/outbox-parts';
import { purgeAgentChat } from '@/modules/wms/agent/purge';
import type { EyesResult } from '@/modules/wms/agent/read-ai';
import type { ReadingResult } from '@/modules/wms/agent/read-file';
import { handleRead, sweepReadings, type ReadDeps } from '@/modules/wms/agent/read-job';
import { claimReading, markReadingBad, readCounts, settleReadbacks } from '@/modules/wms/agent/read-store';
import { readingLinesFor } from '@/modules/wms/agent/reading-lines';
import { handleInbound, handleReadingWake } from '@/modules/wms/agent/run';
import { setReadSettings } from '@/modules/wms/agent/signal-settings';
import { isSystemLine } from '@/modules/wms/agent/system-reply';
import { partsOf } from '@/modules/wms/agent/turn';
import type { DraftPolicyJson } from '@/modules/wms/agent/types';
import { stampAgentPump } from '@/modules/wms/crm/account-guard';
import type { AgentReadingEvent } from '@/modules/wms/agent/queues';

/**
 * Stage 2a «Ko'radi», the whole road (docs/ai-toliq/qurish/STAGE-2.md): a customer's file → read once by a job of its
 * own → said back → the customer's typed «ha» → figures a tool may take. And the owner's rule beside it: a program, an
 * archive or a macro workbook is never opened, whatever it is called. The model reader is handed in; storage too.
 *
 * agent_config and the settings are shared CONFIGURATION (#183): snapshotted and put back.
 */

const SUFFIX = String(Date.now()).slice(-6);
const PEER = BigInt(`79${SUFFIX}`);
const KEYS = ['agent_read_files', 'agent_read_daily_limit', 'agent_read_heavy_daily_limit', 'agent_read_chat_daily_limit', 'agent_read_first_tier', 'agent_hear_voice', 'agent_voice_daily_minutes', 'agent_routing'] as const;
let ownerId = '';
let accountId = '';
let clientId = '';
let snapshot: AgentConfig | null = null;
let kept: { key: string; value: unknown; updatedBy: string | null }[] = [];
let msgSeq = 2000n;
const madeFiles: string[] = [];
let tick = 0;
// Ten seconds between lines: an answer inside a few is read as an auto-responder (eligibility `echo`).
const at = () => new Date(Date.now() - 110_000 + (tick += 1) * 10_000);
const bodies = new Map<string, Buffer>();

async function inbound(body: string | null, ...files: { contentType: string; fileName: string; bytes?: Buffer }[]): Promise<bigint> {
  msgSeq += 1n;
  const [row] = await db
    .insert(tgMessages)
    .values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'in', body: body ?? '', hasMedia: files.length > 0, sentAt: at() })
    .returning({ id: tgMessages.id });
  for (const [i, file] of files.entries()) {
    const storageKey = `agent-readings-test/${SUFFIX}/${row!.id}/${i}`;
    bodies.set(storageKey, file.bytes ?? Buffer.from('x'));
    const [f] = await db
      .insert(attachments)
      .values({ entityType: 'tg_message', entityId: row!.id, kind: file.contentType.startsWith('image/') ? 'photo' : 'file', storageKey, fileName: file.fileName, contentType: file.contentType, sizeBytes: (file.bytes ?? Buffer.from('x')).length, uploadedBy: ownerId })
      .returning({ id: attachments.id });
    madeFiles.push(f!.id);
  }
  return msgSeq;
}

const CSV = { contentType: 'text/csv', fileName: 'packing.csv', bytes: Buffer.from('Description,QTY,G.W. (KG),CBM\nKurtka,100,300,2\nShim,50,150,1\nTOTAL,150,450,3\n') };
const PDF = { contentType: 'application/pdf', fileName: 'invoys.pdf', bytes: Buffer.from('%PDF-1.7\nx') };
const EXE = { contentType: 'application/pdf', fileName: 'invoys2.pdf', bytes: Buffer.concat([Buffer.from([0x4d, 0x5a, 0x90, 0]), Buffer.alloc(200)]) };

const RESULT: ReadingResult = {
  paper: 'packing_list', summary: 'Kurtkalar uchun hujjat', rows: [{ name: 'Kurtka', nameRu: null, pieces: 120, unit: null, cartons: null, grossKg: null, netKg: 400, plainKg: null, volumeM3: null, hsCode: null, unsure: null }],
  totals: { cartons: 12, grossKg: 450, volumeM3: 3 }, dims: [], fromPlace: 'Yiwu', toPlace: null, invoiceTotal: 98765, currency: 'USD', notes: null, flags: { rowsFull: false, cut: false, totalsDiffer: false },
};
const usage = { model: 'test-model', inputTokens: 100, outputTokens: 50 };

/** The reader's world: bytes from the test's own map, papers from a script, wakes kept. */
function eyes(...script: EyesResult[]): ReadDeps & { tiers: string[]; wakes: AgentReadingEvent[] } {
  const tiers: string[] = [];
  const wakes: AgentReadingEvent[] = [];
  return {
    tiers, wakes,
    load: async (key) => bodies.get(key) ?? Promise.reject(new Error('gone')),
    readPaper: async (_f, { tier }) => { tiers.push(tier); return script.shift() ?? { ok: true, result: RESULT, usage }; },
    wake: async (e) => { wakes.push(e); },
  };
}

const job = (anchor: bigint) => ({ managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' as const });

/** A run's model: each entry is one round — a tool call, or the reply. */
function model(...rounds: { tool?: [string, Record<string, unknown>]; reply?: string; need?: boolean }[]): CallModel & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  const fn = (async (req: ModelRequest): Promise<ModelResponse> => {
    requests.push(structuredClone(req));
    const r = rounds.shift() ?? { reply: 'Tushunarli.' };
    const [name, input] = r.tool ?? ['compose_reply', {
      reply_needed: r.need !== false, reply_parts: r.reply ? [r.reply] : [], language: 'uz', gloss_uz: '', category: 'qualification', confidence: 0.9, needs_owner: false, owner_question: '',
      next_step: 'qualify', actions: [], used_fact_ids: [], cited_message_refs: [],
    }];
    return { stopReason: 'tool_use', content: [{ type: 'tool_use', id: `t${requests.length}`, name, input }], usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }) as CallModel & { requests: ModelRequest[] };
  fn.requests = requests;
  return fn;
}
const rescheduled: { attempt?: number; waited?: string }[] = [];
const deps = (m: CallModel, now?: Date) => ({ callModel: m, enqueue: async (j: { attempt?: number; waited?: string }) => { rescheduled.push(j); }, ...(now ? { now: () => now } : {}) });
const said = (m: { requests: ModelRequest[] }) => JSON.stringify(m.requests[0]!.messages);
const later = (s: number) => new Date(Date.now() + s * 1000);

const readings = () => db.select().from(agentReadings).where(eq(agentReadings.peerId, PEER));
const readbacks = () => db.select().from(agentReadbacks).where(eq(agentReadbacks.peerId, PEER));
const readAll = async (d: ReadDeps) => { for (const r of await readings()) if (r.status === 'queued') await handleRead({ attachmentId: r.attachmentId }, d); };

async function liveDraft() {
  const [d] = await db
    .select()
    .from(agentDrafts)
    .where(and(eq(agentDrafts.managerUserId, ownerId), eq(agentDrafts.peerId, PEER), inArray(agentDrafts.status, ['pending', 'editing'])));
  return d ?? null;
}

async function cardOf(draftId: string) {
  const [row] = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
  return row ?? null;
}

async function notices() {
  return db.select().from(notifications).where(and(eq(notifications.userId, ownerId), eq(notifications.type, 'AgentNotice')));
}

async function runsOf() {
  return db.select().from(agentRuns).where(eq(agentRuns.peerId, PEER));
}

async function clearChat() {
  await db.delete(agentOutbox).where(eq(agentOutbox.peerId, PEER));
  await db.delete(agentCases).where(eq(agentCases.peerId, PEER));
  await db.delete(agentDrafts).where(eq(agentDrafts.peerId, PEER));
  await db.delete(agentRuns).where(eq(agentRuns.peerId, PEER));
  await db.delete(agentConversations).where(eq(agentConversations.peerId, PEER));
  await db.delete(agentReadbacks).where(eq(agentReadbacks.peerId, PEER));
  if (madeFiles.length) await db.delete(attachments).where(inArray(attachments.id, madeFiles.splice(0)));
  await db.delete(tgMessageFlags).where(sql`${tgMessageFlags.messageId} IN (SELECT id FROM tg_messages WHERE peer_id = ${String(PEER)}::bigint)`);
  await db.delete(tgMessages).where(eq(tgMessages.peerId, PEER));
  await db.delete(notifications).where(and(eq(notifications.userId, ownerId), sql`${notifications.type} LIKE 'Agent%'`));
}

beforeAll(async () => {
  snapshot = await readAgentConfig();
  kept = await db.select({ key: settings.key, value: settings.value, updatedBy: settings.updatedBy }).from(settings).where(inArray(settings.key, [...KEYS]));
  const [u] = await db
    .insert(users)
    .values({ phone: `+99891${SUFFIX}47`, fullName: `AI egasi ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  ownerId = u!.id;
  const r = await db.query.roles.findFirst({ where: eq(roles.code, 'super_admin') });
  await db.insert(userRoles).values({ userId: ownerId, roleId: r!.id });
  const [acc] = await db
    .insert(tgAccounts)
    .values({ managerUserId: ownerId, tgPhone: `+99892${SUFFIX}47`, sessionEnc: 'v1.x.y.z', status: 'active', lastSeenAt: new Date() })
    .returning({ id: tgAccounts.id });
  accountId = acc!.id;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `RD${SUFFIX}`, name: `Fayl O'qish ${SUFFIX}`, phones: [`+99897${SUFFIX}47`], salesManagerId: ownerId })
    .returning({ id: clients.id });
  clientId = c!.id;
  await db
    .update(agentConfig)
    .set({
      mode: 'shadow',
      ownerUserId: ownerId,
      sessionExclusiveAt: new Date(),
      sessionExclusiveBy: ownerId,
      startedAt: new Date(Date.now() - 30 * 86_400_000),
      dailyDraftCap: 150,
      dailyTokenCap: 3_000_000,
      humanPauseMin: 120,
    })
    .where(eq(agentConfig.id, 1));
});

beforeEach(async () => {
  tick = 0;
  await db.delete(settings).where(inArray(settings.key, [...KEYS]));
  await setSetting('agent_read_files', true, ownerId);
  await clearChat();
  await stampAgentPump(accountId, true);
});


const KICKS_FROM = new Date().toISOString();
afterAll(async () => {
  await dropDrainKicksSince(KICKS_FROM);
  await clearChat();
  await db.delete(tgAccountGuard).where(eq(tgAccountGuard.accountId, accountId));
  await db.delete(tgAccounts).where(eq(tgAccounts.id, accountId));
  await db.delete(clients).where(eq(clients.id, clientId));
  await __restoreAgentConfig(snapshot);
  await db.delete(settings).where(inArray(settings.key, [...KEYS]));
  if (kept.length) await db.insert(settings).values(kept.map((k) => ({ key: k.key, value: k.value, updatedBy: k.updatedBy })));
  await db.update(users).set({ active: false }).where(eq(users.id, ownerId));
});

/** The draft's turn goes, as the pump would send it: every part `sent`, each with its line in the chat. */
async function sendTurn(draftId: string): Promise<void> {
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
  const parts = partsOf(d!);
  await db.transaction((tx) =>
    insertTurnRows(tx, { draftId, managerUserId: ownerId, peerId: PEER, clientId, leadId: null, answersTgMessageId: d!.anchorTgMessageId, queuedBy: ownerId, queuedAt: new Date(), nextStepAt: new Date(), releaseAt: null }, parts, mintRandomId),
  );
  await db.update(agentDrafts).set({ status: 'approved', decidedBy: ownerId, decidedAt: new Date() }).where(eq(agentDrafts.id, draftId));
  for (const [i, p] of parts.entries()) {
    msgSeq += 1n;
    await db.insert(tgMessages).values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'out', body: p.body, sentAt: at() });
    await db.execute(sql`UPDATE agent_outbox SET status = 'sent', sent_at = now(), tg_message_id = ${String(msgSeq)}::bigint WHERE draft_id = ${draftId}::uuid AND part_no = ${i + 1}`);
  }
}

/** File in → read → the block drafted. */
async function readBack(file = PDF, d = eyes()): Promise<string> {
  const anchor = await inbound(null, file);
  expect(await handleInbound(job(anchor), deps(model()))).toMatchObject({ outcome: 'rescheduled', reason: 'reading' });
  await readAll(d);
  const out = await handleInbound(job(anchor), deps(model({ reply: 'Rahmat, faylingizni ko‘rdim.' })));
  expect(out).toMatchObject({ outcome: 'draft', blocked: false });
  return (out as { draftId: string }).draftId;
}

describe('a file is read and said back', () => {
  it('a simple spreadsheet: no model reads it, and the reply carries the block with the figures', async () => {
    const d = eyes();
    const id = await readBack(CSV, d);
    expect(d.tiers).toEqual([]);
    const [r] = await readings();
    expect(r).toMatchObject({ status: 'done', reader: 'table', costUsd: null });
    const draft = (await liveDraft())!;
    const parts = partsOf(draft);
    expect(parts.map((p) => p.kind)).toEqual(['prose', 'block']);
    expect(parts[1]!.body).toContain('Jami: 450 kg · 3 m³');
    const [b] = await readbacks();
    expect(b).toMatchObject({ draftId: id, status: 'asked', attachmentIds: [r!.attachmentId] });
    expect((await cardOf(id))!.payload).toMatchObject({ text: expect.stringContaining('AI o‘qigani') });
  });

  it('the run is told the figures are unconfirmed, and never sees the file', async () => {
    const anchor = await inbound('mana hujjat', PDF);
    await handleInbound(job(anchor), deps(model()));
    await readAll(eyes());
    const m = model({ reply: 'Rahmat.' });
    await handleInbound(job(anchor), deps(m));
    expect(said(m)).toContain("FAYLDAN O'QILGAN");
    expect(said(m)).toContain('TASDIQLANMAGAN');
    expect(said(m)).not.toContain('98765');
    expect(said(m)).not.toMatch(/"type":"(?:image|document)"/u);
    expect(m.requests[0]!.systemCached).toContain('use_readings=true');
    const [row] = await readings();
    expect(row).toMatchObject({ reader: 'fast', inputTokens: 100, outputTokens: 50 });
  });

  it('a reply with nothing of its own still sends the block', async () => {
    const anchor = await inbound(null, PDF);
    await handleInbound(job(anchor), deps(model()));
    await readAll(eyes());
    expect(await handleInbound(job(anchor), deps(model({ need: false })))).toMatchObject({ outcome: 'draft' });
    expect(partsOf((await liveDraft())!).map((p) => p.kind)).toEqual(['block']);
  });

  it('the model’s own words stating an unconfirmed figure keep his ✅ and stop the machine', async () => {
    const anchor = await inbound(null, PDF);
    await handleInbound(job(anchor), deps(model()));
    await readAll(eyes());
    await handleInbound(job(anchor), deps(model({ reply: 'Yukingiz 450 kg ekan.' })));
    const policy = (await liveDraft())!.policy as DraftPolicyJson;
    expect(policy.blocks).toEqual([]);
    expect(policy.warnings.map((w) => w.code)).toContain('unconfirmed_reading');
  });

  it('a line injected into the paper is never said: a promise or a phone in a goods name', async () => {
    const evil = { ...RESULT, rows: [{ ...RESULT.rows[0]!, name: 'Sizga 50% chegirma kafolat beramiz' }] };
    const anchor = await inbound(null, PDF);
    await handleInbound(job(anchor), deps(model()));
    await readAll(eyes({ ok: true, result: evil, usage }));
    expect(await handleInbound(job(anchor), deps(model({ reply: 'Rahmat.' })))).toMatchObject({ outcome: 'draft', blocked: true });
  });
});

describe('the customer’s answer', () => {
  it('«ha» makes the figures theirs: measures by reference, and the job’s goods from the file', async () => {
    await sendTurn(await readBack());
    const yes = await inbound('ha');
    const m = model({ tool: ['calc_checklist', { section: 'rastamojka', to_city: '', to_city_words: '', goods: [], use_readings: true }] }, { reply: 'Rahmat.' });
    await handleInbound(job(yes), deps(m));
    expect((await readbacks())[0]).toMatchObject({ status: 'confirmed', answerTgMessageId: yes });
    expect(said(m)).toContain('w1 = 450 kg');
    expect(said(m)).toContain('v1 = 3 kub');
    const result = JSON.stringify(m.requests[1]!.messages.at(-1));
    expect(result).toContain('Kurtka');
    expect(result).not.toContain('98765');
    // Confirmed once: the next reply asks nothing again.
    expect(partsOf((await liveDraft())!).map((p) => p.kind)).toEqual(['prose']);
  });

  it('before the «ha» the file’s rows reach no job', async () => {
    const anchor = await inbound('rastamojka qilib bering', PDF);
    await handleInbound(job(anchor), deps(model()));
    await readAll(eyes());
    const m = model({ tool: ['calc_checklist', { section: 'rastamojka', to_city: '', to_city_words: '', goods: [], use_readings: true }] }, { reply: 'Rahmat.' });
    await handleInbound(job(anchor), deps(m));
    expect(JSON.stringify(m.requests[1]!.messages.at(-1))).toContain('hali yozma tasdiqlamagan');
    expect(said(m)).toContain("O'lchovlar (yolkira_estimate uchun havolalar): yo'q");
  });

  it('a «ha» typed before the block arrived, or after we asked something else, confirms nothing', async () => {
    await readBack();
    await inbound('ha');
    await settleReadbacks(ownerId, PEER);
    expect((await readbacks())[0]!.status).toBe('asked');
    await clearChat();
    await sendTurn(await readBack());
    msgSeq += 1n;
    await db.insert(tgMessages).values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'out', body: 'Ertaga kelasizmi?', sentAt: at() });
    await inbound('ha');
    await settleReadbacks(ownerId, PEER);
    expect((await readbacks())[0]!.status).toBe('asked');
  });

  it('«ha» under a new file is about that file', async () => {
    await sendTurn(await readBack());
    await inbound('ha', CSV);
    await settleReadbacks(ownerId, PEER);
    expect((await readbacks())[0]!.status).toBe('asked');
  });

  it('a typed correction is the customer’s own figure; a bare «yo‘q» looks once more, by the stronger reader', async () => {
    await sendTurn(await readBack());
    const fix = await inbound('yo‘q, 500 kg');
    const m = model({ reply: 'Rahmat.' });
    expect(await handleInbound(job(fix), deps(m))).toMatchObject({ outcome: 'draft' });
    expect((await readbacks())[0]!.status).toBe('corrected');
    expect(said(m)).toContain('w1 = 500 kg');
    expect(said(m)).not.toContain('= 450 kg');
    expect(partsOf((await liveDraft())!).map((p) => p.kind)).toEqual(['prose']);
    expect((await readings())[0]!.escalated).toBe(false);

    await clearChat();
    await sendTurn(await readBack());
    const no = await inbound('noto‘g‘ri');
    expect(await handleInbound(job(no), deps(model()))).toMatchObject({ outcome: 'draft' });
    expect((await readings())[0]).toMatchObject({ status: 'queued', escalated: true });
    const again = eyes({ ok: true, result: { ...RESULT, totals: { cartons: 12, grossKg: 540, volumeM3: 3 } }, usage });
    await readAll(again);
    expect(again.tiers).toEqual(['heavy']);
    const ctx = await loadContext(ownerId, PEER, no);
    expect(ctx.readings![0]).toMatchObject({ state: 'unconfirmed', status: 'done' });
  });

  it('a question decides nothing: the block is shown once more, and never a third time', async () => {
    await sendTurn(await readBack());
    expect(await handleInbound(job(await inbound('Narxi qancha?')), deps(model({ reply: 'Hozir.' })))).toMatchObject({ outcome: 'draft' });
    const second = (await liveDraft())!;
    expect(partsOf(second).map((p) => p.kind)).toEqual(['prose', 'block']);
    await sendTurn(second.id);
    await handleInbound(job(await inbound('Narxi qancha?!')), deps(model({ reply: 'Kub va kg ni yozing.' })));
    expect(partsOf((await liveDraft())!).map((p) => p.kind)).toEqual(['prose']);
  });
});

describe('what is never opened', () => {
  it('a program called invoys.pdf: not read, the customer is asked to type, a person is told', async () => {
    const anchor = await inbound(null, EXE);
    await handleInbound(job(anchor), deps(model()));
    const d = eyes();
    await readAll(d);
    expect(d.tiers).toEqual([]);
    expect((await readings())[0]).toMatchObject({ status: 'skipped', reason: 'program', result: null, body: null });
    expect(await handleInbound(job(anchor), deps(model()))).toMatchObject({ outcome: 'draft' });
    expect(isSystemLine((await liveDraft())!.proposedBody)).toBe(true);
    const [n] = await notices();
    expect((n!.payload as { text: string }).text).toContain('dastur fayli');
  });

  it('a program goes to no VED job either, under its own name or another', async () => {
    await inbound(null, EXE, { contentType: 'application/octet-stream', fileName: 'setup.exe' });
    for (const [key, bytes] of bodies) if (key.includes(SUFFIX)) await getStorage().put(key, bytes, 'application/octet-stream');
    const noteId = randomUUID();
    const out = await copyChatFilesToNote({ managerUserId: ownerId, peerId: PEER, noteId, draftId: randomUUID(), uploadedBy: ownerId });
    expect(out).toEqual({ copied: [], failed: 0, programs: 2 });
    expect(filesMaterialLine(out.copied, 0, out.programs)).toEqual([expect.stringContaining('uni ochmang')]);
  });

  it('a workbook that unpacks into half a gigabyte is refused before any reader opens it', async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet('A').addRow(['Tovar', 'Soni']);
    const bytes = Buffer.from(await book.xlsx.writeBuffer());
    // The central directory's entry of the styles: its unpacked size, as such a file declares it.
    const at = bytes.lastIndexOf('xl/styles.xml') - 46;
    expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
    bytes.writeUInt32LE(500 * 1024 * 1024, at + 24);
    const anchor = await inbound(null, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: 'list.xlsx', bytes });
    await handleInbound(job(anchor), deps(model()));
    const d = eyes();
    await readAll(d);
    expect(d.tiers).toEqual([]);
    expect((await readings())[0]).toMatchObject({ status: 'failed', reason: 'too_large' });
  });

  it.each([['setup.exe', 'application/octet-stream', 'program'], ['hujjat.zip', 'application/zip', 'archive'], ['list.xlsm', 'application/vnd.ms-excel.sheet.macroenabled.12', 'macro']])(
    '%s is refused by its name: no job, no byte loaded',
    async (fileName, contentType, reason) => {
      const anchor = await inbound(null, { fileName, contentType });
      expect(await handleInbound(job(anchor), deps(model()))).toMatchObject({ outcome: 'draft' });
      expect((await readings())[0]).toMatchObject({ status: 'skipped', reason });
    },
  );

  it('a payment receipt is a person’s: nothing about the money is said', async () => {
    const anchor = await inbound(null, { fileName: 'photo_1.pdf', contentType: 'application/pdf', bytes: PDF.bytes });
    await handleInbound(job(anchor), deps(model()));
    await readAll(eyes({ ok: true, result: { ...RESULT, paper: 'payment_receipt', rows: [], totals: null }, usage }));
    await handleInbound(job(anchor), deps(model()));
    expect(isSystemLine((await liveDraft())!.proposedBody)).toBe(true);
    expect(((await notices())[0]!.payload as { text: string }).text).toContain('to‘lov cheki');
  });
});

describe('the machine’s gate', () => {
  const media = async () => {
    const d = (await liveDraft())!;
    return (await autoFactsFor(d as unknown as AutoDraftShape, { tools: [], at: new Date(), now: new Date() })).burstMedia;
  };
  it('a read file no longer holds the reply; an unread one beside it does', async () => {
    await readBack();
    expect(await media()).toBe(false);
    await clearChat();
    const anchor = await inbound('mana', PDF, { fileName: 'a.zip', contentType: 'application/zip' });
    await handleInbound(job(anchor), deps(model()));
    await readAll(eyes());
    await handleInbound(job(anchor), deps(model({ reply: 'Rahmat.' })));
    expect(await media()).toBe(true);
  });
});

describe('a slow reading', () => {
  it('past the wait the run lets go, and the end of the reading asks the same line again', async () => {
    const anchor = await inbound(null, PDF);
    await handleInbound(job(anchor), deps(model()));
    const untouched = model();
    expect(await handleInbound(job(anchor), deps(untouched, later(40)))).toMatchObject({ outcome: 'skipped', reason: 'reading_wait' });
    expect(untouched.requests).toEqual([]);
    expect((await runsOf()).map((r) => [r.outcome, r.error])).toEqual([['refused', 'reading_wait']]);
    const d = eyes();
    await readAll(d);
    expect(d.wakes).toEqual([{ kind: 'reading', managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor) }]);
    expect(await handleReadingWake(d.wakes[0]!, deps(model({ reply: 'Rahmat.' })))).toMatchObject({ outcome: 'draft' });
    expect((await runsOf()).map((r) => r.attempt).sort((a, b) => a - b)).toEqual([0, 30]);
  });

  // The merge of stages 2a and 3a: cargo that came broken is written WITH its photo, and the photo's reading held the
  // whole run — the complaint was told to nobody until the paper was read, and «ko‘rib chiqyapman» went in its place.
  it('a complaint beside an unread file is carded without waiting for the file', async () => {
    await setSetting('agent_routing', 'topics', ownerId);
    const anchor = await inbound('Yukim singan holda keldi, shikoyat qilmoqchiman!', PDF);
    await handleInbound(job(anchor), deps(model()));
    expect(await handleInbound(job(anchor), deps(model(), later(40)))).toMatchObject({ outcome: 'skipped', reason: 'reading_wait' });
    const open = await db.select({ kind: agentCases.kind, status: agentCases.status, runId: agentCases.runId }).from(agentCases).where(eq(agentCases.peerId, PEER));
    expect(open).toEqual([{ kind: 'complaint', status: 'open', runId: null }]);
    const lines = await db.select({ body: agentDrafts.proposedBody }).from(agentDrafts).where(eq(agentDrafts.peerId, PEER));
    expect(lines.filter((l) => /ko‘rib chiq/iu.test(l.body ?? ''))).toEqual([]);
  });

  it('a second file still being read keeps the wake back; a newer line of the customer takes its place', async () => {
    const anchor = await inbound(null, PDF, { ...PDF, fileName: 'b.pdf' });
    await handleInbound(job(anchor), deps(model()));
    await handleInbound(job(anchor), deps(model(), later(40)));
    const d = eyes();
    const [a, b] = await readings();
    await handleRead({ attachmentId: a!.attachmentId }, d);
    expect(d.wakes).toHaveLength(0);
    await handleRead({ attachmentId: b!.attachmentId }, d);
    expect(d.wakes).toHaveLength(1);
    await inbound('salom');
    expect(await handleReadingWake(d.wakes[0]!, deps(model()))).toMatchObject({ outcome: 'stood_down', reason: 'not_newest' });
  });

  it('a reading whose process died is failed in words and the customer is answered', async () => {
    const anchor = await inbound(null, PDF);
    await handleInbound(job(anchor), deps(model()));
    await handleInbound(job(anchor), deps(model(), later(40)));
    const d = eyes();
    expect(await sweepReadings(later(600), d)).toBe(1);
    expect((await readings())[0]).toMatchObject({ status: 'failed', reason: 'stalled' });
    expect(d.wakes).toHaveLength(1);
    await handleReadingWake(d.wakes[0]!, deps(model()));
    expect(isSystemLine((await liveDraft())!.proposedBody)).toBe(true);
  });
});

describe('the count', () => {
  it('ten claims at once against a limit of three: three', async () => {
    await setSetting('agent_read_chat_daily_limit', 3, ownerId);
    await setSetting('agent_read_daily_limit', 1000, ownerId);
    await inbound('x', ...Array.from({ length: 10 }, (_, i) => ({ ...PDF, fileName: `f${i}.pdf` })));
    await db.insert(agentReadings).values(madeFiles.map((attachmentId) => ({ attachmentId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, sense: 'read', kind: 'pdf' })));
    const got = await Promise.all(madeFiles.map((id) => claimReading(id, 'fast')));
    expect(got.filter((g) => g === 'ok')).toHaveLength(3);
    expect((await readCounts({ managerUserId: ownerId, peerId: PEER }, new Date())).chat).toBe(3);
  });

  it('an unsure reading gets one stronger look, counted as a second; a limit of 0 reads nothing', async () => {
    const unsure = { ...RESULT, rows: [{ ...RESULT.rows[0]!, unsure: 'вес' }] };
    const d = eyes({ ok: true, result: unsure, usage }, { ok: true, result: RESULT, usage });
    const anchor = await inbound(null, PDF);
    await handleInbound(job(anchor), deps(model()));
    await readAll(d);
    expect(d.tiers).toEqual(['fast', 'heavy']);
    expect((await readings())[0]).toMatchObject({ reader: 'heavy', escalated: true, inputTokens: 200 });
    expect((await readCounts({ managerUserId: ownerId, peerId: PEER }, new Date())).chat).toBe(2);

    await clearChat();
    await setSetting('agent_read_daily_limit', 0, ownerId);
    const off = eyes();
    await handleInbound(job(await inbound(null, PDF)), deps(model()));
    await readAll(off);
    expect(off.tiers).toEqual([]);
    expect((await readings())[0]).toMatchObject({ status: 'skipped', reason: 'limit' });
  });
});

describe('off, behind, purged', () => {
  it('not ticked, or one migration behind: a photo gets stage 1a’s line and nothing is read', async () => {
    await setSetting('agent_read_files', false, ownerId);
    await handleInbound(job(await inbound(null, PDF)), deps(model()));
    expect(isSystemLine((await liveDraft())!.proposedBody)).toBe(true);
    expect(await readings()).toEqual([]);
    await clearChat();
    await setSetting('agent_read_files', true, ownerId);
    __pretendAgentSensesBehind();
    try {
      const m = model({ reply: 'Rahmat.' });
      await handleInbound(job(await inbound('mana', PDF)), deps(m));
      expect(said(m)).toContain('[fayl: invoys.pdf]');
      expect(m.requests[0]!.systemCached).not.toContain('use_readings');
      expect(await readings()).toEqual([]);
    } finally {
      __forgetAgentSensesReady();
    }
  });

  it('a purged chat keeps nothing of what was read', async () => {
    await sendTurn(await readBack());
    await purgeAgentChat(ownerId, PEER);
    expect(await readings()).toEqual([]);
    expect(await readbacks()).toEqual([]);
  });
});

describe('what the staff see, and the switch', () => {
  const lineOf = async (marker: { id: string; all: boolean } | null) => {
    const [r] = await readings();
    return [...(await readingLinesFor([{ id: 'm', files: [{ id: r!.attachmentId }] }], marker)).values()].flat()[0];
  };

  it('a read file says what was read; the holder may say «noto‘g‘ri» once, and that is the second look', async () => {
    await handleInbound(job(await inbound(null, PDF)), deps(model()));
    expect((await lineOf(null))!.text).toBe('👁 AI o‘qiyapti…');
    await readAll(eyes());
    // The figures of the paper, never its money: the invoice total is the customer's own.
    const line = (await lineOf(null))!;
    expect(line.text).toContain('450 kg');
    expect(line.text).not.toContain('98');
    expect(line.mayMark).toBe(false);
    expect((await lineOf({ id: '00000000-0000-7000-8000-000000000000', all: false }))!.mayMark).toBe(false);
    expect((await lineOf({ id: ownerId, all: false }))!.mayMark).toBe(true);

    const id = (await readings())[0]!.attachmentId;
    expect(await markReadingBad(id, ownerId)).toBe(true);
    expect(await markReadingBad(id, ownerId)).toBe(false);
    expect((await readings())[0]).toMatchObject({ feedback: 'bad', feedbackBy: ownerId });
  });

  it('a program is named as one and offers no mark', async () => {
    await handleInbound(job(await inbound(null, EXE)), deps(model()));
    const d = eyes();
    await readAll(d);
    expect(d.tiers).toEqual([]);
    const line = (await lineOf({ id: ownerId, all: true }))!;
    expect(line.text).toMatch(/^👁 o‘qilmadi — /);
    expect(line.mayMark).toBe(false);
  });

  it('the settings refuse what is not a whole number or a known tier, write nothing then, and are a super admin’s', async () => {
    const admin = { id: ownerId, permissions: new Set<string>(), roles: ['super_admin'], warehouseIds: [] } as unknown as Actor;
    const ctx = { actorId: ownerId } as never;
    const good = { on: true, voice: true, minutes: '90', day: '40', heavy: '5', chat: '6', tier: 'heavy' };
    await setReadSettings(admin, good, ctx);
    expect(await getSetting('agent_read_daily_limit')).toBe(40);
    expect(await getSetting('agent_read_first_tier')).toBe('heavy');
    await expect(setReadSettings(admin, { ...good, on: false, day: '4x' }, ctx)).rejects.toMatchObject({ code: 'bad_read_limit' });
    await expect(setReadSettings(admin, { ...good, on: false, tier: 'huge' }, ctx)).rejects.toMatchObject({ code: 'bad_read_tier' });
    expect(await getSetting('agent_read_files')).toBe(true);
    await expect(setReadSettings({ ...admin, id: '00000000-0000-7000-8000-000000000000', roles: ['sales_manager'] } as Actor, good, ctx)).rejects.toThrow();
  });
});

describe('a voice note and a video (stage 2b)', () => {
  const made = (...args: string[]) => execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args, 'pipe:1'], { maxBuffer: 50_000_000 });
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3'];
  const picture = ['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=3'];
  const VOICE = { contentType: 'audio/ogg', fileName: 'voice_7.oga', bytes: Buffer.alloc(0) };
  const VIDEO = { contentType: 'video/mp4', fileName: 'video_8.mp4', bytes: Buffer.alloc(0) };
  const SPOKEN: ReadingResult = {
    ...RESULT, paper: 'speech', summary: '', rows: [{ ...RESULT.rows[0]!, pieces: null, netKg: null, grossKg: 600, volumeM3: 5 }], totals: null, invoiceTotal: null,
  };
  const SEEN: ReadingResult = { ...RESULT, paper: 'product_photo', summary: 'Qutilardagi kurtkalar', rows: [], totals: null, fromPlace: null, invoiceTotal: null, video: { seconds: 3, sound: true } };

  beforeAll(() => {
    VOICE.bytes = made(...tone, '-c:a', 'libopus', '-f', 'ogg');
    VIDEO.bytes = made(...picture, ...tone, '-shortest', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4');
  });
  beforeEach(() => vi.stubEnv('ELEVENLABS_API_KEY', 'test-key'));
  afterAll(() => vi.unstubAllEnvs());

  /** Ears with a script: what the service «wrote down», one per call. */
  const ears = (d: ReturnType<typeof eyes>, ...texts: (string | { code: 'key' | 'failed' })[]) => {
    const heard: number[] = [];
    return Object.assign(d, {
      heard,
      transcribe: async (audio: Buffer) => {
        heard.push(audio.length);
        const t = texts.shift() ?? '';
        return typeof t === 'string' ? ({ ok: true, text: t, language: 'uzb' } as const) : ({ ok: false, code: t.code } as const);
      },
    });
  };
  const arrives = async (file: typeof VOICE, d: ReadDeps, ...rounds: Parameters<typeof model>) => {
    const anchor = await inbound(null, file);
    await handleInbound(job(anchor), deps(model()));
    await readAll(d);
    const m = model(...rounds);
    return { m, out: await handleInbound(job(anchor), deps(m)) };
  };

  it('a spoken load is answered, said back as heard, and prices nothing before a TYPED «ha»', async () => {
    const d = ears(eyes({ ok: true, result: SPOKEN, usage }), '5 kub 600 kilo kurtka bor, Yiwudan');
    const { m, out } = await arrives(VOICE, d, { reply: 'Yukingizni hisoblab beraman.' });
    expect(out).toMatchObject({ outcome: 'draft', blocked: false });
    expect(d.heard).toEqual([VOICE.bytes.length]);
    expect(said(m)).toContain('OVOZDAN ESHITILDI');
    expect(said(m)).toContain("O'lchovlar (yolkira_estimate uchun havolalar): yo'q");
    const block = partsOf((await liveDraft())!)[1]!;
    expect(block.body).toContain('Ovozli xabaringizdan shunday tushundim:');
    expect(block.body).toContain('600 kg · 5 m³');
    const [r] = await readings();
    expect(r).toMatchObject({ kind: 'voice', sense: 'heard', status: 'done', reader: 'speech', provider: 'elevenlabs' });
    // Three seconds and the codec's lead-in, rounded up.
    expect([3, 4]).toContain(r!.durationSec);
    expect(r!.billedSec).toBe(r!.durationSec);
    expect((await readbacks())[0]).toMatchObject({ sense: 'heard', status: 'asked' });
    // A reading of a voice note is no file reading: the files' own day is untouched.
    expect(await readCounts({ managerUserId: ownerId, peerId: PEER }, new Date())).toMatchObject({ chat: 0 });

    await sendTurn((out as { draftId: string }).draftId);
    // «Ha» SPOKEN confirms nothing, and the run is told to ask for it in writing.
    const again = await arrives(VOICE, ears(eyes(), 'ha'), { reply: 'Iltimos, «ha» deb yozing.' });
    expect((await readbacks()).map((b) => b.status)).not.toContain('confirmed');
    expect(said(again.m)).toContain('deb YOZISHI kerak');
    // The block is shown once more, and it is that one the typed «ha» answers.
    await sendTurn((again.out as { draftId: string }).draftId);
    const yes = await inbound('ha');
    const last = model({ reply: 'Rahmat.' });
    await handleInbound(job(yes), deps(last));
    expect(said(last)).toContain('w1 = 600 kg');
  });

  it('a question with no figure costs no second call, and there is nothing to confirm', async () => {
    const d = ears(eyes(), 'Assalomu alaykum, Yiwuda omboringiz bormi?');
    const { m } = await arrives(VOICE, d, { reply: 'Ha, bor.' });
    expect(d.tiers).toEqual([]);
    expect(Number((await readings())[0]!.costUsd)).toBeGreaterThan(0);
    expect(said(m)).toContain('omboringiz bormi');
    expect(partsOf((await liveDraft())!).map((p) => p.kind)).toEqual(['prose']);
  });

  it('two notes about one load are one load: figures stand beside each other and are never added', async () => {
    const one = { ...SPOKEN, rows: [{ ...SPOKEN.rows[0]!, grossKg: null, volumeM3: 5 }] };
    const two = { ...SPOKEN, rows: [], totals: { cartons: null, grossKg: 600, volumeM3: null }, fromPlace: null };
    await inbound(null, VOICE);
    await arrives(VOICE, ears(eyes({ ok: true, result: one, usage }, { ok: true, result: two, usage }), '5 kub kurtka', '600 kilo'), { reply: 'Rahmat.' });
    const block = partsOf((await liveDraft())!)[1]!;
    expect(block.body).toContain('600 kg · 5 m³');
  });

  it('a note nobody could hear gets the «please write» line, and a person is told why', async () => {
    const { out } = await arrives(VOICE, ears(eyes(), { code: 'key' }));
    expect(out).toMatchObject({ outcome: 'draft' });
    expect(isSystemLine(partsOf((await liveDraft())!)[0]!.body)).toBe(true);
    expect((await readings())[0]).toMatchObject({ status: 'failed', reason: 'ears_key', costUsd: null });
    expect(JSON.stringify((await notices()).map((n) => n.payload))).toContain('ElevenLabs');
  });

  it('the day’s minutes, the tick and a missing key each send nothing', async () => {
    const d = ears(eyes(), 'a', 'b', 'c');
    await setSetting('agent_voice_daily_minutes', 0, ownerId);
    await arrives(VOICE, d);
    expect((await readings())[0]).toMatchObject({ reason: 'limit' });
    for (const off of [() => setSetting('agent_hear_voice', false, ownerId), async () => void vi.stubEnv('ELEVENLABS_API_KEY', '')]) {
      await clearChat();
      await db.delete(settings).where(inArray(settings.key, ['agent_voice_daily_minutes', 'agent_hear_voice']));
      await off();
      await arrives(VOICE, d);
      expect((await readings())[0]).toMatchObject({ status: 'skipped', reason: 'ears_off' });
    }
    expect(d.heard).toEqual([]);
  });

  it('a video of cargo with somebody speaking over it: seen and heard, one message', async () => {
    const d = ears(eyes({ ok: true, result: structuredClone(SEEN), usage }, { ok: true, result: SPOKEN, usage }), 'Mana shu yuk, 600 kilo, 5 kub');
    const { m } = await arrives(VIDEO, d, { reply: 'Kurtkalarni ko‘rdim.' });
    expect(said(m)).toContain('video, 3 soniya');
    expect(said(m)).toContain('Qutilardagi kurtkalar');
    expect(said(m)).toContain('Mana shu yuk');
    expect(partsOf((await liveDraft())!)[1]!.body).toContain('600 kg · 5 m³');
    expect(await notices()).toEqual([]);
  });

  it('ears off: the video is still seen, the run knows it heard nothing, and a person is asked to listen', async () => {
    vi.stubEnv('ELEVENLABS_API_KEY', '');
    const { m, out } = await arrives(VIDEO, eyes({ ok: true, result: structuredClone(SEEN), usage }), { reply: 'Kurtkalarni ko‘rdim.' });
    expect(out).toMatchObject({ outcome: 'draft', blocked: false });
    expect(said(m)).toContain('ovozi ESHITILMAGAN');
    expect(JSON.stringify((await notices()).map((n) => n.payload))).toContain('ovozini eshitib');
  });

  it('somebody talking to the camera, unheard, is a voice message: the «please write» line, and a person', async () => {
    vi.stubEnv('ELEVENLABS_API_KEY', '');
    const face: ReadingResult = { ...structuredClone(SEEN), paper: 'talking', summary: '' };
    await arrives(VIDEO, eyes({ ok: true, result: face, usage }));
    expect(partsOf((await liveDraft())!)[0]!.body).toMatch(/ovozli/iu);
    expect(await notices()).toHaveLength(1);
  });

  it('a warehouse’s noise under a video is no missed speech', async () => {
    await arrives(VIDEO, ears(eyes({ ok: true, result: structuredClone(SEEN), usage }), ''), { reply: 'Kurtkalarni ko‘rdim.' });
    expect((await readings())[0]!.result).toMatchObject({ video: { sound: false } });
    expect(await notices()).toEqual([]);
  });
});
