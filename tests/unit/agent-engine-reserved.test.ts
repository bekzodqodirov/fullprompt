import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { TASK_ORIGINS } from '../../src/modules/platform/tasks/service';
import { RUN_TRIGGERS } from '../../src/modules/wms/agent/anchor-clock';
import { CASE_KINDS } from '../../src/modules/wms/agent/cases';
import { DRAFT_KINDS } from '../../src/modules/wms/agent/drafts';
import { PART_KINDS } from '../../src/modules/wms/agent/turn';

/**
 * What later stages were PROMISED (docs/ai-toliq/qurish/STAGE-1B-1C.md §3.2, §7; COVERAGE.md §C.5): 0159 re-made
 * every CHECK a later stage hits ONCE, so the database already admits values no code may write yet — a reserved run
 * trigger, draft kind, outbox part kind, case kind and the task origin `agent`. This file keeps `src/` and `scripts/`
 * from writing one before its stage; the stage that takes a value moves it from `RESERVED` into the code's own list in
 * the same change.
 *
 * NEVER a grep for the bare words: `greeting` is a draft CATEGORY and a `waited` value today, `complaint` a category
 * and 1a's gate refusal, `file`, `first`, `agent`, `timer` ordinary words, and stage 2 writes `origin: 'reading'` on
 * ITS tables while `reading` stays a reserved TRIGGER. So the fence is per COLUMN, three ways:
 *
 *   (1) the migration's list for the column (read off the LAST migration that made the constraint — never restated)
 *       minus the code's own closed list for it is EXACTLY the reserved list, value for value;
 *   (2) every drizzle writer of the table (`.insert(T).values`, `.update(T).set`, `onConflictDoUpdate({set})`) that
 *       names the column writes a literal on the code's list — or an expression typed by that list, on a COUNTED list
 *       of sites — and a writer this file cannot read (a spread, a row built elsewhere) is counted too;
 *   (3) a raw-SQL statement that writes the column (`INSERT INTO T (…col…)`, `UPDATE T SET col =`) is on a counted
 *       list, and carries no reserved literal.
 *
 * A count that moves is a NEW writer of the column: read it, and either it writes the code's list (raise the count,
 * with the reason beside it) or it writes a reserved value early (the defect this file exists for).
 */

const root = join(__dirname, '..', '..');
const migrationsDir = join(root, 'src/modules/platform/db/migrations');

interface ColumnFence {
  /** SQL table and column. */
  table: string;
  column: string;
  /** The drizzle table identifier and the column's property name on it. */
  drizzle: string;
  prop: string;
  /**
   * The column is SQL-only (not declared on the drizzle table, read through `to_jsonb`): drizzle cannot write it at
   * all — an object key it does not know is dropped — so only raw SQL can, and (2) does not apply.
   */
  sqlOnly?: true;
  constraint: string;
  /** The code's own closed list for the column. */
  code: readonly string[];
  /** value → the stage that writes it first (COVERAGE.md §C.5), or «none planned». */
  reserved: Record<string, string>;
  /** file → drizzle writes whose value is an EXPRESSION typed by the code's list (not a literal), with the reason. */
  typed: Record<string, { n: number; why: string }>;
  /** file → drizzle writes this file cannot read (a spread, a row built elsewhere), with the reason. */
  opaque: Record<string, { n: number; why: string }>;
  /** file → raw-SQL statements that write the column, with the reason. */
  raw: Record<string, { n: number; why: string }>;
}

const FENCES: ColumnFence[] = [
  {
    table: 'agent_runs',
    column: 'trigger',
    drizzle: 'agentRuns',
    prop: 'trigger',
    constraint: 'agent_runs_trigger_check',
    code: RUN_TRIGGERS,
    reserved: {
      channel: '7',
      followup: '8',
      campaign: '8',
      reading: 'none planned (stage 2 bills a reading on its own table)',
      act_result: 'none planned',
      staff_event: 'none planned',
      timer: 'none planned',
    },
    typed: {
      'src/modules/wms/agent/run.ts': {
        n: 2,
        why: '`runOwnerTriggered`’s refusal row and its reservation write `input.trigger: OwnerTrigger` (⊂ RUN_TRIGGERS)',
      },
    },
    opaque: {
      'src/modules/wms/agent/run.ts': {
        n: 2,
        why: 'each run’s `finally` writes `{ ...settle }`, typed `RunSettle` — the row minus its trigger (pinned below)',
      },
    },
    raw: {},
  },
  {
    table: 'agent_drafts',
    column: 'kind',
    drizzle: 'agentDrafts',
    prop: 'kind',
    constraint: 'agent_drafts_kind_check',
    code: DRAFT_KINDS,
    reserved: { followup: '8', greeting: '8', reminder: 'none planned (a reminder is a `followup` draft)' },
    typed: {
      'src/modules/wms/agent/drafts.ts': { n: 1, why: '`createDraft` writes `NewDraft.kind: DraftKind`' },
    },
    opaque: {},
    raw: {},
  },
  {
    table: 'agent_outbox',
    column: 'part_kind',
    drizzle: 'agentOutbox',
    prop: 'partKind',
    sqlOnly: true,
    constraint: 'agent_outbox_part_kind_check',
    code: PART_KINDS,
    reserved: { first: '8' },
    typed: {},
    opaque: {},
    raw: {
      'src/modules/wms/agent/outbox-parts.ts': {
        n: 2,
        why: '`insertTurnRows` binds each part’s kind through `parsePartKind` (the code’s list); `insertFileRow` binds its own, typed `PartKind`',
      },
    },
  },
  {
    table: 'agent_cases',
    column: 'kind',
    drizzle: 'agentCases',
    prop: 'kind',
    constraint: 'agent_cases_kind_check',
    code: CASE_KINDS,
    // DELIBERATE EDIT (stage 3a kernel): 'complaint' and 'handover' left this list for `CASE_KINDS` with the stage that writes them.
    reserved: {},
    typed: {
      'src/modules/wms/agent/cases.ts': { n: 1, why: '`openCase` writes `OpenCaseInput.kind: CaseKind`, checked again at run time' },
    },
    opaque: {},
    raw: {},
  },
  {
    table: 'tasks',
    column: 'origin',
    drizzle: 'tasks',
    prop: 'origin',
    constraint: 'tasks_origin_check',
    code: TASK_ORIGINS,
    // DELIBERATE EDIT (stage 3a kernel): 'agent' is written since 3a (a call-back or a pickup the machine asked a person for).
    reserved: {},
    typed: {
      'src/modules/platform/tasks/service.ts': {
        n: 2,
        why: '`createTask` writes `making.origin: TaskOrigin`; a series’ next occurrence copies `before.origin`',
      },
    },
    opaque: {},
    raw: {},
  },
];

// ---------------------------------------------------------------------------------------------------------------
// (1) The migration's list, read off the LAST migration (journal order) that made the constraint.

const journal = JSON.parse(readFileSync(join(migrationsDir, 'meta/_journal.json'), 'utf8')) as {
  entries: { idx: number; tag: string }[];
};
const migrations = [...journal.entries]
  .sort((a, b) => a.idx - b.idx)
  .map((e) => ({ tag: e.tag, sql: readFileSync(join(migrationsDir, `${e.tag}.sql`), 'utf8') }));

/** The values `CONSTRAINT "<name>" CHECK (… IN ('a', 'b', …))` admits, in the last migration that made it. */
function checkList(constraint: string): { tag: string; values: string[] } {
  const made = new RegExp(`CONSTRAINT\\s+"${constraint}"\\s+CHECK\\s*\\(`, 'u');
  for (const m of [...migrations].reverse()) {
    const hit = made.exec(m.sql);
    if (!hit) continue;
    const list = /\bIN\s*\(([^)]*)\)/u.exec(m.sql.slice(hit.index))?.[1] ?? '';
    return { tag: m.tag, values: [...list.matchAll(/'([^']*)'/gu)].map((v) => v[1]!) };
  }
  throw new Error(`no migration makes ${constraint}`);
}

const sorted = (xs: Iterable<string>) => [...xs].sort();

describe('(1) the migration’s list minus the code’s is exactly what later stages were promised', () => {
  it.each(FENCES.map((f) => [`${f.table}.${f.column}`, f] as const))('%s', (_name, f) => {
    const { tag, values } = checkList(f.constraint);
    expect(tag, 'the reserved values were born in 0159').toMatch(/^0159_/u);
    // The code never writes what the database refuses…
    for (const v of f.code) expect(values, `${v} is on the code’s list and not in ${f.constraint}`).toContain(v);
    // …a value is the code’s or reserved, never both…
    for (const v of Object.keys(f.reserved)) expect(f.code, `${v} is reserved AND on the code’s list`).not.toContain(v);
    // …and what the database admits beyond the code is the reserved list, value for value.
    const beyond = values.filter((v) => !f.code.includes(v));
    expect(sorted(beyond), `${f.constraint}: admitted beyond the code ≠ the reserved list`).toEqual(
      sorted(Object.keys(f.reserved)),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// (2) and (3): every writer of the five columns in src/ and scripts/.

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path);
    return /\.tsx?$/u.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

const files = ['src', 'scripts'].flatMap((d) => sourceFiles(join(root, d)));
const rel = (path: string) => relative(root, path).split(sep).join('/');

interface DrizzleWrite {
  file: string;
  line: number;
  fence: ColumnFence;
  /** The literal values written (a `?:` or a `??` may write several). */
  literals: string[];
  /** An expression that is no literal — typed by the code's list, counted. */
  typed: boolean;
  /** A writer whose row this file cannot read (a spread, a row built elsewhere). */
  opaque: boolean;
}

interface RawWrite {
  file: string;
  line: number;
  fence: ColumnFence;
  statement: string;
  /** The statement's column names this file cannot read (a placeholder where a column goes). */
  opaque: boolean;
}

const byDrizzle = new Map(FENCES.map((f) => [f.drizzle, f] as const));

function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  for (;;) {
    if (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x)) x = x.expression;
    else if (ts.isSatisfiesExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
    else return x;
  }
}

/** What a property's value writes: its literals, and whether some branch is an expression. */
function valueOf(e: ts.Expression): { literals: string[]; typed: boolean } {
  const x = unwrap(e);
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return { literals: [x.text], typed: false };
  if (ts.isConditionalExpression(x)) {
    const a = valueOf(x.whenTrue);
    const b = valueOf(x.whenFalse);
    return { literals: [...a.literals, ...b.literals], typed: a.typed || b.typed };
  }
  if (ts.isBinaryExpression(x) && (x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || x.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    const a = valueOf(x.left);
    const b = valueOf(x.right);
    return { literals: [...a.literals, ...b.literals], typed: a.typed || b.typed };
  }
  return { literals: [], typed: true };
}

function propName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
}

/** What a row expression writes into the column over every path through it. */
interface Writes {
  literals: string[];
  /** Some path writes an expression (no literal) — typed by the code's list, and counted. */
  typed: boolean;
  /** Some path writes what this file cannot read (a spread of a variable, a row built elsewhere, a computed key). */
  opaque: boolean;
  /** Some path leaves the column as it was. */
  unwritten: boolean;
}
const NOTHING: Writes = { literals: [], typed: false, opaque: false, unwritten: true };
const UNREADABLE: Writes = { literals: [], typed: false, opaque: true, unwritten: true };

/** One path or the other. */
function either(a: Writes, b: Writes): Writes {
  return {
    literals: [...a.literals, ...b.literals],
    typed: a.typed || b.typed,
    opaque: a.opaque || b.opaque,
    unwritten: a.unwritten || b.unwritten,
  };
}

/** `then` written after `before` — in JS the later key wins, so where `then` writes on every path it replaces `before`. */
function after(before: Writes, then: Writes): Writes {
  if (!then.unwritten) return then;
  return { ...either(before, then), unwritten: before.unwritten };
}

/** A row (or rows) given to `.values` / `.set`: what it writes into the column. */
function rowWrites(arg: ts.Expression, prop: string): Writes {
  const x = unwrap(arg);
  if (ts.isConditionalExpression(x)) return either(rowWrites(x.whenTrue, prop), rowWrites(x.whenFalse, prop));
  if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return either(NOTHING, rowWrites(x.right, prop));
  }
  if (ts.isArrayLiteralExpression(x)) {
    const empty: Writes = { literals: [], typed: false, opaque: false, unwritten: x.elements.length === 0 };
    return x.elements.reduce<Writes>((acc, el) => either(acc, ts.isSpreadElement(el) ? UNREADABLE : rowWrites(el, prop)), empty);
  }
  if (!ts.isObjectLiteralExpression(x)) return UNREADABLE;
  let state = NOTHING;
  for (const p of x.properties) {
    if (ts.isSpreadAssignment(p)) state = after(state, rowWrites(p.expression, prop));
    else if (ts.isShorthandPropertyAssignment(p) && p.name.text === prop) {
      state = { literals: [], typed: true, opaque: false, unwritten: false };
    } else if (ts.isPropertyAssignment(p) && ts.isComputedPropertyName(p.name)) state = after(state, UNREADABLE);
    else if (ts.isPropertyAssignment(p) && propName(p.name) === prop) {
      state = { ...valueOf(p.initializer), opaque: false, unwritten: false };
    }
  }
  return state;
}

/** `import { agentRuns as runs }` — the local names a file gives the five tables. */
function tableAliases(sf: ts.SourceFile): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings) continue;
    const nb = st.importClause.namedBindings;
    if (!ts.isNamedImports(nb)) continue;
    for (const el of nb.elements) {
      const imported = (el.propertyName ?? el.name).text;
      if (byDrizzle.has(imported)) aliases.set(el.name.text, imported);
    }
  }
  return aliases;
}

function drizzleWrites(file: string, sf: ts.SourceFile): DrizzleWrite[] {
  const aliases = tableAliases(sf);
  const out: DrizzleWrite[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      (node.expression.name.text === 'insert' || node.expression.name.text === 'update') &&
      node.arguments.length === 1
    ) {
      const arg = unwrap(node.arguments[0]!);
      const name = ts.isIdentifier(arg)
        ? (aliases.get(arg.text) ?? (byDrizzle.has(arg.text) ? arg.text : null))
        : ts.isPropertyAccessExpression(arg)
          ? arg.name.text
          : null;
      const fence = name ? byDrizzle.get(name) : undefined;
      if (fence) {
        // Walk the chain this call starts: `.values(…)`, `.set(…)`, `.onConflictDoUpdate({ set })`, `.returning()`…
        const rows: ts.Expression[] = [];
        let at: ts.Node = node;
        let saw = false;
        for (;;) {
          const pa = at.parent;
          if (!pa || !ts.isPropertyAccessExpression(pa) || pa.expression !== at) break;
          const call = pa.parent;
          if (!call || !ts.isCallExpression(call) || call.expression !== pa) break;
          const op = pa.name.text;
          if ((op === 'values' || op === 'set') && call.arguments[0]) {
            rows.push(call.arguments[0]);
            saw = true;
          } else if (op === 'onConflictDoUpdate' && call.arguments[0]) {
            const cfg = unwrap(call.arguments[0]);
            const set = ts.isObjectLiteralExpression(cfg)
              ? cfg.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && propName(p.name) === 'set')
              : undefined;
            if (set) rows.push(set.initializer);
            else if (!ts.isObjectLiteralExpression(cfg)) rows.push(cfg);
          }
          at = call;
        }
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        if (!saw) out.push({ file, line, fence, literals: [], typed: false, opaque: true });
        for (const r of rows) {
          const w = rowWrites(r, fence.prop);
          if (w.literals.length > 0 || w.typed || w.opaque) {
            out.push({ file, line, fence, literals: w.literals, typed: w.typed, opaque: w.opaque });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Every string and template literal's text, a `${…}` read as one NUL — what a raw statement says. */
function literalTexts(sf: ts.SourceFile): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  const visit = (node: ts.Node) => {
    let text: string | null = null;
    if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) text = node.text;
    else if (ts.isTemplateExpression(node)) text = node.head.text + node.templateSpans.map((s) => '\u0000' + s.literal.text).join('');
    if (text !== null) out.push({ text, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const word = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** Does a SET clause (or a column list) name the column at a column's position — or hide one behind a placeholder? */
function setNames(clause: string, column: string): { writes: boolean; opaque: boolean } {
  const col = new RegExp(`(?:^|,)\\s*(?:\\w+\\.)?"?${word(column)}"?\\s*=`, 'iu');
  return { writes: col.test(clause), opaque: /(?:^|,)\s*\u0000/u.test(clause) };
}

function rawWrites(file: string, sf: ts.SourceFile): RawWrite[] {
  const out: RawWrite[] = [];
  for (const { text, line } of literalTexts(sf)) {
    for (const fence of FENCES) {
      const t = word(fence.table);
      const insert = new RegExp(`\\bINSERT\\s+INTO\\s+"?${t}"?(?![\\w"])([\\s\\S]*?)(?=;|$)`, 'giu');
      for (const m of text.matchAll(insert)) {
        const rest = m[1] ?? '';
        const cols = /^\s*(?:AS\s+\w+\s*)?\(([^)]*)\)/iu.exec(rest);
        const list = cols ? setNames(cols[1]!.replace(/\s*,\s*/gu, ',').replace(/([^,]+)/gu, '$1 ='), fence.column) : null;
        const upsert = /\bDO\s+UPDATE\s+SET\s+([\s\S]*?)(?=\bWHERE\b|\bRETURNING\b|$)/iu.exec(rest);
        const onConflict = upsert ? setNames(upsert[1]!, fence.column) : { writes: false, opaque: false };
        const writes = (list?.writes ?? false) || onConflict.writes;
        const opaque = list === null || list.opaque || onConflict.opaque;
        if (writes || opaque) out.push({ file, line, fence, statement: m[0], opaque: !writes && opaque });
      }
      const update = new RegExp(
        `\\bUPDATE\\s+"?${t}"?(?![\\w"])(?:\\s+(?:AS\\s+)?(?!SET\\b)\\w+)?\\s+SET\\s+([\\s\\S]*?)(?=\\bWHERE\\b|\\bFROM\\b|\\bRETURNING\\b|;|$)`,
        'giu',
      );
      for (const m of text.matchAll(update)) {
        const s = setNames(m[1]!, fence.column);
        if (s.writes || s.opaque) out.push({ file, line, fence, statement: m[0], opaque: !s.writes && s.opaque });
      }
    }
  }
  return out;
}

const drizzle: DrizzleWrite[] = [];
const raw: RawWrite[] = [];
for (const path of files) {
  const text = readFileSync(path, 'utf8');
  const mentionsDrizzle = FENCES.some((f) => new RegExp(`\\b${f.drizzle}\\b`, 'u').test(text));
  const mentionsSql = /\b(?:INSERT\s+INTO|UPDATE)\b/iu.test(text);
  if (!mentionsDrizzle && !mentionsSql) continue;
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  if (mentionsDrizzle) drizzle.push(...drizzleWrites(rel(path), sf));
  if (mentionsSql) raw.push(...rawWrites(rel(path), sf));
}

function counts<T extends { file: string }>(rows: T[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) out[r.file] = (out[r.file] ?? 0) + 1;
  return out;
}
const numbers = (m: Record<string, { n: number }>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.n]));
const where = (rows: { file: string; line: number }[]) => rows.map((r) => `${r.file}:${r.line}`).join('\n');

const drizzleFences = FENCES.filter((f) => !f.sqlOnly);

describe('(2) every drizzle writer of a fenced column writes the code’s list', () => {
  it('a column marked SQL-only is not declared on its drizzle table (so drizzle cannot write it)', () => {
    const schema = readFileSync(join(root, 'src/modules/platform/db/schema/agent.ts'), 'utf8');
    for (const f of FENCES.filter((x) => x.sqlOnly)) {
      const start = schema.indexOf(`export const ${f.drizzle} = pgTable(`);
      expect(start, f.drizzle).toBeGreaterThan(-1);
      const end = schema.indexOf('\nexport const ', start + 1);
      const table = schema.slice(start, end === -1 ? undefined : end);
      // Declared columns are `name: kind('sql_name'…` — the column may be NAMED in a raw CHECK, never declared.
      expect(table, `${f.table}.${f.column} became a drizzle column: fence it in (2)`).not.toMatch(
        new RegExp(`\\b${f.prop}\\s*:|\\(\\s*'${f.column}'`, 'u'),
      );
    }
  });

  it('a run’s two settles cannot carry a trigger — why they are counted rather than read', () => {
    const run = readFileSync(join(root, 'src/modules/wms/agent/run.ts'), 'utf8');
    expect(run).toContain("type RunSettle = Partial<Omit<typeof agentRuns.$inferInsert, 'trigger'>>;");
    expect(run.match(/\blet settle: RunSettle = /gu)?.length).toBe(2);
    expect(run.match(/\.set\(\{ \.\.\.settle, /gu)?.length).toBe(2);
  });

  it('the scan reaches the writers it must (it is not reading an empty tree)', () => {
    // The known typed writers of four of the five columns: if the scan stopped seeing them, every «no reserved value
    // written» below would be green about nothing.
    for (const f of drizzleFences) for (const file of Object.keys(f.typed)) {
      expect(drizzle.some((w) => w.fence === f && w.file === file && w.typed), `${f.table}.${f.column} in ${file}`).toBe(true);
    }
    expect(drizzle.some((w) => w.fence.table === 'agent_runs' && w.literals.includes('inbound'))).toBe(true);
  });

  it.each(drizzleFences.map((f) => [`${f.table}.${f.column}`, f] as const))('%s: no literal off the code’s list', (_name, f) => {
    const bad = drizzle.filter((w) => w.fence === f && w.literals.some((v) => !f.code.includes(v)));
    const said = bad.map((w) => {
      const off = w.literals.filter((v) => !f.code.includes(v));
      return `${w.file}:${w.line} writes ${off.map((v) => (f.reserved[v] ? `'${v}' (reserved for stage ${f.reserved[v]})` : `'${v}'`)).join(', ')}`;
    });
    expect(said).toEqual([]);
  });

  it.each(drizzleFences.map((f) => [`${f.table}.${f.column}`, f] as const))('%s: the typed writers are the counted ones', (_name, f) => {
    const typed = drizzle.filter((w) => w.fence === f && w.typed && !w.opaque);
    expect(counts(typed), `typed writers of ${f.table}.${f.column}:\n${where(typed)}`).toEqual(numbers(f.typed));
  });

  it.each(drizzleFences.map((f) => [`${f.table}.${f.column}`, f] as const))('%s: the unreadable writers are the counted ones', (_name, f) => {
    const opaque = drizzle.filter((w) => w.fence === f && w.opaque);
    expect(counts(opaque), `writers of ${f.table} this file cannot read:\n${where(opaque)}`).toEqual(numbers(f.opaque));
  });
});

describe('(3) a raw-SQL writer of a fenced column is counted, and writes no reserved literal', () => {
  it.each(FENCES.map((f) => [`${f.table}.${f.column}`, f] as const))('%s', (_name, f) => {
    const rows = raw.filter((w) => w.fence === f);
    expect(counts(rows), `raw writers of ${f.table}.${f.column}:\n${where(rows)}`).toEqual(numbers(f.raw));
    for (const w of rows) {
      for (const v of Object.keys(f.reserved)) {
        expect(w.statement.includes(`'${v}'`), `${w.file}:${w.line} writes '${v}' (reserved for stage ${f.reserved[v]})`).toBe(false);
      }
    }
  });

  it('the raw scan sees a writer when there is one (the reader itself, on a statement made here)', () => {
    const probe = ts.createSourceFile(
      'probe.ts',
      [
        'const a = sql`UPDATE tasks t SET origin = ${x}, note = ${y} WHERE t.id = ${id}`;',
        'const b = sql`INSERT INTO agent_outbox (draft_id, part_no, part_kind, body) VALUES (${d}, 2, ${k}, ${b})`;',
        'const c = sql`UPDATE agent_drafts d SET status = \'expired\' FROM x WHERE d.kind = \'greeting\'`;',
        'const e = sql`UPDATE agent_runs SET ${patch} WHERE id = ${id}`;',
      ].join('\n'),
      ts.ScriptTarget.Latest,
      true,
    );
    const seen = rawWrites('probe.ts', probe).map((w) => `${w.fence.table}.${w.fence.column}${w.opaque ? ' (unreadable)' : ''}`);
    // `d.kind` in a WHERE is a reader, not a writer; a placeholder where a column goes is counted as unreadable.
    expect(sorted(seen)).toEqual(['agent_outbox.part_kind', 'agent_runs.trigger (unreadable)', 'tasks.origin']);
  });

  it('the drizzle scan sees through a `?:`, a `??`, a shorthand, a spread, a conditional row and a rows array', () => {
    const probe = ts.createSourceFile(
      'probe.ts',
      [
        "import { agentCases as cases } from 'x';",
        "db.insert(cases).values({ kind: a ? 'question' : 'complaint' });",
        'tx.insert(agentRuns).values([{ trigger: t ?? \'reading\' }]).onConflictDoNothing();',
        'tx.update(agentDrafts).set({ ...patch });',
        'tx.update(tasks).set({ origin }).where(x);',
        'tx.update(agentDrafts).set({ status: \'expired\' });',
        "tx.update(tasks).set(c ? { origin: 'hand' } : { status: 'done' });",
        "tx.update(agentDrafts).set({ kind: 'reply', ...(c ? { kind: 'greeting' } : {}), note: 'x' });",
        "tx.update(agentDrafts).set({ kind: 'reply', ...(c ? { status: 'a' } : { status: 'b' }) });",
        "tx.update(agentRuns).set({ trigger: 'inbound', ...row });",
        "tx.update(agentRuns).set({ ...row, trigger: 'inbound' });",
      ].join('\n'),
      ts.ScriptTarget.Latest,
      true,
    );
    const seen = drizzleWrites('probe.ts', probe).map(
      (w) => `${w.fence.table}:${w.literals.join('|')}:${w.typed ? 'typed' : ''}:${w.opaque ? 'opaque' : ''}`,
    );
    expect(seen).toEqual([
      'agent_cases:question|complaint::',
      'agent_runs:reading:typed:',
      'agent_drafts:::opaque',
      'tasks::typed:',
      'tasks:hand::',
      // A conditional spread after the key may or may not overwrite it: both values are what may be written.
      'agent_drafts:reply|greeting::',
      // …and one that never names the key leaves it alone.
      'agent_drafts:reply::',
      // A spread of a variable AFTER the key may overwrite it (unreadable); BEFORE the key, the key wins.
      'agent_runs:inbound::opaque',
      'agent_runs:inbound::',
    ]);
  });
});
