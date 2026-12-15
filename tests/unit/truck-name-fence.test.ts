import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * ONE printed form for a truck's name with its plate (the owner, 2026-12-10:
 * «partiya nomi yonida mashina nomi ham korinsin … zavod reyslarida ham hudda
 * shunday»): `truckName` / `<TruckName>` (platform/text/truck-name.ts,
 * components/truck-name.tsx) — «TAS-012 [01A123BC]», omitted when blank or when
 * the code IS the plate. A surface that glues a code and a plate by hand —
 * «${code} · ${plate}», «${code} (${plate})», `[code, plate].join(' · ')` —
 * spells the truck a second way and forgets the omission rule, and nothing
 * fails: the screen just reads differently from the Excel.
 *
 * Read with TypeScript's own parser, so a comment explaining the rule is never
 * taken for a breach of it (#725). Flagged: a template literal, a `+` chain or
 * an array that is `.join`ed, in which one part names a plate (an identifier
 * or property ending in `plate`/`Plate`, or the column `vehicle_plate`) and
 * another names a code. The places that print a plate on purpose in a form of
 * their own are counted below with the reason — a new one is red until
 * somebody decides.
 */

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

const PLATE = /(?:^|[.\s(])\w*(?:plate|Plate)\b|vehicle_plate/;
const CODE = /(?:^|[.\s(])\w*(?:code|Code)\b/;

/** Each part of a glued string, as the source spells it. */
function gluedParts(node: ts.Node, file: ts.SourceFile): string[][] {
  const found: string[][] = [];
  const visit = (n: ts.Node) => {
    if (ts.isTemplateExpression(n)) {
      found.push(n.templateSpans.map((span) => span.expression.getText(file)));
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      // The outermost `+` of a chain only — its operands, flattened.
      if (!(ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
        const parts: string[] = [];
        const flat = (e: ts.Expression) => {
          if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
            flat(e.left);
            flat(e.right);
          } else parts.push(e.getText(file));
        };
        flat(n);
        found.push(parts);
      }
    } else if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === 'join' &&
      ts.isArrayLiteralExpression(n.expression.expression)
    ) {
      found.push(n.expression.expression.elements.map((e) => e.getText(file)));
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/** A glued string that puts a code and a plate side by side (each part judged on its own). */
const gluesTruck = (parts: string[]) =>
  parts.some((p) => PLATE.test(p) && !CODE.test(p)) && parts.some((p) => CODE.test(p) && !PLATE.test(p));

const HOME = 'src/modules/platform/text/truck-name.ts';

/**
 * The plate printed on purpose in a form of its own: file → [glued strings, why].
 * Plate-FIRST groups, «(plate · driver)», are the alarms' own shape (R4).
 */
const KEPT: Record<string, [number, string]> = {
  'src/modules/platform/notifications/service.ts': [
    1,
    'BatchRerouted prints the plate on a line of its own («🚛 01A123BC») under the route — the truck named twice would be noise',
  ],
  'src/modules/wms/bot/lookup.ts': [1, 'the bot’s truck answer: «Mashina: 01A123BC» on a line of its own under «🚚 CODE»'],
};

const FOUND = new Map<string, number>();
for (const path of walk('src')) {
  if (path === HOME) continue;
  const src = readFileSync(path, 'utf8');
  if (!PLATE.test(src)) continue;
  const file = ts.createSourceFile(path, src, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const n = gluedParts(file, file).filter(gluesTruck).length;
  if (n > 0) FOUND.set(path, n);
}

describe('a truck and its plate are printed through truckName alone', () => {
  it('no file glues a code and a plate by hand, beyond the counted, reasoned forms of their own', () => {
    const counted = Object.fromEntries(Object.entries(KEPT).map(([path, [n]]) => [path, n]));
    expect(Object.fromEntries(FOUND)).toEqual(counted);
  });

  it('the fence sees what it is for (a planted «code · plate» is found)', () => {
    const src = "const a = `${batch.code} · ${batch.vehiclePlate}`; const b = [row.code, row.plate].join(' · '); const c = code + ' (' + plate + ')';";
    const file = ts.createSourceFile('x.ts', src, ts.ScriptTarget.Latest, true);
    expect(gluedParts(file, file).filter(gluesTruck)).toHaveLength(3);
    // …and not what it is not for: the formatter's own call, a plate alone.
    const fine = ts.createSourceFile('y.ts', 'const d = `💰 ${truckName(row.batchCode, row.batchPlate)} — x`; const e = `🚛 ${plate}`;', ts.ScriptTarget.Latest, true);
    expect(gluedParts(fine, fine).filter(gluesTruck)).toHaveLength(0);
  });
});
