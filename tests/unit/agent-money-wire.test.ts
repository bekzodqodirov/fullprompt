import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRightKey } from '@/modules/wms/agent/right-list';
import { describe, expect, it } from 'vitest';

/**
 * The machine asks about money and never moves it (stage 6 §6.2): nothing under `agent/` grants a debt, records a
 * promise, asks for a release or posts / voids a client's money. Read off the source, comments stripped, because every
 * one of those functions would WORK if it were called.
 */

const DIR = join(process.cwd(), 'src/modules/wms/agent');
const code = (f: string) =>
  readFileSync(f, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
const files = readdirSync(DIR, { recursive: true })
  .map(String)
  .filter((f) => /\.tsx?$/.test(f));

const NEVER: [string, RegExp][] = [
  ['issue/approvals', /issue\/approvals/],
  ['recordPromise', /\brecordPromise\b/],
  ['requestIssueApproval', /\brequestIssueApproval\b/],
  ['a money writer', /\b(?:addTransaction|voidTransaction|writeTruckCharges|placePayment|moveCharge|addPartnerTx|matchClaim|rejectClaim)\s*\(/],
  ['an insert into the ledger', /insert\(\s*clientTransactions\s*\)|INSERT\s+INTO\s+client_transactions/i],
];

describe('the agent never touches money', () => {
  it('reads the whole folder', () => {
    expect(files.length).toBeGreaterThan(60);
    expect(files).toContain('concession.ts');
  });
  it.each(NEVER)('no file calls %s', (_n, re) => {
    expect(files.filter((f) => re.test(code(join(DIR, f))))).toEqual([]);
  });

  it('a discount is written by three files only: the ask, the press, and the lead becoming a deal', () => {
    const writes = /(?:insert|update|delete)\(\s*agentConcessions\s*\)|(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+agent_concessions/i;
    const inAgent = files.filter((f) => writes.test(code(join(DIR, f)))).sort();
    expect(inAgent).toEqual(['concession-press.ts', 'concession.ts', 'quotes.ts']);
  });

  it('a discount is GIVEN by a person’s press alone (his «chegirma bermasin AI men beraman»)', () => {
    const gives = files.filter((f) => /status:\s*'given'/.test(code(join(DIR, f)))).sort();
    expect(gives).toEqual(['concession-press.ts']);
    // No right to open: the key is locked, and nothing but the list of locks names it.
    expect(files.filter((f) => /give_discount/.test(code(join(DIR, f))))).toEqual(['right-list.ts']);
    expect(isRightKey('give_discount')).toBe(false);
  });
});
