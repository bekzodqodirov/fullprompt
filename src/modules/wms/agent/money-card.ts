import { eq } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { clients } from '@/modules/platform/db/schema';
import { actorGrants } from '@/modules/platform/rbac/authorize';
import { mayOpenClientLedger } from '../finance/scope';
import { dollarsWords } from './calc-markup';
import { concessionOfCase } from './concession';
import { CLAIM_QUESTION, CONCESSION_QUESTION, DEBT_QUESTION } from './money-asks';
import type { CardSight } from './speakers';

/** What a money question's card says besides the question (stage 6): each line by what THIS reader may see. */
export interface MoneyCard {
  lines: string[];
  /** The percents to press — only for somebody who sees the price they are taken from. */
  discount?: { pcts: number[] };
}

const NONE: MoneyCard = { lines: [] };

export async function moneyCardFor(
  readerId: string,
  facts: { caseId: string; question: string; topic: string; clientId: string | null; status: string },
  sight: CardSight,
  role: 'pair' | 'colleague',
): Promise<MoneyCard> {
  const base = (process.env.APP_URL ?? '').replace(/\/$/u, '');
  if (facts.question === CONCESSION_QUESTION) {
    const c = await concessionOfCase(facts.caseId);
    if (!c) return NONE;
    if (sight === 'none') return { lines: ['💸 chegirma so‘rovi bor — rahbar ko‘radi'] };
    const told = dollarsWords(BigInt(Math.floor(c.told)));
    if (c.status === 'given' && c.newTotal !== null) {
      return { lines: [`✅ ${c.givenPct} % berildi: yangi narx ${dollarsWords(BigInt(Math.floor(c.newTotal)))} $ (aytilgani ${told} $)`] };
    }
    if (c.status === 'refused') return { lines: [`✖ Chegirma berilmadi — narx ${told} $`] };
    return {
      lines: [`💸 Chegirma so‘rayapti · aytilgan narx ${told} $`],
      ...(facts.status === 'open' && c.status === 'asked' && role === 'pair' && c.pcts.length > 0 ? { discount: { pcts: c.pcts.slice(0, 2) } } : {}),
    };
  }
  if (facts.question === CLAIM_QUESTION) {
    const { claimOfCase } = await import('../finance/payment-claims');
    const c = await claimOfCase(facts.caseId);
    if (!c) return NONE;
    const lines = [`🧾 To‘lov cheki${c.attachmentId ? ' (rasm bor)' : ''} · mijoz aytgani: ${c.saidAmount ?? 'summa yozilmagan'}`];
    if (c.status === 'matched') lines.push('✅ Buxgalter: to‘lov topildi — mijozga yozing');
    if (c.status === 'rejected') lines.push(`✖ Buxgalter: topilmadi — ${c.rejectReason ?? ''}`);
    const grants = await actorGrants(readerId);
    if (base !== '' && c.status === 'open' && grants.permissions.has('finance.view')) lines.push(`Cheklar: ${base}/finance/reestr#cheklar`);
    return { lines };
  }
  if (facts.question === DEBT_QUESTION && facts.clientId) {
    const [client] = await db.select({ salesManagerId: clients.salesManagerId }).from(clients).where(eq(clients.id, facts.clientId));
    if (!client || !mayOpenClientLedger({ id: readerId, ...(await actorGrants(readerId)) }, client)) return { lines: ['🙏 Qarzga so‘rayapti'] };
    const { clientBalanceUsd } = await import('../finance/service');
    const owed = await clientBalanceUsd(facts.clientId);
    return {
      lines: [
        `🙏 Qarzga so‘rayapti · hozirgi qarzi: ${owed > 0 ? `${owed.toFixed(2)} $` : 'yo‘q'}`,
        ...(base !== '' ? [`📝 Va’da yozish: ${base}/finance/${facts.clientId}`] : []),
      ],
    };
  }
  return NONE;
}
