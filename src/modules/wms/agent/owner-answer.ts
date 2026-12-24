import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { tgMessageFlags, tgMessages } from '../../platform/db/schema';
import { holdsNumeral, normalizeDigits } from './digits';
import { personalBitsWithBook } from './kb';
import { phonesIn, urlsIn } from './numbers';
import { holdingLineSql } from './outbox-parts';
import { keptFileSql } from './outbox-store';
import { OWNER_WORD } from './persona';
import { asksAnew } from './send-step';
import { knownNamesForMask } from './style';
import { isNudge } from './worthy';

/**
 * «Bilmayman» → he answers the FACT → the AI writes the customer's words (spec SPEC-P1-v2 §2): the rules of his
 * answer that more than one door asks — the bot that takes it, the run that redrafts from it, the auto layer that
 * judges the redraft. The press, the wait and the worker are their doors' own (decide `answerQuestion`, agent-bot,
 * owner-answer-job).
 */

/**
 * An answer stored and still not drafted after this long is a worker that died with it (a deploy, a kill): the
 * sweep hands the question back and says so. Past the one retry's own wait (`HAND_BACK_RETRY_S`, five minutes) and a
 * run's whole wall clock, with room for a queue behind them.
 */
export const ANSWER_RUN_STALE_MS = 15 * 60_000;

/** What his answer was refused for, and the very text that was read as it — so the words can name it. */
export interface AnswerContact {
  code: 'contact';
  what: 'link' | 'phone' | 'han';
  read: string;
}

/**
 * Why his typed answer is refused before anything is stored (§2.2, the money lens's «swipe»): a phone, a link or
 * Chinese text is an address or a contact — the AI never re-types one (a garbled Chinese street sends the cargo to
 * the wrong place, and `statesChinaAddress` checks only OUR anchors), so it goes verbatim through ✏️. Null = take it.
 *
 * A phone is what the text HOLDS as one (numbers `phonesIn`), never any nine digits in a row: §2.2 expects him to
 * answer with money and days — its own example is a price — and «10000-12000 dollar», «120 000 000 so'm» and
 * «20.11.2026-25.11.2026» were each refused with a sentence about an address he never wrote, again on every retry
 * (review of 0148 as built). The same reader blanks a phone from the redraft's figures, so what is taken here as a
 * fact is read there as its sources.
 */
export function answerTextRefusal(text: string): AnswerContact | null {
  const url = urlsIn(text)[0];
  if (url !== undefined) return { code: 'contact', what: 'link', read: url };
  const phone = phonesIn(normalizeDigits(text))[0];
  if (phone !== undefined) return { code: 'contact', what: 'phone', read: phone.raw };
  const han = /\p{Script=Han}+/u.exec(text);
  if (han) return { code: 'contact', what: 'han', read: han[0] };
  return null;
}

/** The refusal's words where nothing was read to name (a door that holds only the code) — the wait stays armed. */
export const ANSWER_CONTACT_WORDS = 'Manzil yoki telefonni ✏️ bilan yozing — AI uni qayta yozmaydi. Javobni manzil va telefonsiz qayta yozing.';

/**
 * Where the verbatim contact goes instead (stage 1b §4.2): a question DRAFT has ✏️ — he writes the reply himself and
 * it goes as typed; a CASE has no draft to edit, so the way out is the case card's other button — «🙋 Suhbat meniki»,
 * and he writes to the customer himself. Same refusal, same reader; only the door it points at differs.
 */
export type ContactDoor = 'edit' | 'take' | 'colleague';

const CONTACT_HEAD: Record<ContactDoor, string> = {
  edit: 'Manzil yoki telefonni ✏️ bilan yozing — AI uni qayta yozmaydi.',
  take: 'Manzil yoki telefonni AI qayta yozmaydi — «🙋 Suhbat meniki»ni bosib mijozga o‘zingiz yozing.',
  // Stage 3a: a colleague's card has no 🙋 — the chat is not his to take.
  colleague: 'Manzil, telefon yoki havolani AI mijozga yozmaydi.',
};

/** `ANSWER_CONTACT_WORDS` for a case (door «take»). */
export const CASE_CONTACT_WORDS = `${CONTACT_HEAD.take} Javobni manzil va telefonsiz qayta yozing.`;

/** How much of what was read the refusal quotes back — a phone or a link, never a paragraph. */
const READ_SHOWN_CHARS = 60;

/**
 * The refusal in words that NAME what was read, and the way out for a fact that is no contact: digits with no unit
 * beside them are a phone's shape, and «Narxi 9000-10000» is told to say its currency. Starts as the short words do.
 */
export function answerContactWords(refused: AnswerContact, door: ContactDoor = 'edit'): string {
  const head = CONTACT_HEAD[door];
  const shown = [...refused.read].length > READ_SHOWN_CHARS ? `${[...refused.read].slice(0, READ_SHOWN_CHARS).join('')}…` : refused.read;
  if (refused.what === 'link') return `${head} Javobingizda havola bor: «${shown}». Javobni havolasiz qayta yozing.`;
  if (refused.what === 'han') return `${head} Javobingizda xitoycha matn bor: «${shown}». Javobni xitoycha matnsiz qayta yozing.`;
  return (
    `${head} Javobingizdagi «${shown}» telefon raqamiga o‘xshaydi. ` +
    'Narx, miqdor yoki sana bo‘lsa — birligi bilan yozing (masalan: «10000-12000 dollar», «120 000 000 so‘m», «15.11.2026»). ' +
    'Telefon bo‘lsa — javobni telefonsiz qayta yozing.'
  );
}

/** How much of the AI's own question the redraft is shown — a question is a sentence, never the chat. */
const QUESTION_SHOWN_CHARS = 400;

/** Words that make a question, or his answer, one about a discount — in the six languages, inflected. */
const DISCOUNT_TALK = /skid(?:k|ok)|скид(?:к|ок)|chegirma|чегирма|arzon|арзон|дешевле|discount|cheaper|折扣|优惠|便宜|تخفیف|ارزان/iu;

/**
 * His «yo'q» to a request for a discount (last look, F2). The promise rule refuses the very words («chegirma», «skidka»,
 * «arzonroq»), denied or not, so a relay written with them was refused every time — and the question the AI itself had
 * asked him could never be answered. The rule stays; the model is told the words that say the same and pass it. Only
 * about the «no»: a discount he GAVE is worded as he gave it, and the policy holds it for his ✅.
 */
const NO_DISCOUNT_WORDING = ` Agar bu javob «chegirma yo'q» degani bo'lsa, «chegirma», «skidka», «arzon», «скидка», «дешевле», «discount» so'zlarini yozma — «narxlarimiz belgilangan» de.`;

/**
 * The redraft's instruction (§2.2, judge learn): his words quoted VERBATIM, named as a source. Prompt rule 1 says a
 * figure in the task's answer may be used as it stands; the policy then holds every figure to his text
 * (`ownerAnswerSources`) — the instruction is never the source itself.
 *
 * `question`: what the AI had asked him (`owner_question`). His «Ha, olamiz» answers THAT sentence — the model's
 * own wording of the customer's line, which the redraft's run would otherwise never see — so it is shown beside the
 * answer, named as no source: a figure in it is the model's own retelling, and a reply repeating it is held by the
 * policy like any other unsourced figure. Where either of the two speaks of a discount, `NO_DISCOUNT_WORDING` follows.
 */
export function ownerAnswerInstruction(text: string, question: string | null = null): string {
  const asked = (question ?? '').replace(/\s+/gu, ' ').trim();
  const shown = [...asked].length > QUESTION_SHOWN_CHARS ? `${[...asked].slice(0, QUESTION_SHOWN_CHARS).join('')}…` : asked;
  const about = shown ? ` Bu — sening ${OWNER_WORD}ga bergan shu savolingga javob (savol manba emas, undagi sonni ishlatma): «${shown}».` : '';
  return `Savolga ${OWNER_WORD}ning javobi (manba — undagi raqamni o'zgartirmay ishlat): «${text.trim()}».${about} Shu javob asosida mijozning so'nggi savoliga mijoz tilida va alifbosida qisqa javob yoz.${DISCOUNT_TALK.test(`${text} ${asked}`) ? NO_DISCOUNT_WORDING : ''}`;
}

/**
 * What his answer names that is not this chat's to hear (§2.2 `owner_personal`): another customer's code, a phone,
 * a name the client book or the staff hold that is not this chat's own — and this chat's OWN code while the chat has
 * not proved it is that client (`identity.cargoAllowed`: a typed code serves no cargo, and must not get it by relay).
 * A redraft that carries any of them comes back to him as a card, never by itself.
 */
export async function ownerPersonalOf(input: {
  text: string;
  ownCodes: readonly string[];
  ownNames: readonly string[];
  cargoAllowed: boolean;
}): Promise<string[]> {
  const lowered = input.text.toLowerCase();
  const ownCodes = new Set(input.ownCodes.map((c) => c.toUpperCase()));
  const ownNames = new Set(input.ownNames.map((n) => n.trim().toLowerCase()).filter((n) => n !== ''));
  // The book's whole names his words carry — the «📌» writer's own reading (bot-door `kbPress`) — minus this chat's
  // own: the names are dropped BEFORE the reading, never from its answer. `personalBits` answers with every needle of
  // a name it found («Ali Valiyev», «Ali», «Valiyev»), and only the whole name is one of the chat's own — filtered
  // afterwards, «Ali Valiyev so'ragan edi» about the very customer he is answering left «Ali» and «Valiyev» standing
  // as another customer's, and every answer naming its own customer came back as a card.
  const others = (await knownNamesForMask(false)).filter((n) => lowered.includes(n.toLowerCase()) && !ownNames.has(n.trim().toLowerCase()));
  const bits = await personalBitsWithBook(input.text, others);
  // A code of this chat's own is the chat's to hear only once it has proved it is that client.
  return [...new Set(bits)].filter((b) => !ownCodes.has(b.toUpperCase()) || !input.cargoAllowed);
}

/**
 * Did his ✍️ answer hold a figure (§2.2 `owner_figure`, his Q2 a ⭐: «javobingizda raqam bo'lsa AI yozgan javob har
 * doim sizga karta bo'lib keladi»)? Asked of HIS words, once, when the redraft is written — never of the ledger's
 * attribution: `sourceFor` names the FIRST source that fits, and his answer's sources come last, so «300 kg dan kam
 * yukni olmaymiz» answered to a customer who wrote «300 kg yukim bor» left a line vouched for by the customer, and
 * «Ha, 300 kg yukingizni bemalol olib kelamiz» — his figure, its meaning turned round — went by itself; and a
 * redraft that quotes the tool's 800 $ where he said 700 $ carries no line of his at all.
 */
export function answerHoldsFigure(text: string): boolean {
  return holdsNumeral(text);
}

/**
 * Is his answer no longer an answer to what the customer is asking (§2.2 `answer_stale`)? Three ways:
 *  - the customer wrote again — something that asks anew (`asksAnew`, the head's own rule: a photo, a file, any
 *    line that is not a nudge) — after the line the question was asked about;
 *  - he EDITED that very line after the question was drafted over it (`anchorEditedAt`, the ✅'s own
 *    `editedSince`): an edit keeps the message id, the edit's own run stands down while the question is `editing`,
 *    and the redraft anchors on the edited line with the edit as its OWN stamp — so «…suyuq atir va litiy batareya
 *    ham…» was answered with his «Ha, olamiz» to the wording his card showed, and went by itself;
 *  - he DELETED it: the redraft anchors on an older line, and answers a question that is no longer there;
 *  - he edited or deleted ANOTHER line of the burst the question was asked about (fix pass 3) — every line since our
 *    last message, as the run's `ctx.burst` has it — after the question's run READ it (`questionDraftedAt`, the newest
 *    edit it saw, owner-answer-job `questionSeenAt` — never the question's INSERT, which a line corrected during the
 *    model call is older than, fix pass 5): «Salom, suyuq atir ham…» / «Toshkentga olib kelish kerak» asked about
 *    both, the listener re-thinks only an edit of the NEWEST line, and his «Ha, olamiz» was rewritten for «…suyuq atir
 *    va litiy batareya ham…» and went by itself.
 * Then the redraft waits for his eye.
 */
export async function answerStale(
  managerUserId: string,
  peerId: bigint,
  questionAnchor: bigint,
  anchorEditedAt: Date | null = null,
  questionDraftedAt: Date | null = null,
): Promise<boolean> {
  // Where the question's burst starts: after our newest ANSWER before its line (a deleted one included — what the
  // question saw is decided by the stamps below, never by what is left now). A holding line of ours answered nothing
  // and starts no burst (stage 1b P2, the context's own `burstSince`).
  const before = await db
    .select({ id: sql<string | null>`max(${tgMessages.tgMessageId})::text` })
    .from(tgMessages)
    .where(
      and(
        eq(tgMessages.managerUserId, managerUserId),
        eq(tgMessages.peerId, peerId),
        eq(tgMessages.direction, 'out'),
        lt(tgMessages.tgMessageId, questionAnchor),
        sql`NOT ${holdingLineSql(tgMessages)}`,
      ),
    );
  const burstAfter = before[0]?.id ? BigInt(before[0].id) : null;
  const rows = await db
    .select({
      tgMessageId: tgMessages.tgMessageId,
      body: tgMessages.body,
      editedAt: tgMessages.editedAt,
      deletedAt: tgMessageFlags.deletedAt,
      kept: keptFileSql(sql`${tgMessages}.id`).mapWith(Boolean),
    })
    .from(tgMessages)
    .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
    .where(
      and(
        eq(tgMessages.managerUserId, managerUserId),
        eq(tgMessages.peerId, peerId),
        eq(tgMessages.direction, 'in'),
        burstAfter === null ? undefined : gt(tgMessages.tgMessageId, burstAfter),
      ),
    );
  const anchor = rows.find((m) => m.tgMessageId === questionAnchor);
  // The line the question was asked about is gone, or is no longer the line he saw.
  if (!anchor || anchor.deletedAt !== null) return true;
  if (anchor.editedAt !== null && (anchorEditedAt === null || anchor.editedAt.getTime() > anchorEditedAt.getTime())) return true;
  // Another line of the burst it was asked about, changed after the question was drafted (no stamp: any change).
  const since = (at: Date | null) => at !== null && (questionDraftedAt === null || at.getTime() > questionDraftedAt.getTime());
  if (rows.some((m) => m.tgMessageId < questionAnchor && (since(m.deletedAt) || since(m.editedAt)))) return true;
  return rows.some((m) => m.tgMessageId > questionAnchor && m.deletedAt === null && asksAnew({ text: m.body ?? '', media: m.kept }, isNudge));
}
