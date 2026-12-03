/**
 * The after-papers message (0153, docs/TAX-REFUND-BITIMSIZ.md §J3): a prixod's
 * «🧾 Tax refund» changed (either direction) while its cartons ride a truck whose
 * papers were already sent to the agent — the truck's logists and VED
 * (`taxRefundOfficeFor`) are told, type `TaxRefundTruck`, so the papers are
 * re-downloaded and re-sent. Called by the writer AFTER its commit, in its own
 * catch: a failed message never undoes the tick.
 *
 * KERNEL STUB — the reminder package (P1b) writes the body; the writer package
 * (P1a) calls it. Its signature is the contract between them.
 */
export async function notifyTaxRefundAfterPapers(input: {
  receiptId: string;
  /** The new answer: true = ticked, false = unticked. */
  on: boolean;
  actorId: string;
}): Promise<void> {
  void input;
}
