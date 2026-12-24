import { phoneFingerprint } from '../crm/peer-index';
import type { AgentLocale } from './locale';

/**
 * The two proofs a code opened by the machine alone stands on (stage 5 P1, his 16 b): the number is the chat's own, and
 * the customer typed a plain «Ha» under the code's own question. Pure — the reads and the acts are code-alone.ts's.
 */

/** The question, whole: the customer must know what his «Ha» does before he types it. */
const QUESTION: Record<AgentLocale, string> = {
  uz: 'Sizga GS kod ochaymi? Kod ochilgach, yetkazib beruvchingiz uni har bir qutiga yozadi. Tasdiqlash uchun «Ha» deb yozing.',
  uz_cyrl: 'Сизга GS код очайми? Код очилгач, етказиб берувчингиз уни ҳар бир қутига ёзади. Тасдиқлаш учун «Ҳа» деб ёзинг.',
  ru: 'Открыть вам код GS? После этого поставщик пишет его на каждой коробке. Для подтверждения напишите «Да».',
  en: 'Shall I open a GS code for you? Your supplier then writes it on every box. To confirm, please reply “Yes”.',
  fa: 'برای شما کد GS باز کنم؟ پس از آن فروشندهٔ شما این کد را روی هر کارتن می‌نویسد. برای تأیید بنویسید «بله».',
  zh: '需要为您开通 GS 编码吗？开通后，供应商需在每个箱子上写明该编码。确认请回复“是”。',
};

export function codeQuestion(locale: AgentLocale): string {
  return QUESTION[locale];
}

const YES = new Set([
  ...['ha', 'xa', 'albatta', 'mayli', 'roziman', 'oching', 'ochavering', 'ochib', 'tasdiqlayman'],
  ...['ҳа', 'ха', 'албатта', 'майли', 'розиман', 'очинг', 'очаверинг', 'тасдиқлайман'],
  ...['да', 'давайте', 'открывайте', 'откройте', 'конечно', 'подтверждаю'],
  ...['yes', 'yeah', 'yep', 'sure', 'confirm'],
  ...['بله', 'بلی', 'آره'],
]);
const FILL = new Set([
  ...['kod', 'kodni', 'gs', 'iltimos', 'rahmat', 'bering', 'aka', 'ok'],
  ...['код', 'кодни', 'илтимос', 'раҳмат', 'беринг', 'ака', 'пожалуйста', 'спасибо', 'ок'],
  ...['code', 'please', 'thanks', 'open', 'it'],
  'لطفا',
]);
const YES_ZH = new Set(['是', '是的', '好', '好的', '可以', '确认', '对', '行', '开通']);
/** «Ha», «ha, oching iltimos» — a sentence longer than this says something else as well. */
const YES_WORDS_MAX = 3;

/**
 * Is the whole answer a plain yes? A CLOSED list: one word outside it — «emas», «lekin», «narxi», «yo‘q» — or a
 * question mark anywhere and the answer is the model's to read, never the machine's to act on.
 */
export function saysYes(lines: readonly { body: string; media: boolean }[]): boolean {
  if (lines.length === 0 || lines.some((l) => l.media)) return false;
  const text = lines
    .map((l) => l.body)
    .join(' ')
    .normalize('NFKC')
    .toLowerCase();
  if (/[?؟]/u.test(text)) return false;
  const folded = text
    .replace(/['’‘ʻʼ`´]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (YES_ZH.has(folded)) return true;
  const words = folded.split(' ').filter(Boolean);
  return words.length > 0 && words.length <= YES_WORDS_MAX && words.every((w) => YES.has(w) || FILL.has(w)) && words.some((w) => YES.has(w));
}

/**
 * Is the lead's number the chat's OWN? Telegram said it (the number on the chat's rule, or the fingerprint our own
 * dialogs list kept). A number the customer TYPED proves nothing: anybody can type anybody's.
 */
export function phoneIsTheirs(leadPhone: string | null, peerPhone: string | null, indexHash: string | null): boolean {
  const lead = phoneFingerprint(leadPhone);
  if (lead === null) return false;
  return lead === phoneFingerprint(peerPhone) || lead === indexHash;
}
