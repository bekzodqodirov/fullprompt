import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AUTO_SEND_CATEGORIES, OUTCOME_CATEGORIES } from '@/modules/wms/agent/auto-categories';
import type { SignalSettingRefusal } from '@/modules/wms/agent/signal-settings';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';
import zh from '../../messages/zh-CN.json';
import {
  AGENT_SECTIONS,
  AUTO_DISARM_KEYS,
  CATEGORY_KEYS,
  ACCOUNT_STATE_KEYS,
  ACCOUNT_STEP_KEYS,
  ERROR_KEYS,
  INBOX_KEYS,
  RESERVE_NEED_KEYS,
  NIGHT_PRICE_KEYS,
  PAUSE_KIND_KEYS,
  SCOPE_KEYS,
  SECTION_KEYS,
  SOURCE_KEYS,
  categoryKey,
  errorKey,
  sectionOf,
  sourceKey,
} from '@/app/(protected)/suhbatlar/ai/labels';

/**
 * `/suhbatlar/ai` builds labels from VALUES at render time — a refusal code,
 * a draft category, a pause kind, a kb scope and source. A key built at
 * runtime is invisible to `i18n-keys.test.ts`, and a missing one throws in
 * every locale (#163, review build-13 (2)). The maps in `labels.ts` are the
 * source of truth outside the bundles: the compiler makes each complete over
 * its union, this makes each value exist in all four bundles, and the three
 * maps that restate a 0138 CHECK are compared with the schema's own text.
 */

type Tree = { [key: string]: string | Tree };
const BUNDLES: Record<string, Tree> = { ru, uz, 'zh-CN': zh, en };

function lookup(tree: Tree, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => (node as Tree | undefined)?.[key], tree);
}

const MAPS: Record<string, Record<string, string>> = {
  ERROR_KEYS,
  AUTO_DISARM_KEYS,
  SECTION_KEYS,
  PAUSE_KIND_KEYS,
  CATEGORY_KEYS,
  SCOPE_KEYS,
  SOURCE_KEYS,
  // Stage 1a: the night choice's three sentences (his 4 a).
  NIGHT_PRICE_KEYS,
  // Stage 7: the number's state, its cure, and what stands before a move to the reserve.
  ACCOUNT_STATE_KEYS,
  ACCOUNT_STEP_KEYS,
  RESERVE_NEED_KEYS,
  // Stage 3a: «AI qutisi»'s five kinds.
  INBOX_KEYS,
};

describe('the AI sotuvchi page’s runtime labels', () => {
  for (const [locale, bundle] of Object.entries(BUNDLES)) {
    it(`${locale} holds every value of every map under agentAi`, () => {
      const missing: string[] = [];
      for (const [name, map] of Object.entries(MAPS)) {
        for (const key of Object.values(map)) {
          if (typeof lookup(bundle, `agentAi.${key}`) !== 'string') missing.push(`${name}: agentAi.${key}`);
        }
      }
      expect(missing).toEqual([]);
    });
  }

  it('falls back to a key that exists, never to the raw value', () => {
    expect(errorKey('no_such_code')).toBe(ERROR_KEYS.unknown);
    expect(errorKey(undefined)).toBe(ERROR_KEYS.unknown);
    expect(errorKey('stale_card')).toBe('errors.stale_card');
    expect(categoryKey('weird')).toBe(CATEGORY_KEYS.other);
    expect(sourceKey('weird')).toBe(SOURCE_KEYS.manual);
    expect(sectionOf('nope')).toBe('kutilmoqda');
    expect(sectionOf('bilimlar')).toBe('bilimlar');
    expect(AGENT_SECTIONS.every((s) => SECTION_KEYS[s] !== undefined)).toBe(true);
  });

  it('says every refusal of the «Kimga xabar» and 1b boxes in its own words, never «unknown»', () => {
    // A box's action hands `err.code` straight to `errorKey`; a code the map lacks would read «Noma'lum xato» on the
    // very box that refused. The record is over the writers' own union, so a new refusal is a compile error here.
    const refusals: Record<SignalSettingRefusal, true> = {
      forbidden: true,
      bad_big_cargo: true,
    bad_discount_buttons: true,
      bad_liveness: true,
      bad_escalate: true,
      bad_ownership: true,
      bad_big_customer: true,
      bad_work_hours: true,
      bad_work_days: true,
      bad_turn_parts: true,
      bad_routing: true,
      bad_open_cap: true,
      bad_complaint_remind: true,
      bad_seller_days: true,
      topic_unreachable: true,
      bad_quote_days: true,
      bad_quote_keep: true,
      bad_code_per_day: true,
      bad_code_watch: true,
      bad_code_idle: true,
      bad_quote_pdf: true,
      bad_read_limit: true,
      bad_read_tier: true,
    };
    const unnamed = Object.keys(refusals).filter((code) => errorKey(code) === ERROR_KEYS.unknown);
    expect(unnamed).toEqual([]);
  });

  it('names every value the 0138 CHECKs admit — category, kb scope, kb source, pause kind', () => {
    const schema = readFileSync(join(__dirname, '../../src/modules/platform/db/schema/agent.ts'), 'utf8');
    const listOf = (check: string) => {
      const at = schema.indexOf(`'${check}'`);
      expect(at, check).toBeGreaterThan(0);
      const tail = schema.slice(at, schema.indexOf('`', schema.indexOf('`', at) + 1));
      return [...tail.matchAll(/'([a-z_]+)'/gu)].map((m) => m[1]!).filter((v) => v !== check);
    };
    // A draft's own kinds, and the two the auto layer's boxes add that no draft is labelled with (0149, SPEC-P2-v2
    // §4.4): judged by what the reply does — every box the page draws has its words.
    expect(Object.keys(CATEGORY_KEYS).sort()).toEqual([...listOf('agent_drafts_category_check'), ...OUTCOME_CATEGORIES].sort());
    for (const kind of AUTO_SEND_CATEGORIES) expect(Object.keys(CATEGORY_KEYS), kind).toContain(kind);
    expect(Object.keys(SCOPE_KEYS).sort()).toEqual(listOf('kb_facts_scope_check').sort());
    expect(Object.keys(SOURCE_KEYS).sort()).toEqual(listOf('kb_facts_source_check').sort());
    expect(Object.keys(PAUSE_KIND_KEYS).sort()).toEqual(listOf('tg_account_guard_kind_check').sort());
  });
});

/**
 * A reply somebody — or the machine — approved while his page showed the old card (third check, P4). The refusal is
 * read on THAT card, so a button it sends him to has to be one he can find: the machine's reply is taken back by the
 * card's own ❌, a colleague's by «Bekor qilish» in another list. Both are quoted by their labels in each language.
 */
describe('a reply approved meanwhile: the refusal names a button that is there to press', () => {
  it.each(Object.keys(BUNDLES))('%s', (locale) => {
    const say = (path: string) => String(lookup(BUNDLES[locale]!, path));
    for (const code of ['auto_pressed', 'auto_stop_pressed']) {
      const said = say(`agentAi.${errorKey(code)}`);
      expect(said, code).toContain(say('agentAi.reject'));
      expect(said, code).not.toContain(say('crm.agentCancel'));
    }
    const going = say(`agentAi.${errorKey('not_live_going')}`);
    expect(going).toContain(say('agentAi.waitingTitle'));
    expect(going).toContain(say('crm.agentCancel'));
  });
});

/**
 * The account picker is where a super_admin learns whose Telegram the cards will come to, and it named the account
 * holder alone — while on the AI's own number the pair chosen in «Kim javob beradi» decides (review of the fixes,
 * F15). The panel is quoted by its own label in each language, so a renamed panel cannot leave the sentence behind.
 */
describe('who decides on the drafts, as the account picker says it', () => {
  const OFFICES: Record<string, [string, string]> = {
    ru: ['руководитель', 'заместитель'],
    uz: ['rahbar', 'o‘rinbosar'],
    'zh-CN': ['负责人', '副手'],
    en: ['head', 'deputy'],
  };

  it.each(Object.keys(BUNDLES))('%s: the holder of a person’s account — and on the AI’s number the pair, with the panel that names it', (locale) => {
    const t = createTranslator({
      locale,
      messages: BUNDLES[locale] as never,
      namespace: 'agentAi' as never,
      onError: (error) => {
        throw error;
      },
    }) as unknown as (key: string, values?: Record<string, string>) => string;
    const section = t('section.kimga');
    const said = t('ownerHint', { section });
    expect(said).toContain(locale === 'zh-CN' ? `「${section}」` : `«${section}»`);
    for (const office of OFFICES[locale]!) expect(said).toContain(office);
  });

  it('the page hands the sentence that panel’s own label', () => {
    const page = readFileSync(join(__dirname, '../../src/app/(protected)/suhbatlar/ai/page.tsx'), 'utf8');
    expect(page).toContain("t('ownerHint', { section: t('section.kimga') })");
  });
});
