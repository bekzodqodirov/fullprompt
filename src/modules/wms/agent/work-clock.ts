import type { AgentWorkTime } from '../../platform/settings/service';
import { TASHKENT_OFFSET_MS } from '../../platform/time/tashkent';

/**
 * The colleagues' WORKING clock of the AI seller (stage 1b, docs/ai-toliq/qurish/STAGE-1B-1C.md §3.4, §4.3): a
 * question the AI asked, or a draft waiting for a person, climbs to the deputy after `agent_escalate_minutes` of
 * WORKING time — his 11 ⭐ a: Monday-Saturday 09:00-19:00 in Tashkent; a Sunday card waits for Monday, and a night
 * never counts (his 4 a: «cards to colleagues wait for the morning»). The AI itself answers customers every day; its
 * night is the send step's own 22:00-08:00 rule, which is not this clock.
 *
 * Not `platform/time/office-hours.ts` on purpose: that is the arrivals' office day — 09:00 to the customer's 22:00
 * night, every day, fixed — and the AI's hours are his to set (`agent_work_hours` / `agent_work_days`), so the two
 * answer different questions and neither may borrow the other's boundaries.
 *
 * PURE: the working time comes in as an argument (`readAgentWorkTime()`, read on the pool by the caller), so a
 * test states its clock as literal Tashkent dates and nothing here reads a setting, a database or `new Date()`.
 * Exact arithmetic: Tashkent keeps no summer time (`TASHKENT_OFFSET_MS`), so a local day is a whole number of UTC
 * milliseconds and every boundary below is computed, never walked minute by minute.
 *
 * One convention for every function: a window is HALF-OPEN — 09:00 is working time, 19:00 is not.
 */

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** The Tashkent calendar day `at` falls on, counted in whole days from 1970-01-01 (a Thursday). */
function localDayOf(at: number): number {
  return Math.floor((at + TASHKENT_OFFSET_MS) / DAY_MS);
}

/** ISO weekday of a local day: 1 = Monday … 7 = Sunday (day 0, 1970-01-01, was a Thursday = 4). */
function isoWeekdayOf(day: number): number {
  return ((((day + 3) % 7) + 7) % 7) + 1;
}

function isWorkday(day: number, wt: AgentWorkTime): boolean {
  const weekday = isoWeekdayOf(day);
  return weekday >= wt.days.from && weekday <= wt.days.to;
}

/** The instant the working window of local day `day` opens (whether or not the day is a working one). */
function windowStart(day: number, wt: AgentWorkTime): number {
  return day * DAY_MS - TASHKENT_OFFSET_MS + wt.hours.startMin * MINUTE_MS;
}

/** The instant it closes — the first moment that is no longer working time. */
function windowEnd(day: number, wt: AgentWorkTime): number {
  return day * DAY_MS - TASHKENT_OFFSET_MS + wt.hours.endMin * MINUTE_MS;
}

/** Working minutes in one whole working day. */
function windowMinutes(wt: AgentWorkTime): number {
  return wt.hours.endMin - wt.hours.startMin;
}

/** Working milliseconds of local day `day` that lie inside [from, to). */
function overlapMs(day: number, from: number, to: number, wt: AgentWorkTime): number {
  if (!isWorkday(day, wt)) return 0;
  const start = Math.max(from, windowStart(day, wt));
  const end = Math.min(to, windowEnd(day, wt));
  return end > start ? end - start : 0;
}

/** How many of the consecutive local days `first` … `last` (inclusive) are working days. */
function workdaysIn(first: number, last: number, wt: AgentWorkTime): number {
  if (last < first) return 0;
  const span = last - first + 1;
  const perWeek = wt.days.to - wt.days.from + 1;
  let count = Math.floor(span / 7) * perWeek;
  for (let day = first + Math.floor(span / 7) * 7; day <= last; day += 1) if (isWorkday(day, wt)) count += 1;
  return count;
}

/** `at` is working time: a working day, inside its window (half-open). */
export function isWorkMoment(at: Date, wt: AgentWorkTime): boolean {
  const t = at.getTime();
  const day = localDayOf(t);
  return isWorkday(day, wt) && t >= windowStart(day, wt) && t < windowEnd(day, wt);
}

/**
 * Minutes of working time in [from, to) — the age the escalation compares with `agent_escalate_minutes`: a question
 * asked at 18:50 on a Monday is 10 minutes old at 19:00, still 10 at 08:59 on Tuesday, 15 at 09:05. Fractional
 * (a second counts as a sixtieth); 0 when `to` is not after `from`. Constant time over any span: the days strictly
 * between the two ends are whole and counted by the week.
 */
export function workMinutesBetween(from: Date, to: Date, wt: AgentWorkTime): number {
  const a = from.getTime();
  const b = to.getTime();
  if (!(b > a)) return 0;
  const first = localDayOf(a);
  const last = localDayOf(b);
  if (first === last) return overlapMs(first, a, b, wt) / MINUTE_MS;
  const ends = overlapMs(first, a, b, wt) + overlapMs(last, a, b, wt);
  const between = workdaysIn(first + 1, last - 1, wt) * windowMinutes(wt) * MINUTE_MS;
  return (ends + between) / MINUTE_MS;
}

/**
 * `at` itself when it is working time, else the moment working time next begins — Saturday 19:30 → Monday 09:00 on
 * the shipped week. 3a's routes to colleagues wait for it (`STAGE-3A.md` §4). The working days always hold at least
 * one weekday (`workDaysRange` refuses an empty week), so a window is found within seven days.
 */
export function nextWorkMoment(at: Date, wt: AgentWorkTime): Date {
  if (isWorkMoment(at, wt)) return at;
  const t = at.getTime();
  const today = localDayOf(t);
  for (let day = today; day <= today + 7; day += 1) {
    if (!isWorkday(day, wt)) continue;
    const start = windowStart(day, wt);
    if (start >= t) return new Date(start);
  }
  // Unreachable with a week `workDaysRange` admits; said rather than looped for ever.
  return at;
}

/**
 * The moment `minutes` of working time after `at` have passed — when a card asked at `at` is due to climb: Monday
 * 18:50 + 15 → Tuesday 09:05, Saturday 18:50 + 15 → Monday 09:05. A due moment is itself working time: exactly at
 * closing belongs to the next morning (18:45 + 15 → 09:00 the next working day, never 19:00), so a sweep that asks
 * «is it working time now» acts on it. `workMinutesBetween(at, addWorkMinutes(at, m)) === m`.
 */
export function addWorkMinutes(at: Date, minutes: number, wt: AgentWorkTime): Date {
  let left = Math.max(0, minutes) * MINUTE_MS;
  let t = nextWorkMoment(at, wt).getTime();
  // Each pass spends one working window (or what is left of it); a bounded number of passes for any finite span.
  for (let guard = 0; guard < 10_000; guard += 1) {
    const end = windowEnd(localDayOf(t), wt);
    const available = end - t;
    if (left < available) return new Date(t + left);
    left -= available;
    t = nextWorkMoment(new Date(end), wt).getTime();
    if (left === 0) return new Date(t);
  }
  return new Date(t);
}
