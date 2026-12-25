import { createHash } from 'node:crypto';
import { HANDOVER_KINDS, HANDOVER_PARTS, handoverCheck, isHandoverKind, type HandoverPart, type PartLines } from './handover-ask';
import { and, eq, inArray } from 'drizzle-orm';
import { htmlToPlain } from '../../platform/telegram/format';
import type { ModelToolSpec } from '../../platform/ai/model';
import { AVIA_DAYS_DEFAULT, type AviaDays } from '../../platform/settings/service';
import { db } from '../../platform/db/client';
import { warehouses } from '../../platform/db/schema';
import { balanceMessages, cargoMessages } from '../client-cabinet/bot-text';
import { cargoOverview, debtSummary } from '../client-cabinet/service';
import { factsVolumeM3, FIELD_LABEL, lineNeeds, missingFields, type CalcFacts, type CalcGoodsFact, type CalcSection } from '../calc/intake';
import { parseManualFacts } from '../calc/intake-manual';
import { needWhatUz, type NeedLaw } from '../calc/needs';
import { normalizeRowUnit } from '../calc/units';
import { tariffFor } from '../calc/tariff-read';
import type { StoredEstimate } from './auto-money';
import type { CalcPriceMark } from './calc-price';
import { AVIA_DAYS_LABEL } from './avia-days';
import { AVIA_RATE_LABEL } from './config';
import { aviaEstimate, TRUCK_ZONE, truckEstimate, YOLKIRA_GUARDS } from './estimate';
import { CASE_QUESTION_MAX } from './cases';
import { AGENT_LIMITS } from './limits';
import { AGENT_LOCALES, type AgentLocale } from './locale';
import { jobDestination, thisJobLines } from './calc-destination';
import { namedOrigin, namesKashgar, placesOf, pricedWesternZone, quoteOrigin, type QuoteOrigin, type TruckZone } from './origin';
import { OWNER_WORD } from './persona';
import { CLAIM_KINDS } from './record-text';
import { KASHGAR_REFUSAL } from './prompt';
import { customerSources, extractNumbers, factSources, type NumberSource } from './numbers';
import { isReceivingAddressFact, warehouseSentencesText } from './policy';
import { addressBlock, cabinetBlock, factQuoteBlock, priceAviaBlock, priceTruckBlock, roadQuestionBlock } from './block-texts';
import type { NewToolBlock } from './blocks';
import type { RoadState } from './road';
import { IDENTITY_WORDS, ROUTE_LABELS } from './routing';
import type { ChatColleague } from './colleague-client';
import { papersIn, type AgentContext, type MeasureCandidate } from './context';
import { goodsOf } from './read-sheet';
import { saidText } from './said';
import type { KbHit } from './kb';

/**
 * The agent's tools — a CLOSED literal list (review leak-11). Nothing here
 * imports the staff assistant's toolset, the SQL runner, the bot's staff
 * lookup or the global search (a fence says so): under the owner's actor
 * those read ANY client, and «GS555 qayerda?» typed by one customer would be
 * answered about another.
 *
 * Every tool reads with the IDENTITY the server resolved for this chat
 * (`AgentContext.identity`) — the model passes no client id, no code and no
 * figure it could have invented. A money figure leaves a tool only as a
 * NumberSource of kind 'money' (G1), and only three tools make one: the
 * customer's own balance, the website's yo'lkira figure, and his avia rate
 * times the customer's kilos.
 */

export interface ToolEnv {
  ctx: AgentContext;
  /** Tashkent day, YYYY-MM-DD. */
  day: string;
  /** His avia rate, $/kg (`agent_config.avia_usd_per_kg`); null = avia is not quoted. */
  aviaUsdPerKg: number | null;
  kb: (query: string) => Promise<KbHit[]>;
  /** The places our China warehouses stand in (`ourChinaPlaces`) — asked only by a tool that needs the origin. */
  chinaPlaces: () => Promise<ReadonlySet<string>>;
  /**
   * His price act is armed (spec SPEC-P1-v2 §1.2: `price` among the auto kinds AND the layer armed — auto-send
   * `priceActArmed`): the avia tool then tells the model to quote the price alone, and to ask HIM only when the
   * address is asked. Off, its words are today's, byte for byte. Read once per run.
   */
  priceArmed: boolean;
  /**
   * His calculation act is armed (SPEC-P2-v2 §1.6: `calc` among the auto kinds AND the layer armed — auto-send
   * `calcActArmed`): the checklist then codes each goods line and asks the figure its law pins before the job goes. Off,
   * the checklist is today's, byte for byte. Read once per run.
   */
  calcArmed: boolean;
  /**
   * The AI quotes the VED's answer with his markup (SPEC-P2-v2 §2.3): the markup can be read (an EMPTY one is «no
   * markup», his §00 A1) AND this chat holds a linked chain the VED answered — `calcPricingFor`, read once per run. Only
   * then is `calc_price` offered (`toolSpecsFor`); off, the tools are today's list, byte for byte.
   */
  calcPricing: boolean;
  /**
   * The VED answered THIS job and the run was started by it (a `calc_answer` run, calc-loop `handleCalcAnswer`): the
   * tool prices that request's chain ALONE (fix pass 1, finding 2) — a repeat client's other answered job is no figure
   * this reply may state. Absent (an inbound run): every answered chain of the chat, each named by its goods.
   */
  calcRequestId?: string | null;
  /**
   * The flight's days (`agent_avia_days`, stage 1a P7, his 2 b «3-5 kun»), read once per run by the one reader (settings
   * `aviaDays`): what the avia tool says and writes as its day sources — the same pair as the head's rule 9.
   */
  aviaDays: AviaDays;
  /**
   * The chat a question to a person is opened in (stage 1b P2, acts `ask_owner`) — the run that asks, the customer's
   * line it answers and how far it read its burst. Null where the run offers no `ask_owner` (an owner-started run, a
   * database one migration behind): the tools then speak of `needs_owner` exactly as before, byte for byte.
   */
  ask?: AskChat | null;
  /** The run offers `open_code` (stage 1c P6) — never true without `ask`. */
  openCode?: boolean;
  /** The run offers the three money requests (stage 6) — never true without `ask`. */
  money?: boolean;
  /** The chat is a flight's, or the flight was spoken of in it (run `aviaSpokenOf`): the closing then carries no address (17 c). */
  flightSpoken?: () => boolean;
  /** The language the code writes this chat in (system-reply `systemLocaleOf`) — the closing's own (closing `closingLocaleOf`). */
  chatLocale?: () => AgentLocale;
  /**
   * Ready texts are on (`agent_ready_texts`, stage 3b): each tool also hands the sentence its fact is said in, and the
   * receiving address is asked of its own tool. Off or absent, every tool answers as before, byte for byte.
   */
  readyTexts?: boolean;
  /** Which road the customer confirmed (road `readRoad`) — asked only by `receiving_address`. */
  road?: () => Promise<RoadState>;
}

/** What `ask_owner` opens its case in — the run's own facts, never the model's (acts `ActChat`). */
export interface AskChat {
  runId: string;
  anchorTgMessageId: bigint;
  burstSeenAt: Date | null;
  /** Questions go to colleagues by their topic (3a, `agent_routing`): the model is asked to name it. Absent = 1b's. */
  topics?: boolean;
  /** The customer is one of our sellers' (stage 3a P4, colleague-client `chatColleague`) — asked only with `topics`. */
  colleague?: ChatColleague | null;
}

/**
 * The unit a checklist goods line's figure is IN (SPEC-P2-v2 §1.6) — what the model reads off the customer's words
 * («kafel 120 m2», «pivo 1000 litr»). Routed by the door's own rule (`normalizeRowUnit`) into the column the unit
 * names, so a line of square metres never lands as pieces. `karobka` is a carton count — packing, never the goods'
 * count — and null (or `dona`) keeps today's «nomi, soni».
 */
export const CHECKLIST_UNITS = ['dona', 'kg', 'm2', 'juft', 'litr', 'sm3', 'karobka'] as const;

/**
 * What the checklist found. No certificate (his 9, 2026-10-24: «kelib chiqish
 * sertifikati bor, biz o'zimiz olamiz»): the AI never asks about it.
 */
export interface ChecklistState {
  section: CalcSection;
  facts: CalcFacts;
  complete: boolean;
  /** A truck job from China or a place we have no warehouse in: priced from our warehouses, the factory leg extra (his third set «3»). */
  fromOurWarehouse: boolean;
  /**
   * A truck job whose destination was not read: `facts.toCity` is Tashkent, TAKEN, not said (his «T a»,
   * calc-destination `jobDestination`) — the landing tells the VED so in words. False off a truck section; absent
   * (a state built by hand) reads as said.
   */
  toCityAssumed?: boolean;
  /**
   * The customer's line the destination was read from, cut around the city (the model's `to_city_words` found in it —
   * calc-destination `checkDestination`; never the model's quote alone, the final check F2) — what the VED's note, his
   * card and the VED's screens show beside the city. Absent when taken or none read.
   */
  toCityEvidence?: string;
  /** The goods rows came from the customer's file, which they confirmed in text (stage 2a). */
  fromFile?: boolean;
}

/**
 * What `calc_price` adds when a priced job's destination was taken, not said (review F2). «o‘qilmadi», never «mijoz
 * aytmagan» (the lead's ruling): the machine knows only that it read none — the customer may have said one it could not
 * verify — so the model is never handed «he did not say» as a fact to repeat to him.
 */
export const CALC_DESTINATION_TAKEN_WORDS =
  "Manzil o‘qilmadi, Toshkent deb olindi — VED narxi Toshkentgacha: narxni aytganda «Toshkentgacha» deb ayt.";

/**
 * What the model is told when the destination was taken, not read: the VED reads «Toshkent deb olindi»; the customer
 * is neither asked a city the job no longer needs nor told one as if he had said it — but a price is still
 * «Toshkentgacha», as the truck estimate's own words and prompt rule 8 demand (review F5: «don't name a city» beside
 * «say Toshkentgacha» made a model obeying the first drop the second, and the gate hold the reply).
 */
export const ASSUMED_DESTINATION_TOOL_WORDS =
  "Manzil o‘qilmadi — VEDga «Manzil o‘qilmadi, Toshkent deb olindi» deb yoziladi. «Qaysi shaharga» deb so'rama va Toshkentni mijozning so'zi qilib aytma («Toshkentga dedingiz» kabi); narx aytsang — «Toshkentgacha» de.";

/** Why the model's `to_city` was not taken — said back to the model, so a city it misquoted can be quoted again. */
const DESTINATION_REFUSED_WORDS: Record<'not_in_lines' | 'not_in_words' | 'country', string> = {
  not_in_lines: "to_city_words mijozning xabarlarida so'zma-so'z topilmadi",
  not_in_words: "to_city to_city_words ichida yo'q",
  country: "to_city shahar emas, davlat",
};

export interface ToolOutcome {
  ok: boolean;
  /** What the model reads back. */
  text: string;
  sources: NumberSource[];
  /** Whole-answer fingerprint, for a tool whose answer must still be true when the reply goes (`own_balance`). */
  digest?: string;
  /** Phones and links a used kb fact carries — allowed in the reply (G6). */
  allowedPhones?: string[];
  allowedUrls?: string[];
  usedFactIds?: string[];
  /** A yo'lkira figure is now in the sources (G11 applies). */
  estimate?: boolean;
  /** That figure is our China warehouses' price (his third set «3»): the reply says the condition and the factory leg. */
  fromOurWarehouse?: boolean;
  /**
   * An avia figure was quoted (his fourth set «2»): the flight's address is
   * HIS to give, so the draft asks him with the cargo it knows — the kilos
   * and the one place the customer named, null when none or several.
   */
  air?: { kg: number; origin: string | null };
  /** The answers of the kb facts the tool returned — their name words are the facts' (B9). */
  factTexts?: string[];
  /** The website and /admin/tarif disagree for this load (money-3). */
  tariffMismatch?: boolean;
  /**
   * The figure this call QUOTED, as the draft's memory keeps it (spec §1.3 `memory.estimates`): what the send
   * step, his ✅ and the machine's press price again with the same function (estimate.ts `reprice`). Set by
   * the two estimate tools on a priced answer only — never on `below_minimum` or a refusal.
   */
  priced?: StoredEstimate;
  checklist?: ChecklistState;
  volume?: MeasureCandidate;
  /**
   * The VED answers `calc_price` priced — the CLIENT price only (calc-price `CalcPriceMark`, law 4): what the draft's
   * memory keeps (`memory.calcPrices`) and the press, his ✅ and every send step price again (`calcPricesStand`).
   * Never `estimate`/`priced`: those mean the truck table's figure and would make G11 ask «boj va QQS alohida» of a
   * customs price, which includes them.
   */
  calcPrices?: CalcPriceMark[];
  /** …and the holder's card line for them (calc-price `cardLine`) — kept on `policy.card`, never shown to the model. */
  calcCardLine?: string;
  /**
   * The question `ask_owner` put to a person (stage 1b P2): the case it opened — or found open under the same question
   * (`created: false`). The run reads it for the holding line and the case's card.
   */
  case?: { id: string; created: boolean };
  /** `open_code` asks the CUSTOMER (stage 5 P1): the turn's last part is the code's question, on this act. */
  asksCode?: { actId: string };
  /**
   * The hand-over this call opened or added to (stage 3a P3). Never `case`: a question's holding line («aniqlashtirib
   * yozaman») would be said over it, and this one's sentence waits for the task it speaks of (handover `tendHandovers`).
   */
  handover?: { caseId: string; created: boolean };
  /**
   * The model asked for the flight's address (`avia_address`, stage 1b): the run puts the question on the reply's card
   * with the cargo, as the code's own avia rule does (run `withAviaRule`). No case: the address is his own ✏️ words.
   */
  aviaAddress?: true;
  /** …and the words it asked in, when it asked through `ask_owner` (run `flightQuestionOf`): they stand before the cargo. */
  aviaAsked?: string;
  /** The code's own sentences for the fact this call returned (stage 3b): the run names them and the model places them. */
  blocks?: NewToolBlock[];
}

const obj = (properties: Record<string, unknown>, required: string[] = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const SECTIONS = ['yolkira', 'rastamojka', 'podklyuch'] as const;
/**
 * The avia tool as the model is offered it (stage 1a P7, J2): its days are the run's own (`agent_avia_days`, his 2 b
 * «3-5 kun»), and no flight clause — «reys bo‘lsa 2 kun» was never repeated by him. `TOOL_SPECS` holds it at the
 * shipped default so the closed list names every tool; a run is offered ITS days by `toolSpecsFor`, the same pair the
 * head's rule 9 and the tool's own words say.
 */
export function aviaToolSpec(days: AviaDays): ModelToolSpec {
  return {
    name: 'avia_estimate',
    description: `Faqat avia (samolyot, Xitoy → O'zbekiston) yo'lkirasi: og'irlik × avia tarifi ($/kg). Raqam bermaysan: og'irlik havolasini (w1) berasan. Eng kamida ${AGENT_LIMITS.avia.minKg} kg. Muddat taxminan ${days.min}-${days.max} kun — va'da emas. Bojxona, QQS bu narxga kirmaydi.`,
    input_schema: obj({ weight_ref: { type: 'string' } }),
  };
}

/** The tool that states a VED answer's client price (§2.3) — offered only while the run quotes them (`toolSpecsFor`). */
export const CALC_PRICE_TOOL = 'calc_price';
/**
 * The model's question to a person (stage 1b P2, acts `ask_owner`) — «acts before speech»: the question is put while
 * the run still runs, so the reply that follows may rely on it. Offered only where the run carries an `ask` chat
 * (`toolSpecsFor`): the inbound run, on a database with the engine's tables.
 */
export const ASK_OWNER_TOOL = 'ask_owner';
/**
 * The model's own question for the flight's address (stage 1b, review REG-1), offered beside `ask_owner`. The address is
 * his every time (his answer 17 c), and he writes it himself: a case's answer may carry no address, so this question
 * goes on the REPLY's card, where ✏️ is. The code asks it too (run `withAviaRule`: a flight quoted, the customer asking
 * where to send), but its word lists do not read every way a customer says he is sending the cargo — before `ask_owner`
 * the model raised it with `needs_owner`, and that second net is this tool.
 */
export const AVIA_ADDRESS_TOOL = 'avia_address';
/**
 * «Kod ochilsin» (stage 1c P6, act `open_code`): the customer DECIDED to ship and has no code of his own yet. The model
 * says which line decided it and which one names the city he ships from; the code resolves both, picks the warehouse
 * and puts one card with one button in front of a person. It opens nothing: the code, the address and the whole closing
 * message are written after a person's tap, never by the model. Offered only while «Kod ochish» stands on «So'rab».
 */
export const OPEN_CODE_TOOL = 'open_code';
/** The China warehouse's address as a ready text (stage 3b) — offered only while ready texts are on. */
export const RECEIVING_ADDRESS_TOOL = 'receiving_address';
/**
 * «Topshirish» (stage 3a P3, act `hand_over`): the customer wants what only a person can do. The model names the kind
 * and WHICH of his lines says each part; the code judges whether the request is whole and names what is missing. The
 * task, who gets it and the sentence the customer reads are the code's.
 */
export const HAND_OVER_TOOL = 'hand_over';
/** Stage 6: a discount, a payment the customer says he made, goods on credit — asked for, never decided by the model. */
export const CONCEDE_TOOL = 'concede';
export const PAYMENT_CLAIM_TOOL = 'payment_claim';
export const DEBT_REQUEST_TOOL = 'debt_request';
export const MONEY_ASK_TOOLS: readonly string[] = [CONCEDE_TOOL, PAYMENT_CLAIM_TOOL, DEBT_REQUEST_TOOL];
export const CATEGORIES = ['greeting', 'status', 'faq', 'qualification', 'price', 'complaint', 'other'] as const;
export const NEXT_STEPS = ['qualify', 'quote', 'calc', 'address', 'close', 'wait'] as const;
export const ACTION_TYPES = ['calc_submit', 'set_followup', 'mute'] as const;

export const TOOL_SPECS: ModelToolSpec[] = [
  {
    name: 'cargo_status',
    description:
      "Mijozning o'z yuklari: qayerda turibdi, nechta quti, kg, kub, taxminiy yetib kelish oralig'i. Faqat shu chat mijoziga tegishli kodlar (bir telefondagi kodlar ham). Kirish yo'q.",
    input_schema: obj({}),
  },
  {
    name: 'own_balance',
    description: "Mijozning o'z balansi (qarzi yoki ortiqcha to'lovi) va oxirgi to'lovlari — har kod bo'yicha. Kirish yo'q.",
    input_schema: obj({}),
  },
  {
    name: 'kb_search',
    description:
      "Kompaniya bilimlari: Xitoydagi qabul manzillari, Toshkent ombori, muddatlar, to'lov tartibi, taqiqlangan tovarlar, GS kod qanday ochiladi. Faqat shu yerdagi faktni fakt deb ayt.",
    input_schema: obj({ query: { type: 'string' } }),
  },
  {
    name: 'cargo_volume',
    description:
      "Qutilar soni va bitta qutining o'lchamlaridan (sm) umumiy kubni hisoblaydi. Har bir son mijozning O'Z xabarida yozilgan bo'lishi shart. Natijada «d1» kabi o'lchov havolasi qaytadi — yolkira_estimate uchun.",
    input_schema: obj({
      count: { type: 'number' },
      length_cm: { type: 'number' },
      width_cm: { type: 'number' },
      height_cm: { type: 'number' },
    }),
  },
  {
    name: 'yolkira_estimate',
    description:
      `Faqat yo'lkira (Xitoy → O'zbekiston, mashina) uchun yo'lkira jadvali narxi. Raqam bermaysan: kontekstdagi o'lchov havolalarini (w1, v1, d1) berasan. Bojxona, QQS bu narxga kirmaydi. Mashina eng kamida ${AGENT_LIMITS.minShipment.m3} kub yoki ${AGENT_LIMITS.minShipment.kg} kg yuk oladi. Rad etsa — hisoblatishga yuborish kerak.`,
    input_schema: obj({ weight_ref: { type: 'string' }, volume_ref: { type: 'string' } }),
  },
  aviaToolSpec(AVIA_DAYS_DEFAULT),
  {
    name: 'calc_checklist',
    description:
      "Rastamojka yoki podklyuch (yoki yo'lkira) hisoblatish uchun nima yetishmasligini aytadi. Bo'lim mijoz aytmagan bo'lsa — section bo'sh qoldiriladi va bo'limni so'raysan, o'zing tanlamaysan. Tovar qatorlaridagi har bir son mijozning \"Suhbat\" qismidagi xabarida bo'lishi shart; tovar nomi va bo'lim ham hozirgi so'rovdan (\"Suhbat\"), oldingi yukdan emas. Kelib chiqish sertifikatini kompaniya o'zi oladi — so'rama. " +
      // The destination is the MODEL's to read (the lead's ruling, 2026-11-21): a word rule cannot read Uzbek, Russian
      // and mixed chat. The code checks the words are the customer's and the city is in them (calc-destination). The
      // two examples stand with no quote marks round them (the final check, F5): a model copies the marks its example
      // wears, and his words have none — the check reads a mark as no word, but the copy should not need it to.
      "to_city — mijoz SHU yuk boradi deb aytgan shahar (O'zbekistondan tashqarida bo'lsa ham), u qanday yozgan bo'lsa o'sha yozuvda (lotin yoki kirill), qo'shimchasiz va old so'zsiz: Andijonga → Andijon, в Андижан → Андижан. Aytmagan bo'lsa — bo'sh. Oldingi yukning manzili, mijoz yashaydigan joy (o'sha yerda olaman demasa) va bizning «Toshkentgacha» — to_city emas. " +
      "goods qatorida: weight_kg — shu qatorning NETTO og'irligi; gross_kg — shu qatorning BRUTTO og'irligi, faqat mijoz shu qator uchun brutto deb yozgan bo'lsa (brutto, брутто, gross, G.W., 毛重); volume_m3 — shu qatorning kubi, mijoz yozgan bo'lsa. Mijoz har qator uchun kubi va bruttosini bergan bo'lsa — ularni qatorlarga yoz, umumiy kub/kg ni qayta so'rama: vosita o'zi qo'shadi. " +
      "to_city_words — mijozning shu shaharni aytgan so'zlari, uning \"Suhbat\"dagi xabaridan so'zma-so'z, qo'shtirnoqsiz ko'chirilgan, masalan: Andijonga 3 kub. Mashina hisobida (yo'lkira, podklyuch) manzil o'qilmasa Toshkent deb olinadi — bu vosita so'ramasa, «qaysi shaharga» deb so'rama.",
    input_schema: obj({
      section: { type: 'string', enum: ['', ...SECTIONS] },
      to_city: { type: 'string' },
      to_city_words: { type: 'string' },
      goods: {
        type: 'array',
        items: obj({
          name: { type: 'string' },
          quantity: { type: ['number', 'null'] },
          // The unit `quantity` is in, as the customer wrote it (SPEC-P2-v2 §1.6): «120 m2» is 120 with m2, never
          // 120 pieces.
          unit: { type: ['string', 'null'], enum: [...CHECKLIST_UNITS, null] },
          weight_kg: { type: ['number', 'null'] },
          // The line's own cube and BRUTTO as the customer wrote them (2026-12-14: «Чехлы … 292,5 кг брутто,
          // 3,30252 м³» per line and no total for the part he sends — the tool had nowhere to put either, so the
          // model asked totals the customer had already given). Both are summed all-or-nothing when no total is typed.
          volume_m3: { type: ['number', 'null'] },
          gross_kg: { type: ['number', 'null'] },
        }),
      },
    }),
  },
  {
    name: CALC_PRICE_TOOL,
    description:
      "VED javob bergan hisoblatishning MIJOZ narxi (VED javobi asosida) — faqat shu chatning hisoblari. Kirish yo'q. Narxni faqat shu vositadan ayt, o'zgartirma, boshqa raqam qo'shma; rad etsa — narx aytma.",
    input_schema: obj({}),
  },
  {
    name: ASK_OWNER_TOOL,
    description:
      `${OWNER_WORD}dan so'rash: bilmasang yoki qaror seniki bo'lmasa — savolni shu yerga yoz, ${OWNER_WORD} javob beradi va javobni keyin sen mijozga yozasan. ` +
      "Javobni bilsang bu vositani chaqirma: bitta savolga ham javob yozib, ham so'rama. " +
      `Savol qisqa va aniq bo'lsin: nima kerak va nima uchun. Savolda narx, summa yoki pul yozma — ${OWNER_WORD} suhbatni o'zi ko'radi. ` +
      "cited_message_refs — savolga tegishli mijoz xabarlari (#n). Savol yuborilgach mijozga «so'rab beraman», vaqt yoki va'da YOZMA — kutish xabarini tizim o'zi yuboradi.",
    input_schema: obj({
      question: { type: 'string' },
      cited_message_refs: { type: 'array', items: { type: 'string' } },
    }),
  },
  {
    name: AVIA_ADDRESS_TOOL,
    description:
      `Avia yukning manzilini ${OWNER_WORD}dan so'rash — qachonligi 9-qoidada. Avval tovar nomi, og'irligi (kg) va qayerdan jo'natilishini bil. ` +
      `Savolni tizim yuk bilan birga o'zi yozadi, manzilni mijozga ${OWNER_WORD} o'zi beradi. Kirish yo'q.`,
    input_schema: obj({}),
  },
  {
    name: OPEN_CODE_TOOL,
    description:
      `Mijoz yukini biz bilan jo'natishga ANIQ qaror qilganda (narx so'rash yoki «o'ylab ko'raman» — qaror emas) va uning kodi hali yo'q bo'lsa: ${OWNER_WORD}dan kod ochishni so'raydi. ` +
      "commit_ref — mijozning qaror qilgan xabari (#n), city_ref — yukini Xitoyning qaysi shahridan yoki omboridan jo'natishini aytgan xabari (#n; bitta xabar bo'lsa — o'sha). Ikkalasi ham mijozning o'z xabari. " +
      "Kod va manzilni mijozga tizim o'zi yozadi — sen ikkalasini ham YOZMA, vaqt va'da qilma.",
    input_schema: obj({ commit_ref: { type: 'string' }, city_ref: { type: 'string' } }),
  },
  {
    name: RECEIVING_ADDRESS_TOOL,
    description:
      "Mijoz yukini Xitoydagi QAYSI omborimizga yuborishini (manzilni) so'raganda. city_ref — yukini qaysi shahardan jo'natishini aytgan o'z xabari (#n). " +
      "Mijoz avto yoki avia ekanini hali aytmagan bo'lsa, shu savolning tayyor matnini qaytaradi.",
    input_schema: obj({ city_ref: { type: 'string' } }),
  },
  {
    name: HAND_OVER_TOOL,
    description:
      "Mijozning iltimosini hamkasbga TOPSHIRIQ qilib beradi: callback — «telefon qiling» · pickup — «zavoddan olib keling» · buying — «sotib olib bering». " +
      "Har bir maydon — mijozning shuni aytgan O'Z xabari (#n; bitta xabarda hammasi bo'lsa — o'sha), aytmagan bo'lsa bo'sh satr. " +
      "number_ref — telefon raqami yozilgan xabar; number_ok_ref — «shu raqamga qiling», «ha, shu raqam» degan xabar; time_ref — qulay vaqti; factory_ref — zavod nomi va manzili; " +
      "contact_ref — zavoddagi odam va telefoni; goods_ref — tovar; ready_ref — qachon tayyor; amount_ref — nechta; budget_ref — necha pulga. " +
      "Yetishmaganini vosita aytadi. Mijozga «topshirdim», «qo'ng'iroq qilishadi» deb YOZMA — tizim o'zi yozadi.",
    input_schema: obj({
      kind: { type: 'string', enum: [...HANDOVER_KINDS] },
      number_ref: { type: 'string' },
      number_ok_ref: { type: 'string' },
      time_ref: { type: 'string' },
      factory_ref: { type: 'string' },
      contact_ref: { type: 'string' },
      goods_ref: { type: 'string' },
      ready_ref: { type: 'string' },
      amount_ref: { type: 'string' },
      budget_ref: { type: 'string' },
    }),
  },
  {
    name: CONCEDE_TOOL,
    description:
      `Mijoz aytilgan narxdan CHEGIRMA so'raganda (arzonroq, skidka, qimmat dedi). Chegirmani faqat ${OWNER_WORD} beradi — bu vosita undan so'raydi. Foiz yoki summa YOZMA. ` +
      "Natija kelmaguncha arzonlashtirishni va'da qilma.",
    input_schema: obj({ ask_ref: { type: 'string', description: 'Mijozning chegirma so‘ragan xabari, #n' } }, ['ask_ref']),
  },
  {
    name: PAYMENT_CLAIM_TOOL,
    description:
      "Mijoz pul to'laganini aytganda yoki chek yuborganda: gapi buxgalterga boradi. Summa YOZMA. " +
      "Pul tushganini hech qachon o'zing tasdiqlama.",
    input_schema: obj(
      {
        claim_ref: { type: 'string', description: 'Mijozning «to‘ladim» degan xabari yoki chekning o‘zi, #n' },
        photo_ref: { type: 'string', description: 'Chek alohida xabarda bo‘lsa — uning #n raqami' },
      },
      ['claim_ref'],
    ),
  },
  {
    name: DEBT_REQUEST_TOOL,
    description: "Mijoz yukni qarzga (keyin to'lashga) so'raganda: so'rov pulga mas'ul odamga boradi. Rozilik, muddat yoki summa va'da qilma.",
    input_schema: obj({ ask_ref: { type: 'string', description: 'Mijozning qarzga so‘ragan xabari, #n' } }, ['ask_ref']),
  },
  {
    name: 'compose_reply',
    description:
      "YAKUNIY javob — har run shu bilan tugaydi. reply_needed=false bo'lsa hech narsa yozilmaydi. Har bir son vositalardan yoki mijozning \"Suhbat\" qismidagi xabaridan bo'lsin. actions — faqat tasdiqlanganda bajariladi. " +
      "category — javob nima haqida: greeting — faqat salomlashish, minnatdorchilik yoki xayrlashish; status — mijozning o'z yuki qayerda yoki qachon keladi; " +
      "faq — kompaniya haqida umumiy savol (manzil, ish tartibi, qoidalar, taqiqlangan tovar); qualification — yuk haqida ma'lumot so'rash (nima, necha kub/kg, qayerdan, qayerga); " +
      "price — narx aytilgan yoki so'ralgan har qanday javob; complaint — shikoyat, norozilik, pul yoki zarar talabi; other — boshqasi. " +
      `confidence — 0 dan 1 gacha son: ${OWNER_WORD} shu matnni HECH O'ZGARTIRMAY yuborish ehtimoli, sening bahoing (0.8 = shunday 10 ta javobdan 8 tasini o'zgartirmay yuboradi). Oshirib yuborma: shubha bo'lsa past qo'y. ` +
      "reply_parts — mijozga ketadigan xabar(lar), har biri alohida Telegram xabari: odatda bitta; nechta bo'lishi mumkinligi 3-qoidada.",
    strict: true,
    input_schema: obj({
      reply_needed: { type: 'boolean' },
      // The reply as its MESSAGES (stage 1b P1): one or more, each a Telegram message of its own. The schema carries
      // the parts ALONE and never a `reply_text` beside them — two fields that must say the same thing are two
      // answers the model may make disagree, and a strict schema can state neither the count (no maxItems) nor
      // that equation. The count is the prompt's (rule 3, `agent_turn_max_parts`) and the code's (`composeTurn`
      // folds anything past it); the joined text every pre-1b reader reads is made from them (`joinParts`).
      reply_parts: { type: 'array', items: { type: 'string' } },
      language: { type: 'string', enum: [...AGENT_LOCALES] },
      gloss_uz: { type: 'string' },
      category: { type: 'string', enum: [...CATEGORIES] },
      confidence: { type: 'number' },
      needs_owner: { type: 'boolean' },
      owner_question: { type: 'string' },
      next_step: { type: 'string', enum: [...NEXT_STEPS] },
      actions: {
        type: 'array',
        items: obj({
          type: { type: 'string', enum: [...ACTION_TYPES] },
          section: { type: 'string', enum: ['', ...SECTIONS] },
          cited_message_refs: { type: 'array', items: { type: 'string' } },
          date: { type: 'string' },
          note: { type: 'string' },
        }),
      },
      used_fact_ids: { type: 'array', items: { type: 'string' } },
      cited_message_refs: { type: 'array', items: { type: 'string' } },
    }),
  },
];

/**
 * The record a run notes beside its reply (stage 1b P2, record-text — rule 19): the customer's goal in one sentence,
 * and the facts the customer stated, each with its kind from the closed list and the customer line it came from (#n).
 * Strict like the rest of `compose_reply`: every field present, nothing else.
 */
const RECORD_SCHEMA = obj({
  goal: { type: 'string' },
  claims: {
    type: 'array',
    items: obj({ kind: { type: 'string', enum: [...CLAIM_KINDS] }, text: { type: 'string' }, message_ref: { type: 'string' } }),
  },
});
const RECORD_DESCRIPTION =
  " record — SUHBAT YOZUVI (19-qoida): goal — mijoz nima istayotgani bitta jumlada (bilmasang — bo'sh); claims — mijoz SHU suhbatda yangi aytgan faktlar: goods (tovar), weight (og'irlik), volume (hajm), from (qayerdan), to (qayerga), when (qachon), other (boshqasi) — har biri o'z xabari bilan (message_ref = #n); yozuvdagini takrorlash shart emas; narx yoki pul yozma.";

/**
 * `compose_reply` for a run that offers `ask_owner` (stage 1b P2): its schema has no `needs_owner` and no
 * `owner_question` — a question the MODEL puts to a person is `ask_owner`'s, a case of its own beside the reply, and
 * the reply is judged alone. A question a RULE forces (rail's price, the flight's address) is the code's and is set
 * after the model (run `withRailRule`, `withAviaRule`), exactly as before. It carries the record the run notes
 * (`record`, the same run's rule 19). Derived from the list's own entry, so the two differ in those three fields and
 * nothing else.
 */
const COMPOSE_WITH_ASK: ModelToolSpec = (() => {
  const base = TOOL_SPECS.find((t) => t.name === 'compose_reply')!;
  const schema = base.input_schema as { properties: Record<string, unknown>; required: string[] };
  const kept = Object.fromEntries(Object.entries(schema.properties).filter(([k]) => k !== 'needs_owner' && k !== 'owner_question'));
  const properties = { ...kept, record: RECORD_SCHEMA };
  return {
    ...base,
    description: `${base.description}${RECORD_DESCRIPTION}`,
    input_schema: { ...schema, properties, required: [...schema.required.filter((k) => k in kept), 'record'] },
  };
})();

/** `calc_checklist` in a chat with a read file (stage 2a): the list's own entry and one more field. */
const CHECKLIST_WITH_READINGS: ModelToolSpec = (() => {
  const base = TOOL_SPECS.find((t) => t.name === 'calc_checklist')!;
  const schema = base.input_schema as { properties: Record<string, unknown>; required: string[] };
  return {
    ...base,
    description:
      `${base.description} use_readings — mijoz o'qilgan faylni yozma TASDIQLAGAN bo'lsa true: tovar qatorlarini vosita fayldan o'zi oladi, ` +
      "goods bo'sh qoladi (faqat faylda yo'q tovar bo'lsa yozasan). Tasdiqlanmagan bo'lsa false.",
    input_schema: { ...schema, properties: { ...schema.properties, use_readings: { type: 'boolean' } }, required: [...schema.required, 'use_readings'] },
  };
})();

/**
 * The tools a run offers (SPEC-P2-v2 §2.3): `TOOL_SPECS` — the closed list the leak-11 fence pins — less `calc_price`
 * unless the run quotes VED answers (`calcPricing`), less `open_code` unless «Kod ochish» stands on
 * «So'rab» (`openCode`, stage 1c P6), less `ask_owner` and `avia_address` unless the run may ask a person
 * (`ask`, stage 1b P2 — and then `compose_reply` without the model's own question), with the avia tool telling the run's own days
 * (`aviaDays`, read once per run — stage 1a P7). Every other entry is the list's own object, in its order: with
 * neither, the list a run was offered before 1b, byte for byte.
 */
export function toolSpecsFor(act: {
  calcPricing: boolean;
  aviaDays: AviaDays;
  ask: boolean;
  /** Questions go to colleagues by topic (stage 3a): `ask_owner` names one. */
  topics?: boolean;
  /** «Kod ochish» stands on «So'rab» (stage 1c P6) — read with `ask`: the act's card needs somebody to press it. */
  openCode: boolean;
  /** The three money requests of stage 6 — read with `ask`: each of them is a question somebody has to answer. */
  money?: boolean;
  /** The chat holds a file the AI read (stage 2a): the checklist may take its confirmed rows. Off, the list is as before. */
  readings?: boolean;
  /** Ready texts are on (stage 3b): the address has its own tool. */
  readyTexts?: boolean;
}): ModelToolSpec[] {
  const avia = aviaToolSpec(act.aviaDays);
  const asks = (name: string) => name === ASK_OWNER_TOOL || name === AVIA_ADDRESS_TOOL;
  const offered = (name: string) =>
    (act.calcPricing || name !== CALC_PRICE_TOOL) && (act.ask || !asks(name)) && ((act.ask && act.openCode) || name !== OPEN_CODE_TOOL) &&
    // Behind the inbox's own migration nobody could be given the task: not offered at all.
    ((act.ask && act.topics === true) || name !== HAND_OVER_TOOL) &&
    (act.readyTexts === true || name !== RECEIVING_ADDRESS_TOOL) &&
    ((act.ask && act.money === true) || !MONEY_ASK_TOOLS.includes(name));
  return TOOL_SPECS.filter((t) => offered(t.name)).map((t) =>
    t.name === avia.name
      ? avia
      : act.ask && t.name === 'compose_reply'
        ? COMPOSE_WITH_ASK
        : act.topics && t.name === ASK_OWNER_TOOL
          ? withTopic(t)
          : act.readings && t.name === 'calc_checklist'
            ? CHECKLIST_WITH_READINGS
            : t,
  );
}

/** `ask_owner` with its topic (3a): who the question goes to. The words of what belongs where are the prompt's rule 14. */
function withTopic(spec: ModelToolSpec): ModelToolSpec {
  const schema = spec.input_schema as { properties: Record<string, unknown> };
  return {
    ...spec,
    description: `${spec.description} topic — savol kimga tegishli (14-qoida); ishonching bo'lmasa other.`,
    input_schema: obj({ ...schema.properties, topic: { type: 'string', enum: [...ROUTE_LABELS] } }),
  };
}

/** The customer's own figures — every number they wrote, as values a tool input must match. */
function customerFigures(ctx: AgentContext): number[] {
  return customerSources(ctx.messages.filter((m) => m.direction === 'in').map((m) => ({ text: saidText(m), label: m.ref }))).map(
    (s) => s.value,
  );
}

const close = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** Every input number must be one the customer wrote (money-2's rule for anything that is not a reference). */
function stated(ctx: AgentContext, values: readonly (number | null | undefined)[]): boolean {
  const figures = customerFigures(ctx);
  return values.every((v) => v === null || v === undefined || figures.some((f) => close(f, v)));
}

/**
 * A tool's own text read for its figures — every one of them the tool's word
 * (B3). A money figure of the balance is a BALANCE (K21), in the currency the
 * text writes it in — «+5 000 000 UZS (≈ 380 $)» is so'm and dollars, not two
 * dollar amounts (K16); one whose currency cannot be told vouches for nothing.
 */
function sourcesOf(text: string, label: string, money: boolean): NumberSource[] {
  return extractNumbers(text).map((f): NumberSource => {
    if (f.kind !== 'money') return { value: f.value, kind: f.kind, label, origin: 'tool' };
    if (!money || !f.currency) return { value: f.value, kind: 'customer_money', label, origin: 'tool' };
    return { value: f.value, kind: 'money', label, origin: 'tool', currency: f.currency, role: 'balance' };
  });
}

/** How much of a tool's answer the run stores beside the call — what `own_balance` is compared with at the press. */
export const TOOL_TEXT_STORED = 500;

/** The customer's balance as the tool says it — his codes and no others. The gate asks it AGAIN before it goes alone. */
export async function ownBalanceText(codes: readonly { id: string; clientCode: string }[], locale: 'uz' | 'ru' | 'en' = 'uz'): Promise<string> {
  const entries = await Promise.all(codes.map(async (c) => ({ clientCode: c.clientCode, debt: await debtSummary(c.id) })));
  return balanceMessages(entries, locale).map(htmlToPlain).join('\n');
}

/** The balance as one short word: the stored tool text is clipped, and a debt that moved past the cut would look unmoved. */
export const balanceDigest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * The newest figure of a kind the customer stated (K21) — the checklist's
 * rule, «the newest statement wins»: a customer who wrote «3 kub, 400 kg» and
 * then «kechirasiz, 0.5 kub 60 kg ekan» means the second, and the tool took
 * any reference that existed, so the model could price the first. A stated
 * volume beats one computed from carton sizes, as in the checklist.
 */
export function newestMeasure(ctx: Pick<AgentContext, 'measures'>, kind: MeasureCandidate['kind']): MeasureCandidate | null {
  const of = ctx.measures.filter((m) => m.kind === kind);
  const stated = of.filter((m) => !m.ref.startsWith('d'));
  return (stated.length > 0 ? stated : of).at(-1) ?? null;
}

/**
 * A message that adds a SECOND load rather than correcting the first (fix
 * round): «yana Guanchjoudan 5 kub 800 kg bor, ikkalasiga narx?», «ещё одна
 * партия», «another 2 cbm», «还有一批». Its figures are a load of their own,
 * and the first stays priceable.
 */
const ADDS_A_LOAD =
  /(?<![\p{L}])(?:yana|tag['‘’ʻ]?in|qo['‘’ʻ]?shimcha|ikkinchi\p{L}*|ikkala\p{L}*|ikkisi\p{L}*|boshqa|яна|тағин|қўшимча|иккинчи\p{L}*|иккала\p{L}*|бошқа|ещ[её]|также|друг(?:ой|ая|ую|ие)|втор(?:ой|ая|ую)|оба|обе|another|also|additional|second|both|plus|دیگر|همچنین|دوم)(?![\p{L}])|还有|另外|另一|再来|第二|两批|هر\s+دو/iu;

/** …unless it says it is a correction: «yana» is also «again» — «Yana o'lchadim, kechirasiz, 0.5 kub ekan». */
const CORRECTS =
  /(?<![\p{L}])(?:kechirasiz|uzr|ekan|aslida|to['‘’ʻ]?g['‘’ʻ]?risi|xato|кечирасиз|экан|асли|извините|ошиб\p{L}*|точнее|sorry|actually|correction|mistake|ببخشید|اشتباه)(?![\p{L}])|на\s+самом\s+деле|抱歉|不好意思|其实|更正/iu;

function addsALoad(ctx: AgentContext, m: MeasureCandidate): boolean {
  return addsALoadIn(ctx.messages.find((x) => x.ref === m.messageRef)?.body ?? '');
}

/** Pure: the message adds a load of its own — and does not say it corrects one. */
export function addsALoadIn(body: string): boolean {
  return ADDS_A_LOAD.test(body) && !CORRECTS.test(body);
}

/**
 * Words for the model when a reference it passed is not the customer's newest
 * of its kind; null when every one is. An older reference carrying the SAME
 * figure is no stale one — «40 kg», then «yana 40 kg avia bilan?» states one
 * weight twice, and the price is the same either way.
 *
 * «The newest statement wins» is about a CORRECTION (fix round): a pair
 * taken from one message is one load, and only a later message that is not a
 * second load supersedes it — «Ivudan 3 kub 300 kg», then «yana Guanchjoudan
 * 5 kub 800 kg bor, ikkalasiga narx?» are two loads, and the first was refused
 * as stale. A pair taken from TWO messages is still each its kind's newest, or
 * the weight of one load would be priced with the volume of the other.
 */
function staleRefs(ctx: AgentContext, given: readonly MeasureCandidate[]): string | null {
  const oneLoad = given.length === 1 || given.every((m) => m.messageRef === given[0]!.messageRef);
  for (const m of given) {
    const newest = oneLoad && !m.ref.startsWith('d') ? newestCorrection(ctx, m) : newestMeasure(ctx, m.kind);
    if (newest && newest.ref !== m.ref && !close(newest.value, m.value)) {
      return `${m.ref} eskirgan — mijozning eng oxirgi ${m.kind === 'weight' ? "og'irligi" : 'hajmi'} ${newest.ref} = ${newest.value} ${m.kind === 'weight' ? 'kg' : 'kub'} (${newest.messageRef}). Shu havolani ber.`;
    }
  }
  return null;
}

/** The newest stated figure of `m`'s kind that CORRECTS it — said after it, in a message that adds no load. */
function newestCorrection(ctx: AgentContext, m: MeasureCandidate): MeasureCandidate | null {
  const stated = ctx.measures.filter((x) => x.kind === m.kind && !x.ref.startsWith('d'));
  const after = stated.slice(stated.indexOf(m) + 1).filter((x) => !addsALoad(ctx, x));
  return after.at(-1) ?? null;
}

/**
 * Where the cargo starts, from what the customer wrote (origin.ts
 * `quoteOrigin`): one of our warehouses' cities, China or a place we do not
 * stand in (priced from our warehouses), a western hub, or not said. One set
 * of spellings for this tool, the checklist and the landing's zone.
 */
export function originZone(ctx: AgentContext, ours: ReadonlySet<string>): QuoteOrigin {
  return quoteOrigin(inboundText(ctx), ours);
}

/** Everything the customer wrote in the chat's window — where the places he named are read from. */
function inboundText(ctx: AgentContext): string {
  return ctx.messages.filter((m) => m.direction === 'in').map((m) => saidText(m)).join('\n');
}

/**
 * The places our China warehouses stand in, from the warehouses table — the
 * company's own list of receiving points (his third set «3»: «skladlarimizdan
 * narxi»), never a second one typed here. Active rows only, and only the kinds
 * a customer's cargo is received at (an origin point; a hub like Kashgar, which
 * the seeded «qabul manzillari» fact names too): a closed point, or a customs
 * or distribution yard, is no warehouse a customer can send to.
 */
export async function ourChinaPlaces(): Promise<Set<string>> {
  const rows = await db
    .select({ name: warehouses.name, code: warehouses.code, address: warehouses.address })
    .from(warehouses)
    .where(and(eq(warehouses.country, 'CN'), eq(warehouses.active, true), inArray(warehouses.type, ['origin', 'hub'])));
  return placesOf(rows);
}

export async function runTool(name: string, input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  const { ctx } = env;
  const id = ctx.identity;
  switch (name) {
    case 'cargo_status':
    case 'own_balance': {
      if (!id.clientId) return { ok: false, text: "Bu chat hali mijoz kodiga bog'lanmagan — yuk va balans yo'q.", sources: [] };
      if (!id.cargoAllowed) {
        return { ok: false, text: `Bu chatning raqami mijoz kartasida yo'q — yuk va balansni ${OWNER_WORD}ning o'zi aytadi.`, sources: [] };
      }
      if (name === 'cargo_status') {
        const cargo: { clientCode: string; lots: Awaited<ReturnType<typeof cargoOverview>> }[] = [];
        for (const c of id.codes) cargo.push({ clientCode: c.clientCode, lots: await cargoOverview(c.id) });
        const say = (l: 'uz' | 'ru' | 'en') =>
          cargo.map((c) => cargoMessages({ clientCode: c.clientCode, name: '' }, c.lots, l).map(htmlToPlain).join('\n')).join('\n\n');
        const text = say('uz');
        return {
          ok: true,
          text,
          sources: sourcesOf(text, 'yuk holati', false),
          ...(env.readyTexts
            ? { blocks: [cabinetBlock('cargo_status', name, id.codes.map((c) => c.id), { uz: text, ru: say('ru'), en: say('en') })] }
            : {}),
        };
      }
      const text = await ownBalanceText(id.codes);
      // Stamped with the tool (stage 6 P2): the gate must tell his own balance from every other figure.
      const sources = sourcesOf(text, 'mijozning balansi', true).map((s) => ({ ...s, tool: 'own_balance' }));
      return {
        ok: true,
        text,
        digest: balanceDigest(text),
        sources,
        ...(env.readyTexts
          ? {
              blocks: [
                cabinetBlock('balance', name, id.codes.map((c) => c.id), {
                  uz: text,
                  ru: await ownBalanceText(id.codes, 'ru'),
                  en: await ownBalanceText(id.codes, 'en'),
                }),
              ],
            }
          : {}),
      };
    }
    case 'kb_search': {
      const found = await env.kb(String(input.query ?? ''));
      // The receiving address is `receiving_address`'s to give: read here, it would be typed without the road asked.
      const hits = env.readyTexts ? found.filter((h) => !isReceivingAddressFact(h.answer)) : found;
      if (hits.length === 0 && found.length > 0) {
        return { ok: true, text: `Ombor manzili bilimdan aytilmaydi — ${RECEIVING_ADDRESS_TOOL} vositasini chaqir.`, sources: [] };
      }
      if (hits.length === 0) {
        return {
          ok: true,
          text: env.ask ? "Bilimlarda topilmadi — o'zingdan aytma; kerak bo'lsa ask_owner bilan so'ra." : "Bilimlarda topilmadi — o'zingdan aytma, needs_owner.",
          sources: [],
        };
      }
      const text = hits.map((h) => `${h.ref}: ${h.answer}`).join('\n');
      return {
        ok: true,
        text,
        // A kb fact is never a MONEY source (money-9), and each is read alone (B2).
        sources: hits.flatMap((h) => factSources(h.answer, `bilim ${h.ref}`)),
        allowedPhones: hits.flatMap((h) => h.phones),
        allowedUrls: hits.flatMap((h) => h.urls),
        usedFactIds: hits.map((h) => h.id),
        factTexts: hits.map((h) => h.answer),
        ...(env.readyTexts ? { blocks: hits.filter((h) => statesFact(h)).map((h) => factQuoteBlock({ id: h.id, answer: h.own ?? h.answer })) } : {}),
      };
    }
    case 'cargo_volume': {
      const n = Number(input.count);
      const l = Number(input.length_cm);
      const w = Number(input.width_cm);
      const h = Number(input.height_cm);
      if (![n, l, w, h].every((x) => Number.isFinite(x) && x > 0)) return { ok: false, text: "O'lchovlar to'liq emas.", sources: [] };
      if (!stated(ctx, [n, l, w, h])) {
        return { ok: false, text: "Bu sonlar mijozning \"Suhbat\" qismidagi xabarida yo'q (oldingi suhbatdagi son eskirgan) — o'lchamlarni mijozdan so'ra.", sources: [] };
      }
      const m3 = Math.round(((n * l * w * h) / 1_000_000) * 1000) / 1000;
      const ref = `d${ctx.measures.filter((m) => m.ref.startsWith('d')).length + 1}`;
      const volume: MeasureCandidate = { ref, kind: 'volume', value: m3, messageRef: 'hisob' };
      ctx.measures.push(volume);
      return {
        ok: true,
        text: `${ref} = ${m3} kub (${n} quti × ${l}×${w}×${h} sm)`,
        sources: [{ value: m3, kind: 'measure', label: "mijoz o'lchamlaridan hisoblandi", origin: 'tool' }],
        volume,
      };
    }
    case 'yolkira_estimate':
      return yolkira(input, env);
    case 'avia_estimate':
      return avia(input, env);
    case 'calc_checklist':
      return checklist(input, env);
    case CALC_PRICE_TOOL:
      return calcPrice(env);
    case ASK_OWNER_TOOL:
      return askOwner(input, env);
    case AVIA_ADDRESS_TOOL:
      return aviaAddress(env);
    case OPEN_CODE_TOOL:
      return openCodeAsk(input, env);
    case HAND_OVER_TOOL:
      return handOver(input, env);
    case RECEIVING_ADDRESS_TOOL:
      return receivingAddress(input, env);
    case CONCEDE_TOOL:
      return concede(input, env);
    case PAYMENT_CLAIM_TOOL:
      return paymentClaim(input, env);
    case DEBT_REQUEST_TOOL:
      return debtRequest(input, env);
    default:
      return { ok: false, text: `Noma'lum vosita: ${name}`, sources: [] };
  }
}

/** What `ask_owner` answers the model (stage 1b P2) — the question went; no time and no promise to the customer. */
export const ASK_OWNER_SENT =
  `Savol ${OWNER_WORD}ga yuborildi. Mijozga o'zing «so'rab beraman», vaqt yoki va'da YOZMA — kutish xabarini tizim o'zi yuboradi; ` +
  "javob kelgach mijozga sen yozasan. Javobingda boshqa foydali gap bo'lmasa — reply_needed=false.";
/** …the same question is already open in this chat: one case, one card, one holding line. */
export const ASK_OWNER_ALREADY =
  `Bu savol ${OWNER_WORD}da allaqachon turibdi — qayta so'rama. Mijozga vaqt yoki va'da YOZMA; ` +
  "javobingda boshqa foydali gap bo'lmasa — reply_needed=false.";
/** …and why it did not go, in words the model rewrites from (acts `ask_owner`'s refusals; anything else is `failed`). */
export const ASK_OWNER_REFUSED: Readonly<Record<'question_money' | 'question_empty' | 'question_too_long' | 'taken_over' | 'identity' | 'failed', string>> = {
  question_money: `Savolda narx, summa yoki pul bo'lmasin — ${OWNER_WORD} suhbatni o'zi ko'radi. Savolni puldan holi qayta yoz.`,
  question_empty: "Savol bo'sh — nima so'rashni aniq yoz.",
  question_too_long: `Savol juda uzun — ${CASE_QUESTION_MAX} belgidan qisqa va aniq yoz.`,
  taken_over: "Bu suhbatni hozirgina odam o'z qo'liga oldi — savol kerak emas, qayta so'rama. reply_needed=false.",
  identity: IDENTITY_WORDS,
  failed: "Savol yuborilmadi — mijozga va'da berma, bilmagan narsangni o'ylab topma.",
};

/**
 * `ask_owner` (stage 1b P2): the model's question goes to a person through the act engine — the ONE executor of what the
 * machine DOES (acts `performAct`, registry `ask_owner`: a case keyed by the folded question per chat, so asking twice is
 * one case). Its chat is the run's own (`env.ask`), never the model's; the messages it cites are resolved by the server
 * from the history refs, as a reply's are. Refused in words, never thrown — a question that states money (law 4 binds
 * the case card), an empty or an overlong one: the model rewrites it, or answers without it.
 */
async function askOwner(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  if (!env.ask) return { ok: false, text: `Noma'lum vosita: ${ASK_OWNER_TOOL}`, sources: [] };
  const { ctx, ask } = env;
  const refs = Array.isArray(input.cited_message_refs) ? input.cited_message_refs.map(String) : [];
  const citedMessageIds = refs.map((r) => ctx.history.find((m) => m.ref === r)?.id).filter((x): x is string => typeof x === 'string');
  const { performAct } = await import('./acts');
  const out = await performAct(
    'ask_owner',
    {
      managerUserId: ctx.managerUserId,
      peerId: ctx.peerId,
      clientId: ctx.identity.clientId,
      leadId: ctx.identity.leadId,
      anchorTgMessageId: ask.anchorTgMessageId,
      burstSeenAt: ask.burstSeenAt,
      runId: ask.runId,
    },
    { question: String(input.question ?? ''), citedMessageIds, ...(ask.topics ? { topic: ROUTE_LABELS.find((l) => l === input.topic) } : {}) },
  );
  if (out.ok && out.status === 'done' && typeof out.result.caseId === 'string') {
    const created = out.result.created === true;
    return { ok: true, text: created ? ASK_OWNER_SENT : ASK_OWNER_ALREADY, sources: [], case: { id: out.result.caseId, created } };
  }
  // An executor's own refusal is kept as the act's ERROR (acts `runAct`): «this chat is nobody's proven» is learned there,
  // and the generic «yuborilmadi» would leave the customer without the cabinet link the model is to offer.
  const refusal = out.ok ? 'failed' : out.refusal === 'failed' ? (out.error ?? 'failed') : out.refusal;
  const words = ASK_OWNER_REFUSED[refusal as keyof typeof ASK_OWNER_REFUSED] ?? ASK_OWNER_REFUSED.failed;
  return { ok: false, text: words, sources: [] };
}

/** What the three money requests answer the model — no figure of ours but the price the customer may be told. */
export const CONCEDE_WORDS = {
  asked: `So'rov ${OWNER_WORD}ga yuborildi. Narxni o'zgartirma, "arzon qilamiz" dema — so'rab, javobini yozishingni ayt.`,
  no_quote: "Bu chatda hali aytilgan narx yo'q: avval narx aytilishi kerak. Chegirma va'da qilma.",
  decided: "Bu yuk uchun narx o'zgarmaydi: aytilgan narx kuchda. Buni xushmuomala ayt, chegirma va'da qilma.",
  held: "Bu suhbat hozir odam qarorini kutyapti — narx va chegirma haqida yozma.",
  ref: "Mijozning so'ragan xabarini #n raqami bilan ko'rsat — mijoz so'ramagan bo'lsa bu vositani ishlatma.",
} as const;
export const PAYMENT_CLAIM_WORDS = {
  asked: "Buxgalterga yuborildi. Mijozga ayt: xabaringizni buxgalterga yubordim — tekshirib, javobini shu yerga yozaman. \"Qabul qilindi\" yoki \"tushdi\" DEMA.",
  matched: 'Bu chekni buxgalter allaqachon tekshirgan: to‘lov topilgan. Shuni ayt, summa yozma.',
  rejected: "Bu chekni buxgalter tekshirgan, to'lov topilmagan. Mijozdan boshqa chek yoki to'lov sanasini so'ra.",
} as const;
export const DEBT_REQUEST_WORDS = "So'rov mas'ul odamga yuborildi. Mijozga ayt: so'radim, javobini shu yerga yozaman. Rozilik, muddat yoki summa va'da qilma.";

/** The customer's own line a money request stands on: a request nobody made is not one the model may invent. */
function customerLine(env: ToolEnv, ref: unknown) {
  return env.ctx.messages.find((m) => m.ref === String(ref ?? '').trim() && m.direction === 'in') ?? null;
}
const notOffered = (tool: string): ToolOutcome => ({ ok: false, text: `Noma'lum vosita: ${tool}`, sources: [] });
const askRefused = (refusal: string): ToolOutcome => ({
  ok: false,
  text: ASK_OWNER_REFUSED[refusal as keyof typeof ASK_OWNER_REFUSED] ?? ASK_OWNER_REFUSED.failed,
  sources: [],
});

async function concede(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  if (!env.ask || env.money !== true) return notOffered(CONCEDE_TOOL);
  const line = customerLine(env, input.ask_ref);
  if (!line) return { ok: false, text: CONCEDE_WORDS.ref, sources: [] };
  const { requestConcession } = await import('./concession');
  const out = await requestConcession(env.ctx, env.ask, line.id);
  switch (out.kind) {
    case 'asked':
      return { ok: true, text: CONCEDE_WORDS.asked, sources: [], case: { id: out.caseId, created: out.created } };
    case 'failed':
      return askRefused(out.refusal);
    default:
      return { ok: false, text: CONCEDE_WORDS[out.kind], sources: [] };
  }
}

async function paymentClaim(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  if (!env.ask || env.money !== true) return notOffered(PAYMENT_CLAIM_TOOL);
  const line = customerLine(env, input.claim_ref);
  if (!line) return { ok: false, text: CONCEDE_WORDS.ref, sources: [] };
  const { claimPayment } = await import('../finance/payment-claims');
  const out = await claimPayment(env.ctx, env.ask, line, input.photo_ref ? customerLine(env, input.photo_ref) : null);
  if (out.kind === 'asked') return { ok: true, text: PAYMENT_CLAIM_WORDS.asked, sources: [], case: { id: out.caseId, created: out.created } };
  if (out.kind === 'decided') return { ok: true, text: PAYMENT_CLAIM_WORDS[out.status], sources: [] };
  return out.kind === 'held' ? { ok: false, text: CONCEDE_WORDS.held, sources: [] } : askRefused(out.refusal);
}

async function debtRequest(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  if (!env.ask || env.money !== true) return notOffered(DEBT_REQUEST_TOOL);
  const line = customerLine(env, input.ask_ref);
  if (!line) return { ok: false, text: CONCEDE_WORDS.ref, sources: [] };
  const { requestDebt } = await import('./debt-request');
  const out = await requestDebt(env.ctx, env.ask, line.id);
  if (out.kind === 'asked') return { ok: true, text: DEBT_REQUEST_WORDS, sources: [], case: { id: out.caseId, created: out.created } };
  return out.kind === 'held' ? { ok: false, text: CONCEDE_WORDS.held, sources: [] } : askRefused(out.refusal);
}

/** What `avia_address` answers the model: the question rides the reply's card — nothing of it is the customer's yet. */
export const AVIA_ADDRESS_ASKED =
  `Manzil savoli ${OWNER_WORD}ga yuk bilan birga boradi, javobing uning qarorini kutadi. ` +
  "Mijozga manzil, omborga yuborish, vaqt yoki va'da YOZMA.";

function aviaAddress(env: ToolEnv): ToolOutcome {
  if (!env.ask) return { ok: false, text: `Noma'lum vosita: ${AVIA_ADDRESS_TOOL}`, sources: [] };
  return { ok: true, text: AVIA_ADDRESS_ASKED, sources: [], aviaAddress: true };
}

/** What `open_code` answers the model once a person is asked: nothing is open yet, and nothing of it is the model's to say. */
export const OPEN_CODE_ASKED =
  "So'rov yuborildi. Kod hali OCHILMAGAN: kod ham, manzil ham yozma, «ochildi» dema, vaqt va'da qilma — ikkalasini tizim o'zi yuboradi.";

/** …and when the customer himself is asked: the question is the code's, and so is reading his «Ha». */
export const OPEN_CODE_QUESTION =
  "Tizim mijozdan kod ochishga rozilik so'raydi — savol javobingga o'zi qo'shiladi. Kod hali OCHILMAGAN: o'zing so'rama, kod va manzil yozma, «ochildi» dema.";

/** Why no request went, for the model — what it may still do for the customer. */
export const OPEN_CODE_REFUSED: Readonly<Record<string, string>> = {
  commit: "commit_ref mijozning «Suhbat» qismidagi o'z xabari bo'lsin (#n) — aynan qaror qilgani.",
  city: "Qaysi ombor ekani aniq emas — mijozdan yukini Xitoyning qaysi shahridan jo'natishini so'ra, keyin qayta chaqir.",
  kashgar: KASHGAR_REFUSAL,
  has_client: "Bu mijozning kodi bor — yangi kod kerak emas. Qabul manzilini bilimdan ayt.",
  refused: `${OWNER_WORD} yaqinda kod ochmaslikni aytgan — qayta so'rama va kod va'da qilma.`,
  failed: `Kod so'rovi ketmadi — buni mijozga aytma; kerak bo'lsa ${ASK_OWNER_TOOL}.`,
};

/**
 * `open_code` (stage 1c P6): the model names two of the customer's lines, the code reads them. The decision must be a
 * line of the customer's own in the window the rules read («Suhbat» — an old order is no decision about this cargo).
 * The warehouse is the ONE receiving fact its city names; none or two — the customer is asked, never guessed. Where the
 * flight is spoken of, no address goes with the code: his to write, every time (17 c).
 */
/** What `hand_over` answers once the request went. */
export const HAND_OVER_DONE =
  "Topshirildi. Mijozga «topshirdim», «qo'ng'iroq qilishadi», vaqt yoki va'da YOZMA — tasdiq xabarini tizim o'zi yuboradi. " +
  "Javobingda boshqa foydali gap bo'lmasa — reply_needed=false.";
/** …the same request already stands with a colleague: what he adds is a line on that task. */
export const HAND_OVER_ADDED =
  "Bu iltimos hamkasbda allaqachon turibdi — yangi gapi o'sha topshiriqqa qo'shildi. Mijozga vaqt yoki va'da YOZMA; boshqa foydali gap bo'lmasa — reply_needed=false.";
export const handOverMissing = (parts: readonly string[]) =>
  `Hali topshirilmadi — mijozdan bitta xabarda so'ra: ${parts.join('; ')}. Aytgach qayta chaqir. Xizmat narxini AYTMA.`;
/** Asked instead of the number itself where the card holds one: its digits are never written to the chat. */
export const HAND_OVER_THIS_NUMBER = "shu yozayotgan raqamiga qo'ng'iroq qilaversak bo'ladimi (yoki boshqa raqam bersin)";
export const HAND_OVER_REFUSED: Readonly<Record<string, string>> = {
  kind: 'kind — callback, pickup yoki buying.',
  taken_over: "Bu suhbatni hozirgina odam o'z qo'liga oldi — topshiriq kerak emas. reply_needed=false.",
  complaint: `Mijozning shikoyati ${OWNER_WORD}da ochiq turibdi — hozir hech narsa topshirilmaydi, va'da berma.`,
  not_allowed: `Topshiriq berish yopiq — ${ASK_OWNER_TOOL} bilan so'ra, mijozga va'da berma.`,
  failed: `Topshiriq ketmadi — buni mijozga aytma, va'da berma; kerak bo'lsa ${ASK_OWNER_TOOL}.`,
};

async function handOver(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  if (!env.ask || env.ask.topics !== true) return { ok: false, text: `Noma'lum vosita: ${HAND_OVER_TOOL}`, sources: [] };
  const no = (why: string): ToolOutcome => ({ ok: false, text: HAND_OVER_REFUSED[why] ?? HAND_OVER_REFUSED.failed!, sources: [] });
  const { ctx, ask } = env;
  if (!isHandoverKind(input.kind)) return no('kind');
  const kind = input.kind;
  // His own lines alone: a part «said» by us is nothing the customer asked for.
  const line = (ref: unknown) => ctx.messages.find((m) => m.ref === String(ref ?? '') && m.direction === 'in') ?? null;
  const parts: PartLines = {};
  for (const part of Object.keys(HANDOVER_PARTS) as HandoverPart[]) {
    const m = line(input[part === 'phone' ? 'number_ref' : `${part}_ref`]);
    if (m) parts[part] = { id: m.id, text: saidText(m) };
  }
  const { cardPhoneOf } = await import('./handover');
  const hasCardPhone = (await cardPhoneOf(ctx.identity)) !== null;
  const check = handoverCheck(kind, parts, { phone: hasCardPhone, phoneConfirmed: line(input.number_ok_ref) !== null });
  if (check.missing.length > 0) {
    const words = check.missing.map((m) => (m === HANDOVER_PARTS.phone && hasCardPhone ? HAND_OVER_THIS_NUMBER : m));
    return { ok: false, text: handOverMissing(words), sources: [] };
  }
  const { performAct } = await import('./acts');
  const out = await performAct(
    'hand_over',
    {
      managerUserId: ctx.managerUserId,
      peerId: ctx.peerId,
      clientId: ctx.identity.clientId,
      leadId: ctx.identity.leadId,
      anchorTgMessageId: ask.anchorTgMessageId,
      burstSeenAt: ask.burstSeenAt,
      runId: ask.runId,
    },
    { kind, lines: check.lines, cardPhone: check.cardPhone },
  );
  if (out.ok && out.status === 'done' && typeof out.result.caseId === 'string') {
    const created = out.result.created === true;
    return { ok: true, text: created ? HAND_OVER_DONE : HAND_OVER_ADDED, sources: [], handover: { caseId: out.result.caseId, created } };
  }
  return no(out.ok ? 'failed' : out.refusal === 'failed' ? (out.error ?? 'failed') : out.refusal);
}

async function openCodeAsk(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  if (!env.ask || env.openCode !== true) return { ok: false, text: `Noma'lum vosita: ${OPEN_CODE_TOOL}`, sources: [] };
  const no = (why: string): ToolOutcome => ({ ok: false, text: OPEN_CODE_REFUSED[why] ?? OPEN_CODE_REFUSED.failed!, sources: [] });
  const { ctx, ask } = env;
  const line = (ref: unknown) => ctx.messages.find((m) => m.ref === String(ref ?? '') && m.direction === 'in') ?? null;
  const commit = line(input.commit_ref);
  // The city may stand on the paper he confirmed («ha» under a packing list from Guangzhou): the fact, not two letters.
  const cityLine = line(input.city_ref);
  if (!commit) return no('commit');
  const air = env.flightSpoken?.() === true;
  let factId: string | null = null;
  if (!air) {
    const [{ warehouseFactFor }, { receivingAddressFacts }] = await Promise.all([import('./closing'), import('./kb')]);
    const found = warehouseFactFor(cityLine ? saidText(cityLine) : null, await receivingAddressFacts());
    if (!found.ok) return no(found.why === 'kashgar' ? 'kashgar' : 'city');
    factId = found.fact.id;
  }
  const [{ askToOpenCode }, { saidMeasuresOf }] = await Promise.all([import('./open-code'), import('./code-arrival')]);
  const out = await askToOpenCode(
    {
      managerUserId: ctx.managerUserId,
      peerId: ctx.peerId,
      clientId: ctx.identity.clientId,
      leadId: ctx.identity.leadId,
      anchorTgMessageId: ask.anchorTgMessageId,
      burstSeenAt: ask.burstSeenAt,
      runId: ask.runId,
    },
    { commitMessageId: commit.id, factId, air, locale: env.chatLocale?.() ?? 'uz', measures: saidMeasuresOf(ctx.measures) },
  );
  if (!out.ok) return no(out.refusal);
  if ('ask' in out) return { ok: true, text: OPEN_CODE_QUESTION, sources: [], asksCode: out.ask };
  return { ok: true, text: OPEN_CODE_ASKED, sources: [], case: { id: out.caseId, created: out.created } };
}

/** Refusals of `receiving_address`, in words the model rewrites from. */
export const RECEIVING_ADDRESS_REFUSED = {
  air: `Bu yuk avia bilan — manzilni AYTMA: uni mijozga ${OWNER_WORD}ning o'zi beradi.`,
  city: "Qaysi ombor ekani aniq emas — mijozdan yukini Xitoyning qaysi shahridan jo'natishini so'ra, keyin qayta chaqir.",
  ask: "Mijoz avto yoki avia ekanini hali aytmagan — manzil hali berilmadi, uni YOZMA. Avval shu savolni ber.",
} as const;

/**
 * `receiving_address` (stage 3b): the address goes out only once the customer said which road his cargo takes — an avia
 * box sent to the truck's warehouse is the mistake this tool exists for. The road is a stored fact (road.ts), the
 * warehouse is the ONE fact his city names (as in `open_code`), and the text is the fact's, copied.
 */
async function receivingAddress(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  if (env.readyTexts !== true || !env.road) return { ok: false, text: `Noma'lum vosita: ${RECEIVING_ADDRESS_TOOL}`, sources: [] };
  const road = await env.road();
  // The flight outranks: his to give (17 c). A chat where it was spoken of and nobody has asked is the flight's too —
  // but not once we asked: our own «avto yoki avia?» names the flight, and the row answers from there on (a customer's
  // later word about it unsettles the row, road.ts).
  if (road.road === 'air' || (road.status === 'unknown' && env.flightSpoken?.() === true)) {
    return { ok: false, text: RECEIVING_ADDRESS_REFUSED.air, sources: [], ...(env.ask ? { aviaAddress: true as const } : {}) };
  }
  const line = env.ctx.messages.find((m) => m.ref === String(input.city_ref ?? '') && m.direction === 'in') ?? null;
  const [{ warehouseFactFor }, { receivingAddressFacts, toKbHit }] = await Promise.all([import('./closing'), import('./kb')]);
  const facts = await receivingAddressFacts();
  const found = warehouseFactFor(line ? saidText(line) : null, facts);
  if (!found.ok) return { ok: false, text: found.why === 'kashgar' ? KASHGAR_REFUSAL : RECEIVING_ADDRESS_REFUSED.city, sources: [] };
  if (road.status !== 'confirmed') return { ok: true, text: RECEIVING_ADDRESS_REFUSED.ask, sources: [], blocks: [roadQuestionBlock()] };
  const hit = toKbHit(found.fact);
  return {
    ok: true,
    text: `Qabul manzili: ${found.fact.answer}`,
    sources: factSources(found.fact.answer, 'qabul manzili'),
    allowedPhones: hit.phones,
    allowedUrls: hit.urls,
    usedFactIds: [found.fact.id],
    factTexts: [found.fact.answer],
    blocks: [addressBlock(found.fact)],
  };
}

/** A fact whose words must be copied: it holds a figure, a phone or a link. Plain advice stays the model's to say. */
const statesFact = (h: Pick<KbHit, 'answer' | 'phones' | 'urls'>): boolean => h.phones.length > 0 || h.urls.length > 0 || /\p{Nd}/u.test(h.answer);

/**
 * `calc_price` (§2.3): the client price of this chat's answered VED jobs, computed by CODE (calc-price, law 4) — never
 * offered to a run that does not quote them, and refused there if the model names it anyway. The text carries the
 * CLIENT total only; a refusal carries no digit and is no money.
 */
async function calcPrice(env: ToolEnv): Promise<ToolOutcome> {
  if (!env.calcPricing) return { ok: false, text: `Noma'lum vosita: ${CALC_PRICE_TOOL}`, sources: [] };
  const { CALC_PRICE_REFUSAL_WORDS, calcPriceFor } = await import('./calc-price');
  const r = await calcPriceFor({
    managerUserId: env.ctx.managerUserId,
    peerId: env.ctx.peerId,
    ...(env.calcRequestId ? { requestId: env.calcRequestId } : {}),
  });
  if (!r.ok) return { ok: false, text: `VED narxini aytib bo'lmaydi: ${CALC_PRICE_REFUSAL_WORDS[r.reason]}. Narx AYTMA.`, sources: [] };
  const words: Record<string, string> = { yolkira: "yo'lkira", rastamojka: 'rastamojka', podklyuch: 'podklyuch' };
  // Each job named by its goods (fix pass 1, finding 2): a chat that holds two answered jobs gets two figures, and the
  // model must tell the customer which cargo each is for — never one job's figure for the other's cargo.
  const lines = r.prices.map((p, i) => `${words[p.section] ?? p.section}${r.goods[i] ? ` (${r.goods[i]})` : ''}: ${p.total} $`);
  return {
    ok: true,
    text:
      // Neutral (fix pass 4): «ustama bilan» was false with the markup empty, and the markup is no word for the customer.
      `VED javobi asosida — ${lines.join('; ')}. Mijozga shu narxni ayt (umumiy narx), boshqa raqam qo'shma.` +
      (r.prices.length > 1 ? " Har bir narx qaysi yuk uchunligini aniq ayt — bir yukning narxini boshqasiga aytma." : '') +
      (r.fromOurWarehouse ? ` Narx Xitoydagi omborimizdan: ikkala jumla ham bo'lsin — ${warehouseSentencesText()}.` : '') +
      // A job whose destination was taken, not said (his «T a»): the VED priced it to Tashkent, and the customer is told
      // so — never the Tashkent figure as his own city's (review F2; the gate's `destination_unsaid` holds a reply without).
      (r.destinationTaken ? ` ${CALC_DESTINATION_TAKEN_WORDS}` : ''),
    // His card's numbers line names the rule the figure was made on (his §00 words): «ustamasiz» when nothing was added.
    sources: r.prices.map((p) => ({
      value: p.total,
      kind: 'money',
      label: p.rule === 'none' ? 'VED narxi (ustamasiz)' : 'VED narxi (ustama bilan)',
      origin: 'tool',
      currency: 'USD',
      role: 'total',
      tool: CALC_PRICE_TOOL,
    })),
    calcPrices: r.prices,
    calcCardLine: r.cardLine,
    fromOurWarehouse: r.fromOurWarehouse,
  };
}

/**
 * His Q7 ⭐ — the size guards and the $50 floor — live with the one arithmetic now (estimate.ts, spec §1.3);
 * re-exported for the readers that always found them here.
 */
export { YOLKIRA_GUARDS };

/**
 * Cargo below BOTH halves of the truck's minimum (his «eng kamida 1 kub yoki
 * 100 kg»). Both figures must be KNOWN: a missing one is a question the
 * checklist asks, never a reason to refuse. One rule for the website figure,
 * the hisoblatish checklist and the ✅'s action check — «qabul qilmasin» is
 * about not taking the cargo, whichever door it would come through.
 */
export function belowTruckMinimumFacts(facts: Pick<CalcFacts, 'weightKg' | 'volumeM3'>): boolean {
  const kg = Number(facts.weightKg);
  const m3 = Number(facts.volumeM3);
  return kg > 0 && m3 > 0 && m3 < AGENT_LIMITS.minShipment.m3 && kg < AGENT_LIMITS.minShipment.kg;
}

/** The truck sections — a rastamojka-only job can be avia cargo and is not bound by it. */
export const TRUCK_SECTIONS: readonly CalcSection[] = ['yolkira', 'podklyuch'];

/** Below the truck's minimum: no figure — the minimum itself, as the reply's only numbers. */
function belowTruckMinimum(): ToolOutcome {
  const { m3, kg } = AGENT_LIMITS.minShipment;
  return {
    ok: true,
    text:
      `below_minimum: kompaniya mashina bilan eng kamida ${m3} kub yoki ${kg} kg yuk tashiydi — bu yuk ikkalasidan ham kam. ` +
      `Narx AYTMA. Mijozga uning tilida, xushmuomala qilib, eng kamida ${m3} kub yoki ${kg} kg dan qabul qilishimizni ayt.`,
    sources: [
      { value: m3, kind: 'measure', label: `avto minimal yuk (${m3} kub)`, origin: 'tool' },
      { value: kg, kind: 'measure', label: `avto minimal yuk (${kg} kg)`, origin: 'tool' },
    ],
  };
}

/**
 * His seller already gave this customer a price (stage 3a P4): the table's figure beside it would be the company naming
 * two prices in one week. Asked before anything is measured, so no figure enters the run at all.
 */
export const SELLER_PRICED = "Bu mijozga menejeri narx bergan — jadval narxini AYTMA; savolni ask_owner bilan yubor.";

const sellerPriced = (env: ToolEnv): ToolOutcome | null => (env.ask?.colleague?.priced ? { ok: false, text: SELLER_PRICED, sources: [] } : null);

async function yolkira(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  const his = sellerPriced(env);
  if (his) return his;
  const { ctx } = env;
  const refuse = (why: string): ToolOutcome => ({
    ok: false,
    text: `Yo'lkira narxini aytib bo'lmaydi (${why}) — bu yukni hisoblatishga yuborish kerak (calc_checklist, section yolkira).`,
    sources: [],
  });
  const find = (ref: unknown, kind: MeasureCandidate['kind']) =>
    ctx.measures.find((m) => m.ref === String(ref ?? '').trim() && m.kind === kind) ?? null;
  const weight = find(input.weight_ref, 'weight');
  const volume = find(input.volume_ref, 'volume');
  if (!volume) return refuse("hajm havolasi yo'q");
  if (!weight) return refuse("og'irlik havolasi yo'q");
  // Only the customer's NEWEST figures (K21) — a corrected load is priced as corrected, never as first said.
  const stale = staleRefs(ctx, [weight, volume]);
  if (stale) return { ok: false, text: stale, sources: [] };
  const kg = weight.value;
  const m3 = volume.value;
  // The company's floor comes before every other question: below BOTH halves
  // nothing is accepted, whichever road it would take (his 2026-10-24).
  if (belowTruckMinimumFacts({ weightKg: kg, volumeM3: m3 })) return belowTruckMinimum();
  // Kashgar receives no cargo for now (J24): no price and no job — never the western refusal's «send it to the VED».
  if (namesKashgar(inboundText(ctx))) return { ok: false, text: KASHGAR_REFUSAL, sources: [] };
  const origin = originZone(ctx, await env.chinaPlaces());
  // Horgos has a column of its own (it reads Kashgar's), so cargo standing there is priced (stage 4 P1); Urumchi, a mix
  // of places and Horgos as the border on the way are not.
  const west = pricedWesternZone(inboundText(ctx));
  if (origin === 'western' && west === null) return refuse("Qashqar/Urumchi/Xorgos yo'nalishi saytda narxlanmagan");
  const zone: TruckZone = west ?? TRUCK_ZONE;
  if (origin === 'unknown') return refuse("qayerdan jo'natilishi aytilmagan — so'ra");
  // China, or a Chinese place we do not stand in, is priced on the same column FROM our warehouses.
  const fromOurWarehouse = origin === 'our_warehouse';
  // ONE arithmetic for the quote and for the re-price at every send (estimate.ts, spec §1.3): the website's
  // figure cross-checked against his table while the website's table is valid, his table after it (§1.6).
  const priced = truckEstimate({ kg, m3, day: env.day, bands: await tariffFor(env.day), zone });
  if (!priced.ok) {
    if (priced.reason === 'size') return refuse('juda kichik yoki juda katta yuk');
    if (priced.reason === 'min_total') return refuse('$50 dan kichik');
    if (priced.reason === 'tariff_mismatch') return { ...refuse('sayt va /admin/tarif farq qiladi'), tariffMismatch: true };
    return refuse(priced.detail ?? priced.reason);
  }
  const e = priced.figure;
  const site = e.source === 'site';
  const text =
    `Taxminiy yo'lkira (${site ? 'sayt kalkulyatori' : west ? '/admin/tarif, Xorgos ustuni' : '/admin/tarif, Xitoy ustuni'}): ${e.total} $ — ${e.unit === 'kg' ? `${e.rate} $/kg` : `${e.rate} $/kub`}, ` +
    `zichlik ${e.densityKgM3 ?? '—'} kg/kub, ${m3} kub, ${kg} kg; ${west ? 'Xorgosdan ' : ''}Toshkentgacha; ` +
    (e.days ? `muddat ${e.days[0]}-${e.days[1]} kun (va'da emas). ` : `muddat ma'lum emas — kun AYTMA. `) +
    `Boj va QQS bu narxga KIRMAYDI. Narxni aytsang, shu jumlada yukning kubi va kg ini ham, «Toshkentgacha»ni ham ayt.` +
    (west ? ` Bu narx yuk XORGOSDA turgani uchun: «Xorgosdan» deb ayt; Ivu yoki Guanchjou omborining manzilini BERMA, manzil so'ralsa faqat Xorgos omboriniki.` : '') +
    (fromOurWarehouse
      ? ` Mijoz faqat Xitoyni yoki omborimiz yo'q joyni aytdi — bu narx Xitoydagi OMBORIMIZDAN. Narxni aytsang, mijoz tilida ` +
        `ikkala jumla ham bo'lsin — har tilda aynan shu: ${warehouseSentencesText()}.`
      : '');
  return {
    ok: true,
    text,
    estimate: true,
    ...(fromOurWarehouse ? { fromOurWarehouse: true } : {}),
    priced: { tool: 'yolkira_estimate', kg, m3, zone, day: env.day, total: e.total, rate: e.rate, unit: e.unit },
    ...(env.readyTexts
      ? {
          blocks: [
            priceTruckBlock({
              kg, m3, total: e.total, rate: e.rate, unit: e.unit === 'kg' ? 'kg' : 'm3',
              days: e.days ? [e.days[0]!, e.days[1]!] : null, fromOurWarehouse: Boolean(fromOurWarehouse), west: west !== null, day: env.day, zone,
            }),
          ],
        }
      : {}),
    // Each source names this tool (spec §1.1): the auto layer asks which tool vouched for a money line.
    sources: [
      // Dollars, and which is the load's price and which the price of one unit (K16, K21).
      {
        value: e.total,
        kind: 'money',
        label: site ? "yo'lkira (sayt kalkulyatori)" : "yo'lkira (/admin/tarif)",
        origin: 'tool',
        tool: 'yolkira_estimate',
        currency: 'USD',
        role: 'total',
      },
      { value: e.rate, kind: 'money', label: site ? "yo'lkira tarifi (sayt)" : "yo'lkira tarifi (/admin/tarif)", origin: 'tool', tool: 'yolkira_estimate', currency: 'USD', role: 'rate' },
      // The truck's days — the website's while its table is valid, the company's rule after it (§1.6) — never a
      // flight's figure.
      ...(e.days ?? []).map((value) => ({
        value,
        kind: 'duration' as const,
        label: site ? 'sayt muddati' : 'avto muddati',
        origin: 'tool' as const,
        tool: 'yolkira_estimate',
        mode: 'road' as const,
      })),
      { value: m3, kind: 'measure', label: `mijoz ${volume.messageRef}`, origin: 'tool', tool: 'yolkira_estimate' },
      { value: kg, kind: 'measure', label: `mijoz ${weight.messageRef}`, origin: 'tool', tool: 'yolkira_estimate' },
      ...(e.densityKgM3
        ? [{ value: e.densityKgM3, kind: 'measure' as const, label: 'zichlik (hisob)', origin: 'tool' as const, tool: 'yolkira_estimate' }]
        : []),
    ],
  };
}

/**
 * Avia (his 2026-10-24: «Avia hozir kg uchun 17$ dan», «avia uchun 1kg
 * minimum»; the days his 2 b of 2026-11-20, «3-5 kun» — his setting
 * `agent_avia_days`, with no «reys bo‘lsa» clause): the customer's own
 * kilos, by REFERENCE, times the rate on /suhbatlar/ai. The rate is a money
 * source, the total is one, the days are duration sources — and an estimate,
 * so G11 asks for «taxminan» and «boj, QQS alohida» exactly as on the truck.
 * No rate set = avia is not quoted: refused, and the model asks him.
 *
 * His third set, «1b / 2b» (2026-10-24): NO upper weight bound, and the price
 * is the ACTUAL kilos × the rate — a volume the chat stated never enters it.
 * The review's volumetric refusal (the website's air calculator bills
 * max(kg, m³ × 200)) is gone with that answer.
 *
 * His fourth set «2»: the flight's ADDRESS is his. The quote carries no
 * warehouse condition (K32's, withdrawn) and names no address; `air` makes the
 * run put the question to him with the cargo (`withAviaRule`), and the policy
 * refuses an avia reply that states a China address (`avia_address`).
 */
async function avia(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  const his = sellerPriced(env);
  if (his) return his;
  const { ctx } = env;
  const rate = env.aviaUsdPerKg;
  if (rate === null || !(rate > 0)) {
    return {
      ok: false,
      text: env.ask
        ? `Avia narxi hozir belgilanmagan — narx AYTMA: ask_owner bilan ${OWNER_WORD}dan avia narxini so'ra.`
        : `Avia narxi hozir belgilanmagan — narx AYTMA: needs_owner=true, owner_question'da ${OWNER_WORD}dan avia narxini so'ra.`,
      sources: [],
    };
  }
  const weight = ctx.measures.find((m) => m.ref === String(input.weight_ref ?? '').trim() && m.kind === 'weight') ?? null;
  if (!weight) return { ok: false, text: "Og'irlik havolasi yo'q — mijozdan yukning og'irligini (kg) so'ra.", sources: [] };
  // The customer's newest kilos only (K21), as on the truck.
  const stale = staleRefs(ctx, [weight]);
  if (stale) return { ok: false, text: stale, sources: [] };
  const kg = weight.value;
  const { minKg } = AGENT_LIMITS.avia;
  const { min: daysMin, max: daysMax } = env.aviaDays;
  // ONE arithmetic for the quote and the re-price at every send (estimate.ts, spec §1.3).
  const priced = aviaEstimate({ kg, rate });
  if (!priced.ok) {
    return {
      ok: true,
      text: `below_minimum: avia eng kamida ${minKg} kg dan qabul qilinadi. Narx AYTMA — mijozga uning tilida shuni ayt.`,
      sources: [{ value: minKg, kind: 'measure', label: `avia minimal yuk (${minKg} kg)`, origin: 'tool' }],
    };
  }
  const total = priced.total;
  // His fourth set «2» («yukini infosini menga bersang men adres beraman
  // telegramda sorasin») replaces K32's condition for the flight: the flight's
  // address is his to give, so no warehouse sentence is said and no address is
  // given — the run asks HIM, with the cargo (`air`). He said nothing about
  // where avia cargo is received, so nothing here claims it (review D7).
  // His price act armed (spec §1.2): the PRICE may go by itself, the address stays his — the model quotes the
  // price alone and asks him only when the address is asked. Off, the words are today's, byte for byte.
  const origin = namedOrigin(inboundText(ctx))?.place ?? null;
  const ask = `owner_question="Avia: <tovar>, ${kg} kg, <qayerdan> — manzilni bering" — tovar va qayerdanni mijoz xabaridan yoz.`;
  // A run that may ask a person (stage 1b P2): a flight quoted with his price act off is asked about by the RULE (run
  // `withAviaRule` — the code asks him with the cargo); armed, the quote alone asks nothing, and the model raises the
  // question when the customer does (`avia_address`). Never `ask_owner`, never «so'rab beraman»; without `ask`, today's words.
  const asked = env.ask
    ? env.priceArmed
      ? `${AVIA_ADDRESS_TOOL} vositasini chaqir (ask_owner kerak emas).`
      : `manzil savolini tizim o'zi ${OWNER_WORD}ga beradi — ask_owner kerak emas.`
    : null;
  return {
    ok: true,
    text:
      `Taxminiy avia yo'lkira: ${total} $ (${kg} kg × ${rate} $/kg). Yetib borishi taxminan ${daysMin}-${daysMax} kun ` +
      `— va'da emas. Boj va QQS bu narxga KIRMAYDI. ` +
      (env.priceArmed
        ? `Faqat narxni ayt: avia manzilini AYTMA, bilimdagi ombor manzilini ham, omborga yuborishni ham aytma — manzilni ${OWNER_WORD} beradi. ` +
          (asked ? `Mijoz manzilni yoki qayerga yuborishni so'rasa — ${asked}` : `Mijoz manzilni yoki qayerga yuborishni so'rasa — needs_owner=true, ${ask}`)
        : `Avia uchun manzilni AI aytmaydi — avia manzilini AYTMA, bilimdagi ombor manzilini ham: manzilni ${OWNER_WORD} beradi. ` +
          (asked ?? `needs_owner=true, ${ask}`)),
    estimate: true,
    air: { kg, origin },
    ...(env.readyTexts ? { blocks: [priceAviaBlock({ kg, total, rate, days: [daysMin, daysMax], day: env.day })] } : {}),
    priced: { tool: 'avia_estimate', kg, m3: null, zone: null, day: env.day, total, rate: priced.rate, unit: 'kg' },
    // Each source names this tool (spec §1.1), as the truck's do.
    sources: [
      { value: total, kind: 'money', label: 'avia (tarif × kg)', origin: 'tool', tool: 'avia_estimate', currency: 'USD', role: 'total' },
      { value: rate, kind: 'money', label: AVIA_RATE_LABEL, origin: 'tool', tool: 'avia_estimate', currency: 'USD', role: 'rate' },
      { value: daysMin, kind: 'duration', label: AVIA_DAYS_LABEL, origin: 'tool', tool: 'avia_estimate', mode: 'air' },
      { value: daysMax, kind: 'duration', label: AVIA_DAYS_LABEL, origin: 'tool', tool: 'avia_estimate', mode: 'air' },
      { value: kg, kind: 'measure', label: `mijoz ${weight.messageRef}`, origin: 'tool', tool: 'avia_estimate' },
    ],
  };
}

const positiveOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** A word the customer labels a weight BRUTTO with. */
const GROSS_WORD = /(?<![\p{L}])(?:brutto|брутто|gross|g\.\s?w\.?|gw)(?![\p{L}])|毛重/iu;

/**
 * Did the customer write this figure on a line he labelled BRUTTO? The model's word that a line weight is gross is not
 * taken on trust: a netto passed as `gross_kg` would become the truck's weight. The figure must stand, in one of his
 * own lines, beside a brutto word.
 */
export function grossStated(ctx: Pick<AgentContext, 'messages'>, kg: number): boolean {
  for (const m of ctx.messages) {
    if (m.direction !== 'in' || !m.body) continue;
    for (const line of m.body.split('\n')) {
      if (!GROSS_WORD.test(line)) continue;
      if (customerSources([{ text: line, label: m.ref }]).some((s) => close(s.value, kg))) return true;
    }
  }
  return false;
}

/** Σ of the lines' brutto — all or nothing, half-up to the gram. */
export function linesGrossKg(lines: readonly (number | null)[]): number | null {
  if (lines.length === 0 || lines.some((v) => v === null)) return null;
  const sum = (lines as number[]).reduce((a, b) => a + b, 0);
  return Math.round(Number(sum.toPrecision(15)) * 1000) / 1000;
}

/** The checklist's evidence field, present only with words to show. */
function evidenceField(evidence: string | null): { toCityEvidence?: string } {
  return evidence ? { toCityEvidence: evidence } : {};
}

async function checklist(input: Record<string, unknown>, env: ToolEnv): Promise<ToolOutcome> {
  const { ctx } = env;
  const section = String(input.section ?? '') as CalcSection | '';
  if (section === '') {
    return {
      ok: true,
      text: "Mijoz faqat yo'lkirani so'rayaptimi yoki bojxona bilan (rastamojka / podklyuch)? Bo'limni o'zing tanlama — so'ra.",
      sources: [],
    };
  }
  const inbound = ctx.messages.filter((m) => m.direction === 'in' && saidText(m));
  // The newest statement of each total wins: a customer who corrects «5 kub»
  // to «6 kub» means six.
  const facts: CalcFacts = { fromCity: null, toCity: null, weightKg: null, volumeM3: null, goods: [] };
  for (const m of inbound) {
    const f = parseManualFacts(saidText(m));
    if (f.fromCity) facts.fromCity = f.fromCity;
    if (Number(f.weightKg) > 0) facts.weightKg = Number(f.weightKg);
    if (Number(f.volumeM3) > 0) facts.volumeM3 = Number(f.volumeM3);
  }
  // Where the job goes (his «T a»; the lead's ruling on the three checks): the city the MODEL names, taken only when
  // the words it quotes are the customer's — in THIS job's lines (`thisJobLines`) — and hold the city
  // (calc-destination `jobDestination`); never the staff intake's route reader, whose far end landed «kelishi»,
  // «jo'natish», «yuborish». A truck job with none verified takes Tashkent, said to the VED in words; a customs-only
  // job prices no road and takes nothing.
  const truck = TRUCK_SECTIONS.includes(section);
  const dest = jobDestination(
    { toCity: typeof input.to_city === 'string' ? input.to_city : '', words: typeof input.to_city_words === 'string' ? input.to_city_words : '' },
    thisJobLines(ctx.messages, ctx.openCalcs),
    truck,
  );
  facts.toCity = dest.toCity;
  const toCityAssumed = dest.assumed;
  const toCityEvidence = dest.evidence;
  // Said back to the model: a city it misquoted it may quote again; a place outside Uzbekistan is asked, never taken
  // for Tashkent (the gate's `foreign_destination` holds a price there already).
  const destinationWords =
    (dest.refused ? ` (to_city olinmadi: ${DESTINATION_REFUSED_WORDS[dest.refused]} — mijoz aytgan bo'lsa, uning so'zlarini xabaridan so'zma-so'z ko'chirib qayta chaqir; aytmagan bo'lsa bo'sh qoldir.)` : '') +
    (dest.foreign && truck ? ` Mijoz aytgan «${dest.foreign}» O'zbekistondan tashqarida — hisoblatish Toshkent deb olinmaydi: manzilni mijozdan aniqlab so'ra.` : '');
  const dims = ctx.measures.filter((m) => m.ref.startsWith('d'));
  if (!(Number(facts.volumeM3) > 0) && dims.length > 0) facts.volumeM3 = dims[dims.length - 1]!.value;
  // The place the customer NAMED, when the route parser found none — so the
  // landing can choose a podklyuch zone the way the bot's buttons do
  // (`zoneForOrigin`); a bare «Xitoy» names no zone of its own.
  const origin = originZone(ctx, await env.chinaPlaces());
  if (!facts.fromCity) facts.fromCity = namedOrigin(inbound.map((m) => saidText(m)).join('\n'))?.place ?? null;
  if (!facts.fromCity && (origin === 'warehouse' || origin === 'our_warehouse')) facts.fromCity = 'Xitoy';
  // A truck job that starts at none of our warehouses is priced FROM them (his
  // third set «3»): the landing takes the China column and tells the VED the
  // factory leg is extra.
  const fromOurWarehouse = TRUCK_SECTIONS.includes(section) && origin === 'our_warehouse';
  // The company does not carry it by truck — so it is not collected for the
  // VED either: «hisoblatishga yubordim» would be accepting the cargo.
  if (TRUCK_SECTIONS.includes(section) && belowTruckMinimumFacts(facts)) {
    return { ...belowTruckMinimum(), checklist: { section, facts, complete: false, fromOurWarehouse, toCityAssumed, ...evidenceField(toCityEvidence) } };
  }
  // …and neither does a truck job from Kashgar (J24), answered the way the minimum is: never complete, so no job lands.
  if (TRUCK_SECTIONS.includes(section) && (namesKashgar(inbound.map((m) => saidText(m)).join('\n')) || namesKashgar(facts.fromCity))) {
    return { ok: true, text: KASHGAR_REFUSAL, sources: [], checklist: { section, facts, complete: false, fromOurWarehouse, toCityAssumed, ...evidenceField(toCityEvidence) } };
  }
  const goodsIn = Array.isArray(input.goods) ? (input.goods as Record<string, unknown>[]) : [];
  const goods: CalcGoodsFact[] = [];
  // The confirmed file's rows (stage 2a), by code from what was stored — never retyped by the model, so no figure of
  // theirs is asked a source. Only after the customer's typed «ha».
  let fromFile = false;
  if (input.use_readings === true) {
    const papers = papersIn(ctx, 'confirmed');
    if (papers.length === 0) {
      return { ok: false, text: "Mijoz o'qilgan faylni hali yozma tasdiqlamagan (yoki tasdiqlangan fayl yo'q) — fayldagi qatorlar ishga yozilmaydi. Tasdiqlashini so'ra yoki ma'lumotni yozib yuborishini so'ra.", sources: [] };
    }
    goods.push(...goodsOf(papers));
    fromFile = goods.length > 0;
  }
  const lineGross: (number | null)[] = [];
  for (const g of goodsIn) {
    const name = String(g.name ?? '').trim();
    if (!name) continue;
    const quantity = g.quantity === null || g.quantity === undefined ? null : Number(g.quantity);
    const weightKg = g.weight_kg === null || g.weight_kg === undefined ? null : Number(g.weight_kg);
    const volumeM3 = positiveOrNull(g.volume_m3);
    const grossKg = positiveOrNull(g.gross_kg);
    if (!stated(ctx, [quantity, weightKg, volumeM3, grossKg])) {
      return { ok: false, text: `«${name}» qatoridagi son mijozning "Suhbat" qismidagi xabarida yo'q (oldingi suhbatdagi son eskirgan) — so'ra, o'zingdan qo'yma.`, sources: [] };
    }
    const line = checklistLine(name, quantity, weightKg, g.unit);
    goods.push(volumeM3 !== null ? { ...line, volumeM3 } : line);
    lineGross.push(grossKg !== null && grossStated(ctx, grossKg) ? grossKg : null);
  }
  facts.goods = goods;
  if (fromFile) lineGross.length = 0;
  // The brutto the lines give, when no total was typed (2026-12-14): a line's kilos are NETTO and never summed
  // (line-totals.ts), but a figure the customer himself labelled brutto on that line IS the line's share of the truck's
  // weight — so ALL lines carrying one sum to the shipment's brutto. All or nothing: one line without makes a smaller
  // number wearing the shipment's name. The cube needs no step here: `factsVolumeM3` already sums the lines' m³.
  const grossFromLines = facts.weightKg === null ? linesGrossKg(lineGross) : null;
  if (grossFromLines !== null) facts.weightKg = grossFromLines;
  // The lines' sums face the truck's minimum exactly as typed totals did above.
  if (TRUCK_SECTIONS.includes(section) && belowTruckMinimumFacts({ weightKg: facts.weightKg, volumeM3: factsVolumeM3(facts) })) {
    return { ...belowTruckMinimum(), checklist: { section, facts, complete: false, fromOurWarehouse, toCityAssumed, ...evidenceField(toCityEvidence) } };
  }
  // No certificate question (his 9): the company obtains it itself.
  // His calculation act armed (SPEC-P2-v2 §1.6): each line coded as the landing's INSERT codes it — memory, then the
  // exact-key book, never the model (`codeRows`) — and the book's law asked of it, so the figure a law pins (litr,
  // juft, m², sm³) is asked of the CUSTOMER before the job goes. Off: the call is today's, byte for byte.
  const laws = env.calcArmed ? await armedLaws(goods) : null;
  const missing = laws
    ? missingFields(section, laws.facts(facts), laws.map).flatMap((f) => (f === 'lineNeed' ? lineNeedWords(section, laws.facts(facts), laws.map) : [FIELD_LABEL[f]]))
    : missingFields(section, facts, new Map()).map((f) => FIELD_LABEL[f]);
  const complete = missing.length === 0;
  // The place the customer did NOT say is the VED's to read, never the model's to say (his «T a»): the facts the model
  // reads carry no destination, and the sentence tells it neither to name one nor to ask.
  const shown = toCityAssumed ? { ...facts, toCity: null } : facts;
  const assumedWords = toCityAssumed ? ` ${ASSUMED_DESTINATION_TOOL_WORDS}` : '';
  // The gaps as «•» lines, never «1) … 2) …» (incident 2026-10-29): the model copies the shape it is handed,
  // and a list's own numbers read as figures nobody vouched for.
  const text = complete
    ? `To'liq. ${section}: ${JSON.stringify(shown)}. Endi actions ichida calc_submit taklif qil va mijozga «hisoblatishga yubordim, javob kelishi bilan aytaman» de.` +
      (fromOurWarehouse ? " Yuk omborimiz yo'q joydan: narx Xitoydagi omborimizdan hisoblanadi, zavoddan omborgacha olib kelish alohida — VEDga shunday yoziladi." : '') +
      assumedWords +
      destinationWords
    : `Yetishmaydi (hammasini BITTA xabarda, "•" bilan ro'yxat qilib so'ra — raqamlama; savol belgisi faqat oxirida):\n${missing.map((m) => `• ${m}`).join('\n')}` +
      (assumedWords ? `\n${assumedWords.trim()}` : '') +
      (destinationWords ? `\n${destinationWords.trim()}` : '');
  return {
    ok: true,
    text,
    sources: [],
    checklist: { section, facts, complete, fromOurWarehouse, toCityAssumed, ...evidenceField(toCityEvidence), ...(fromFile ? { fromFile } : {}) },
  };
}

/**
 * One checklist goods line (SPEC-P2-v2 §1.6): the figure read in the unit the model said it is in, routed by the
 * door's own rule (`normalizeRowUnit`) into its column — m²/juft/litr/sm³ into the measure pair, kg into the line's
 * weight, a carton count out of the count (said in the note, as the door says it). A line with no unit, or in pieces,
 * is today's `{name, quantity, weightKg}` exactly.
 */
export function checklistLine(name: string, quantity: number | null, weightKg: number | null, unit: unknown): CalcGoodsFact {
  const word = typeof unit === 'string' && (CHECKLIST_UNITS as readonly string[]).includes(unit) ? unit : null;
  if (word === null || word === 'dona' || quantity === null) return { name, quantity, weightKg };
  const routed = normalizeRowUnit({ quantity, unit: word, weightKg, volumeM3: null, measureUnit: null, measureQty: null });
  if (!routed.moved) return { name, quantity, weightKg };
  const { quantity: q, weightKg: kg, measureUnit, measureQty } = routed.patch;
  return {
    name,
    quantity: q,
    weightKg: kg,
    ...(measureUnit !== null && measureQty !== null ? { measureUnit, measureQty } : {}),
    note: routed.note,
  };
}

/**
 * The book's law for the checklist's lines, while his calculation act is armed: each line coded by the INSERT's own
 * coding (`codeRows` — the sealed memory, then the exact-key book; no model), and `bookLawsFor` over those codes. The
 * code is used to READ the law and is never written onto the facts the job carries: the INSERT codes the row itself,
 * the same way, so the tool and the landing agree. `facts` adds the codes to a COPY of the facts for the reading only.
 */
async function armedLaws(goods: readonly CalcGoodsFact[]): Promise<{
  map: Map<string, NeedLaw>;
  facts: (f: CalcFacts) => CalcFacts;
}> {
  const { codeRows } = await import('../calc/row-coding');
  const { bookLawsFor } = await import('../calc/book-laws');
  const coded = await codeRows(goods.map((g) => ({ name: g.name, own: null, model: null })));
  const map = await bookLawsFor(coded.map((c) => c.code));
  return {
    map,
    facts: (f) => ({ ...f, goods: (f.goods ?? []).map((g, i) => ({ ...g, tnvedCode: coded[i]?.code ?? null })) }),
  };
}

/**
 * Each line a law still owes a figure, in the customer-facing words the model asks with (SPEC-P2-v2 §1.6) — the
 * line's own name and the unit's words (`needWhatUz`), never the staff label «kod so'ragan o'lchov» and never the
 * law's rate (a dollar figure no tool vouched for would be the model's to quote).
 */
export function lineNeedWords(section: CalcSection, facts: CalcFacts, laws: ReadonlyMap<string, NeedLaw>): string[] {
  return lineNeeds(section, facts, laws)
    .filter((l) => l.pinned.length > 0)
    .map((l) => `«${l.name}»: ${[...new Set(l.pinned.map((n) => needWhatUz(n.unit)))].join(', ')}`);
}
