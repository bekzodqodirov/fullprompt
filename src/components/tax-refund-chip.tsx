/**
 * «🧾 Tax refund» on a row of cargo (0153, his 1b — the whole PRIXOD;
 * docs/TAX-REFUND-BITIMSIZ.md §2.4). One look for every screen that draws it —
 * the card, /receipts, /stock, the plan editor and view, the loading screen,
 * the truck's «Ichidagilar» — so a planner, a loader and an office reader see
 * one mark. Green, the papers' own colour for the mark (§J0.1); plain text,
 * never a link (it sits inside a row button on the plan editor and inside a
 * code link nowhere — the screens draw it as a SIBLING). The label comes from
 * the caller's bundle (`taxRefund.chip`), so the server and the client
 * screens share it. Literal classes: Tailwind compiles only what it sees.
 */
export function TaxRefundChip({ label, testId = 'tax-refund-chip' }: { label: string; testId?: string }) {
  return (
    <span data-testid={testId} className="chip-good whitespace-nowrap font-sans">
      🧾 {label}
    </span>
  );
}
