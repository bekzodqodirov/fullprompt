import { readFileSync } from 'node:fs';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { agentQuotes } from '@/modules/platform/db/schema';

/**
 * Law 4 over the ledger of told prices: it holds what a customer was told and never what the VED computed, and the one
 * screen that draws it asks the offers' own question. A floor that slipped into a row would reach every seller.
 */
describe('the told prices carry no floor', () => {
  it('no column names a cost, a floor or a markup', () => {
    const names = Object.values(getTableColumns(agentQuotes)).map((c) => c.name);
    expect(names).toContain('told_usd');
    expect(names.filter((n) => /floor|cost|markup|customs|freight|total|discount|sealed/.test(n))).toEqual([]);
  });

  it('the card block asks who may read a client price BEFORE it reads one', () => {
    const src = readFileSync('src/components/ai-told-prices.tsx', 'utf8');
    const gate = src.indexOf("if (scope === 'none') return null;");
    expect(src).toContain('upsaleScopeFor(actor)');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(src.indexOf('quotesForCard(card)'));
  });
});
