import type { CaseAnswerRefusal, CaseRefused } from './case-answer';
import { COLLEAGUE_ANSWER_MAX } from './colleague';
import { topicSpec, type AgentTopic } from './designations';
import { answerContactWords } from './owner-answer';

/**
 * Every sentence a COLLEAGUE outside the pair reads at the answer doors (stage 3a P2) — the bot's and `/ai-savollar`'s.
 * Apart from the pair's (`CASE_ANSWER_WORDS`) for one reason: theirs send the reader to «🙋 Suhbat meniki» and to the AI
 * sotuvchi page, and he has neither (judged P2-4). His one way out is «↪️ Meniki emas».
 */

const WAY_OUT = 'Javob bera olmasangiz — «↪️ Meniki emas»ni bosing.';

export function colleaguePrompt(topic: AgentTopic): string {
  const how =
    topicSpec(topic).mode === 'verbatim'
      ? 'faqat karta raqami va egasining ismi — mijozga yozganingizdek boradi.'
      : 'faqat faktni yozing, mijozga AI o‘zi uning tilida yozadi. Narx yozmang — narx hisoblash orqali beriladi.';
  return `✍️ Javobni SHU BOTGA yozing (shu xabarga reply qilib yoki 30 daqiqa ichida oddiy xabar bilan) — ${how} ${WAY_OUT}`;
}

/** His answer taken: does it go as the AI writes it, or past the pair first. */
export const COLLEAGUE_TAKEN = '✅ Javobingiz qabul qilindi — AI mijozga yozadi.';
export const COLLEAGUE_TAKEN_PAIR_FIRST = '✅ Javobingiz qabul qilindi — avval rahbar tasdiqlaydi, keyin mijozga ketadi.';
export const COLLEAGUE_TAKEN_FIGURE = '✅ Javobingiz qabul qilindi — javobda raqam bor, avval rahbar tasdiqlaydi.';

/** His answer did not reach the customer (judged L9): one line, no button — what to do about it is the pair's. */
export const COLLEAGUE_ANSWER_FAILED = 'Javobingiz mijozga ketmadi — rahbar ko‘radi.';

/** …and when the question is over: a person of ours has written, or the customer's line is too old for any reply. */
export const COLLEAGUE_ANSWER_ENDED = 'Javobingiz mijozga ketmadi — savol yopildi.';

/** He wrote again after his answer was taken: the pair were sent both texts, the customer neither of the second. */
export const COLLEAGUE_SECOND_SEEN = 'Bu matningiz mijozga ketmadi — rahbarga yuborildi.';

export const RELEASED_WORDS = '↪️ Qaytarildi — savol boshqa xodimga yoki rahbarga o‘tadi.';

const WORDS: Record<Exclude<CaseAnswerRefusal, 'contact' | 'colleague_money' | 'not_live'>, string> = {
  not_ready: 'Server hali yangilanmagan — keyinroq yozing.',
  not_found: 'Savol topilmadi.',
  agent_off: 'AI sotuvchi hozir o‘chiq — javobingiz mijozga yozilmaydi.',
  not_question: 'Bu karta savol emas — unga javob yozilmaydi.',
  empty: 'Javob bo‘sh — faktni yozing.',
  too_long: `Javob juda uzun — ${COLLEAGUE_ANSWER_MAX} belgidan qisqaroq yozing.`,
  colleague_long: `Javob juda uzun — ${COLLEAGUE_ANSWER_MAX} belgidan qisqaroq yozing.`,
  masked: 'Javobda «(narx — suhbatda)» belgisi qoldi — uni olib tashlab yozing.',
  verbatim_shape: 'Faqat karta raqami (16–19 raqam) va egasining ismini yozing — boshqa so‘zsiz: u mijozga yozganingizdek boradi.',
};

/** Where a question that is no longer his went. `answeredBy` is the winner's name, null when nobody is known. */
function goneWords(status: CaseRefused['status'], who: { mine: boolean; answeredBy: string | null }): string {
  if (status === 'answered' || status === 'relayed') {
    return who.mine ? 'Bu savolga javobingiz allaqachon olingan.' : `Bu savolga javob olingan — ${who.answeredBy ?? 'boshqa xodim'} javob berdi.`;
  }
  if (status === 'closed') return 'Savol yopildi — mijozga xodimning o‘zi yozmoqda.';
  if (status === 'expired') return '⌛ Savol muddati o‘tdi.';
  if (status === 'cancelled') return 'Savol yopildi.';
  return 'Bu savol endi sizda emas — boshqa xodimga yoki rahbarga o‘tdi.';
}

/** What he typed, given back whole enough to copy: the wait took it, and nothing else holds it (judged P2-6). */
export function givenBack(text: string): string {
  const t = [...text.trim()];
  return `Matningiz mijozga ketmadi: «${t.length > 700 ? `${t.slice(0, 700).join('')}…` : t.join('')}»`;
}

export function colleagueRefusalWords(r: CaseRefused, who: { mine: boolean; answeredBy: string | null } = { mine: false, answeredBy: null }): string {
  if (r.contact) return answerContactWords(r.contact, 'colleague');
  if (r.code === 'not_live') return goneWords(r.status, who);
  if (r.code === 'colleague_money') {
    // Never what the customer's price is made of: whoever prices is not told there is more in it (law 4, his answer 17).
    return `Javobingizda narx bor: «${r.read ?? ''}». Narxni bu yerda yozmang — hisoblashda «Готово» orqali bering (mijozga narxni AI sotuvchi o‘zi aytadi). Javobni narxsiz qayta yozing.`;
  }
  return r.code === 'contact' ? answerContactWords({ code: 'contact', what: 'phone', read: '' }, 'colleague') : WORDS[r.code];
}
