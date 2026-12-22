import { existsSync, globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * «umuman» includes Telegram (owner's Q19, 2026-09-25). A message that
 * carries the kassa, a profit or a tannarx picks its recipients from law 4's
 * grants — `finance.reports` / `finance.expenses` — or by name, and never
 * from a grant the VED holds: `finance.manage`, `finance.view`,
 * `costs.enter_batch`, `reports.all_warehouses`. Green the day it was
 * written (nothing sends to those lists), so this is the rule for the next
 * writer. An entry here needs a reason.
 */
const VED_GRANTS = ['finance.manage', 'finance.view', 'costs.enter_batch', 'reports.all_warehouses'];
/**
 * Nobody today. The one entry was `issue/approvals.ts` (0114) — the audience of
 * a debtor's permission request, rebuilt from the grants the decision asked —
 * and the module left with the request on 2026-12-22. Its successor, «narxsiz
 * yuk berildi», picks by law 4's own grant and needs no entry.
 */
const ALLOWED: Record<string, string> = {};

const stripComments = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('no Telegram audience is picked by a grant the VED holds', () => {
  it('src/ never asks usersWithPermission for one of them', () => {
    const offenders: string[] = [];
    const paths = globSync('src/**/*.{ts,tsx}');
    expect(paths.length, 'the walk found no source').toBeGreaterThan(500);
    for (const path of paths) {
      if (ALLOWED[path]) continue;
      const source = stripComments(readFileSync(path, 'utf8'));
      for (const grant of VED_GRANTS) {
        if (source.includes(`usersWithPermission('${grant}')`)) offenders.push(`${path}: ${grant}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('an entry of the list is a file that exists — a reason outliving its module is a hole', () => {
    for (const path of Object.keys(ALLOWED)) expect(existsSync(path), path).toBe(true);
  });

  it('«narxsiz yuk berildi» goes to people who read the company’s reports, whatever role was named first', () => {
    // His 2b names the ACCOUNTANT, by role; a role alone would send the
    // message to somebody whose reports he unticked.
    const service = stripComments(readFileSync('src/modules/wms/issue/service.ts', 'utf8'));
    const audience = service.slice(service.indexOf('export async function unpricedIssuedAudience'));
    expect(audience).toContain("usersWithPermission('finance.reports')");
    expect(audience).toContain("usersWithRoles(['accountant'])");
    expect(audience).toContain('accountants.filter((id) => id !== presserId && readers.includes(id))');
  });
});
