import { eq } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { clients } from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { tgViewerFor } from '@/modules/wms/crm/conversations';
import { templatesFor } from '@/modules/wms/crm/templates';
import { conversationManagers, sendContextFor } from '@/modules/wms/crm/outbox';
import { replyDoorFor } from '@/modules/wms/crm/reply-door';
import { canQueue } from '@/modules/wms/crm/telegram-send';
import { agentSendAtLabel } from './agent-waiting-bubble';
import { TelegramReplyBox } from './telegram-reply-box';

/**
 * The compose box, wherever a conversation is shown.
 *
 * Owner: "crm kartochkalarda, bitim kartochkalarda va chatda sms jo'natish
 * ko'rinmayapti." It was on the «Suhbatlar» thread and nowhere else — my
 * omission. A person reading a client's chat on the client card wants to
 * answer it there, not navigate to another screen first.
 *
 * It carries its own checks rather than trusting whichever page renders it,
 * for the same reason the thread panel does (#299): a component that appears
 * on any card has to be safe on any card. Everything it asks is the same
 * thing the action re-asks, so the screen can never offer what the door would
 * refuse.
 *
 * When a reply CANNOT go, it says which — never a disabled box with no
 * explanation. "Why can't I type" is a question somebody answers by
 * restarting a server.
 */
export async function TelegramReply({
  clientId,
  /** Cards are cramped; the full thread has room for the reason in full. */
  compact = false,
}: {
  clientId: string | null;
  compact?: boolean;
}) {
  if (!clientId) return null;
  const actor = await getActor();
  if (!actor?.permissions.has('crm.leads') && !actor?.permissions.has('clients.manage')) {
    return null;
  }

  const t = await getTranslations('crm');
  const door = await replyDoorFor(clientId, actor.id);
  // The AI's number only under its own conversation: a person the thread is hidden from would be writing blind.
  const account = door?.seat && !tgViewerFor(actor).all ? null : door;

  // No conversation with ANYBODY is a different fact from "somebody else's
  // conversation", and the card was stating the second when the truth was
  // the first (owner: "crm kartalarda eng asosiysi telegram yo'q") — a line
  // about another manager, where the honest answer is "not linked yet, and
  // here is how it links".
  if (!account) {
    const managers = await conversationManagers(clientId);
    if (managers.length === 0) {
      return (
        <div className="shrink-0 text-center" data-testid="reply-blocked">
          <p className="text-xs font-semibold text-ink-700">💬 {t('replyNoChat')}</p>
          <p className="text-xs text-ink-500">{t('replyNoChatHint')}</p>
        </div>
      );
    }
    return (
      <p className="shrink-0 text-center text-xs text-ink-500" data-testid="reply-blocked">
        {t('replyNotYours')} · {managers.join(', ')}
      </p>
    );
  }

  const context = await sendContextFor({
    clientId,
    managerUserId: account.managerUserId,
    peerId: account.peerId,
  });
  // A single character, only to get past the empty check: this asks "could a
  // reply go at all", not "is this particular text allowed".
  const verdict = canQueue('x', context);
  // A send-path wait Telegram ordered is persisted UNCAPPED (the guard row,
  // ban-2) and can last hours: said with its end, never as «wait a minute».
  // One ending within the minute reads as the minute it is; one the box only
  // meets at the press (none stood at render) has no end to say.
  const floodWhen = context.floodWaitUntil ? agentSendAtLabel(context.floodWaitUntil) : null;
  const floodWords = !context.floodWaitUntil
    ? t('replyFloodWaitUnknown')
    : floodWhen
      ? t('replyFloodWait', { when: floodWhen })
      : t('replyRateLimited');

  const reasons: Record<string, string> = {
    sending_disabled: t('replyDisabled'),
    never_wrote_first: t('replyNeverWrote'),
    bridge_down: t('replyBridgeDown'),
    // Telegram limited the account (0138); the words name the bridge panel's «Tekshirdim» button.
    account_paused: t('replyAccountPaused'),
    rate_minute: t('replyRateLimited'),
    rate_day: t('replyRateLimited'),
    rate_chat: t('replyRateLimited'),
    flood_wait: floodWords,
    not_your_conversation: t('replyNotYours'),
    too_long: t('replyTooLong'),
    empty: t('replyEmpty'),
    no_actor: t('replyNotYours'),
    bad_attachment: t('replyBadPhoto'),
    photo_too_big: t('replyPhotoTooBig'),
  };

  if (!verdict.ok) {
    // On a card this is one quiet line; nobody needs a red box on a client
    // card because the company switch is off.
    return (
      <p className="shrink-0 text-center text-xs text-ink-500" data-testid="reply-blocked">
        {reasons[verdict.reason] ?? verdict.reason}
      </p>
    );
  }

  // Nothing but the box. «Stop taking this chat» used to sit right under it
  // (round 51, the owner: «oson bosilib ketmaydigan joyga olish kerak») —
  // a destructive action a thumb's width from «Send», on the strip of screen
  // a keyboard shoves about. It lives in the thread's ⋯ menu now.
  // Filled HERE, where the client is known: the browser never has to be told
  // a customer's name in order to offer a greeting.
  const client = await db.query.clients.findFirst({ where: eq(clients.id, clientId) });
  const templates = await templatesFor(actor.id, {
    name: client?.name,
    code: client?.clientCode,
  });

  return (
    <TelegramReplyBox
      clientId={clientId}
      account={account.managerUserId}
      compact={compact}
      templates={templates}
      labels={{
        placeholder: t('replyPlaceholder'),
        send: t('replySend'),
        sending: t('replySending'),
        attach: t('replyAttach'),
        // Said on the box itself: these words reach the customer from the AI's number, not the writer's.
        from: account.seat ? t('replyFromSeat') : null,
        templates: t('templates'),
        errors: reasons,
      }}
    />
  );
}
