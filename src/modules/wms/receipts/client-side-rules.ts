/** The client's side of a prixod (0183) — the shapes and the words' choices, pure: the push, the cabinet and the card read one. */

/** A file the client sent as his invoice, before a colleague has looked at it; `entity_id` = the prixod. */
export const CLIENT_INVOICE_OFFER_TYPE = 'client_invoice_offer';

export interface ClientSide {
  receiptId: string;
  number: string | null;
  clientId: string;
  /** The staff's answer — the prixod's own fact. */
  customs: 'ours' | 'client' | null;
  /** What the client chose, still unconfirmed. */
  said: 'ours' | 'client' | null;
  invoice: 'given' | 'checking' | 'missing';
  offers: number;
  /** Cargo still in China: only then is anything asked of him. */
  open: boolean;
  /** He has a chat with the bot. */
  linked: boolean;
}

/** He picks who clears customs: nobody of ours has answered it. */
export const mayChoose = (side: ClientSide): boolean => side.open && side.customs === null;

/** His invoice matters: customs are his, by our answer or by his own. */
export const wantsInvoice = (side: ClientSide): boolean => (side.customs ?? side.said) === 'client';
export const asksInvoice = (side: ClientSide): boolean => side.open && wantsInvoice(side) && side.invoice === 'missing';
