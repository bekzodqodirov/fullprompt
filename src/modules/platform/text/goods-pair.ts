import { splitLabelCount } from './label-count';

/**
 * One lot's goods in both languages — «键盘 (Клавиатура +2)» — for every cell,
 * paper and message that prints the pair. The Chinese half alone when there is
 * no Russian one; the RUSSIAN half alone when the Chinese is only its echo: a
 * tarkib's good whose Chinese name is not known yet hands its own name over
 * (`lotZhShownSql`), and «Клавиатура (Клавиатура +2)» says one thing twice.
 * Pure: the browser, platform and wms share it.
 */
export function goodsPair(zh: string, ru: string | null | undefined): { zh: string | null; ru: string | null } {
  const shown = ru?.trim() ? ru : null;
  if (shown !== null && splitLabelCount(shown).name.trim() === zh.trim()) return { zh: null, ru: shown };
  return { zh, ru: shown };
}

export function goodsPairText(zh: string, ru: string | null | undefined): string {
  const pair = goodsPair(zh, ru);
  if (pair.zh === null) return pair.ru ?? '';
  return pair.ru === null ? pair.zh : `${pair.zh} (${pair.ru})`;
}
