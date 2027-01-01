import type { getTranslations } from 'next-intl/server';
import type { QuestionRow } from '@/modules/wms/receipts/questions';
import type { Owed, Owner } from '@/modules/wms/receipts/question-rules';
import type { TurnFace } from '../receipts/[id]/turn-lines';

type T = Awaited<ReturnType<typeof getTranslations<'savollar'>>>;

/**
 * One line per person who owes something — «❌ Tayyor emas · Dilnoza (sotuvchi): rastamojka · tax refund javobi · 2 kun
 * kechikdi» — or the one green «✅ Tayyor». The same words on the card and on the list.
 */
export function turnFaces(row: QuestionRow, t: T): TurnFace[] {
  if (row.owed.length === 0) return [{ text: `✅ ${t('ready')}`, tone: 'good' }];
  const step: Record<Owed['step'], string> = {
    goods: t('short.goods'),
    customs: t('short.customs'),
    tax: t('short.tax'),
    special: t('short.special'),
    fix: t('short.fix'),
    tarkib: t('short.tarkib'),
    code: t('short.code'),
    papers: t('short.papers', { n: row.papers.filter((item) => item.open).length }),
    invoice: t('short.invoice'),
    refund: t('short.refund'),
    objection: t('short.objection'),
  };
  const who: Record<Owner, string> = {
    ask: row.askerId ? t('whoSeller', { name: row.askerName ?? '' }) : row.clerks.length > 0 ? t('whoClerk', { name: row.clerks.join(', ') }) : t('whoClerkNobody'),
    ved: row.vedName
      ? row.insteadOf ? t('whoVedInstead', { name: row.vedName, away: row.insteadOf }) : t('whoVed', { name: row.vedName })
      : t('whoVedNobody'),
    logist: t('whoLogist'),
  };
  const owners = [...new Set(row.owed.map((one) => one.owner))];
  return owners.map((owner, i) => {
    const steps = row.owed.filter((one) => one.owner === owner).map((one) => step[one.step]).join(' · ');
    // The deadline is the first owner's: the others' work runs beside it.
    const late = i === 0 && row.late > 0;
    return {
      text: `${i === 0 ? `❌ ${t('notReady')} · ` : ''}${who[owner]}: ${steps}${late ? ` · ${t('late', { n: row.late })}` : ''}`,
      tone: late ? 'bad' : 'warn',
    };
  });
}
