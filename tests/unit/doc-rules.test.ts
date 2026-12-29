import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { answered, type DepartQuestions } from '@/modules/wms/batches/depart-questions-shape';
import { linesOfAudit } from '@/modules/wms/batches/lenta-lines';
import { banNeedsPass, DOC_KIND_LIST, dirOf, docsByKind, docsForCode, isDocKind, truckDirections, type DocRule } from '@/modules/wms/docrules/rule';
import { docRuleSeedRows } from '@/modules/wms/docrules/seed-data';

const rule = (over: Partial<DocRule>): DocRule => ({
  id: Math.random().toString(36), kind: 'CERT', codeFrom: '8517130000', codeTo: '8517139999', partial: false, goods: null, condition: null,
  act: 'Q', actUrl: null, actNote: null, codeSource: 'act', validFrom: null, validTo: null, checked: false, ...over,
});
const day = '2026-12-29';
const said = (rules: DocRule[], code: string, on = day) => docsForCode(rules, code, on).needs.map((n) => `${n.kind}:${n.level}`);

describe('which papers a code asks for', () => {
  it('a whole rule is a need, a partial one a maybe, a prohibition a ban', () => {
    expect(said([rule({})], '8517130000')).toEqual(['CERT:need']);
    expect(said([rule({ partial: true })], '8517 13 000 0')).toEqual(['CERT:maybe']);
    expect(said([rule({ kind: 'BAN' })], '8517130000')).toEqual(['BAN:ban']);
  });
  it('a code shorter than the act\'s own asks only for some goods', () => {
    expect(said([rule({ codeFrom: '8517130001', codeTo: '8517130001' })], '851713')).toEqual(['CERT:maybe']);
  });
  it('an act not in force yet says so, an ended one is silent', () => {
    expect(said([rule({ validFrom: '2027-02-16' })], '8517130000')).toEqual(['CERT:later']);
    expect(said([rule({ validFrom: '2027-02-16' })], '8517130000', '2027-02-16')).toEqual(['CERT:need']);
    expect(said([rule({ validTo: '2026-12-31' })], '8517130000', '2026-12-31')).toEqual(['CERT:need']);
    expect(said([rule({ validTo: '2026-12-31' })], '8517130000', '2027-01-01')).toEqual([]);
  });
  it('a prohibition leads, even one about some of the goods', () => {
    expect(said([rule({}), rule({ kind: 'DRON', partial: true })], '8517130000')).toEqual(['DRON:maybe', 'CERT:need']);
  });
  it('names the neighbour\'s paper for a full code only, and never a Chinese one', () => {
    const other = rule({ codeFrom: '8517130001', codeTo: '8517130001' });
    expect(docsForCode([other], '8517130000', day)).toEqual({ needs: [], near: ['CERT'] });
    expect(docsForCode([{ ...other, kind: 'X_LIC' }], '8517130000', day).near).toEqual([]);
  });
  it('under four digits, or none, says nothing', () => {
    expect(said([rule({ codeFrom: '0000000000', codeTo: '9999999999' })], '85')).toEqual([]);
    expect(said([rule({ codeFrom: '0000000000', codeTo: '9999999999' })], '')).toEqual([]);
  });
  it('per kind: the goods of the list, only for the borders the truck crosses', () => {
    const docs = { '1': docsForCode([rule({}), rule({ kind: 'X_BATT' })], '8517130000', day) };
    const rows = [{ code: '1', name: 'A' }, { code: '1', name: 'B' }, { code: '2', name: 'C' }];
    expect(docsByKind(rows, docs).map((k) => [k.kind, k.codes[0]!.names])).toEqual([['X_BATT', ['A', 'B']], ['CERT', ['A', 'B']]]);
    expect(docsByKind(rows, docs, ['uz_import']).map((k) => k.kind)).toEqual(['CERT']);
  });
  it('which borders a truck crosses', () => {
    expect(truckDirections('CN', 'UZ')).toEqual(['cn_export', 'uz_import']);
    expect(truckDirections('CN', 'CN')).toEqual([]);
    expect(truckDirections('UZ', 'UZ')).toEqual([]);
    expect(truckDirections('CN', 'KZ')).toEqual(['cn_export']);
    expect(truckDirections('KZ', 'UZ')).toEqual(['uz_import']);
  });
});

describe('the seeded base', () => {
  const rows = docRuleSeedRows();
  it('every row fits the table, names a known kind of its own direction, and its act with a link', () => {
    expect(rows.length).toBeGreaterThan(5000);
    for (const r of rows) {
      expect(isDocKind(r.kind), r.seedKey).toBe(true);
      expect(dirOf(r.kind as 'CERT')).toBe(r.direction);
      expect(r.codeFrom).toMatch(/^\d{10}$/);
      expect(r.codeTo).toMatch(/^\d{10}$/);
      expect(r.codeFrom <= r.codeTo, r.seedKey).toBe(true);
      expect(r.act.length).toBeGreaterThan(3);
      expect(r.actUrl).toMatch(/^https?:\/\//);
      expect(['act', 'old', 'ours']).toContain(r.codeSource);
    }
    expect(new Set(rows.map((r) => r.seedKey)).size).toBe(rows.length);
  });
  it('answers for goods a person can check', () => {
    const rules = rows.map((r, i) => ({ ...r, id: String(i), checked: false }) as unknown as DocRule);
    expect(said(rules, '8517130000')).toEqual(expect.arrayContaining(['CERT:need', 'RADIO:need', 'X_BATT:maybe', 'ROHS:later']));
    expect(said(rules, '8806220000')).toContain('DRON:maybe');
    expect(said(rules, '2404120000')).toEqual(expect.arrayContaining(['BAN:maybe', 'X_CIG:need']));
    expect(said(rules, '3604100000')).toEqual(expect.arrayContaining(['X_FIRE:need']));
    expect(said(rules, '7208510000')).toContain('X_LIC:maybe');
    expect(said(rules, '3102210000')).toContain('X_INSP:need');
    // The lift leaves list 43 on 1 January 2027.
    expect(said(rules, '8428102001')).toContain('CERT:need');
    expect(said(rules, '8428102001', '2027-01-01')).not.toContain('CERT:need');
    expect(said(rules, '6403999000')).toEqual([]);
  });
});

describe('the words', () => {
  for (const locale of ['uz', 'ru', 'zh-CN', 'en']) {
    it(`${locale}: every kind has a name and says what to do`, () => {
      const words = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).docRules;
      for (const kind of DOC_KIND_LIST) {
        expect(words.kinds[kind], kind).toBeTruthy();
        expect(words.how[kind], kind).toBeTruthy();
      }
    });
  }
});

describe('the answer at «Jo‘natish»', () => {
  const questions: DepartQuestions = {
    key: 'k', invoices: [], taxRefund: null, docs: { key: 'd', items: [{ kind: 'IKR', level: 'need', codes: ['0601100000'] }], ban: false },
  };
  const post = { key: 'k', invoices: {}, taxRefund: null };
  it('is yes, or no with a reason', () => {
    expect(answered(questions, post)).toBeNull();
    expect(answered(questions, { ...post, docs: false, docsNote: ' x ' })).toBeNull();
    expect(answered(questions, { ...post, docs: false, docsNote: 'mijoz o‘zi oladi' })?.docs).toEqual({ given: false, kinds: ['IKR'], note: 'mijoz o‘zi oladi' });
    expect(answered(questions, { ...post, docs: true })?.docs).toEqual({ given: true, kinds: ['IKR'], note: null });
  });
  it('over prohibited goods even «yes» says why', () => {
    const ban = { ...questions, docs: { ...questions.docs!, ban: true } };
    expect(answered(ban, { ...post, docs: true })).toBeNull();
    expect(answered(ban, { ...post, docs: true, docsNote: 'ruxsati bor' })?.docs?.note).toBe('ruxsati bor');
  });
  it('a prohibition needs a pass, except «not these goods» under a mixed code', () => {
    expect(banNeedsPass('BAN', 'ban', 'not_needed')).toBe(true);
    expect(banNeedsPass('BAN', 'maybe', 'ready')).toBe(true);
    expect(banNeedsPass('BAN', 'maybe', 'not_needed')).toBe(false);
    expect(banNeedsPass('IKR', 'need', 'ready')).toBe(false);
  });
  it('stands in the «Lenta» with its reason, as do the ticks and a send over open papers', () => {
    const row = (id: string, action: string, after: Record<string, unknown>) => ({ id, actorId: 'u', actorName: 'U', action, before: null, after, createdAt: new Date(Number(id)) });
    const lines = linesOfAudit([
      row('1', 'update', { docCheck: { kind: 'IKR', state: 'ready' } }),
      row('2', 'update', { docCheck: { kind: 'BAN', state: 'not_needed', note: 'boshqa tur' } }),
      row('3', 'update', { docCheck: { kind: 'BAN', state: null } }),
      row('4', 'update', { sentToAgent: true, frozenLots: 0, docsOpen: { kinds: ['CERT', 'TR'], reason: 'keyin' } }),
      row('5', 'status_change', { status: 'in_transit', boxCount: 3, departAnswers: { invoices: [], taxRefund: null, docs: { given: false, kinds: ['CERT'], note: 'keyin' } } }),
    ]).reverse();
    expect(lines.map((l) => [l.key, l.params.kinds, l.note])).toEqual([
      ['docReady', 'IKR', undefined], ['docNotNeeded', 'BAN', 'boshqa tur'], ['docOff', 'BAN', undefined],
      ['sentToAgent', undefined, undefined], ['docsOpenSent', 'CERT,TR', 'keyin'],
      ['departed', undefined, undefined], ['departDocsNo', 'CERT', 'keyin'],
    ]);
  });
});
