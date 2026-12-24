import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AVIA_DAYS_DEFAULT } from '@/modules/platform/settings/service';
import type { AgentContext, ChatMessage } from '@/modules/wms/agent/context';
import { normalizeDigits } from '@/modules/wms/agent/digits';
import type { KbHit } from '@/modules/wms/agent/kb';
import type { AgentLocale, ScriptName } from '@/modules/wms/agent/locale';
import { airMentionIn, namesMode, PHONE_RE, pricedRoadOf, roadChoiceIn } from '@/modules/wms/agent/numbers';
import {
  addressAnchorsOf,
  checkAgentReply,
  EXCLUSION_SENTENCE,
  isReceivingAddressFact,
  statesChinaAddress,
  withoutQuotedHan,
  type AddressAnchors,
  type PolicyInput,
} from '@/modules/wms/agent/policy';
import {
  addsHandOver,
  askedModeOf,
  asksWhereToSend,
  aviaOwnerQuestion,
  chatRoadOf,
  memoryFor,
  railChat,
  shipmentWeightIn,
  talksDelivery,
  withAviaGuard,
  withAviaRule,
  withStandingAvia,
  type ComposeReply,
} from '@/modules/wms/agent/run';
import { chatForm } from '@/modules/wms/agent/context';
import { joinParts, type TurnPart } from '@/modules/wms/agent/turn';
import { WAREHOUSE_ADDRESS_SEED } from '@/modules/wms/agent/kb';
import { GS_REMINDER, SEED_FACTS } from '@/modules/wms/agent/seed-kb';
import type { ToolOutcome } from '@/modules/wms/agent/tools';

/**
 * His fourth set (2026-10-24, docs/AI-SOTUVCHI.md §17.14): the three China
 * receiving warehouses, verbatim, and «2 yukini infosini menga bersang men
 * adres beraman telegramda sorasin» — the flight's address is HIS. Fixtures
 * are the seeded facts as a run's prompt carries them (kb.ts `hitOf`), and
 * replies a model would write; no figure is computed by the code under test.
 */

const msg = (body: string): ChatMessage => ({
  ref: '#1',
  id: '00000000-0000-4000-8000-000000000001',
  tgMessageId: 1n,
  direction: 'in',
  media: null,
  fileName: null,
  sentAt: new Date(),
  autoSent: false,
  editedAt: null,
  body,
});

function ctxOf(
  body: string,
  customerScript: ScriptName,
  earlier: ChatMessage[] = [],
  measures: AgentContext['measures'] = [],
  lastQuote: AgentContext['lastQuote'] = null,
): AgentContext {
  const m = { ...msg(body), ref: `#${earlier.length + 1}`, tgMessageId: BigInt(earlier.length + 1) };
  const messages = [...earlier, m];
  // The burst as `loadContext` cuts it: every inbound line since our last one.
  const lastOutIndex = messages.map((x) => x.direction).lastIndexOf('out');
  return {
    managerUserId: 'u',
    peerId: 1n,
    messages,
    history: messages,
    anchor: m,
    burst: messages.slice(lastOutIndex + 1).filter((x) => x.direction === 'in'),
    lastOut: lastOutIndex >= 0 ? messages[lastOutIndex]! : null,
    lastQuote,
    identity: { clientId: null, leadId: 'l', strength: 'lead', codes: [], customerName: null, managerName: null, cargoAllowed: false },
    storedLocale: null,
    customerScript,
    measures,
    openCalcs: [],
    ruleDecision: null,
  };
}

const compose = (language: AgentLocale, patch: Partial<ComposeReply> = {}): ComposeReply => ({
  replyNeeded: true,
  replyText: 'x',
  language,
  glossUz: language === 'zh' ? 'Salom, Ivu omborining manzili quyidagicha.' : '',
  category: 'faq',
  confidence: 0.9,
  needsOwner: false,
  ownerQuestion: '',
  nextStep: 'wait',
  actions: [],
  usedFactIds: [],
  citedMessageRefs: [],
  ...patch,
});

/** The seeded knowledge as `generalFacts` serves it — phones read the way `hitOf` reads them. */
const FACTS: KbHit[] = SEED_FACTS.map((f, i) => ({
  id: `00000000-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`,
  ref: `F${i}`,
  answer: f.answer,
  phones: [...normalizeDigits(f.answer).matchAll(PHONE_RE)].map((m) => m[0]),
  urls: [],
}));
const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const answer = (key: string) => SEED_FACTS.find((f) => f.key === key)!.answer;
/** The receiving warehouses as `policyFor` reads them: every live fact under the address seed key. */
const ANCHORS: AddressAnchors = addressAnchorsOf(
  SEED_FACTS.filter((f) => f.key.startsWith(WAREHOUSE_ADDRESS_SEED)).map((f) => f.answer),
  [GS_REMINDER],
);
const said = (body: string, n: number, direction: 'in' | 'out' = 'in'): ChatMessage => ({
  ...msg(body),
  ref: `#${n}`,
  tgMessageId: BigInt(n),
  direction,
});
type ToolCall = { name: string; ok: boolean; text: string; estimate: boolean };
/**
 * The avia rule over a run's tools and outcomes, as `runOnce` calls it — with his price act OFF, the state every
 * case below was written for (spec SPEC-P1-v2 §1.2: off, the rule is today's byte for byte). `ruleArmed` is the
 * same rule with «Narx» ticked and the layer armed.
 */
const rule = (c: ComposeReply, outcomes: ToolOutcome[], ctx: AgentContext, tools: ToolCall[] = []) =>
  withAviaRule(c, { outcomes, tools }, ctx, { priceArmed: false });
const ruleArmed = (c: ComposeReply, outcomes: ToolOutcome[], ctx: AgentContext, tools: ToolCall[] = []) =>
  withAviaRule(c, { outcomes, tools }, ctx, { priceArmed: true });
/** The flight he approved a draft for, as `loadContext` reads it back. */
const AIR_QUOTE: AgentContext['lastQuote'] = { road: 'air', air: { kg: 30, origin: 'Shenzhen' }, at: new Date(0), echoes: [], edited: false };
const ROAD_QUOTE: AgentContext['lastQuote'] = { road: 'road', air: null, at: new Date(0), echoes: [], edited: false };

/** The policy over a reply, on the memory a real run stores — as `policyFor` maps it. */
function judge(
  customer: string | AgentContext,
  script: ScriptName,
  language: AgentLocale,
  reply: string,
  outcomes: ToolOutcome[] = [],
  tools: ToolCall[] = [],
) {
  return verdict(customer, script, language, reply, outcomes, tools).blocks.map((b) => b.code);
}

function verdict(
  customer: string | AgentContext,
  script: ScriptName,
  language: AgentLocale,
  reply: string,
  outcomes: ToolOutcome[] = [],
  tools: ToolCall[] = [],
) {
  const ctx = typeof customer === 'string' ? ctxOf(customer, script) : customer;
  const mem = memoryFor(ctx, { compose: compose(language), tools, outcomes, usage, aviaDays: AVIA_DAYS_DEFAULT }, FACTS, 'gsr-t');
  const input: PolicyInput = {
    body: reply,
    language: mem.language,
    customerScript: mem.customerScript,
    numberSources: mem.sources,
    removeWhole: [],
    ownCodes: [],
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
    warehouseAddress: ANCHORS,
  };
  return checkAgentReply(input);
}

describe('a warehouse address quoted from the knowledge goes out in the customer\'s own language', () => {
  it.each([
    ['Ivu omboringiz manzilini tashlang', 'china_address_yiwu@1'],
    ['Guanchjou manzil kerak', 'china_address_guangzhou@1'],
    ['Xorgosga yubormoqchiman, manzil?', 'china_address_horgos@1'],
  ])('«%s» → the fact verbatim in an Uzbek reply: nothing blocks', (customer, key) => {
    // Measured whole, the Chinese address outweighed the Uzbek sentence and every one read `wrong_script`.
    expect(judge(customer, 'latin', 'uz', `Assalomu alaykum! ${answer(key)}`)).toEqual([]);
  });

  it('…a Russian reply carrying it copied without its spaces, and the reminder\'s Chinese line', () => {
    const reply =
      'Здравствуйте! Адрес склада в Иу: 浙江省义乌市稠江街道荷花南街2255号，周先生，小周 13429089596. ' +
      'Перед отправкой не забудьте написать GS код (маркировку). 发货前请不要忘记标注GS编码（唛头）。';
    expect(judge('Адрес склада в Иу?', 'cyrillic', 'ru', reply)).toEqual([]);
  });

  it('a Chinese reply that is mostly the quoted address is still a Chinese reply (review D1)', () => {
    // Measured without the quoted stretches, the fact's Uzbek words and the reminder outweighed «您好».
    expect(judge('义乌仓库地址？', 'han', 'zh', `您好！${answer('china_address_yiwu@1')}`)).not.toContain('wrong_script');
  });

  it('the «亿» in a warehouse\'s NAME is no spelled-out figure (review D2)', () => {
    expect(judge('Xorgosga 10 kub yubormoqchiman, manzil?', 'latin', 'uz', `Assalomu alaykum! 10 kub uchun: ${answer('china_address_horgos@1')}`)).toEqual([]);
    // …while a figure the model spells out in Chinese still is.
    expect(judge('Xorgosga 10 kub, narxi?', 'latin', 'uz', 'Assalomu alaykum! 10 kub uchun 五百美元 bo\'ladi.')).toContain('number_unverifiable');
    // …and so is a lone «亿» the facts happen to hold: a stretch too short to be a quotation is the reply's own.
    expect(judge('Xorgosga 10 kub, narxi?', 'latin', 'uz', 'Assalomu alaykum! 10 kub uchun 1亿 dollar.')).toContain('number_unverifiable');
  });

  it('…and a Chinese reply to a Chinese customer is measured in Chinese, as before', () => {
    expect(judge('义乌仓库地址？', 'han', 'zh', '您好！义乌仓库地址：浙江省 义乌市 稠江街道 荷花南街 2255号，周先生，小周 13429089596。')).toEqual([]);
  });

  it('the model\'s OWN Chinese to an Uzbek customer is still the wrong script — only what a fact holds is the fact\'s', () => {
    expect(judge('Ivu manzili?', 'latin', 'uz', 'Assalomu alaykum! 您好，您的货物已经到达我们的仓库，请尽快来取货，谢谢您的耐心等待。')).toContain('wrong_script');
    // The piece a fact holds is taken out; the rest of the stretch stays.
    expect(withoutQuotedHan('A 浙江省义乌市 B 您好朋友 C', '浙江省义乌市')).toBe('A  B 您好朋友 C');
  });

  it('a street number or contact the facts do not hold is still refused', () => {
    expect(judge('Ivu manzili?', 'latin', 'uz', `Assalomu alaykum! ${answer('china_address_yiwu@1').replace('13429089596', '13900001111')}`)).toContain(
      'foreign_phone',
    );
  });
});

describe('an avia quote: the address is his (his fourth set «2»)', () => {
  const air: ToolOutcome = {
    ok: true,
    text: '',
    estimate: true,
    air: { kg: 30, origin: 'Shenzhen' },
    sources: [
      { value: 510, kind: 'money', label: 'avia (tarif × kg)', origin: 'tool', currency: 'USD', role: 'total' },
      { value: 17, kind: 'money', label: 'avia tarifi', origin: 'tool', currency: 'USD', role: 'rate' },
      { value: 30, kind: 'measure', label: 'mijoz #1', origin: 'tool' },
    ],
  };
  const truck: ToolOutcome = {
    ok: true,
    text: '',
    estimate: true,
    sources: [{ value: 640, kind: 'money', label: "yo'lkira (sayt)", origin: 'tool', currency: 'USD', role: 'total' }],
  };
  const quoted = "Avia bilan taxminan 510 $ bo'ladi. Boj va QQS alohida hisoblanadi.";
  const aviaChat = ctxOf('Shenzhendan avia 30 kg', 'latin');

  it('a China address in an avia-only reply is refused — the warehouse fact and a Chinese mobile alike', () => {
    expect(judge('Shenzhendan avia 30 kg', 'latin', 'uz', `${quoted} ${answer('china_address_yiwu@1')}`, [air])).toContain('avia_address');
    expect(judge('Shenzhendan avia 30 kg', 'latin', 'uz', quoted, [air])).toEqual([]);
  });

  it('a reply quoting the truck AND the flight may give the truck\'s warehouse — the rule is the flight\'s alone', () => {
    expect(judge('Shenzhendan avia 30 kg', 'latin', 'uz', `${quoted} ${answer('china_address_yiwu@1')}`, [air, truck])).not.toContain('avia_address');
  });

  it('what reads as a receiving warehouse\'s address, and what does not', () => {
    // A warehouse's own contact, however it is spaced or prefixed.
    expect(statesChinaAddress('Telefon: 13429089596', ANCHORS)).toBe(true);
    expect(statesChinaAddress('Telefon: +86 134 2908 9596', ANCHORS)).toBe(true);
    expect(statesChinaAddress('ASQAR 18309082036', ANCHORS)).toBe(true);
    // A piece of a warehouse's street address, copied without its spaces.
    expect(statesChinaAddress('浙江省 义乌市 稠江街道 荷花南街', ANCHORS)).toBe(true);
    expect(statesChinaAddress('地址：义乌市稠江街道荷花南街', ANCHORS)).toBe(true);
    // The subdistrict alone is every supplier's in it (review #1538) — «稠江街道贝村路88号» is not ours.
    expect(statesChinaAddress('浙江省 义乌市 稠江街道', ANCHORS)).toBe(false);
    expect(statesChinaAddress('义乌市稠江街道贝村路88号', ANCHORS)).toBe(false);
    expect(statesChinaAddress('Umriddin, +998 95 018 30 33', ANCHORS)).toBe(false);
    expect(statesChinaAddress('Ivu (义乌) va Guanchjou (广州)', ANCHORS)).toBe(false);
    expect(statesChinaAddress("Avia bilan taxminan 510 $ bo'ladi.", ANCHORS)).toBe(false);
    // Review D3: ordinary Chinese words that carry 市/区/路/号 are no warehouse's address.
    expect(statesChinaAddress('您好，请问您从哪个城市发货？', ANCHORS)).toBe(false);
    expect(statesChinaAddress('空运路线：从义乌市出发，请提供电话号码。', ANCHORS)).toBe(false);
    expect(statesChinaAddress('我们是国际物流公司，地区不限。', ANCHORS)).toBe(false);
    // «国际物流中心» is in Horgos's name — and in every forwarder's; a piece with no street character names nobody.
    expect(statesChinaAddress('我们有自己的国际物流中心。', ANCHORS)).toBe(false);
    // …and a Chinese mobile that is no warehouse's is G6's `foreign_phone`, not this rule's.
    expect(statesChinaAddress('Telefon: 13900001111', ANCHORS)).toBe(false);
    // No warehouse facts read — nothing is anybody's address.
    expect(statesChinaAddress(answer('china_address_yiwu@1'), { pieces: [], phones: [], houseNumbers: [] })).toBe(false);
  });

  it('a Chinese avia reply that asks where the cargo starts is no address (review D3)', () => {
    expect(judge('从深圳空运30公斤多少钱？', 'han', 'zh', '您好！空运大约510美元。请问您从哪个城市发货？', [air])).not.toContain('avia_address');
  });

  it('a follow-up «manzil?» in an avia chat: no warehouse address, and the card asks him (review D4)', () => {
    const chat = ctxOf(
      'Manzil qayerga yuboraman?',
      'latin',
      [said('Shenzhendan avia 30 kg qancha?', 1), said("Avia bilan taxminan 510 $ bo'ladi.", 2, 'out')],
      [{ ref: 'w1', kind: 'weight', value: 30, messageRef: '#1' }],
      AIR_QUOTE,
    );
    // No tool ran this time — the flight was quoted one burst back, on the draft he approved.
    expect(judge(chat, 'latin', 'uz', `Assalomu alaykum! ${answer('china_address_yiwu@1')}`)).toContain('avia_address');
    const asked = rule(compose('uz'), [], chat);
    expect(asked.needsOwner).toBe(true);
    expect(asked.ownerQuestion).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }));
    // He typed the avia price himself (no draft): our own last quote still says which road it was.
    const typed = ctxOf('Manzil qayerga yuboraman?', 'latin', [
      said('Shenzhendan 30 kg qancha?', 1),
      said("Avia bilan 510 $ bo'ladi, 2-5 kunda.", 2, 'out'),
    ]);
    expect(judge(typed, 'latin', 'uz', `Assalomu alaykum! ${answer('china_address_yiwu@1')}`)).toContain('avia_address');
    // A truck chat asking the same question is answered from the knowledge, as before.
    const road = ctxOf('Manzil qayerga yuboraman?', 'latin', [said('Ivudan fura bilan 5 kub qancha?', 1)]);
    expect(judge(road, 'latin', 'uz', `Assalomu alaykum! ${answer('china_address_yiwu@1')}`)).not.toContain('avia_address');
    expect(rule(compose('uz'), [], road)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
    // An avia chat that asks something else is not his address question — «where IS my cargo» included.
    for (const body of ['Necha kunda keladi?', 'Yuk qayerda?', 'Где мой груз?']) {
      const other = ctxOf(body, 'latin', [said('Shenzhendan avia 30 kg qancha?', 1)], [], AIR_QUOTE);
      expect(rule(compose('uz'), [], other), body).toMatchObject({ needsOwner: false, ownerQuestion: '' });
    }
    // «Where to» in the customer's own words is.
    for (const body of ['Qayerga yuboray?', 'Куда отправить?', '寄到哪里？']) {
      const ask = ctxOf(body, 'latin', [said('Shenzhendan avia 30 kg qancha?', 1)], [{ ref: 'w1', kind: 'weight', value: 30, messageRef: '#1' }]);
      expect(rule(compose('uz'), [], ask).needsOwner, body).toBe(true);
    }
    // The kilos are not known — the card says so instead of inventing them.
    expect(aviaOwnerQuestion({ kg: null, origin: null })).toContain("og'irligi aytilmagan");
  });

  it('a truck quote asked in the same run — even one the tool refused — may give the truck\'s warehouse (review D5)', () => {
    const refused = [{ name: 'yolkira_estimate', ok: false, text: 'hajm kerak', estimate: false }];
    expect(judge('Shenzhendan avia 30 kg, fura bilan ham', 'latin', 'uz', `${quoted} ${answer('china_address_yiwu@1')}`, [air], refused)).not.toContain(
      'avia_address',
    );
  });

  it('the model\'s own question stands only when it asks the flight\'s ADDRESS (review D8)', () => {
    const line = aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' });
    for (const asked of ['Kairat aka chair buyurtma qilyapti', 'Avia narxini tasdiqlang', 'Mijoz air max krossovka so\'rayapti']) {
      expect(rule(compose('uz', { ownerQuestion: asked }), [air], aviaChat).ownerQuestion).toBe(`${asked} · ${line}`);
    }
    for (const asked of ['Avia: kurtka, 30 kg, Shenzhen — manzilni bering', 'Авиа: куртка 30 кг, адрес?']) {
      expect(rule(compose('uz', { ownerQuestion: asked }), [air], aviaChat).ownerQuestion).toBe(asked);
    }
  });

  it('the draft asks HIM with the cargo, whatever the model composed', () => {
    const silent = rule(compose('uz'), [air], aviaChat);
    expect(silent).toMatchObject({ needsOwner: true, ownerQuestion: aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }) });
    expect(silent.ownerQuestion).toContain('30 kg');
    expect(silent.ownerQuestion).toContain('Shenzhen');
    // The model's own avia question — with the goods it read — stands.
    const own = 'Avia: kurtka, 30 kg, Shenzhen — manzilni bering';
    expect(rule(compose('uz', { ownerQuestion: own }), [air], aviaChat).ownerQuestion).toBe(own);
    // A question about something else keeps its place; the avia line follows it.
    expect(rule(compose('uz', { ownerQuestion: 'kod ochib bering' }), [air], aviaChat).ownerQuestion).toBe(
      `kod ochib bering · ${aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' })}`,
    );
    // No flight quoted: nothing is asked.
    expect(rule(compose('uz'), [truck], aviaChat)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
    expect(aviaOwnerQuestion({ kg: 12, origin: null })).toContain('aytilmagan');
  });

  it('…but never in a rail chat: no machine figure goes out there, so no flight was quoted — the question is the rail one', () => {
    const rail = ctxOf("Temir yo'l bilan 40 kg qancha?", 'latin');
    expect(rule(compose('uz'), [air], rail)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
  });

  describe('his price act ARMED (spec SPEC-P1-v2 §1.2) — the paired cases: the PRICE may go by itself, the address never', () => {
    const line = aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' });

    it('D8 armed: a price-only reply asks him nothing — the model’s own question is left exactly as it set it', () => {
      expect(ruleArmed(compose('uz', { replyText: quoted }), [air], aviaChat)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
      for (const asked of ['Kairat aka chair buyurtma qilyapti', 'Avia narxini tasdiqlang']) {
        // Never cleared, never lengthened: its own needs_owner stands as it set it.
        expect(ruleArmed(compose('uz', { replyText: quoted, ownerQuestion: asked, needsOwner: true }), [air], aviaChat)).toMatchObject({
          needsOwner: true,
          ownerQuestion: asked,
        });
      }
    });

    it('«asks HIM with the cargo» armed: only a reply that names a warehouse, sending or an address — then with the same line', () => {
      for (const reply of [
        `${quoted} Ivu omborimizga yuboring.`,
        `${quoted} Manzilni keyin yozaman.`,
        "Avia bilan yuborsangiz taxminan 510 $ bo'ladi. Boj va QQS alohida hisoblanadi.",
        'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Адрес склада пришлю.',
        'Air freight is about $510. Ship it to our warehouse.',
        '空运大约510美元。关税和增值税另行计算。请发到我们的仓库。',
      ]) {
        expect(ruleArmed(compose('uz', { replyText: reply }), [air], aviaChat), reply).toMatchObject({ needsOwner: true, ownerQuestion: line });
      }
    });

    // 0148 fix — the reply is read with lists of its OWN. The armed rule read it with the customer's asking stems:
    // «пошл» is inside «Пошлина», so the exclusion sentence the prompt dictates in Russian made every Russian
    // flight quote his question (the price act did nothing in Russian); «ship» is inside «shipment», «ارسال» the
    // noun of «هزینه ارسال هوایی». Each language's price-only quote, carrying its own mandated sentence:
    const PRICE_ONLY: readonly (readonly [AgentLocale, string])[] = [
      ['uz', `30 kg yukingiz uchun Toshkentgacha avia taxminan 510 $ bo'ladi. ${EXCLUSION_SENTENCE.uz}`],
      // Where the cargo STARTS is no direction: «from Guangzhou», in each language.
      ['uz', `Guanchjoudan Toshkentgacha avia 30 kg uchun taxminan 510 $ bo'ladi. ${EXCLUSION_SENTENCE.uz}`],
      ['uz_cyrl', `Гуанчжоудан Тошкентгача авиа 30 кг учун тахминан 510 $ бўлади. ${EXCLUSION_SENTENCE.uz_cyrl}`],
      ['ru', `Из Гуанчжоу до Ташкента авиа 30 кг — примерно 510 $. ${EXCLUSION_SENTENCE.ru}`],
      ['en', `From Guangzhou to Tashkent, air freight for 30 kg is about $510. ${EXCLUSION_SENTENCE.en}`],
      ['zh', `30公斤从广州空运到塔什干大约510美元。${EXCLUSION_SENTENCE.zh}`],
      ['fa', `هزینه هوایی ۳۰ کیلو از گوانگژو تا تاشکند حدود ۵۱۰ دلار است. ${EXCLUSION_SENTENCE.fa}`],
      ['uz_cyrl', `30 кг юкингиз учун Тошкентгача авиа тахминан 510 $ бўлади. ${EXCLUSION_SENTENCE.uz_cyrl}`],
      ['ru', `30 кг до Ташкента авиа примерно 510 $. ${EXCLUSION_SENTENCE.ru}`],
      ['en', `Air freight for your 30 kg shipment to Tashkent is about $510. ${EXCLUSION_SENTENCE.en}`],
      ['fa', `هزینه ارسال هوایی ۳۰ کیلو تا تاشکند حدود ۵۱۰ دلار است. ${EXCLUSION_SENTENCE.fa}`],
      ['zh', `30公斤空运到塔什干大约510美元。${EXCLUSION_SENTENCE.zh}`],
      // …and the ordinary wordings beside them: our own sending, a noun, a verb that only looks like one.
      ['uz', `Avia bilan 30 kg yukni Toshkentgacha taxminan 510 $ ga yetkazamiz. ${EXCLUSION_SENTENCE.uz}`],
      ['ru', `Доставка авиа до Ташкента — примерно 510 $ за 30 кг, цена складывается из веса. ${EXCLUSION_SENTENCE.ru}`],
      ['ru', `Авиа до Ташкента примерно 510 $ за 30 кг, отправим ближайшим рейсом. ${EXCLUSION_SENTENCE.ru}`],
      ['en', `We ship your 30 kg to Tashkent by air for about $510. ${EXCLUSION_SENTENCE.en}`],
      ['zh', `30公斤空运大约510美元，送到塔什干。${EXCLUSION_SENTENCE.zh}`],
    ];

    it.each(PRICE_ONLY)('armed: a price-only quote in %s asks him nothing — «%s»', (language, reply) => {
      expect(talksDelivery(reply), reply).toBe(false);
      expect(ruleArmed(compose(language, { replyText: reply }), [air], aviaChat)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
    });

    it.each(PRICE_ONLY)('off: the same quote in %s asks him with its cargo, as it always has — «%s»', (language, reply) => {
      expect(rule(compose(language, { replyText: reply }), [air], aviaChat)).toMatchObject({ needsOwner: true, ownerQuestion: line });
    });

    // …and the reply's own way of sending him somewhere — a place of ours, an address, the hand-over asked of HIM —
    // which the asking stems did not hold either: «…qabul punktimizga olib boring» went by itself (the review's nit).
    const DIRECTS: readonly (readonly [AgentLocale, string])[] = [
      ['uz', `${quoted} Yukni Guanchjoudagi qabul punktimizga olib boring.`],
      ['uz', `${quoted} Yukni olib keling.`],
      ['uz', `${quoted} Yukni topshirishingiz mumkin.`],
      ['uz', `${quoted} Yukni filialimizga yetkazib bering.`],
      ['uz', `${quoted} Yukni jo'nating.`],
      ['uz', `${quoted} Lokatsiyani yuboraman.`],
      // A Chinese city as where the cargo GOES or STAYS — whatever the verb, listed or not.
      ['uz', `${quoted} Tovarni Guanchjouda qoldirsangiz kifoya.`],
      ['uz', `${quoted} Yuk Ivuga yetib borsa bo'ldi.`],
      ['uz', "Guanchjoudan Toshkentgacha avia taxminan 510 $ bo'ladi. Boj va QQS alohida hisoblanadi. Yuk Guanchjouda tursa bo'ldi."],
      ['uz_cyrl', 'Авиа билан тахминан 510 $ бўлади. Бож ва ҚҚС алоҳида ҳисобланади. Товарни Гуанчжоуда қолдирсангиз кифоя.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Груз оставьте в Гуанчжоу.'],
      ['en', 'Air freight is about $510. Customs duty and VAT are calculated separately. Leave it in Guangzhou.'],
      ['zh', '空运大约510美元。关税和增值税另行计算。货放在广州就可以。'],
      ['fa', 'هزینه هوایی حدود ۵۱۰ دلار است. عوارض گمرکی و مالیات بر ارزش افزوده جداگانه محاسبه می‌شود. بار را در گوانگژو بگذارید.'],
      ['uz_cyrl', 'Авиа билан тахминан 510 $ бўлади. Бож ва ҚҚС алоҳида ҳисобланади. Юкни қабул пунктимизга олиб боринг.'],
      ['uz_cyrl', 'Авиа билан тахминан 510 $ бўлади. Бож ва ҚҚС алоҳида ҳисобланади. Омборимизга топширинг.'],
      ['uz_cyrl', 'Авиа билан тахминан 510 $ бўлади. Бож ва ҚҚС алоҳида ҳисобланади. Манзилни ёзаман.'],
      ['uz_cyrl', 'Авиа билан тахминан 510 $ бўлади. Бож ва ҚҚС алоҳида ҳисобланади. Складимизга юборинг.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Сдайте груз в наш пункт приёма.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Можете привезти груз завтра.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Отправьте груз на наш склад в Гуанчжоу.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Доставьте в наш филиал.'],
      ['en', 'Air freight is about $510. Customs duty and VAT are calculated separately. Please drop it off at our branch.'],
      ['en', 'Air freight is about $510. Customs duty and VAT are calculated separately. You can bring the cargo tomorrow.'],
      ['en', 'Air freight is about $510. Customs duty and VAT are calculated separately. I will send you the address.'],
      ['zh', '空运大约510美元。关税和增值税另行计算。请送到我们的收货点。'],
      ['zh', '空运大约510美元。关税和增值税另行计算。您可以把货交到广州网点。'],
      ['zh', '空运大约510美元。关税和增值税另行计算。地址稍后发给您。'],
      ['fa', 'هزینه هوایی حدود ۵۱۰ دلار است. عوارض گمرکی و مالیات بر ارزش افزوده جداگانه محاسبه می‌شود. بار را به شعبه ما تحویل دهید.'],
      ['fa', 'هزینه هوایی حدود ۵۱۰ دلار است. عوارض گمرکی و مالیات بر ارزش افزوده جداگانه محاسبه می‌شود. بار را به انبار ما ارسال کنید.'],
      ['fa', 'هزینه هوایی حدود ۵۱۰ دلار است. عوارض گمرکی و مالیات بر ارزش افزوده جداگانه محاسبه می‌شود. نشانی را می‌فرستم.'],
    ];

    it.each(DIRECTS)('armed: a reply in %s that directs the cargo asks HIM, with the cargo — «%s»', (language, reply) => {
      expect(talksDelivery(reply), reply).toBe(true);
      expect(ruleArmed(compose(language, { replyText: reply }), [air], aviaChat)).toMatchObject({ needsOwner: true, ownerQuestion: line });
    });

    it.each(DIRECTS)('off: the same reply in %s asks him too — «%s»', (language, reply) => {
      expect(rule(compose(language, { replyText: reply }), [air], aviaChat)).toMatchObject({ needsOwner: true, ownerQuestion: line });
    });

    // Stage 1b P1: the machine may cut a reply into messages anywhere, and the customer reads them one after another.
    // «Yukni olib» and «keling.» are one hand-over — the paragraph reading alone ends a sentence between them and reads
    // two halves that direct nothing.
    it('armed: a hand-over cut across two messages asks HIM — read as the customer reads the turn (stage 1b P1)', () => {
      const parts: TurnPart[] = [
        { kind: 'prose', body: `${quoted} Yukni olib` },
        { kind: 'prose', body: 'keling.' },
      ];
      const replyText = joinParts(parts);
      expect(talksDelivery(replyText), 'the paragraph reading alone sees no hand-over').toBe(false);
      expect(ruleArmed(compose('uz', { replyText, parts }), [air], aviaChat)).toMatchObject({ needsOwner: true, ownerQuestion: line });
      // The same words as ONE message with a blank line in it are the paragraph reading only — what every pre-1b reply was.
      expect(ruleArmed(compose('uz', { replyText }), [air], aviaChat)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
    });

    // Fix pass 3 — the check of that fix: its lists turned ordinary replies in a flight chat into his «avia manzilini
    // yozing» question, and ticking «Narx» took them from the layer — a request for INFORMATION read as a hand-over
    // («пришлите фото», «og‘irligini yozib yuboring», «send the weight»), a question where the cargo IS («Груз в
    // Гуанчжоу или в Иу?»), the Tashkent pickup, our own «we cannot hand it over». A hand-over has the CARGO as its
    // object, never a photo or a figure; a place in a clause about Tashkent is the pickup; OUR sending sends him nowhere.
    const ASKS_NOTHING: readonly (readonly [AgentLocale, string])[] = [
      ['ru', 'Здравствуйте! Напишите вес груза (кг) и пришлите фото товара?'],
      ['ru', 'Пришлите размеры коробок, пожалуйста.'],
      ['ru', 'Груз в Гуанчжоу или в Иу?'],
      ['uz', 'Assalomu alaykum! Avia narxini aytishim uchun yukning og‘irligini (kg) yozib yuboring'],
      ['uz', 'Toshkentda yukni Chuqursoy skladimizdan olib ketasiz'],
      ['uz', 'Tovar ro‘yxatini yuborsangiz, tekshirib beraman'],
      ['uz', 'Tovar rasmini yuboring'],
      ['uz', 'Kub va kg ni, shuningdek ikki-uch rasm yuboring.'],
      ['uz', 'Yukingiz Guanchjoudami yoki Ivudami?'],
      ['uz_cyrl', 'Товар расмини юборинг'],
      ['en', 'Hello! Is your cargo in Guangzhou or Yiwu?'],
      ['en', 'Please send a photo of the goods.'],
      ['en', 'Hello! Please send the volume (m3) and weight (kg) of your cargo.'],
      ['en', "Payment on arrival, before collection. If you can't pay in full, we cannot hand it over."],
      ['en', 'Take your time — send the weight when you know it.'],
      ['zh', '货在广州还是义乌？'],
      ['zh', '请发一下货物的照片和尺寸。'],
      ['fa', 'بار شما در گوانگژو است یا ایوو؟'],
      ['fa', 'لطفاً عکس بار را بفرستید.'],
      ['uz', `${quoted} Tovar rasmini yuboring.`],
      ['en', `Air freight is about $510. Customs duty and VAT are calculated separately. Please send a photo of the goods.`],
      // A place of ours as where the cargo LEAVES or IS, or in a sentence about Tashkent, or where he collects it.
      ['uz', 'Toshkentdagi skladimiz — Chuqursoy, 5-uy.'],
      ['uz', 'Avto narxi Xitoydagi omborlarimizdan hisoblanadi.'],
      ['uz', 'Aeroport terminali orqali o‘zingiz olib ketasiz.'],
    ];

    // Fix pass 6 (the hunt #1): a statement that names a Chinese place holds, whatever its verb — «Ваш груз на складе в
    // Иу» cannot be told from «Ждём ваш груз на складе в Гуанчжоу» or «Отправка груза — в наш офис в Иу» (both went by
    // themselves) without reading Russian's cases. Corrected expectation: it was ASKS_NOTHING; it is the corpus's
    // ratchet case av242 now. Only the quote's own start («из Гуанчжоу») and a QUESTION where the cargo is stay free.
    it('armed: a statement naming a Chinese place asks him — the rule cannot tell where the cargo IS from where it GOES', () => {
      expect(talksDelivery('Ваш груз на складе в Иу.')).toBe(true);
      expect(talksDelivery('Груз в Гуанчжоу или в Иу?')).toBe(false);
      expect(talksDelivery('Из Гуанчжоу до Ташкента авиа 30 кг — примерно 510 $.')).toBe(false);
    });

    it.each(ASKS_NOTHING)('armed: an ordinary reply in %s asks him nothing — «%s»', (language, reply) => {
      expect(talksDelivery(reply), reply).toBe(false);
      expect(ruleArmed(compose(language, { replyText: reply }), [air], aviaChat)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
    });

    // …while the hand-over in the third person — the supplier or the factory brings the cargo to us, in this trade —
    // and the hand-over's other verbs («leave», «give») still direct it (the nit beside it).
    const THIRD_PERSON: readonly (readonly [AgentLocale, string])[] = [
      ['uz', `${quoted} Sotuvchingiz yukni bizga yuborsin.`],
      ['uz', `${quoted} Zavod yukni bizga yuborsa bo‘ldi.`],
      ['uz', `${quoted} Yukni kuryerimizga bering.`],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Ваш поставщик должен привезти груз к нам.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Пусть поставщик привезёт груз к нам в офис.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Пусть завод отправит груз нам.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Оставьте груз у нашего представителя.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Отдайте груз нашему курьеру.'],
      ['ru', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Подвозите груз в любой день.'],
      ['en', 'Air freight is about $510. Customs duty and VAT are calculated separately. Your supplier should deliver the goods to us.'],
      ['en', 'Air freight is about $510. Customs duty and VAT are calculated separately. Have your supplier send the goods to our office.'],
      ['en', 'Air freight is about $510. Customs duty and VAT are calculated separately. We receive cargo at Baiyun airport.'],
      ['zh', '空运大约510美元。关税和增值税另行计算。让供应商发货给我们。'],
      ['zh', '空运大约510美元。关税和增值税另行计算。供应商把货发给我们就行。'],
    ];

    it.each(THIRD_PERSON)('armed: a reply in %s that has the supplier hand the cargo over asks HIM — «%s»', (language, reply) => {
      expect(talksDelivery(reply), reply).toBe(true);
      expect(ruleArmed(compose(language, { replyText: reply }), [air], aviaChat)).toMatchObject({ needsOwner: true, ownerQuestion: line });
    });

    it('the customer’s asking lists are untouched — the reply got lists of its own (spec §1.2: «do not touch the guards’ word lists»)', () => {
      const src = readFileSync('src/modules/wms/agent/run.ts', 'utf8');
      // The stems, byte for byte, where `asksWhereToSend` reads them.
      expect(src).toContain("const ADDRESS_WORD = /manzil|адрес|address|地址|آدرس/iu;");
      expect(src).toContain('const WAREHOUSE_WORD = /ombor|sklad|склад|warehouse|仓库|انبار/iu;');
      expect(src).toContain("/yubor|jo['‘’ʻ`]?nat|yetkaz(?:sin|ay|sam|ib\\s+ber(?:ay|sin|sam))|olib\\s+kel(?:ay|sin|sam|aman|ishim)|отправ|вышл|пошл|доставить|привез|send|ship|deliver\\s+(?:it|them|the|our|my|cargo|goods)|寄|发|ارسال|بفرست|");
      // …and the reply is never read with them.
      const fn = src.slice(src.indexOf('export function talksDelivery'), src.indexOf('export function talksDelivery') + 400);
      expect(fn).not.toMatch(/SEND_VERB|WAREHOUSE_WORD|ADDRESS_WORD/u);
    });

    it('…the customer’s own «where do I send it» asks him, armed or not (the burst, never the model’s question)', () => {
      const ask = ctxOf('Qayerga yuboray?', 'latin', [said('Shenzhendan avia 30 kg qancha?', 1)], [{ ref: 'w1', kind: 'weight', value: 30, messageRef: '#1' }]);
      expect(ruleArmed(compose('uz', { replyText: quoted }), [], ask).needsOwner).toBe(true);
      expect(rule(compose('uz', { replyText: quoted }), [], ask).needsOwner).toBe(true);
    });

    it('the address is OWED when the customer asked for it, by his own words or by the model’s tool — never for a flight merely quoted (third check, D3)', () => {
      const flight = [said('Shenzhendan avia 30 kg qancha?', 1)];
      const kilos: AgentContext['measures'] = [{ ref: 'w1', kind: 'weight', value: 30, messageRef: '#1' }];
      const c = compose('uz', { replyText: 'Rahmat, ma’lumotlarni oldik.' });
      // Words no list of ours holds: the tool is the model’s own word for it that he was asked.
      const odd = ctxOf('Qay tomonga olib chiqib qo‘yay?', 'latin', flight, kilos);
      expect(asksWhereToSend(odd.burst)).toBe(false);
      expect(rule(c, [{ aviaAddress: true } as ToolOutcome], odd)).toMatchObject({ forcedQuestion: 'avia', aviaOwed: true });
      expect(rule(c, [], ctxOf('Qayerga yuboray?', 'latin', flight, kilos))).toMatchObject({ forcedQuestion: 'avia', aviaOwed: true });
      const priced = rule(c, [air], ctxOf('Qancha bo‘ladi?', 'latin', flight, kilos));
      expect(priced).toMatchObject({ forcedQuestion: 'avia' });
      expect(priced.aviaOwed).toBeUndefined();
    });

    it('…a truck’s chat naming its warehouse asks nothing — the rule is the flight’s; a rail chat stays the rail one', () => {
      const road = ctxOf('Ivudan fura bilan 5 kub qancha?', 'latin');
      expect(ruleArmed(compose('uz', { replyText: `Ivu omborimizga yuboring. ${quoted}` }), [truck], road)).toMatchObject({ needsOwner: false });
      const rail = ctxOf("Temir yo'l bilan 40 kg qancha?", 'latin');
      expect(ruleArmed(compose('uz', { replyText: 'Ombor manzilini yuboraman.' }), [air], rail)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
    });

    it('…and the guard after the policy is unchanged: an avia address in the reply still asks him', () => {
      const held = { ok: false, blocks: [{ rule: 'G6' as const, code: 'avia_address' as const }], warnings: [], ledger: [] };
      expect(withAviaGuard(compose('uz', { replyText: `${quoted} ${answer('china_address_yiwu@1')}` }), held, { outcomes: [air], tools: [] }, aviaChat)).toMatchObject({
        needsOwner: true,
        ownerQuestion: line,
      });
    });
  });

  describe('the address nobody has given yet, on the replies written meanwhile (review ENG-1; third check R2, R6)', () => {
    const ASKED = 'Avia: 30 kg, qayerdan: Shenzhen — mijozga avia manzilini yozing (✏️).';
    type Standing = { question: string; askedAt: Date; queuedFor: bigint | null; owed: boolean; askedOn: bigint };
    const chat = (...lines: ChatMessage[]) => ({ history: lines, record: null as { avia: Standing | null } | null });
    const waiting = (queuedFor: bigint | null, ...lines: ChatMessage[]) => ({
      ...chat(...lines),
      record: { avia: { question: ASKED, askedAt: new Date(0), queuedFor, owed: true, askedOn: 1n } },
    });
    const MARK = { question: ASKED, since: new Date(0).toISOString(), owed: true };
    const thanks = said('Xo‘p, rahmat', 2);

    it('nothing stands: the reply is left as it was composed', () => {
      const c = compose('uz');
      expect(withStandingAvia(c, chat(thanks))).toBe(c);
      expect(withStandingAvia(c, { history: [thanks], record: { avia: null } })).toBe(c);
      // One migration behind there is no record at all.
      expect(withStandingAvia(c, { history: [thanks] })).toBe(c);
    });

    it('a reply about something else is held by nobody: it goes by the ordinary rules and carries the question', () => {
      const c = compose('uz', { replyText: 'Sizga ham rahmat!' });
      const marked = withStandingAvia(c, waiting(null, thanks));
      expect(marked).toEqual({ ...c, aviaWaits: MARK });
      expect(marked).toMatchObject({ needsOwner: false });
      expect(marked.forcedQuestion).toBeUndefined();
      expect(marked.aviaOwed).toBeUndefined();
    });

    it('a run that writes no draft stays silent — the question stands on the card it is on', () => {
      const silent = compose('uz', { replyNeeded: false, replyText: '' });
      expect(withStandingAvia(silent, waiting(null, thanks))).toBe(silent);
    });

    it('beside another question of his the reply asks that one alone, and is marked like any other', () => {
      const rail = compose('uz', { needsOwner: true, ownerQuestion: 'Temir yo‘l: narxni siz ayting.', forcedQuestion: 'rail' });
      expect(withStandingAvia(rail, waiting(null, thanks))).toEqual({ ...rail, aviaWaits: MARK });
    });

    it('this run\'s own question for the address is held for him, once: the one that names the cargo as it is now', () => {
      const now = 'Avia: 45 kg, qayerdan: Shenzhen — mijozga avia manzilini yozing (✏️).';
      const asks = withStandingAvia(compose('uz', { needsOwner: true, ownerQuestion: now, forcedQuestion: 'avia' }), waiting(null, thanks));
      expect(asks).toMatchObject({ needsOwner: true, ownerQuestion: now, forcedQuestion: 'avia', aviaOwed: true });
      expect(asks.aviaWaits).toBeUndefined();
      // …and the model\'s own words for it take the mark: the card says ✏️ and never «savolga javob».
      const own = 'Mijoz avia yuk uchun manzil so‘rayapti, qaysi manzilni beray?';
      expect(withStandingAvia(compose('uz', { needsOwner: true, ownerQuestion: own }), waiting(null, thanks))).toMatchObject({
        ownerQuestion: own,
        forcedQuestion: 'avia',
        aviaOwed: true,
      });
    });

    it('a flight only quoted again, where nobody has asked for the address, still ends with his ✅', () => {
      const now = 'Avia: 45 kg, qayerdan: Shenzhen — mijozga avia manzilini yozing (✏️).';
      const quoted = { history: [thanks], record: { avia: { question: ASKED, askedAt: new Date(0), queuedFor: null, owed: false, askedOn: 1n } } };
      const asks = withStandingAvia(compose('uz', { needsOwner: true, ownerQuestion: now, forcedQuestion: 'avia' }), quoted);
      expect(asks).toMatchObject({ needsOwner: true, forcedQuestion: 'avia' });
      expect(asks.aviaOwed).toBeUndefined();
    });

    it('a reply that carries a person\'s answer is marked, and never held for this question', () => {
      const c = compose('uz', { replyText: 'Ha, kartaga to‘lasangiz bo‘ladi.' });
      expect(withStandingAvia(c, waiting(null, thanks), { carries: true })).toEqual({ ...c, aviaWaits: MARK });
      const own = compose('uz', { needsOwner: true, ownerQuestion: 'Avia manzili qaysi, beraymi?' });
      expect(withStandingAvia(own, waiting(null, thanks), { carries: true })).toBe(own);
    });

    /*
     * «Manzilni bering» stays in the burst until a reply of ours goes, and the rule that reads the burst asked him again
     * with every line after it: «yakshanba ishlaysizlarmi?» waited for a ✅ because of the line above it. He has been asked
     * for that line; what holds a reply now is a new line that asks, or the reply\'s own words.
     */
    it('the line he has already been asked about holds no other reply — a new one does, and so does an address in the reply', () => {
      const asked = said('Rahmat, manzilni bering', 3);
      const next = said('Yakshanba ham ishlaysizlarmi?', 4);
      const flight = [said('Shenzhendan avia 30 kg qancha?', 1), said("Avia bilan taxminan 510 $ bo'ladi.", 2, 'out')];
      const standing: Standing = { question: ASKED, askedAt: new Date(0), queuedFor: null, owed: true, askedOn: 3n };
      const at = (burst: ChatMessage[], avia: Standing | null): AgentContext =>
        ({
          ...ctxOf(burst.at(-1)!.body, 'latin', [...flight, ...burst.slice(0, -1)], [{ ref: 'w1', kind: 'weight', value: 30, messageRef: '#1' }], AIR_QUOTE),
          burst,
          record: { avia },
        }) as unknown as AgentContext;
      const hours = compose('uz', { replyText: 'Yakshanbadan tashqari har kuni ishlaymiz.' });
      const HELD = { needsOwner: true, forcedQuestion: 'avia', aviaOwed: true };
      // Nobody has been asked yet: the line holds the reply, as it always has.
      expect(ruleArmed(hours, [], at([asked, next], null))).toMatchObject(HELD);
      expect(ruleArmed(hours, [], at([asked, next], standing))).toBe(hours);
      expect(ruleArmed(hours, [], at([asked, next, said('Manzilni yuboring', 5)], standing))).toMatchObject(HELD);
      // A reply that speaks of an address, a place of ours or a hand-over is about it — his price act armed or not.
      const directs = compose('uz', { replyText: 'Ivu omborimizga yuboring.' });
      expect(talksDelivery(directs.replyText)).toBe(true);
      for (const act of [rule, ruleArmed]) expect(act(directs, [], at([asked, next], standing))).toMatchObject(HELD);
    });

    it('his answer to ANOTHER question is held for the flight only when the model sends the cargo to a Chinese place of its own naming', () => {
      const adds = (replyText: string, hisWords = 'Mijoz kartaga to‘lamoqchi, mumkinmi?\nHa, bo‘ladi') => addsHandOver(compose('uz', { replyText }), hisWords);
      // What an answer about payment, papers or the hours says: seven of these ten read as talk of a hand-over, none is one.
      const ordinary = [
        'Ha, to‘lovni karta orqali yuborsangiz bo‘ladi.',
        'Albatta, shartnoma tuzamiz. Firma rekvizitlarini yuboring, tayyorlab beramiz.',
        'Ha, yakshanba kuni ham omborimiz ishlaydi.',
        'Ha, omborga kelgandan keyin yukingizni qadoqlab beramiz.',
        'Ha, yukingizni Andijondagi omborimizdan olib ketsangiz bo‘ladi.',
        'Ha, yuk Guanchjoudan chiqqanda xabar beramiz.',
        'Да, договор делаем, пришлите реквизиты.',
        'Да, наш склад работает и в воскресенье.',
        'Yes, our warehouse is open on Sunday too.',
        '可以，您可以刷卡付款。',
      ];
      expect(ordinary.filter((r) => talksDelivery(r)).length).toBe(7);
      for (const reply of ordinary) expect(adds(reply), reply).toBe(false);
      for (const reply of [
        'Ha, bo‘ladi. Yukni Ivu omborimizga topshiring.',
        'Ha, bo‘ladi. Yukingizni Guanchjouda kutamiz.',
        'Ha, bo‘ladi. Yukni Xitoydagi omborimizga topshiring.',
        'Ҳа, бўлади. Юкни Иву омборимизга топширинг.',
        'Да, можно. Отправляйте груз на наш склад в Иу.',
        'Yes. Please send your goods to our Yiwu warehouse.',
        '可以。货物发到我们义乌仓库。',
      ]) {
        expect(adds(reply), reply).toBe(true);
        // His own word for the place, or the question’s, is no naming of the model’s.
        expect(adds(reply, 'Yukni Ivuga topshirsinmi yoki Guanchjougami?\nIkkalasiga ham bo‘ladi'), reply).toBe(false);
      }
      expect(adds('Ha, bo‘ladi. Yukni Guanchjou omborimizga topshiring.', 'Yukni Ivuga topshirsinmi?\nHa')).toBe(true);
      // A hand-over cut in two by the messages of one turn is one sentence to the customer.
      const parts: TurnPart[] = [{ kind: 'prose', body: 'Ha, bo‘ladi. Yukni Xitoydagi' }, { kind: 'prose', body: 'xodimimizga topshiring.' }];
      expect(adds(joinParts(parts), 'Ha'), 'the paragraph reading alone sees no hand-over').toBe(false);
      expect(addsHandOver(compose('uz', { replyText: joinParts(parts), parts }), 'Ha')).toBe(true);
    });

    it('…and when the model sends the cargo to «our warehouse» with no place named: his words never spoke of handing it over', () => {
      const PAYS = 'Mijoz kartaga to‘lamoqchi, mumkinmi?\nHa, bo‘ladi';
      const adds = (replyText: string, hisWords = PAYS) => addsHandOver(compose('uz', { replyText }), hisWords);
      for (const reply of [
        'Ha, bor. Yukni omborimizga topshiring.',
        'Ha, bor. Yukni omborimizga olib boring, qabul qilishadi.',
        'Да, работаем. Везите груз на наш склад.',
        'Ha, bo‘ladi. Yukni olib keling.',
        'Ha, bo‘ladi. Yukni topshirsangiz bo‘ladi.',
        // The cargo was named a sentence before; the place says what is sent.
        'Ha, batareyali tovarni olamiz. Alohida qadoqlab, omborimizga topshiring.',
      ]) {
        expect(adds(reply), reply).toBe(true);
        // Words that send only money or papers, or speak of the warehouse and not of the cargo's coming, are no hand-over.
        for (const words of ['To‘lovni karta orqali yuborsa bo‘ladimi?\nHa, yuborsin', 'Deklaratsiyani o‘zi topshirsa bo‘ladimi?\nHa, topshirsin', 'Omborimiz yakshanba ishlaydimi?\nHa'])
          expect(adds(reply, words), `${reply} ‹${words}›`).toBe(true);
        // …while in his answer, or in the question he answered, the hand-over is HIS: the reply only says it again.
        for (const words of ['Shanba kuni ishlaysizlarmi?\nHa, yukni omborga olib kelsin', 'Yukni shanba kuni omborga topshirsam bo‘ladimi?\nHa'])
          expect(adds(reply, words), `${reply} ‹${words}›`).toBe(false);
      }
      // What WE do with the cargo, and what the customer sends that is no cargo, stays an answer.
      for (const reply of [
        'Ha, omborda yukingizni rasmga olib yuboramiz.',
        'Yukingiz ombordan chiqqach, kuzatuv raqamini yuboramiz.',
        'Hujjatlarni ofisimizga olib keling.',
        'Ha, deklaratsiyani o‘zingiz topshirsangiz bo‘ladi.',
        'Оплату отправьте на карту, чек пришлите сюда.',
        'Да, груз застрахуем, один процент от стоимости.',
        '可以，我们会给货物拍照发给您。',
      ])
        expect(adds(reply), reply).toBe(false);
    });

    it('a person\'s own reply to it still waits to leave: asked again only when the customer has asked something since', () => {
      const c = compose('uz');
      // It answers line 1; since then a nudge, which the reply survives (send-step `asksAnew`).
      expect(withStandingAvia(c, waiting(1n, said('30 kg, Shenzhendan. Manzil?', 1), said('??', 2)))).toBe(c);
      expect(withStandingAvia(c, waiting(1n, said('30 kg, Shenzhendan. Manzil?', 1), said('Yana 5 kg qo‘shildi', 2))).aviaWaits).toEqual(MARK);
      // A line of ours, or one older than the reply\'s, is nothing said since.
      expect(withStandingAvia(c, waiting(2n, said('Salom, avia bormi?', 1), said('30 kg, Shenzhendan. Manzil?', 2), said('Yana nima?', 3, 'out')))).toBe(c);
    });
  });
});

describe('which chat is a flight\'s — the review of the follow-up (review R1-R4)', () => {
  const yiwu = () => `Assalomu alaykum! ${answer('china_address_yiwu@1')}`;
  const blocked = (ctx: AgentContext) => judge(ctx, 'latin', 'uz', yiwu()).includes('avia_address');
  const kg30 = [{ ref: 'w1', kind: 'weight' as const, value: 30, messageRef: '#1' }];

  it('R1: the flight he was quoted stays the chat\'s road, however the customer words the follow-up', () => {
    // (a) the goods are called «…mashinasi»; (e) «автозапчасти» — a road word inside the goods' name.
    expect(blocked(ctxOf('Manzil qayerga yuboraman?', 'latin', [said('Tikuv mashinasi 30 kg, avia bilan qancha?', 1), said("Avia bilan taxminan 510 $ bo'ladi.", 2, 'out')], kg30, AIR_QUOTE))).toBe(true);
    expect(blocked(ctxOf('Куда отправлять?', 'cyrillic', [said('Автозапчасти 30 кг авиа сколько?', 1), said('Авиа примерно 510 $.', 2, 'out')], kg30, AIR_QUOTE))).toBe(true);
    // (d) the customer never said «avia» — the quote did.
    expect(blocked(ctxOf('Ok, manzilni yuboring', 'latin', [said('30 kg kiyim Shenzhendan, eng tez qanday?', 1), said("Avia bilan taxminan 510 $ bo'ladi.", 2, 'out')], kg30, AIR_QUOTE))).toBe(true);
    // (f) the sent line named no road at all — the approved draft it came from did.
    expect(blocked(ctxOf('Manzilni yuboring', 'latin', [said('30 kg kiyim, eng tez qanday?', 1), said("30 kg uchun taxminan 510 $ bo'ladi.", 2, 'out')], kg30, AIR_QUOTE))).toBe(true);
  });

  it('R1: a quote he approved AFTER our older priced line is the road — the newer of the two speaks', () => {
    const later: AgentContext['lastQuote'] = { road: 'road', air: null, at: new Date(Date.now() + 60_000), echoes: [], edited: false };
    const ctx = ctxOf('Manzilni bering', 'latin', [said('Avia 20 kg qancha?', 1), said('Avia 340 $.', 2, 'out')], [], later);
    expect(blocked(ctx)).toBe(false);
    expect(rule(compose('uz'), [], ctx)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
  });

  it('R1: the customer\'s own choice in this burst decides — a road turned down is no choice', () => {
    // (b) both roads compared, then «Unda avia bilan».
    expect(blocked(ctxOf('Unda avia bilan. Manzil qayerga yuboraman?', 'latin', [said("Avia va mashinada qancha bo'ladi? 30 kg", 1), said('Mashinada 1 kubdan, avia 510 $.', 2, 'out')], kg30))).toBe(true);
    // (c) «Mashinada emas, avia bilan» — the truck turned down, the flight chosen.
    expect(blocked(ctxOf('Mashinada emas, avia bilan yuboraman. Manzil?', 'latin', [], kg30))).toBe(true);
    // …and the flight turned down is the truck's address, in three languages.
    for (const body of [
      'Avia qimmat ekan, kerak emas. Ivu omboringiz manzilini tashlang',
      'Aviada emas, oddiy kargo bilan yuboraman. Manzilni bering',
      'Не авиа, обычным карго. Скиньте адрес склада в Иу',
    ]) {
      const ctx = ctxOf(body, 'latin', [said('Shenzhendan avia 30 kg qancha?', 1), said("Avia bilan taxminan 510 $ bo'ladi.", 2, 'out')], kg30, AIR_QUOTE);
      expect(blocked(ctx), body).toBe(false);
      expect(rule(compose('uz'), [], ctx), body).toMatchObject({ needsOwner: false, ownerQuestion: '' });
    }
  });

  it('R1: an old avia question the truck quote came after is the truck\'s chat now', () => {
    const ctx = ctxOf(
      'Manzilni bering, Ivuga yuboraman',
      'latin',
      [said('Avia bilan 20 kg qancha?', 1), said('Avia 340 $.', 2, 'out'), said('Qimmat ekan', 3), said('3 kub kiyim bor, Ivudan Toshkentga qancha?', 4), said('Taxminan 640 $.', 5, 'out')],
      [],
      // The truck draft he approved, whose text went out as «Taxminan 640 $.» — its echo is that quote's road.
      { ...ROAD_QUOTE!, echoes: [{ text: 'Taxminan 640 $.', tgMessageId: null }] },
    );
    expect(blocked(ctx)).toBe(false);
    expect(rule(compose('uz'), [], ctx)).toMatchObject({ needsOwner: false, ownerQuestion: '' });
  });

  it('R1: «air» is a road only as «air freight» / «by air»; «kargo» is the truck only as «oddiy / yig\'ma kargo»', () => {
    for (const t of ['by air', 'via air', 'air freight', 'air-cargo', 'aircargo', 'avia bilan', 'авиа', '空运']) expect(namesMode(t, 'air'), t).toBe(true);
    for (const t of ['air fryer', 'Air Max krossovka', 'air conditioner']) expect(namesMode(t, 'air'), t).toBe(false);
    // …and as the way a thing goes — «kargoda», «kargo bilan», «kargo orqali» (#1539): «Kargo bilan necha kunda?» asks the truck's days.
    for (const t of ['oddiy kargo bilan', 'обычным карго', "yig'ma kargo", 'kargoda', 'Kargo bilan necha kunda?', 'kargo orqali']) expect(namesMode(t, 'road'), t).toBe(true);
    // A bare «kargo» is the COMPANY (review #1538): «kargongiz», «kargo manzili», «Kargo narxini ayting».
    for (const t of ['avia kargo bilan', 'авиа-карго', 'avia kargoda', 'Kargongizga qayerga yuboraman?', 'Kargo narxini ayting']) expect(namesMode(t, 'road'), t).toBe(false);
  });

  it('R1: goods named after the air are no flight — «air fryer», «air conditioner»', () => {
    for (const body of ['300 ta air fryer, 4 kub, Ivudan yuboraman. Manzilni bering', 'Air conditioner 5 kub, Ivu sklad adresi?']) {
      const ctx = ctxOf(body, 'latin');
      expect(blocked(ctx), body).toBe(false);
      expect(rule(compose('uz'), [], ctx).needsOwner, body).toBe(false);
    }
  });

  it('R1: a truck section asked this run (podklyuch) is the truck\'s chat, as a truck estimate is', () => {
    const ctx = ctxOf('Unda podklyuch qilib Ivuga 3 kub yuboraman. Ivu manzili qanday?', 'latin', [said('Shenzhendan avia 30 kg qancha?', 1), said('Avia 510 $.', 2, 'out')], kg30, AIR_QUOTE);
    const checklist: ToolOutcome = {
      ok: true,
      text: '',
      sources: [],
      checklist: { section: 'podklyuch', facts: {} as never, complete: false, fromOurWarehouse: false },
    };
    expect(judge(ctx, 'latin', 'uz', yiwu(), [checklist], [{ name: 'calc_checklist', ok: true, text: '', estimate: false }])).not.toContain('avia_address');
  });

  it('R2: only «where do I send it» asks him — thanks, his own address, a pickup or an arrival never do', () => {
    const avia = (body: string, replyNeeded = true) =>
      rule(compose('uz', { replyNeeded, replyText: replyNeeded ? 'x' : '' }), [], ctxOf(body, 'latin', [said('Shenzhendan avia 30 kg qancha?', 1), said("Avia bilan taxminan 510 $ bo'ladi.", 2, 'out')], kg30, AIR_QUOTE)).needsOwner;
    for (const body of [
      'Rahmat, manzilni oldim',
      'Shu manzilga yubordim, trek raqami 7788',
      'Toshkentda manzilingiz qayerda? Qayerga kelib olaman?',
      'Откуда вылетает самолёт?',
      'Откуда считается цена?',
      'Avia bilan qayergacha yetkazasiz?',
      'Mening manzilim: Toshkent, Chilonzor 5-kvartal',
      'Yukim qayerga yetib keldi?',
      'Куда пришёл мой груз?',
    ]) {
      expect(avia(body), body).toBe(false);
    }
    // A line that needs no reply never becomes a question card.
    expect(avia('Manzil qayerga yuboraman?', false)).toBe(false);
    for (const body of [
      'Adresni tashlang',
      'Манзилни юборинг',
      'Qaysi omborga yuboray?',
      'Omboringiz qayerda?',
      'Qayoqqa yuboray?',
      'Манзил қаерда?',
      'Lokatsiya tashlang',
      'Where is your warehouse?',
      'Please send the warehouse location',
      'نشانی انبار را بفرستید',
      'کجا ارسال کنم؟',
      '寄哪里？',
      '仓库在哪里？',
    ]) {
      expect(avia(body), body).toBe(true);
    }
  });

  it('R2: whenever the guard holds the draft, the card asks him — the guard and the question are one rule', () => {
    const ctx = ctxOf('Ivu omboringiz qayerda joylashgan?', 'latin', [said('Shenzhendan avia 30 kg qancha?', 1), said('Avia 510 $.', 2, 'out')], kg30, AIR_QUOTE);
    const held = { ok: false, blocks: [{ rule: 'G6' as const, code: 'avia_address' as const }], warnings: [], ledger: [] };
    const c = withAviaGuard(compose('uz', { replyText: yiwu() }), held, { outcomes: [], tools: [] }, ctx);
    expect(c).toMatchObject({ needsOwner: true, ownerQuestion: aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }) });
    // Nothing held, nothing asked.
    const clear = { ok: true, blocks: [], warnings: [], ledger: [] };
    expect(withAviaGuard(compose('uz'), clear, { outcomes: [], tools: [] }, ctx)).toMatchObject({ needsOwner: false });
  });

  it('R3: the card names where the cargo STARTS — never the warehouse asked about', () => {
    // No quote stored (the chat moved to avia in this burst): the kilos and the origin come from the chat.
    const a = ctxOf('Avia bilan. Ivu omboringiz manzilini bering', 'latin', [said('Avia bilan 30 kg qancha?', 1)], kg30);
    expect(rule(compose('uz'), [], a).ownerQuestion).toBe(aviaOwnerQuestion({ kg: 30, origin: null }));
    const b = ctxOf('Avia bilan. Ivu omboringiz manzilini bering', 'latin', [said('Shenzhendan avia 30 kg qancha?', 1)], kg30);
    expect(rule(compose('uz'), [], b).ownerQuestion).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }));
  });
});

describe('what reads as our warehouse — the review of the anchors (review R5-R8)', () => {
  it('R5: a piece of the street that the house number splits, and the house number beside a street word', () => {
    expect(statesChinaAddress('Ivu omboriga yuboring: Yiwu, 荷花南街 2255号. GS kodni yozing.', ANCHORS)).toBe(true);
    expect(statesChinaAddress("Manzil: Zhejiang, Yiwu, Choujiang ko'chasi, Hehua South Street 2255, Zhou xiansheng.", ANCHORS)).toBe(true);
    expect(statesChinaAddress('Адрес: Иу, Чоуцзян, улица Хэхуа Наньцзе 2255, господин Чжоу.', ANCHORS)).toBe(true);
    // The number alone is no address.
    expect(statesChinaAddress('Trek raqami 2255.', ANCHORS)).toBe(false);
  });

  it('R6: the warehouse\'s own name and the receiving company are ours', () => {
    expect(statesChinaAddress('霍尔果斯金亿国际物流中心, qabul qiluvchi ASQAR', ANCHORS)).toBe(true);
    expect(statesChinaAddress('Guanchjou ombori: Foshan, 拓派国际物流有限公司, qabul qiluvchi 王红.', ANCHORS)).toBe(true);
  });

  it('R7: the province, city or district a customer\'s cargo starts from is nobody\'s address', () => {
    for (const text of ['您好！从浙江省义乌市空运30公斤大约510美元。', '从广东省佛山市空运吗？', '佛山市南海区发货，空运多少？', '从霍尔果斯市空运吗？', '新疆维吾尔自治区也可以空运。']) {
      expect(statesChinaAddress(text, ANCHORS), text).toBe(false);
    }
  });

  it('R9: a warehouse he adds on the page is a receiving address by what it says — a flight\'s address he writes is not', () => {
    expect(isReceivingAddressFact('Qashqar qabul ombori: 新疆喀什市迎宾大道88号，王先生 13900001111.')).toBe(true);
    expect(isReceivingAddressFact('Shenzhen ombori qayerda? — 广东省深圳市宝安区福永街道 塘尾路 18号')).toBe(true);
    // His own flight's receiving point — a warehouse word and a street — is the flight's, and his to have quoted.
    expect(isReceivingAddressFact('Avia yuk qabul ombori: 广东省深圳市宝安区机场路 5号，13700002222.')).toBe(false);
    expect(isReceivingAddressFact('Авиа склад: 广东省深圳市宝安区机场路 5号.')).toBe(false);
    expect(isReceivingAddressFact(answer('china_points@4'))).toBe(false);
    expect(isReceivingAddressFact('Toʻlov: naqd yoki karta orqali.')).toBe(false);
    // Every seeded address is one by what it says, too.
    for (const f of SEED_FACTS.filter((x) => x.key.startsWith(WAREHOUSE_ADDRESS_SEED))) expect(isReceivingAddressFact(f.answer), f.key).toBe(true);
  });

  it('R8: the verbatim Horgos address inside a Chinese sentence is the fact\'s spelling, not a figure', () => {
    const reply =
      '您好！5立方的货请发到霍尔果斯金亿国际物流中心 新疆维吾尔自治区伊犁哈萨克自治州霍尔果斯市南京路与宁波路交叉口正东方向168米左右。收货人：ASQAR 18309082036。发货前请不要忘记标注GS编码（唛头）。';
    expect(judge('我有5立方的货，霍尔果斯仓库地址在哪里？', 'han', 'zh', reply)).not.toContain('number_unverifiable');
  });
});

describe('the road is what we quoted, whatever the words name — the third review (#1538)', () => {
  const yiwu = () => `Assalomu alaykum! ${answer('china_address_yiwu@1')}`;
  const blocked = (ctx: AgentContext) => judge(ctx, 'latin', 'uz', yiwu()).includes('avia_address');
  const asked = (ctx: AgentContext) => rule(compose('uz'), [], ctx).needsOwner;
  const kg30 = [{ ref: 'w1', kind: 'weight' as const, value: 30, messageRef: '#1' }];
  const echoOf = (text: string): AgentContext['lastQuote'] => ({ ...AIR_QUOTE!, echoes: [{ text, tgMessageId: null }] });

  it('the approved quote\'s own echo is its stored road, though its words name the goods', () => {
    const sent = "Tikuv mashinasi 30 kg avia orqali taxminan 510 $ bo'ladi.";
    const a = ctxOf('Manzil qayerga yuboraman?', 'latin', [said('Tikuv mashinasi 30 kg, avia bilan qancha?', 1), said(sent, 2, 'out')], kg30, echoOf(sent));
    expect(blocked(a)).toBe(true);
    expect(asked(a)).toBe(true);
    // A hand-typed line is read at its PRICE, never by the goods: «Автозапчасти 30 кг авиа примерно 510 $» quoted the flight.
    const c = ctxOf('Куда отправлять?', 'cyrillic', [said('Автозапчасти 30 кг авиа сколько?', 1), said('Автозапчасти 30 кг авиа примерно 510 $.', 2, 'out')], kg30);
    expect(judge(c, 'cyrillic', 'ru', `Здравствуйте! ${answer('china_address_yiwu@1')}`)).toContain('avia_address');
  });

  it('an echo whose words price one road while the draft quoted two is the draft\'s — the stored road, not the words', () => {
    const sent = 'Avia: 30 kg — taxminan 510 $, 2–5 kun. Mashina bilan arzonroq, 1 kubdan.';
    const ctx = ctxOf('Yaxshi, manzilni yuboring', 'latin', [said('30 kg kiyim, avia va mashinada qancha?', 1), said(sent, 2, 'out')], kg30, { road: 'both', air: null, at: new Date(0), echoes: [{ text: sent, tgMessageId: null }], edited: false });
    expect(pricedRoadOf(sent)).toBe('air');
    expect(blocked(ctx)).toBe(false);
    expect(asked(ctx)).toBe(false);
  });

  it('the goods and the company are no road chosen — «Tikuv mashinalarini …», «Kargongizga …», «kargo manzili»', () => {
    for (const body of ['Tikuv mashinalarini qayerga yuboray?', 'Kargongizga qayerga yuboraman?', 'Yaxshi, kargo manzilini tashlang', 'Хорошо, скиньте адрес карго']) {
      const ctx = ctxOf(body, 'latin', [said('Avia bilan Guanchjoudan 30 kg qancha?', 1), said('Avia: 30 kg × 17 $ ≈ 510 $ (taxminan), 2–5 kun.', 2, 'out')], kg30, AIR_QUOTE);
      expect(blocked(ctx), body).toBe(true);
      expect(asked(ctx), body).toBe(true);
    }
  });

  it('a customer accepting the flight is no refusal — «qimmat emas», «muammo yo\'q», «boshqasi kerakmas», «не знаю куда»', () => {
    for (const body of [
      'Avia narxi qimmat emas ekan, shu bilan yuboraman. Manzilni tashlang',
      'Avia qimmat emas, yuboraman. Manzil?',
      "avia bilan yuboraman muammo yo'q manzil qayerga",
      'Avia bilan kerak boshqasi kerakmas manzil?',
      'Хорошо авиа отправлю не знаю куда отправлять',
      'Mashinada uzoq ekan avia bilan yuboraman manzil qayerga',
      'Fura 20 kun ekan avia bilan yuboramiz manzilni tashlang',
    ]) {
      const ctx = ctxOf(body, 'latin', [said('Shenzhendan avia 30 kg qancha?', 1), said("Avia bilan taxminan 510 $ bo'ladi.", 2, 'out')], kg30, AIR_QUOTE);
      expect(blocked(ctx), body).toBe(true);
      expect(asked(ctx), body).toBe(true);
    }
  });

  it('a truck chosen in words is the truck\'s, whatever the goods are called — and a refusal it does not name is still one', () => {
    for (const body of [
      "Mashinada yuboraman. Tovar: bolalar samolyot o'yinchoqlari, 2 kub. Manzil qayerga?",
      'Отправлю машиной. Товар: игрушки самолёты, 2 куба. Куда отправлять?',
      "Fura bilan yuboraman, tovar aviator ko'zoynaklar 3 kub. Ivu manzilini bering",
      "Mashinada yuboramiz, avia to'g'ri kelmaydi. Manzilni bering",
      'By truck please, no air freight. Send the Yiwu warehouse address',
      'Mashinada, aviasiz. Ivu manzilini tashlang',
    ]) {
      const ctx = ctxOf(body, 'latin');
      expect(blocked(ctx), body).toBe(false);
      expect(asked(ctx), body).toBe(false);
    }
  });

  it('our priced line is read at its price, and an echo of a truck or two-road quote is no flight', () => {
    expect(pricedRoadOf("Avia bilan 30 kg taxminan 510 $ boʻladi, 2–5 kun. Eslatma: power bank va litiy batareya avia bilan ketmaydi, ular faqat avto yoki temir yoʻl bilan ketadi.")).toBe('air');
    expect(pricedRoadOf('Avto (mashina) narxi: 3 kub — taxminan 640 $, 15–25 kun. Avia: 300 kg — taxminan 5100 $, 2–5 kun.')).toBe('both');
    expect(pricedRoadOf('3 kub uchun taxminan 640 $.')).toBe('road');
    expect(pricedRoadOf('Taxminan 640 $, 15–25 kunda keladi.')).toBeNull();
    const battery = "Avia bilan 30 kg taxminan 510 $ boʻladi, 2–5 kun. Eslatma: power bank faqat avto bilan ketadi.";
    expect(blocked(ctxOf('Tushunarli, batareya yoʻq. Manzil qayerga?', 'latin', [said('Guanchjoudan avia bilan yuk yubormoqchiman', 1), said(battery, 2, 'out')], kg30))).toBe(true);
    const both = 'Avto (mashina) narxi: 3 kub — taxminan 640 $, 15–25 kun. Avia: 300 kg — taxminan 5100 $, 2–5 kun.';
    expect(blocked(ctxOf('Yaxshi, manzilni yuboring', 'latin', [said('3 kub, 300 kg — avia va mashinada qancha?', 1), said(both, 2, 'out')], [], { road: 'both', air: null, at: new Date(0), echoes: [{ text: both, tgMessageId: null }], edited: false }))).toBe(false);
    const truck = "Avto (mashina) bilan 3 kub — taxminan 640 $, 15–25 kun. Tezroq kerak bo'lsa avia ham bor.";
    expect(blocked(ctxOf('Yaxshi, manzilni yuboring', 'latin', [said('3 kub kiyim, qancha?', 1), said(truck, 2, 'out')], [], { road: 'road', air: null, at: new Date(0), echoes: [{ text: truck, tgMessageId: null }], edited: false }))).toBe(false);
  });

  it('an avia chat with nothing quoted yet is still the flight\'s — the customer chose it', () => {
    const ctx = ctxOf('30 kg. Manzil qayerga?', 'latin', [said('Assalomu alaykum, Guanchjoudan avia bilan yuk yubormoqchiman', 1), said('Vaalaykum assalom! Yuk necha kg?', 2, 'out')], [
      { ref: 'w1', kind: 'weight', value: 30, messageRef: '#3' },
    ]);
    expect(chatRoadOf(ctx, { tools: [], outcomes: [] })).toBe('air');
    expect(blocked(ctx)).toBe(true);
    expect(rule(compose('uz'), [], ctx).ownerQuestion).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Guangzhou' }));
  });

  it('«kargo» no longer ends the rail rule', () => {
    const ctx = ctxOf('5 kub, 800 kg. Kargo narxini ayting', 'latin', [said("Temir yo'l bilan Urumchidan Toshkentga qancha bo'ladi?", 1), said('Aniqlab aytaman.', 2, 'out')]);
    expect(railChat(ctx, compose('uz', { replyText: '5 kub, 800 kg yuk uchun taxminan 480 $ boʻladi.' }))).toBe(true);
  });

  it('the card names the customer\'s NEW shipment, and never the warehouse he sends to as the origin', () => {
    const a = ctxOf('Yana yuk bor: 80 kg, endi Guanchjoudan avia bilan. Qayerga yuboray?', 'latin', [said('Shenzhendan avia 30 kg qancha?', 1), said('Avia 510 $.', 2, 'out')], [
      { ref: 'w1', kind: 'weight', value: 30, messageRef: '#1' },
      { ref: 'w2', kind: 'weight', value: 80, messageRef: '#3' },
    ], AIR_QUOTE);
    expect(rule(compose('uz'), [], a).ownerQuestion).toBe(aviaOwnerQuestion({ kg: 80, origin: 'Guangzhou' }));
    const b = ctxOf("Ivu omboringizga yuborsam bo'ladimi?", 'latin', [said('Avia bilan 15 kg kiyim qancha bo\'ladi?', 1)], [{ ref: 'w1', kind: 'weight', value: 15, messageRef: '#1' }]);
    const held = { ok: false, blocks: [{ rule: 'G6' as const, code: 'avia_address' as const }], warnings: [], ledger: [] };
    expect(withAviaGuard(compose('uz', { replyText: yiwu() }), held, { outcomes: [], tools: [] }, b).ownerQuestion).toBe(aviaOwnerQuestion({ kg: 15, origin: null }));
  });

  it('where the cargo ARRIVES, or an address he gives, is no «where do I send it»', () => {
    for (const body of ['Yuk qayerga keladi?', 'Куда придёт груз?', 'Куда доставите груз?', 'Yetkazib berish manzili: Samarqand shahri', "Manzil: Andijon, Navoiy ko'chasi 12"]) {
      expect(asksWhereToSend([{ body }]), body).toBe(false);
    }
    for (const body of ['Qayerga yuborsam tez keladi?', 'Manzil?', 'Manzil: ?', 'Куда отправлять, чтобы быстрее пришло?']) expect(asksWhereToSend([{ body }]), body).toBe(true);
  });

  it('a warehouse typed twice is still ours — the two facts do not cancel each other\'s street', () => {
    const seed = SEED_FACTS.filter((f) => f.key.startsWith(WAREHOUSE_ADDRESS_SEED)).map((f) => f.answer);
    const twice = addressAnchorsOf(
      [
        ...seed,
        'Foshan (Guanchjou) ombori, yangi: 广东省佛山市南海区里水镇胜利社区胜利工业区29号3栋 拓派国际物流有限公司. Telefon: 王红 13266376775.',
        'Ivu ombori (yangi qabul qiluvchi): 浙江省 义乌市 稠江街道 荷花南街 2255号，李先生 13800001111',
      ],
      [GS_REMINDER],
    );
    expect(statesChinaAddress('Guanchjou ombori: 广东省佛山市南海区里水镇胜利社区胜利工业区29号3栋 拓派国际物流有限公司.', twice)).toBe(true);
    expect(statesChinaAddress('Yukni shu manzilga yuboring: 义乌市稠江街道荷花南街，周先生。', twice)).toBe(true);
  });

  it('a truck warehouse that says «avia emas» is still a receiving address; an airport\'s is the flight\'s', () => {
    expect(isReceivingAddressFact('Ivu ombori (faqat avto kargo uchun, avia yuklar bu yerga emas): 浙江省 义乌市 稠江街道 荷花南街 2255号，周先生，小周 13429089596.')).toBe(true);
    for (const t of ['Shenzhen aeroport ombori: 广东省深圳市宝安区机场路 5号, Li 13700002222.', 'Аэропорт склад: 广东省深圳市宝安区机场路 5号.', '机场仓库：广东省深圳市宝安区机场路5号']) {
      expect(isReceivingAddressFact(t), t).toBe(false);
    }
    expect(roadChoiceIn('Ivu ombori (faqat avto kargo uchun, avia yuklar bu yerga emas)')).toBe('both');
  });

  it('what every Chinese address is made of names nobody — crossings, «…米», districts, a date «28号»', () => {
    for (const text of [
      'Yukni 义乌市福田路与城北路交叉口 dagi zavoddan olib kelasizmi?',
      '供应商地址：金华市人民路与解放路交叉口正东方向200米',
      '广州市白云区胜利社区',
      "Yetkazish manzili: Navoiy ko'chasi 168, Toshkent",
      'Авиа дороговато: 168 кг — 2 856 $',
      'Air: 168 kg — 2856 $. By road it is cheaper, 15–25 days.',
      '空运168公斤，10月28号发货',
      'Авиа доставка 2255 кг обойдётся примерно в 38 335 $. Это дорого, зато быстро.',
      // A house number counts only BESIDE its street word, not anywhere in the reply.
      "Avia 2255 kg uchun taxminan 38 335 $ bo'ladi, Toshkentda yetkazib beramiz: Navoiy ko'chasi.",
    ]) {
      expect(statesChinaAddress(text, ANCHORS), text).toBe(false);
    }
    // The transliterated street still counts, its number beside its street word.
    expect(statesChinaAddress('Ivu ombori: Yiwu, Choujiang jiedao, Hehua Nanjie 2255-hao, Zhou xiansheng.', ANCHORS)).toBe(true);
  });
});

describe('written down for the model', () => {
  it('the prompt gives the warehouse address as the fact has it, and never a flight\'s', async () => {
    const { stableHead } = await import('@/modules/wms/agent/prompt');
    const head = stableHead({ askOwner: false, openCode: false, styleGuide: null, facts: [], priceArmed: false, calcPricing: false, lessons: [], persona: '', aviaDays: AVIA_DAYS_DEFAULT, turnParts: 3 });
    expect(head).toMatch(/bilimdagidek, xitoycha qismini o'zgartirmay va tarjima qilmay, GS kod eslatmasi bilan/u);
    expect(head).toMatch(/avia manzilini HECH QACHON aytma/u);
    expect(head).toContain('owner_question="Avia: <tovar>, <kg> kg, <qayerdan> — manzilni bering"');
    // K32's sentence for the flight is gone (his fourth set «2»).
    expect(head).not.toMatch(/avia narxi ham Xitoydagi omborimizdan/u);
    // A contact the knowledge carries is the knowledge's (rule 5).
    expect(head).toMatch(/bilimdagi faktda yozilgan aloqa/u);
  });

  it('nothing claims avia cargo is not received in China — he said only that he gives its address (review D7)', async () => {
    const { stableHead } = await import('@/modules/wms/agent/prompt');
    const { readFileSync } = await import('node:fs');
    const head = stableHead({ askOwner: false, openCode: false, styleGuide: null, facts: [], priceArmed: false, calcPricing: false, lessons: [], persona: '', aviaDays: AVIA_DAYS_DEFAULT, turnParts: 3 });
    const tool = readFileSync('src/modules/wms/agent/tools.ts', 'utf8');
    for (const text of [head, tool, answer('china_points@4')]) {
      expect(text).not.toMatch(/YUBORILMAYDI|yuborilmaydi —|manzillar EMAS/u);
    }
    expect(answer('china_points@4')).toMatch(/Avia uchun manzilni AI aytmaydi/u);
    expect(head).toMatch(/Avia uchun manzilni AI aytmaydi/u);
  });

  it('the price-from-our-warehouses fact is the TRUCK\'s (review D6) — a flight is weight × rate', () => {
    const f = SEED_FACTS.find((x) => x.key.startsWith('china_warehouse_price@'))!;
    expect(f.answer).toMatch(/^Avto \(mashina\) narxi Xitoydagi omborlarimizdan hisoblanadi/u);
    expect(f.question).toMatch(/mashina/iu);
  });

  it('every receiving warehouse fact sits under the one seed key the policy reads them by', () => {
    const keys = SEED_FACTS.map((f) => f.key).filter((k) => k.startsWith(WAREHOUSE_ADDRESS_SEED));
    expect(keys).toEqual(['china_address_yiwu@1', 'china_address_guangzhou@1', 'china_address_horgos@1']);
    // Each one's phone is an anchor: the warehouse is named by its contact as well as its street.
    expect(ANCHORS.phones).toEqual(['429089596', '266376775', '309082036']);
    expect(ANCHORS.pieces.length).toBeGreaterThanOrEqual(3);
    // The GS reminder every warehouse carries is nobody's address: no piece of it is an anchor.
    expect(ANCHORS.pieces.some((p) => '发货前请不要忘记标注编码唛头'.includes(p))).toBe(false);
    // …left out twice over: as the text every address shares (no `ordinary` given), and as the ordinary text a lone address carries.
    const reminderPiece = (a: AddressAnchors) => a.pieces.some((p) => '发货前请不要忘记标注编码唛头'.includes(p));
    expect(reminderPiece(addressAnchorsOf(SEED_FACTS.filter((f) => f.key.startsWith(WAREHOUSE_ADDRESS_SEED)).map((f) => f.answer)))).toBe(false);
    expect(reminderPiece(addressAnchorsOf([answer('china_address_yiwu@1')], [GS_REMINDER]))).toBe(false);
    // The house numbers a street address names — never a phone's digits.
    // «168米» is a distance, not a house number (review #1538).
    expect(ANCHORS.houseNumbers).toEqual(['2255']);
  });

  it('both run paths — a customer\'s message and his hand-back — draft through the avia rule, judge THAT draft, then let the guard ask him', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/modules/wms/agent/run.ts', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, '');
    // His price act is read once per run and given to the rule (spec SPEC-P1-v2 §1.2) — the same `act` on both paths.
    // DELIBERATE EDIT (stage 1a P3): the honest line (`withBotAnswer`) wraps the avia rule's draft on both paths, and the
    // inbound path's tayyor matn (`system`) takes none of the three — its reply is the code's, never a road's.
    // DELIBERATE EDIT (stage 4 P3): the turn leaves a place for a VED price's PDF (`turnRoomFor`).
    // DELIBERATE EDIT (stage 1b P1): the turn is put together around that draft (`withTurn`, the messages rule 3 allowed),
    // and the policy judges the turn's parts (`partsOfReply`) — every message, and the whole in every reading.
    // DELIBERATE EDIT (review ENG-1): the flight's address still waiting for a person (`withStandingAvia`) is asked
    // last on both paths — a tayyor matn takes the card's place too. The hand-back of a person's own words, of a case's
    // answer or of a VED price is not held for it: what a person said goes to the customer.
    // DELIBERATE EDIT (third check, R3): his answer to ANOTHER question is held by the avia rule neither — it read the
    // chat's own «manzilni bering» into an answer about payment. An answer to the address's own question, or to rail's
    // price, still passes through it, and so does a relay in which the model itself sends the cargo to a Chinese place
    // (`addsHandOver`); the guard after the policy is asked of every one.
    // DELIBERATE EDIT (stage 3a P2, judged L8): a card number carried as typed (`verbatim`) is not the machine's reply —
    // no rule rewrites it, and the pair's ✅ alone sends it; every other hand-back still takes all three.
    const handBack =
      /const carries = Boolean\(input\.answer \|\| input\.caseAnswer \|\| input\.caseRelay \|\| input\.calcAnswer\);\s*const railed = withRailRule\(loop\.compose, ctx\);\s*const answeredQuestion = input\.answer\?\.question \?\? input\.caseAnswer\?\.question \?\? null;\s*const hisAnswer = Boolean\(input\.answer \|\| input\.caseAnswer \|\| input\.caseRelay\);\s*const hisWords = \[answeredQuestion, input\.answer\?\.text, input\.caseAnswer\?\.text\]\.filter\(Boolean\)\.join\('\\n'\);\s*const asHeSaid = hisAnswer && !keptForHim\(answeredQuestion\) && !addsHandOver\(railed, hisWords\);\s*const ruled = asHeSaid \? railed : withAviaRule\(railed, loop, ctx, act\);\s*const drafted = verbatim\s*\? loop\.compose\s*: withTurn\(withStandingAvia\(withBotAnswer\(ruled, ctx\), ctx, \{ carries \}\), await turnRoomFor\(loop\)\);[\s\S]*?parts: partsOfReply\(drafted\),[\s\S]*?const c = verbatim \? drafted : withAviaGuard\(drafted, policy, loop, ctx\);\s*const \{ actions, notes \} = validateActions\(c,/gu;
    expect(src.match(handBack)?.length).toBe(1);
    // DELIBERATE EDIT (stage 1b P2): on a customer's message the holding line his open questions owe is put in as the
    // turn's last part, after the same three rules. The guard reads the turn its policy judged; a turn the guard forced
    // only once the line was in is put together again WITHOUT it (`bare`) and judged again — so whichever turn goes on
    // to the card was judged as itself, and the guard asked of it with its own judgment.
    // DELIBERATE EDIT (stage 3a P4): a colleague's customer also hears that his own seller says the price — a line of the
    // code's, put in before the avia rule, so every later rule and the guard judge the text that goes.
    const inbound =
      /const composed = withStandingAvia\(\s*system\s*\? loop\.compose\s*: withBotAnswer\(withAviaRule\(withSellerLine\(withRailRule\(loop\.compose, ctx\), loop, ctx, ask\?\.colleague \?\? null\), loop, ctx, act\), ctx\),\s*ctx,\s*\);[\s\S]*?const drafted = withTurn\(composed, turnRoom, [^;]*\);[\s\S]*?const judged = await policyFor\(\{[^}]*parts: partsOfReply\(drafted\),[^}]*\}\);[\s\S]*?const guarded = withAviaGuard\(drafted, judged, loop, ctx\);[\s\S]*?const bare = forcedLate \? withTurn\(composed, turnRoom, null\) : null;\s*const policy = bare\s*\?\s*await policyFor\(\{[^}]*parts: partsOfReply\(bare\),[^}]*\}\)\s*:\s*judged;\s*const c = bare \? withAviaGuard\(bare, policy, loop, ctx\) : guarded;[\s\S]*?const \{ actions, notes \} = validateActions\(c,/gu;
    expect(src.match(inbound)?.length).toBe(1);
  });

  it('the stored memory reaches the policy at the write AND at ✅ — policyFor passes both new fields', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/modules/wms/agent/policy-input.ts', 'utf8');
    expect(src).toMatch(/aviaOnly: input\.memory\.aviaOnly === true,/u);
    expect(src).toMatch(/aviaMentioned: input\.memory\.aviaMentioned === true,/u);
    // …and the warehouses are read for the warning as well as the block.
    // DELIBERATE EDIT (stage 1b P1): the reply's own flight is looked for in every reading of the turn, not in its joined
    // text alone — a split may cut «空运» in two (`readsWarehouses`, pinned by agent-turn-check.test.ts).
    expect(src).toMatch(/readsWarehouses\(input\.memory, readingsOf\(partTexts\(input\.parts\), body\)\) \? warehouseAddressTexts\(\)/u);
    // DELIBERATE EDIT (stage 4 P1): a price from Horgos reads them too — the other warehouses' addresses are blocked beside it.
    expect(src).toMatch(/return pricedFromWest\(memory\.estimates \?\? \[\]\) \|\| memory\.aviaOnly === true \|\| memory\.aviaMentioned === true \|\| readings\.some\(\(r\) => airMentionIn\(r\)\);/u);
    expect(src).toMatch(/quotableHan: input\.memory\.quotableHan \?\? '',/u);
  });
});

describe('the fourth review (#1539): the words that pick a road, our quote by its identity, our warehouses by their streets', () => {
  const yiwu = () => `Assalomu alaykum! ${answer('china_address_yiwu@1')}`;
  const blocked = (ctx: AgentContext) => judge(ctx, 'latin', 'uz', yiwu()).includes('avia_address');
  const warned = (ctx: AgentContext) => verdict(ctx, 'latin', 'uz', yiwu()).warnings.some((w) => w.code === 'avia_maybe');
  const card = (ctx: AgentContext) => rule(compose('uz'), [], ctx).ownerQuestion;
  const flight = [said('Shenzhendan avia 30 kg qancha?', 1), said('Avia 510 $.', 2, 'out')];
  const kg30 = [{ ref: 'w1', kind: 'weight' as const, value: 30, messageRef: '#1' }];
  const quote = (patch: Partial<NonNullable<AgentContext['lastQuote']>>): AgentContext['lastQuote'] => ({ ...AIR_QUOTE!, ...patch });

  it('goods, the factory\'s leg and a toy are no road chosen — the flight he was quoted stays the chat\'s', () => {
    for (const t of ['Avto chexol 2 kub, qancha?', 'Avto chexollarni qayerga yuboray?', 'Zavoddan mashinada olib kelasizmi?', 'Fabrikadan omborga mashina bilan', 'toy trucks 2 cbm', 'Toshkentdan mashinada olib ketaman']) {
      expect(roadChoiceIn(t), t).toBeNull();
    }
    for (const body of ['Avto chexol 30 kg. Manzil qayerga?', 'Zavoddan mashinada olib kelasizmi? Manzil qayerga?', 'Toy trucks 30 kg. Where do I send them?']) {
      expect(blocked(ctxOf(body, 'latin', flight, kg30, AIR_QUOTE)), body).toBe(true);
    }
  });

  it('a road turned down with words between — «Avia juda qimmat ekan», «Авиа нам не подходит» — is the other road', () => {
    expect(roadChoiceIn('Avia juda qimmat ekan')).toBe('not_air');
    expect(roadChoiceIn('Авиа нам не подходит')).toBe('not_air');
    expect(roadChoiceIn('Avia biz uchun qimmat')).toBe('not_air');
    expect(roadChoiceIn('Avia qimmat emas')).toBe('air');
    const ctx = ctxOf('Mashinada qancha? Avia juda qimmat ekan. Ivu manzilini tashlang', 'latin', flight, kg30, AIR_QUOTE);
    expect(chatRoadOf(ctx, { tools: [], outcomes: [] })).toBe('road');
    expect(blocked(ctx)).toBe(false);
    const ru = ctxOf('Сколько машиной? Авиа нам не подходит. Адрес склада в Иу?', 'cyrillic', [said('Из Шэньчжэня авиа 30 кг сколько?', 1), said('Авиа 510 $.', 2, 'out')], kg30, AIR_QUOTE);
    expect(chatRoadOf(ru, { tools: [], outcomes: [] })).toBe('road');
  });

  it('a truck chosen in one bare word is a choice, and our line pricing «Mashina 1 kub» is the truck', () => {
    expect(roadChoiceIn("Mashina bo'lsin")).toBe('road');
    expect(blocked(ctxOf("Mashina bo'lsin. Ivu manzili?", 'latin', [said('30 kg, avia yoki mashina?', 1), said('Avia: 30 kg — 510 $.', 2, 'out')]))).toBe(false);
    expect(pricedRoadOf('Mashina 1 kub 250$')).toBe('road');
    const chat = [said('Avia bilan 30 kg qancha?', 1), said('Avia: 30 kg — 510 $.', 2, 'out'), said("1 kub bo'lsa?", 3), said('Mashina 1 kub 250$', 4, 'out')];
    expect(blocked(ctxOf('Ivu manzilini bering', 'latin', chat))).toBe(false);
  });

  it('«Mashinada 1 kubdan kam olinmaydi, faqat avia: 30 kg — 510 $» priced the flight alone', () => {
    const line = 'Mashinada 1 kubdan kam olinmaydi, faqat avia: 30 kg — 510 $.';
    expect(pricedRoadOf(line)).toBe('air');
    expect(blocked(ctxOf('Manzil qayerga?', 'latin', [said('Kiyim 30 kg, qancha?', 1), said(line, 2, 'out')], kg30))).toBe(true);
  });

  it('the quote\'s echo is known by its Telegram id, and by its words in the form the chat holds them', () => {
    // The chat's copy reads as a truck at its price; it IS the flight's quote by its id.
    const echo = said('Mashina: 30 kg — taxminan 510 $.', 2, 'out');
    expect(pricedRoadOf(echo.body)).toBe('road');
    expect(blocked(ctxOf('Manzil qayerga yuboraman?', 'latin', [said('Tikuv mashinasi 30 kg avia bilan qancha?', 1), echo], kg30, quote({ echoes: [{ text: 'boshqa matn', tgMessageId: 2n }] })))).toBe(true);
    // A long quote in Persian digits: the chat holds it digit-read and clipped.
    const long = `Mashina: 30 kg — taxminan ۵۱۰ $.${' Eslatma: batareyalar alohida.'.repeat(40)}`;
    expect([...long].length).toBeGreaterThan(1000);
    const held = said(chatForm(long), 2, 'out');
    expect(blocked(ctxOf('Manzil qayerga yuboraman?', 'latin', [said('Tikuv mashinasi 30 kg avia bilan qancha?', 1), held], kg30, quote({ echoes: [{ text: long, tgMessageId: null }] })))).toBe(true);
  });

  it('a quote that went as several messages (1b): EACH is its echo, by its id or by its words', () => {
    // The flight's quote went out as three messages; the later two read as truck lines at their price. Each line
    // carries its own minute: the reader orders evidence by time, and four `new Date()`s taken in a row can fall on
    // two milliseconds in any order the fixture's construction happens to make.
    const at = (m: ChatMessage, minute: number): ChatMessage => ({ ...m, sentAt: new Date(Date.UTC(2026, 10, 2, 9, minute)) });
    const asked = at(said('Tikuv mashinasi 30 kg avia bilan qancha?', 1), 0);
    const one = at(said('Assalomu alaykum!', 2, 'out'), 1);
    const two = at(said('Mashina: 30 kg — taxminan 510 $.', 3, 'out'), 2);
    const three = at(said('Mashinada 1 kub — 250 $.', 4, 'out'), 3);
    expect(pricedRoadOf(two.body)).toBe('road');
    expect(pricedRoadOf(three.body)).toBe('road');
    const chat = [asked, one, two, three];
    const ask = (q: AgentContext['lastQuote']) => ctxOf('Manzil qayerga yuboraman?', 'latin', chat, kg30, q);
    // Part 2 by its Telegram id (its stored words differ), part 3 by its words: every part is the flight's.
    const parts = quote({ echoes: [{ text: one.body, tgMessageId: 2n }, { text: 'boshqa matn', tgMessageId: 3n }, { text: three.body, tgMessageId: null }] });
    expect(chatRoadOf(ask(parts), { tools: [], outcomes: [] })).toBe('air');
    expect(blocked(ask(parts))).toBe(true);
    // Read as the turn's first message alone (the reader before parts): the later parts outvote the quote.
    expect(chatRoadOf(ask(quote({ echoes: [{ text: one.body, tgMessageId: 2n }] })), { tools: [], outcomes: [] })).toBe('road');
    // An empty text is no echo of a bare media line.
    const bare = said('', 5, 'out');
    expect(chatRoadOf(ctxOf('Manzil?', 'latin', [said('Mashinada 3 kub qancha?', 1), said('Mashina 3 kub — 640 $.', 2, 'out'), bare], [], quote({ echoes: [{ text: '', tgMessageId: null }] })), { tools: [], outcomes: [] })).toBe('road');
  });

  it('a quote he rewrote with ✏️ is read at its price — his words, not the stored road', () => {
    const his = 'Mashina bilan 3 kub — taxminan 640 $.';
    const chat = [said('30 kg yoki 3 kub, qanday?', 1), said(his, 2, 'out')];
    expect(blocked(ctxOf('Ivu manzilini bering', 'latin', chat, kg30, quote({ echoes: [{ text: his, tgMessageId: null }], edited: true })))).toBe(false);
    // Not rewritten: the stored road is the quote's, whatever its words.
    expect(blocked(ctxOf('Ivu manzilini bering', 'latin', chat, kg30, quote({ echoes: [{ text: his, tgMessageId: null }], edited: false })))).toBe(true);
    // Rewritten into words that name no road: the stored road stands.
    const plain = 'Taxminan 640 $ bo‘ladi.';
    expect(blocked(ctxOf('Ivu manzilini bering', 'latin', [said('30 kg, qancha?', 1), said(plain, 2, 'out')], kg30, quote({ echoes: [{ text: plain, tgMessageId: null }], edited: true })))).toBe(true);
  });

  it('the card\'s kilos are the shipment\'s: never one piece\'s, never a what-if asked after the quote', () => {
    for (const s of ['Har biri 2 kg', 'по 2 кг каждая коробка', 'Each box 5 kg']) expect(shipmentWeightIn(s, { whatIfCounts: true }), s).toBe(false);
    expect(shipmentWeightIn("50 kg bo'lsa qancha?", { whatIfCounts: false })).toBe(false);
    expect(shipmentWeightIn('Avia bilan 30 kg qancha?', { whatIfCounts: true })).toBe(true);
    const piece = ctxOf('Har biri 2 kg. Manzil qayerga?', 'latin', flight, [...kg30, { ref: 'w2', kind: 'weight', value: 2, messageRef: '#3' }], AIR_QUOTE);
    expect(card(piece)).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }));
    const whatIf = ctxOf("50 kg bo'lsa qancha bo'ladi? Manzil qayerga?", 'latin', flight, [...kg30, { ref: 'w2', kind: 'weight', value: 50, messageRef: '#3' }], AIR_QUOTE);
    expect(card(whatIf)).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }));
  });

  it('the card\'s origin: a place turned down is not it, a corrected weight keeps it, a load added does not', () => {
    const negated = ctxOf('Manzil qayerga?', 'latin', [said('Guanchjoudan avia bilan 30 kg, Shenzhendan emas.', 1)], kg30);
    expect(card(negated)).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Guangzhou' }));
    // The chat as it happened: the question, our quote, and then the new line.
    const before = flight.map((m, i) => ({ ...m, sentAt: new Date(1_000 + i) }));
    const q = quote({ at: new Date(5_000) });
    const corrected = ctxOf('Kechirasiz, 35 kg ekan. Manzil qayerga?', 'latin', before, [...kg30, { ref: 'w2', kind: 'weight', value: 35, messageRef: '#3' }], q);
    expect(card(corrected)).toBe(aviaOwnerQuestion({ kg: 35, origin: 'Shenzhen' }));
    const added = ctxOf('Yana yuk bor: 80 kg avia bilan. Qayerga yuboray?', 'latin', before, [...kg30, { ref: 'w2', kind: 'weight', value: 80, messageRef: '#3' }], q);
    expect(card(added)).toBe(aviaOwnerQuestion({ kg: 80, origin: null }));
  });

  it('where the cargo is brought TO US in China is the China end; where it arrives is not', () => {
    for (const t of ['Куда доставить груз в Китае?', 'Zavod yukni qayerga yetkazsin?', 'Xitoyda qayerga olib boray?', 'Where should the factory deliver it?']) {
      expect(asksWhereToSend([{ body: t }]), t).toBe(true);
    }
    for (const t of ['Yuk qayerga keladi?', 'Куда доставите?', 'Qayerga yetkazasiz?', 'Xitoydan qayerga keladi?', 'Where will you deliver?']) {
      expect(asksWhereToSend([{ body: t }]), t).toBe(false);
    }
  });

  it('the road a customer asks the days of is the one he chose — «Avia qimmat ekan, kargo bilan necha kunda?»', () => {
    expect(askedModeOf(ctxOf('Avia qimmat ekan, kargo bilan necha kunda?', 'latin'))).toBe('road');
    expect(askedModeOf(ctxOf('Kargo bilan necha kunda?', 'latin', [said('Avia bilan 30 kg qancha?', 1), said('Avia 510 $.', 2, 'out')]))).toBe('road');
    expect(askedModeOf(ctxOf("Temir yo'l bilan qancha, avia qimmat", 'latin'))).toBe('rail');
    // One statement that turns the truck down and names rail is rail's — not the flight's by elimination.
    expect(askedModeOf(ctxOf("Fura emas temir yo'l kerak", 'latin'))).toBe('rail');
    expect(askedModeOf(ctxOf('Necha kunda keladi?', 'latin', [said('Avia bilan 30 kg qancha?', 1), said('Avia 510 $.', 2, 'out')]))).toBe('air');
    // Both asked in one breath, or turned down with nothing chosen: what each statement says.
    expect(askedModeOf(ctxOf('Avia va mashinada qancha, necha kunda?', 'latin'))).toBeNull();
    expect(askedModeOf(ctxOf('Avia juda qimmat ekan. Necha kunda keladi?', 'latin'))).toBe('road');
  });

  it('our warehouses by their streets: a Han run ends at a digit or a stop, an industrial zone is a street', () => {
    expect(statesChinaAddress('佛山南海胜利工业区29号3栋', ANCHORS)).toBe(true);
    expect(statesChinaAddress('地址：胜利工业区 29号', ANCHORS)).toBe(true);
    // The GS reminder after Horgos's «…168米左右.» glues no piece to the address.
    expect(ANCHORS.pieces.filter((p) => /发|货|请/u.test(p))).toEqual([]);
    // …and a piece never spans a digit: «工业区29号3栋» mints nothing of «区号栋».
    expect(ANCHORS.pieces.some((p) => p.includes('区号') || p.includes('号栋'))).toBe(false);
    // A space inside one street line does not cut it.
    expect(addressAnchorsOf(['Shenzhen qabul ombori: 广东省深圳市宝安区福永街道 塘尾路 18号']).pieces.length).toBeGreaterThan(0);
  });

  it('a truck warehouse that stands on Airport Road or turns the flight down stays ours — the flight\'s guard counts it', () => {
    const fact = 'Shenzhen qabul ombori: 广东省深圳市宝安区机场路 5号，13700002222.';
    expect(isReceivingAddressFact(fact)).toBe(true);
    expect(isReceivingAddressFact('Ivu ombori (avia yuk qabul qilinmaydi): 浙江省义乌市稠江街道荷花南街2255号')).toBe(true);
    expect(isReceivingAddressFact('Ombor aeroport yonida: 广东省深圳市宝安区福永街道 塘尾路 18号')).toBe(true);
    // It names the flight's own words — and turns them down.
    expect(isReceivingAddressFact('Avia yuklar uchun emas, faqat mashina: Ivu ombori 浙江省义乌市稠江街道荷花南街2255号')).toBe(true);
    // Counted, its phone is an anchor: an avia reply giving it is held.
    expect(statesChinaAddress('Manzil: 13700002222', addressAnchorsOf([fact]))).toBe(true);
    // A fact that says it is the flight's is his to have quoted.
    expect(isReceivingAddressFact('Avia ombori: 广东省深圳市宝安国际机场 货运站')).toBe(false);
    expect(isReceivingAddressFact('Склад для авиа: 广东省深圳市宝安区机场路 5号.')).toBe(false);
  });

  it('avia spoken of, the road not the flight\'s: a China address WARNS — the ✅ stays, he looks', () => {
    const both = 'Avto (mashina) narxi: 3 kub — taxminan 640 $, 15–25 kun. Avia: 300 kg — taxminan 5100 $, 2–5 kun.';
    const two = ctxOf('Yaxshi, manzilni yuboring', 'latin', [said('3 kub, 300 kg — avia va mashinada qancha?', 1), said(both, 2, 'out')], [], quote({ road: 'both', air: null, echoes: [{ text: both, tgMessageId: null }] }));
    expect(blocked(two)).toBe(false);
    expect(warned(two)).toBe(true);
    // The customer turned the flight down after our avia quote: the truck's, and still a look.
    const turned = ctxOf('Mashinada qancha? Avia juda qimmat ekan. Ivu manzilini tashlang', 'latin', flight, kg30, AIR_QUOTE);
    expect(warned(turned)).toBe(true);
    // The flight lives only in the quote he approved; our later line priced the truck.
    const quotedOnly = ctxOf('Ivu manzilini bering', 'latin', [said('30 kg yoki 1 kub, qancha?', 1), said('Mashina 1 kub 250$.', 2, 'out')], kg30, AIR_QUOTE);
    expect(blocked(quotedOnly)).toBe(false);
    expect(warned(quotedOnly)).toBe(true);
    // A truck the customer chose after the quote does not take the flight off the table (#1541): the
    // later «truck» is as often another leg, a past shipment or a refusal the words missed — he looks once.
    expect(warned(ctxOf('Mashinada yuboraman. Ivu manzilini bering', 'latin', [said('30 kg kiyim, qancha?', 1), said('Taxminan 510 $.', 2, 'out')], kg30, AIR_QUOTE))).toBe(true);
    // Avia asked about, alongside: «Avia bilan ham bormi?».
    expect(airMentionIn('Avia bilan ham bormi?')).toBe(true);
    // A truck chat that never spoke of the flight: no warning.
    expect(warned(ctxOf('Mashinada yuboraman. Ivu manzilini bering', 'latin'))).toBe(false);
    // The flight's own chat: the block, not the warning.
    const air = ctxOf('Manzil qayerga?', 'latin', flight, kg30, AIR_QUOTE);
    expect(blocked(air)).toBe(true);
    expect(warned(air)).toBe(false);
    // No address in the reply: nothing to look at.
    expect(verdict(two, 'latin', 'uz', 'Assalomu alaykum! Manzilni hozir yuboramiz.').warnings.some((w) => w.code === 'avia_maybe')).toBe(false);
  });
});

describe('the fifth review (#1540): a question asks for the road, a concession chooses it, rail turned down is the flight\'s', () => {
  const yiwu = () => `Assalomu alaykum! ${answer('china_address_yiwu@1')}`;
  const gz = () => `Assalomu alaykum! ${answer('china_address_guangzhou@1')}`;
  const ruYiwu = 'Здравствуйте! Адрес склада в Иу: 浙江省义乌市稠江街道荷花南街2255号，周先生，小周 13429089596.';
  const blocked = (ctx: AgentContext, reply = yiwu()) => judge(ctx, 'latin', 'uz', reply).includes('avia_address');
  const blockedRu = (ctx: AgentContext) => judge(ctx, 'cyrillic', 'ru', ruYiwu).includes('avia_address');
  const warned = (ctx: AgentContext, reply = yiwu()) => verdict(ctx, 'latin', 'uz', reply).warnings.some((w) => w.code === 'avia_maybe');
  const flight = [said('Shenzhendan avia 30 kg qancha?', 1), said('Avia 510 $.', 2, 'out')];
  const kg30 = [{ ref: 'w1', kind: 'weight' as const, value: 30, messageRef: '#1' }];
  /** The memory a run stores when the reply itself is `reply` — the rail check reads the reply. */
  const verdictOfReply = (ctx: AgentContext, reply: string) => {
    const mem = memoryFor(ctx, { compose: compose('uz', { replyText: reply }), tools: [], outcomes: [], usage, aviaDays: AVIA_DAYS_DEFAULT }, FACTS, 'gsr-t');
    return checkAgentReply({
      body: reply, language: mem.language, customerScript: mem.customerScript, numberSources: mem.sources, removeWhole: [],
      ownCodes: [], bookCodes: new Set(), codePrefix: 'GS', allowedPhones: mem.allowedPhones, allowedUrls: mem.allowedUrls,
      mapUrls: mem.mapUrls, askedLocation: mem.askedLocation, staffNames: [], customerNames: [], canary: mem.canary,
      fingerprintPeers: 0, urlsToChat7d: 0, urlsToday: 0, hasEstimate: mem.hasEstimate, fromOurWarehouse: mem.fromOurWarehouse === true,
      factNameWords: mem.factNameWords ?? [], askedMode: mem.askedMode ?? null, hasGloss: mem.hasGloss === true,
      aviaOnly: mem.aviaOnly === true, aviaMentioned: mem.aviaMentioned === true, quotableHan: mem.quotableHan ?? '', warehouseAddress: ANCHORS,
    });
  };

  it('a question about a road asks for it — «-mi», «?» — it never turns it down', () => {
    for (const t of ["Aviada bo'lmaydimi?", 'Avia bilan qimmatmi?', 'Avia bilan ketmaydimi?', 'Avia narxi balandmi?', 'Avia qimmat ekanmi?', 'Авиа дорого выйдет?', 'Is air freight expensive for 20 kg?']) {
      expect(roadChoiceIn(t), t).toBe('air');
    }
    for (const t of ['Fura bilan ketmaydimi?', 'Mashinada ketmaydimi?']) expect(roadChoiceIn(t), t).toBe('road');
    // …with no question mark too, the way a phone sends it.
    for (const t of ["Aviada bo'lmaydimi", 'Avia bilan qimmatmi', 'Avia narxi balandmi']) expect(roadChoiceIn(t), t).toBe('air');
    // A refusal said as one still is.
    expect(roadChoiceIn('Avia qimmat ekan')).toBe('not_air');
    expect(blocked(ctxOf("Aviada bo'lmaydimi? Qaysi manzilga yuboray?", 'latin', [said('Salom, Guanchjouda 40 kg sumka bor', 1)]), gz())).toBe(true);
    expect(blocked(ctxOf("Shenzhenda 30 kg kosmetika bor. Avia bilan ketmaydimi? Manzilni bering", 'latin'))).toBe(true);
    expect(blocked(ctxOf('Ivuda 2 kub yuk bor, fura bilan ketmaydimi? Manzilni bering', 'latin'))).toBe(false);
    // The question mark is the statement's: a Russian question is read as one.
    expect(blockedRu(ctxOf('Авиа дорого выйдет? 20 кг. Адрес склада в Иу?', 'cyrillic'))).toBe(true);
  });

  it('a road chosen in spite of its price or by a double negation is chosen', () => {
    for (const t of ["Avia qimmat bo'lsa ham mayli, tez kerak", 'Пусть авиа дорого, нам срочно', 'Без авиа никак', "Aviasiz bo'lmaydi", "Avia qimmat bo'lsa ham avia"]) {
      expect(roadChoiceIn(t), t).toBe('air');
    }
    // A choice word outside the refusal's own words is chosen.
    expect(roadChoiceIn('Avia qimmat ekan lekin avia bilan yuboraman')).toBe('air');
    expect(blocked(ctxOf("Avia qimmat bo'lsa ham mayli, tez kerak. Guanchjou manzilini tashlang", 'latin', [said('Salom, 18 kg kosmetika bor, Guanchjoudan', 1)]), gz())).toBe(true);
    expect(blockedRu(ctxOf('Пусть авиа дорого, нам срочно. 18 кг. Адрес склада в Иу?', 'cyrillic'))).toBe(true);
  });

  it('rail turned down for the flight is the flight\'s: the guard holds and the card asks the AVIA question', () => {
    const c4 = ctxOf("Poyezd kerak emas, avia bilan. Manzil?", 'latin', [said('20 kg, Ivudan', 1)], [{ ref: 'w1', kind: 'weight', value: 20, messageRef: '#1' }]);
    expect(railChat(c4, compose('uz'))).toBe(false);
    expect(blocked(c4)).toBe(true);
    expect(rule(compose('uz'), [], c4).ownerQuestion).toBe(aviaOwnerQuestion({ kg: 20, origin: 'Yiwu' }));
    const c3 = ctxOf("Temir yo'l uzoq ekan, avia bilan yuboraman. Manzilni tashlang", 'latin', [said('Ivudan 30 kg kiyim, poyezdda qancha?', 1), said("Temir yo'l narxini aniqlab aytaman.", 2, 'out')], kg30);
    expect(blocked(c3)).toBe(true);
    expect(blockedRu(ctxOf('Не поездом, а самолётом. 25 кг. Адрес склада в Иу?', 'cyrillic'))).toBe(true);
    // Hardware is not the railway: «железки» alone is no rail word; «по железке» is.
    expect(blockedRu(ctxOf('У меня железки, 30 кг, самолётом можно? Адрес склада в Иу?', 'cyrillic'))).toBe(true);
    expect(railChat(ctxOf('Отправим по железке, сколько?', 'cyrillic'), compose('ru'))).toBe(true);
    expect(railChat(ctxOf('У меня железки, 30 кг', 'cyrillic'), compose('ru'))).toBe(false);
    // Rail turned down in the newest statement is no rail question.
    expect(railChat(ctxOf('Avia bilan yuboraman, poyezd kerak emas. Manzil?', 'latin'), compose('uz'))).toBe(false);
    // The flight chosen in a later line, no rail word in it: the rail question is behind him.
    const later = ctxOf('Mayli, avia bilan yuboraman. Manzil?', 'latin', [said('Ivudan 30 kg, poyezdda qancha?', 1), said('Aniqlab aytaman.', 2, 'out')], kg30);
    expect(railChat(later, compose('uz'))).toBe(false);
    expect(blocked(later)).toBe(true);
    // Rail AND the flight asked in one breath: rail is his question, and the flight's address his too.
    const both = ctxOf("Avia yoki poyezdda yuborsam bo'ladimi? Manzilni ayting", 'latin');
    expect(railChat(both, compose('uz'))).toBe(true);
    expect(blocked(both)).toBe(true);
    expect(rule(compose('uz'), [], both).ownerQuestion).toBe(aviaOwnerQuestion({ kg: null, origin: null }));
  });

  it('a reply that names rail beside our address keeps the flight\'s guard — a house number is no rail price', () => {
    const ctx = ctxOf('Kiyim ichida power bank ham bor. Manzil qayerga yuboraman?', 'latin', flight, kg30, AIR_QUOTE);
    const reply = `Assalomu alaykum! Power bank avia bilan ketmaydi — faqat avto yoki temir yoʻl bilan ketadi. ${answer('china_address_yiwu@1')}`;
    expect(railChat(ctx, compose('uz', { replyText: reply }))).toBe(false);
    expect(verdictOfReply(ctx, reply).blocks.map((b) => b.code)).toContain('avia_address');
  });

  it('a rail quote cut across two messages is still a rail quote — read as the customer reads the turn (stage 1b P1)', () => {
    const ctx = ctxOf('Salom, Ivudan 300 kg', 'latin');
    const parts: TurnPart[] = [
      { kind: 'prose', body: "Temir yo'l bilan taxminan" },
      { kind: 'prose', body: "900 $ bo'ladi." },
    ];
    const replyText = joinParts(parts);
    // As one message with a blank line in it, the rail word and the figure sit in two statements: no rail quote.
    expect(railChat(ctx, compose('uz', { replyText }))).toBe(false);
    expect(railChat(ctx, compose('uz', { replyText, parts }))).toBe(true);
  });

  it('the everyday ways to say «by air» are the flight\'s', () => {
    for (const t of ['По воздуху 20 кг можно?', 'Воздушным путём можно?', "Havo yo'li bilan qancha?", 'Havo orqali yuboraman', 'Samalyotda yuborsa bo\'ladimi?', 'Самалётда юборса бўладими?', 'By airplane please', 'Air transport for 20 kg', 'Air shipment from Yiwu', '空派20公斤多少钱']) {
      expect(airMentionIn(t), t).toBe(true);
      expect(roadChoiceIn(t), t).toBe('air');
    }
    expect(pricedRoadOf('По воздуху 20 кг — примерно 340 $, 3-5 дней.')).toBe('air');
    const b7 = ctxOf('Хорошо, отправляем. Куда отправить, адрес склада?', 'cyrillic', [said('Можно по воздуху 20 кг из Иу? Срочно', 1), said('По воздуху 20 кг — примерно 340 $, 3-5 дней.', 2, 'out')]);
    expect(blockedRu(b7)).toBe(true);
  });

  it('«kargo orqali / bilan» is the company the flight goes through — no road chosen', () => {
    expect(roadChoiceIn('Kargo orqali avia yubormoqchiman')).toBe('air');
    expect(roadChoiceIn('Kargo orqali yuboraman')).toBeNull();
    expect(roadChoiceIn('Kargoda manzil qayer')).toBeNull();
    expect(blocked(ctxOf('Kargo orqali yuboraman, manzil qayerga?', 'latin', [said('Shenzhendan avia bilan 20 kg kiyim, qancha?', 1)]))).toBe(true);
    expect(blocked(ctxOf("Avia bilan 30 kg yuborsam bo'ladimi, sizning kargo orqali? Manzil?", 'latin'), gz())).toBe(true);
    // …and still the truck's in a question of days, where it is all that names a road.
    expect(askedModeOf(ctxOf('Kargo bilan necha kunda keladi?', 'latin'))).toBe('road');
  });

  it('the truck chosen in the commonest words — «Avto», «Avto bo\'lsin», «Toshkentga mashinada» — is chosen', () => {
    for (const t of ['Avto', "Avto bo'lsin", 'Toshkentga mashinada yuboraman', 'Отправлю машиной до Ташкента', 'Toshkentgacha fura bilan necha kun?']) expect(roadChoiceIn(t), t).toBe('road');
    // The pickup in Tashkent is another leg.
    for (const t of ['Toshkentda mashinaga ortib berasizlarmi?', 'Toshkentdan mashinada olib ketaman', 'Avto chexol 2 kub']) expect(roadChoiceIn(t), t).toBeNull();
    const quoted = [said('Shenzhendan 30 kg kiyim, avia bilan qancha?', 1), said("Avia bilan 30 kg — taxminan 510 $, 2–5 kun. Boj va QQS alohida.", 2, 'out')];
    expect(blocked(ctxOf("Avto bo'lsin. Ivu manzilini bering", 'latin', quoted, kg30, AIR_QUOTE))).toBe(false);
    expect(blocked(ctxOf('Qimmat ekan. Toshkentga mashinada yuboraman, Ivu omboringiz manzilini bering', 'latin', quoted, kg30, AIR_QUOTE))).toBe(false);
  });

  it('our priced line is read by the road it chooses or opens with — never the goods\' name', () => {
    expect(pricedRoadOf("Mashinada: o'yinchoq samolyotlar 3 kub — taxminan 640 $.")).toBe('road');
    expect(pricedRoadOf('Машиной: игрушечные самолёты 3 куба — примерно 640 $.')).toBe('road');
    expect(pricedRoadOf('Avia: avtozapchast 30 kg — taxminan 510 $.')).toBe('air');
    expect(pricedRoadOf('Авиа: автозапчасти 30 кг — примерно 510 $.')).toBe('air');
    expect(pricedRoadOf('Avia: tikuv mashinasi 30 kg — taxminan 510 $.')).toBe('air');
    // A road turned down in our own line is the other road; two prices are two roads.
    expect(pricedRoadOf("Mashinada bo'lmaydi, 30 kg — taxminan 510 $.")).toBe('air');
    expect(pricedRoadOf('Avia 30 kg 510$, 3 kub 640$')).toBe('both');
    expect(pricedRoadOf('Mashina 1 kub 250$')).toBe('road');
    // A price with no road of its own looks to its neighbours, never past another price.
    expect(pricedRoadOf('Mashinada 2 kub — 430 $, 30 kg — 510 $, avia bilan 2–5 kun.')).toBe('both');
    expect(blocked(ctxOf('Yaxshi, Ivu manzilini yuboring', 'latin', [said("Ivuda 3 kub o'yinchoq bor, qancha?", 1), said("Mashinada: o'yinchoq samolyotlar 3 kub — taxminan 640 $.", 2, 'out')]))).toBe(false);
  });

  it('the days asked are the road chosen, not a goods word after it', () => {
    expect(askedModeOf(ctxOf('Avia bilan necha kunda keladi? Tovar: tikuv mashinalari, 25 kg', 'latin'))).toBe('air');
    expect(askedModeOf(ctxOf('Avia bilan qancha kunda yetib keladi? Avtozapchastlar 40 kg', 'latin'))).toBe('air');
    expect(askedModeOf(ctxOf('Сколько дней идёт авиа? Груз — автозапчасти, 40 кг', 'cyrillic'))).toBe('air');
    expect(askedModeOf(ctxOf("Mashinada necha kunda keladi? O'yinchoq samolyotlar, 3 kub", 'latin'))).toBe('road');
  });

  it('the card\'s kilos: a corrected weight in a question is the shipment\'s; one piece\'s never — decimals included', () => {
    const quoted = [said('Shenzhendan 30 kg kiyim, avia bilan qancha?', 1), said('Avia bilan 30 kg — taxminan 510 $, 2–5 kun.', 2, 'out')].map((m, i) => ({ ...m, sentAt: new Date(1_000 + i) }));
    const q = { ...AIR_QUOTE!, at: new Date(5_000) };
    const card = (body: string, kg: number) => rule(compose('uz'), [], ctxOf(body, 'latin', quoted, [...kg30, { ref: 'w2', kind: 'weight', value: kg, messageRef: '#3' }], q)).ownerQuestion;
    expect(card('Kechirasiz, 35 kg ekan, qayerga yuboray?', 35)).toBe(aviaOwnerQuestion({ kg: 35, origin: 'Shenzhen' }));
    expect(card("Yuk 50 kg bo'ldi, manzilni qayerga yuboray?", 50)).toBe(aviaOwnerQuestion({ kg: 50, origin: 'Shenzhen' }));
    expect(card("50 kg bo'lsa qancha bo'ladi? Manzil qayerga?", 50)).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }));
    expect(card("Agar 50 kg bo'lsa, narxi o'zgaradimi? Manzil qayerga?", 50)).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }));
    expect(card('Har biri 2.5 kg. Manzil qayerga?', 2.5)).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Shenzhen' }));
    expect(shipmentWeightIn('Each box 2.5 kg', { whatIfCounts: true })).toBe(false);
    expect(shipmentWeightIn('Beach toys 30 kg', { whatIfCounts: true })).toBe(true);
  });

  it('the card\'s origin: only a place itself turned down is skipped', () => {
    const card = (body: string) => rule(compose('uz'), [], ctxOf(body, 'latin', [], kg30)).ownerQuestion;
    expect(card('Guanchjoudan yuk hali tayyor emas, avia bilan 30 kg. Manzil qayerga?')).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Guangzhou' }));
    expect(card('Shenzhendan emas Guanchjoudan avia bilan 30 kg. Manzil qayerga?')).toBe(aviaOwnerQuestion({ kg: 30, origin: 'Guangzhou' }));
  });

  it('a truck warehouse that only SPEAKS of the flight, stands near an airport or takes both stays ours', () => {
    for (const fact of [
      "Shenzhen qabul ombori: 广东省深圳市宝安区福永街道塘尾路88号，李先生 13800138000. Avia uchun manzilni men alohida beraman.",
      'Shenzhen qabul ombori: 广东省深圳市宝安区福永街道塘尾路88号，13800138000. Ombor aeroportga yaqin.',
      'Склад в Шэньчжэне, рядом с аэропортом: 广东省深圳市宝安区福永街道塘尾路88号, 13800138000',
      'Guanchjou 2-ombor: 广州市白云区人和镇机场北路 88号, 13700003333',
      'Guanchjou ombori avto va avia yuklar uchun: 广东省广州市白云区太和镇龙归路18号，李先生 13800001111.',
      'Avto va avia yuk qabul ombori: 广东省广州市白云区太和镇龙归路18号，李先生 13800001111.',
    ]) {
      expect(isReceivingAddressFact(fact), fact).toBe(true);
    }
    // A fact that says it IS the flight's point is his to have quoted.
    for (const fact of ['Avia ombori: 广东省深圳市宝安国际机场 货运站, 13700002222', 'Avia yuk qabul ombori: 广东省深圳市宝安区机场路 5号，13700002222.', 'Склад для авиа: 广东省深圳市宝安区机场路 5号.']) {
      expect(isReceivingAddressFact(fact), fact).toBe(false);
    }
  });

  it('the reply itself steering to the flight beside our address warns', () => {
    const ctx = ctxOf('Manzil qayerga yuboraman?', 'latin', [said('Guanchjoudan 30 kg kiyim bor', 1), said('Qanday yubormoqchisiz?', 2, 'out')], kg30);
    expect(warned(ctx, `Assalomu alaykum! 30 kg mashinaga kam, avia bilan yuborishingiz mumkin. ${answer('china_address_guangzhou@1')}`)).toBe(true);
    expect(warned(ctx, gz())).toBe(false);
  });

  it('the warning is not noise: toy planes and our own seeded batteries sentence put no flight on the table', () => {
    for (const t of ["Ivuda o'yinchoq samolyotlar va mashinalar, 2 kub. Manzil?", 'Ivu manzil kerak, 玩具飞机 2 kub', 'RC plane toys, 2 cbm. Yiwu address please', 'Aviamodellar 2 kub', 'Air fryer 300 dona']) {
      expect(airMentionIn(t), t).toBe(false);
    }
    const ours = ctxOf('Ivu manzilini bering', 'latin', [said('2 kub kiyim, ichida power bank bor', 1), said(answer('prohibited@1'), 2, 'out')]);
    expect(warned(ours)).toBe(false);
  });
});

describe('the sixth review (#1541): no chat where the flight is clearly the road passes our address in silence', () => {
  const ADDR = {
    uz: () => `Assalomu alaykum! ${answer('china_address_yiwu@1')}`,
    uz_cyrl: () => 'Ассалому алайкум! Иву (YW) қабул омбори: 浙江省 义乌市 稠江街道 荷花南街 2255号，周先生，小周 13429089596.',
    ru: () => 'Здравствуйте! Адрес склада в Иу: 浙江省义乌市稠江街道荷花南街2255号，周先生，小周 13429089596.',
    en: () => 'Hello! Our Yiwu receiving warehouse: 浙江省 义乌市 稠江街道 荷花南街 2255号，周先生，小周 13429089596.',
    zh: () => '您好！义乌仓库地址：浙江省 义乌市 稠江街道 荷花南街 2255号，周先生，小周 13429089596。',
    fa: () => 'سلام! آدرس انبار ییوو: 浙江省 义乌市 稠江街道 荷花南街 2255号，周先生，小周 13429089596.',
  } as const;
  const SCRIPT = { uz: 'latin', uz_cyrl: 'cyrillic', ru: 'cyrillic', en: 'latin', zh: 'han', fa: 'arabic' } as const;
  type Lang = keyof typeof ADDR;
  /** The two outcomes his rule allows for an avia chat whose reply states our address: the block, or the look. */
  const guarded = (lang: Lang, lines: string[], earlier: ChatMessage[] = [], lastQuote: AgentContext['lastQuote'] = null) => {
    const ins = lines.slice(0, -1).map((b, k) => said(b, earlier.length + k + 1));
    const ctx = ctxOf(lines.at(-1)!, SCRIPT[lang], [...earlier, ...ins], [], lastQuote);
    const v = verdict(ctx, SCRIPT[lang], lang, ADDR[lang]());
    return v.blocks.some((b) => b.code === 'avia_address') || v.warnings.some((w) => w.code === 'avia_maybe');
  };
  const quoted = (lang: Lang, ask: string, ours: string) => [said(ask, 1), said(ours, 2, 'out')];

  it('the flight in the words each language uses', () => {
    for (const [lang, line] of [
      ['uz_cyrl', 'Самолёт билан юбормоқчиман 20 кг, манзил?'],
      ['uz_cyrl', 'Самолёт орқали 15 кг юбораман, Иву манзилини ташланг'],
      ['uz_cyrl', 'хаво йули билан юбораман 10 кг манзил?'],
      ['ru', 'Отправлю на самолёте 15 кг, какой адрес?'],
      ['ru', 'Хочу отправить авиой 20 кг, скиньте адрес'],
      ['ru', 'Авио доставка 20 кг, адрес склада?'],
      ['ru', 'Отправлю воздухом 10 кг, адрес?'],
      ['uz', 'Aviya bilan 20 kg yubormoqchiman, manzilni tashlang'],
      ['uz', 'aviyada yuboraman 15 kg manzil qayerga'],
      ['uz', 'samolet bilan yuboraman 10 kg manzil?'],
      ['uz', "xavo yo'li bilan yuboraman 12 kg, manzil?"],
      ['zh', '你好，我有30公斤衣服要从义乌走飞机到塔什干，义乌仓库地址发我一下'],
      ['zh', '30公斤样品很急，想坐航班过去，义乌仓库地址发我'],
      ['zh', '我想用飞机寄30公斤衣服，仓库地址在哪里？'],
      ['fa', 'سلام، ۳۰ کیلو لباس دارم، می‌خواهم با هواپیما بفرستم. آدرس انبار ییوو را بفرستید'],
      ['fa', 'سلام، ۲۰ کیلو جنس دارم با طیاره روان کنم، آدرس انبار ییوو را بفرستید'],
      ['en', 'Hi, I want to send 30 kg clothes with plane from Yiwu. Send me the warehouse address'],
      ['en', '30 kg, air please, its urgent. Where do I send it?'],
    ] as [Lang, string][]) {
      expect(guarded(lang, [line]), line).toBe(true);
    }
  });

  it('a later word for another leg, another shipment or a refusal the words miss never takes the flight off the table', () => {
    const q = { ...AIR_QUOTE!, at: new Date(0) };
    expect(guarded('uz', ['Avia bilan yuboraman 15 kg', "Yukni omborga o'zim mashinada olib boraman", 'Manzilni tashlang'])).toBe(true);
    expect(guarded('ru', ['Авиа 15 кг', 'Сам привезу на склад на машине', 'Скиньте адрес'])).toBe(true);
    expect(guarded('uz', ['Avia bilan 30 kg yuboraman', "Aeroportdan o'zim mashinada olib ketaman", 'Manzil qayerga?'])).toBe(true);
    expect(guarded('uz', ['Yaxshi, yuboraman', 'Andijonga mashinada yetkazib berasizlarmi?', 'Manzil qayer?'], quoted('uz', 'Shenzhendan avia 30 kg qancha?', "Avia bilan taxminan 510 $ bo'ladi."), q)).toBe(true);
    expect(guarded('ru', ['Только авиа', 'фура не успеет', 'Куда отправлять?'])).toBe(true);
    expect(guarded('ru', ['Давайте авиа', 'на машине очень долго', 'Адрес?'])).toBe(true);
    expect(guarded('uz', ['Faqat avia', 'mashinada ulgurmaymiz', 'Manzil bering'])).toBe(true);
    expect(guarded('uz', ['Avia bilan yuboraman 20 kg', 'mashinada juda kop vaqt ketadi', 'manzil bering'])).toBe(true);
    expect(guarded('ru', ['Авиа 25 кг, срочно', 'Груз: запчасти для фуры', 'Адрес склада?'])).toBe(true);
    expect(guarded('uz', ['Avia bilan yuboraman, tez kerak', 'Tovar: fura ehtiyot qismlari, 30 kg', 'Manzil?'])).toBe(true);
    expect(guarded('uz', ['Bu safar avia bilan yuboraman 20 kg', 'oldingi safar mashinada yuborgandim', 'manzilni tashlang'])).toBe(true);
    expect(guarded('ru', ['В этот раз авиа, 20 кг', 'Прошлый раз отправлял машиной', 'Адрес скиньте'])).toBe(true);
    expect(guarded('zh', ['30公斤衣服', '走空运', '陆运太慢了', '义乌仓库地址发我'])).toBe(true);
    expect(guarded('en', ['OK, our driver will bring it to you by truck. Send the warehouse address'], quoted('en', 'Hi, 30 kg clothes from Yiwu, air freight price?', 'Air freight 30 kg: about $510, 2-5 days.'), q)).toBe(true);
    expect(guarded('fa', ['باشه، قطعات کامیون رو از ییوو می‌فرستم. آدرس انبار رو بفرستید'], quoted('fa', '۳۰ کیلو قطعات یدکی دارم، هوایی چقدر میشه؟', 'هوایی ۳۰ کیلو حدود ۵۱۰ دلار، ۲ تا ۵ روز.'), q)).toBe(true);    // …and those words choose no road of THIS shipment at all, so the flight keeps its block.
    for (const t of ["Yukni omborga o'zim mashinada olib boraman", 'Сам привезу на склад на машине', "Aeroportdan o'zim mashinada olib ketaman", 'Andijonga mashinada yetkazib berasizlarmi?', 'oldingi safar mashinada yuborgandim', 'Прошлый раз отправлял машиной', 'Tovar: fura ehtiyot qismlari, 30 kg', 'Груз: запчасти для фуры', 'قطعات کامیون رو از ییوو می‌فرستم']) {
      expect(roadChoiceIn(t), t).toBeNull();
    }
    expect(roadChoiceIn('фура не успеет')).toBe('not_road');
    expect(roadChoiceIn('mashinada ulgurmaymiz')).toBe('not_road');
    expect(roadChoiceIn('陆运太慢了')).toBe('not_road');
  });

  it('the flight in our own line: a price whose road is the next sentence, an offer, an «Air:» label', () => {
    expect(pricedRoadOf('1 kg uchun 17 $. Avia bilan 2-5 kunda keladi.')).toBe('air');
    expect(pricedRoadOf('Air: 17 $/kg, 2-5 days.')).toBe('air');
    // A line that names no road but the cube is the truck's — unless it speaks of the flight.
    expect(pricedRoadOf('Narxi 510 $, 0.2 kub. Avia orqali power bank yuborilmaydi.')).toBeNull();
    expect(guarded('uz', ['Ok, manzilni tashlang'], quoted('uz', '30 kg kiyim Ivudan, eng tez qanday? narxi?', '1 kg uchun 17 $. Avia bilan 2-5 kunda keladi.'))).toBe(true);
    expect(guarded('uz', ['Ok, manzilni tashlang'], quoted('uz', '30 kg kiyim Ivudan, eng tez qanday?', 'Avia bilan yuborsangiz 2-5 kunda keladi.'))).toBe(true);
    expect(guarded('zh', ['好的，地址发我'], quoted('zh', '30公斤衣服，最快的方式多少钱？', '每公斤17美元。空运2-5天到。'))).toBe(true);
    // …while the seeded sentence about what the flight does NOT carry puts no flight on the table.
    expect(guarded('uz', ['Ivu manzilini bering'], quoted('uz', '2 kub kiyim, ichida power bank bor', answer('prohibited@1')))).toBe(false);
  });

  it('a truck chat that never spoke of the flight is still answered with our address, no look asked', () => {
    for (const line of ['Fura bilan 5 kub mebel, Ivu manzil?', "Yig'ma kargo bilan yuboraman, Ivu manzilini bering", "Ivuda o'yinchoq samolyotlar va mashinalar, 2 kub. Manzil?"]) {
      expect(guarded('uz', [line]), line).toBe(false);
    }
    expect(guarded('ru', ['Сборным карго, 3 куба, адрес склада в Иу?'])).toBe(false);
  });
});
