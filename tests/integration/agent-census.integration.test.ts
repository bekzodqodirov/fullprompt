import 'dotenv/config';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { db, pgClient } from '@/modules/platform/db/client';
import { agentDrafts, agentOutbox, clients, tgMessages, users } from '@/modules/platform/db/schema';
import { insertTurnRows, mintRandomId } from '@/modules/wms/agent/outbox-parts';

/**
 * The pilot's count (scripts/agent-census.ts), run as he runs it — the script itself, in a process of its own — over
 * two chats of an account that is only this test's.
 *
 * «Savolingizni aniqlashtiryapman» answers nothing (stage 1b): what the customer writes after it goes on with what he
 * had asked, the run reads it as ONE burst and writes one draft. A census that closed the burst there would promise a
 * draft more for every question put to a person — a count of another pilot than the one that runs. The other chat is
 * the control: an ordinary answer of ours does close it.
 */

const STAMP = Date.now();
const PEER = BigInt(STAMP) * 100n + 7n;
const ago = (minutes: number) => new Date(STAMP - minutes * 60_000);

let ownerId = '';
let clientId = '';

const said = (peerId: bigint, tgMessageId: bigint, direction: 'in' | 'out', body: string, minutes: number) =>
  db.insert(tgMessages).values({ clientId, managerUserId: ownerId, peerId, tgMessageId, direction, body, sentAt: ago(minutes) });

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99895${String(STAMP).slice(-7)}`, fullName: `Agent census ${STAMP}`, passwordHash: 'x' })
    .returning({ id: users.id });
  ownerId = u!.id;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `CN${String(STAMP).slice(-8)}`, name: `Agent census ${STAMP}` })
    .returning({ id: clients.id });
  clientId = c!.id;
});

afterAll(async () => {
  await db.delete(agentOutbox).where(eq(agentOutbox.managerUserId, ownerId));
  await db.delete(agentDrafts).where(eq(agentDrafts.managerUserId, ownerId));
  await db.delete(tgMessages).where(eq(tgMessages.managerUserId, ownerId));
  await db.delete(clients).where(eq(clients.id, clientId));
  await db.delete(users).where(eq(users.id, ownerId));
  await pgClient.end();
});

it('the holding sentence closes no burst: the customer’s lines around it are one draft', async () => {
  // A question put to a person: the sentence stands between his two lines, sent by the AI's own queue.
  await said(PEER, 1n, 'in', 'Suyuq atir olib kelasizlarmi?', 9);
  const [draft] = await db
    .insert(agentDrafts)
    .values({ managerUserId: ownerId, peerId: PEER, clientId, anchorTgMessageId: 1n, status: 'approved' })
    .returning({ id: agentDrafts.id });
  const body = 'Savolingizni aniqlashtiryapman — javobini shu yerga yozaman.';
  const [row] = await db.transaction((tx) =>
    insertTurnRows(
      tx,
      {
        draftId: draft!.id,
        managerUserId: ownerId,
        peerId: PEER,
        clientId,
        leadId: null,
        answersTgMessageId: 1n,
        queuedBy: ownerId,
        queuedAt: ago(8),
        nextStepAt: ago(8),
        releaseAt: null,
      },
      [{ kind: 'holding', body }],
      mintRandomId,
    ),
  );
  await db.update(agentOutbox).set({ status: 'sent', step: 'send', sentAt: ago(8), tgMessageId: 2n }).where(eq(agentOutbox.id, row!));
  await said(PEER, 2n, 'out', body, 8);
  await said(PEER, 3n, 'in', 'Jami 40 kg bo‘ladi, Yiwudan', 7);

  // An ordinary answer between the customer's two lines: two bursts, as ever.
  await said(PEER + 1n, 1n, 'in', 'Manzilingiz qayerda?', 6);
  await said(PEER + 1n, 2n, 'out', 'Omborimiz Toshkentda, Sergeli tumanida.', 5);
  await said(PEER + 1n, 3n, 'in', 'Ish vaqti qanaqa?', 4);

  const { stdout } = await promisify(execFile)(
    process.execPath,
    // Two days, or a run at midnight would count half of it.
    ['--import', 'tsx', 'scripts/agent-census.ts', '--user', ownerId, '--days', '2'],
    { cwd: process.cwd(), env: process.env, timeout: 18_000 },
  );
  expect(stdout).toContain('total: 3 bursts, 3 worth a draft');
});
