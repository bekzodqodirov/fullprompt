import { botActorFor } from '../../platform/telegram/staff-bot';
import { hitWords } from '../agent/card';
import { pressSend, rejectDraft, type Press } from './decide';

const WORDS: Record<Press['outcome'], string> = {
  sent: '✅ Xat yuborildi',
  unsure: '❔ Xat ketgan-ketmagani noma’lum — pochtaning «Yuborilganlar» bo‘limini tekshiring',
  forbidden: 'Bu sizning huquqingizda emas',
  gone: 'Bu javob allaqachon hal qilingan',
  moved: 'Mijoz yana yozdi — yangi javob tayyorlanmoqda',
  empty: 'Javob matni yo‘q — sahifada yozing',
  too_long: 'Javob juda uzun — sahifada qisqartiring',
  blocked: '⛔ Yuborilmadi',
  price_moved: '⚠ Yuborilmadi: tarif o‘zgardi — sahifada «Qayta yozdirish»ni bosing',
  money_stopped: '⚠ Yuborilmadi: AI narx aytishi to‘xtatilgan («Huquqlar»)',
  not_configured: '⚠ Yuborilmadi: pochta ulanmagan',
  calc_refused: '⚠ Yuborilmadi: hisoblatish VEDga tushmadi — sahifada qayta urinib ko‘ring',
  later: '⚠ Yuborilmadi: pochta serveri javob bermadi — birozdan keyin qayta bosing',
  login: '⚠ Yuborilmadi: pochta login yoki parolni qabul qilmadi',
  refused: '⚠ Yuborilmadi: pochta serveri xatni qabul qilmadi (manzil noto‘g‘ri bo‘lishi mumkin)',
  busy: 'Hozir yangi javob yozilmoqda',
};
/** After these the card has nothing left to press. */
const SETTLED: ReadonlySet<Press['outcome']> = new Set(['sent', 'unsure', 'gone', 'moved']);

/** A press under a letter's card. The presser comes from the chat, never from the button. */
export async function mailPress(chatId: bigint, draftId: string, send: boolean): Promise<{ line: string; settled: boolean }> {
  const actor = await botActorFor(chatId);
  if (!actor) return { line: 'Ulanmagan', settled: false };
  const ctx = { actorId: actor.id, ip: null, userAgent: 'telegram' };
  if (!send) {
    const r = await rejectDraft(draftId, actor, ctx);
    return { line: r === 'done' ? `❌ Javob berilmaydi — ${actor.fullName}` : WORDS[r], settled: r !== 'forbidden' };
  }
  const p = await pressSend({ draftId, actor }, ctx);
  const why = p.hits && p.hits.length > 0 ? `: ${p.hits.map(hitWords).join('; ')}` : '';
  return { line: `${WORDS[p.outcome]}${why}${p.outcome === 'sent' ? ` — ${actor.fullName}` : ''}`, settled: SETTLED.has(p.outcome) };
}
