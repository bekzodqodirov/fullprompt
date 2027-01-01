import { mayOpenBatchVed } from '../batches/card-door';

/**
 * The Bojxona tab's audience is the composition's writer — one rule
 * (`ved.docs ∨ plans.manage`). `receipts.edit` is NOT widened: the warehouse
 * that cannot re-sticker does not state a customs composition either.
 */
export function mayWriteComposition(permissions: Parameters<typeof mayOpenBatchVed>[0]): boolean {
  return mayOpenBatchVed(permissions);
}
