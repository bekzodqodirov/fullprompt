import { AGENT_LIMITS } from './limits';

/**
 * May the agent draft a reply in this chat now (spec §17.4)? Pure — the
 * worker gathers the facts, this decides, and each refusal is a word the
 * ledger keeps (`agent_runs.outcome = 'refused'`, `error = reason`).
 *
 * Every clause is a way the first design would have drafted something it
 * should not: a colleague's phone in the client book (leak-1), a customer's
 * own auto-replier (ban-4), a chat he is answering himself (fit-3), an
 * account Telegram has limited (ban-1), a listener that will never send
 * (regression-3), a session the old server may still hold (ban-9).
 */

export interface EligibilityFacts {
  now: Date;
  agentOn: boolean;
  sessionConfirmed: boolean;
  /** The listener's agent pump stamped recently — a ✅ would actually be sent. */
  listenerCurrent: boolean;
  accountPaused: boolean;
  /** A private one-to-one chat with a real user (not a bot, a group, a channel). */
  privateUser: boolean;
  /** The chat names a client or a lead. */
  hasOwner: boolean;
  ruleExcluded: boolean;
  /** The peer's phone is an active staff member's. */
  peerIsStaff: boolean;
  muted: boolean;
  /** His own message in this chat (phone or CRM) within the human pause, or 🙋 still in force. */
  humanActive: boolean;
  /** The anchor is still the newest live (not deleted) inbound in the chat. */
  anchorIsNewest: boolean;
  anchorSentAt: Date;
  /**
   * How old the anchor may be for THIS run (SPEC-P2-v2 K2, anchor-clock.ts) — REQUIRED: the inbound run's 24 hours,
   * a VED answer's week. An optional one would fail open on exactly the run the week was given to.
   */
  anchorMaxAgeMs: number;
  anchorAutoSent: boolean;
  /** Our newest out message's time, for the echo window — a holding line included (last-out `lastOutAny`). */
  lastOutAt: Date | null;
  /**
   * When the reply that line ended BEGAN — its first message's time (outbox-parts `turnBeganAt`); null when no reply of
   * ours sent it, and then the line stands for itself.
   */
  lastTurnAt: Date | null;
  /**
   * The newest moment the listener saw the customer typing (`agent_conversations.peer_typing_at`) — REQUIRED, like
   * every fact a refusal is lifted by: a stamp at or after our last reply began means a PERSON was typing under it, and a
   * line of his seconds later is his answer, never our own message echoed back (J8's principle — a robot never types).
   * Began, not ended (review of the fixes, SEND-6): a reply's messages leave ten or twenty seconds apart, so who answers
   * the first of them types before the last one lands — and his «5 kub, 800 kg» was dropped in silence.
   */
  peerTypingAt: Date | null;
  /**
   * The chat is a robot answering our robot (stage 1a P2, loop.ts): the anchor's words a third time in the window, or
   * fast answers to three of our sends — the facts of `loopVerdict`, asked of the line this run answers. It replaced
   * `repeat` (the anchor equal to one of the previous three lines), which stopped a customer's FIRST «Salom?».
   */
  loop: boolean;
}

export type Ineligible =
  | 'agent_off'
  | 'session_not_confirmed'
  | 'listener_behind'
  | 'account_paused'
  | 'not_private_user'
  | 'no_owner'
  | 'excluded'
  | 'staff_peer'
  | 'muted'
  | 'human_active'
  | 'not_newest'
  | 'too_old'
  | 'auto_sent'
  | 'echo'
  // No longer said by `eligibleForRun` (stage 1a P2): `loop` took its place. Kept so a stored `agent_runs.error` of
  // 'repeat' still reads in his words (calc-loop `NO_DRAFT_WORDS`).
  | 'repeat'
  | 'loop';

export function eligibleForRun(f: EligibilityFacts): { ok: true } | { ok: false; reason: Ineligible } {
  const no = (reason: Ineligible) => ({ ok: false as const, reason });
  if (!f.agentOn) return no('agent_off');
  if (!f.sessionConfirmed) return no('session_not_confirmed');
  if (!f.listenerCurrent) return no('listener_behind');
  if (f.accountPaused) return no('account_paused');
  if (!f.privateUser) return no('not_private_user');
  if (!f.hasOwner) return no('no_owner');
  if (f.ruleExcluded) return no('excluded');
  if (f.peerIsStaff) return no('staff_peer');
  if (f.muted) return no('muted');
  if (f.humanActive) return no('human_active');
  if (!f.anchorIsNewest) return no('not_newest');
  if (f.now.getTime() - f.anchorSentAt.getTime() > f.anchorMaxAgeMs) return no('too_old');
  if (f.anchorAutoSent) return no('auto_sent');
  // A line within seconds of ours is our own echo or a robot's — unless he was seen typing after ours (the merged-tree
  // seam review, finding 7): a quick «ha» or «5 kub» to our question is the commonest answer there is.
  const repliedAt = f.lastTurnAt ?? f.lastOutAt;
  const typedSince = repliedAt !== null && f.peerTypingAt !== null && f.peerTypingAt.getTime() >= repliedAt.getTime();
  if (f.lastOutAt && f.anchorSentAt.getTime() - f.lastOutAt.getTime() < AGENT_LIMITS.echoWindowMs &&
      f.anchorSentAt.getTime() >= f.lastOutAt.getTime() && !typedSince) {
    return no('echo');
  }
  if (f.loop) return no('loop');
  return { ok: true };
}
