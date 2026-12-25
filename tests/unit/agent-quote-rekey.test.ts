import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * A won lead takes the prices the AI told on it to its deal (0164) — `calc-rekey.test.ts`'s sentence, one module over.
 * The set is DERIVED from the schema: an `agent_*` table that starts carrying the card pair turns this red the day it
 * is added, and a table that means something else by the pair is excused here with its reason.
 */
const strip = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const SCHEMA = readFileSync('src/modules/platform/db/schema/agent.ts', 'utf8');
const QUOTES = strip(readFileSync('src/modules/wms/agent/quotes.ts', 'utf8'));
const CRM = strip(readFileSync('src/modules/wms/crm/service.ts', 'utf8'));

function carriers(): { constName: string; table: string }[] {
  const out: { constName: string; table: string }[] = [];
  const decl = /export const (\w+) = pgTable\(\s*'(agent_\w+)'/g;
  let m: RegExpExecArray | null;
  while ((m = decl.exec(SCHEMA))) {
    const start = m.index + m[0].length;
    const next = SCHEMA.indexOf('\nexport const ', start);
    const body = SCHEMA.slice(start, next > 0 ? next : SCHEMA.length);
    if (body.includes("'entity_type'") && body.includes("'entity_id'")) out.push({ constName: m[1]!, table: m[2]! });
  }
  return out;
}

describe('winning a lead moves every agent row that names the card', () => {
  it('the schema carries the pair in the ledger of told prices', () => {
    expect(carriers().map((t) => t.table)).toEqual(['agent_quotes', 'agent_concessions']);
  });

  it('the re-key updates each of them, by its calculation and then the rest', () => {
    const at = QUOTES.indexOf('export async function rekeyLeadQuotesTx');
    expect(at).toBeGreaterThan(-1);
    const body = QUOTES.slice(at);
    for (const { constName } of carriers()) {
      expect(body.split(`.update(${constName})`).length - 1, constName).toBe(2);
    }
  });

  it('winLead calls it inside its transaction, on the same split as the calculations', () => {
    expect(CRM).toMatch(/rekeyLeadCalcJobsTx\(tx, id, routes\);\s*(?:if \(moneyOn\) await rekeyLeadConcessionsTx\(tx, id, routes, mainDealId\);\s*)if \(quotesOn\) await rekeyLeadQuotesTx\(tx, id, routes, mainDealId\);/);
  });
});
