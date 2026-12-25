import { normalizeDigits } from './digits';
import type { AgentLocale, ScriptName } from './locale';
import type { ComposeReply } from './run';
import type { SystemReplyReason } from './types';
import type { BurstMessage, Worthiness } from './worthy';

/**
 * The tayyor matn — the lines the CODE answers with when the model cannot (stage 1a P3, docs/ai-toliq/qurish/
 * STAGE-0-1A.md §4.4): a voice note it cannot hear (his 13 a), a photo or a file it cannot open (eyes are stage 2), a
 * Pashto message it cannot write. Today each was silence to the customer — a notice to him, or nothing at all — and a
 * customer who sends his invoice as a photo waited for nobody. Now he gets ONE honest line, and the owner gets the card.
 *
 * The line goes through everything a reply does — the policy on the same memory, the gate, the card, the same draft
 * writer (run `handleInbound`: one write site, J10) — and is marked `policy.system`, so the gate does not refuse it for
 * the very photo it answers (`media`) and the card says what it is. It states no cargo, no money and no code, and it
 * promises nothing: «write it as text» is all it asks.
 *
 * Words measured against the policy in the six languages (`tests/unit/agent-system-reply.test.ts`): no figure, no
 * promise word, no numeral character in the Chinese, and the Pashto line's Persian half holds more letters than its
 * Russian one — G5 judges a reply by its dominant script, and a long Russian half made the whole line Cyrillic. The media
 * line is NEUTRAL (J29): it asks for «the information you need» as text, never «kub and kg» of a customer who has just
 * given them, or of a coded client's cheque. Three wordings each, chosen by the chat (G10 counts identical texts).
 */

export interface SystemLine {
  text: string;
  /** His Uzbek reading of a line he cannot read (Persian, Chinese, English); '' where he reads the line itself. */
  glossUz: string;
}

const G_VOICE = 'Ovozli xabarni hozir eshita olmayapman — iltimos, yozib yuboring.';
const G_MEDIA = 'Faylni oldim, lekin hozircha ocha olmayapman — kerakli ma’lumotni matn bilan yozib yuboring.';
const G_PASHTO = 'Iltimos, fors yoki rus tilida yozing.';

const G_STOP = 'Tushunarli, bezovta qilmayman. Savolingiz bo‘lsa, o‘zingiz yozing — javob beraman.';

const lines = (gloss: string, texts: readonly [string, string, string]): readonly SystemLine[] =>
  texts.map((text) => ({ text, glossUz: gloss }));

export const SYSTEM_LINES: {
  voice: Record<AgentLocale, readonly SystemLine[]>;
  media: Record<AgentLocale, readonly SystemLine[]>;
  /** One language, Persian, with a SHORT Russian half — the customer reads one of the two. */
  pashto: readonly SystemLine[];
  /** «Menga yozmang», and nothing else (stage 8 P1): one wording per language, the promise the stop then keeps. */
  stop: Record<AgentLocale, readonly SystemLine[]>;
} = {
  voice: {
    uz: lines('', [
      'Ovozli xabaringizni hozir eshita olmayapman — iltimos, yozib yuboring.',
      'Ovozli xabarni hozircha tinglay olmayman — iltimos, matn bilan yozib yuboring.',
      'Kechirasiz, ovozli xabarni hozir eshita olmayapman — iltimos, yozib yuboring.',
    ]),
    uz_cyrl: lines('', [
      'Овозли хабарингизни ҳозир эшита олмаяпман — илтимос, ёзиб юборинг.',
      'Овозли хабарни ҳозирча тинглай олмайман — илтимос, матн билан ёзиб юборинг.',
      'Кечирасиз, овозли хабарни ҳозир эшита олмаяпман — илтимос, ёзиб юборинг.',
    ]),
    ru: lines('', [
      'Голосовое сообщение сейчас прослушать не могу — пожалуйста, напишите текстом.',
      'К сожалению, сейчас не могу прослушать голосовое — пожалуйста, напишите текстом.',
      'Извините, голосовые сообщения сейчас не открываются — напишите, пожалуйста, текстом.',
    ]),
    en: lines(G_VOICE, [
      'I can’t listen to voice messages right now — please type your message.',
      'Sorry, I’m unable to play voice notes at the moment — please write it as text.',
      'I can’t open voice messages for now — please send it as text.',
    ]),
    fa: lines(G_VOICE, [
      'فعلاً نمی‌توانم پیام صوتی را گوش کنم — لطفاً پیام را بنویسید.',
      'متأسفانه الان پیام صوتی را نمی‌توانم بشنوم — لطفاً متنی بنویسید.',
      'ببخشید، فعلاً پیام صوتی باز نمی‌شود — لطفاً بنویسید.',
    ]),
    zh: lines(G_VOICE, ['我现在听不了语音消息，请您用文字发过来。', '抱歉，暂时无法收听语音，请用文字写给我。', '不好意思，我现在打不开语音，麻烦您打字发过来。']),
  },
  media: {
    uz: lines('', [
      'Faylni oldim, lekin hozircha ocha olmayapman — kerakli ma’lumotni matn bilan yozib yuboring.',
      'Yuborganingizni oldim, ammo hozircha ocha olmayman — iltimos, kerakli ma’lumotni matn bilan yozing.',
      'Rahmat, oldim, lekin hozircha faylni ocha olmayapman — kerakli ma’lumotni yozib yuborsangiz bo‘ladi.',
    ]),
    uz_cyrl: lines('', [
      'Файлни олдим, лекин ҳозирча оча олмаяпман — керакли маълумотни матн билан ёзиб юборинг.',
      'Юборганингизни олдим, аммо ҳозирча оча олмайман — илтимос, керакли маълумотни матн билан ёзинг.',
      'Раҳмат, олдим, лекин ҳозирча файлни оча олмаяпман — керакли маълумотни ёзиб юборсангиз бўлади.',
    ]),
    // Russian past tense has a gender, and the persona may be a woman: «получен», never «получил» (fix review N6).
    ru: lines('', [
      'Файл получен, но пока не могу его открыть — напишите, пожалуйста, нужные данные текстом.',
      'Получено, но открыть пока не получается — пожалуйста, напишите нужное текстом.',
      'Спасибо, файл получен, но сейчас открыть его не могу — напишите нужную информацию текстом, пожалуйста.',
    ]),
    en: lines(G_MEDIA, [
      'I got your file, but I can’t open it for now — please type the details you need as text.',
      'Received, thank you — I can’t open files at the moment, so please write the details in a message.',
      'Thanks, I got it, but I can’t open it right now — please type the information as text.',
    ]),
    fa: lines(G_MEDIA, [
      'فایل را دریافت کردم، اما فعلاً نمی‌توانم آن را باز کنم — لطفاً اطلاعات لازم را به صورت متن بنویسید.',
      'دریافت شد، ولی الان نمی‌توانم بازش کنم — لطفاً اطلاعات را متنی بنویسید.',
      'ممنون، رسید، اما فعلاً باز نمی‌شود — لطفاً اطلاعات لازم را بنویسید.',
    ]),
    zh: lines(G_MEDIA, [
      '文件收到了，但我暂时打不开——请把需要的信息用文字发给我。',
      '已收到，不过现在打不开，请用文字写下需要的信息。',
      '谢谢，收到了，但暂时无法打开，麻烦您用文字发过来。',
    ]),
  },
  pashto: lines(G_PASHTO, [
    'لطفاً به فارسی یا روسی بنویسید. Пишите по-русски.',
    'لطفاً پیام را به زبان فارسی یا روسی بنویسید. Напишите по-русски.',
    'خواهش می‌کنم به فارسی یا روسی بنویسید. Можно по-русски.',
  ]),
  stop: {
    uz: [{ text: 'Tushunarli, bezovta qilmayman. Savolingiz bo‘lsa, o‘zingiz yozing — javob beraman.', glossUz: '' }],
    uz_cyrl: [{ text: 'Тушунарли, безовта қилмайман. Саволингиз бўлса, ўзингиз ёзинг — жавоб бераман.', glossUz: '' }],
    ru: [{ text: 'Понял вас, больше не побеспокою. Если появится вопрос — напишите сами, я отвечу.', glossUz: '' }],
    en: [{ text: 'Understood, I won’t bother you again. If you have a question, just write and I will answer.', glossUz: G_STOP }],
    fa: [{ text: 'متوجه شدم، دیگر مزاحم نمی‌شوم. اگر سؤالی داشتید خودتان بنویسید، پاسخ می‌دهم.', glossUz: G_STOP }],
    zh: [{ text: '好的，不再打扰您。如有问题，请随时给我留言，我会回复。', glossUz: G_STOP }],
  },
};

/** The card's own line for a tayyor matn (J33) — drawn from `policy.system` when the card is rendered, never a stored note. */
const CARD_HEAD: Record<SystemReplyReason, string> = {
  voice: '🎤 Mijoz ovozli xabar yubordi',
  media: '📎 Mijoz rasm yoki fayl yubordi',
  pashto: '🌐 Mijoz pushtu tilida yozdi',
  stop: '🚫 Mijoz «yozmang» dedi',
};

/**
 * The card's line: what the customer sent, and that the answer is the code's tayyor matn — «ketdi» only once it went (a
 * line claiming a send that did not happen is #1106's mistake). Quoted in Uzbek, so he reads it whatever the language.
 */
export function systemCardLine(reason: SystemReplyReason, went: boolean, glossUz: string): string {
  return `${CARD_HEAD[reason]} — ${went ? 'tayyor matn ketdi' : 'javob — tayyor matn'}: «${glossUz}»`;
}

/** The Uzbek reading of a tayyor matn, whichever wording and language went. */
export function systemGlossUz(reason: SystemReplyReason): string {
  return reason === 'stop' ? G_STOP : reason === 'voice' ? G_VOICE : reason === 'media' ? G_MEDIA : G_PASHTO;
}

const NOTHING_TOLD: ReadonlySet<SystemReplyReason> = new Set();

/**
 * Which tayyor matn a burst the model cannot answer gets (§4.4 and its finding 1) — null when it gets none. Pashto: the
 * Pashto line. A burst with no text: any kept photo or file → the media line; else any voice note or audio → the voice
 * line (a voice note beside a sticker is still a voice note — `draftWorthy` calls that burst `media_only`); a burst of
 * stickers, round videos or files storage refused (`other`) alone gets nothing, as today.
 *
 * `burst` is the customer's lines this line would answer — after our newest send, the ones the thread lost included
 * (`linesAfterOurSends`), oldest first — and `told` what this silence already said (`toldInSilence`). Of the kinds the
 * burst carries, the first one NOT yet said is the line (the check of the F1-F3 fixes, R1): a voice note after our media
 * line gets the voice line — read by kind of the whole burst, a photo earlier in it chose the media line, which was
 * told, and the run skipped `media_only` with nobody hearing the voice note.
 *
 * When every kind was said, the caller asks `told` and writes no second line — and the voice note still reaches HIM (the
 * voice notice, the run's promise that a voice note it does not answer again is heard by somebody) exactly once: the
 * voice kind is named iff a voice note is among `firstJudged`, the lines of the burst NO earlier run of this chat judged
 * (`linesFirstJudged`); else a photo names the media line, told, and is skipped quietly, as before 1a. The two rules
 * before this one read the burst instead, and both were wrong the same way — the burst holds voice notes an earlier
 * run already told him of, and none an earlier run never saw: «all said → the voice kind whenever the burst held one»
 * wrote «Mijoz yana ovozli xabar yubordi» on every later photo (one voice note, a notice per photo), and «the kind of
 * his newest line» told NOBODY of a voice note and a photo sent together — the voice note's own job stands down
 * `not_newest` (the photo landed within its wait), and the photo's run named the photo (the final check, F-coalesce).
 * `firstJudged` defaults to the whole burst: with no earlier run, every line is this run's to judge.
 */
export function systemReasonOf(
  w: Worthiness,
  burst: readonly BurstMessage[],
  told: ReadonlySet<SystemReplyReason> = NOTHING_TOLD,
  firstJudged: readonly BurstMessage[] = burst,
): SystemReplyReason | null {
  if (w.worthy) return null;
  if (w.reason === 'pashto') return 'pashto';
  if (w.reason !== 'voice_only' && w.reason !== 'media_only') return null;
  const kinds: SystemReplyReason[] = [];
  if (burst.some((m) => kindOfLine(m) === 'media')) kinds.push('media');
  if (burst.some((m) => kindOfLine(m) === 'voice')) kinds.push('voice');
  const owed = kinds.find((k) => !told.has(k));
  if (owed !== undefined) return owed;
  // Every kind said: a voice note no earlier run judged is told to him; anything else is a quiet skip (a sticker is no
  // line's kind, and a line an earlier run judged was that run's to tell of).
  if (firstJudged.some((m) => kindOfLine(m) === 'voice')) return 'voice';
  return firstJudged.some((m) => kindOfLine(m) === 'media') ? 'media' : null;
}

/** The tayyor matn a line of his asks for by itself: a photo or a file → media, a voice note or audio → voice. */
function kindOfLine(m: BurstMessage): 'media' | 'voice' | null {
  if (m.media === 'photo' || m.media === 'document' || m.media === 'video') return 'media';
  if (m.media === 'voice' || m.media === 'audio') return 'voice';
  return null;
}

/**
 * The language of a tayyor matn (§4.4 finding 3): the customer's language when what he said or what the chat
 * remembers names one (run `customerLocaleOf`), else by the chat's SCRIPT — G5 compares the reply's script with the
 * customer's, and an Uzbek Latin line to a Cyrillic chat was measured `wrong_script`: Cyrillic → Russian, Arabic →
 * Persian, Han → Chinese, Latin or nothing → Uzbek.
 */
export function systemLocaleOf(said: AgentLocale | null, script: ScriptName | null): AgentLocale {
  if (said !== null) return said;
  switch (script) {
    case 'cyrillic':
      return 'ru';
    case 'arabic':
      return 'fa';
    case 'han':
      return 'zh';
    default:
      return 'uz';
  }
}

/** One of the three wordings, the same for a chat every time (G10 counts identical texts across chats). */
function pick<T>(list: readonly T[], peerId: bigint): T {
  let h = 0;
  for (const c of String(peerId)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return list[h % list.length]!;
}

/** The tayyor matn for a burst, as the model's reply would come — so the rest of the run treats it as one. */
export function systemReplyFor(input: { reason: SystemReplyReason; locale: AgentLocale; peerId: bigint }): ComposeReply {
  const language: AgentLocale = input.reason === 'pashto' ? 'fa' : input.locale;
  const line = input.reason === 'pashto' ? pick(SYSTEM_LINES.pashto, input.peerId) : pick(SYSTEM_LINES[input.reason][language], input.peerId);
  return {
    replyNeeded: true,
    replyText: line.text,
    language,
    glossUz: line.glossUz,
    // `other`: the drafts' category CHECK admits seven labels, and `status` would ask for a cargo reading
    // (`status_unbacked`) the line never claims.
    category: 'other',
    // No model rated it.
    confidence: null,
    needsOwner: false,
    ownerQuestion: '',
    nextStep: 'wait',
    actions: [],
    usedFactIds: [],
    citedMessageRefs: [],
  };
}

/**
 * Every tayyor matn's text, folded, with the reason it answers — what «our line was one, and which» is read against.
 *
 * Both sides through ONE fold, the one the chat is read in (context `chatForm` → `normalizeDigits`, NFKC): an
 * uncopied send comes back as its outbox body, raw, and a copied one as the thread's copy, folded — and NFKC makes the
 * Chinese lines' full-width «，» a «,», so a table of raw texts never knew the thread's copy of a zh line (the check of
 * the F1-F3 fixes, R2: a copied zh media line, and the next photo of the same silence got it again). Folding the table
 * and the line alike reads both forms as one.
 */
const fold = (t: string) => normalizeDigits(t).toLowerCase().replace(/\s+/gu, ' ').trim();
const LINE_REASON = new Map<string, SystemReplyReason>([
  ...Object.values(SYSTEM_LINES.voice).flat().map((l) => [fold(l.text), 'voice'] as const),
  ...Object.values(SYSTEM_LINES.media).flat().map((l) => [fold(l.text), 'media'] as const),
  ...Object.values(SYSTEM_LINES.stop).flat().map((l) => [fold(l.text), 'stop'] as const),
  ...SYSTEM_LINES.pashto.map((l) => [fold(l.text), 'pashto'] as const),
]);

/** Which tayyor matn a line of ours is — null for any other line. */
export function systemReasonOfLine(body: string | null | undefined): SystemReplyReason | null {
  return LINE_REASON.get(fold(body ?? '')) ?? null;
}

/** A line of ours is a tayyor matn, whichever. */
export function isSystemLine(body: string | null | undefined): boolean {
  return systemReasonOfLine(body) !== null;
}

/**
 * One of OUR sends Telegram took whose thread copy is not stored — 'unknown' (handed over, the answer lost: perhaps
 * delivered, and NEVER sent again, outbox-store), or 'sent' with no message id (a RANDOM_ID_DUPLICATE: it went, its
 * echo cannot be written) or with a copy that failed to land. The customer may well have read it, and the thread does
 * not show it: its words and the moment it left (else its claim before the send), the clock the loop reads it by.
 */
export interface UncopiedSend {
  at: Date;
  body: string;
  /** A holding line of ours (an outbox `holding` part, stage 1b P2) — it answered nothing. Absent = not one. */
  holding?: boolean;
}

/**
 * Does our lost send stand before a chat line stamped `lineAt`? The ONE placement both readers use — `toldInSilence`
 * (what the gate and the run read as said) and `linesAfterOurSends` (which lines the run's line answers) — so the two
 * cannot place a send differently.
 *
 * At the thread's own granularity (the check of the R1 fix): Telegram stamps his lines in WHOLE seconds
 * (`msg.date * 1000`) and a lost send's moment is the server's, to the millisecond. Compared as they are, a photo he
 * sent right after our 12:00:05.700 send, stamped 12:00:05, sorted before it — and the line it was owed was dropped,
 * nobody answering. So the send's moment is floored to its second and a line in that SAME second stands after it: a tie
 * is answered, never dropped. A send answers lines many seconds older (the run waits out his typing before it writes),
 * so the line in its second is the one that came after it.
 */
function sendStandsBefore(send: UncopiedSend, lineAt: Date): boolean {
  return Math.floor(send.at.getTime() / 1000) * 1000 <= lineAt.getTime();
}

/** A lost send as a line of ours in the walk — a holding one stays marked. */
function sendLine(send: UncopiedSend): { direction: 'out'; body: string; holding?: boolean } {
  return { direction: 'out', body: send.body, ...(send.holding === true ? { holding: true } : {}) };
}

/**
 * The tayyor matns already said in this SILENCE (§4.4 «once per silence»): our own lines read back from the newest, up
 * to the first that is not one — a reply of ours is where the silence began. The burst after them gets no second line
 * OF THE SAME KIND: the customer was told, and a line per photo of a ten-page invoice is a robot talking to itself. A
 * line of another kind is still owed: a Pashto message after our «can't open the file» has never been asked to write in
 * Persian or Russian (fix review N2 — «any line said» told him the Pashto line went when it never had), and a photo
 * after the media line and a voice line is still told (the walk does not stop at the newest line).
 *
 * Our sends with no thread copy (`uncopied`) are lines of ours too (the independent check of the seam fixes, F1): read
 * from the thread alone, an 'unknown' media line was never said, so the next photo of the SAME silence got the very
 * line again — and pressed by itself, since the gate asks a tayyor matn this sentence and not the loop's own repeat.
 * Each is placed by its own moment among the chat's lines (`sendStandsBefore`: after every line stamped in an earlier
 * second, before every line of its own second or later — the way a copied send stands after the lines before it in the
 * thread) — and counts as what it is: a tayyor matn says it was told, any other reply begins the silence anew (its
 * words reached the customer as surely as the line did). The chat's lines keep the order they come in; only the
 * uncopied sends are slotted in.
 *
 * A HOLDING line of ours (stage 1b P2, last-out.ts) is walked over, never where the silence began: «…javobini shu
 * yerga yozaman» answered nothing, so a customer told «I can't open this file, write it» earlier in the same silence
 * is not told again after it — and the line itself is no tayyor matn, so it says nothing was told either. Only the
 * three ACK reasons (`systemReasonOfLine`) count as told.
 */
export function toldInSilence(
  messages: readonly { direction: 'in' | 'out'; body: string | null; sentAt: Date; holding?: boolean }[],
  uncopied: readonly UncopiedSend[] = [],
): ReadonlySet<SystemReplyReason> {
  const lines: { direction: 'in' | 'out'; body: string | null; holding?: boolean }[] = [];
  const sends = [...uncopied].sort((a, b) => a.at.getTime() - b.at.getTime());
  let next = 0;
  for (const m of messages) {
    // Every uncopied send that stands before this line goes in before it.
    while (next < sends.length && sendStandsBefore(sends[next]!, m.sentAt)) lines.push(sendLine(sends[next++]!));
    lines.push(m);
  }
  while (next < sends.length) lines.push(sendLine(sends[next++]!));
  const told = new Set<SystemReplyReason>();
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = lines[i]!;
    if (m.direction !== 'out' || m.holding === true) continue;
    const reason = systemReasonOfLine(m.body);
    if (reason === null) break;
    told.add(reason);
  }
  return told;
}

/**
 * The customer's lines a tayyor matn answers (the check of the F1-F3 fixes, R1): the burst — his lines after our
 * newest copied send — less those that stood before our newest send the thread LOST, placed exactly as `toldInSilence`
 * places it (`sendStandsBefore`: a line of an earlier second stands before it, a line of its own second after it). Our
 * lost media line told him about the photo before it; the voice note after it is what is owed. Only the tayyor matn's
 * choice reads this — the burst a model reply sees is the thread's, unchanged. A lost HOLDING line answered no line
 * (stage 1b P2): it is never the send the lines are measured from.
 */
export function linesAfterOurSends<T extends { sentAt: Date }>(burst: readonly T[], uncopied: readonly UncopiedSend[]): T[] {
  const newest = uncopied
    .filter((s) => s.holding !== true)
    .reduce<UncopiedSend | null>((a, s) => (a === null || s.at.getTime() > a.at.getTime() ? s : a), null);
  if (newest === null) return [...burst];
  return burst.filter((m) => sendStandsBefore(newest, m.sentAt));
}

/**
 * The lines this run is the FIRST to judge (`systemReasonOf`'s `firstJudged`): those newer than `judgedThrough`, the
 * anchor of the newest earlier run of this chat that judged its burst (run `judgedThroughOf`) — every line at or before
 * that anchor was in its burst, and what was owed for it was that run's to say. Null — no run judged yet — leaves every
 * line. By Telegram's message id, the order the anchors are numbered in, never by a clock.
 */
export function linesFirstJudged<T extends { tgMessageId: bigint }>(lines: readonly T[], judgedThrough: bigint | null): T[] {
  return judgedThrough === null ? [...lines] : lines.filter((m) => m.tgMessageId > judgedThrough);
}
