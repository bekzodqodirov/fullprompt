import ExcelJS from 'exceljs';
import type { CompanyMoneySight } from '../finance/scope';
import type { CostSight } from '../costing/cost-sight';
import { tillView } from '../costing/cost-sight';
import { payerNameFor, REGISTER_XLSX_CAP, spendRegister, spendTarget, type SpendFilters, type SpendRow } from './sarflar';
import { partnerMoney, partnerMoves, type PartnerDirection, type PartnerMoneyRow } from './partner-money';
import { mayPickTill } from './till-door';
import { truckName } from '@/modules/platform/text/truck-name';

/** The words the file prints, handed in by the route in the reader's language. */
export interface SpendXlsxLabels {
  title: string;
  date: string;
  book: string;
  type: string;
  amount: string;
  currency: string;
  where: string;
  warehouse: string;
  payer: string;
  author: string;
  bookCost: string;
  bookExpense: string;
  kassa: string;
  /** «{shown} of {total}» when the file is a slice. */
  sliced: (shown: number, total: number) => string;
  payerWord: (row: SpendRow) => string;
  partners: { sheet: string; name: string; gave: string; got: string; charged: string; direct: string; balance: string };
  moves: { sheet: string; direction: string; kassa: string; client: string; note: string };
  balanceWord: (row: PartnerMoneyRow) => string;
  directionWord: (direction: PartnerDirection) => string;
}

/**
 * The register as a file (§1.6, §8.4): the page's OWN reader over the page's
 * own validated filters — never `buildExpensesXlsx`'s row reader — capped at
 * 5000 rows with the uncapped total printed, because a file that silently
 * stops is read as the whole period. Every sight is REQUIRED: a file carrying
 * a row the screen hid is a leak with a filename (#490).
 */
export async function buildSpendXlsx(
  sight: CompanyMoneySight,
  period: { from: string; to: string },
  filters: SpendFilters,
  reader: { id: string; seesStaff: boolean; expenseRows: boolean; costs: CostSight; permissions: ReadonlySet<string> },
  labels: SpendXlsxLabels,
  direction: PartnerDirection | null = null,
): Promise<Buffer> {
  const { rows, total } = await spendRegister(sight, period, filters, reader, { limit: REGISTER_XLSX_CAP, offset: 0 });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sarflar');
  sheet.addRow([`${labels.title} · ${period.from} … ${period.to}`]).font = { bold: true, size: 13 };
  if (total > rows.length) sheet.addRow([labels.sliced(rows.length, total)]).font = { italic: true };
  const head = sheet.addRow([
    labels.date,
    labels.book,
    labels.type,
    labels.amount,
    labels.currency,
    'USD',
    labels.where,
    labels.warehouse,
    labels.payer,
    labels.author,
  ]);
  head.font = { bold: true };
  sheet.columns = [
    { width: 12 },
    { width: 14 },
    { width: 24 },
    { width: 14 },
    { width: 9 },
    { width: 14 },
    // «Qayerga» holds «TAS-012 [01A123BC]» — a plate is up to twenty
    // characters, and at 18 it was the part Excel cut (the next cell is the
    // warehouse). Widened in place: a reader finds the columns by position.
    { width: 30 },
    { width: 16 },
    { width: 24 },
    { width: 22 },
  ];
  for (const row of rows) {
    const target = spendTarget(row);
    const till = row.book === 'cost' ? tillView(reader.permissions, row) : null;
    const kassaName = till?.paidFromTill ? (till.accountName ?? labels.kassa) : row.book === 'expense' ? row.accountName : null;
    sheet.addRow([
      row.day,
      row.book === 'cost' ? labels.bookCost : labels.bookExpense,
      row.typeName,
      Number(row.amount),
      row.currency,
      row.usd === null ? '' : Number(row.usd),
      target ? truckName(target.code, target.plate) : '',
      row.warehouseName ?? '',
      kassaName ?? payerNameFor(row, reader.seesStaff) ?? labels.payerWord(row),
      row.authorName ?? '',
    ]);
  }
  await addPartnerSheets(workbook, sight, period, filters, reader, labels, direction);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/**
 * The counterparties beside the register (§10): one row each, then the
 * movements behind them — the page's own readers, so the staff accounts and
 * the kassa names are withheld from the file exactly as they are on screen.
 * A chosen counterparty narrows both sheets; the other filters are the
 * spending's own and say nothing about a payment.
 */
async function addPartnerSheets(
  workbook: ExcelJS.Workbook,
  sight: CompanyMoneySight,
  period: { from: string; to: string },
  filters: SpendFilters,
  reader: { seesStaff: boolean; permissions: ReadonlySet<string> },
  labels: SpendXlsxLabels,
  direction: PartnerDirection | null,
): Promise<void> {
  const seesKassa = mayPickTill(reader.permissions);
  const [money, moves] = await Promise.all([
    partnerMoney(sight, period, { seesStaff: reader.seesStaff }),
    partnerMoves(
      sight,
      period,
      { seesStaff: reader.seesStaff, seesKassa, partnerId: filters.partnerId, direction },
      { limit: REGISTER_XLSX_CAP, offset: 0 },
    ),
  ]);
  const p = labels.partners;
  const sheet = workbook.addWorksheet(p.sheet);
  sheet.addRow([`${p.sheet} · ${period.from} … ${period.to}`]).font = { bold: true, size: 13 };
  sheet.addRow([p.name, labels.type, `${p.gave}, $`, `${p.got}, $`, `${p.charged}, $`, `${p.direct}, $`, `${p.balance}, $`, '']).font = {
    bold: true,
  };
  sheet.columns = [30, 20, 14, 14, 24, 26, 16, 26].map((width) => ({ width }));
  for (const row of money.rows) {
    if (filters.partnerId && row.id !== filters.partnerId) continue;
    sheet.addRow([
      row.name,
      row.typeName,
      row.gaveUsd,
      row.gotUsd,
      row.chargedUsd,
      row.offsetUsd,
      row.balanceUsd,
      labels.balanceWord(row),
    ]);
  }

  const m = labels.moves;
  const list = workbook.addWorksheet(m.sheet);
  list.addRow([`${m.sheet} · ${period.from} … ${period.to}`]).font = { bold: true, size: 13 };
  if (moves.total > moves.rows.length) {
    list.addRow([labels.sliced(moves.rows.length, moves.total)]).font = { italic: true };
  }
  list.addRow([labels.date, p.name, m.direction, labels.amount, labels.currency, 'USD', m.kassa, m.client, m.note]).font = {
    bold: true,
  };
  list.columns = [12, 30, 24, 14, 9, 14, 20, 12, 40].map((width) => ({ width }));
  for (const row of moves.rows) {
    list.addRow([
      row.day,
      row.partnerName,
      labels.directionWord(row.direction),
      Number(row.amount),
      row.currency,
      row.usd,
      row.accountName ?? '',
      row.clientCode ?? '',
      row.note ?? '',
    ]);
  }
}
