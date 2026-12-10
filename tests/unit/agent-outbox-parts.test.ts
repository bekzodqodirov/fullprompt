import { describe, expect, it } from 'vitest';
import { afterPressOf } from '@/modules/wms/agent/auto-send';
import { AUTO_APPROVED_PREFIX, AUTO_SENT_PREFIX, AUTO_TAKEN_BACK_PREFIX, autoPressedPrefix, autoTakeBackable } from '@/modules/wms/agent/auto-card';
import { statesEstimate, type StoredEstimate } from '@/modules/wms/agent/auto-money';
import { markOf, markRecords, mergeMark, turnQuotedBy, turnWent } from '@/modules/wms/agent/after-sent';
import { heldPriceLine } from '@/modules/wms/agent/calc-loop';
import { AGENT_LIMITS, partReleaseDelayMs } from '@/modules/wms/agent/limits';
import { draftsOf, onePerDraft, parsePartKind, rowPerPart, turnMessages } from '@/modules/wms/agent/outbox-parts';
import { readToGiveBack, verdictOutcome } from '@/modules/wms/agent/send-step';
import { PART_KINDS, turnRowFields, turnSend, type PartKind, type TurnPart } from '@/modules/wms/agent/turn';
import { deliveryOf } from '@/modules/wms/agent/web-page';

/**
 * A reply in PARTS (stage 1b P1) — the pure rules every reader of a turn asks: the turn read as ONE send (`turnSend`,
 * `turnRowFields`), what the card, the panel and a press after the machine's ✅ say about it (`autoPressedPrefix`,
 * `deliveryOf`, `afterPressOf` — they must say the same thing about every status a turn can read), the badge a stopped
 * part gives back (first part only), the delay a released part waits, the rows and the messages an approval costs, and
 * what the after-sent job records of a turn of which only some parts went. The same rules against a real database —
 * the SQL twins, the chain, the nets — are `tests/integration/agent-parts.integration.test.ts`.
 */

type Row = { partNo: number; status: string; readDone: boolean };
const row = (partNo: number, status: string, readDone = false): Row => ({ partNo, status, readDone });

/** Every status a TURN can read — `turnSend` never answers `parked` (a parked head reads `agent`); null: no row. */
const TURN_STATUSES = ['agent', 'sending', 'sent', 'failed', 'cancelled', 'unknown', 'expired'] as const;

describe('turnSend — a turn’s rows read as one send', () => {
  it('no rows: nothing was approved', () => {
    expect(turnSend([])).toBeNull();
  });

  it('a turn of ONE row is that row, its status untouched — every draft before parts reads as it always did', () => {
    for (const status of TURN_STATUSES) {
      const only = row(1, status);
      expect(turnSend([only])).toEqual({ head: only, status, sent: status === 'sent' ? 1 : 0, of: 1, lastSent: status === 'sent' ? only : null });
    }
  });

  it('the head is the first part not yet sent, whatever order the rows came in', () => {
    const [a, b, c] = [row(1, 'sent'), row(2, 'sending'), row(3, 'parked')];
    const t = turnSend([c, a, b])!;
    expect(t.head).toBe(b);
    expect(t).toMatchObject({ status: 'sending', sent: 1, of: 3 });
    expect(t.lastSent).toBe(a);
  });

  it('a parked head reads `agent` — to every reader the turn is still on its way', () => {
    expect(turnSend([row(1, 'sent'), row(2, 'parked')])).toMatchObject({ status: 'agent', sent: 1, of: 2 });
    expect(turnSend([row(1, 'agent'), row(2, 'parked'), row(3, 'parked')])).toMatchObject({ status: 'agent', sent: 0, of: 3 });
  });

  it('every part sent: the head is the LAST part, and the turn is sent', () => {
    const parts = [row(1, 'sent'), row(2, 'sent'), row(3, 'sent')];
    const t = turnSend(parts)!;
    expect(t.head).toBe(parts[2]);
    expect(t).toMatchObject({ status: 'sent', sent: 3, of: 3 });
    expect(t.lastSent).toBe(parts[2]);
  });

  it('a turn that ended at a part that did not go reads that part’s ending; `lastSent` is the last that went', () => {
    const parts = [row(1, 'sent'), row(2, 'sent'), row(3, 'failed')];
    expect(turnSend(parts)).toMatchObject({ status: 'failed', sent: 2, of: 3 });
    expect(turnSend(parts)!.lastSent).toBe(parts[1]);
    expect(turnSend([row(1, 'sent'), row(2, 'cancelled'), row(3, 'cancelled')])).toMatchObject({ status: 'cancelled', sent: 1 });
    expect(turnSend([row(1, 'unknown'), row(2, 'cancelled')])).toMatchObject({ status: 'unknown', sent: 0, lastSent: null });
  });
});

describe('turnRowFields — what a turn adds to the one row the card and the page draw', () => {
  it('one row: its own readDone, «0 of 1» or «1 of 1»', () => {
    expect(turnRowFields(turnSend([row(1, 'agent', false)])!)).toEqual({ status: 'agent', readDone: false, partsSent: 0, partsOf: 1 });
    expect(turnRowFields(turnSend([row(1, 'agent', true)])!)).toEqual({ status: 'agent', readDone: true, partsSent: 0, partsOf: 1 });
    expect(turnRowFields(turnSend([row(1, 'sent', true)])!)).toEqual({ status: 'sent', readDone: true, partsSent: 1, partsOf: 1 });
  });

  it('once any part went the turn is READ — a later part is never an unread reply to take back', () => {
    // A head the net left unread (a listener built before parts) is still read once part 1 went.
    const f = turnRowFields(turnSend([row(1, 'sent', true), row(2, 'agent', false), row(3, 'parked', false)])!);
    expect(f).toEqual({ status: 'agent', readDone: true, partsSent: 1, partsOf: 3 });
    expect(autoTakeBackable(f)).toBe(false);
    expect(afterPressOf(f)).toBe('sending');
  });

  it('nothing went and nothing read: the whole turn can still be taken back', () => {
    const f = turnRowFields(turnSend([row(1, 'agent', false), row(2, 'parked', false)])!);
    expect(f).toEqual({ status: 'agent', readDone: false, partsSent: 0, partsOf: 2 });
    expect(autoTakeBackable(f)).toBe(true);
    expect(afterPressOf(f)).toBe('pressed');
  });
});

describe('the card, the panel and the press after it say the same thing about a turn', () => {
  it('the card’s prefix by where the turn is', () => {
    expect(autoPressedPrefix('sent')).toBe(AUTO_SENT_PREFIX);
    for (const status of ['cancelled', 'expired', 'failed']) {
      expect(autoPressedPrefix(status)).toBe(AUTO_TAKEN_BACK_PREFIX);
      expect(autoPressedPrefix(status, 0)).toBe(AUTO_TAKEN_BACK_PREFIX);
      // A turn of which one message went has LEFT, whatever became of the rest.
      expect(autoPressedPrefix(status, 1)).toBe(AUTO_SENT_PREFIX);
    }
    // On its way — even with a part already sent — and Telegram's answer lost: as before parts.
    for (const status of [null, 'agent', 'sending', 'unknown']) {
      expect(autoPressedPrefix(status)).toBe(AUTO_APPROVED_PREFIX);
      expect(autoPressedPrefix(status, 1)).toBe(AUTO_APPROVED_PREFIX);
    }
  });

  it('the panel’s delivery by where the turn is', () => {
    expect(deliveryOf('sent')).toBe('sent');
    expect(deliveryOf('unknown')).toBe('unclear');
    for (const status of [null, 'agent', 'sending']) {
      expect(deliveryOf(status)).toBe('going');
      expect(deliveryOf(status, 2)).toBe('going');
    }
    for (const status of ['cancelled', 'expired', 'failed']) {
      expect(deliveryOf(status)).toBeNull();
      expect(deliveryOf(status, 1)).toBe('sent');
    }
  });

  it('…and they agree on every status a turn reads and every count of parts that went', () => {
    for (const status of [null, ...TURN_STATUSES]) {
      // partsSent 0 on a `sent` row is a reader that passes no count (one row, as before parts): it must agree too.
      for (const partsSent of [0, 1, 2]) {
        const delivery = deliveryOf(status, partsSent);
        const prefix = autoPressedPrefix(status, partsSent);
        const at = `${String(status)} with ${partsSent} sent`;
        expect(delivery === 'sent', at).toBe(prefix === AUTO_SENT_PREFIX);
        expect(delivery === null, at).toBe(prefix === AUTO_TAKEN_BACK_PREFIX);
        if (status === null) continue; // no outbox row: the press reads no reply at all
        for (const readDone of [false, true]) {
          const place = afterPressOf({ status, readDone, partsSent });
          const where = `${at}, read ${readDone}`;
          // Gone for the press ⟺ the customer has it, or Telegram may have it.
          expect(place === 'sent', where).toBe(delivery === 'sent' || delivery === 'unclear');
          expect(place === null, where).toBe(delivery === null);
        }
      }
    }
  });

  it('a press reads a turn’s fields as the panel does: a turn that ended part-way is gone, not «never left»', () => {
    expect(afterPressOf({ status: 'failed', readDone: true, partsSent: 1 })).toBe('sent');
    expect(afterPressOf({ status: 'cancelled', readDone: true, partsSent: 2 })).toBe('sent');
    expect(afterPressOf({ status: 'cancelled', readDone: true, partsSent: 0 })).toBeNull();
    // A row read before parts carries no count: it reads as it always did.
    expect(afterPressOf({ status: 'cancelled', readDone: true })).toBeNull();
    expect(afterPressOf(null)).toBeNull();
  });
});

describe('the badge a stopped part gives back — the first part’s alone', () => {
  it('readToGiveBack: read and the turn’s first part', () => {
    expect(readToGiveBack({ readDone: true, partNo: 1 })).toBe(true);
    expect(readToGiveBack({ readDone: false, partNo: 1 })).toBe(false);
    // A later part is released read because the part before it went: the customer has an answer from us.
    expect(readToGiveBack({ readDone: true, partNo: 2 })).toBe(false);
    expect(readToGiveBack({ readDone: true, partNo: 3 })).toBe(false);
  });

  it('verdictOutcome: a final refusal cancels and gives the badge back only for part 1; a wait re-schedules', () => {
    const until = new Date('2026-12-10T04:00:00Z');
    expect(verdictOutcome({ readDone: true, partNo: 1 }, { ok: true })).toBeNull();
    expect(verdictOutcome({ readDone: true, partNo: 1 }, { ok: false, final: true, reason: 'anchor_superseded' })).toEqual({
      kind: 'cancel',
      reason: 'anchor_superseded',
      markUnread: true,
    });
    expect(verdictOutcome({ readDone: true, partNo: 2 }, { ok: false, final: true, reason: 'anchor_superseded' })).toEqual({
      kind: 'cancel',
      reason: 'anchor_superseded',
      markUnread: false,
    });
    expect(verdictOutcome({ readDone: false, partNo: 1 }, { ok: false, final: true, reason: 'agent_off' })).toMatchObject({ markUnread: false });
    expect(verdictOutcome({ readDone: true, partNo: 2 }, { ok: false, final: false, reason: 'account_gap', until })).toEqual({
      kind: 'wait',
      nextStepAt: until,
      reason: 'account_gap',
    });
  });
});

describe('the delay a released part waits before its first step', () => {
  it('is AGENT_LIMITS.partReleaseMs: one to two seconds, the draw clamped', () => {
    expect(AGENT_LIMITS.partReleaseMs).toEqual([1_000, 2_000]);
    expect(partReleaseDelayMs(() => 0)).toBe(1_000);
    expect(partReleaseDelayMs(() => 0.5)).toBe(1_500);
    expect(partReleaseDelayMs(() => 1)).toBe(2_000);
    expect(partReleaseDelayMs(() => -3)).toBe(1_000);
    expect(partReleaseDelayMs(() => 7)).toBe(2_000);
    for (let i = 0; i < 200; i += 1) {
      const ms = partReleaseDelayMs();
      expect(ms).toBeGreaterThanOrEqual(1_000);
      expect(ms).toBeLessThanOrEqual(2_000);
    }
  });

  it('is shorter than the jitter between two replies — the parts of one answer come as one person types them', () => {
    expect(AGENT_LIMITS.partReleaseMs[1]).toBeLessThan(AGENT_LIMITS.sendJitterMs[0]);
  });
});

describe('the rows and the messages an approval costs', () => {
  const prose = (body: string): TurnPart => ({ kind: 'prose', body });
  const holding: TurnPart = { kind: 'holding', body: 'Hozir aniqlab beramiz.' };
  const block: TurnPart = { kind: 'block', body: 'Manzil: …', blockRef: { factId: 'f', md5: 'm' } };

  it('rowPerPart: one prose part is ONE row, written as every reply before 1b; anything else is a row per part', () => {
    expect(rowPerPart([prose('Salom')])).toBe(false);
    expect(rowPerPart([prose('Salom'), prose('Narx 420$')])).toBe(true);
    expect(rowPerPart([holding])).toBe(true);
    expect(rowPerPart([block])).toBe(true);
    expect(rowPerPart([prose('Salom'), holding])).toBe(true);
  });

  it('turnMessages: the rows the approval writes — one row a migration behind, whatever the parts', () => {
    expect(turnMessages([prose('a')], true)).toBe(1);
    expect(turnMessages([prose('a'), prose('b')], true)).toBe(2);
    expect(turnMessages([prose('a'), block, holding], true)).toBe(3);
    expect(turnMessages([holding], true)).toBe(1);
    expect(turnMessages([prose('a'), block, holding], false)).toBe(1);
    expect(turnMessages([prose('a')], false)).toBe(1);
  });

  it('draftsOf and onePerDraft: each draft once, first met first — a turn of three is ONE reply to the count', () => {
    const rows = [
      { draftId: 'b', id: 'b1' },
      { draftId: 'a', id: 'a1' },
      { draftId: 'b', id: 'b2' },
      { draftId: 'c', id: 'c1' },
      { draftId: 'a', id: 'a2' },
    ];
    expect(draftsOf(rows)).toEqual(['b', 'a', 'c']);
    expect(onePerDraft(rows)).toEqual([rows[0], rows[1], rows[3]]);
    expect(draftsOf([])).toEqual([]);
    expect(onePerDraft([])).toEqual([]);
  });

  it('parsePartKind: the closed list — a reserved kind (`file`, `first`) or anything else reads as prose', () => {
    for (const kind of PART_KINDS) expect(parsePartKind(kind)).toBe(kind);
    for (const other of ['file', 'first', 'PROSE', '', null, undefined, 3, {}]) expect(parsePartKind(other)).toBe('prose' satisfies PartKind);
  });
});

describe('what the after-sent job reads of a turn of which only some parts went', () => {
  const part = (partNo: number, partKind: string, status: string, body: string) => ({ partNo, partKind, status, body });

  it('turnWent: whole only when every part went; the prose that went, in part order — a holding line or a block is no answer', () => {
    expect(turnWent([])).toEqual({ whole: false, prose: [] });
    expect(
      turnWent([part(3, 'holding', 'sent', 'Aniqlab beramiz.'), part(1, 'prose', 'sent', 'Salom!'), part(2, 'prose', 'sent', 'Narx 420 $.')]),
    ).toEqual({ whole: true, prose: ['Salom!', 'Narx 420 $.'] });
    expect(turnWent([part(1, 'prose', 'sent', 'Salom!'), part(2, 'prose', 'cancelled', 'Narx 420 $.')])).toEqual({
      whole: false,
      prose: ['Salom!'],
    });
    expect(turnWent([part(1, 'block', 'sent', 'Manzil'), part(2, 'holding', 'sent', 'Aniqlab beramiz.')])).toEqual({ whole: true, prose: [] });
  });

  const estimate: StoredEstimate = { tool: 'yolkira_estimate', kg: 200, m3: 3, zone: 'cn', day: '2026-12-10', total: 420, rate: 140, unit: 'm3' };
  const mark = { requestId: 'r1', section: 'rastamojka', anchor: 'answer', anchorId: 'a1', rule: 'none', total: 1359 };
  const draft = (memory: Record<string, unknown>, over: Partial<{ kind: string; offerId: string | null; finalBody: string | null }> = {}) => ({
    kind: 'reply',
    offerId: null,
    finalBody: null,
    policy: { memory },
    ...over,
  });

  it('statesEstimate: a stored estimate’s total or rate, in dollars or bare — never its kilos or its cubes', () => {
    expect(statesEstimate('Narxi 420 $ bo‘ladi.', [estimate])).toBe(true);
    expect(statesEstimate('Har kubi 140 dollar.', [estimate])).toBe(true);
    expect(statesEstimate('Narxi 420 bo‘ladi.', [estimate])).toBe(true);
    // The same digits as the total and the rate, said as a weight and a volume: no price was stated.
    expect(statesEstimate('Yukingiz 420 kg, 140 kub ekan.', [estimate])).toBe(false);
    expect(statesEstimate('Narxi 421 $ bo‘ladi.', [estimate])).toBe(false);
    expect(statesEstimate('Narxi 420 $ bo‘ladi.', [])).toBe(false);
  });

  it('turnQuotedBy: the stored «quoted» while the whole turn went', () => {
    const went = { whole: true, prose: ['Salom!'] };
    expect(turnQuotedBy(draft({ estimates: [estimate] }), went)).toBe('estimate');
    expect(turnQuotedBy(draft({ calcPrices: [mark] }), went)).toBe('calc');
    expect(turnQuotedBy(draft({}), went)).toBeNull();
  });

  it('…and when a part ended unsent, the machine’s figure counts only where a part that WENT states it', () => {
    const cut = (...prose: string[]) => ({ whole: false, prose });
    expect(turnQuotedBy(draft({ estimates: [estimate] }), cut('Salom!', 'Narxi 420 $ bo‘ladi.'))).toBe('estimate');
    expect(turnQuotedBy(draft({ estimates: [estimate] }), cut('Salom!'))).toBeNull();
    expect(turnQuotedBy(draft({ estimates: [estimate] }), cut())).toBeNull();
    expect(turnQuotedBy(draft({ calcPrices: [mark] }), cut('Rastamojka narxi 1359 $ bo‘ladi.'))).toBe('calc');
    expect(turnQuotedBy(draft({ calcPrices: [mark] }), cut('VED javobi keldi.'))).toBeNull();
    // A stored figure that cannot be read back states nothing.
    expect(turnQuotedBy(draft({ calcPrices: [{ ...mark, total: '1359' }] }), cut('Rastamojka narxi 1359 $ bo‘ladi.'))).toBeNull();
  });

  it('…while his 💵 and a recorded offer stand as stored, and his own words quote nothing the machine priced', () => {
    const cut = { whole: false, prose: [] };
    expect(turnQuotedBy(draft({}, { kind: 'price' }), cut)).toBe('price');
    expect(turnQuotedBy(draft({}, { offerId: 'o1' }), cut)).toBe('offer');
    expect(turnQuotedBy(draft({ estimates: [estimate] }, { finalBody: 'Narxi 420 $ bo‘ladi.' }), { whole: true, prose: ['Narxi 420 $ bo‘ladi.'] })).toBeNull();
  });

  it('markOf: no mark, a mark written before parts (complete), a mark with parts — what is not its shape is dropped', () => {
    for (const none of [undefined, null, 0, '']) expect(markOf(none)).toBeUndefined();
    expect(markOf('x')).toEqual({ at: '', offer: [] });
    expect(markOf([1, 2])).toEqual({ at: '', offer: [] });
    expect(markOf({ at: '2026-12-10T05:00:00.000Z', offer: ['yozildi'] })).toEqual({ at: '2026-12-10T05:00:00.000Z', offer: ['yozildi'] });
    expect(markOf({ at: 't', offer: ['a', 1], stage: 'moved', parts: [1, 2.5, 'x', 3] })).toEqual({ at: 't', offer: ['a'], stage: 'moved', parts: [1, 3] });
  });

  it('markRecords: a mark before parts recorded everything; one with parts, its parts and whether the stage was decided', () => {
    expect(markRecords(undefined, 1)).toEqual({ part: false, stage: false });
    expect(markRecords({ at: 't', offer: [] }, 2)).toEqual({ part: true, stage: true });
    expect(markRecords({ at: 't', offer: [], parts: [1] }, 1)).toEqual({ part: true, stage: false });
    expect(markRecords({ at: 't', offer: [], parts: [1] }, 2)).toEqual({ part: false, stage: false });
    expect(markRecords({ at: 't', offer: [], parts: [1], stage: 'moved' }, 2)).toEqual({ part: false, stage: true });
  });

  it('mergeMark: parts added once and sorted, an offer line said once, the stage written by the first run that decided it', () => {
    const one = mergeMark(undefined, { at: 't1', part: 2, offer: ['o1'], stage: null });
    expect(one).toEqual({ at: 't1', offer: ['o1'], parts: [2] });
    expect('stage' in one).toBe(false);
    const two = mergeMark(one, { at: 't2', part: 1, offer: ['o1', 'o2'], stage: 'moved' });
    expect(two).toEqual({ at: 't1', offer: ['o1', 'o2'], stage: 'moved', parts: [1, 2] });
    const three = mergeMark(two, { at: 't3', part: 2, offer: [], stage: 'other' });
    expect(three).toEqual({ at: 't1', offer: ['o1', 'o2'], stage: 'moved', parts: [1, 2] });
    // A mark written before parts is complete: nothing is added to it.
    const old = { at: 't0', offer: ['o0'] };
    expect(mergeMark(old, { at: 't4', part: 2, offer: ['o9'], stage: 'moved' })).toBe(old);
  });
});

describe('the recalculation’s line for a price it stopped', () => {
  it('a reply none of which went keeps the words it always had', () => {
    expect(heldPriceLine({ body: 'Narxi 420 $.', ai: true, held: 1, of: 1 })).toBe(
      '\n⚠️ AI aytgan narx hali ketmagan edi — endi yuborilmaydi: «Narxi 420 $.». Yangi javob kelganda narx yana yoziladi.',
    );
    expect(heldPriceLine({ body: 'Narxi 420 $.', ai: false, held: 1, of: 1 })).toBe(
      '\n⚠️ Siz bergan narx hali ketmagan edi — endi yuborilmaydi: «Narxi 420 $.». Yangi javob kelganda narx bering.',
    );
    expect(heldPriceLine({ body: 'Salom. Narxi 420 $.', ai: true, held: 3, of: 3 })).toContain('hali ketmagan edi');
  });

  it('a turn stopped part-way says how much of it went, and that the price may be among it', () => {
    const ai = heldPriceLine({ body: 'Narxi 420 $.', ai: true, held: 2, of: 3 });
    expect(ai).toBe(
      '\n⚠️ AI aytgan narxli javobning 1/3 xabari ketgan edi — qolgani endi yuborilmaydi: «Narxi 420 $.». Narx ketgan xabarda bo\'lsa, mijozga aniqlab yozing. Yangi javob kelganda narx yana yoziladi.',
    );
    const his = heldPriceLine({ body: 'Narxi 420 $.', ai: false, held: 1, of: 3 });
    expect(his).toContain('Siz bergan narxli javobning 2/3 xabari ketgan edi');
    expect(his).toContain('Yangi javob kelganda narx bering.');
  });
});
