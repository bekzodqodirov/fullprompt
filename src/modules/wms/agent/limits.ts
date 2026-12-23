import { DEFAULT_LIMITS } from '../crm/telegram-send';

/**
 * Every number the AI sotuvchi obeys, in one place (review ban-11).
 *
 * FUSES, NOT TELEGRAM THRESHOLDS. Telegram publishes no per-user message rate;
 * what it documents is that FLOOD_WAIT is mandatory, PEER_FLOOD and FROZEN_*
 * mean the account is already limited, and spam REPORTS drive limits. So each
 * number below is where a person answering customers cannot reach but a bug —
 * a loop, a re-queue, an auto-replier talking to our AI — would, and its whole
 * purpose is to make such a fault cost his account nothing.
 *
 * Every send cap is at or below the human queue's own (`DEFAULT_LIMITS`), and
 * `tests/unit/agent-limits.test.ts` says so: the agent may never be the reason
 * the account hits a ceiling the human bridge already respects. That holds for
 * the two he may edit too (0148, his «4 … o'zgartirish imkoni»): `perDay` and
 * `perHour` below are the DEFAULTS of `send-caps.ts`, whose stored numbers are
 * bounded by the same human queue (`SEND_CAP_BOUNDS`), and every reader takes
 * the effective one from there.
 *
 * Whose sends each queue counts (final review K5). The AGENT's two
 * account-wide fuses on Telegram's clock — `perHour` and the jittered gap
 * between two sends (`sendJitterMs`) — count its own rows AND the account's
 * sent CRM replies (`outbox-store.ts` chatFacts), so the machine yields to
 * the people: never a reply a second after a colleague's, never an hour the
 * people already filled. Its DAY — `perDay` and the ramp's ceiling — counts
 * its own sends only: that is his Q11 («the AI sends no more than I do»,
 * measured on his own sends, CRM ones included), and it is the very number
 * the ✅ door refuses on and the page prints (`today.ts` sendsToday). Counted
 * with the people, the door would accept a reply the step then held until the
 * day turned, where the approval's age or the night takes it. The hour and the
 * day are asked for ONE place, by a reply's first message (`send-step.ts`
 * `agentSendVerdict`): one that began finishes. Its per-chat
 * numbers (`perChatGapMs`, `perChatPerDay`) count its own voice only — a
 * person's reply after the anchor cancels the row outright. The HUMAN queue's
 * `DEFAULT_LIMITS` count tg_outbox rows only, exactly as they always have: a
 * person's reply is never held back because the machine spoke, and the
 * human path is not changed by the agent's existence.
 */
export const AGENT_LIMITS = {
  /**
   * The truck's minimum shipment (his §17.14: «eng kamida 1 kub yuk yokida 100kg dan boshlab»): cargo below
   * BOTH is not accepted, so no figure is quoted for it — the reply says the minimum instead. Avia has its own.
   */
  minShipment: { m3: 1, kg: 100 } as const,
  /**
   * Avia has its own minimum (his 2026-10-24 «avia uchun 1kg minimum»). Its days are NOT here any more: they are his
   * setting `agent_avia_days` (stage 1a P7, his 2 b «3-5 kun»), read by ONE reader (settings `aviaDays`) once per run.
   */
  avia: { minKg: 1 } as const,
  /**
   * The truck's days once the website's table has run out (spec SPEC-P1-v2 §1.6, ⭐ Q5 a — asked of him): the
   * snapshot's own 15-25 (site-estimate `SITE_TARIFF.truck.days`). Before its `validThrough` the website says
   * them; after it the truck's price comes from /admin/tarif, which knows no days, and without these every
   * «15-25 kun» in an estimate reply would have no source and block the card.
   */
  truckDays: [15, 25] as const,
  /** ≥ this long between two AI messages to one chat. */
  perChatGapMs: 20_000,
  /** A random gap between any two AI sends on the account, drawn from this range. */
  sendJitterMs: [10_000, 25_000] as const,
  perHour: 20,
  perDay: 80,
  /**
   * AI TURNS to one chat per Tashkent day (map P6). A turn of several messages (stage 1b P1, one row per part) counts
   * ONCE here — the fuse is about how often the machine answers one person, and a second part is the same answer —
   * while every message still counts in the account's hour and its day, which are about Telegram's view of the account.
   */
  perChatPerDay: 12,
  /** The offer's PDFs to one chat in a day (stage 4, P3): the price is in the words — a paper per re-quote is noise. */
  filesPerChatPerDay: 2,
  /**
   * HOLDING lines to one chat per Tashkent day (stage 1b P2, holding.ts): «…javobini shu yerga yozaman» is the same
   * bytes in every chat by construction — the opposite of what the same-text fuse (G10) exists for — so it is exempt
   * from that fuse and bounded here instead (§6.2, §10). One per case besides.
   */
  holdingPerChatPerDay: 3,
  /**
   * A later part of a turn is released this soon after the part before it was sent (stage 1b P1): parked rows go to
   * 'agent' at step 'typing' — the chat was read by the first part — and the account's own gap
   * (`sendJitterMs`) still stands between the two messages, so the second comes the way a person's second message
   * does: a few seconds of «typing…» after a pause, never in the same second.
   */
  partReleaseMs: [1_000, 2_000] as const,
  /** Inbound runs per chat per Tashkent day — one chatty customer cannot spend the day's budget (money-11). */
  runsPerChatPerDay: 12,
  /** The first days after the agent is first switched on: at most his own average daily sends (his Q11 ⭐). */
  rampDays: 14,
  /** The customer's newest message must be at most this old for a run AND for the send (§17.4, ban-3). */
  anchorMaxAgeMs: 24 * 60 * 60_000,
  /**
   * …and for a reply the OWNER's side started on a VED answer — his 💵, the machine's VED-answer reply — a week
   * (SPEC-P2-v2 K2, his §7 Q9 ⭐ a): the VED answers when it answers. Which clock a draft keeps is anchor-clock.ts's.
   */
  calcAnswerMaxAgeMs: 7 * 24 * 60 * 60_000,
  /** An approval older than this is not sent — the conversation has moved on (ban-3). */
  approvalMaxAgeMs: 6 * 60 * 60_000,
  /** Quiet after the newest inbound before a run (regression-13: no singletonKey; this + the stand-down). */
  debounceMs: 12_000,
  /** While the peer types, the run waits this much more, up to `typingWaitCapMs` (fit-9). */
  typingExtendMs: 8_000,
  typingWaitCapMs: 90_000,
  /** A greeting-only burst waits for the real question (fit-9). */
  greetingWaitMs: 60_000,
  /** An inbound this soon after our out row is a robot answering a robot (ban-4). */
  echoWindowMs: 5_000,
  /**
   * The chat loop detector (stage 1a §4.3, loop.ts) — what replaced «the same line again» (`repeat`) and «two machine
   * replies in a row» (`streak`). Every rule looks back `windowMs` from the line it judges. `sameInbound`: the anchor's
   * words this many times before it — the FIRST repeat is answered (an impatient customer), the second is a loop.
   * `fastMs` / `fastSends`: an answer this soon after one of our sends, to this many DISTINCT sends (J8). The 10 s is
   * measured on his own chats in the first live week (stated) — a person who reads and answers that fast three times
   * in half an hour is rare, an away-message does it every time. `ownSends`: the reply about to go may not be word for
   * word one of our last this-many sends — TURNS since stage 1b P1 (a reply sent as several messages is one, loop.ts
   * `LoopTurn`). `clockSlackMs`: our send is stamped on our clock after Telegram took it, an
   * answer by Telegram's whole second — an away-message that answers in the same second can read this much BEFORE
   * the send it answers.
   */
  loop: { windowMs: 30 * 60_000, sameInbound: 2, fastMs: 10_000, fastSends: 3, ownSends: 3, clockSlackMs: 2_000 } as const,
  /** Typing time = clamp(base + chars/charsPerSec, min, max) (ban-7 — folklore numbers, stated). */
  typingBaseMs: 2_000,
  typingCharsPerSec: 30,
  typingMinMs: 3_000,
  typingMaxMs: 12_000,
  /** SetTyping calls per message (each lasts ~6 s on Telegram's side). */
  typingCallsMax: 3,
  /**
   * How much of the chat's live head the verify and send steps read (ban-3). Enough to see the anchor itself
   * behind a couple of newer lines — which is how a deleted anchor is noticed (review S6) — and no more:
   * every GetHistory is a call on his account.
   */
  headMessages: 3,
  /** G4. */
  maxReplyChars: 700,
  /** G10: the same text fingerprint to more peers than this in 24 h blocks ✅ (ban-6). */
  fingerprintPeers: 3,
  /**
   * …unless the reply is at most this long and carries no figure, phone or link: then the repeat is a warning and
   * the ✅ stays (his «a», 2026-10-29 — the commonest greeting went to a fifth chat by noon).
   */
  sameTextWarnChars: 160,
  /** G10: a link in at most one AI message per chat per 7 days, and this many per day overall. */
  urlPerChatDays: 7,
  urlPerDay: 10,
  /**
   * Context (money-11): TWO windows over one read of the chat (his «30 ta emas 100 tagacha», 2026-11-10).
   * The MODEL reads the newest `historyMessages` under `historyTotalChars`, the older part as background.
   * Every RULE — the measures the tools take, the figures a reply may repeat, the road, rail and avia
   * guards, the checklist, the burst, the card — keeps counting the newest `contextMessages` under
   * `contextTotalChars`: the window the policy corpora were measured on (#1619). An old shipment's kilos
   * or an old «poyezd» is something the model understands, never a source and never a rule's input
   * (#1622). The recent window is always the history's tail — the same objects.
   */
  historyMessages: 100,
  historyTotalChars: 24_000,
  contextMessages: 30,
  contextMessageChars: 1_000,
  contextTotalChars: 8_000,
  /** Model loop. */
  maxToolRounds: 6,
  /** Two send-path floods in this window switch the agent off (ban-2). */
  floodRepeatWindowMs: 24 * 60 * 60_000,
  /** Two blocks within this many days of an AI message switch the agent off (map P13). */
  blockWindowDays: 7,
  /**
   * A pending draft lives as long as its anchor's reply window (fit-3) — the anchor clock's own two ages
   * (anchor-clock.ts `anchorMaxAgeMsSqlText`, SPEC-P2-v2 K2); this is the ordinary reply's.
   */
  draftTtlMs: 24 * 60 * 60_000,
  /** The listener's agent pump must have stamped within this, or ✅ is refused (regression-3). */
  pumpFreshMs: 2 * 60_000,
  /** The night: a ✅ is held to `nightReleaseAt` unless the customer wrote within `nightFreshMs` (his Q14 ⭐). */
  nightFromHour: 22,
  nightToHour: 8,
  nightReleaseAt: '08:30',
  nightFreshMs: 2 * 60 * 60_000,
  /**
   * A chat whose LEAD came from the client-finding agent (source `agent`, docs/AGENT-FEED.md §2) obeys that
   * agent's outreach playbook instead of the night: Telegram Monday-Saturday 10:00-17:00 Tashkent, never on
   * Sunday, Friday 12:00-14:00 avoided (clientScrapper docs/sotuv-playbook.md §2.2-§2.3; its §5.2 counts every
   * message outside 10:00-17:00 as a warning). No «wrote within two hours» exception: the prospect is somebody
   * the agent FOUND, and a reply he approves at 19:56 is a message at 19:56 (the merge review's probe).
   */
  agentLeadWindow: { days: [1, 2, 3, 4, 5, 6], fromHour: 10, toHour: 17, fridayBreak: [12, 14] } as const,
  /**
   * A reply past its read may finish into the night only this soon after its last step: the read pause and
   * the typing take seconds, so a longer gap means a wait (a flood, a restart) stood between them, and the
   * send is a new message at night (review S3's follow-up).
   */
  nightFinishMs: 2 * 60_000,
  /**
   * The send slot's memory of a restriction a send met, until the guard row is seen to hold the pause — and
   * no longer, should the pause never be written (a database that is not there).
   */
  slotRestrictedHoldMs: 2 * 60_000,
  /** How soon an agent row the send slot held is stepped again (its head is read anew). */
  slotRetryMs: 5_000,
} as const;

/** Compile-time anchor for the fence: the human queue's own numbers. */
export const HUMAN_LIMITS = DEFAULT_LIMITS;

/** Typing time for a reply of this many characters (ban-7). */
export function typingMs(chars: number): number {
  const raw = AGENT_LIMITS.typingBaseMs + (Math.max(0, chars) / AGENT_LIMITS.typingCharsPerSec) * 1000;
  return Math.round(Math.min(AGENT_LIMITS.typingMaxMs, Math.max(AGENT_LIMITS.typingMinMs, raw)));
}

/**
 * The day's AI send ceiling. For the first `rampDays` after the agent was
 * first switched on it is his own average daily sends from this account (the
 * human out rows of the 30 days before), never more than the day cap and never
 * less than one; after the ramp, the day cap. Computed, not typed (ban-11).
 *
 * `dayCap` is the EFFECTIVE day cap (`send-caps.ts readSendCaps`: his stored
 * number, else `AGENT_LIMITS.perDay`) — REQUIRED, so no caller can quietly use
 * the constant while the others use his number (spec §5.2: one number everywhere).
 *
 * `rampPerDay` is a chosen figure in place of the average, for a number that took over with no history of its own
 * (`account-ramp.ts`); null = the average. REQUIRED for the same reason.
 */
export function dailySendCeiling(input: {
  startedAt: Date | null;
  ownAverage: number;
  rampPerDay: number | null;
  now: Date;
  dayCap: number;
}): number {
  const { startedAt, ownAverage, rampPerDay, now, dayCap } = input;
  if (!startedAt) return 0;
  const days = (now.getTime() - startedAt.getTime()) / 86_400_000;
  if (days >= AGENT_LIMITS.rampDays) return dayCap;
  const own = rampPerDay ?? (Number.isFinite(ownAverage) ? Math.floor(ownAverage) : 0);
  return Math.max(1, Math.min(dayCap, own));
}

/** A jitter draw, injectable for tests. */
export function sendJitterMs(random: () => number = Math.random): number {
  const [lo, hi] = AGENT_LIMITS.sendJitterMs;
  return Math.round(lo + (hi - lo) * Math.min(1, Math.max(0, random())));
}

/** How soon a released later part takes its first step (`AGENT_LIMITS.partReleaseMs`), injectable for tests. */
export function partReleaseDelayMs(random: () => number = Math.random): number {
  const [lo, hi] = AGENT_LIMITS.partReleaseMs;
  return Math.round(lo + (hi - lo) * Math.min(1, Math.max(0, random())));
}

/**
 * How long 🙋 «Suhbat meniki» keeps the AI out of a chat (`human_until`,
 * decide `decideDraft` 'human'). One home for the press that writes it and
 * the words that promise it — the card's status line and the press's toast.
 */
export const HUMAN_TAKEOVER_HOURS = 24;

/**
 * One model round's output ceiling — what the model may WRITE before the API cuts it off, thinking included. The
 * call sends no thinking parameter, and the model then thinks adaptively by default: those tokens count inside
 * `max_tokens`. At 1 500 the ceiling was spent on thinking before `compose_reply` was written — on his server 4 of 10
 * runs of 2026-11-18 ended `max_tokens` and the customer got nothing. Billing is per token GENERATED, so a ceiling
 * costs nothing unused; the call stays non-streaming (with the client's own deadline set the SDK asks no
 * streaming-size question, and 16 000 is under its ten-minute estimate besides). `LOOP_WALL_MS` is a check at the
 * START of a round, as it always was: one round may still take the seam's 60-second deadline twice (the client's one
 * retry), so a run can outlive its wall. A per-round budget that cut this was taken back — it also cut the retry that
 * carries a transient 429/529, and made a second round finishing at 95 s a billed timeout. Every agent model call
 * passes THIS (a fence reads the sources).
 */
export const AGENT_MAX_TOKENS = 16_000;
