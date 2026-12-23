import { vi } from 'vitest';

/**
 * A run and the press it makes, both in the hour the story gives them. The run is handed its clock; its press reads the
 * machine's (`decideDraft`) — so told while it is night HERE, the reply to a line of the story's yesterday is held for
 * tomorrow's 08:30, and refused: that line will be more than a day old by then. Green by day, red by night.
 *
 * Only `Date` is moved (the database and every timer keep the real one), and a story that set a clock keeps its own.
 */
export async function inItsHour<T>(at: Date, run: () => Promise<T>): Promise<T> {
  if (vi.isFakeTimers()) return run();
  vi.useFakeTimers({ toFake: ['Date'], now: at });
  try {
    return await run();
  } finally {
    vi.useRealTimers();
  }
}
