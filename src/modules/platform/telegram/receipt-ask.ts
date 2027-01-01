/**
 * The four questions of a prixod, in the staff bot (docs/PRIXOD-TARTIBI.md, part 3) — the words and the keyboard, pure.
 * What an answer means, who may give it and where it is written are wms's (`receipts/ask-bot.ts`).
 */
export const RECEIPT_ASK_BUTTON = '📝 Savollarga javob';

/**
 * o open · g goods · cu / cc customs ours / the client · ty / tn tax refund yes / no · s0 none of the special goods ·
 * sb sl sp sr battery, liquid, powder, brand · xb xl xp xr the same, taken back. Each says the END state, never «turn it
 * over»: a press delivered twice after a restart changes nothing. ia / ix (0183): the file the client sent is his invoice / is not. w (0184): asked, the client has not answered yet.
 */
export const ASK_OPS = ['o', 'g', 'cu', 'cc', 'ty', 'tn', 's0', 'sb', 'sl', 'sp', 'sr', 'xb', 'xl', 'xp', 'xr', 'ia', 'ix', 'w'] as const;
export type AskOp = (typeof ASK_OPS)[number];

export interface AskView {
  receiptId: string;
  title: string;
  cargo: string;
  goods: string | null;
  /** Every lot has a tarkib: the goods are known without being asked. */
  goodsKnown: boolean;
  customs: 'ours' | 'client' | null;
  tax: 'yes' | 'no' | null;
  special: readonly string[] | null;
  /** The VED's words, when he sent it back. */
  returned: string | null;
  /** The client was asked lately and has not answered: his day, not the seller's. */
  waiting: boolean;
  /** Everything is answered: whose turn it is now. */
  next: string | null;
}

const SPECIAL: readonly [AskOp, string, string][] = [
  ['sb', 'battery', '🔋 Batareya'],
  ['sl', 'liquid', '💧 Suyuqlik'],
  ['sp', 'powder', '🧂 Kukun'],
  ['sr', 'brand', '®️ Brend'],
];
export function specialOf(op: AskOp): { kind: string; on: boolean } | null {
  const found = SPECIAL.find(([key]) => key === op || `x${key[1]}` === op);
  return found ? { kind: found[1], on: op[0] === 's' } : null;
}

const UNASKED = '❔ so‘ralmagan';

export function askText(v: AskView): string {
  const special =
    v.special === null ? UNASKED : v.special.length === 0 ? '✅ yo‘q' : `✅ ${SPECIAL.filter(([, kind]) => v.special!.includes(kind)).map(([, , word]) => word).join(', ')}`;
  const lines = [
    `📝 ${v.title}`,
    v.cargo,
    '',
    ...(v.returned ? [`↩️ VED qaytardi: ${v.returned}`, ''] : []),
    `1. Ichida nima bor: ${v.goods ? `✅ ${v.goods.length > 300 ? `${v.goods.slice(0, 299)}…` : v.goods}` : v.goodsKnown ? '✅ tarkib yozilgan' : UNASKED}`,
    `2. Rastamojka: ${v.customs === null ? UNASKED : v.customs === 'ours' ? '✅ pod klyuch, biz qilamiz' : '✅ mijoz o‘zi qiladi'}`,
    `3. Tax refund: ${v.tax === null ? UNASKED : v.tax === 'yes' ? '✅ bor' : '✅ yo‘q'}`,
    `4. Batareya, suyuqlik, kukun, brend: ${special}`,
    '',
  ];
  if (v.customs === 'client') lines.push('🧾 Mijozning invoysini prixod kartasidagi invoys qatoriga qo‘ying.');
  if (v.waiting && !v.next) lines.push('⏳ Mijozdan so‘ralgan, javobi kutilyapti.');
  lines.push(v.next ? `✅ Hamma savolga javob bor. ${v.next}` : 'Bilmaganingizni bosmang, ertaga yana so‘rayman.');
  return lines.join('\n');
}

export function askKeyboard(v: AskView, origin: string | null): { inline_keyboard: ({ text: string; callback_data: string } | { text: string; url: string })[][] } {
  const id = v.receiptId.toLowerCase();
  const press = (op: AskOp, text: string, on: boolean) => ({ text: on ? `✓ ${text}` : text, callback_data: `pq:${op}:${id}` });
  const mark = ([op, kind, word]: (typeof SPECIAL)[number]) => {
    const on = v.special?.includes(kind) ?? false;
    return press(on ? (`x${op[1]}` as AskOp) : op, word, on);
  };
  return {
    inline_keyboard: [
      [press('g', v.goods ? '✍️ Tovarni qayta yozish' : '✍️ Ichida nima borini yozish', false)],
      [press('cu', 'Pod klyuch', v.customs === 'ours'), press('cc', 'Mijoz o‘zi', v.customs === 'client')],
      [press('ty', 'Tax refund bor', v.tax === 'yes'), press('tn', 'Tax refund yo‘q', v.tax === 'no')],
      SPECIAL.slice(0, 2).map(mark),
      SPECIAL.slice(2).map(mark),
      [press('s0', '4-savol: hech biri yo‘q', v.special?.length === 0)],
      ...(v.next ? [] : [[press('w', '⏳ So‘radim, mijoz javob bermadi', v.waiting)]]),
      [{ text: '📎 Fayl qo‘shish', callback_data: `pf:${id}` }],
      ...(origin ? [[{ text: '↗️ Prixodni ochish', url: `${origin}/receipts/${id}` }]] : []),
    ],
  };
}

export const RECEIPT_ASK_SAY = {
  notLinked: 'Avval Telegramni tizimga ulang.',
  goods: (title: string) => `✍️ ${title}\nIchida nima bor? Har tovar va sonini bitta xabarda yozing. Masalan: sichqoncha 50 ta, klaviatura 50 ta.`,
  short: 'Bu juda qisqa. Tovar nomi va sonini yozing.',
  late: 'Javob vaqti o‘tib ketdi, yozganingiz saqlanmadi. «✍️ Ichida nima borini yozish»ni qayta bosing.',
} as const;

/** Every code the writer refuses with; one with no line here still gets a sentence. */
const REFUSED: Record<string, string> = {
  not_found: 'Bu prixod topilmadi.',
  not_allowed: 'Bu prixodga javob yozish sizga ochiq emas.',
  server_behind: 'Tizim yangilanyapti, birozdan keyin qayta urinib ko‘ring.',
  too_short: 'Bu juda qisqa. Tovar nomi va sonini yozing.',
};
export const askRefused = (code: string): string => REFUSED[code] ?? 'Saqlanmadi, qayta urinib ko‘ring.';
