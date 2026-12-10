import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderTelegramText } from '@/modules/platform/notifications/service';
import { notificationLabels } from '@/modules/platform/notifications/labels';

/**
 * The truck's plate beside its name in the staff Telegram (the owner,
 * 2026-12-10: «partiya nomi yonida mashina nomi ham korinsin»), where the
 * message is RENDERED at send time from a frozen payload (design R7): the
 * plate rides in its own `batchPlate` field, the renderer prints
 * «TAS-012 [01A123BC]», and an event written before the field existed prints
 * the bare code exactly as it always did.
 *
 * The literals below are typed out — never computed through `truckName`, or
 * the test would restate the code it checks (#1115).
 */

const LOCALES = ['ru', 'uz', 'zh-CN', 'en'] as const;
const firstLine = (text: string) => text.split('\n')[0];

describe('send-time alarms name a plated truck with its plate', () => {
  for (const locale of LOCALES) {
    const L = notificationLabels(locale);

    it(`${locale}: the four alarms carry «KA-1 [01 A 123 BC]», and a row with no field the bare code`, () => {
      const plated = { batchCode: 'KA-1', batchPlate: '01 A 123 BC', batchId: 'b', shortCodes: ['GS1-00001'] };
      expect(firstLine(renderTelegramText('BoxScannedOnLoad', plated, locale))).toBe(
        `🚨 ${L.offPlanLoaded} KA-1 [01 A 123 BC]`,
      );
      expect(firstLine(renderTelegramText('UndocumentedTransfer', plated, locale))).toBe(
        `📦❗ ${L.undocumented} KA-1 [01 A 123 BC]`,
      );
      expect(firstLine(renderTelegramText('MissingInTransit', plated, locale))).toBe(
        `🔍 ${L.missingInTransit} KA-1 [01 A 123 BC]`,
      );
      // Written before 2026-12-10: no `batchPlate` at all — byte-identical to before.
      const old = { batchCode: 'KA-1', batchId: 'b', shortCodes: ['GS1-00001'] };
      expect(firstLine(renderTelegramText('MissingInTransit', old, locale))).toBe(`🔍 ${L.missingInTransit} KA-1`);
      // A plate the code already IS prints once (`truckName`'s own rule).
      expect(
        firstLine(renderTelegramText('BoxScannedOnLoad', { ...plated, batchCode: '01A123BC', batchPlate: '01A123BC' }, locale)),
      ).toBe(`🚨 ${L.offPlanLoaded} 01A123BC`);
    });

    it(`${locale}: the seller's «Yuk keldi» head names the truck with its plate, the client drafts never do`, () => {
      const text = renderTelegramText(
        'ReadyForPickup',
        {
          clientCode: 'GS777',
          clientName: 'Aziz',
          boxCount: 3,
          warehouseCode: 'TAS1',
          batchCode: 'KA-045',
          batchPlate: '01A123BC',
        },
        locale,
      );
      expect(firstLine(text)).toBe(
        `📦 ${L.cargoArrived} GS777 (Aziz) ${L.arrivedWord}: 3 ${L.boxesShort} · ${L.warehouse} TAS1 · ${L.batchWord} KA-045 [01A123BC]`,
      );
      // The two drafts the manager forwards to the customer name no truck.
      expect(text.split('\n').slice(1).join('\n')).not.toContain('KA-045');
    });

    it(`${locale}: a debt approval's unpriced line names each truck with its plate; an old row's joined string reads as it was`, () => {
      const base = {
        approvalId: 'a1',
        clientCode: 'GS301',
        clientName: 'Aziz',
        warehouseCode: 'TAS1',
        requestedByName: 'Operator',
        blockingDebtUsd: 0,
        reasons: 'price',
        unpricedMore: 0,
      };
      const text = renderTelegramText(
        'DebtApprovalRequested',
        {
          ...base,
          unpriced: [
            {
              number: 'R-1234',
              trucks: [
                { code: 'YW-013', plate: '01A123BC' },
                { code: 'KA-7', plate: null },
              ],
              boxes: 3,
            },
          ],
        },
        locale,
      );
      expect(text).toContain(`  R-1234 (YW-013 [01A123BC], KA-7) · 3 ${L.boxesShort}`);
      const old = renderTelegramText(
        'DebtApprovalRequested',
        { ...base, unpriced: [{ number: 'R-1234', trucks: 'YW-013', boxes: 3 }] },
        locale,
      );
      expect(old).toContain(`  R-1234 (YW-013) · 3 ${L.boxesShort}`);
      // No truck on the line: no empty brackets.
      const none = renderTelegramText(
        'DebtApprovalRequested',
        { ...base, unpriced: [{ number: 'R-9', trucks: [], boxes: 1 }] },
        locale,
      );
      expect(none).toContain(`  R-9 · 1 ${L.boxesShort}`);
    });
  }
});

/** The sources the fences read, comments stripped (#725). */
const read = (p: string) =>
  readFileSync(p, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

function sourceFiles(dir: string): string[] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => join(dir, f));
}

/** The event types the platform renders with `payloadTruck` — the truck named at SEND time from a frozen payload. */
const SEND_TIME_TRUCK_EVENTS = ['BoxScannedOnLoad', 'UndocumentedTransfer', 'MissingInTransit', 'ReadyForPickup'];

describe('every emit of a send-time truck alarm freezes the plate (R7)', () => {
  const emits = sourceFiles('src').flatMap((file) => {
    const src = read(file);
    const out: { file: string; type: string; payload: string }[] = [];
    for (const m of src.matchAll(/type: '(BoxScannedOnLoad|UndocumentedTransfer|MissingInTransit|ReadyForPickup)'/g)) {
      const rest = src.slice(m.index);
      const end = rest.indexOf('entityType:');
      out.push({ file, type: m[1]!, payload: rest.slice(0, end < 0 ? rest.length : end) });
    }
    return out;
  });

  it('finds every emitter it guards — the six there are today, each type at least once', () => {
    expect(emits.length).toBeGreaterThanOrEqual(6);
    for (const type of SEND_TIME_TRUCK_EVENTS) expect(emits.map((e) => e.type), type).toContain(type);
  });

  it('each one writes `batchPlate` beside `batchCode`, from the truck row it already holds', () => {
    for (const e of emits) {
      expect(e.payload, `${e.file} ${e.type}`).toContain('batchCode:');
      expect(e.payload, `${e.file} ${e.type}`).toMatch(/batchPlate: \w+\.vehiclePlate \?\? null/);
    }
  });

  it('the renderer prints those four through the one helper, never the bare `payload.batchCode`', () => {
    const service = read('src/modules/platform/notifications/service.ts');
    for (const type of SEND_TIME_TRUCK_EVENTS) {
      const body = service.slice(service.indexOf(`case '${type}':`, service.indexOf('export function renderTelegramText')));
      const next = body.indexOf('case ', 10);
      const own = body.slice(0, next < 0 ? body.length : next);
      expect(own, type).toContain('payloadTruck(payload)');
      expect(own, type).not.toContain('${payload.batchCode}');
    }
  });

  it('a debt approval freezes {code, plate} per truck, never a pre-joined string of codes', () => {
    const approvals = read('src/modules/wms/issue/approvals.ts');
    expect(approvals).toContain('trucks: r.arrivalTrucks.map((t) => ({ code: t.code, plate: arrivalTruckOf(t).plate }))');
    expect(approvals).not.toMatch(/trucks: r\.arrivalTrucks\.map\(\(t\) => t\.code\)\.join/);
  });
});
