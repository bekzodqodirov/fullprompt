// FIRST: the components compile to the classic `React.createElement`.
import '../fixtures/react-global';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

/**
 * «🚚 Ko‘chirish» RENDERED with plated trucks (the owner, 2026-12-10: «partiya
 * nomi yonida mashina nomi ham korinsin»). The select is narrow (`!w-40`, about
 * thirteen characters), so a closed select shows «TAS-012 [01A1» — the chosen
 * target's whole name is printed in the summary, which wraps; every option
 * reads the truck with its plate while its VALUE stays the truck id.
 *
 * Literals by hand, never computed through `truckName` (#1115): the plate is
 * printed as typed, trimmed and collapsed; a truck with no plate reads as its
 * code alone.
 */

vi.mock('@/app/(protected)/finance/actions', () => ({ moveChargeAction: async () => ({ ok: true }) }));

import { MoveChargeForm } from '@/app/(protected)/finance/move-charge-form';

const uz = JSON.parse(readFileSync('messages/uz.json', 'utf8'));

const render = (targets: { batchId: string; code: string; plate: string | null }[], label: string | null) =>
  renderToStaticMarkup(
    h(NextIntlClientProvider, {
      locale: 'uz',
      messages: uz,
      timeZone: 'Asia/Tashkent',
      children: h(MoveChargeForm, {
        txId: 'tx-1',
        clientId: 'c-1',
        amount: 100,
        currency: 'USD',
        fromBatchId: null,
        targets,
        label,
      }),
    }),
  );

describe('«🚚 Ko‘chirish» names every truck with its plate', () => {
  const targets = [
    { batchId: 'b-tas', code: 'TAS-012', plate: '  01A 123BC ' },
    { batchId: 'b-yw', code: 'YW-013', plate: null },
  ];

  it('each option reads «code [plate]», its value the truck id; a truck with no plate reads its code', () => {
    const html = render(targets, null);
    expect(html).toContain('<option value="b-tas" selected="">TAS-012 [01A 123BC]</option>');
    expect(html).toContain('<option value="b-yw">YW-013</option>');
  });

  it('the summary prints the CHOSEN target whole (the first, before any choice), past the narrow select', () => {
    const html = render(targets, null);
    expect(html).toMatch(/data-testid="move-charge-chosen">\s*→ TAS-012 \[01A 123BC\]<\/span>/);
  });

  it('the label names the price’s own truck with its plate, as the caller printed it', () => {
    const html = render([{ batchId: 'b-yw', code: 'YW-013', plate: null }], 'YW-010 [40B777AA] · B-00123');
    expect(html).toMatch(/data-testid="move-charge-label">\s*· YW-010 \[40B777AA\] · B-00123 · 100\.00 USD<\/span>/);
    // A plate-less target: the chosen line is the bare code, never «YW-013 []».
    expect(html).toMatch(/data-testid="move-charge-chosen">\s*→ YW-013<\/span>/);
    expect(html).not.toContain('[]');
  });
});
