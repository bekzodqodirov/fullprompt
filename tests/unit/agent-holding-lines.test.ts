import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AVIA_DAYS_DEFAULT } from '@/modules/platform/settings/service';
import { EYE_ONLY_WARNINGS } from '@/modules/wms/agent/auto-gate';
import { customerScriptOf, type AgentContext, type ChatMessage } from '@/modules/wms/agent/context';
import { holdsNumeral } from '@/modules/wms/agent/digits';
import { HOLDING_KEYS, HOLDING_LINES, HOLDING_REFUSAL_WORDS, holdingSentence, type HoldingRefusal } from '@/modules/wms/agent/holding';
import { AGENT_LIMITS } from '@/modules/wms/agent/limits';
import { AGENT_LOCALES, detectLocale, type AgentLocale } from '@/modules/wms/agent/locale';
import { checkAgentReply, checkTurn, dayPromise, timePromise, type PolicyInput } from '@/modules/wms/agent/policy';
import { customerLocaleOf, memoryFor, type ComposeReply } from '@/modules/wms/agent/run';
import { systemLocaleOf } from '@/modules/wms/agent/system-reply';
import { composeTurn } from '@/modules/wms/agent/turn';

/**
 * The holding line (stage 1b P2, `docs/ai-toliq/qurish/STAGE-1B-1C.md` §4.2, §6.3, §7; his 12 ⭐ a) — DERIVED over the
 * one map of sentences (`HOLDING_LINES`), so a sentence a later stage adds (1c's `code`, stage 2's `reading`) is tested
 * the day it is added: in its own language it passes the policy a real run puts a reply through with no block and no
 * stopping warning, states no figure, promises no time and no day, and reads as the language it is filed under.
 */

let seq = 0;
const msg = (body: string, direction: 'in' | 'out' = 'in'): ChatMessage => {
  seq += 1;
  return {
    ref: `#${seq}`,
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    tgMessageId: BigInt(seq),
    direction,
    media: null,
    fileName: null,
    sentAt: new Date('2026-11-20T07:00:00Z'),
    autoSent: false,
    editedAt: null,
    body,
  };
};

/** A customer writing in each language, then the question the AI took to a person. */
const QUESTION: Record<AgentLocale, readonly string[]> = {
  uz: ['Assalomu alaykum', 'Guanchjoudan yuk bor. Ombor yakshanba kuni ham ishlaydimi?'],
  uz_cyrl: ['Ассалому алайкум', 'Гуанчжоудан юк бор. Омбор якшанба куни ҳам ишлайдими?'],
  ru: ['Здравствуйте', 'Есть груз из Гуанчжоу. Склад работает в воскресенье?'],
  en: ['Hello', 'I have cargo from Guangzhou. Is the warehouse open on Sunday?'],
  fa: ['سلام', 'از گوانگژو بار دارم. انبار یکشنبه باز است؟'],
  zh: ['你好', '我有货从广州发。仓库星期天开门吗？'],
};

function chat(lines: readonly string[]): AgentContext {
  const messages = lines.map((b) => msg(b));
  return {
    managerUserId: 'u',
    peerId: 7124n,
    messages,
    history: messages,
    anchor: messages.at(-1)!,
    burst: messages,
    lastOut: null,
    lastQuote: null,
    identity: { clientId: null, leadId: 'l', strength: 'lead', codes: [], customerName: null, managerName: null, cargoAllowed: false },
    storedLocale: null,
    customerScript: customerScriptOf(messages),
    measures: [],
    openCalcs: [],
    ruleDecision: null,
  };
}

const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** A reply the way the run composes one — `text` its whole body, glossed for a language he cannot read. */
const reply = (text: string, language: AgentLocale): ComposeReply => ({
  replyNeeded: true,
  replyText: text,
  language,
  // The English line is glossed as every English reply is (G5 asks it); the gloss is his own Uzbek sentence.
  glossUz: language === 'en' ? HOLDING_LINES.question.uz! : '',
  category: 'other',
  confidence: null,
  needsOwner: false,
  ownerQuestion: '',
  nextStep: 'wait',
  actions: [],
  usedFactIds: [],
  citedMessageRefs: [],
});

/** The world a run's policy reads, on the memory a real run stores (`policyFor`'s mapping, the world read as empty). */
function world(ctx: AgentContext, c: ComposeReply): Omit<PolicyInput, 'body'> {
  const mem = memoryFor(ctx, { compose: c, tools: [], outcomes: [], usage, aviaDays: AVIA_DAYS_DEFAULT }, [], 'gsr-test');
  return {
    language: mem.language,
    customerScript: mem.customerScript,
    numberSources: mem.sources,
    removeWhole: [],
    ownCodes: mem.ownCodes,
    bookCodes: new Set(),
    codePrefix: 'GS',
    allowedPhones: mem.allowedPhones,
    allowedUrls: mem.allowedUrls,
    mapUrls: mem.mapUrls,
    askedLocation: mem.askedLocation,
    staffNames: [],
    customerNames: [],
    canary: mem.canary,
    fingerprintPeers: 0,
    urlsToChat7d: 0,
    urlsToday: 0,
    hasEstimate: mem.hasEstimate,
    fromOurWarehouse: mem.fromOurWarehouse === true,
    factNameWords: mem.factNameWords ?? [],
    askedMode: mem.askedMode ?? null,
    hasGloss: mem.hasGloss === true,
    aviaOnly: mem.aviaOnly === true,
    aviaMentioned: mem.aviaMentioned === true,
    quotableHan: mem.quotableHan ?? '',
  };
}

/**
 * A word that tells the customer WHEN — «bir daqiqa», «tez orada», «сейчас», «soon»: the model is told not to say them
 * (rules 13-14) because each is a promise, and the code's sentence says none either. The policy's readers above catch a
 * dispatch promise and a figure; this list is the rest of «never a time» (§6.3), for every language the map holds.
 */
const TIME_WORD =
  /(?<![\p{L}])(?:daqiqa\p{L}*|soat\p{L}*|tez\s+orada|hozir\p{L}*|ertaga|bugun\p{L}*|дақиқа\p{L}*|соат\p{L}*|тез\s+орада|ҳозир\p{L}*|эртага|бугун\p{L}*|минут\p{L}*|час\p{L}*|скоро|сейчас|завтра|сегодня|minutes?|hours?|soon|now|today|tomorrow)(?![\p{L}])/iu;

const stopping = (codes: readonly { code: string }[]) =>
  codes.filter((w) => !(EYE_ONLY_WARNINGS as readonly string[]).includes(w.code)).map((w) => w.code);

/** Every (key, language, sentence) the map holds — what each test below walks. */
const SENTENCES = HOLDING_KEYS.flatMap((key) =>
  Object.entries(HOLDING_LINES[key]).map(([locale, text]) => ({ key, locale: locale as AgentLocale, text: text! })),
);

describe('the map — what a key says in which language (his 12 ⭐ a)', () => {
  it('1b writes the question’s sentence in the four languages he reads or approved, as §6.3 words them', () => {
    // DELIBERATE EDIT (stages 3a P5, 1c and 2a): a complaint's line, a file's and a hand-over's (3a P3) — each has its own test below.
    expect([...HOLDING_KEYS]).toEqual(['question', 'code', 'complaint', 'reading', 'callback', 'callback_hour', 'handover', 'seller_calls']);
    expect(HOLDING_LINES.code).toEqual({
      uz: 'Buyurtmangizni rasmiylashtiryapman — kod va manzilni shu yerga yuboraman.',
      uz_cyrl: 'Буюртмангизни расмийлаштиряпман — код ва манзилни шу ерга юбораман.',
      ru: 'Оформляю ваш заказ — код и адрес отправлю сюда.',
      en: "I'm registering your order — I'll send the code and the address here.",
    });
    expect(HOLDING_LINES.question).toEqual({
      uz: 'Savolingizni aniqlashtiryapman — javobini shu yerga yozaman.',
      uz_cyrl: 'Саволингизни аниқлаштиряпман — жавобини шу ерга ёзаман.',
      ru: 'Уточняю ваш вопрос — ответ напишу сюда.',
      en: "I'm checking this for you — I'll write the answer here.",
    });
  });

  it('3a adds the complaint’s, in the same four — «rahbarga yetkazdim» and nothing promised (L18)', () => {
    expect(HOLDING_LINES.complaint).toEqual({
      uz: 'Noqulaylik uchun uzr so‘raymiz. Murojaatingizni rahbarimizga yetkazdim.',
      uz_cyrl: 'Ноқулайлик учун узр сўраймиз. Мурожаатингизни раҳбаримизга етказдим.',
      ru: 'Приносим извинения за неудобство. Передал ваше обращение руководителю.',
      en: "We apologise for the inconvenience. I've passed your message on to our manager.",
    });
  });

  it('Persian and Chinese have none until he approves a glossed wording — a chat in them gets no holding line', () => {
    for (const key of HOLDING_KEYS) {
      expect(holdingSentence(key, 'fa')).toBeNull();
      expect(holdingSentence(key, 'zh')).toBeNull();
    }
    expect(HOLDING_REFUSAL_WORDS.locale).toBe('bu tilda kutish xabari hali yo‘q');
  });

  it('every refusal is said in his words on the card; the fuse names its own number', () => {
    const refusals: HoldingRefusal[] = ['server_behind', 'off', 'agent_off', 'not_armed', 'sending_off', 'taken_over', 'muted', 'locale', 'fuse', 'day_cap'];
    expect(Object.keys(HOLDING_REFUSAL_WORDS).sort()).toEqual([...refusals].sort());
    for (const r of refusals) expect(HOLDING_REFUSAL_WORDS[r].trim().length, r).toBeGreaterThan(5);
    expect(AGENT_LIMITS.holdingPerChatPerDay).toBe(3);
    expect(HOLDING_REFUSAL_WORDS.fuse).toContain(String(AGENT_LIMITS.holdingPerChatPerDay));
  });
});

describe('every sentence, in its own language (derived over the map)', () => {
  for (const { key, locale, text } of SENTENCES) {
    it(`${key} · ${locale}: no block and no stopping warning, no figure, no time, no day, read as ${locale}`, () => {
      expect(AGENT_LOCALES).toContain(locale);
      const ctx = chat(QUESTION[locale]);
      // The language the code would say it in — the chat's, read as the tayyor matn reads it.
      expect(systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript)).toBe(locale);
      const c = reply(text, locale);
      const judged = checkAgentReply({ ...world(ctx, c), body: text });
      expect(judged.blocks.map((b) => b.code), text).toEqual([]);
      expect(stopping(judged.warnings), text).toEqual([]);
      expect(holdsNumeral(text), text).toBe(false);
      expect(timePromise(text), text).toBe(false);
      expect(dayPromise(text), text).toBe(false);
      expect(TIME_WORD.test(text), text).toBe(false);
      const read = detectLocale(text);
      expect(read.locale === locale || (locale === 'uz_cyrl' && read.script === 'cyrillic'), `${text} → ${JSON.stringify(read)}`).toBe(true);
    });
  }

  it('«bir daqiqa» or «tez orada» put into a sentence is caught — the readers above are the fence a later wording meets', () => {
    expect(holdsNumeral('Savolingizni aniqlashtiryapman — bir daqiqa, javobini shu yerga yozaman.')).toBe(true);
    expect(TIME_WORD.test('Savolingizni aniqlashtiryapman — bir daqiqa, javobini shu yerga yozaman.')).toBe(true);
    expect(TIME_WORD.test('Savolingizni aniqlashtiryapman — tez orada javobini shu yerga yozaman.')).toBe(true);
    expect(TIME_WORD.test('Уточняю ваш вопрос — скоро напишу ответ сюда.')).toBe(true);
    expect(timePromise('Yukingiz 2 kunda yetib keladi.')).toBe(true);
  });
});

describe('in a turn: the LAST part, the model’s words before it, the turn judged as sent', () => {
  it('a reply and the holding line make a two-part turn whose check stops nothing', () => {
    const ctx = chat(QUESTION.uz);
    const hold = holdingSentence('question', 'uz')!;
    const turn = composeTurn({ prose: ['Guanchjoudagi omborimiz manzilini yuboraman.'], holding: hold, max: 3 });
    expect(turn.map((p) => p.kind)).toEqual(['prose', 'holding']);
    const c = reply('x', 'uz');
    const judged = checkTurn({ ...world(ctx, c), parts: turn, partFingerprintPeers: [0, 0], turnFingerprintPeers: 0 });
    expect(judged.blocks.map((b) => b.code)).toEqual([]);
    expect(stopping(judged.warnings)).toEqual([]);
  });

  it('the script rule is not asked of the code’s holding part (R5) — only of the model’s own words', () => {
    // A Cyrillic chat answered in Russian prose: the Russian holding line is in the chat's own language — and an Uzbek
    // Latin one the code never picks here would be the code's, not the model's, to answer for.
    const ctx = chat(QUESTION.ru);
    const turn = composeTurn({ prose: ['Склад в Гуанчжоу работает по графику.'], holding: holdingSentence('question', 'uz')!, max: 3 });
    const judged = checkTurn({ ...world(ctx, reply('x', 'ru')), parts: turn, partFingerprintPeers: [0, 0], turnFingerprintPeers: 0 });
    expect(judged.blocks.map((b) => b.rule)).not.toContain('G5');
    // The same Uzbek words as the MODEL's prose are its own to answer for: G5 blocks them.
    const own = checkTurn({ ...world(ctx, reply('x', 'ru')), parts: [{ kind: 'prose', body: holdingSentence('question', 'uz')! }], partFingerprintPeers: [0], turnFingerprintPeers: 0 });
    expect(own.blocks.map((b) => b.rule)).toContain('G5');
  });
});

describe('holding.ts is the ONE writer of a holding line', () => {
  const root = join(__dirname, '..', '..');
  const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

  it('the sentence is the code’s — the model is never asked to write one (no tool, no schema field carries it)', () => {
    const tools = read('src/modules/wms/agent/tools.ts');
    for (const { text } of SENTENCES) expect(tools).not.toContain(text);
  });

  it('the alone draft is born approved by the system, its row a `holding` part, its audit `via: system`', () => {
    const src = read('src/modules/wms/agent/holding.ts');
    // DELIBERATE EDIT (stage 3a P5): a complaint's line is marked as one — it answers no question, so it is not counted
    // as a question's «aniqlashtiryapman». A hand-over's too (3a P3). A question's row is written exactly as before.
    expect(src).toMatch(/policy: \{ system: 'holding', \.\.\.\(line \? \{ line \} : \{\}\), parts, \.\.\.marker \} as never,\s+status: 'approved',/u);
    expect(src).toMatch(/const parts: TurnPart\[\] = \[\{ kind: 'holding', body: decision\.text \}\];/u);
    expect(src).toMatch(/after: \{ status: 'approved', via: 'system', system: 'holding', \.\.\.marker \}/u);
    // «O‘zi yuborish» asked again INSIDE the write, as the machine's press asks it.
    expect(src).toMatch(/if \(await autoPressStandsInTx\(tx, subject\.managerUserId\)\) return \{ ok: false, refusal: 'not_armed' \};/u);
  });
});
