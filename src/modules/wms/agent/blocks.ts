import type { AgentLocale } from './locale';

/**
 * «Tayyor matn» (stage 3b, second part): the sentences a customer reads that carry a FACT — a price, a China address,
 * where the cargo is, a balance, a fact of the owner's — are written by the code, and the model only says where they go.
 * This file is the closed list and the shapes; the words are block-texts.ts, the placing render-turn.ts. Pure.
 *
 * Nothing here loosens a check: a rendered part goes through the whole old policy like any other text, and this layer
 * can only add a reason to stop.
 */

export const BLOCK_KINDS = ['price_truck', 'price_avia', 'address_cn', 'road_question', 'fact_quote', 'cargo_status', 'balance'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

/**
 * The kinds whose wording is OURS and new, so the owner reads it once per language before it may go by itself («Tayyor
 * matnlar»). The others are words he already stands behind: a fact is his own text, and the cargo and balance texts are
 * the cabinet bot's, which customers have been reading since round C.
 */
export const TEMPLATE_KINDS = ['price_truck', 'price_avia', 'address_cn', 'road_question'] as const satisfies readonly BlockKind[];
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

export function isTemplateKind(kind: string): kind is TemplateKind {
  return (TEMPLATE_KINDS as readonly string[]).includes(kind);
}

export type BlockRoad = 'road' | 'air';

/** What a block may be made from: the row, so the nightly check can read it again. */
export interface BlockSource {
  table: string;
  id: string;
  /** What the source said when it was read (an md5, a revision): a later edit is «the source changed», never a mistake. */
  rev: string;
}

export interface ToolBlock {
  /** B1, B2 … — the name the model places it by, unique in the run. */
  ref: string;
  kind: BlockKind;
  tool: string;
  /** What the sentence states, for the manifest row and the nightly check. */
  value: Record<string, unknown>;
  /** The text per language. A language missing here cannot carry this fact: the reply goes to a person. */
  bodies: Partial<Record<AgentLocale, string>>;
  road: BlockRoad | null;
  source: BlockSource | null;
}

/** A block as the tool makes it — the run names it. */
export type NewToolBlock = Omit<ToolBlock, 'ref'>;

/** A block where it stands in a reply: what `agent_turn_blocks` keeps. */
export interface PlacedBlock {
  partNo: number;
  seq: number;
  kind: BlockKind;
  tool: string;
  locale: AgentLocale;
  value: Record<string, unknown>;
  rendered: string;
  road: BlockRoad | null;
  source: BlockSource | null;
  /** The approved version it was said in (`agent_block_texts`); null for a kind nobody approves, or not approved. */
  textId?: string | null;
}

export const placeholderOf = (ref: string): string => `{{${ref}}}`;

/** What the model is told beside a tool's answer: the block exists, reads so, and is placed by its name alone. */
export function blockNote(blocks: readonly ToolBlock[]): string {
  if (blocks.length === 0) return '';
  return blocks
    .map(
      (b) =>
        `\n\n[TAYYOR MATN ${b.ref}] Buni mijozga O'ZING YOZMA (raqamini ham, manzilini ham): javobda alohida qatorda faqat ${placeholderOf(b.ref)} yoz — ` +
        `tizim o'rniga mijoz tilidagi tayyor matnni qo'yadi. O'zbekchasi: «${b.bodies.uz ?? ''}»`,
    )
    .join('');
}

/** The China address's last line in each language. The guard reads the address less these exact words: they warn the flight off, they do not offer it. */
export const ADDRESS_NOT_FOR_AIR: Record<AgentLocale, string> = {
  uz: '✈️ Avia yuk bu manzilga yuborilmaydi.',
  uz_cyrl: '✈️ Авиа юк бу манзилга юборилмайди.',
  ru: '✈️ Авиагруз на этот адрес не отправляют.',
  en: '✈️ Air cargo is not sent to this address.',
  fa: '✈️ بار هوایی به این آدرس فرستاده نمی‌شود.',
  zh: '✈️ 空运货物不要发到这个地址。',
};

export const withoutAirWarning = (text: string): string => Object.values(ADDRESS_NOT_FOR_AIR).reduce((t, line) => t.replaceAll(line, ''), text);
