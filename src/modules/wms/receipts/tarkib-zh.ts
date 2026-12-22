import Anthropic from '@anthropic-ai/sdk';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../platform/db/client';
import { isServerBehind } from '../../platform/db/errors';
import { aiConfigured, ANALYST_MODEL, approxMicroUsd, type ModelTokens } from '../../platform/ai/model';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { hasChinese, translateRuToZh } from '../../platform/translation/service';
import { productKeySql } from '../tnved/service';
import { nameKey } from './composition-math';

/**
 * The Chinese name of every tarkib line (the owner's 5.1, 2026-12-22 —
 * docs/TARKIB-XITOYCHA.md §1): «translator tarjimani qilaversin … faqat
 * teskari usulda, AI uni tekshirsin, agar xato deb topsa o'zgartirsin, odam
 * shart emas». The VED types the Russian; the agent in China reads Chinese.
 *
 * A machine writes it and nobody confirms it, so this module is the ONLY
 * writer of `name_zh` (0155, SQL-only columns) and the value is DERIVED: a
 * pure function of the line's name. Hence:
 *  · the unit is the NAME, not the line — «Мышь» on nine lots is one call,
 *    and a name the model has already checked is copied, never asked again;
 *  · a save never waits for it: the lines are replaced, the known names are
 *    carried over (`carryChineseNames`), and the job fills the rest within
 *    the minute;
 *  · the ten-minute sweep is the retry AND the backfill of every tarkib
 *    typed before the column existed (his «eski tarkibni hammasini»).
 *
 * Until a name has its Chinese the papers and screens print the tarkib's
 * Russian name alone — never the warehouse's word (5.2).
 */

export const JOB_TARKIB_ZH = 'tarkib.zh';
/** Names one pass works on — one model call. */
export const ZH_PER_PASS = 40;
/** After this many ANSWERED calls that gave nothing usable for a name, stop asking about it. */
export const ZH_MAX_TRIES = 5;
const LEASH_MS = 120_000;
const NAME_MAX = 200;

export interface ZhAsk {
  name: string;
  /** What the translator said; null when it had nothing. */
  candidate: string | null;
}

/** The model's answer per ask, by position; `usage` present = the provider answered (and billed). */
export interface ZhCheck {
  names: (string | null)[];
  usage?: ModelTokens;
}

const SYSTEM = `Ты проверяешь китайские названия товаров для карго-компании, которая возит грузы из Китая. По этим названиям китайский агент ищет товар и заполняет экспортные документы (报关, packing list), поэтому название должно быть таким, каким этот товар называют в Китае в торговых документах.

Для каждой строки дано русское название товара (иногда по-узбекски) и перевод машинного переводчика — он часто ошибается: переводит слово в другом значении или дословно.

Правила:
- Если перевод верный — верни его без изменений. Если неверный, неточный или его нет — напиши правильное название сам.
- Упрощённые иероглифы (简体), коротко, как в инвойсе: только название товара, без пояснений, без кавычек и без пиньиня.
- Модель, артикул, размер, материал и марку из русского названия сохрани как есть.
- Ничего не добавляй от себя: если в русском названии не сказано, из чего товар или для кого он, в китайском этого тоже нет.
- Если по названию нельзя понять, что это за товар, — zh = null.
- Верни ровно по одной записи на каждую строку, с её номером i.`;

const answerSchema = z.object({
  names: z.array(z.object({ i: z.number().int(), zh: z.string().nullable() })),
});

/** One line, no longer than the column, and Chinese at all — anything else is no name. Pure. */
export function cleanZh(raw: string | null | undefined): string | null {
  const text = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || [...text].length > NAME_MAX || !hasChinese(text)) return null;
  return text;
}

/** The model's list → one name per ask: an index out of range or repeated is ignored. Pure. */
export function namesByAsk(answer: readonly { i: number; zh: string | null }[], asks: number): (string | null)[] {
  const out: (string | null)[] = Array.from({ length: asks }, () => null);
  const seen = new Set<number>();
  for (const { i, zh } of answer) {
    if (i < 0 || i >= asks || seen.has(i)) continue;
    seen.add(i);
    out[i] = cleanZh(zh);
  }
  return out;
}

/** The AI's check of the translator — one call for the whole batch. Null = it never answered. */
export async function checkChineseNames(asks: readonly ZhAsk[]): Promise<ZhCheck | null> {
  if (!aiConfigured() || asks.length === 0) return null;
  let usage: ModelTokens | undefined;
  try {
    const client = new Anthropic({ timeout: LEASH_MS, maxRetries: 0 });
    const lines = asks.map((a, i) => `[${i}] ${a.name} → ${a.candidate ?? '(перевода нет)'}`).join('\n');
    const response = await client.messages.create({
      model: ANALYST_MODEL,
      max_tokens: 16_000,
      system: SYSTEM,
      output_config: {
        effort: 'medium',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: {
              names: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { i: { type: 'integer' }, zh: { type: ['string', 'null'] } },
                  required: ['i', 'zh'],
                  additionalProperties: false,
                },
              },
            },
            required: ['names'],
            additionalProperties: false,
          },
        },
      },
      messages: [{ role: 'user', content: lines.toWellFormed() }],
    });
    usage = {
      model: ANALYST_MODEL,
      inputTokens: response.usage?.input_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
    };
    const text = response.content.find((b) => b.type === 'text')?.text ?? '';
    return { names: namesByAsk(answerSchema.parse(JSON.parse(text)).names, asks.length), usage };
  } catch (err) {
    logger.warn({ err, asks: asks.length, answered: usage !== undefined }, '[tarkib-zh] check failed');
    return usage ? { names: asks.map(() => null), usage } : null;
  }
}

/** The bill, on the one AI ledger, dollars frozen like the pressed kinds. Never throws. */
async function bill(usage: ModelTokens, ok: boolean): Promise<void> {
  try {
    const micro = approxMicroUsd([usage]);
    await db.execute(sql`
      INSERT INTO ai_calc_passes (kind, model, input_tokens, output_tokens, outcome, cost_usd)
      VALUES ('tarkib_zh', ${usage.model}, ${usage.inputTokens}, ${usage.outputTokens}, ${ok ? 'ok' : 'failed'},
              ${micro === null ? null : (micro / 1_000_000).toFixed(6)}::numeric)
    `);
  } catch (err) {
    logger.warn({ err }, '[tarkib-zh] pass not billed');
  }
}

const KEY = productKeySql(sql`tarkib_line.name`);
/** A line still owed its checked name. */
const OWED = sql`(tarkib_line.name_zh_source IS NULL OR tarkib_line.name_zh_source = 'translator')`;

async function write(key: string, zh: string, source: 'ai' | 'translator' | 'same'): Promise<void> {
  await db.execute(sql`
    UPDATE lot_composition_lines tarkib_line SET name_zh = ${zh}, name_zh_source = ${source}
     WHERE ${KEY} = ${key} AND ${OWED}
  `);
}

async function missed(key: string): Promise<void> {
  await db.execute(sql`
    UPDATE lot_composition_lines tarkib_line SET name_zh_tries = least(name_zh_tries + 1, 100)
     WHERE ${KEY} = ${key} AND ${OWED}
  `);
}

/**
 * One pass: at most `ZH_PER_PASS` names. Answers how many were asked and how
 * many are done. `translate` and `check` are the two machines, injected so a
 * test drives the pass without a network.
 */
export async function fillChineseNames(
  machines: {
    translate?: (name: string) => Promise<string | null>;
    check?: (asks: readonly ZhAsk[]) => Promise<ZhCheck | null>;
    aiOn?: boolean;
  } = {},
): Promise<{ asked: number; done: number }> {
  const translate = machines.translate ?? translateRuToZh;
  const check = machines.check ?? checkChineseNames;
  const aiOn = machines.aiOn ?? aiConfigured();
  let owed: { key: string; name: string; candidate: string | null }[];
  try {
    // A name the model has checked on another lot is that name here too.
    await db.execute(sql`
      UPDATE lot_composition_lines tarkib_line SET name_zh = known.zh, name_zh_source = 'ai'
        FROM (SELECT DISTINCT ON (key) key, zh FROM (
                SELECT ${productKeySql(sql`k.name`)} AS key, k.name_zh AS zh
                  FROM lot_composition_lines k WHERE k.name_zh_source = 'ai') checked ORDER BY key, zh) known
       WHERE ${KEY} = known.key AND ${OWED}
    `);
    // With no model a translated name is as good as it gets today: only the untranslated are worked on.
    owed = (await db.execute(sql`
      SELECT ${KEY} AS key, min(tarkib_line.name) AS name, max(tarkib_line.name_zh) AS candidate
        FROM lot_composition_lines tarkib_line
       WHERE ${aiOn ? OWED : sql`tarkib_line.name_zh_source IS NULL`} AND tarkib_line.name_zh_tries < ${ZH_MAX_TRIES}
       GROUP BY 1 ORDER BY min(tarkib_line.name_zh_tries), 1 LIMIT ${ZH_PER_PASS}
    `)) as unknown as typeof owed;
  } catch (err) {
    if (isServerBehind(err)) return { asked: 0, done: 0 };
    throw err;
  }
  let done = 0;
  const asks: (ZhAsk & { key: string })[] = [];
  for (const row of owed) {
    if (hasChinese(row.name)) {
      await write(row.key, row.name.trim(), 'same');
      done += 1;
      continue;
    }
    const candidate = row.candidate ?? cleanZh(await translate(row.name));
    // Written before the check: a model that is down must not cost the agent the word we do have.
    if (candidate && !row.candidate) await write(row.key, candidate, 'translator');
    if (!candidate && !aiOn) await missed(row.key);
    asks.push({ key: row.key, name: row.name, candidate });
  }
  if (aiOn && asks.length > 0) {
    const answer = await check(asks.map(({ name, candidate }) => ({ name, candidate })));
    if (answer) {
      if (answer.usage) await bill(answer.usage, answer.names.some((n) => n !== null));
      for (const [i, ask] of asks.entries()) {
        const zh = cleanZh(answer.names[i]);
        if (zh) {
          await write(ask.key, zh, 'ai');
          done += 1;
        } else {
          await missed(ask.key);
        }
      }
    }
  }
  return { asked: owed.length, done };
}

/**
 * After a save replaced the lines: the Chinese names its unchanged goods had
 * a moment ago, put back, and the job asked for the rest. After the commit
 * and never throwing — a tarkib is saved whether or not it can be translated.
 */
export async function carryChineseNames(
  lotId: string,
  before: readonly { name: string; nameZh?: string | null; nameZhChecked?: boolean }[],
): Promise<void> {
  try {
    for (const line of before) {
      if (!line.nameZh || !line.nameZhChecked) continue;
      await db.execute(sql`
        UPDATE lot_composition_lines tarkib_line SET name_zh = ${line.nameZh}, name_zh_source = 'ai'
         WHERE tarkib_line.lot_id = ${lotId}::uuid AND ${KEY} = ${nameKey(line.name)} AND ${OWED}
      `);
    }
    if (tarkibZhOn()) await enqueue(JOB_TARKIB_ZH, {});
  } catch (err) {
    logger.warn({ err, lotId }, '[tarkib-zh] names not queued — the sweep fills them');
  }
}

/** The suites' switch (`TARKIB_ZH=off`, the `GEO_NETWORK` precedent): no test asks a public translator. */
export function tarkibZhOn(): boolean {
  return process.env.TARKIB_ZH !== 'off';
}
