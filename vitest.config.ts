import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    fileParallelism: false,
    environment: 'node',
    // Most of this suite talks to a real Postgres: a single case can walk a
    // receipt, a plan, scans, a departure and a cost recompute. Those land
    // around 3–5 s, so the 5 s default turns ordinary load into a flake —
    // and a timeout that fires on a healthy test teaches people to re-run
    // instead of to look.
    testTimeout: 20_000,
    // The factory map's geocoder and router are public services this
    // container cannot reach and the CI runner can (#278): the suite must
    // resolve the same in both, so it never calls out (pickups/geo-fetch.ts).
    //
    // The AI sotuvchi's once-per-table tariff notice is a claim on the ONE
    // database every file shares, taken by any sweep from 2026-12-17 on: off
    // here, or the suite's behaviour changes by the calendar (tariff-watch
    // `tariffNoticeOn`). The notice's own tests switch it on.
    //
    // The AI sotuvchi's liveness alarm (stage 1a §4.5) is one state row any sweep may raise, judged on the real
    // clock's working hours and on lines a file left minutes old: off here for the same reason, on in its own tests
    // (liveness `livenessOn`). The forced-off reminder (his 18 a) claims a slot of the real clock's day whenever a
    // sweep finds the agent stopped by the machine: off here too, on in its own tests (off-reminder `offReminderOn`).
    // The climb to the deputy (stage 1b P3) claims a card of the seat after fifteen minutes of the real clock's
    // working time: off here too, on in its own tests (escalate `escalateOn`).
    env: {
      GEO_NETWORK: 'off',
      SAT_NETWORK: 'off',
      TARKIB_ZH: 'off',
      AGENT_TARIFF_NOTICE: 'off',
      AGENT_LIVENESS: 'off',
      AGENT_OFF_REMINDER: 'off',
      AGENT_ESCALATE: 'off',
      BACKUP_TELEGRAM: 'off',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
});
