import { describe, expect, it } from 'vitest';
import { rampOf } from '@/modules/wms/agent/account-ramp';
import { accountStateOf, accountStateText, numberGone, type AccountFacts } from '@/modules/wms/agent/account-state';
import { SEVERAL_SEATS_READY, switchRefusals, type ReserveHealth } from '@/modules/wms/agent/accounts';
import { dailySendCeiling } from '@/modules/wms/agent/limits';
import { srcFiles } from '../fixtures/source-shape';

/** The state of the AI's number, its ramp and what stands before a move to the reserve — the pure halves (stage 7). */

const at = (day: string) => new Date(`${day}T08:00:00Z`);
const facts = (over: Partial<AccountFacts> = {}): AccountFacts => ({
  signedOut: false,
  lastError: null,
  pausedAt: null,
  pausedKind: null,
  stated: null,
  ...over,
});

describe('the state of the number', () => {
  it('nothing wrong is «ok», whatever a person once typed', () => {
    expect(accountStateOf(facts())).toBe('ok');
    expect(accountStateOf(facts({ stated: { state: 'frozen', at: at('2026-05-01') } }))).toBe('ok');
  });

  it('a pause is a limitation unless Telegram said «frozen»', () => {
    expect(accountStateOf(facts({ pausedAt: at('2026-09-01'), pausedKind: 'peer_flood' }))).toBe('limited');
    expect(accountStateOf(facts({ pausedAt: at('2026-09-01'), pausedKind: 'frozen' }))).toBe('frozen');
  });

  it('a person’s word stands for the pause it was given in, never for a later one', () => {
    const paused = { pausedAt: at('2026-09-02'), pausedKind: 'restricted' as const };
    expect(accountStateOf(facts({ ...paused, stated: { state: 'frozen', at: at('2026-09-03') } }))).toBe('frozen');
    expect(accountStateOf(facts({ ...paused, stated: { state: 'frozen', at: at('2026-05-03') } }))).toBe('limited');
  });

  it('a dead session is «signed out», and «banned» only when Telegram or a person said the number is gone', () => {
    expect(accountStateOf(facts({ signedOut: true, lastError: 'SESSION_REVOKED' }))).toBe('signed_out');
    expect(accountStateOf(facts({ signedOut: true, lastError: '401: USER_DEACTIVATED_BAN (caused by X)' }))).toBe('banned');
    expect(accountStateOf(facts({ signedOut: true, stated: { state: 'banned', at: at('2026-09-03') } }))).toBe('banned');
    // «frozen» typed before the session died says nothing about the session.
    expect(accountStateOf(facts({ signedOut: true, stated: { state: 'frozen', at: at('2026-09-03') } }))).toBe('signed_out');
  });

  it('a customer who deleted his account is not our number closed', () => {
    expect(numberGone('400: INPUT_USER_DEACTIVATED')).toBe(false);
    expect(numberGone('PHONE_NUMBER_BANNED')).toBe(true);
    expect(numberGone(null)).toBe(false);
  });

  it('every message says what to do, and only a frozen one says «do not switch it back on»', () => {
    for (const s of ['limited', 'frozen', 'signed_out', 'banned'] as const) {
      expect(accountStateText(s).split('\n')).toHaveLength(2);
      expect(accountStateText(s).includes('qayta yoqmang')).toBe(s === 'frozen');
    }
  });
});

describe('the ramp of a number that takes over', () => {
  const began = at('2026-10-20');
  const moved = at('2026-12-01');
  const row = { rampStartedAt: moved, rampPerDay: 20 };

  it('without a row, or with no date on it, it is the agent’s own as before', () => {
    expect(rampOf(began, null)).toEqual({ startedAt: began, perDay: null });
    expect(rampOf(began, { rampStartedAt: null, rampPerDay: 20 })).toEqual({ startedAt: began, perDay: null });
  });

  it('an agent never switched on stays at zero, whatever the row says', () => {
    expect(rampOf(null, row)).toEqual({ startedAt: null, perDay: null });
  });

  it('counts its fourteen days from the move, at the figure a person chose', () => {
    const ramp = rampOf(began, row);
    const ceiling = (now: Date) =>
      dailySendCeiling({ startedAt: ramp.startedAt, ownAverage: 500, rampPerDay: ramp.perDay, now, dayCap: 80 });
    expect(ceiling(at('2026-12-02'))).toBe(20);
    expect(ceiling(at('2026-12-14'))).toBe(20);
    expect(ceiling(at('2026-12-15'))).toBe(80);
  });
});

describe('the move to the reserve is closed', () => {
  const well: ReserveHealth = { bridge: 'live', paused: false, workAccount: true, handle: 'gsr_zaxira' };

  it('until the AI knows there can be two numbers, whatever the reserve’s health', () => {
    expect(SEVERAL_SEATS_READY).toBe(false);
    expect(switchRefusals(well, false)).toEqual(['conversations_not_ready']);
    expect(switchRefusals(well, true)).toEqual([]);
  });

  it('every fault is named at once', () => {
    expect(switchRefusals(null, true)).toEqual(['no_reserve']);
    expect(switchRefusals({ bridge: 'quiet', paused: true, workAccount: false, handle: null }, true)).toEqual([
      'reserve_quiet',
      'reserve_paused',
      'reserve_not_work',
      'reserve_no_handle',
    ]);
    expect(switchRefusals({ ...well, bridge: 'signed_out' }, true)).toEqual(['reserve_signed_out']);
  });

  it('no caller in src passes the argument that opens it', () => {
    const calls = srcFiles().flatMap(({ path: file, text }) =>
      [...text.matchAll(/(?<!function )\bswitchToReserve\(([^)]*)\)/gu)].map((m) => ({
        file,
        args: m[1]!.split(',').map((a) => a.trim()),
      })),
    );
    expect(calls.length, 're-anchor: the action').toBeGreaterThan(0);
    for (const c of calls) expect(c.args, c.file).toEqual(['actor', 'ctx']);
  });
});
