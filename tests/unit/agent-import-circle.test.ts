import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The machine's press (`auto-send`) reaches the VED price (`calc-price`) by a LATE import, and that only works while
 * nothing the price loads leads back to the press. Stage 3a closed that circle by accident — context → record →
 * takeover → case-card → auto-send — and the first thing to break was the test that fails the price's read on purpose:
 * the press was handed the module from inside its own loading and the forced failure never reached it.
 *
 * Static, value imports only: a type is gone at run time, and `await import()` is the way round this fence allows.
 */
const AGENT = resolve('src/modules/wms/agent');

function staticImports(file: string): string[] {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false);
  const out: string[] = [];
  for (const s of src.statements) {
    if (!ts.isImportDeclaration(s) && !ts.isExportDeclaration(s)) continue;
    if (!s.moduleSpecifier || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    if (ts.isExportDeclaration(s) ? s.isTypeOnly : s.importClause?.isTypeOnly) continue;
    const clause = ts.isImportDeclaration(s) ? s.importClause : undefined;
    const named = clause?.namedBindings;
    if (clause && !clause.name && named && ts.isNamedImports(named) && named.elements.every((e) => e.isTypeOnly)) continue;
    const spec = s.moduleSpecifier.text;
    const base = spec.startsWith('.') ? resolve(dirname(file), spec) : spec.startsWith('@/') ? resolve('src', spec.slice(2)) : null;
    const hit = base && ['.ts', '.tsx', '/index.ts'].map((e) => base + e).find(existsSync);
    if (hit) out.push(hit);
  }
  return out;
}

/** The shortest chain of static imports from one agent file to another, or null. */
function chain(from: string, to: string): string[] | null {
  const start = resolve(AGENT, from);
  const end = resolve(AGENT, to);
  const prev = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (let at = queue.shift(); at; at = queue.shift()) {
    if (at === end) {
      const out: string[] = [];
      for (let x: string | null = at; x; x = prev.get(x) ?? null) out.unshift(x.slice(AGENT.length + 1));
      return out;
    }
    for (const next of staticImports(at)) {
      if (prev.has(next)) continue;
      prev.set(next, at);
      queue.push(next);
    }
  }
  return null;
}

describe('the price and the chat’s reading never load the machine’s press', () => {
  it('the walk itself sees a chain that is there', () => {
    expect(chain('case-card.ts', 'auto-send.ts')).not.toBeNull();
  });
  it.each(['calc-price.ts', 'context.ts', 'record.ts', 'cases.ts', 'takeover.ts'])('%s', (file) => {
    expect(chain(file, 'auto-send.ts')).toBeNull();
  });
});
