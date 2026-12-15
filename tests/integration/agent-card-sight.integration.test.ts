import 'dotenv/config';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Law 4 on the AI's cards (stage 1b §5, his answer 17 «VED narxi va mijoz narxi birga — faqat sizda»), over EVERY
 * shipped role as the seed grants it: the owner and the accountant read the card whole, the VED's figure beside the
 * client price; a seller reads the client price and never the VED's figure; the VED, and every role that may not quote,
 * reads no money figure anywhere on it — and every one of them may still press ✅ (answer 17 «ha»).
 *
 * Behavioural on purpose (#790): who reads what is a property of the matrix he edits with checkboxes, so the oracle is
 * the LAW written out per role, never the grants the code reads — and each card is drawn by the real writers: every
 * copy's redraw (`refreshAgentCard`, one sight per reader) and the first copy, written inside `createDraft`'s own
 * transaction.
 *
 * agent_config, the `supervisor` designations and the seat setting are CONFIGURATION (#183): put back in afterAll.
 * Fixture users are deactivated, never deleted (the audit FK).
 */

// A card write kicks the Telegram drain — never on the real queue from here.
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));

import { db } from '@/modules/platform/db/client';
import { agentConfig, agentDesignations, agentDrafts, notifications, roles, settings, userRoles, users } from '@/modules/platform/db/schema';
import { ROLE_CODES, type RoleCode } from '@/modules/platform/rbac/catalog';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { refreshAgentCard } from '@/modules/wms/agent/card-io';
import { __restoreAgentConfig, readAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { createDraft } from '@/modules/wms/agent/drafts';
import { MASKED_PRICE } from '@/modules/wms/agent/numbers';
import type { PolicyMemory } from '@/modules/wms/agent/policy-input';
import { cardSightFor, type CardSight } from '@/modules/wms/agent/speakers';

/** The law, role by role, as he answered it — written out, never derived from the grants `cardSightFor` reads. */
const LAW: Record<RoleCode, CardSight> = {
  super_admin: 'all',
  admin: 'all',
  accountant: 'all',
  logist: 'own',
  sales_manager: 'own',
  ved_manager: 'none',
  warehouse_manager: 'none',
  warehouse_operator: 'none',
  viewer: 'none',
};

const SUFFIX = String(Date.now()).slice(-6);
let peerSeq = BigInt(`56${SUFFIX}00`);
let anchorSeq = 6_100n;
/** The VED's own line on a card that quotes his answer (calc-markup's shape) — the `all` reader's alone. */
const VED_LINE = '🧮 VED 1 100 $ · ustama 10 % → mijozga 1 359 $';
const REPLY = "5 kub yukingiz uchun Toshkentgacha yo'lkira 1 359 $ bo'ladi.";
/** Every figure the card carries, wherever it stands: the reply, our last reply, the customer's line, a note. */
const FIGURES = ['1 359', '1 100', '1 250', '1 300', '1 380'];
const CARD = {
  customerLabel: 'CS · Narx mijoz',
  lastOut: 'Avvalgi yukingiz 1 250 $ edi.',
  customerLines: ['1 300 $ ga bo‘ladimi?'],
  calcLine: VED_LINE,
};
const MEMORY: PolicyMemory = {
  language: 'uz',
  customerScript: 'latin',
  sources: [],
  allowedPhones: [],
  allowedUrls: [],
  mapUrls: [],
  askedLocation: false,
  hasEstimate: false,
  ownCodes: [],
  managerName: null,
  canary: 'gsr-card-sight',
};

const byRole = new Map<RoleCode, string>();
let holderId = '';
let seatId = '';
let configSnapshot: AgentConfig | null = null;
let designationSnapshot: (typeof agentDesignations.$inferSelect)[] = [];
let seatSettingWas: unknown = null;

async function minted(label: string, n: number, role: RoleCode | null): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99833${SUFFIX}${n}`, fullName: `Ko‘rish ${label} ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  if (role) {
    const r = await db.query.roles.findFirst({ where: eq(roles.code, role) });
    await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
  }
  return u!.id;
}

async function putSetting(key: string, value: unknown): Promise<void> {
  if (value === null) await db.delete(settings).where(eq(settings.key, key));
  else await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}

async function designate(pair: readonly string[]): Promise<void> {
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  if (pair.length) await db.insert(agentDesignations).values(pair.map((userId, i) => ({ topic: 'supervisor', userId, rank: i + 1 })));
}

const policy = () =>
  ({ blocks: [], warnings: [], ledger: [], memory: MEMORY, card: CARD, notes: ['💳 Kartaga yozildi: 1 380 $'] }) as never;

/** A reply quoting a client price, on the card a VED answer drew — through the real writer of the first copy. */
async function pricedDraft(manager: string): Promise<string> {
  peerSeq += 1n;
  anchorSeq += 1n;
  const written = await createDraft({
    runId: null,
    managerUserId: manager,
    peerId: peerSeq,
    clientId: null,
    leadId: null,
    identityStrength: null,
    anchorTgMessageId: anchorSeq,
    anchorEditedAt: null,
    kind: 'reply',
    body: REPLY,
    glossUz: null,
    language: 'uz',
    category: 'price',
    confidence: 0.9,
    nextStep: null,
    policy: policy(),
    blocked: false,
    needsOwner: false,
    ownerQuestion: null,
    actions: [] as never,
    citedMessageIds: [],
    offerId: null,
  });
  if (written.kind !== 'written') throw new Error(`no draft written: ${written.kind}`);
  return written.draftId;
}

type Copy = { draftId?: string; text?: string; blocked?: boolean };
async function copyOf(userId: string, draftId: string): Promise<Copy | undefined> {
  const rows = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentDraft')));
  return rows.map((r) => r.payload as Copy).find((p) => p.draftId === draftId);
}

/** What the law lets a reader of `sight` read on the card — asserted on the copy as it was WRITTEN for him. */
function expectSight(copy: Copy | undefined, sight: CardSight, who: string): void {
  const text = copy?.text ?? '';
  expect(text, who).toContain('Toshkentgacha');
  // He may press ✅ whatever he reads.
  expect(copy?.blocked, who).toBe(false);
  if (sight === 'all') {
    expect(text, who).toContain(VED_LINE);
    for (const f of FIGURES) expect(text, `${who}: ${f}`).toContain(f);
    return;
  }
  expect(text, who).not.toContain('🧮 VED');
  if (sight === 'own') {
    // The client price as the chat holds it — and never the VED's figure, which stood only on the VED's line.
    expect(text, who).toContain(REPLY);
    expect(text, who).not.toContain('1 100');
    return;
  }
  for (const f of FIGURES) expect(text, `${who}: ${f}`).not.toContain(f);
  expect(text, who).toContain(MASKED_PRICE);
}

beforeAll(async () => {
  configSnapshot = await readAgentConfig();
  designationSnapshot = await db.select().from(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  const [seat] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, AGENT_SEAT_KEY));
  seatSettingWas = seat ? seat.value : null;
  let n = 10;
  for (const role of ROLE_CODES) byRole.set(role, await minted(role, n++, role));
  holderId = await minted('egasi', 30, null);
  seatId = await minted('AI raqami', 31, null);
});

afterAll(async () => {
  const everyone = [...byRole.values(), holderId, seatId].filter(Boolean);
  await db.delete(notifications).where(inArray(notifications.userId, everyone));
  await db.delete(agentDrafts).where(inArray(agentDrafts.managerUserId, [holderId, seatId].filter(Boolean)));
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  if (designationSnapshot.length) await db.insert(agentDesignations).values(designationSnapshot);
  await putSetting(AGENT_SEAT_KEY, seatSettingWas);
  await __restoreAgentConfig(configSnapshot);
  await db.delete(userRoles).where(inArray(userRoles.userId, everyone));
  await db.update(users).set({ active: false }).where(inArray(users.id, everyone));
});

describe('law 4 on every card, over every shipped role', () => {
  it('the law names every role the seed ships — a new role is a decision before it is a card', () => {
    expect(Object.keys(LAW).sort()).toEqual([...ROLE_CODES].sort());
  });

  it('each role reads the card in the sight the law gives it, as the seeded matrix grants it', async () => {
    for (const role of ROLE_CODES) expect(await cardSightFor(byRole.get(role)!), role).toBe(LAW[role]);
  });

  it('every copy’s redraw: the VED’s figure to `all` alone, the client price to `all` and `own` alone', async () => {
    const draft = await pricedDraft(holderId);
    // One copy per reader, as the drain keeps them: the redraw draws each in its reader's sight.
    await db.insert(notifications).values(
      ROLE_CODES.map((role) => ({ userId: byRole.get(role)!, channel: 'telegram', type: 'AgentDraft', payload: { draftId: draft }, status: 'sent' })),
    );
    await refreshAgentCard(draft);
    for (const role of ROLE_CODES) expectSight(await copyOf(byRole.get(role)!, draft), LAW[role], role);
  });

  it('the first copy, written inside createDraft’s transaction, is drawn in its reader’s sight too', async () => {
    await putSetting(AGENT_SEAT_KEY, seatId);
    await db.update(agentConfig).set({ ownerUserId: seatId }).where(eq(agentConfig.id, 1));
    for (const role of ['ved_manager', 'sales_manager', 'accountant'] as const) {
      // The seat's card goes to rank 1 of «Kim javob beradi» (stage 1b §5) — here, one role at a time.
      await designate([byRole.get(role)!]);
      const draft = await pricedDraft(seatId);
      expectSight(await copyOf(byRole.get(role)!, draft), LAW[role], `${role} (first copy)`);
      expect(await copyOf(seatId, draft), role).toBeUndefined();
    }
  });
});
