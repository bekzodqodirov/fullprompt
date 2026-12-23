import { describe, expect, it } from 'vitest';
import { SETTING_DEFAULTS } from '@/modules/platform/settings/service';
import { htmlToPlain } from '@/modules/platform/telegram/format';
import type { ArrivedSummary } from '@/modules/wms/notices/arrival';
import { arrivalText, readyAmountText } from '@/modules/wms/notices/arrival-text';

const summary = {
  warehouseName: 'Toshkent',
  lines: [],
  totalBoxes: 3,
  weightKg: 10,
  volumeM3: 1,
} as unknown as ArrivedSummary;

describe('«💳 To‘lov» on the ready message', () => {
  it('ships switched off — the owner turns it on', () => {
    expect(SETTING_DEFAULTS.client_ready_amount).toBe(false);
  });

  it('says the amount, the code and the terms in the customer’s language', () => {
    expect(htmlToPlain(readyAmountText(480, 'GS777', 'uz'))).toMatch(/lov: \$480.* \(GS777\)\n.*Toshkentda/);
    expect(htmlToPlain(readyAmountText(480, 'GS777', 'ru'))).toMatch(/\$480.* \(GS777\)\n.*Ташкенте/);
    expect(htmlToPlain(readyAmountText(480, 'GS777', 'en'))).toMatch(/\$480.* \(GS777\)\n.*Tashkent/);
  });

  it('an arrival with nothing to say about money is the message it always was', () => {
    const plain = arrivalText(summary, 'GS777', 'uz');
    expect(arrivalText(summary, 'GS777', 'uz', { amountUsd: null })).toBe(plain);
    expect(plain).not.toContain('💳');
    expect(arrivalText(summary, 'GS777', 'uz', { amountUsd: 480 })).toBe(`${plain}\n\n${readyAmountText(480, 'GS777', 'uz')}`);
  });
});
