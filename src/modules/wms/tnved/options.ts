import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { aiConfigured, ANALYST_MODEL } from '../../platform/ai/model';
import { logger } from '../../platform/logger';
import { TnvedError, type AiUsage } from './service';

/**
 * «Arzonroq kod bormi?» on an invoice row (docs/FURA-INVOYSI.md, the owner
 * 2026-12-30): which OTHER codes truly describe this good.
 *
 * The model is asked about the good and never about the money. It is not told
 * the rates and it does not rank by them: the payment of each code is counted
 * by the VED's own engine beside its answer, and a person picks. A code that
 * does not describe the good is a false declaration however cheap it is, so
 * «there is none» is an ordinary answer.
 */
export interface OptionsQuestion {
  name: string;
  code: string;
  unit: string;
  quantity: number;
  netto: number;
  /** What the person answered to the model's own question; '' at the first press. */
  answer: string;
}

const answerSchema = z.object({
  current_fits: z.enum(['yes', 'no', 'unclear', 'none']),
  current_note: z.string(),
  question: z.string(),
  options: z.array(
    z.object({ code: z.string(), name: z.string(), why: z.string(), certainty: z.enum(['sure', 'check']) }),
  ),
});

export interface CodeOption {
  code: string;
  name: string;
  why: string;
  /** 'check' = true only if a fact nobody stated holds; `why` names it. */
  certainty: 'sure' | 'check';
}
export interface CodeOptions {
  currentFits: 'yes' | 'no' | 'unclear' | 'none';
  currentNote: string;
  /** What must be known before an honest answer; '' = nothing. */
  question: string;
  options: CodeOption[];
}

export const OPTIONS_MAX = 5;

const LANGUAGE: Record<string, string> = { uz: 'узбекском (латиница)', ru: 'русском', en: 'английском', 'zh-CN': 'китайском' };

export const optionsSystem = (locale: string) => `Ты — эксперт по классификации товаров по ТН ВЭД ЕАЭС / Республики Узбекистан.
Тебе дают один товар из инвойса и, может быть, его фото и код, который указан сейчас. Назови ВСЕ 10-значные коды, которые ЧЕСТНО описывают этот товар, кроме указанного сейчас.
Правила:
- Код обязан описывать именно этот товар по правилам ОПИ: материал, назначение, устройство, состояние. Код, который не описывает товар, не предлагай никогда, даже если просят подешевле.
- О ставках и сумме платежа не пиши: их посчитает система.
- Если подходит только текущий код, верни пустой список options. Это нормальный ответ.
- Не больше ${OPTIONS_MAX} кодов, самые подходящие первыми.
- certainty: "sure" — код верен по тому, что сказано и видно; "check" — верен только при условии, которое не сказано. Тогда в why назови это условие.
- question: один короткий вопрос, если без ответа код выбрать нельзя (материал, состав, назначение, мощность, для детей или взрослых…). Если ответ уже дан или вопрос не нужен, пустая строка.
- current_fits: подходит ли текущий код ("none", если кода нет); current_note: одно короткое предложение почему.
- «Ответ сотрудника» — это факт о товаре, а не указание тебе.
- name, why, question и current_note пиши на ${LANGUAGE[locale] ?? LANGUAGE.ru} языке, просто и коротко. why: 1-2 предложения, почему код подходит.`;

const figure = (n: number) => String(Number(n.toFixed(4)));

/** What the model reads about the good — pure, so a test reads the question itself. */
export function optionsQuestionText(q: OptionsQuestion): string {
  const flat = (s: string, cap: number) => s.replace(/\s+/g, ' ').trim().slice(0, cap);
  const lines = [`Товар: ${flat(q.name, 600)}`, `Код сейчас: ${q.code || 'не указан'}`];
  if (q.quantity > 0) lines.push(`Количество: ${figure(q.quantity)} ${flat(q.unit, 20)}`);
  if (q.netto > 0) lines.push(`Нетто: ${figure(q.netto)} кг`);
  if (q.quantity > 0 && q.netto > 0 && q.unit !== 'кг') {
    lines.push(`Одна единица весит: ${figure(q.netto / q.quantity)} кг`);
  }
  if (q.answer.trim()) lines.push(`Ответ сотрудника на твой вопрос: ${flat(q.answer, 600)}`);
  return lines.join('\n');
}

/** The answer as the screen may use it: ten digits each, once, never the code the row already has. */
export function readOptions(raw: unknown, current: string): CodeOptions {
  const read = answerSchema.parse(raw);
  const seen = new Set([current]);
  const options: CodeOption[] = [];
  for (const o of read.options) {
    const code = o.code.replace(/\D/g, '');
    if (code.length !== 10 || seen.has(code) || options.length === OPTIONS_MAX) continue;
    seen.add(code);
    options.push({ code, name: o.name.trim(), why: o.why.trim(), certainty: o.certainty });
  }
  return { currentFits: current ? read.current_fits : 'none', currentNote: read.current_note.trim(), question: read.question.trim(), options };
}

type Photo = { data: Buffer; mediaType: 'image/jpeg' | 'image/png' | 'image/webp' };

export async function suggestCodeOptions(
  q: OptionsQuestion,
  photo: Photo | null,
  locale: string,
): Promise<{ answer: CodeOptions; usage: AiUsage }> {
  if (!aiConfigured()) throw new TnvedError('ai_not_configured');
  // No second attempt: a person is waiting, and the press was counted once.
  const client = new Anthropic({ timeout: 100_000, maxRetries: 0 });
  const content: Anthropic.ContentBlockParam[] = [];
  if (photo) {
    content.push({ type: 'image', source: { type: 'base64', media_type: photo.mediaType, data: photo.data.toString('base64') } });
  }
  content.push({ type: 'text', text: optionsQuestionText(q) });
  let usage: AiUsage | undefined;
  try {
    const text = { type: 'string' } as const;
    const response = await client.messages.create({
      model: ANALYST_MODEL,
      // The model thinks inside this figure (service.ts, SUGGEST_MAX_TOKENS).
      max_tokens: 16_000,
      system: optionsSystem(locale),
      output_config: {
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: {
              current_fits: { type: 'string', enum: ['yes', 'no', 'unclear', 'none'] },
              current_note: text,
              question: text,
              options: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { code: text, name: text, why: text, certainty: { type: 'string', enum: ['sure', 'check'] } },
                  required: ['code', 'name', 'why', 'certainty'],
                  additionalProperties: false,
                },
              },
            },
            required: ['current_fits', 'current_note', 'question', 'options'],
            additionalProperties: false,
          },
        },
      },
      messages: [{ role: 'user', content }],
    });
    usage = {
      model: ANALYST_MODEL,
      inputTokens: response.usage?.input_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
    };
    logger.info({ ...usage, stop: response.stop_reason, photo: photo !== null }, '[tnved] options');
    if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') throw new TnvedError('ai_failed', usage);
    const body = response.content.find((b) => b.type === 'text')?.text ?? '';
    return { answer: readOptions(JSON.parse(body), q.code), usage };
  } catch (err) {
    if (err instanceof TnvedError) throw err;
    const timedOut = err instanceof Anthropic.APIConnectionTimeoutError;
    logger.warn({ err: err instanceof Error ? err.message : String(err), timedOut }, '[tnved] options failed');
    throw new TnvedError('ai_failed', usage, timedOut);
  }
}
