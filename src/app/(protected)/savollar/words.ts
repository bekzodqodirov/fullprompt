import type { getTranslations } from 'next-intl/server';
import type { QuestionRow } from '@/modules/wms/receipts/questions';
import type { TurnFace } from '../receipts/[id]/turn-lines';

type T = Awaited<ReturnType<typeof getTranslations<'savollar'>>>;

/** «Navbat: Dilnoza (sotuvchi) — 2 kun kechikdi» — one sentence for the card and the list. */
export function turnFace(row: QuestionRow, t: T): TurnFace {
  if (row.turn === 'done') return { text: `✅ ${t('turnDone')}`, tone: 'good' };
  const who =
    row.turn === 'ask'
      ? row.askerId
        ? t('whoSeller', { name: row.askerName ?? '' })
        : row.clerks.length > 0
          ? t('whoClerk', { name: row.clerks.join(', ') })
          : t('whoClerkNobody')
      : row.vedName
        ? row.insteadOf
          ? t('whoVedInstead', { name: row.vedName, away: row.insteadOf })
          : t('whoVed', { name: row.vedName })
        : t('whoVedNobody');
  const due = row.late > 0 ? t('late', { n: row.late }) : t('inTime');
  return { text: `${t('turn')}: ${who} · ${due}`, tone: row.late > 0 ? 'bad' : 'warn' };
}

/** What the person whose turn it is still owes — never the next one's work: «tarkib» on a seller's row is not his. */
export function missing(row: QuestionRow, t: T): string[] {
  const label = { goods: t('short.goods'), customs: t('short.customs'), tax: t('short.tax'), special: t('short.special') };
  if (row.turn === 'ask') return row.unasked.map((key) => label[key]);
  return [
    ...(row.noTarkib > 0 ? [t('short.tarkib')] : []),
    ...(row.noCode > 0 ? [t('short.code')] : []),
  ];
}
