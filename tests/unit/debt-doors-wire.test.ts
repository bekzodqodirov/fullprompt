import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MUTE_GROUPS, FOUNDERS } from '@/modules/platform/notifications/mutes';
import { WORKER_REGISTRATIONS } from '@/modules/platform/jobs/boss';

/**
 * The halves of qarz nazorati (0114) that call `authorize()`/`getActor()` or
 * live in a page, and so cannot be pressed from an integration test (#531 —
 * a service-level test of a form-fed path proves the service, not the
 * system). The services' own refusals are proven in
 * debt-control.integration.test.ts. Comments are stripped first, or a fence
 * matches the sentence explaining itself (#725).
 */
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const read = (path: string) => strip(readFileSync(path, 'utf8'));
const between = (src: string, from: string, to: string) => {
  const start = src.indexOf(from);
  expect(start, from).toBeGreaterThanOrEqual(0);
  const end = src.indexOf(to, start + from.length);
  return src.slice(start, end === -1 ? undefined : end);
};

/**
 * Cases that left with the counter's ban (the owner, 2026-12-22, 1b): the
 * tick's action and route, the web and the bot's decision, /approvals and the
 * dashboard's count of waiting requests. Who still asks `mayGrantDebt` — and
 * that nothing at the counter does — is `debt-release-fence.test.ts`.
 */
describe('every door asks the one predicate, with the person', () => {
  it('the deal card draws the «muddat» from mayGrantDebt and the action hands the actor over', () => {
    const page = read('src/app/(protected)/bitimlar/[id]/page.tsx');
    expect(page).toMatch(/\{mayGrantDebt\(actor, \{ salesManagerId: row\.clientSalesManagerId \}\) && \(\s*<Panel title=\{`⏳ \$\{t\('defer'\)\}`\}/);
    const action = between(read('src/app/(protected)/bitimlar/actions.ts'), 'export async function deferPaymentAction', '\n}');
    expect(action).toMatch(/ctx,\s*actor,\s*\),/);
  });

  it('the promise doors hold no permission check — the service asks mayPromise with the actor', () => {
    const actions = read('src/app/(protected)/finance/[clientId]/actions.ts');
    expect(actions).not.toContain('authorize(');
    expect(actions).toMatch(/recordPromise\([\s\S]*?\{ actorId: actor\.id, \.\.\.meta \},\s*actor,\s*\)/);
    expect(actions).toContain('await cancelPromise(input.promiseId, { actorId: actor.id, ...meta }, actor);');
    const page = read('src/app/(protected)/finance/[clientId]/page.tsx');
    expect(page).toContain('canPromise={await mayPromise(actor, client)}');
  });

  it('the register is the company-money readers’ and links an act only where the act opens', () => {
    const page = read('src/app/(protected)/finance/qarzga-berilgan/page.tsx');
    expect(page).toContain('const sight = companyMoneySight(actor);');
    expect(page).toContain("if (!sight) redirect('/');");
    expect(page).toContain('{mayReadHandoverAct(actor, row.warehouseId) && (');
  });

  it('a register row prints ITS part’s «qaytdi», so debt − qaytdi = qaytmagan on the line', () => {
    const row = between(read('src/app/(protected)/finance/qarzga-berilgan/page.tsx'), 'data-testid="release-money"', '</p>');
    // The handover's whole money since, beside ONE part of a two-part release,
    // read $600 · $500 · $500 (the reviewer). Only a figureless older row,
    // which has no share to print, falls back to it.
    expect(row).toContain("{row.returnedUsd !== null ? (");
    expect(row).toContain("t('releases.returned', { usd: usd(row.returnedUsd) })");
    expect(row.indexOf('row.paidSinceUsd')).toBeGreaterThan(row.indexOf(') : ('));
  });

  it('the lenta’s «went out on debt» mark is the register’s own rule (#513), for the ledger’s readers only', () => {
    const feed = read('src/modules/wms/crm/feed.ts');
    expect(feed).toContain("'debtOverride', ${opts.money ? wentOutOnDebtSql('h') : sql`false`}");
    expect(feed).not.toContain("'debtOverride', h.debt_ok");
    // The register's four branches each stand on the same rule; a branch is
    // an access path to an index, never a second reading of «on debt».
    const parts = between(read('src/modules/wms/debt/releases.ts'), 'export function releasePartsSql', '\n}');
    expect(parts.match(/AND \$\{debtGateOpenedSql\('h'\)\}/g)).toHaveLength(3);
    expect(parts).toContain("AND h.deferrals IS NOT NULL AND ${wentOutOnDebtSql('h')}");
  });

  // REWRITTEN with the counter's round (2026-12-22): the ban and the
  // permission's snapshot are gone, the FIGURE is not — what no «muddat»
  // excuses is stored on every handover, and the register «Qarzga berilgan
  // yuklar» lives on it.
  it('the handover’s record and the muddat’s own total are ONE function, read before the transaction', () => {
    const finance = between(read('src/modules/wms/finance/service.ts'), 'export async function deferredBalanceUsd', '\n}');
    expect(finance).toContain('return deferredTotal(await deferredDealsUsd(clientId));');
    const issue = read('src/modules/wms/issue/service.ts');
    // On the pool, before the transaction opens (#714) — both reads, for every code of the press.
    const before = between(issue, 'export async function issueCargo', 'await db.transaction(');
    expect(before).toContain('const [balance, deals] = await Promise.all([clientBalanceUsd(clientId), deferredDealsUsd(clientId)]);');
    expect(before).toContain('deferred: deferredTotal(deals)');
    expect(issue).toContain('const blocking = blockingDebtOf(owed.balance, owed.deferred);');
    expect(issue).toContain('blockingUsd: blocking.toFixed(2),');
    expect(issue).not.toMatch(/deals\.reduce\(/);
  });

  it('the broken-promise alarm can be muted, is a newcomer (never a founder), and has a sweep', () => {
    expect(MUTE_GROUPS.alerts).toContain('PaymentPromiseBroken');
    expect(FOUNDERS.alerts).not.toContain('PaymentPromiseBroken');
    expect(read('src/modules/wms/debt/promises.ts')).toContain("type: 'PaymentPromiseBroken',");
    expect(WORKER_REGISTRATIONS.map(([name]) => name)).toContain('debt-promises');
  });

  it('the sweep claims before it acts, through inArray and «still open»', () => {
    const sweep = between(read('src/modules/wms/debt/promises.ts'), 'export async function sweepPromises', 'async function writeAuditRows');
    expect(sweep).toMatch(/inArray\(\s*paymentPromises\.id,/);
    expect(sweep).toContain("eq(paymentPromises.status, 'open'),");
    expect(sweep.indexOf('.returning(')).toBeLessThan(sweep.indexOf('alertBroken(row)'));
  });
});
