import { NextResponse } from 'next/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import {
  canReadTg,
  conversationClient,
  conversationFor,
  tgViewerFor,
  threadClientFor,
} from '@/modules/wms/crm/conversations';
import {
  conversationManagers,
  pendingFor,
  sendContextFor,
} from '@/modules/wms/crm/outbox';
import { replyDoorFor } from '@/modules/wms/crm/reply-door';
import { canQueue } from '@/modules/wms/crm/telegram-send';
import { templatesFor } from '@/modules/wms/crm/templates';
import { readingLinesFor } from '@/modules/wms/agent/reading-lines';
import { agentSentIds, cancellable, waitingAgentReplies } from '@/modules/wms/agent/web-thread';

/**
 * One client's thread for the dock, with the same honest reply verdict the
 * card composer shows: can this PERSON answer here, and if not — why.
 * The gate is the conversation gate (#296); the verdict repeats the checks
 * the send action re-asks, so the panel can never offer what the door would
 * refuse.
 */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  if (!canReadTg(actor)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const asked = new URL(request.url).searchParams.get('client') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(asked)) {
    return NextResponse.json({ error: 'bad_client' }, { status: 400 });
  }

  // The chat may live under a phone-SIBLING code: one person routinely holds
  // several GS codes on one number, and the import pinned the conversation to
  // whichever code the phone matched (round 32). The card's own panel has
  // resolved that since #407; the dock never did, so the same card showed the
  // conversation in one place and «no chat» in the other, and a manager could
  // read a thread in the panel that the dock refused to let them answer.
  // One resolver, both doors.
  const viewer = tgViewerFor(actor);
  const clientId = (await threadClientFor(asked, viewer)) ?? asked;

  const [client, messages, door, managers, pending] = await Promise.all([
    conversationClient(clientId),
    conversationFor(clientId, viewer, 80),
    replyDoorFor(clientId, actor.id),
    conversationManagers(clientId),
    // Replies that have not left yet. The dock showed none, so pressing send
    // made the words disappear — nothing in the thread, nothing waiting, and
    // the message only reappeared when the listener's echo landed (owner,
    // 2026-08-07). Scoped by the same viewer as the thread itself.
    pendingFor(clientId, viewer),
  ]);
  if (!client) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  // The card composer's own rule: the AI's number only under its own conversation, never blind.
  const account = door?.seat && !viewer.all ? null : door;
  // The AI sotuvchi's marks, the page's own two statements (0138).
  const [agentSent, agentWaiting, readings] = await Promise.all([
    agentSentIds(messages),
    waitingAgentReplies({ clientId }, viewer),
    readingLinesFor(messages),
  ]);

  let reason: string | null = null;
  // When a send-path wait Telegram ordered ends — the guard row's, uncapped
  // (ban-2), so it can be hours: the drawer says the end, the card composer's
  // words exactly. Only beside the refusal it explains.
  let floodUntil: string | null = null;
  if (!account) {
    reason = managers.length === 0 ? 'no_chat' : 'not_your_conversation';
  } else {
    const context = await sendContextFor({
      clientId,
      managerUserId: account.managerUserId,
      peerId: account.peerId,
    });
    const verdict = canQueue('x', context);
    if (!verdict.ok) {
      reason = verdict.reason;
      if (verdict.reason === 'flood_wait') floodUntil = context.floodWaitUntil?.toISOString() ?? null;
    }
  }

  // Filled HERE, against the resolved client — the browser is never told a
  // customer's name in order to write a greeting, and the dock's composer
  // offers exactly what the card's composer offers.
  const templates = await templatesFor(actor.id, {
    name: client.name,
    code: client.clientCode,
  });

  return NextResponse.json({
    // The RESOLVED id, so the composer posts against the code that actually
    // holds the chat rather than the marker the card put on the page.
    client: { id: client.id, code: client.clientCode, name: client.name },
    templates,
    canReply: reason === null,
    // The number the drawer's box writes from: posted back as it was drawn, never chosen again at the press (L17).
    account: account?.managerUserId ?? null,
    fromSeat: account?.seat === true,
    reason,
    floodUntil,
    managers,
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      body: m.body,
      hasMedia: m.hasMedia,
      sentAt: m.sentAt.toISOString(),
      manager: m.manager,
      photos: m.photos,
      audios: m.audios,
      // The drawer draws the same bubbles as the page, so a document a client
      // sent must not turn back into a paperclip three quarters of the way
      // across the screen (2026-08-11).
      files: m.files,
      fwdFrom: m.fwdFrom,
      quoted: m.quoted,
      agent: agentSent.has(m.id),
      readings: readings.get(m.id),
    })),
    agentWaiting: agentWaiting.map((row) => ({
      id: row.id,
      body: row.body,
      nextStepAt: row.nextStepAt.toISOString(),
      promised: row.promised,
      // The cancel is its holder's alone — the action asks again.
      mayCancel: row.managerUserId === actor.id && cancellable(row),
    })),
    pending: pending.map((row) => ({
      id: row.id,
      body: row.body,
      status: row.status,
      queuedAt: row.queuedAt.toISOString(),
      attachmentId: row.attachmentId,
      lastError: row.lastError,
    })),
  });
}
