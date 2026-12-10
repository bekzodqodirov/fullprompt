// FIRST: the components compile to the classic `React.createElement`.
import '../fixtures/react-global';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { labelList, TRUCKS_SLOT, TruckLabels, WithTruckLabels } from '@/components/truck-labels';
import { TruckName } from '@/components/truck-name';

/**
 * The owner, 2026-12-10: «partiya nomi yonida mashina nomi ham korinsin».
 * The cargo screens name a truck with its plate beside the code — and the
 * places where that must NOT happen stay as they were. Every literal is typed
 * out, never computed through `truckName` (#1115).
 */
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const read = (path: string) => strip(readFileSync(path, 'utf8'));
const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('a list of trucks is drawn as nowrap units (design R9)', () => {
  it('each «CODE [plate]» is one unbreakable unit, the «, » BETWEEN them where a line may break', () => {
    // Inside the next unit the comma made the whole list one unbreakable run
    // (no break is allowed before a comma) and a long list widened the page
    // past 360 px — the review's SCR-1.
    const html = renderToStaticMarkup(h(TruckLabels, { labels: ['KAS-012 [01A123BC]', 'YW-013 [40B777AA]'] }));
    expect(html).toBe(
      '<span class="whitespace-nowrap">KAS-012 [01A123BC]</span>' +
        ', <span class="whitespace-nowrap">YW-013 [40B777AA]</span>',
    );
  });

  it('<TruckName lead> prints its «, » outside the unit too', () => {
    const html = renderToStaticMarkup(h(TruckName, { code: 'YW-013', plate: '40B777AA', lead: ', ' }));
    expect(html).toBe(
      ', <span class="whitespace-nowrap ">YW-013<span class="font-mono text-ink-500" data-testid="truck-plate"> [40B777AA]</span></span>',
    );
  });

  it('a sentence keeps its words and draws its truck slot as the units', () => {
    const sentence = `Ждём из пути: GS777-A · 3 кор. (${TRUCKS_SLOT})`;
    const html = renderToStaticMarkup(
      h(WithTruckLabels, { text: sentence, labels: ['KAS-020 [01A123BC]', 'KAS-021'], empty: '—' }),
    );
    expect(text(html)).toBe('Ждём из пути: GS777-A · 3 кор. (KAS-020 [01A123BC], KAS-021)');
    expect(html).toContain('<span class="whitespace-nowrap">KAS-020 [01A123BC]</span>');
    // No trucks: the sentence's own placeholder for «none».
    expect(text(renderToStaticMarkup(h(WithTruckLabels, { text: sentence, labels: [], empty: '—' })))).toBe(
      'Ждём из пути: GS777-A · 3 кор. (—)',
    );
  });

  it('a snapshot cached before the arrays still draws (a string), and empty is empty', () => {
    expect(labelList(['KAS-012 [01A123BC]'])).toEqual(['KAS-012 [01A123BC]']);
    expect(labelList('KAS-012, YW-013')).toEqual(['KAS-012, YW-013']);
    expect(labelList('')).toEqual([]);
    expect(labelList(undefined)).toEqual([]);
  });
});

describe('the truck card header: the plate is a chip BESIDE the name, never in it', () => {
  const form = read('src/app/(protected)/batches/[id]/batch-code-form.tsx');
  const card = read('src/app/(protected)/batches/[id]/batch-card.tsx');

  it('the h1 is the bare code — every spec and reader takes the code from it', () => {
    expect(form).toContain('const heading = <h1 className="font-mono text-xl font-extrabold text-brand-700">{code}</h1>;');
  });

  it('the chip follows the heading in the closed and the road branches, and only there', () => {
    expect(form).toContain('<span className="chip-neutral font-mono" data-testid="batch-plate">');
    expect(form).toContain('const shownPlate = truckNameParts(code, plate).plate;');
    expect([...form.matchAll(/\{heading\}\s*\{plateChip\}/g)]).toHaveLength(2);
    // The loading-mode input replaces the heading — no chip beside an input.
    const loading = form.slice(form.lastIndexOf("if (mode === 'loading') {"), form.indexOf('const normalized ='));
    expect(loading).toContain('data-testid="batch-code-input"');
    expect(loading).not.toContain('plateChip');
  });

  it('the CAS value stays the bare code (a label there refuses every rename)', () => {
    expect(form).toContain('<input type="hidden" name="seenCode" value={code} />');
    expect(card).toMatch(/code=\{batch\.code\}\s*plate=\{batch\.vehiclePlate\}/);
  });
});

describe('the customer never gets the plate (design R5)', () => {
  const cabinet = read('src/modules/wms/client-cabinet/service.ts');

  it('IssuedLeg — the Mini App\'s and the bot\'s history leg — has no plate field', () => {
    const leg = cabinet.slice(cabinet.indexOf('export interface IssuedLeg {'), cabinet.indexOf('export interface IssuedLotView'));
    expect(leg).toContain('batchCode: string;');
    expect(leg).not.toMatch(/plate|vehicle/i);
  });

  it('the history reader selects no plate — the staff card resolves it office-side (history-refs.ts)', () => {
    const page = cabinet.slice(
      cabinet.indexOf('export async function issuedHandoversPage('),
      cabinet.indexOf('export async function paidHistory('),
    );
    expect(page.length).toBeGreaterThan(500);
    expect(page).not.toMatch(/vehicle_plate|vehiclePlate/);
    expect(read('src/modules/wms/client-card/history-refs.ts')).toContain('plate: batches.vehiclePlate,');
  });
});
