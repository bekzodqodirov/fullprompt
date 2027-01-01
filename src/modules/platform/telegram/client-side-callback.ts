/**
 * The client's own buttons about customs and the invoice (0183): `yq:<o|c|i>:<receipt id>` — o «pod klyuch», c «o'zim
 * qilaman», i «invoysni yuborish». Pure; built in menu-button.ts, heard in client-side-door.ts. What a press may do is
 * judged there, by the chat.
 */
export const CLIENT_SIDE_PREFIX = 'yq:';
const SHAPE = /^yq:([oci]):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
export type ClientSideOp = 'o' | 'c' | 'i';

export function clientSideCallback(op: ClientSideOp, receiptId: string): string | null {
  const data = `${CLIENT_SIDE_PREFIX}${op}:${receiptId.toLowerCase()}`;
  return SHAPE.test(data) ? data : null;
}
export function parseClientSide(data: string): { op: ClientSideOp; receiptId: string } | null {
  const m = SHAPE.exec(data);
  return m ? { op: m[1] as ClientSideOp, receiptId: m[2]! } : null;
}
