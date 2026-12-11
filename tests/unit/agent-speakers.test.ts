import { describe, expect, it } from 'vitest';
import {
  cardSightOf,
  mayApprove,
  maySpeak,
  recipientsOf,
  seatSpeaksFor,
  speakersOf,
  type SeatFacts,
} from '../../src/modules/wms/agent/speakers';

// Stage 1b P3 «Rahbar va o'rinbosar» (docs/ai-toliq/qurish/STAGE-1B-1C.md §4.3, §5): who may press on an agent card
// and who is shown it. The pure core — the async readers only feed it the seat, the holder and the topic's own rows.

const SEAT = 'aaaaaaaa-0000-4000-8000-000000000001';
const PERSON = 'aaaaaaaa-0000-4000-8000-000000000002';
const BOSS = 'aaaaaaaa-0000-4000-8000-000000000003';
const DEPUTY = 'aaaaaaaa-0000-4000-8000-000000000004';
const THIRD = 'aaaaaaaa-0000-4000-8000-000000000005';
const STRANGER = 'aaaaaaaa-0000-4000-8000-000000000006';

const rows = (...ids: string[]) => ids.map((userId, i) => ({ userId, rank: i + 1 }));
const seatHolds = (r = rows(BOSS, DEPUTY)): SeatFacts => ({ seat: SEAT, holder: SEAT, rows: r });

describe('seatSpeaksFor — the pair speaks only for the seat, and only while the seat holds the agent', () => {
  it('the seat named, holding, and the card on the seat → yes', () => {
    expect(seatSpeaksFor(SEAT, { seat: SEAT, holder: SEAT })).toBe(true);
  });

  it('a person’s own account never — answer 15, whatever the designations hold', () => {
    expect(seatSpeaksFor(PERSON, { seat: SEAT, holder: SEAT })).toBe(false);
  });

  it('the seat named but the agent re-pointed to a person — the pair stops (fail closed)', () => {
    expect(seatSpeaksFor(SEAT, { seat: SEAT, holder: PERSON })).toBe(false);
  });

  it('no seat named — never', () => {
    expect(seatSpeaksFor(SEAT, { seat: null, holder: SEAT })).toBe(false);
    expect(seatSpeaksFor(PERSON, { seat: null, holder: PERSON })).toBe(false);
  });

  it('case is not identity: an upper-case id is the same person', () => {
    expect(seatSpeaksFor(SEAT.toUpperCase(), { seat: SEAT, holder: SEAT.toUpperCase() })).toBe(true);
  });
});

describe('speakersOf — rank 1 rahbar, rank 2 o‘rinbosar', () => {
  it('the seat with two rows: supervisor and deputy', () => {
    expect(speakersOf(SEAT, seatHolds())).toEqual({ account: SEAT, supervisor: BOSS, deputy: DEPUTY });
  });

  it('a third row answers nothing here', () => {
    expect(speakersOf(SEAT, seatHolds(rows(BOSS, DEPUTY, THIRD)))).toEqual({
      account: SEAT,
      supervisor: BOSS,
      deputy: DEPUTY,
    });
  });

  it('one row: a supervisor and no deputy', () => {
    expect(speakersOf(SEAT, seatHolds(rows(BOSS)))).toEqual({ account: SEAT, supervisor: BOSS, deputy: null });
  });

  it('the pair EMPTY — the holder alone, exactly today', () => {
    expect(speakersOf(SEAT, seatHolds([]))).toEqual({ account: SEAT, supervisor: null, deputy: null });
  });

  it('a leaver is not in the rows (canLogIn): the next live row takes rank 1', () => {
    // designatedRows skips the leaver at rank 1, so the rows begin at rank 2.
    expect(speakersOf(SEAT, seatHolds([{ userId: DEPUTY, rank: 2 }, { userId: THIRD, rank: 3 }]))).toEqual({
      account: SEAT,
      supervisor: DEPUTY,
      deputy: THIRD,
    });
  });

  it('a row naming the seat itself adds nothing — the next row is the supervisor', () => {
    expect(speakersOf(SEAT, seatHolds(rows(SEAT, BOSS, DEPUTY)))).toEqual({
      account: SEAT,
      supervisor: BOSS,
      deputy: DEPUTY,
    });
  });

  it('the same person twice is one person', () => {
    expect(speakersOf(SEAT, seatHolds(rows(BOSS, BOSS.toUpperCase(), DEPUTY)))).toEqual({
      account: SEAT,
      supervisor: BOSS,
      deputy: DEPUTY,
    });
  });

  it('a personal account ignores the rows entirely', () => {
    expect(speakersOf(PERSON, seatHolds())).toEqual({ account: PERSON, supervisor: null, deputy: null });
  });

  it('the seat no longer holding ignores the rows entirely', () => {
    expect(speakersOf(SEAT, { seat: SEAT, holder: PERSON, rows: rows(BOSS, DEPUTY) })).toEqual({
      account: SEAT,
      supervisor: null,
      deputy: null,
    });
  });
});

describe('maySpeak / mayApprove — the pair presses, only the supervisor approves knowledge', () => {
  const pair = speakersOf(SEAT, seatHolds());
  const personal = speakersOf(PERSON, seatHolds());

  it('the account itself always may — never narrower than today', () => {
    expect(maySpeak(SEAT, pair)).toBe(true);
    expect(mayApprove(SEAT, pair)).toBe(true);
    expect(maySpeak(PERSON, personal)).toBe(true);
    expect(mayApprove(PERSON, personal)).toBe(true);
  });

  it('the supervisor presses and approves knowledge', () => {
    expect(maySpeak(BOSS, pair)).toBe(true);
    expect(mayApprove(BOSS, pair)).toBe(true);
  });

  it('the deputy presses and NEVER approves knowledge', () => {
    expect(maySpeak(DEPUTY, pair)).toBe(true);
    expect(mayApprove(DEPUTY, pair)).toBe(false);
  });

  it('a third row, or anybody else, does neither', () => {
    for (const id of [THIRD, STRANGER]) {
      expect(maySpeak(id, speakersOf(SEAT, seatHolds(rows(BOSS, DEPUTY, THIRD))))).toBe(false);
      expect(mayApprove(id, pair)).toBe(false);
    }
  });

  it('on a personal account the designated pair is nobody', () => {
    expect(maySpeak(BOSS, personal)).toBe(false);
    expect(maySpeak(DEPUTY, personal)).toBe(false);
    expect(mayApprove(BOSS, personal)).toBe(false);
  });
});

describe('recipientsOf — who is shown the card', () => {
  it('a personal account: the holder, escalated or not', () => {
    const s = speakersOf(PERSON, seatHolds());
    expect(recipientsOf(s, false)).toEqual([PERSON]);
    expect(recipientsOf(s, true)).toEqual([PERSON]);
  });

  it('the seat with an empty pair: the seat itself, exactly today', () => {
    const s = speakersOf(SEAT, seatHolds([]));
    expect(recipientsOf(s, false)).toEqual([SEAT]);
    expect(recipientsOf(s, true)).toEqual([SEAT]);
  });

  it('the seat with a pair: the supervisor first, the deputy beside him once escalated — never the seat', () => {
    const s = speakersOf(SEAT, seatHolds());
    expect(recipientsOf(s, false)).toEqual([BOSS]);
    expect(recipientsOf(s, true)).toEqual([BOSS, DEPUTY]);
  });

  it('a pair without a deputy escalates to nobody new', () => {
    const s = speakersOf(SEAT, seatHolds(rows(BOSS)));
    expect(recipientsOf(s, true)).toEqual([BOSS]);
  });
});

describe('cardSightOf — law 4, the calc module’s own question', () => {
  const grants = (...codes: string[]) => new Set(codes);

  it('finance.reports reads everything', () => {
    expect(cardSightOf(grants('finance.reports'))).toBe('all');
    expect(cardSightOf(grants('finance.reports', 'ved.docs', 'crm.leads'))).toBe('all');
  });

  it('a seller (the deal-terms grant) reads client prices, never the VED figure', () => {
    expect(cardSightOf(grants('crm.leads'))).toBe('own');
  });

  it('the VED — ved.docs and finance.manage, no finance.reports — reads no client price', () => {
    expect(cardSightOf(grants('ved.docs', 'finance.manage'))).toBe('none');
  });

  it('nothing at all is the narrowest', () => {
    expect(cardSightOf(grants())).toBe('none');
  });
});
