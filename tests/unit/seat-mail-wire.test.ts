import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { SEAT_KEEPS, SEAT_READERS } from '@/modules/platform/notifications/seat-mail';
import { SPEAKERS_PER_SEAT } from '@/modules/wms/agent/speakers';

/**
 * The AI seat's post reaches its pair (1c P7). Both halves are about the NEXT writer: a file that inserts its own
 * notification rows and forgets the seat, and a new `Agent…` / `Calc…` type nobody decided on.
 */

const code = (path: string) =>
  readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
const files = execSync("grep -rlE 'notifications|Agent|Calc' src --include=*.ts --include=*.tsx", { encoding: 'utf8' })
  .trim()
  .split('\n');

/** Writers of rows that never name a client's seller, each with its reason. */
const ADDRESSED_BY_ROLE: Record<string, string> = {
  'src/modules/platform/jobs/backup.ts': 'the admins, about the server',
  'src/modules/platform/jobs/restore-test.ts': 'the admins, about the server',
  'src/modules/wms/calc/say-once.ts': 'claim rows of a calculation’s one machine message — types the seat keeps',
  'src/modules/wms/reports/owner-summary-jobs.ts': 'the super_admin role',
  'src/modules/wms/reports/daily-digest.ts': 'the report’s role holders, about the company',
};

/** Calculation news that is a person's to act on, so it reaches the pair (or never names the seat at all). */
const CALC_FOR_THE_PAIR = ['CalcRequested', 'CalcOverdue', 'CalcDictReview', 'CalcLinkAsk', 'CalcBelowFloor'];

describe('the seat’s post', () => {
  it('every writer of a notification row asks who reads for the seat, or says why it need not', () => {
    const writers = files.filter((path) => /\.insert\(\s*notifications\s*\)/.test(code(path)));
    expect(writers).toContain('src/modules/platform/notifications/staff.ts');
    expect(writers).toContain('src/modules/platform/notifications/service.ts');
    for (const path of writers) {
      const asks = /await readdress\(/.test(code(path));
      expect(asks || path in ADDRESSED_BY_ROLE, `${path} writes notification rows and never asks readdress()`).toBe(true);
    }
    for (const path of Object.keys(ADDRESSED_BY_ROLE)) expect(writers, `${path} is excused and writes nothing`).toContain(path);
  });

  it('every Agent… and Calc… type sent anywhere has been decided on', () => {
    const sent = new Set<string>();
    for (const path of files) {
      for (const [, type] of code(path).matchAll(/type:\s*'((?:Agent|Calc)[A-Z][A-Za-z]+)'/g)) sent.add(type!);
      for (const [, type] of code(path).matchAll(/_(?:TYPE|EVENT)\s*(?::[^=]+)?=\s*'((?:Agent|Calc)[A-Z][A-Za-z]+)'/g)) sent.add(type!);
    }
    expect(sent).toContain('CalcOverdue');
    expect(sent.size).toBeGreaterThan(12);
    for (const type of sent) {
      expect(SEAT_KEEPS.has(type) !== CALC_FOR_THE_PAIR.includes(type), `${type}: does the seat keep it or does its pair read it?`).toBe(true);
    }
  });

  it('the readers are the agent’s own pair', () => {
    expect(SEAT_READERS).toBe(SPEAKERS_PER_SEAT);
  });
});
