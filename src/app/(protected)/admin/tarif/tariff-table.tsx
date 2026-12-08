import { bandPriceLabel, type TariffListBand } from '@/modules/wms/calc/tariff-rule';

/**
 * One tariff list as a table — the admin page and the VED's read-only copy draw the same one (D7), so «dan – gacha ·
 * narx / birlik» cannot read differently on the two screens.
 */
export function TariffTable({
  bands,
  labels,
  testid,
  markAt = null,
}: {
  bands: readonly TariffListBand[];
  labels: { from: string; to: string; price: string };
  testid: string;
  /** A density two bands both cover: both rows are marked, so the leftover is found without counting (judge OWN-3). */
  markAt?: number | null;
}) {
  const covers = (b: TariffListBand) =>
    markAt !== null && Math.ceil(b.min) <= markAt && (b.max === null || markAt <= Math.floor(b.max));
  return (
    <div className="table-wrap overflow-x-auto">
      <table className="w-full text-sm" data-testid={testid}>
        <thead>
          <tr className="border-b border-line text-left text-2xs uppercase text-ink-500">
            <th className="p-1.5 text-right">{labels.from}</th>
            <th className="p-1.5 text-right">{labels.to}</th>
            <th className="p-1.5 text-right">{labels.price}</th>
          </tr>
        </thead>
        <tbody>
          {bands.map((b) => (
            <tr
              key={b.min}
              className={`border-b border-line/60 ${covers(b) ? 'bg-warn/10 text-warn' : ''}`}
              data-testid="tariff-band"
              data-overlap={covers(b) ? 'true' : undefined}
            >
              <td className="p-1.5 text-right font-mono tabular-nums">{b.min}</td>
              <td className="p-1.5 text-right font-mono tabular-nums">{b.max ?? '∞'}</td>
              <td className="p-1.5 text-right font-mono tabular-nums">{bandPriceLabel(b)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
