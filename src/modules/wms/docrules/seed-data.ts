import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The first content of `tnved_doc_rules`, read out of the published acts: lex.uz for Uzbekistan, the Chinese
 * ministries' announcements for export (docs/TOVAR-HUJJATLARI.md names each and what could not be opened). A seeded row
 * is unchecked, and `s: 'ours'` marks a code the act does not give. Consumed by scripts/seed.ts and the tests only.
 *
 * READ, never imported: an import makes the compiler infer a type for five thousand rows, and `pnpm typecheck` spends its heap
 * on it.
 */
interface SeedFile {
  acts: Record<string, { act: string; url: string; note: string }>;
  rows: { d: string; k: string; a: string; f: string; t: string; p: boolean; g: string; c: string; s: string; vf?: string; vt?: string }[];
}

export function docRuleSeedRows() {
  const file = join(process.cwd(), 'src/modules/wms/docrules/doc-rules.json');
  const { acts, rows } = JSON.parse(readFileSync(file, 'utf8')) as SeedFile;
  return rows.map((r) => {
    const act = acts[r.a]!;
    return {
      seedKey: `${r.d}:${r.k}:${r.a}:${r.f}-${r.t}`,
      direction: r.d,
      kind: r.k,
      codeFrom: r.f,
      codeTo: r.t,
      partial: r.p,
      goods: r.g || null,
      condition: r.c || null,
      act: act.act,
      actUrl: act.url,
      actNote: act.note || null,
      codeSource: r.s,
      validFrom: r.vf ?? null,
      validTo: r.vt ?? null,
    };
  });
}
