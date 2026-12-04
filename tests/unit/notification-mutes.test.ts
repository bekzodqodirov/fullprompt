import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FOUNDERS,
  groupsFromList,
  isTelegramMuted,
  listFromGroups,
  MUTE_GROUPS,
  UNMUTABLE_TYPES,
} from '@/modules/platform/notifications/mutes';

describe('notification mutes (spec §11 per-user mute)', () => {
  it('mutes nothing by default', () => {
    expect(isTelegramMuted([], 'ReceiptConfirmed')).toBe(false);
    expect(isTelegramMuted(undefined, 'DailyDigest')).toBe(false);
    expect(isTelegramMuted(null, 'DailyDigest')).toBe(false);
  });

  it("'all' mutes every type", () => {
    expect(isTelegramMuted(['all'], 'ReceiptConfirmed')).toBe(true);
    expect(isTelegramMuted(['all'], 'RestoreTestFailed')).toBe(true);
  });

  it('mutes exactly the listed types', () => {
    const muted = ['DailyDigest'];
    expect(isTelegramMuted(muted, 'DailyDigest')).toBe(true);
    expect(isTelegramMuted(muted, 'ReceiptConfirmed')).toBe(false);
  });

  it('round-trips group selections through the stored list', () => {
    const list = listFromGroups(false, {
      digest: true,
      calls: false,
      leads: false,
      tasks: false,
      alerts: false,
      operations: true,
      system: false,
      owner: false,
      debt: false,
      chat: false,
      yangiMijoz: false,
      taxRefund: false,
    });
    expect(list).toEqual([...MUTE_GROUPS.digest, ...MUTE_GROUPS.operations]);
    const back = groupsFromList(list);
    expect(back.all).toBe(false);
    expect(back.groups).toEqual({
      digest: true,
      calls: false,
      leads: false,
      tasks: false,
      alerts: false,
      operations: true,
      system: false,
      owner: false,
      debt: false,
      chat: false,
      yangiMijoz: false,
      taxRefund: false,
    });
  });

  it('the evening summary has its own switch, and no other box silences it', () => {
    // «owner» (2026-09-28) is a group of one: somebody who muted the
    // warehouse svodka, the tasks or the alerts before it was born has NOT
    // said «stop the company's evening summary» — only its own box, or «all».
    const everythingElse = listFromGroups(false, {
      digest: true,
      calls: true,
      leads: true,
      tasks: true,
      alerts: true,
      operations: true,
      system: true,
      owner: false,
      debt: false,
      chat: false,
      yangiMijoz: false,
      taxRefund: false,
    });
    expect(isTelegramMuted(everythingElse, 'OwnerSummary')).toBe(false);
    const own = listFromGroups(false, {
      digest: false,
      calls: false,
      leads: false,
      tasks: false,
      alerts: false,
      operations: false,
      system: false,
      owner: true,
      debt: false,
      chat: false,
      yangiMijoz: false,
      taxRefund: false,
    });
    expect(own).toEqual(['OwnerSummary']);
    expect(isTelegramMuted(own, 'OwnerSummary')).toBe(true);
    expect(groupsFromList(own).groups.owner).toBe(true);
    expect(isTelegramMuted(['all'], 'OwnerSummary')).toBe(true);
  });

  it("'all' wins over group detail and reads back as everything checked", () => {
    const list = listFromGroups(true, {
      digest: false,
      calls: false,
      leads: false,
      tasks: false,
      alerts: false,
      operations: false,
      system: false,
      owner: false,
      debt: false,
      chat: false,
      yangiMijoz: false,
      taxRefund: false,
    });
    expect(list).toEqual(['all']);
    const back = groupsFromList(list);
    expect(back.all).toBe(true);
    expect(back.groups).toEqual({
      digest: true,
      calls: true,
      leads: true,
      tasks: true,
      alerts: true,
      operations: true,
      system: true,
      owner: true,
      debt: true,
      chat: true,
      yangiMijoz: true,
      taxRefund: true,
    });
  });

  it('every fan-out event type belongs to a group (nothing unmutable)', () => {
    /**
     * The list used to be typed out here with a "keep in sync" comment, which
     * is a promise no test can keep: three new routed types were added and the
     * test went on passing while they were unmutable. It now reads the
     * ROUTING ITSELF — every `case 'X'` inside `buildRecipients` — so a type
     * that gains a recipient and no mute group fails here on the first run.
     * Same reasoning as the locale test (DECISIONS #163): compare against a
     * source of truth, never against a second copy of the same list.
     */
    const source = readFileSync(
      resolve(__dirname, '../../src/modules/platform/notifications/service.ts'),
      'utf8',
    );
    const routing = source.slice(
      source.indexOf('async function buildRecipients'),
      source.indexOf('export function renderTelegramText'),
    );
    const routed = [...routing.matchAll(/case '([A-Za-z]+)':/g)].map((m) => m[1]!);
    // The digests are composed elsewhere and never pass through buildRecipients.
    // The owner's evening summary is one of them (reports/owner-summary-jobs).
    const digests = ['DailyDigest', 'CrmFollowUps', 'CrmDormant', 'TasksDue', 'OwnerSummary'];

    expect(routed.length).toBeGreaterThan(8);
    const covered = new Set<string>(Object.values(MUTE_GROUPS).flat());
    for (const type of [...routed, ...digests]) expect(covered.has(type), type).toBe(true);
  });
});

describe('0126 — «qarzga yuk berildi» has its own switch (the owner’s D6a)', () => {
  const none = {
    digest: false,
    calls: false,
    leads: false,
    tasks: false,
    alerts: false,
    operations: false,
    system: false,
    owner: false,
    debt: false,
    chat: false,
    yangiMijoz: false,
    taxRefund: false,
  };

  it('a list muting every OTHER group does not mute it — the control he asked for is never born silent', () => {
    // Sent through notifyStaffTelegram (notifyDebtReleased), so the routing
    // scan above cannot see it — named here. NOT in `alerts`: an owner who
    // silenced the price-control noise holds that group's founders.
    expect(MUTE_GROUPS.debt).toEqual(['DebtReleased']);
    expect(MUTE_GROUPS.alerts).not.toContain('DebtReleased');
    expect(MUTE_GROUPS.owner).not.toContain('DebtReleased');
    const everythingElse = listFromGroups(false, {
      digest: true,
      calls: true,
      leads: true,
      tasks: true,
      alerts: true,
      operations: true,
      system: true,
      owner: true,
      debt: false,
      chat: false,
      yangiMijoz: false,
      taxRefund: false,
    });
    expect(isTelegramMuted(everythingElse, 'DebtReleased')).toBe(false);
    expect(groupsFromList(everythingElse).groups.debt).toBe(false);
  });

  it('its own box mutes it, and «all» still does', () => {
    const own = listFromGroups(false, { ...none, debt: true });
    expect(own).toEqual(['DebtReleased']);
    expect(isTelegramMuted(own, 'DebtReleased')).toBe(true);
    expect(groupsFromList(own).groups.debt).toBe(true);
    expect(isTelegramMuted(['all'], 'DebtReleased')).toBe(true);
    const sender = readFileSync(resolve(__dirname, '../../src/modules/wms/issue/service.ts'), 'utf8');
    expect(sender).toContain("type: 'DebtReleased',");
  });
});

describe('0104 — the unpriced-cargo pushes can be muted', () => {
  it('«narxsiz yuk berildi» and «narx qo‘yilgan, yuki qoldi» are alerts', () => {
    // Both are sent through notifyStaffTelegram, not buildRecipients, so the
    // routing scan above cannot see them — named here instead.
    expect(MUTE_GROUPS.alerts).toContain('UnpricedIssued');
    expect(MUTE_GROUPS.alerts).toContain('PricedCargoLeft');
  });
});

describe('0105 — «kompensatsiya yozilgan karobka topildi» can be muted', () => {
  it('is an alert, beside BoxLost', () => {
    // Sent through notifyStaffTelegram (compensatedCargoFound), so the
    // routing scan cannot see it either — named here.
    expect(MUTE_GROUPS.alerts).toContain('CompensatedCargoFound');
    const sender = readFileSync(resolve(__dirname, '../../src/modules/wms/finance/compensation.ts'), 'utf8');
    expect(sender).toContain("type: 'CompensatedCargoFound',");
  });
});

describe('«navbatda kechikdi» (docs/XORGOS-NAVBAT.md §3) rides with the truck alarms', () => {
  it('is in `alerts` beside TruckSilent, never a founder, and an old «alerts» tick mutes it', () => {
    // Sent through queueStaffTelegram (queue-alert.ts), so the routing scan
    // above cannot see it — named here, or it ships in NO group and only
    // «hammasi» can silence it (CalcSealed's defect).
    expect(MUTE_GROUPS.alerts).toContain('TruckQueueLate');
    expect(MUTE_GROUPS.alerts).toContain('TruckSilent');
    expect(FOUNDERS.alerts).not.toContain('TruckQueueLate');
    const ticked = listFromGroups(false, {
      digest: false,
      calls: false,
      leads: false,
      tasks: false,
      alerts: true,
      operations: false,
      system: false,
      owner: false,
      debt: false,
      chat: false,
      yangiMijoz: false,
      taxRefund: false,
    });
    expect(isTelegramMuted(ticked, 'TruckQueueLate')).toBe(true);
    expect(isTelegramMuted(['TruckSilent'], 'TruckQueueLate')).toBe(false);
    const sender = readFileSync(resolve(__dirname, '../../src/modules/wms/tracking/queue-alert.ts'), 'utf8');
    expect(sender).toContain("type: 'TruckQueueLate',");
  });
});

describe('0152 — the new-client address card has its own switch', () => {
  const none = {
    digest: false,
    calls: false,
    leads: false,
    tasks: false,
    alerts: false,
    operations: false,
    system: false,
    owner: false,
    debt: false,
    chat: false,
    yangiMijoz: false,
    taxRefund: false,
  };

  it('is born whole, and no OTHER box silences it — a seller who muted the routine still gets the card', () => {
    // Sent through notifyStaffTelegram (wms/client-card/address-card.ts), so
    // the routing scan above cannot see it — named here.
    expect(MUTE_GROUPS.yangiMijoz).toEqual(['NewClientCard']);
    expect(FOUNDERS.yangiMijoz).toEqual(['NewClientCard']);
    expect(MUTE_GROUPS.operations).not.toContain('NewClientCard');
    const everythingElse = listFromGroups(false, {
      digest: true,
      calls: true,
      leads: true,
      tasks: true,
      alerts: true,
      operations: true,
      system: true,
      owner: true,
      debt: true,
      chat: true,
      yangiMijoz: false,
      taxRefund: true,
    });
    expect(isTelegramMuted(everythingElse, 'NewClientCard')).toBe(false);
    expect(groupsFromList(everythingElse).groups.yangiMijoz).toBe(false);
  });

  it('its own box mutes it, «all» still does, and it is never the AI’s unmutable kind', () => {
    const own = listFromGroups(false, { ...none, yangiMijoz: true });
    expect(own).toEqual(['NewClientCard']);
    expect(isTelegramMuted(own, 'NewClientCard')).toBe(true);
    expect(groupsFromList(own).groups.yangiMijoz).toBe(true);
    expect(isTelegramMuted(['all'], 'NewClientCard')).toBe(true);
    expect((UNMUTABLE_TYPES as readonly string[]).includes('NewClientCard')).toBe(false);
    const sender = readFileSync(resolve(__dirname, '../../src/modules/wms/client-card/address-card.ts'), 'utf8');
    expect(sender).toContain('type: NEW_CLIENT_CARD,');
    const constant = readFileSync(resolve(__dirname, '../../src/modules/platform/notifications/note-card.ts'), 'utf8');
    expect(constant).toContain("export const NEW_CLIENT_CARD = 'NewClientCard';");
  });
});
