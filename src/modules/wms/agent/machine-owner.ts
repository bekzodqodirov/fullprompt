/**
 * «May the machine touch this card?» (SPEC-P2-v2 K3) — ONE predicate, pure, asked by every act the AI does by
 * itself on a card: the calculation it submits (`calc_foreign`, §1.1), the VED price it states (§2.3), the offer it
 * writes onto a card (§2.4) and the funnel stage it moves (§3.2). A colleague's lead, deal or client is never the
 * machine's: his ✅ may still act there, the machine never does.
 *
 *   lead   — its owner is nobody, or one of the hands;
 *   deal   — its owner AND its client's seller are each nobody, or one of the hands;
 *   client — its seller is nobody, or one of the hands.
 *
 * The HANDS are `machineHands(holder)` (platform/settings/agent-seat.ts): the holder, and beside an AI number every
 * other number the AI has had — what the old SIM won stays the machine's after a move to the reserve.
 *
 * The holder is the account the reply left from — `agent_config.owner_user_id` at the moment of the act; the stage
 * mover passes the OUTBOX row's `manager_user_id`, since `setAgentOwner` may have moved the config since (crm 1).
 */
export type MachineCard =
  | { kind: 'lead'; ownerId: string | null }
  | { kind: 'deal'; ownerId: string | null; clientSellerId: string | null }
  | { kind: 'client'; sellerId: string | null };

const mineOrNobody = (id: string | null, hands: readonly string[]) => id === null || hands.includes(id);

export function machineMayTouch(card: MachineCard, hands: readonly string[]): boolean {
  switch (card.kind) {
    case 'lead':
      return mineOrNobody(card.ownerId, hands);
    case 'deal':
      return mineOrNobody(card.ownerId, hands) && mineOrNobody(card.clientSellerId, hands);
    case 'client':
      return mineOrNobody(card.sellerId, hands);
  }
}
