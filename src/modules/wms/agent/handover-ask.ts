import { isUuidShaped } from '../../platform/audit/fields';
import { clipText } from '../../platform/telegram/format';
import { tashkentDay, tashkentMinute } from '../../platform/time/tashkent';
import type { AgentWorkTime } from '../../platform/settings/service';
import type { ActExecutor } from './acts';
import { MASKED_PRICE, maskMoney, phonesIn } from './numbers';
import { nextWorkMoment } from './work-clock';

/**
 * «Topshirish» (stage 3a P3): what a customer must have said before his request becomes a person's task, and what
 * that task says. No database here — the model names WHICH of the customer's lines hold each part, the code reads the
 * lines, and no text or figure of the model's reaches a colleague.
 */
export const HANDOVER_KINDS = ['callback', 'pickup', 'buying'] as const;
export type HandoverKind = (typeof HANDOVER_KINDS)[number];
export const isHandoverKind = (v: unknown): v is HandoverKind => (HANDOVER_KINDS as readonly unknown[]).includes(v);

/** The parts of each request (the owner's lists, §11 answer 10) — `need` stops the hand-over, the rest is kept when said. */
export const HANDOVER_PARTS = {
  phone: 'mijozning telefon raqami',
  time: 'qulay vaqti',
  factory: 'zavod nomi va manzili',
  contact: 'zavoddagi odam va uning telefon raqami',
  goods: 'qanday tovar',
  ready: 'yuk qachon tayyor bo‘lishi',
  amount: 'nechta (miqdori)',
  budget: 'necha pulga (mo‘ljallagan puli)',
} as const;
export type HandoverPart = keyof typeof HANDOVER_PARTS;
const PARTS = Object.keys(HANDOVER_PARTS) as HandoverPart[];

const LISTS: Record<HandoverKind, { need: readonly HandoverPart[]; also: readonly HandoverPart[] }> = {
  callback: { need: ['phone'], also: ['time'] },
  pickup: { need: ['factory', 'contact', 'goods', 'ready', 'phone'], also: ['time'] },
  buying: { need: ['goods', 'amount', 'budget', 'phone'], also: ['time'] },
};

/** One of the customer's own lines, as the run read it. */
export interface CustomerLine {
  id: string;
  text: string;
}
export type PartLines = Partial<Record<HandoverPart, CustomerLine>>;

export interface HandoverCheck {
  missing: string[];
  /** The parts this request keeps — a part of another kind is dropped, never written into the task. */
  lines: Partial<Record<HandoverPart, string>>;
  /** The card's own number is what the task names: he confirmed it, or a pickup/purchase rests on it. */
  cardPhone: boolean;
}

/**
 * Is the request whole? `phoneConfirmed` — a line of his saying the card's number is right; it counts only where the
 * card has one this chat may use (L11). A call-back asks for the number itself or that confirmation; the other two may
 * rest on the card's number, because a person writes to this same chat's customer anyway.
 */
export function handoverCheck(kind: HandoverKind, parts: PartLines, card: { phone: boolean; phoneConfirmed: boolean }): HandoverCheck {
  const list = LISTS[kind];
  const typed = parts.phone !== undefined && phonesIn(parts.phone.text).length > 0;
  const cardPhone = !typed && card.phone && (kind !== 'callback' || card.phoneConfirmed);
  const lines: HandoverCheck['lines'] = {};
  const missing: string[] = [];
  for (const part of [...list.need, ...list.also]) {
    const line = parts[part];
    if (part === 'phone') {
      if (typed) lines.phone = line!.id;
      else if (!cardPhone) missing.push(HANDOVER_PARTS.phone);
      continue;
    }
    // «Zavoddagi odam» without a number is nobody a driver can reach.
    const said = line !== undefined && line.text.trim() !== '' && (part !== 'contact' || phonesIn(line.text).length > 0);
    if (said) lines[part] = line.id;
    else if (list.need.includes(part)) missing.push(HANDOVER_PARTS[part]);
  }
  return { missing, lines, cardPhone };
}

export interface HandoverArgs extends Record<string, unknown> {
  kind: HandoverKind;
  lines: Partial<Record<HandoverPart, string>>;
  cardPhone: boolean;
}

/** The stored arguments, read back — `null` for anything that is not one of ours. */
export function readHandoverArgs(raw: unknown): HandoverArgs | null {
  const r = (raw ?? {}) as { kind?: unknown; lines?: unknown; cardPhone?: unknown };
  if (!isHandoverKind(r.kind)) return null;
  const given = (typeof r.lines === 'object' && r.lines !== null ? r.lines : {}) as Record<string, unknown>;
  const lines: HandoverArgs['lines'] = {};
  for (const part of PARTS) {
    const id = given[part];
    if (id === undefined) continue;
    if (!isUuidShaped(id)) return null;
    lines[part] = id.toLowerCase();
  }
  return { kind: r.kind, lines, cardPhone: r.cardPhone === true };
}

/** The case's own sentence: fixed words, so nothing of the customer's (and no figure) stands on a card its reader may not read. */
export const HANDOVER_QUESTION: Record<HandoverKind, string> = {
  callback: 'Mijoz telefon qilishimizni so‘radi',
  pickup: 'Mijoz yukini zavoddan olib kelishimizni so‘radi',
  buying: 'Mijoz tovarni sotib olib berishimizni so‘radi',
};

const TITLES: Record<HandoverKind, string> = {
  callback: '📞 Qo‘ng‘iroq',
  pickup: '🏭 Zavoddan olib kelish',
  buying: '🛒 Sotib olib berish',
};
/** `tasks.title` holds 200. */
export const handoverTitle = (kind: HandoverKind, customer: string): string => clipText(`${TITLES[kind]}: ${customer}`, 200);

export const NOTE_LINES = 10;
export const NOTE_CHARS = 600;
export const FROM_CHAT = 'AI raqamidagi suhbatdan';

/** The last four digits — a stored number is never printed whole outside the client's card (L11). */
export const phoneTail = (raw: string): string => `••• ${raw.replace(/\D/gu, '').slice(-4)}`;

/**
 * What the task says: the customer's own lines, word for word, except their money (law 4 — whoever is designated may
 * hold no price permission). Two things are printed apart, because the mask would take them with it: the numbers he
 * typed, and the budget of a purchase, which IS the job and is labelled as his words.
 */
export function handoverNote(input: { lines: readonly { part: HandoverPart | null; text: string }[]; cardPhone: string | null }): string {
  const said: string[] = [];
  const phones: string[] = [];
  let budget: string | null = null;
  for (const line of input.lines) {
    const text = line.text.trim();
    if (text === '') continue;
    for (const hit of phonesIn(text)) if (!phones.includes(hit.raw.trim())) phones.push(hit.raw.trim());
    if (line.part === 'budget') budget = text;
    // One message may answer three parts; it is printed once.
    const shown = `«${maskMoney(text, MASKED_PRICE)}»`;
    if (line.part !== 'budget' && !said.includes(shown)) said.push(shown);
  }
  return [
    clipText(said.slice(0, NOTE_LINES).join('\n'), NOTE_CHARS),
    budget ? `💵 Mo‘ljallagan puli (mijoz aytgan): «${clipText(budget, 200)}»` : '',
    phones.length > 0 ? `☎️ ${phones.join(', ')}` : '',
    input.cardPhone ? `☎️ Mijozning kartadagi raqami: ${phoneTail(input.cardPhone)}` : '',
    FROM_CHAT,
  ]
    .filter((x) => x !== '')
    .join('\n');
}

/** 19:00 of the working day the request is still in time for: today until 17:00, else the next one. */
export function handoverDue(now: Date, wt: AgentWorkTime): string {
  const late = Number(tashkentMinute(now).slice(11, 13)) >= 17;
  const from = late ? new Date(Date.parse(`${tashkentDay(new Date(now.getTime() + 86_400_000))}T00:00:00+05:00`)) : now;
  return `${tashkentDay(nextWorkMoment(from, wt))}T19:00`;
}

/**
 * The act. `idemKey` carries the run (or the line it answered): one request asked twice by one run is one act, and a
 * request made again another day is a new one.
 */
export const handOverExecutor: ActExecutor = {
  parse(raw) {
    const args = readHandoverArgs(raw);
    if (!args) return { ok: false, refusal: 'bad_input' };
    return {
      ok: true,
      act: {
        args,
        idemKey: (chat) => `hand_over:${chat.managerUserId}:${chat.peerId}:${chat.runId ?? `a${chat.anchorTgMessageId}`}:${args.kind}`,
        // Dynamic: the acts' registry is read by screens and the bot, which need none of the task and case writers.
        async precheck(chat, handle) {
          return (await import('./handover')).handoverAllowed(chat, handle);
        },
        async execute(chat, actId) {
          return (await import('./handover')).handOverChat(chat, actId, args);
        },
      },
    };
  },
};
