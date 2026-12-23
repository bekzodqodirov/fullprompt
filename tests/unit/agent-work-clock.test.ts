import { describe, expect, it } from 'vitest';
import type { AgentWorkTime } from '@/modules/platform/settings/service';
import { AGENT_WORK_TIME_DEFAULT, formatWorkTime, workDaysRange, workHoursRange } from '@/modules/platform/settings/service';
import { addWorkMinutes, isWorkMoment, nextWorkMoment, workMinutesBetween } from '@/modules/wms/agent/work-clock';

/**
 * The AI seller's working clock (stage 1b, STAGE-1B-1C.md §3.4 / §4.3, his 11 ⭐ a): Monday-Saturday 09:00-19:00 in
 * Tashkent, a night and a Sunday never count. Literal Tashkent dates only — 2026-12-07 is a Monday, 2026-12-12 a
 * Saturday, 2026-12-13 a Sunday — and one slow, obviously-right oracle (a minute walk) for the long spans, so the
 * constant-time arithmetic is checked against something it shares nothing with.
 */

const T = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:00`);
const WT = AGENT_WORK_TIME_DEFAULT;

/** The oracle: count working minutes one minute at a time, asking only `isWorkMoment`. */
function walkedMinutes(from: Date, to: Date, wt: AgentWorkTime): number {
  let n = 0;
  for (let t = from.getTime(); t < to.getTime(); t += 60_000) if (isWorkMoment(new Date(t), wt)) n += 1;
  return n;
}

describe('the shipped week (his 11 a)', () => {
  it('is Monday-Saturday 09:00-19:00 — the defaults the settings screen shows', () => {
    expect(WT).toEqual({ hours: { startMin: 540, endMin: 1140 }, days: { from: 1, to: 6 } });
  });

  it('a window is half-open: 09:00 works, 19:00 does not', () => {
    expect(isWorkMoment(T('2026-12-07', '08:59'), WT)).toBe(false);
    expect(isWorkMoment(T('2026-12-07', '09:00'), WT)).toBe(true);
    expect(isWorkMoment(T('2026-12-07', '18:59'), WT)).toBe(true);
    expect(isWorkMoment(T('2026-12-07', '19:00'), WT)).toBe(false);
  });

  it('Saturday works, Sunday never does', () => {
    expect(isWorkMoment(T('2026-12-12', '10:00'), WT)).toBe(true);
    for (const hm of ['00:00', '09:00', '12:00', '18:59']) expect(isWorkMoment(T('2026-12-13', hm), WT), hm).toBe(false);
  });

  it('the day is Tashkent’s: 20:00 UTC on a Sunday is already Monday 01:00, and 04:00 UTC Monday is 09:00', () => {
    expect(isWorkMoment(new Date('2026-12-13T20:00:00Z'), WT)).toBe(false);
    expect(isWorkMoment(new Date('2026-12-14T04:00:00Z'), WT)).toBe(true);
    // 13:59 UTC on a Saturday is 18:59 Tashkent (working); 14:00 UTC is 19:00 (not).
    expect(isWorkMoment(new Date('2026-12-12T13:59:00Z'), WT)).toBe(true);
    expect(isWorkMoment(new Date('2026-12-12T14:00:00Z'), WT)).toBe(false);
  });
});

describe('the escalation’s arithmetic (STAGE-1B-1C.md §4.3: «18:50 → due 09:05 the next working day»)', () => {
  it('Monday 18:50 + 15 minutes is Tuesday 09:05 — the night does not count', () => {
    expect(addWorkMinutes(T('2026-12-07', '18:50'), 15, WT)).toEqual(T('2026-12-08', '09:05'));
    expect(workMinutesBetween(T('2026-12-07', '18:50'), T('2026-12-08', '09:05'), WT)).toBe(15);
  });

  it('Saturday 18:50 + 15 is Monday 09:05 — a Sunday card waits for Monday', () => {
    expect(addWorkMinutes(T('2026-12-12', '18:50'), 15, WT)).toEqual(T('2026-12-14', '09:05'));
    expect(workMinutesBetween(T('2026-12-12', '18:50'), T('2026-12-14', '09:05'), WT)).toBe(15);
  });

  it('exactly at closing belongs to the next morning, never 19:00 (a sweep at 19:00 would find nothing to act on)', () => {
    expect(addWorkMinutes(T('2026-12-07', '18:45'), 15, WT)).toEqual(T('2026-12-08', '09:00'));
    expect(isWorkMoment(addWorkMinutes(T('2026-12-07', '18:45'), 15, WT), WT)).toBe(true);
  });

  it('a question asked at night or on Sunday starts its clock at the next opening', () => {
    expect(addWorkMinutes(T('2026-12-07', '23:30'), 15, WT)).toEqual(T('2026-12-08', '09:15'));
    expect(addWorkMinutes(T('2026-12-13', '11:00'), 15, WT)).toEqual(T('2026-12-14', '09:15'));
    expect(workMinutesBetween(T('2026-12-13', '11:00'), T('2026-12-14', '09:14'), WT)).toBe(14);
  });

  it('inside one window it is plain addition', () => {
    expect(addWorkMinutes(T('2026-12-08', '10:00'), 15, WT)).toEqual(T('2026-12-08', '10:15'));
    expect(workMinutesBetween(T('2026-12-08', '10:00'), T('2026-12-08', '10:15'), WT)).toBe(15);
  });

  it('a night and a Sunday are zero', () => {
    expect(workMinutesBetween(T('2026-12-07', '19:00'), T('2026-12-08', '09:00'), WT)).toBe(0);
    expect(workMinutesBetween(T('2026-12-12', '19:00'), T('2026-12-14', '09:00'), WT)).toBe(0);
  });

  it('Saturday noon to Monday 09:30 is Saturday’s seven hours plus Monday’s half hour', () => {
    expect(workMinutesBetween(T('2026-12-12', '12:00'), T('2026-12-14', '09:30'), WT)).toBe(7 * 60 + 30);
  });

  it('nothing for a span that does not move forward', () => {
    expect(workMinutesBetween(T('2026-12-08', '10:00'), T('2026-12-08', '10:00'), WT)).toBe(0);
    expect(workMinutesBetween(T('2026-12-08', '11:00'), T('2026-12-08', '10:00'), WT)).toBe(0);
  });

  it('a second counts as a sixtieth of a minute', () => {
    expect(workMinutesBetween(new Date('2026-12-08T05:00:00Z'), new Date('2026-12-08T05:00:30Z'), WT)).toBe(0.5);
  });

  it('`workMinutesBetween(at, addWorkMinutes(at, m)) === m` from every quarter-hour of a whole week', () => {
    for (let t = T('2026-12-06', '00:00').getTime(); t < T('2026-12-14', '00:00').getTime(); t += 15 * 60_000) {
      const at = new Date(t);
      for (const m of [1, 15, 60, 600, 601]) {
        expect(workMinutesBetween(at, addWorkMinutes(at, m, WT), WT), `${at.toISOString()} + ${m}`).toBe(m);
      }
    }
  });
});

describe('the next working moment', () => {
  it('is the moment itself inside a window', () => {
    expect(nextWorkMoment(T('2026-12-08', '12:34'), WT)).toEqual(T('2026-12-08', '12:34'));
  });

  it('is this morning before opening, the next morning after closing, Monday from a Sunday', () => {
    expect(nextWorkMoment(T('2026-12-08', '07:00'), WT)).toEqual(T('2026-12-08', '09:00'));
    expect(nextWorkMoment(T('2026-12-08', '19:00'), WT)).toEqual(T('2026-12-09', '09:00'));
    expect(nextWorkMoment(T('2026-12-12', '19:30'), WT)).toEqual(T('2026-12-14', '09:00'));
    expect(nextWorkMoment(T('2026-12-13', '10:00'), WT)).toEqual(T('2026-12-14', '09:00'));
  });
});

describe('his own hours, whatever he types (`agent_work_hours` / `agent_work_days`)', () => {
  const every = (hours: string, days: string): AgentWorkTime => ({ hours: workHoursRange(hours)!, days: workDaysRange(days)! });

  it('08:00-20:00 every day counts the Sunday too', () => {
    const wt = every('08:00-20:00', '1-7');
    expect(isWorkMoment(T('2026-12-13', '08:00'), wt)).toBe(true);
    expect(addWorkMinutes(T('2026-12-12', '19:50'), 15, wt)).toEqual(T('2026-12-13', '08:05'));
  });

  it('a short week (Monday-Friday) sends a Friday evening card to Monday', () => {
    const wt = every('09:00-18:00', '1-5');
    expect(addWorkMinutes(T('2026-12-11', '17:50'), 15, wt)).toEqual(T('2026-12-14', '09:05'));
    expect(isWorkMoment(T('2026-12-12', '10:00'), wt)).toBe(false);
  });

  it('a one-day week still finds its day', () => {
    const wt = every('10:00-11:00', '3-3');
    expect(nextWorkMoment(T('2026-12-10', '12:00'), wt)).toEqual(T('2026-12-16', '10:00'));
    expect(addWorkMinutes(T('2026-12-09', '10:50'), 15, wt)).toEqual(T('2026-12-16', '10:05'));
  });
});

describe('constant time agrees with a minute walk', () => {
  const spans: Array<[Date, Date]> = [
    [T('2026-12-01', '13:17'), T('2026-12-29', '08:03')],
    [T('2026-12-06', '23:59'), T('2026-12-21', '00:01')],
    [T('2026-12-12', '18:59'), T('2026-12-14', '09:01')],
    [T('2026-12-07', '09:00'), T('2026-12-07', '19:00')],
  ];
  for (const wt of [WT, { hours: workHoursRange('08:00-20:00')!, days: workDaysRange('1-7')! }, { hours: workHoursRange('09:30-17:45')!, days: workDaysRange('2-4')! }]) {
    it(`${JSON.stringify(wt)}`, () => {
      for (const [from, to] of spans) expect(workMinutesBetween(from, to, wt), `${from.toISOString()} → ${to.toISOString()}`).toBe(walkedMinutes(from, to, wt));
    });
  }
});

describe('the page’s two boxes start from exactly what is stored (`formatWorkTime`)', () => {
  it('the shipped week reads back as «09:00-19:00» and «1-6», his 11 ⭐ a in the stored shape', () => {
    expect(formatWorkTime(WT)).toEqual({ hours: '09:00-19:00', days: '1-6' });
  });

  it('pads what the parsers demand — two digits each side — so a save of what the box shows is the shape again', () => {
    expect(formatWorkTime({ hours: workHoursRange('08:05-09:30')!, days: workDaysRange('7-7')! })).toEqual({ hours: '08:05-09:30', days: '7-7' });
    expect(formatWorkTime({ hours: workHoursRange('00:00-23:59')!, days: workDaysRange('1-7')! })).toEqual({ hours: '00:00-23:59', days: '1-7' });
  });

  it('is the inverse of both parsers for every value of the shape (a 5-minute grid of hours, every day pair)', () => {
    const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
    const edges = [0, 1, 59, 60, 1439];
    const marks = [...new Set([...edges, ...Array.from({ length: 288 }, (_, i) => i * 5)])].sort((a, b) => a - b);
    let checked = 0;
    for (const start of marks) {
      for (const end of marks) {
        if (start >= end) continue;
        const stored = `${hm(start)}-${hm(end)}`;
        const read = workHoursRange(stored);
        expect(read, stored).not.toBeNull();
        expect(formatWorkTime({ hours: read!, days: WT.days }).hours).toBe(stored);
        checked += 1;
      }
    }
    for (let from = 1; from <= 7; from += 1) {
      for (let to = from; to <= 7; to += 1) {
        const stored = `${from}-${to}`;
        expect(formatWorkTime({ hours: WT.hours, days: workDaysRange(stored)! }).days).toBe(stored);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(40_000);
  });
});
