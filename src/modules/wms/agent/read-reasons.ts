import { READ_LIMITS } from './read-limits';

/** Why a file was not read — each in his words on the card (`READ_REASON_WORDS`). */
export const READ_REASON_WORDS = {
  program: 'bu dastur fayli (exe va shunga o‘xshash) — ochilmadi',
  archive: 'bu arxiv (zip, rar) — ichi ochilmadi',
  macro: 'bu makrosli fayl — ochilmadi',
  unsupported: 'bu turdagi fayl o‘qilmaydi (Word va boshqalar)',
  too_large: 'fayl juda katta',
  too_many: `bir martada ko‘pi bilan ${READ_LIMITS.filesPerBurst} ta fayl o‘qiladi`,
  limit: 'bugungi o‘qish chegarasi tugadi',
  broken: 'fayl buzilgan yoki ochilmadi',
  empty: 'fayl bo‘sh',
  eyes_off: 'fayl o‘qish o‘chirilgan',
  ears_off: 'ovozli xabar hali eshitilmaydi',
  ears_key: 'ElevenLabs kaliti ishlamadi yoki hisobidagi pul tugadi',
  ears_failed: 'ovozni eshitib bo‘lmadi',
  too_long: `ovoz ${READ_LIMITS.voiceMaxSec / 60} daqiqadan uzun`,
  silent: 'ovozda gap eshitilmadi',
  storage: 'fayl omborda topilmadi',
  ai_off: 'AI kaliti sozlanmagan',
  ai_refused: 'AI bu faylni o‘qishdan bosh tortdi',
  ai_truncated: 'fayl juda uzun — oxirigacha o‘qilmadi',
  ai_failed: 'AI o‘qiy olmadi',
  ai_timeout: 'o‘qish juda cho‘zildi',
  ai_rejected: 'AI bu faylni ocholmadi',
  stalled: 'o‘qish uzilib qoldi',
} as const;
export type ReadReason = keyof typeof READ_REASON_WORDS;

export const readReasonWords = (reason: string | null): string =>
  READ_REASON_WORDS[reason as ReadReason] ?? 'sababi noma‘lum';
