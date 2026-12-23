'use server';

import { revalidatePath } from 'next/cache';
import { AuthError, authorize, getActor } from '@/modules/platform/rbac/authorize';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { requestMeta } from '@/modules/platform/auth/session';
import {
  cancelQueued,
  dismissFailed,
  OutboxError,
  queueReply,
  replyAccountFor,
} from './outbox';
import { mayWithdrawReply, replyDoorOn } from './reply-door';
import { excludeAndPurgeChat } from './chat-rules';
import { addActivity } from './service';
import { announceNote } from './internal-chat';
import { lentaAdmission, mayWriteThread } from './thread-door';
import { openCalcThreadOn } from './thread';

/**
 * A conversation is shown on FOUR surfaces, and a write must reach all of
 * them (2026-08-07, the owner's «ocheretda turibti» reported twice).
 *
 * Only `/suhbatlar/<id>` was ever revalidated, so a reply queued from a
 * client, deal or lead card left that card rendering the state from before
 * the press: the «navbatda» line appeared or lingered depending on when the
 * page had last been built, while the message itself had reached the client
 * within seconds. `path` is the screen the person is actually on — the
 * tasks actions' own pattern — because a lead card's id is the LEAD's, not
 * this client's, and no amount of guessing here can derive it.
 */
function revalidateChatSurfaces(clientId: string, path?: string | null): void {
  revalidatePath(`/suhbatlar/${clientId}`);
  revalidatePath('/suhbatlar', 'layout');
  revalidatePath(`/admin/clients/${clientId}`);
  // An app path and nothing else: this arrives from a browser, and a value
  // from a browser is a claim until it is checked.
  if (path && path.startsWith('/') && !path.startsWith('//')) revalidatePath(path);
}

/**
 * Queue a reply to a client — phase 4.
 *
 * The action does not send. It writes a row the listener picks up, because
 * exactly one process may hold a connection to a manager's Telegram and this
 * is not it.
 *
 * Two checks the screen also makes, repeated here because a screen is a view
 * and an action is a door:
 *  - the actor sends through their OWN account, or — the AI's pair alone — through
 *    the seat's, and only through the one the box was drawn for (`replyDoorOn`);
 *  - every rule in `telegram-send.ts` is re-applied inside `queueReply`,
 *    including the one that matters — never message somebody who has not
 *    written to us first.
 */
export interface ReplyState {
  ok?: boolean;
  error?: string;
  /**
   * The note saved, and an OPEN calculation on this card has a question
   * waiting (§3.5 c): an untagged lenta note never reaches the VED, so the box
   * says where to answer. Never a refusal.
   */
  hint?: 'calc_thread';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function sendReplyAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  let who;
  try {
    // Reading a conversation is `crm.leads` OR `clients.manage`; speaking in
    // one is the same gate as reading, because it is the sales job itself.
    who = await authorize('crm.leads');
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }

  const clientId = String(form.get('clientId') ?? '');
  const body = String(form.get('body') ?? '');
  // The photo the composer pre-uploaded, if any. queueReply verifies it is
  // the sender's own tg_outbox upload — the id alone proves nothing.
  const rawAttachment = String(form.get('attachmentId') ?? '');
  const attachmentId = /^[0-9a-f-]{36}$/i.test(rawAttachment) ? rawAttachment : null;
  // The message this answers (0072). Digits or nothing — it is Telegram's own
  // id off a data attribute, so it is a forged post like any other, and a
  // reply-to nobody can resolve is dropped rather than refused: the words
  // still have to reach the customer.
  const rawReply = String(form.get('replyToTgMessageId') ?? '');
  const replyToTgMessageId = /^[0-9]{1,18}$/.test(rawReply) ? BigInt(rawReply) : null;
  // Whose number the box was drawn for (judged L17). A value that is not an id is a forged post, never «my own».
  const postedAccount = String(form.get('account') ?? '');
  if (postedAccount && !UUID.test(postedAccount)) return { error: 'not_your_conversation' };
  const account = await replyDoorOn(clientId, who.id, postedAccount || null);
  if (!account) return { error: 'not_your_conversation' };

  const meta = await requestMeta();
  try {
    await queueReply(
      { clientId, managerUserId: account.managerUserId, body, attachmentId, replyToTgMessageId },
      { actorId: who.id, ...meta },
    );
  } catch (err) {
    if (err instanceof OutboxError) return { error: err.message };
    throw err;
  }
  revalidateChatSurfaces(clientId, String(form.get('path') ?? ''));
  return { ok: true };
}

export async function cancelReplyAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  let who;
  try {
    who = await authorize('crm.leads');
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  const id = String(form.get('id') ?? '');
  const clientId = String(form.get('clientId') ?? '');
  // Same ownership rule: you may withdraw what would have gone out under your
  // own name, not somebody else's.
  if (!UUID.test(id) || !UUID.test(clientId) || !(await mayWithdrawReply(id, clientId, who.id))) {
    return { error: 'not_your_conversation' };
  }

  const meta = await requestMeta();
  try {
    await cancelQueued(id, { actorId: who.id, ...meta });
  } catch (err) {
    if (err instanceof OutboxError) return { error: err.message };
    throw err;
  }
  revalidateChatSurfaces(clientId, String(form.get('path') ?? ''));
  return { ok: true };
}

/**
 * Take a failed reply off the thread (round 53).
 *
 * The owner watched three «401: SESSION_REVOKED» boxes sit at the top of a
 * conversation for a day with nothing able to remove them. A failed row is a
 * note to the manager that their words did not leave; once read, it is
 * clutter on the screen they answer customers from.
 *
 * Same ownership rule as withdrawing: only on a conversation you may speak in.
 */
export async function dismissFailedAction(
  _prev: ReplyState,
  form: FormData,
): Promise<ReplyState> {
  let who;
  try {
    who = await authorize('crm.leads');
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  const id = String(form.get('id') ?? '');
  const clientId = String(form.get('clientId') ?? '');
  if (!UUID.test(id) || !UUID.test(clientId) || !(await mayWithdrawReply(id, clientId, who.id))) {
    return { error: 'not_your_conversation' };
  }

  const meta = await requestMeta();
  try {
    await dismissFailed(id, { actorId: who.id, ...meta });
  } catch (err) {
    if (err instanceof OutboxError) return { error: err.message };
    throw err;
  }
  revalidateChatSurfaces(clientId, String(form.get('path') ?? ''));
  return { ok: true };
}

/**
 * "Stop taking this conversation" — the exclude half, from the chat itself.
 *
 * On the same account rule as replying: you may only decide about a
 * conversation that is in your OWN Telegram. Somebody else's chat is theirs
 * to keep or drop, and the message would have been stored under their name.
 * Since round 25 it also DELETES what was stored — the owner's expectation
 * of «qo'shma» is that the chat leaves the system, and the button's confirm
 * says exactly that before the press.
 */
export async function excludeChatAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  let who;
  try {
    who = await authorize('crm.leads');
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  const clientId = String(form.get('clientId') ?? '');
  const account = await replyAccountFor(clientId, who.id);
  if (!account) return { error: 'not_your_conversation' };

  const meta = await requestMeta();
  await excludeAndPurgeChat(
    { clientId, managerUserId: account.managerUserId, peerId: account.peerId },
    { actorId: who.id, ...meta },
  );
  // A purge removes the conversation from every surface at once.
  revalidateChatSurfaces(clientId, String(form.get('path') ?? ''));
  return { ok: true };
}

/**
 * An internal note on the client's timeline.
 *
 * Goes to `crm_activities`, which is where notes already live — the timeline
 * reads that table rather than inventing a second one, so a note left on the
 * old contact-history panel and one left here are the same note.
 */
export async function addFeedNoteAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  const who = await getActor();
  if (!who) return { error: 'forbidden' };
  const entityType = String(form.get('entityType') ?? 'client');
  const entityId = String(form.get('entityId') ?? '');
  const note = String(form.get('note') ?? '').trim();
  // Only the places a timeline lives. Anything else posted here is a forged
  // form, and the answer to a forged form is a refusal.
  if (entityType !== 'client' && entityType !== 'lead' && entityType !== 'deal') {
    return { error: 'forbidden' };
  }
  /**
   * ONE door (the owner's E answers, thread-door.ts): the thread's own —
   * `mayWriteThread` — which is the card's (a lead its owner or the whole
   * funnel, a deal and a client the lenta's gate) plus the VED's calc-card
   * arm on a LEAD or a DEAL that carries a calculation. It used to admit any
   * `crm.leads` holder on ANY posted lead id — never asking whether he may
   * open it — and posting once also subscribed him to every later note. The
   * action asks the door itself; the box drawing it is not a guard (#531).
   */
  if (!(await mayWriteThread(who, { kind: entityType, id: entityId }))) return { error: 'forbidden' };
  if (!note) return { error: 'empty' };
  // Set when the box uploaded files first: the note takes THAT id, so the
  // attachments pre-bound to it become the note's own (owner: "zametkaga
  // fayllar qo'shish").
  const rawActivityId = String(form.get('activityId') ?? '');
  // Text only for the calculator in v1 (review access-money-19): his box
  // draws no 📎, and a posted file id is a forged post, refused in words.
  // «Admitted only through the calc arm» is the lenta's own answer, never a
  // re-typed permission check.
  const calcCard: { entityType: 'lead' | 'deal'; entityId: string } | null =
    entityType === 'lead' || entityType === 'deal' ? { entityType, entityId } : null;
  const viaCalc = (await lentaAdmission(who, calcCard))?.viaCalc === true;
  if (viaCalc && rawActivityId) return { error: 'text_only' };
  const activityId = /^[0-9a-f-]{36}$/i.test(rawActivityId) ? rawActivityId : undefined;

  const row = await addActivity(
    { id: activityId, entityType, entityId, kind: 'note', note },
    { actorId: who.id, ...(await requestMeta()) },
  );
  // The Telegram half of the internal chat. After the save and never blocking
  // it: a note that saved but did not ping is a small failure, the reverse
  // would be a large one — and a failure is LOGGED, never swallowed whole.
  await announceNote({
    entityType,
    entityId,
    note,
    authorId: who.id,
    activityId: row.id,
    calcRequestId: null,
  }).catch((err: unknown) => logger.warn({ err, activityId: row.id }, '[thread] announce failed'));
  // The box's hint: the lead or deal the box sits on (`hintOn`, a hidden
  // field) has an open calculation with a question in it. A forged value only
  // changes a hint, and a database a release behind simply gives none.
  let hint: ReplyState['hint'];
  const [hintType, hintId] = String(form.get('hintOn') ?? '').split(':');
  if ((hintType === 'lead' || hintType === 'deal') && hintId && UUID.test(hintId)) {
    try {
      if (await openCalcThreadOn({ entityType: hintType, entityId: hintId })) hint = 'calc_thread';
    } catch (err) {
      if (!isServerBehind(err)) logger.warn({ err }, '[thread] lenta hint not read');
    }
  }
  revalidatePath(`/admin/clients/${entityId}`);
  revalidatePath(`/crm/leads/${entityId}`);
  revalidatePath(`/bitimlar/${entityId}`);
  revalidatePath('/bitimlar', 'layout');
  revalidatePath('/crm', 'layout');
  // The karta (`/hisoblash/<request>/karta`) — keyed by the request, which
  // this action does not hold, so the section.
  if (viaCalc) revalidatePath('/hisoblash', 'layout');
  return hint ? { ok: true, hint } : { ok: true };
}
