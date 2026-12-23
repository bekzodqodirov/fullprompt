import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { productDictionary } from '../db/schema';
import { logger } from '../logger';

/**
 * zh→ru translation pipeline (spec §8): exact dictionary hit → fuzzy trigram
 * suggestion → pluggable provider API (cached back into the dictionary as
 * unverified). Never throws to the caller — receiving must never block on
 * translation failure.
 */

export interface TranslationHit {
  ru: string | null;
  source: 'dictionary' | 'fuzzy' | 'api' | 'none';
  /** Fuzzy match shows which dictionary entry it came from. */
  matchedZh?: string;
}

interface TranslationProvider {
  translate(text: string, from: 'zh' | 'ru', to: 'zh' | 'ru'): Promise<string | null>;
}

async function fetchJson(url: string, init: RequestInit, timeoutMs = 3500): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** LibreTranslate-compatible API (owner's choice: free/open provider for now). */
class LibreTranslateProvider implements TranslationProvider {
  constructor(private readonly url: string) {}

  async translate(text: string, from: 'zh' | 'ru', to: 'zh' | 'ru'): Promise<string | null> {
    const data = (await fetchJson(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        q: text,
        source: from,
        target: to,
        format: 'text',
        ...(process.env.TRANSLATE_API_KEY ? { api_key: process.env.TRANSLATE_API_KEY } : {}),
      }),
    })) as { translatedText?: string } | null;
    return data?.translatedText?.trim() || null;
  }
}

const MYMEMORY_LANG = { zh: 'zh-CN', ru: 'ru-RU' } as const;

/** MyMemory — free keyless fallback; keeps translation alive when the public LibreTranslate instance is rate-limited. */
class MyMemoryProvider implements TranslationProvider {
  async translate(text: string, from: 'zh' | 'ru', to: 'zh' | 'ru'): Promise<string | null> {
    const data = (await fetchJson(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${MYMEMORY_LANG[from]}|${MYMEMORY_LANG[to]}`,
      { method: 'GET' },
    )) as { responseData?: { translatedText?: string } } | null;
    const answer = data?.responseData?.translatedText?.trim();
    // MyMemory sometimes echoes the source or returns upper-cased noise on failure.
    if (!answer || answer === text || /NO QUERY|INVALID/i.test(answer)) return null;
    return answer;
  }
}

/**
 * Provider chain (owner: translation drops out intermittently — the free
 * public endpoints rate-limit): custom URL if configured, then the public
 * LibreTranslate, then MyMemory. First non-empty answer wins.
 */
function getProviders(): TranslationProvider[] {
  if (process.env.TRANSLATE_PROVIDER === 'none') return [];
  const chain: TranslationProvider[] = [];
  if (process.env.TRANSLATE_API_URL) {
    chain.push(new LibreTranslateProvider(process.env.TRANSLATE_API_URL));
  }
  chain.push(new LibreTranslateProvider('https://libretranslate.com/translate'));
  chain.push(new MyMemoryProvider());
  return chain;
}

export async function translateZh(zh: string): Promise<TranslationHit> {
  const trimmed = zh.trim();
  if (!trimmed) return { ru: null, source: 'none' };

  // 1. Exact dictionary hit
  const exact = await db.query.productDictionary.findFirst({
    where: eq(productDictionary.zh, trimmed),
  });
  if (exact?.ru) return { ru: exact.ru, source: 'dictionary' };

  // 2. Fuzzy trigram suggestion
  const fuzzy = (await db.execute(sql`
    SELECT zh, ru FROM product_dictionary
    WHERE ru IS NOT NULL AND similarity(zh, ${trimmed}) > 0.4
    ORDER BY similarity(zh, ${trimmed}) DESC LIMIT 1
  `)) as unknown as { zh: string; ru: string }[];
  if (fuzzy[0]) return { ru: fuzzy[0].ru, source: 'fuzzy', matchedZh: fuzzy[0].zh };

  // 3. Provider chain — first answer wins, cached as unverified
  for (const provider of getProviders()) {
    try {
      const ru = await provider.translate(trimmed, 'zh', 'ru');
      if (ru) {
        await db
          .insert(productDictionary)
          .values({ zh: trimmed, ru, source: 'api', verified: false })
          .onConflictDoUpdate({
            target: productDictionary.zh,
            set: { ru: sql`COALESCE(${productDictionary.ru}, ${ru})` },
          });
        return { ru, source: 'api' };
      }
    } catch (err) {
      logger.warn({ err }, 'translation provider failed');
    }
  }
  return { ru: null, source: 'none' };
}

/** Has this text a Chinese character in it? */
export function hasChinese(text: string): boolean {
  return /\p{Script=Han}/u.test(text);
}

/**
 * The same translator turned round, ru→zh (the owner's 5.1, 2026-12-22:
 * «hozirgi xitoychani ruschaga qilayotgan, faqat teskari usulda»): a pair the
 * warehouse's own dictionary already holds — a verified one first — else the
 * provider chain. No fuzzy hit: «мышь» 0.4-similar to «мышьяк» is a poison on
 * a packing list. Nothing is cached here: the dictionary is keyed by the
 * CHINESE word and feeds the receive wizard's suggestions, where a machine's
 * Chinese has no business. An answer with no Chinese character in it is no
 * translation. Never throws.
 */
export async function translateRuToZh(name: string): Promise<string | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  try {
    const [known] = (await db.execute(sql`
      SELECT zh FROM product_dictionary
       WHERE lower(btrim(ru)) = lower(${trimmed})
       ORDER BY verified DESC, usage_count DESC, zh LIMIT 1
    `)) as unknown as { zh: string }[];
    if (known && hasChinese(known.zh)) return known.zh.trim();
    for (const provider of getProviders()) {
      const zh = await provider.translate(trimmed, 'ru', 'zh');
      if (zh && hasChinese(zh)) return zh;
    }
  } catch (err) {
    logger.warn({ err }, 'ru→zh translation failed');
  }
  return null;
}

/** Autocomplete for the zh input (most-used first). */
export async function suggestProducts(query: string, limit = 8) {
  const q = query.trim();
  if (!q) return [];
  return db
    .select({ zh: productDictionary.zh, ru: productDictionary.ru })
    .from(productDictionary)
    .where(sql`${productDictionary.zh} ILIKE ${'%' + q + '%'} OR ${productDictionary.ru} ILIKE ${'%' + q + '%'}`)
    .orderBy(desc(productDictionary.usageCount))
    .limit(limit);
}
