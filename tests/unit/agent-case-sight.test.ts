import { describe, expect, it } from 'vitest';
import { MASKED_SUM, caseTextFor, readsCaseMoney, type CaseRole } from '@/modules/wms/agent/case-sight';
import { MASKED_PRICE } from '@/modules/wms/agent/numbers';
import type { CardSight } from '@/modules/wms/agent/speakers';

/** Law 4 on a case (stage 3a §5.7): the VED — and a seller about somebody else's customer — reads no client price. */
const SIGHTS: CardSight[] = ['all', 'own', 'none'];
const ROLES: CaseRole[] = ['pair', 'seller', 'colleague'];
const CASE = {
  question: 'Mijoz 450 dollar deb eshitgan — sertifikat kerakmi?',
  lines: [
    { from: 'us' as const, text: 'Narxi 1 200 $ bo‘ladi' },
    { from: 'customer' as const, text: '450$ degandingiz, 120 kg' },
  ],
};
const said = (sight: CardSight, role: CaseRole) => {
  const t = caseTextFor(CASE, { sight }, role);
  return [t.question, ...t.lines.map((l) => l.text)].join('\n');
};

describe('what a case shows', () => {
  it('the customer’s figures: whoever reads client prices, and the seller about his own customer', () => {
    const reads = SIGHTS.flatMap((s) => ROLES.filter((r) => readsCaseMoney(s, r)).map((r) => `${s}/${r}`));
    expect(reads).toEqual(['all/pair', 'all/seller', 'all/colleague', 'own/seller']);
    for (const s of SIGHTS) for (const r of ROLES) expect(said(s, r).includes('450'), `${s}/${r}`).toBe(readsCaseMoney(s, r));
  });

  it('our own line — our price — is the pair’s with full sight and nobody else’s', () => {
    for (const s of SIGHTS) for (const r of ROLES) expect(said(s, r).includes('Narxi'), `${s}/${r}`).toBe(s === 'all' && r === 'pair');
  });

  it('only the money is masked: the weight and the question stand', () => {
    expect(said('none', 'colleague')).toContain('120 kg');
    expect(said('none', 'colleague')).toContain('sertifikat kerakmi?');
  });

  it('the mask sends nobody where he cannot go: «suhbatda» for the pair, a plain word for a colleague', () => {
    expect(said('none', 'pair')).toContain(MASKED_PRICE);
    expect(said('none', 'colleague')).toContain(MASKED_SUM);
    expect(said('none', 'colleague')).not.toContain(MASKED_PRICE);
  });

  it('a currency before or after, digits or words, in the customers’ languages', () => {
    for (const text of ['$450 dedingiz', '450 долларов', '450 доллар', '450 美元', 'to‘rt yuz dollar', '450 USD']) {
      const [line] = caseTextFor({ question: '', lines: [{ from: 'customer', text }] }, { sight: 'none' }, 'colleague').lines;
      expect(line!.text, text).toContain(MASKED_SUM);
      expect(line!.text, text).not.toMatch(/450|to‘rt yuz/u);
    }
  });
});
