import { createHash } from 'node:crypto';
import { ADDRESS_NOT_FOR_AIR } from './blocks';
import type { NewToolBlock, TemplateKind } from './blocks';
import { AGENT_LOCALES, type AgentLocale } from './locale';
import { EXCLUSION_SENTENCE, WAREHOUSE_SENTENCES } from './policy';

/**
 * The words of the code-written sentences, six languages, built from the policy's own sentences where one exists (the
 * exclusion, the warehouse condition), so the text and the check that reads it cannot part. Pure.
 *
 * A template is approved per language by its md5: change a word here and the approval no longer covers it — the reply
 * waits for a person again, and «Tayyor matnlar» says so.
 */

type Words = { truck: string; west: string; avia: string; days: string; address: string; road: string };

const WORDS: Record<AgentLocale, Words> = {
  uz: {
    truck: '{m3} m³, {kg} kg yuk uchun Xitoydan Toshkentgacha avto (mashina) yoʻlkirasi taxminan {total} $ ({rate} $/{unit}).',
    west: '{m3} m³, {kg} kg yuk uchun Xorgosdan Toshkentgacha avto (mashina) yoʻlkirasi taxminan {total} $ ({rate} $/{unit}).',
    avia: '{kg} kg yuk uchun Toshkentgacha avia yoʻlkira taxminan {total} $ ({rate} $/kg).',
    days: 'Muddat taxminan {from}-{to} kun, bu vaʼda emas.',
    address: '🚚 AVTO (mashina) yuklari uchun qabul manzili:',
    road: 'Manzilni yuborishim uchun aniqlashtiray: yukni avto (mashina) bilan joʻnatasizmi yoki avia (samolyot) bilanmi?',
  },
  uz_cyrl: {
    truck: '{m3} м³, {kg} кг юк учун Хитойдан Тошкентгача авто (машина) йўлкираси тахминан {total} $ ({rate} $/{unit}).',
    west: '{m3} м³, {kg} кг юк учун Хоргосдан Тошкентгача авто (машина) йўлкираси тахминан {total} $ ({rate} $/{unit}).',
    avia: '{kg} кг юк учун Тошкентгача авиа йўлкира тахминан {total} $ ({rate} $/кг).',
    days: 'Муддат тахминан {from}-{to} кун, бу ваъда эмас.',
    address: '🚚 АВТО (машина) юклари учун қабул манзили:',
    road: 'Манзилни юборишим учун аниқлаштирай: юкни авто (машина) билан жўнатасизми ёки авиа (самолёт) биланми?',
  },
  ru: {
    truck: 'За {m3} м³, {kg} кг автодоставка (машина) из Китая до Ташкента — примерно {total} $ ({rate} $/{unit}).',
    west: 'За {m3} м³, {kg} кг автодоставка (машина) из Хоргоса до Ташкента — примерно {total} $ ({rate} $/{unit}).',
    avia: 'За {kg} кг авиадоставка до Ташкента — примерно {total} $ ({rate} $/кг).',
    days: 'Срок примерно {from}-{to} дней, это не обещание.',
    address: '🚚 Адрес приёма для АВТО (машина) грузов:',
    road: 'Чтобы отправить адрес, уточню: груз поедет авто (машиной) или авиа (самолётом)?',
  },
  en: {
    truck: 'For {m3} m³, {kg} kg the truck freight from China to Tashkent is about {total} $ ({rate} $/{unit}).',
    west: 'For {m3} m³, {kg} kg the truck freight from Khorgos to Tashkent is about {total} $ ({rate} $/{unit}).',
    avia: 'For {kg} kg the air freight to Tashkent is about {total} $ ({rate} $/kg).',
    days: 'Transit is approximately {from}-{to} days, this is not a promise.',
    address: '🚚 Receiving address for TRUCK cargo:',
    road: 'So that I can send the address: will the cargo go by truck or by air?',
  },
  fa: {
    truck: 'برای {m3} m³ و {kg} kg بار، کرایه کامیون از چین تا تاشکند حدود {total} $ است ({rate} $/{unit}).',
    west: 'برای {m3} m³ و {kg} kg بار، کرایه کامیون از خورگاس تا تاشکند حدود {total} $ است ({rate} $/{unit}).',
    avia: 'برای {kg} kg بار، کرایه هوایی تا تاشکند حدود {total} $ است ({rate} $/kg).',
    days: 'مدت تقریباً {from}-{to} روز است و قول نیست.',
    address: '🚚 آدرس تحویل برای بار کامیون:',
    road: 'برای ارسال آدرس لطفاً بفرمایید: بار را با کامیون می‌فرستید یا با هواپیما؟',
  },
  zh: {
    truck: '{m3} m³、{kg} kg 的货物，从中国到塔什干的汽运（卡车）费用大约 {total} $（{rate} $/{unit}）。',
    west: '{m3} m³、{kg} kg 的货物，从霍尔果斯到塔什干的汽运（卡车）费用大约 {total} $（{rate} $/{unit}）。',
    avia: '{kg} kg 的货物，空运到塔什干的费用大约 {total} $（{rate} $/kg）。',
    days: '运输时间大约 {from}-{to} 天，仅供参考。',
    address: '🚚 汽运（卡车）货物收货地址：',
    road: '为了把地址发给您，请确认：货物走汽运（卡车）还是空运（飞机）？',
  },
};

/** The Uzbek reading of a template, printed under the Persian and Chinese ones: he approves what he can read. */
export function backUz(kind: TemplateKind, locale: AgentLocale): string | null {
  return locale === 'fa' || locale === 'zh' ? templateText(kind, 'uz') : null;
}

/** Everything a template may say, as «Tayyor matnlar» shows it; what stands in [ ] is said only when it applies. */
export function templateText(kind: TemplateKind, locale: AgentLocale): string {
  const w = WORDS[locale];
  switch (kind) {
    case 'price_truck':
      return `${w.truck} ${EXCLUSION_SENTENCE[locale]} [${w.days}] [${WAREHOUSE_SENTENCES[locale].condition} ${WAREHOUSE_SENTENCES[locale].factory}]\n[${w.west}]`;
    case 'price_avia':
      return `${w.avia} ${EXCLUSION_SENTENCE[locale]} ${w.days}`;
    case 'address_cn':
      return `${w.address}\n{address}\n${ADDRESS_NOT_FOR_AIR[locale]}`;
    case 'road_question':
      return w.road;
  }
}

export const md5 = (text: string): string => createHash('md5').update(text, 'utf8').digest('hex');

export const templateMd5 = (kind: TemplateKind, locale: AgentLocale): string => md5(templateText(kind, locale));

function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/gu, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

const inAll = (render: (locale: AgentLocale) => string): Record<AgentLocale, string> =>
  Object.fromEntries(AGENT_LOCALES.map((l) => [l, render(l)])) as Record<AgentLocale, string>;

const UNIT: Record<'m3' | 'kg', Record<AgentLocale, string>> = {
  m3: { uz: 'm³', uz_cyrl: 'м³', ru: 'м³', en: 'm³', fa: 'm³', zh: 'm³' },
  kg: { uz: 'kg', uz_cyrl: 'кг', ru: 'кг', en: 'kg', fa: 'kg', zh: 'kg' },
};

export interface TruckPriceValue {
  kg: number;
  m3: number;
  total: number;
  rate: number;
  unit: 'm3' | 'kg';
  days: readonly [number, number] | null;
  fromOurWarehouse: boolean;
  west: boolean;
  day: string;
  zone: string;
}

export function priceTruckBlock(v: TruckPriceValue): NewToolBlock {
  return {
    kind: 'price_truck',
    tool: 'yolkira_estimate',
    value: { ...v, days: v.days ? [...v.days] : null },
    road: 'road',
    source: null,
    bodies: inAll((l) => {
      const w = WORDS[l];
      return [
        fill(v.west ? w.west : w.truck, { m3: v.m3, kg: v.kg, total: v.total, rate: v.rate, unit: UNIT[v.unit][l] }),
        EXCLUSION_SENTENCE[l],
        ...(v.days ? [fill(w.days, { from: v.days[0], to: v.days[1] })] : []),
        ...(v.fromOurWarehouse ? [WAREHOUSE_SENTENCES[l].condition, WAREHOUSE_SENTENCES[l].factory] : []),
      ].join(' ');
    }),
  };
}

/** The price says «Toshkentgacha» itself (the gate's `destination_unsaid`) and promises no address: a promise somebody must keep
 * is a question to a person, and it would hold every flight quote. Who asks where to send it meets `receiving_address`. */
export function priceAviaBlock(v: { kg: number; total: number; rate: number; days: readonly [number, number]; day: string }): NewToolBlock {
  return {
    kind: 'price_avia',
    tool: 'avia_estimate',
    value: { ...v, days: [...v.days] },
    road: 'air',
    source: null,
    bodies: inAll((l) =>
      [
        fill(WORDS[l].avia, { kg: v.kg, total: v.total, rate: v.rate }),
        EXCLUSION_SENTENCE[l],
        fill(WORDS[l].days, { from: v.days[0], to: v.days[1] }),
      ].join(' '),
    ),
  };
}

/** The receiving address: the fact's text VERBATIM in every language — an address is copied, never translated. */
export function addressBlock(fact: { id: string; answer: string }): NewToolBlock {
  return {
    kind: 'address_cn',
    tool: 'receiving_address',
    value: { factId: fact.id },
    road: 'road',
    source: { table: 'kb_facts', id: fact.id, rev: md5(fact.answer) },
    bodies: inAll((l) => `${WORDS[l].address}\n${fact.answer.trim()}\n${ADDRESS_NOT_FOR_AIR[l]}`),
  };
}

/** Our own «avto yoki avia?», word for word, in any language. */
export const isRoadQuestion = (body: string): boolean => Object.values(WORDS).some((w) => w.road === body.trim());

export function roadQuestionBlock(): NewToolBlock {
  return { kind: 'road_question', tool: 'receiving_address', value: {}, road: null, source: null, bodies: inAll((l) => WORDS[l].road) };
}

/**
 * A fact of the owner's that holds a figure, a phone or a link, said in his own words. The facts are written in Uzbek:
 * another language has no body here, so a reply that needs it goes to a person (Q4, the plan's suggestion).
 */
export function factQuoteBlock(fact: { id: string; answer: string }): NewToolBlock {
  return {
    kind: 'fact_quote',
    tool: 'kb_search',
    value: { factId: fact.id },
    road: null,
    source: { table: 'kb_facts', id: fact.id, rev: md5(fact.answer) },
    bodies: { uz: fact.answer.trim() },
  };
}

/** The cabinet bot's own text for the agent's six languages: it writes four of them. */
export const CABINET_LOCALE: Record<AgentLocale, 'uz' | 'ru' | 'en'> = { uz: 'uz', uz_cyrl: 'uz', ru: 'ru', en: 'en', fa: 'en', zh: 'en' };

export function cabinetBlock(
  kind: 'cargo_status' | 'balance',
  tool: string,
  clientIds: readonly string[],
  texts: Record<'uz' | 'ru' | 'en', string>,
): NewToolBlock {
  return {
    kind,
    tool,
    value: { clientIds: [...clientIds] },
    road: null,
    source: null,
    bodies: Object.fromEntries(AGENT_LOCALES.map((l) => [l, texts[CABINET_LOCALE[l]]])),
  };
}
