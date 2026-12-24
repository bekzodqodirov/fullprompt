import { logger } from '../../platform/logger';
import { isTemplateKind, placeholderOf, type PlacedBlock, type ToolBlock } from './blocks';
import { warehouseAddressTexts } from './kb';
import type { AgentLocale } from './locale';
import { permitMisses } from './permits';
import { addressAnchorsOf, type PolicyHit } from './policy';
import { proseFacts } from './prose-check';
import { approvedText, approvedTexts } from './ready-texts';
import { placedBlocks, renderTurn, unplaced } from './render-turn';
import { GS_REMINDER } from './seed-kb';
import { joinParts, partsOfReply, type TurnPart } from './turn';

/**
 * The step between the model's reply and every rule that reads it: the ready texts go in where the model named them,
 * and what the model wrote by itself is checked for a fact it may not state. It only ADDS stops — each a warning, so
 * the reply waits for a person — and the reply it hands on is an ordinary one, judged by the guard that always judged.
 */
export interface ReadyTurn {
  hits: PolicyHit[];
  /** The manifest's rows, asked of the messages as they are finally written. */
  placed: (finalParts: readonly string[]) => PlacedBlock[];
}

export async function applyReadyTexts<C extends { replyText: string; parts?: TurnPart[]; glossUz: string | null; language: AgentLocale }>(
  compose: C,
  blocks: readonly ToolBlock[],
  opts: { max: number; own: readonly string[] },
): Promise<{ compose: C; turn: ReadyTurn }> {
  const locale = compose.language;
  const r = renderTurn({ parts: partsOfReply(compose).map((p) => p.body), blocks, locale, max: opts.max });
  const hits: PolicyHit[] = r.faults.map((detail) => ({ rule: 'G12', code: 'block_layout', detail }));
  const texts = r.used.some((u) => isTemplateKind(u.block.kind)) ? await approvedTexts() : new Map<string, string>();
  for (const kind of new Set(r.used.map((u) => u.block.kind))) {
    if (isTemplateKind(kind) && !approvedText(texts, kind, locale)) hits.push({ rule: 'G12', code: 'text_unapproved', detail: `${kind}, ${locale}` });
  }
  const anchors = addressAnchorsOf(await warehouseAddressTexts(), [GS_REMINDER]);
  for (const fact of new Set(r.prose.flatMap((p) => proseFacts(p, { anchors, own: opts.own })))) hits.push({ rule: 'G12', code: 'prose_fact', detail: fact });
  for (const claim of permitMisses(r.prose, r.used.map((u) => u.block.kind))) hits.push({ rule: 'G12', code: 'permit_missing', detail: claim });
  const left = unplaced(blocks, r.used);
  if (left.length > 0) logger.info({ left, locale }, '[agent] ready texts not placed');
  const parts: TurnPart[] = r.parts.map((body) => ({ kind: 'prose', body }));
  // The person's Uzbek gloss names the same texts: what they say in Uzbek stands there, never a name in braces.
  const glossUz = compose.glossUz === null ? null : blocks.reduce((g, b) => g.replaceAll(placeholderOf(b.ref), b.bodies.uz ?? ''), compose.glossUz);
  return {
    compose: { ...compose, parts, replyText: joinParts(parts), glossUz },
    turn: {
      hits,
      placed: (finalParts) => placedBlocks(r.used, finalParts, locale).map((p) => ({ ...p, textId: approvedText(texts, p.kind, locale) })),
    },
  };
}
