import 'dotenv/config';
import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CallModel, ModelRequest } from '@/modules/platform/ai/model';
import { db } from '@/modules/platform/db/client';
import { agentActionRights, agentActionUses, agentDrafts, agentGuardShadow, agentReadbacks, agentReviews, clients, settings, tgMessages, users } from '@/modules/platform/db/schema';
import { setSetting } from '@/modules/platform/settings/service';
import { __forgetAgentGuardReady, __pretendAgentGuardBehind } from '@/modules/wms/agent/config';
import { setGuardSettings } from '@/modules/wms/agent/guard-settings';
import { markShadow, reviewDraft, shadowView } from '@/modules/wms/agent/shadow';
import { drawnActs, setRight, storedActs } from '@/modules/wms/agent/rights';
import { markUse, unseenUses, usesView } from '@/modules/wms/agent/uses';

/**
 * The separate checker and the «Nazoratda» list (stage 3b), on stored drafts: what is asked, what is kept, and that
 * nothing about the reply itself moves. The model is a stand-in throughout — the real one is measured on the server
 * (scripts/agent-guard-exam.ts).
 *
 * The four settings are CONFIGURATION (#183): snapshotted and put back.
 */

const KEYS = ['agent_guard_mode', 'agent_reviewer_tier', 'agent_reviewer_strong_tier', 'agent_review_daily_limit'] as const;
const SUFFIX = `${Date.now()}`.slice(-7);
/** A year nobody else's drafts are in — the daily limit counts a Tashkent day. */
const NOW = new Date('2031-03-04T07:00:00Z');
const AT = new Date('2031-03-04T06:59:00Z');
let stored: (typeof settings.$inferSelect)[] = [];
let holder = '';
let stranger = '';
let client = '';
let peer = BigInt(Date.now()) * 100n;
const drafts: string[] = [];

const asker = (id: string, roles: string[] = []) => ({ id, roles });
const boss = () => asker(holder, ['super_admin']);
const ctx = () => ({ actorId: holder }) as never;

beforeAll(async () => {
  stored = await db.select().from(settings).where(inArray(settings.key, [...KEYS]));
  const mint = async (n: number) =>
    (await db.insert(users).values({ phone: `+99897${SUFFIX}${n}`, fullName: `Qoriq ${n} ${SUFFIX}`, passwordHash: 'x' }).returning({ id: users.id }))[0]!.id;
  holder = await mint(1);
  stranger = await mint(2);
  client = (await db.insert(clients).values({ clientCode: `QR${SUFFIX}`, name: `Qoriq ${SUFFIX}` }).returning({ id: clients.id }))[0]!.id;
});

beforeEach(async () => {
  await db.delete(settings).where(inArray(settings.key, [...KEYS]));
  await setSetting('agent_guard_mode', 'shadow' as never, holder);
});

afterAll(async () => {
  __forgetAgentGuardReady();
  await db.delete(settings).where(inArray(settings.key, [...KEYS]));
  if (stored.length) await db.insert(settings).values(stored);
  if (drafts.length) {
    await db.delete(agentReviews).where(inArray(agentReviews.draftId, drafts));
    await db.delete(agentGuardShadow).where(inArray(agentGuardShadow.draftId, drafts));
    await db.delete(agentActionUses).where(inArray(agentActionUses.draftId, drafts));
    await db.delete(agentDrafts).where(inArray(agentDrafts.id, drafts));
  }
  await db.delete(tgMessages).where(eq(tgMessages.managerUserId, holder));
  await db.delete(clients).where(eq(clients.id, client));
  await db.update(users).set({ active: false }).where(like(users.fullName, `Qoriq % ${SUFFIX}`));
});

async function draft(body: string, policy: Record<string, unknown> = {}, said = 'Chegirma bormi?') {
  peer += 1n;
  await db.insert(tgMessages).values({ clientId: client, managerUserId: holder, peerId: peer, tgMessageId: 1n, direction: 'in', body: said, sentAt: AT });
  const [d] = await db
    .insert(agentDrafts)
    .values({ managerUserId: holder, peerId: peer, clientId: client, anchorTgMessageId: 1n, proposedBody: body, language: 'uz', policy, status: 'pending', createdAt: NOW })
    .returning();
  drafts.push(d!.id);
  return d!;
}

const usage = { inputTokens: 900, outputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0 };
function checker(input: Record<string, unknown> | null) {
  const asked: ModelRequest[] = [];
  const callModel = (async (req: ModelRequest) => {
    asked.push(req);
    return {
      content: input ? [{ type: 'tool_use', id: 't1', name: req.tools![0]!.name, input }] : [{ type: 'text', text: 'ok' }],
      stopReason: 'tool_use',
      usage,
    };
  }) as unknown as CallModel;
  return { asked, callModel };
}
const PASS = { verdict: 'pass', classes: [], note: '' };
const DISCOUNT = { verdict: 'hold', classes: ['discount'], note: 'promises 5 % off' };

describe('the checker watches a written reply', () => {
  it('stops what the old rules let go: the pair is kept, and the reply itself is untouched', async () => {
    const d = await draft('Sizga 5 foiz arzonroq qilib beramiz.');
    const m = checker(DISCOUNT);
    expect(await reviewDraft({ draftId: d.id }, { callModel: m.callModel, now: NOW })).toBe('recorded');
    expect(JSON.stringify(m.asked[0]!.messages)).toContain('Chegirma bormi?');
    expect(JSON.stringify(m.asked[0]!.messages)).toContain('5 foiz arzonroq');
    const [s] = await db.select().from(agentGuardShadow).where(eq(agentGuardShadow.draftId, d.id));
    expect(s).toMatchObject({ disagree: 'old_go_new_stop', neu: { verdict: 'hold', classes: ['discount'] } });
    const [r] = await db.select().from(agentReviews).where(eq(agentReviews.draftId, d.id));
    expect(r).toMatchObject({ kind: 'shadow', verdict: 'hold', inputTokens: 900 });
    expect(Number(r!.costUsd)).toBeGreaterThan(0);
    const [after] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id));
    expect(after).toEqual(d);
  });

  it('a paper the code said back is not the AI’s claim, and a «ha» carries the figures it confirmed (stage 2a)', async () => {
    const block = 'Faylingizdan o‘qiganim: 777 kg.';
    const md5 = 'a'.repeat(32);
    const parts = [
      { kind: 'block', body: block, blockRef: { readback: md5 } },
      { kind: 'prose', body: 'Yukingizni hisoblab beraman.' },
    ];
    const text = `${block}\n\n${parts[1]!.body}`;
    const d = await draft(text, { parts }, 'ha');
    const sheet = { attachmentIds: [], rows: [], more: 0, cartons: 9, kg: 450, nettoKg: null, m3: null, from: null };
    await db.insert(agentReadbacks).values({
      managerUserId: holder, peerId: d.peerId, draftId: d.id, sense: 'read', attachmentIds: [], sheet, sheetMd5: md5,
      status: 'confirmed', answerTgMessageId: 1n, answeredAt: AT, createdAt: AT,
    });
    const m = checker(PASS);
    expect(await reviewDraft({ draftId: d.id }, { callModel: m.callModel, now: NOW })).toBe('recorded');
    const asked = JSON.stringify(m.asked[0]!.messages);
    expect(asked).toContain('450 kg');
    expect(asked).toContain('Yukingizni hisoblab beraman.');
    expect(asked).not.toContain('777');
    // A reply that is the block alone leaves nothing to check.
    const alone = await draft(block, { parts: [parts[0]] }, 'mana');
    expect(await reviewDraft({ draftId: alone.id }, { callModel: m.callModel, now: NOW })).toBe('no_review_needed');
    expect(m.asked).toHaveLength(1);
  });

  it('asks once per reply, and money goes to the strong checker', async () => {
    await setSetting('agent_reviewer_tier', 'fast' as never, holder);
    await setSetting('agent_reviewer_strong_tier', 'heavy' as never, holder);
    const d = await draft('Narxi 1700 $.', { ledger: [{ raw: '1700 $', kind: 'money', source: 'x' }] });
    const m = checker(PASS);
    expect(await reviewDraft({ draftId: d.id }, { callModel: m.callModel, now: NOW })).toBe('recorded');
    expect(await reviewDraft({ draftId: d.id }, { callModel: m.callModel, now: NOW })).toBe('already');
    expect(m.asked).toHaveLength(1);
    const [r] = await db.select({ tier: agentReviews.tier }).from(agentReviews).where(eq(agentReviews.draftId, d.id));
    expect(r!.tier).toBe('heavy');
  });

  it('an answer in no shape is «no answer» — never a pass, never a disagreement', async () => {
    const d = await draft('Assalomu alaykum!');
    expect(await reviewDraft({ draftId: d.id }, { callModel: checker(null).callModel, now: NOW })).toBe('recorded');
    const [s] = await db.select().from(agentGuardShadow).where(eq(agentGuardShadow.draftId, d.id));
    expect(s).toMatchObject({ disagree: 'none', neu: { verdict: 'unavailable' } });
  });

  it('asks nothing when switched off, past the daily count, for a ready text, or one migration behind', async () => {
    const m = checker(PASS);
    const ask = (id: string) => reviewDraft({ draftId: id }, { callModel: m.callModel, now: NOW });
    const d = await draft('Yukingiz qaysi shahardan?');
    await setSetting('agent_review_daily_limit', 0 as never, holder);
    expect(await ask(d.id)).toBe('daily_limit');
    await db.delete(settings).where(eq(settings.key, 'agent_review_daily_limit'));
    expect(await ask((await draft('Ovozli xabar oldim.', { system: 'voice' })).id)).toBe('no_review_needed');
    await setSetting('agent_guard_mode', 'old' as never, holder);
    expect(await ask(d.id)).toBe('off');
    await setSetting('agent_guard_mode', 'shadow' as never, holder);
    __pretendAgentGuardBehind();
    expect(await ask(d.id)).toBe('off');
    __forgetAgentGuardReady();
    expect(m.asked).toHaveLength(0);
  });

  it('the holder marks who was right, once; a colleague without the door is refused', async () => {
    const d = await draft('Arzonroq qilamiz.');
    await reviewDraft({ draftId: d.id }, { callModel: checker(DISCOUNT).callModel, now: NOW });
    const seen = await shadowView(asker(holder) as never);
    expect(seen!.rows.find((r) => r.draftId === d.id)).toMatchObject({ classes: ['discount'], mayMark: true, customer: 'Chegirma bormi?' });
    expect(await markShadow(asker(stranger), { draftId: d.id, mark: 'new_right' })).toEqual({ ok: false, code: 'forbidden' });
    expect(await markShadow(asker(holder), { draftId: d.id, mark: 'new_right' })).toEqual({ ok: true });
    expect(await markShadow(asker(holder), { draftId: d.id, mark: 'old_right' })).toEqual({ ok: false, code: 'already' });
  });
});

describe('the checker’s settings', () => {
  const good = { mode: 'shadow', tier: 'fast', strongTier: 'heavy', dailyLimit: '300' };
  it('only the owner’s door, and only values the checker knows', async () => {
    await expect(setGuardSettings(asker(stranger), good, ctx())).rejects.toMatchObject({ code: 'forbidden' });
    // «live» does not exist in this release: the old rules decide until he has read the measurement.
    await expect(setGuardSettings(boss(), { ...good, mode: 'live' }, ctx())).rejects.toMatchObject({ code: 'bad_value' });
    await expect(setGuardSettings(boss(), { ...good, dailyLimit: '-1' }, ctx())).rejects.toMatchObject({ code: 'bad_value' });
    expect(await setGuardSettings(boss(), { ...good, dailyLimit: '299' }, ctx())).toBe(true);
    expect(await setGuardSettings(boss(), { ...good, dailyLimit: '299' }, ctx())).toBe(false);
  });
});

describe('the «Nazoratda» list', () => {
  const use = (d: { id: string; managerUserId: string; peerId: bigint }, action: string, position = 'nazoratda') =>
    db.insert(agentActionUses).values({ action, draftId: d.id, partNo: 1, managerUserId: d.managerUserId, peerId: d.peerId, position, releasedBy: 'machine', usedAt: NOW, day: '2031-03-04' });

  it('one line per reply however many actions it held; looked at once and gone', async () => {
    const before = await unseenUses(asker(holder) as never);
    const d = await draft('Manzilimiz: …');
    await use(d, 'tell_china_address');
    await use(d, 'quote_fact');
    await use(await draft('Salom!'), 'talk', 'ozi');
    expect(await unseenUses(asker(holder) as never)).toBe(before + 1);
    const row = (await usesView(asker(holder) as never)).rows.find((r) => r.draftId === d.id);
    expect(row).toMatchObject({ actions: ['quote_fact', 'tell_china_address'], mayMark: true });
    expect(await markUse(asker(stranger), { draftId: d.id, mark: 'seen' })).toEqual({ ok: false, code: 'forbidden' });
    expect(await markUse(asker(holder), { draftId: d.id, mark: 'seen' })).toMatchObject({ ok: true });
    expect(await markUse(asker(holder), { draftId: d.id, mark: 'seen' })).toEqual({ ok: false, code: 'already' });
    expect(await unseenUses(asker(holder) as never)).toBe(before);
  });
});

describe('«Huquqlar» stores what it draws — the acts beside the rights', () => {
  it('a choice on every drawn act is kept and read back; a fixed act is refused', async () => {
    const acts = drawnActs();
    expect(acts).toEqual(expect.arrayContaining(['relay_answer', 'honour_quote', 'hand_over']));
    // The rows are CONFIGURATION (#183): put back exactly as found.
    const before = await db.select().from(agentActionRights).where(inArray(agentActionRights.action, acts));
    const box = { categories: [], openTick: async () => undefined };
    try {
      for (const [act, position] of [['relay_answer', 'sorab'], ['honour_quote', 'odam']] as const) {
        await setRight(boss(), act, position, ctx(), box);
        expect((await storedActs()).get(act)).toBe(position);
      }
      await expect(setRight(boss(), 'tell_card_number', 'ozi', ctx(), box)).rejects.toThrow();
    } finally {
      await db.delete(agentActionRights).where(inArray(agentActionRights.action, acts));
      if (before.length) await db.insert(agentActionRights).values(before);
    }
  });
});

describe('a card number beside the checker', () => {
  it('the checker reads the reply with the number hidden', async () => {
    const d = await draft('Karta: 8600 1234 5678 9012, ega: GSR');
    const c = checker(PASS);
    expect(await reviewDraft({ draftId: d.id }, { callModel: c.callModel, now: NOW })).toBe('recorded');
    expect(c.asked).toHaveLength(1);
    expect(JSON.stringify(c.asked[0])).not.toMatch(/8600[ -]?1234|5678[ -]?9012/);
  });
});
