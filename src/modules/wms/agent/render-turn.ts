import { placeholderOf, type PlacedBlock, type ToolBlock } from './blocks';
import type { AgentLocale } from './locale';
import { PART_JOIN } from './turn';

/**
 * The model's reply with its placeholders replaced by the code's sentences (stage 3b, second part). Pure.
 *
 * A block is a whole paragraph: a name written inside a sentence, a name no tool of this run gave, a language the
 * fact has no words in — each is a layout fault, and a fault never sends by itself. The fault's own text is taken out,
 * so a customer never reads «{{B1}}», not even when a person presses ✅.
 */
export interface RenderedTurn {
  parts: string[];
  /** The model's own paragraphs, as it wrote them — what the prose check reads. */
  prose: string[];
  used: { block: ToolBlock; rendered: string }[];
  faults: string[];
}

const ANY_PLACEHOLDER = /\{\{\s*([A-Za-z]\w*)\s*\}\}/gu;
const WHOLE_PLACEHOLDER = /^\{\{\s*([A-Za-z]\w*)\s*\}\}$/u;

export function renderTurn(input: { parts: readonly string[]; blocks: readonly ToolBlock[]; locale: AgentLocale; max: number }): RenderedTurn {
  const byRef = new Map(input.blocks.map((b) => [b.ref.toUpperCase(), b]));
  const used: RenderedTurn['used'] = [];
  const faults: string[] = [];
  const prose: string[] = [];
  /** Messages in their order; a block stands in its own, so a price is never read together with a sentence about it. */
  const messages: string[] = [];
  let words: string[] = [];
  const flush = () => {
    if (words.length === 0) return;
    messages.push(words.join('\n'));
    prose.push(words.join('\n'));
    words = [];
  };
  for (const part of input.parts) {
    for (const line of part.split('\n')) {
      const name = WHOLE_PLACEHOLDER.exec(line.trim())?.[1];
      if (name === undefined) {
        const clean = line.replace(ANY_PLACEHOLDER, (whole) => {
          faults.push(`gap ichida: ${whole}`);
          return '';
        });
        if (clean.trim() !== '' || words.length > 0) words.push(clean.trimEnd());
        continue;
      }
      const block = byRef.get(name.toUpperCase());
      const rendered = block?.bodies[input.locale]?.trim();
      if (!block) {
        faults.push(`noma'lum: ${name}`);
        continue;
      }
      if (!rendered) {
        faults.push(`bu tilda matn yo'q: ${block.kind}, ${input.locale}`);
        continue;
      }
      if (used.some((u) => u.block.ref === block.ref)) continue; // said once is enough
      while (words.length > 0 && words.at(-1)!.trim() === '') words.pop();
      flush();
      used.push({ block, rendered });
      messages.push(rendered);
    }
    while (words.length > 0 && words.at(-1)!.trim() === '') words.pop();
    flush();
  }
  const max = Math.max(1, Math.floor(input.max));
  const parts = messages.length <= max ? messages : [...messages.slice(0, max - 1), messages.slice(max - 1).join(PART_JOIN)];
  return { parts, prose, used, faults };
}

/** Which message each block ended up in — asked of the FINAL parts, because later rules may still fold them. */
export function placedBlocks(used: RenderedTurn['used'], parts: readonly string[], locale: AgentLocale): PlacedBlock[] {
  const seqs = new Map<number, number>();
  const out: PlacedBlock[] = [];
  for (const { block, rendered } of used) {
    const at = parts.findIndex((p) => p.includes(rendered));
    if (at < 0) continue;
    const seq = (seqs.get(at) ?? 0) + 1;
    seqs.set(at, seq);
    out.push({
      partNo: at + 1,
      seq,
      kind: block.kind,
      tool: block.tool,
      locale,
      value: block.value,
      rendered,
      road: block.road,
      source: block.source,
    });
  }
  return out;
}

/** The blocks the model was given and did not place — for the log. */
export function unplaced(blocks: readonly ToolBlock[], used: RenderedTurn['used']): string[] {
  const placed = new Set(used.map((u) => u.block.ref));
  return blocks.filter((b) => !placed.has(b.ref)).map((b) => placeholderOf(b.ref));
}
