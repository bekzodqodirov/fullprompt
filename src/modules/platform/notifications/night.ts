import { quietHour } from '../telegram/send';

/**
 * Staff pushes that arrive WITHOUT A SOUND at night (0113).
 *
 * The advert lead is the first staff message that can land at any hour: a
 * form filled at 02:00 is a real enquiry and the seller should find it in
 * the morning, but not be woken by it. The message still goes — only the
 * buzz is dropped (`disable_notification`, the customers' night rule).
 *
 * Decided at SEND time, never at queue time: a row queued at 21:59 and held
 * by a 429 pause until 22:05 is a night send, and one queued at 07:58 and
 * sent at 08:01 is not (the design judge's finding 1).
 *
 * `payload.silent` is the queue-time half, for the one fact only the sender
 * knows: the same seller already had a lead pushed a moment ago, and a flood
 * from a public form must not become a phone that never stops ringing.
 *
 * The AI sotuvchi's cards are the second such stream (his first-set 6 ⭐a,
 * §16.7 «night-silent»): a Chinese supplier writes at 05:00 Beijing time, and
 * the draft, the stranger card, the calculation's answer and the notice that
 * nothing was drafted all wait for the morning — every one of them is held
 * for his ✅ anyway. Deliberately LOUD: `AgentForcedOff` (the machine stopped
 * itself), `TgAccountPaused` (Telegram limited the account) and
 * `AgentCapReached` (customers are going unanswered today) — alarms whose
 * silence costs the account, which is why they ring at any hour.
 */
export const NIGHT_SILENT_TYPES: ReadonlySet<string> = new Set([
  'InboundLeadArrived',
  'AgentDraft',
  'AgentStranger',
  'AgentCalcAnswered',
  'AgentNotice',
  // A client's ✅ / ❌ under their cargo (0144): customers press it whenever
  // the push reaches them, and nothing about a lot can be corrected at
  // midnight — the message is there in the morning, without the ring.
  'ClientLotDisputed',
  'ClientLotConfirmed',
  // Stage 1a (0151): his 4 a — «cards to colleagues wait for the morning». A big-cargo signal written at 02:00 is
  // read at 08:00 without having woken the colleague he designated; the evening sample's line is sent at 20:10, which
  // is before the quiet hours (22:00-08:00), so this only matters if it is ever sent late. Deliberately NOT here: `AgentLiveness` rings (customers are waiting in working hours — the
  // one alarm of 1a whose silence costs a customer), nor is `AgentAccountState` (stage 7: the number itself is limited or
  // gone, and only the person holding its phone can act), and `AgentMorning` is scheduled at 08:40 and never sent at night.
  'AgentSignal',
  'AgentSample',
  // Stage 1b (0159, STAGE-1B-1C.md §4.2, his 4 a): the AI's question to the supervisor. A customer writing at 03:00 is
  // answered, the holding line tells him the answer will come here, and the question waits for the morning without
  // waking anybody — and no clock runs at night (the climb to the deputy counts working minutes only).
  'AgentCase',
  // A letter written from another time zone (0179) is answered in the morning like the AI's other cards.
  'AgentMail',
  // «🧾 Tax refund» (0153, §J6): the sweep runs round the clock — a truck
  // loaded and gone before 08:00 must still be told — but a Kashgar scan at
  // 07:00 China time is 04:00 in Tashkent; the message waits there without
  // the ring.
  'TaxRefundTruck',
]);

export function sendsSilently(
  type: string,
  payload: Record<string, unknown>,
  now: Date,
): boolean {
  return payload.silent === true || (NIGHT_SILENT_TYPES.has(type) && quietHour(now));
}
