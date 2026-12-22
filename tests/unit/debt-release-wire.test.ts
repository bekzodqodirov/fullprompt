import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Cargo that left ON DEBT, on the screens that read about it (#531 — a page
 * cannot be pressed from an integration test). Comments stripped first (#725).
 *
 * REWRITTEN with the counter's round (the owner, 2026-12-22, 1b: «belgi,
 * sabab, ruxsat so'rash YO'Q, xabar ham kelmasin»). What stood here of 0126 —
 * the tick and its reason on the counter's screen, the action and the route
 * that honoured it, the order of the service's refusals, «🔓 Qarzga yuk
 * berildi» and its audience, the reason on /approvals, the profile's switch —
 * was about controls that are gone. What stays is the RECORD: the register and
 * the lenta still print the reason an older release was given.
 */
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const read = (path: string) => strip(readFileSync(path, 'utf8'));
const between = (src: string, from: string, to: string) => {
  const start = src.indexOf(from);
  expect(start, from).toBeGreaterThanOrEqual(0);
  const end = src.indexOf(to, start + from.length);
  return src.slice(start, end === -1 ? undefined : end);
};

const REGISTER = 'src/app/(protected)/finance/qarzga-berilgan/page.tsx';

describe('the reason is shown where its readers are', () => {
  it('the register prints it under the money, wrapping', () => {
    const page = read(REGISTER);
    expect(page).toMatch(/whitespace-pre-wrap break-words text-xs" data-testid="release-note"/);
    expect(page).toContain("const sight = companyMoneySight(actor);");
  });

  it('the lenta prints it only from the money door’s field, wrapping', () => {
    const feed = read('src/components/client-feed.tsx');
    expect(feed).toMatch(/whitespace-pre-wrap break-words text-xs" data-testid="feed-debt-note"/);
  });
});

describe('a release nobody was asked about («taqiqsiz»)', () => {
  it('names who GAVE it and no approver — «— ruxsat berdi» would be a permission that never was', () => {
    const page = read(REGISTER);
    const names = between(page, "row.kind === 'free'", '.join(');
    expect(names).toMatch(/row\.kind === 'free'\s*\? null\s*: t\('releases\.allowedBy'/);
    expect(names).toContain("row.gaveByName && t('releases.gaveBy', { name: row.gaveByName })");
  });

  it('has its own choice in «kim» and its own line in the totals, never folded under «—»', () => {
    const page = read(REGISTER);
    expect(page).toContain('freeOnly: params.kim === FREE,');
    expect(page).toContain("<option value={FREE}>{t('releases.nobodyAsked')}</option>");
    expect(page).toMatch(/row\.free \? t\('releases\.nobodyAsked'\)/);
  });
});

describe('nothing is left of the switch and the message (his 1b: «xabar ham kelmasin»)', () => {
  it('the profile offers no «qarzga yuk berildi» box, and no code sends or re-posts one', () => {
    // The form is replace-all over MUTE_GROUPS (#171), so a leftover hidden
    // input would post a group that no longer exists.
    expect(read('src/app/(protected)/profile/page.tsx')).not.toMatch(/mute_debt|receivesDebtReleased/);
  });
});

describe('the message that is the only control left', () => {
  it('«narxsiz yuk berildi» is sent after the commit, never on a replay, and a failure leaves a log line', () => {
    // The ban on unpriced cargo is gone (2b); this one message is what asks
    // for that money. Swallowed in silence, nobody ever would (it was the same
    // rule for «qarzga berildi», 0126).
    const cargo = between(read('src/modules/wms/issue/service.ts'), 'export async function issueCargo', 'async function handOver');
    const told = cargo.indexOf('await notifyUnpricedIssued(');
    expect(told).toBeGreaterThan(cargo.indexOf('await db.transaction('));
    expect(told).toBeGreaterThan(cargo.indexOf("throw new IssueError('busy_retry')"));
    const tail = cargo.slice(cargo.lastIndexOf('if (', told), told + 400);
    expect(tail).toContain('if (!result.replay) {');
    expect(tail).toMatch(/\.catch\(\(err: unknown\) =>\s*logger\.error\([^;]*'\[unpriced-issued\] accountant not told'\)/);
    expect(cargo).not.toContain('.catch(() => {})');
  });
});
