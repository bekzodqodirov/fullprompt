import { redirect } from 'next/navigation';

/**
 * «Ruxsatlar» — gone since 2026-12-22 (docs/YUK-BERISH.md §6): the owner took
 * the counter's ban away, so there is nothing to permit. The address stays
 * because it was printed under every request in the deciders' Telegram.
 */
export default function ApprovalsPage() {
  redirect('/');
}
