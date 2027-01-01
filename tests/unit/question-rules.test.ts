import { describe, expect, it } from 'vitest';
import { askerOf, daysLate, owedOn, shareOut, turnOf, unasked, vedToday, type Answers, type WorkFacts } from '@/modules/wms/receipts/question-rules';

/** Whose turn a prixod is (0180, docs/PRIXOD-TARTIBI.md) — the owner's «sotuvchi 1 kun, keyin VED 1 kun». */
const none: Answers = { goods: null, customs: null, tax: null, special: null };
const all: Answers = { goods: 'Krossovka 200 juft', customs: 'ours', tax: 'no', special: [] };
const facts = (answers: Answers, more: Partial<Omit<WorkFacts, 'answers' | 'lots'>> = {}): WorkFacts => ({
  answers, returned: false, lots: 2, noTarkib: 2, noCode: 0, openPapers: 0, noInvoice: false, refundWaits: false, objection: false, ...more,
});

describe('the turn', () => {
  it('is the asker’s until all four are answered, then the VED’s, then nobody’s', () => {
    expect(unasked(facts(none))).toEqual(['goods', 'customs', 'tax', 'special']);
    expect(turnOf(facts({ ...all, tax: null }))).toBe('ask');
    expect(turnOf(facts(all))).toBe('ved');
    expect(turnOf(facts(all, { noTarkib: 0, noCode: 1 }))).toBe('ved');
    expect(turnOf(facts(all, { noTarkib: 0 }))).toBe('done');
  });
  it('comes back to the asker while the VED has returned it, whatever was answered', () => {
    expect(turnOf(facts(all, { returned: true, noTarkib: 0 }))).toBe('ask');
  });
  it('a tarkib on every lot answers «ichida nima bor»; on one of two it does not', () => {
    expect(unasked(facts({ ...all, goods: null }, { noTarkib: 0 }))).toEqual([]);
    expect(unasked(facts({ ...all, goods: null }, { noTarkib: 1 }))).toEqual(['goods']);
  });
});

describe('what is still owed before «Tayyor»', () => {
  const said = (more: Parameters<typeof facts>[1]) => owedOn(facts(all, { noTarkib: 0, ...more })).map((o) => `${o.owner}:${o.step}`);
  it('a missing paper, the client’s invoice and a refund without papers each hold it, each on its own person', () => {
    expect(said({})).toEqual([]);
    expect(said({ openPapers: 2 })).toEqual(['ved:papers']);
    expect(said({ openPapers: 1, noInvoice: true, refundWaits: true })).toEqual(['ved:papers', 'ask:invoice', 'logist:refund']);
    expect(turnOf(facts(all, { noTarkib: 0, refundWaits: true }))).toBe('logist');
  });
  it('the VED is not asked for a tarkib before the answers, and the refund does not wait for them', () => {
    expect(owedOn(facts({ ...all, special: null }, { openPapers: 1, refundWaits: true })).map((o) => o.owner)).toEqual(['ask', 'logist']);
  });
});

describe('the deadline is one Tashkent day', () => {
  it('Monday’s cargo is in time on Tuesday and one day late on Wednesday', () => {
    const monday = new Date('2027-01-04T04:00:00Z');
    expect(daysLate(monday, new Date('2027-01-04T18:00:00Z'))).toBe(0);
    expect(daysLate(monday, new Date('2027-01-05T18:59:00Z'))).toBe(0);
    // 19:00 UTC is midnight in Tashkent.
    expect(daysLate(monday, new Date('2027-01-05T19:01:00Z'))).toBe(1);
    expect(daysLate(monday, new Date('2027-01-08T04:00:00Z'))).toBe(3);
  });
});

describe('who asks', () => {
  it('the client’s seller; the malumotchi for nobody’s client and for one on an account that does not sell', () => {
    expect(askerOf({ managerId: 'a', managerSells: true })).toBe('a');
    expect(askerOf({ managerId: 'a', managerSells: false })).toBeNull();
    expect(askerOf({ managerId: null, managerSells: false })).toBeNull();
  });
});

describe('the VED of the day', () => {
  const team = ['v1', 'v2', 'v3'];
  it('is the client’s own, and one steady colleague while that one is away', () => {
    expect(vedToday('v1', 'client-7', team, new Set())).toBe('v1');
    const stand = vedToday('v1', 'client-7', team, new Set(['v1']));
    expect(['v2', 'v3']).toContain(stand);
    expect(vedToday('v1', 'client-7', ['v3', 'v2', 'v1'], new Set(['v1']))).toBe(stand);
  });
  it('shares an absent VED’s clients between BOTH of the others', () => {
    const got = new Set(Array.from({ length: 40 }, (_, i) => vedToday('v1', `client-${i}`, team, new Set(['v1']))));
    expect([...got].sort()).toEqual(['v2', 'v3']);
  });
  it('somebody who left is covered like somebody away; everybody away leaves the tie', () => {
    expect(['v2', 'v3']).toContain(vedToday('gone', 'c', ['v2', 'v3'], new Set()));
    expect(vedToday('v1', 'c', team, new Set(team))).toBe('v1');
    expect(vedToday(null, 'c', team, new Set())).toBeNull();
  });
});

describe('sharing clients out', () => {
  it('equals the PRIXODS, not the client count', () => {
    const clients = [{ id: 'big', prixods: 30 }, { id: 'a', prixods: 10 }, { id: 'b', prixods: 10 }, { id: 'c', prixods: 10 }, { id: 'd', prixods: 0 }];
    const got = shareOut(clients, ['v1', 'v2']);
    const load = (id: string) => clients.filter((c) => got.get(c.id) === id).reduce((n, c) => n + c.prixods, 0);
    expect([load('v1'), load('v2')]).toEqual([30, 30]);
    // The idle client goes where the fewer clients are.
    expect(got.get('d')).toBe(got.get('big'));
  });
  it('spreads the idle clients by number — not all of them onto whoever has the lighter prixods', () => {
    const got = shareOut([{ id: 'busy', prixods: 9 }, ...Array.from({ length: 19 }, (_, i) => ({ id: `idle-${i}`, prixods: 0 }))], ['v1', 'v2']);
    const mine = (id: string) => [...got.values()].filter((v) => v === id).length;
    expect([mine('v1'), mine('v2')]).toEqual([10, 10]);
  });
  it('counts what they already hold, and an empty team gets nothing', () => {
    expect(shareOut([{ id: 'x', prixods: 1 }], ['v1', 'v2'], new Map([['v1', { prixods: 9, clients: 1 }]])).get('x')).toBe('v2');
    expect(shareOut([{ id: 'x', prixods: 1 }], []).size).toBe(0);
  });
});
