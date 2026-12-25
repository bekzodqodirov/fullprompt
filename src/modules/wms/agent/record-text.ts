import type { HandoverKind } from './handover-ask';
import { statesMoney } from './lesson-money';
import { OWNER_WORD } from './persona';

/**
 * SUHBAT YOZUVI — the conversation's record, its PURE half (stage 1b P2, plan §4.2): what a run's notes become
 * (`readClaims`, `goalOf`), how they join the record (`mergeClaims`), the sale stage derived from the server's facts
 * alone (`saleStageOf`), and the chat block's section (`recordBlock`). The database half — the one reader and the one
 * writer of `agent_conversation_record` — is record.ts; this file imports nothing that reaches a database, so the
 * prompt reads it as it reads the rest of its words.
 *
 * A claim is «mijoz aytgan» and NEVER a source: no figure in it vouches for a reply (the policy reads the recent
 * window's own lines, #1622) and no tool takes it (tools take refs from the recent window only) — an old measure is
 * asked again (§10, stated). It is never money: a note that states money is dropped (`statesMoney`, the case
 * question's own rule), so the record a seller and a VED both read on the page carries nobody's price — law 4 binds
 * nothing here by construction.
 */

/** What a claim is about — the label the model chooses from a closed list; `other` is anything else it noted. */
export const CLAIM_KINDS = ['goods', 'weight', 'volume', 'from', 'to', 'when', 'other'] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

/** The kind's word in the chat block and on the page. */
export const CLAIM_KIND_WORDS: Readonly<Record<ClaimKind, string>> = {
  goods: 'yuk',
  weight: 'og‘irlik',
  volume: 'hajm',
  from: 'qayerdan',
  to: 'qayerga',
  when: 'qachon',
  other: 'boshqa',
};

/** A fact the customer stated, as the model noted it, with the customer's own line it came from. */
export interface RecordClaim {
  kind: ClaimKind;
  text: string;
  /** The customer's Telegram message the note came from (the model's ref, resolved by the server), or null. */
  tgMessageId: string | null;
  /** When the run that noted it ran (ISO). */
  at: string;
}

/**
 * The record's bounds: the goal is one sentence (0159's CHECK holds 300), a claim a short note, and the list stays
 * short enough to sit in every run's chat block — one claim per kind (a newer one takes the older one's place, the
 * customer's correction), at most `other` notes of their own.
 */
export const RECORD_LIMITS = { goal: 300, claimText: 200, claims: 12, other: 4 } as const;

/** What `compose_reply`'s `record` carries (tools `COMPOSE_WITH_ASK`) — read field by field, never trusted. */
export interface ModelRecord {
  goal: string;
  claims: { kind: string; text: string; messageRef: string }[];
}

/** The model's `record` input as the run reads it; anything else is no record. */
export function modelRecordOf(raw: unknown): ModelRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const claims = Array.isArray(r.claims) ? r.claims : [];
  return {
    goal: typeof r.goal === 'string' ? r.goal : '',
    claims: claims
      .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
      .map((c) => ({
        kind: typeof c.kind === 'string' ? c.kind : '',
        text: typeof c.text === 'string' ? c.text : '',
        messageRef: typeof c.message_ref === 'string' ? c.message_ref : '',
      })),
  };
}

/** A text cut to `max` characters (code points), on one line. */
export function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/gu, ' ').trim();
  const chars = [...flat];
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join('')}…`;
}

/** A note folded for comparison: NFKC, lower case, one space. */
function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/**
 * The claims a run noted, as the record keeps them: a known kind, a text on one line under the bound, never money
 * (`statesMoney` — the case question's own rule), the customer line resolved by the caller (`refOf`) or null.
 */
export function readClaims(model: ModelRecord | null, refOf: (ref: string) => string | null, at: Date): RecordClaim[] {
  if (!model) return [];
  const out: RecordClaim[] = [];
  for (const c of model.claims) {
    const kind = (CLAIM_KINDS as readonly string[]).includes(c.kind) ? (c.kind as ClaimKind) : null;
    const text = oneLine(c.text, RECORD_LIMITS.claimText);
    if (!kind || text === '' || statesMoney(text)) continue;
    out.push({ kind, text, tgMessageId: c.messageRef ? refOf(c.messageRef.trim()) : null, at: at.toISOString() });
  }
  return out;
}

/**
 * The record's claims after a run: each fresh claim of a kind takes the place of the older one of that kind (the
 * customer corrected himself, or said more); `other` notes are kept side by side, the same note once, the newest
 * `RECORD_LIMITS.other`; and the whole list keeps its newest `RECORD_LIMITS.claims`. Order: oldest first.
 */
export function mergeClaims(old: readonly RecordClaim[], fresh: readonly RecordClaim[]): RecordClaim[] {
  let list = [...old];
  for (const c of fresh) {
    list = list.filter((o) => (c.kind === 'other' ? !(o.kind === 'other' && fold(o.text) === fold(c.text)) : o.kind !== c.kind));
    list.push(c);
  }
  const others = list.filter((c) => c.kind === 'other');
  const dropOthers = new Set(others.slice(0, Math.max(0, others.length - RECORD_LIMITS.other)));
  list = list.filter((c) => !dropOthers.has(c));
  return list.slice(Math.max(0, list.length - RECORD_LIMITS.claims));
}

/** A stored claims value read back — only the shape this module writes; anything else is dropped. */
export function storedClaims(value: unknown): RecordClaim[] {
  if (!Array.isArray(value)) return [];
  const out: RecordClaim[] = [];
  for (const v of value) {
    if (typeof v !== 'object' || v === null) continue;
    const c = v as Record<string, unknown>;
    if (!(CLAIM_KINDS as readonly unknown[]).includes(c.kind) || typeof c.text !== 'string' || typeof c.at !== 'string') continue;
    out.push({ kind: c.kind as ClaimKind, text: c.text, tgMessageId: typeof c.tgMessageId === 'string' ? c.tgMessageId : null, at: c.at });
  }
  return out;
}

/**
 * Where the sale stands — DERIVED from the server's facts and never from the model (plan §4.2): a calculation the VED
 * is making, a price told (our quote of the week, or a VED answer the chat has), then who the customer is to us — a
 * client with cargo, a client with a code, a lead. The current sale's step comes first: a client of years asking a new
 * price is at «narx», not at «yuki bor».
 */
export interface SaleFacts {
  client: boolean;
  cargo: boolean;
  calcOpen: boolean;
  priced: boolean;
}
export type SaleStage = 'lead' | 'client' | 'cargo' | 'calc' | 'priced';

export function saleStageOf(f: SaleFacts): SaleStage {
  if (f.calcOpen) return 'calc';
  if (f.priced) return 'priced';
  if (f.client && f.cargo) return 'cargo';
  if (f.client) return 'client';
  return 'lead';
}

/** The stage in the chat block's words — what the model reads and what the page prints. */
export const SALE_STAGE_WORDS: Readonly<Record<SaleStage, string>> = {
  lead: "lid — yuk ma'lumoti yig'ilmoqda",
  client: "mijoz kodi bor — yuk hali kelmagan",
  cargo: 'mijoz — yuki bor',
  calc: 'hisoblatishda — VED javobi kutilmoqda',
  priced: 'narx aytilgan — mijoz qarori kutilmoqda',
};

const HANDOVER_WORDS: Record<HandoverKind, string> = {
  callback: "Qo'ng'iroq so'ragan",
  pickup: "Zavoddan olib kelishni so'ragan",
  buying: "Sotib olib berishni so'ragan",
};
const HANDOVER_STATE_WORDS = {
  given: "hamkasbga topshirilgan, mijozga aytilgan — qayta so'rama, vaqt va'da qilma",
  // Nobody holds it as a task yet and the customer was told nothing: the model must not say it either.
  untasked: `${OWNER_WORD}da turibdi, hali hamkasbga berilmagan — «qo'ng'iroq qilishadi» dema, qayta so'rama`,
  done: 'hamkasb bajardi',
} as const;

/** The record as a run and the page read it. */
export interface ChatRecord {
  goal: string | null;
  claims: RecordClaim[];
  nextStep: string | null;
  nextStepAt: Date | null;
  /** The row's revision as read — the write's compare-and-set; null = no row yet. */
  rev: number | null;
  stage: SaleStage;
  /**
   * The chat's questions still waiting for a person (open, or answered and the answer not with the customer yet), oldest first — and among
   * them the flight's address (`avia`), in the words the model reads (`aviaWaitingWords`).
   */
  waiting: { question: string; askedAt: Date }[];
  /**
   * The flight's address, while nobody has given it (record `standingAviaQuestion`) — in the words of the card that asked
   * for it: every reply written meanwhile carries them (run `withStandingAvia`). Absent = no such question.
   */
  avia?: StandingAvia | null;
  /**
   * What the person who gave the chat back to the AI left for it («🤖 AI davom etsin» → «📝 Eslatma», stage 3a P5) — the
   * person's own words, so its figures are sources of the OWNER's (run `memoryFor`): a reply that says one comes back as
   * a card. Absent = none.
   */
  returnNote?: string | null;
  /** When the chat's open complaint was put to the pair (stage 3a P5) — absent while none stands. */
  complaintSince?: Date | null;
  /** What he asked a person for, this week (stage 3a P3) — absent or empty, the block says nothing of it. */
  handovers?: readonly { kind: HandoverKind; askedAt: Date; state: 'given' | 'untasked' | 'done' }[];
  /** The code a person's tap opened for him in this chat (stage 1c, open-code `openedCodeOf`). Absent = none. */
  code?: OpenedCode | null;
}

/** «Kod ochildi»: which code, when, and where the message with it is. */
export interface OpenedCode {
  code: string;
  openedAt: Date;
  /** `going` — still being sent; `lost` — it did not reach him (the people were told); `cancelled` — a person took the code back. */
  message: 'sent' | 'going' | 'lost' | 'cancelled';
  /** The code went without a warehouse address: the flight's is a person's to write (17 c). */
  noAddress: boolean;
}

/** Pure. */
export function openedCodeLine(c: OpenedCode): string {
  if (c.message === 'cancelled') return `- Kod BEKOR QILINGAN: ${c.code} — bu kodni aytma va ishlatma; mijozda hozir kod yo‘q`;
  const what = c.noAddress ? 'kod' : 'kod va manzil';
  const where =
    c.message === 'sent'
      ? `${what} mijozga yuborildi — qaytadan yuborma`
      : c.message === 'going'
        ? `${what} hozir yuborilmoqda`
        : `${what} mijozga YETMADI — hodimga xabar berilgan`;
  return `- Kod ochildi: ${c.code} (${day(c.openedAt)}); ${where}`;
}

/** A question about the flight's address that waits for a person — the chat's, whichever draft it stands on now. */
export interface StandingAvia {
  question: string;
  askedAt: Date;
  /**
   * The person's own reply to it still waits to leave, written to THIS line of the customer's — null when none does.
   * Whether it will leave is the pump's question, and the customer's newer words decide it (run `withStandingAvia`).
   */
  queuedFor: bigint | null;
  /** The customer asked for it himself (`DraftPolicyJson.aviaOwed`) — otherwise a flight quoted to him brought the question. */
  owed: boolean;
  /**
   * The customer's line the question was put to a person ON (the asking draft's anchor): every line up to it has been
   * asked about already, and only a newer one asks for the address again (run `withAviaRule`).
   */
  askedOn: bigint;
}

/**
 * What the card's avia line asks of the PERSON (run `aviaOwnerQuestion`). One constant, because the model reads the
 * same question among the waiting ones, and there an order in the second person would read as its own.
 */
export const AVIA_ADDRESS_ORDER = 'mijozga avia manzilini yozing (✏️)';

/**
 * The part of a draft's question that asks for the flight's address. A forced question is JOINED to what stood before
 * it (« · », run `withAviaQuestion`): rail's «narxni siz ayting», a question the model had about that one reply. Those
 * were that reply's — printed again a week later they would ask about something long settled, and «narxni siz ayting»
 * in the model's own record would be an order to state a price. The model's own words FOR the address go on with the
 * code's line (run `flightQuestionOf`): they say what the customer asked, the line says of which cargo.
 */
export function aviaPartOf(question: string): string {
  const parts = question.split(' · ');
  const line = parts.filter((p) => p.includes(AVIA_ADDRESS_ORDER));
  const flight = (p: string) => /avia|авиа/iu.test(p);
  if (line.length > 0) return parts.filter((p) => line.includes(p) || (flight(p) && /manzil|манзил|адрес|address/iu.test(p))).join(' · ');
  const named = parts.filter(flight);
  return named.length > 0 ? named.join(' · ') : question;
}

/** The standing avia question as the MODEL reads it: who answers it, never an order to answer it. */
export function aviaWaitingWords(question: string): string {
  return question.replaceAll(AVIA_ADDRESS_ORDER, 'avia manzilini xodim yozadi');
}

/** …and as a PERSON reads it where no card stands behind it any more: what was asked, without that card's own order. */
export function aviaAskedWords(question: string): string {
  return question.replaceAll(` — ${AVIA_ADDRESS_ORDER}`, '').replaceAll(AVIA_ADDRESS_ORDER, 'avia manzili');
}

/** The goal a run wrote, as kept: one line under the bound, never money; empty = keep the old one. */
export function goalOf(model: ModelRecord | null): string | null {
  if (!model) return null;
  const goal = oneLine(model.goal, RECORD_LIMITS.goal);
  return goal === '' || statesMoney(goal) ? null : goal;
}

/** Tashkent's dd.mm. */
function day(d: Date): string {
  const t = new Date(d.getTime() + 5 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(t.getUTCDate())}.${p(t.getUTCMonth() + 1)}`;
}

/** The step words the record prints (tools `NEXT_STEPS`); an unknown one prints as stored. */
export const NEXT_STEP_WORDS: Readonly<Record<string, string>> = {
  qualify: "yuk ma'lumotini bilish",
  quote: 'narx aytish',
  calc: 'hisoblatishga yuborish',
  address: 'manzil berish',
  close: 'kelishib olish',
  wait: 'kutish',
};

/**
 * The chat block's «SUHBAT YOZUVI» section (plan §4.2): the derived stage, the goal, the customer's claims marked
 * «mijoz aytgan» with the line each came from when it is still in the history (`refOfTg`), the questions waiting for a
 * person («qayta so'rama») — the flight's address among them —, and the step the last run named. The open calculations
 * are printed above it already.
 */
export function recordBlock(r: ChatRecord, refOfTg: (tgMessageId: string) => string | null): string {
  const claims = r.claims.length
    ? r.claims
        .map((c) => {
          const ref = c.tgMessageId ? refOfTg(c.tgMessageId) : null;
          return `${CLAIM_KIND_WORDS[c.kind]}: ${c.text}${ref ? ` (${ref})` : ''}`;
        })
        .join('; ')
    : "yo'q";
  const waiting = r.waiting.length ? r.waiting.map((w) => `«${oneLine(w.question, 160)}» (${day(w.askedAt)})`).join('; ') : "yo'q";
  return [
    'SUHBAT YOZUVI (sening eslatmang — 19-qoida):',
    `- Bosqich: ${SALE_STAGE_WORDS[r.stage]}`,
    `- Maqsad: ${r.goal ?? '—'}`,
    `- Mijoz aytgan (manba emas): ${claims}`,
    `- Javob kutilayotgan savollar (qayta so'rama): ${waiting}`,
    `- Oldingi keyingi qadam: ${r.nextStep ? (NEXT_STEP_WORDS[r.nextStep] ?? r.nextStep) : '—'}`,
    // Only when there is one: a chat nobody gave back and nobody complained in reads word for word as it did in 1b.
    ...(r.complaintSince
      ? [`- SHIKOYAT ochiq (${day(r.complaintSince)}): ${OWNER_WORD}ga yetkazilgan, qarorini u aytadi — va'da, narx va chegirma aytma, muhokama qilma`]
      : []),
    ...(r.handovers ?? []).map((h) => `- ${HANDOVER_WORDS[h.kind]} (${day(h.askedAt)}): ${HANDOVER_STATE_WORDS[h.state]}`),
    ...(r.returnNote ? [`- ${OWNER_WORD.toUpperCase()} ESLATMASI (suhbatni senga qaytargan kishi yozgan): ${oneLine(r.returnNote, 300)}`] : []),
    ...(r.code ? [openedCodeLine(r.code)] : []),
  ].join('\n');
}
