import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { E2E_BOT_TOKEN } from './tests/e2e/bot-token';

// Some dev environments pre-install a Chromium at a fixed path; use it when
// present instead of downloading a version-pinned browser.
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium';
const executablePath =
  !process.env.CI && existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined;

// Mobile-first verification (spec §0): 360×800 viewport is the primary target.
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  // Specs share one DB, one letter sequencer, and the same seeded logins —
  // parallel workers cross-talk (rate limiter, interleaved letters).
  workers: 1,
  use: {
    baseURL: process.env.APP_URL ?? 'http://localhost:3000',
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
  },
  projects: [
    {
      name: 'mobile-chromium',
      testIgnore: /\.desktop\.spec\.ts$/,
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 360, height: 800 },
        launchOptions: executablePath ? { executablePath } : {},
      },
    },
    {
      // The funnel has two shapes — one stage at a time on a phone, all the
      // columns with drag-and-drop from `md` up — so the second one needs a
      // viewport where it exists. Only *.desktop.spec.ts runs here.
      name: 'desktop-chromium',
      testMatch: /\.desktop\.spec\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 900 },
        isMobile: false,
        hasTouch: false,
        launchOptions: executablePath ? { executablePath } : {},
      },
    },
  ],
  webServer: {
    // Must be the standalone server: `next start` + output:'standalone' can
    // serve a broken client manifest for route-group pages (CI failure mode).
    command: 'pnpm start',
    env: {
      // The cabinet spec signs its own `initData`; the server has to check it
      // with the same token, so the run pins one instead of inheriting
      // whatever a developer has in `.env`. Polling OFF — a fake token must
      // not go knocking on api.telegram.org from a test run, and only one
      // process may hold a real token's getUpdates lock.
      TELEGRAM_BOT_TOKEN: E2E_BOT_TOKEN,
      TELEGRAM_POLLING: '0',
      // No geocoder or router calls from a test server — same reason (#278).
      GEO_NETWORK: 'off',
      // …and none to the satellite archive the cabinet's close-ups are drawn from.
      SAT_NETWORK: 'off',
      // «Tez-tez» does not learn from a test run: one worker drives the same
      // demo accounts through every spec, and a menu that rearranges itself
      // from what the previous spec opened is state left for the next (#183).
      NAV_AUTO: 'off',
      // The AI sotuvchi's tariff notice is ONE claim per table, taken by this
      // server's own minute sweep from 2026-12-17 on whenever a spec has given
      // the agent a holder: a claim and a queued card left for every later
      // spec, by the calendar (tariff-watch `tariffNoticeOn`, #183).
      AGENT_TARIFF_NOTICE: 'off',
      // The AI sotuvchi's liveness alarm (stage 1a §4.5) is ONE state row every
      // sweep may raise, judged on the real clock's working hours and on lines a
      // spec left minutes old: a red row and a queued alarm for every later spec
      // by the hour of the run (liveness `livenessOn`, #183). The spec that
      // draws the row puts it in and takes it out itself.
      AGENT_LIVENESS: 'off',
      // No spec asks a public translator for a tarkib's Chinese name (0155).
      TARKIB_ZH: 'off',
      // The evening's dump to Telegram: this server has a bot token and no dumps, so the sweep would complain by
      // the hour of the run (backup/telegram `backupTelegramOn`, #183).
      BACKUP_TELEGRAM: 'off',
      // The forced-off reminder (his 18 a) claims a slot of the real clock's day and queues a copy to whoever the
      // designations name whenever a sweep finds the agent stopped by the machine — a spec that leaves it so would
      // leave both for every later spec (off-reminder `offReminderOn`, #183).
      AGENT_OFF_REMINDER: 'off',
      // The climb to the deputy (stage 1b P3) sends a seat's card to the deputy after fifteen minutes of the real
      // clock's working time — a spec that leaves the seat with a pair and a card waiting would leave a deputy's copy
      // for every later spec, by the hour of the run (escalate `escalateOn`, #183).
      AGENT_ESCALATE: 'off',
      // B9's error list is proven by a page that throws on purpose; it is a
      // 404 everywhere this switch is not set (app/(protected)/sinov-xato).
      ERROR_PROBE: 'on',
      // Download links are signed with a key derived from this; a server with
      // none mints none and every file link falls back to its plain address,
      // which is the very thing m9zzzg proves is broken on a phone. CI sets
      // its own; a developer's shell without one gets this.
      SESSION_SECRET: process.env.SESSION_SECRET ?? 'e2e-download-link-secret',
    },
    url: 'http://localhost:3000/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
