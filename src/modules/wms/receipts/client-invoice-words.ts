import { truckName } from '../../platform/text/truck-name';
import { taxRefundDayMonth } from './tax-refund-words';

/** The attachment type of a client's own invoice; `entity_id` = the prixod. Import-free enough for the browser. */
export const CLIENT_INVOICE_TYPE = 'client_invoice';

/** The after-papers message of «invoysni mijoz o'zi beradi» — both directions (docs/TARKIB-XITOYCHA.md §3). */
export function clientInvoiceAfterPapersText(input: {
  code: string;
  number: string | null;
  on: boolean;
  truckCode: string;
  truckPlate: string | null;
  sentToAgentAt: string;
  link: string;
}): string {
  const head = input.number ? `${input.code} (${input.number})` : input.code;
  return [
    `📄 ${head}: «invoysni mijoz o‘zi beradi» belgisi ${input.on ? 'qo‘yildi, yuki bizning invoysdan chiqdi' : 'olib tashlandi, yuki bizning invoysga qaytdi'} — ${truckName(input.truckCode, input.truckPlate)} hujjatlari agentga ${taxRefundDayMonth(input.sentToAgentAt)} yuborilgan, invoysni qayta yuklab, agentga qayta yuboring`,
    `🔗 ${input.link}`,
  ].join('\n');
}

/** New cargo of a client whose invoice already stands on another prixod: a question, never a mark (2026-12-26). */
export function clientInvoiceAskText(input: {
  code: string;
  number: string | null;
  invoices: { number: string; prixods: number }[];
  link: string;
}): string {
  const head = input.number ? `${input.code} (${input.number})` : input.code;
  const standing = input.invoices.map((i) => `${i.number} (${i.prixods} ta prixod)`).join(', ');
  return [
    `📄 ${head} keldi. Shu mijozning o‘z invoysi bor: ${standing}.`,
    'Bu yuk ham o‘sha invoysga kiradimi? Kirsa, prixod kartasida ulab qo‘ying.',
    `🔗 ${input.link}`,
  ].join('\n');
}
