import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { OUTBOX_TOLD, OUTBOX_UNSETTLED, OUTBOX_WAITING } from '@/modules/wms/agent/outbox-parts';
import { OUTBOX_GOING } from '@/modules/wms/agent/today';

/**
 * ONE reply, SEVERAL outbox rows (stage 1b P1, plan §4.1): part 1 is queued `agent` exactly as every reply before
 * parts, parts 2… are born `parked` and released one at a time once the part before them is SENT. Every place in
 * `src/` and `scripts/` that reads, writes or stops the outbox was written when a draft had ONE row — so «the row of
 * this draft» silently became «one of its rows», and a JOIN on `draft_id` answers once per part. This file finds every
 * such place with TypeScript's own parser and makes each say, on purpose, which part it means:
 *
 *   row      — one row by its id (the send step's own row, a press on one bubble);
 *   first    — part 1 (`part_no <= 1`): the badge a stopped reply gives back;
 *   head     — the turn's head: its first unsent part, or its last part once all went (`turnStatusSql`);
 *   last     — the last part that went (`DISTINCT ON (draft_id) … DESC`, `ORDER BY sent_at DESC LIMIT 1`);
 *   turn     — every part of the draft, aggregated or listed (`string_agg`, `EXISTS`, `inArray(draftId, …)`);
 *   message  — rows not keyed by a draft: each row is a MESSAGE (the day's sends, a chat's waiting rows).
 *
 * A scalar subquery keyed by a draft with neither an aggregate nor `LIMIT 1` is RED: on a turn of three it is
 * «more than one row returned by a subquery» in production, and on a turn of one it passes every test. A
 * `LIMIT 1` keyed by a draft that orders by nothing a part has is RED too: it reads an arbitrary part.
 *
 * And the WRITERS, because a part that is never released or never stopped is a message the customer gets an hour
 * late, or after the owner took the reply back: a row leaves `parked` only through `outbox-parts.ts` (released when
 * the part before it is sent, cancelled when the part before it ended unsent); every door that stops a waiting
 * reply stops its parked parts with it (`OUTBOX_WAITING`, or a guarded `cancelDraftRows` / `cancelLaterParts` after a
 * stop of the one `agent` row); every ending of a live row that did not go cancels the parts after it.
 *
 * A pinned list below that moves is a NEW place: read it, say which part it means and why, and pin it beside the rest.
 */

const root = join(__dirname, '..', '..');
const migrationsDir = join(root, 'src/modules/platform/db/migrations');
const schemaDir = join(root, 'src/modules/platform/db/schema');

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

const STATUSES = checkList('agent_outbox_status_check');
/** A row that ended without reaching the customer: what stops every part after it (partsNet, cancelLaterParts). */
const TERMINAL_UNSENT = STATUSES.values.filter((s) => !(OUTBOX_UNSETTLED as readonly string[]).includes(s) && s !== 'sent');

/** The sets a reader or a writer may name by identifier — resolved to their values, never trusted by name. */
const KNOWN_SETS: Record<string, readonly string[]> = { OUTBOX_WAITING, OUTBOX_UNSETTLED, OUTBOX_TOLD, OUTBOX_GOING };

const schemaTexts = readdirSync(schemaDir)
  .filter((f) => f.endsWith('.ts'))
  .map((f) => readFileSync(join(schemaDir, f), 'utf8'));

/** Every drizzle table in the schema, by its identifier → its SQL name: `${agentDrafts}` in a template is `agent_drafts`. */
const PG_TABLE_SQL = new Map(
  schemaTexts.flatMap((text) => [...text.matchAll(/export const (\w+) = pgTable\(\s*'(\w+)'/gu)].map((m) => [m[1]!, m[2]!] as const)),
);
/** A `${table.column}` of one of these inside a subquery is #128's trap. */
const PG_TABLES = new Set(PG_TABLE_SQL.keys());

/**
 * The tables with a `status` column — where an unqualified `status` in raw SQL resolves (postgres takes the nearest
 * level whose tables have one). Read off the column objects; a table this misses only makes the fence stricter (its
 * `status` is then taken for an outer agent_outbox's).
 */
const STATUS_TABLES = new Set(
  schemaTexts.flatMap((text) =>
    text
      .split(/\bexport const \w+ = pgTable\(/u)
      .slice(1)
      .flatMap((chunk) => {
        const name = /^\s*'(\w+)'/u.exec(chunk)?.[1];
        const body = chunk.split(/\bexport const /u)[0]!;
        return name && /^\s{2,}status\s*:/mu.test(body) ? [name] : [];
      }),
  ),
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path);
    return /\.tsx?$/u.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

const rel = (path: string) => relative(root, path).split(sep).join('/');
const parse = (name: string, text: string) =>
  ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const OUTBOX_WORDS =
  /\bagentOutbox\b|\bagent_outbox\b|\b(?:insertTurnRows|releaseNextPart|cancelLaterParts|cancelDraftRows|partsNet|turnStatusSql|turnPartSentSql|turnReachedSql|turnTextSql|partNoOf|partNoSql|partKindSql|OUTBOX_WAITING|OUTBOX_UNSETTLED|OUTBOX_TOLD|OUTBOX_GOING|outboxTurnsFor|outboxTurnFor|outboxTurnRowsFor|outboxTurnRowFor|outboxPartColumns)\b/u;

const tree = ['src', 'scripts']
  .flatMap((d) => sourceFiles(join(root, d)))
  .map((path) => ({ name: rel(path), text: readFileSync(path, 'utf8') }))
  // The outbox by name, or a part helper or status set by name: a caller of `turnStatusSql` reads the outbox too.
  .filter(({ text }) => OUTBOX_WORDS.test(text))
  .map(({ name, text }) => parse(name, text));

function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  for (;;) {
    if (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x)) x = x.expression;
    else if (ts.isSatisfiesExpression(x) || ts.isTypeAssertionExpression(x) || ts.isAwaitExpression(x)) x = x.expression;
    else return x;
  }
}

/** The function (or type, or variable) a node stands in — what a pinned list names. */
function siteOf(node: ts.Node): string {
  let variable: string | null = null;
  for (let n = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name && ts.isIdentifier(n.name)) return n.name.text;
    if (ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) return n.name.text;
    if (!variable && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) variable = n.name.text;
  }
  return variable ?? '<module>';
}

const keyOf = (sf: ts.SourceFile, node: ts.Node) => `${sf.fileName.replace(/^src\/modules\//u, '')}::${siteOf(node)}`;
const lineOf = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

function visitAll(sf: ts.SourceFile, fn: (node: ts.Node) => void) {
  const walk = (n: ts.Node) => {
    fn(n);
    ts.forEachChild(n, walk);
  };
  walk(sf);
}

const opensScope = (n: ts.Node) =>
  ts.isBlock(n) ||
  ts.isSourceFile(n) ||
  ts.isModuleBlock(n) ||
  ts.isCaseBlock(n) ||
  ts.isCatchClause(n) ||
  ts.isForStatement(n) ||
  ts.isForOfStatement(n) ||
  ts.isForInStatement(n) ||
  ts.isFunctionLike(n);
const within = (inner: ts.Node, outer: ts.Node) => inner.pos >= outer.pos && inner.end <= outer.end;

/**
 * The initializer of the `NAME` a reference at `from` sees: the declaration whose scope holds `from`, innermost first.
 * A parameter or a destructured name of that name shadows it — null, never the module's const of the same name.
 * undefined: nothing in this file declares it (an import, or a global).
 */
function localInit(sf: ts.SourceFile, name: string, from: ts.Node): ts.Expression | null | undefined {
  let best: { scope: ts.Node; init: ts.Expression | null } | null = null;
  visitAll(sf, (n) => {
    const named = (ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name) && n.name.text === name;
    if (!named) return;
    let scope: ts.Node = n.parent;
    if (!ts.isParameter(n)) while (scope.parent && !opensScope(scope)) scope = scope.parent;
    if (!within(from, scope)) return;
    if (!best || within(scope, best.scope)) best = { scope, init: ts.isVariableDeclaration(n) ? (n.initializer ?? null) : null };
  });
  const seen = best as { init: ts.Expression | null } | null;
  return seen ? seen.init : undefined;
}

/** `(s) => s` or `(s) => sql\`${s}\``: a `.map` that keeps each value as it is. */
function keepsEach(cb: ts.Expression | undefined): boolean {
  const f = cb ? unwrap(cb) : null;
  if (!f || !(ts.isArrowFunction(f) || ts.isFunctionExpression(f)) || f.parameters.length !== 1) return false;
  const param = f.parameters[0]!.name;
  if (!ts.isIdentifier(param)) return false;
  let body: ts.Node = f.body;
  if (ts.isBlock(body)) {
    const only = body.statements.length === 1 ? body.statements[0]! : null;
    if (!only || !ts.isReturnStatement(only) || !only.expression) return false;
    body = only.expression;
  }
  const b = unwrap(body as ts.Expression);
  if (ts.isIdentifier(b)) return b.text === param.text;
  if (!ts.isTaggedTemplateExpression(b) || b.tag.getText() !== 'sql' || !ts.isTemplateExpression(b.template)) return false;
  const t = b.template;
  const span = t.templateSpans.length === 1 ? t.templateSpans[0]! : null;
  const value = span ? unwrap(span.expression) : null;
  return t.head.text === '' && !!span && span.literal.text === '' && !!value && ts.isIdentifier(value) && value.text === param.text;
}

/**
 * The statuses an expression names: a literal, an array of literals and spreads, a known set, a local const, or
 * `sql.join(X.map(…))` over one of those. null: this file cannot read it (counted, never trusted).
 */
function resolveSet(sf: ts.SourceFile, e: ts.Expression, depth = 0): string[] | null {
  if (depth > 4) return null;
  const x = unwrap(e);
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return [x.text];
  if (ts.isArrayLiteralExpression(x)) {
    const out: string[] = [];
    for (const el of x.elements) {
      const v = resolveSet(sf, ts.isSpreadElement(el) ? el.expression : el, depth + 1);
      if (!v) return null;
      out.push(...v);
    }
    return out;
  }
  if (ts.isIdentifier(x)) {
    const init = localInit(sf, x.text, x);
    if (init) return resolveSet(sf, init, depth + 1);
    if (init === null) return null;
    // Not declared in this file: one of the sets this fence knows, imported by its own name — or nothing it can read.
    return KNOWN_SETS[x.text] ? [...KNOWN_SETS[x.text]!] : null;
  }
  if (ts.isCallExpression(x)) {
    const callee = x.expression.getText(sf).replace(/\s+/gu, '');
    if (callee === 'sql.join' && x.arguments[0]) return resolveSet(sf, x.arguments[0], depth + 1);
    if (ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === 'map' && keepsEach(x.arguments[0])) {
      return resolveSet(sf, x.expression.expression, depth + 1);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Raw SQL: a template rendered with each `${…}` as one token — `${agentOutbox}` as the table's name, anything else
// as `‹its text›` (parentheses and quotes swapped for look-alikes, so a token never opens a group or a string).

interface Rendered {
  text: string;
  /** Inside a SQL '…' string: a paren or a word there is not SQL. */
  quoted: boolean[];
  spans: { at: number; expr: ts.Expression; token: string }[];
}

function tokenOf(sf: ts.SourceFile, e: ts.Expression): string {
  const x = unwrap(e);
  // `${agentOutbox}` and every other `${table}` render as the table's own name — what postgres reads there.
  if (ts.isIdentifier(x) && PG_TABLE_SQL.has(x.text)) return PG_TABLE_SQL.get(x.text)!;
  const text = x
    .getText(sf)
    .replace(/`(?:[^`\\]|\\.)*`/gu, '`…`')
    .replace(/agent_outbox/gu, 'agent·outbox')
    .replace(/\s+/gu, ' ')
    .replace(/\(/gu, '⦅')
    .replace(/\)/gu, '⦆')
    .replace(/'/gu, 'ʼ');
  return `‹${text}›`;
}

type Literal = ts.TemplateExpression | ts.NoSubstitutionTemplateLiteral | ts.StringLiteral;

function render(sf: ts.SourceFile, node: Literal): Rendered {
  let text = ts.isTemplateExpression(node) ? node.head.text : node.text;
  const spans: Rendered['spans'] = [];
  if (ts.isTemplateExpression(node)) {
    for (const s of node.templateSpans) {
      const token = tokenOf(sf, s.expression);
      spans.push({ at: text.length, expr: s.expression, token });
      text += token + s.literal.text;
    }
  }
  // SQL comments out, positions kept.
  text = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//gu, (m) => ' '.repeat(m.length));
  // By code UNIT, as every index into `text` is: a character outside the BMP is two of them.
  const quoted: boolean[] = [];
  let inside = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "'") {
      quoted.push(true);
      inside = !inside;
    } else quoted.push(inside);
  }
  return { text, quoted, spans };
}

/** The innermost parenthesised group around `at` (both parens), or null at the top of the statement. */
function groupAround(r: Rendered, at: number): { lo: number; hi: number } | null {
  let depth = 0;
  let lo = -1;
  for (let i = at - 1; i >= 0; i--) {
    if (r.quoted[i]) continue;
    const c = r.text[i];
    if (c === ')') depth++;
    else if (c === '(') {
      if (depth === 0) {
        lo = i;
        break;
      }
      depth--;
    }
  }
  if (lo < 0) return null;
  depth = 0;
  for (let i = lo + 1; i < r.text.length; i++) {
    if (r.quoted[i]) continue;
    const c = r.text[i];
    if (c === '(') depth++;
    else if (c === ')') {
      if (depth === 0) return { lo, hi: i };
      depth--;
    }
  }
  return { lo, hi: r.text.length - 1 };
}

/** Every enclosing group of `at`, innermost first. */
function groupsAround(r: Rendered, at: number): { lo: number; hi: number }[] {
  const out: { lo: number; hi: number }[] = [];
  for (let g = groupAround(r, at); g; g = groupAround(r, g.lo)) out.push(g);
  return out;
}

/** A group's text with every nested `(SELECT …)` folded to `⟨sub⟩` — what THIS level of the statement says. */
function levelText(r: Rendered, g: { lo: number; hi: number } | null): string {
  const lo = g ? g.lo + 1 : 0;
  const hi = g ? g.hi : r.text.length;
  let out = '';
  for (let i = lo; i < hi; i++) {
    if (!r.quoted[i] && r.text[i] === '(' && /^\(\s*SELECT\b/iu.test(r.text.slice(i, i + 40))) {
      let depth = 0;
      let j = i;
      for (; j < hi; j++) {
        if (r.quoted[j]) continue;
        if (r.text[j] === '(') depth++;
        else if (r.text[j] === ')' && --depth === 0) break;
      }
      out += '⟨sub⟩';
      i = j;
    } else out += r.text[i];
  }
  return out;
}

const SQL_WORDS = new Set(
  'WHERE ON JOIN LEFT RIGHT INNER FULL CROSS GROUP ORDER LIMIT SET USING AND OR NATURAL LATERAL UNION HAVING WINDOW RETURNING OFFSET FOR AS SELECT'.split(' '),
);

/** The table names and aliases a level brings in (`FROM t a`, `JOIN t AS a`, `UPDATE t a`). */
function localsOf(level: string): Set<string> {
  const out = new Set<string>();
  for (const m of level.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(?:LATERAL\s+)?(\w+|⟨sub⟩)(?:\s+(?:AS\s+)?(\w+))?/giu)) {
    if (m[1] && m[1] !== '⟨sub⟩') out.add(m[1]);
    if (m[2] && !SQL_WORDS.has(m[2].toUpperCase())) out.add(m[2]);
  }
  return out;
}

const OPERAND = String.raw`(?:‹[^›]*›|\w+)(?:\.\w+)*(?:::\w+)?`;

/** Does this level pick rows by ONE draft named from outside it (`x.draft_id = ‹id›`, `= o.draft_id` of an outer row)? */
function keyedByDraft(level: string): boolean {
  const locals = localsOf(level);
  const fromOutside = (operand: string) => {
    if (operand.startsWith('‹')) return true;
    const head = operand.split('.')[0]!;
    return operand.includes('.') && !locals.has(head);
  };
  const local = (q: string | undefined) => !q || locals.has(q);
  for (const m of level.matchAll(new RegExp(String.raw`(?:\b(\w+)\.)?\bdraft_id\s*=\s*(${OPERAND})`, 'gu'))) {
    if (local(m[1]) && fromOutside(m[2]!)) return true;
  }
  for (const m of level.matchAll(new RegExp(String.raw`(${OPERAND})\s*=\s*(?:\b(\w+)\.)?\bdraft_id\b`, 'gu'))) {
    if (local(m[2]) && fromOutside(m[1]!)) return true;
  }
  return false;
}

const AGGREGATE = /\b(?:count|sum|max|min|avg|string_agg|json_agg|jsonb_agg|array_agg|bool_or|bool_and|every)\s*\(/iu;

/** Which part a raw read of agent_outbox at `at` means. */
function rawGrain(r: Rendered, at: number): string {
  const g = groupAround(r, at);
  const level = levelText(r, g);
  const before = g ? r.text.slice(0, g.lo).trimEnd() : '';
  const word = /(\w+)$/u.exec(before)?.[1]?.toUpperCase() ?? '';
  const context = !g ? 'top' : ['EXISTS', 'IN', 'ARRAY', 'ANY'].includes(word) ? 'exists' : ['FROM', 'JOIN', 'LATERAL', 'AS'].includes(word) ? 'table' : 'scalar';
  const orderBy = /\bORDER\s+BY\b([\s\S]*?)(?:\bLIMIT\b|\bOFFSET\b|$)/iu.exec(level)?.[1] ?? '';
  const limitOne = /\bLIMIT\s+1\b/iu.test(level);
  const aggregate = AGGREGATE.test(level);
  if (keyedByDraft(level)) {
    if (aggregate || context === 'exists') return 'turn';
    if (limitOne && /partNoOf|part_no|partNoSql/u.test(orderBy)) return 'head';
    if (limitOne && /\b(?:sent_at|tg_message_id)\b[^,]*\bDESC\b/iu.test(orderBy)) return 'last';
    if (limitOne) return 'RED: one part of the turn, ordered by nothing a part has';
    if (context === 'scalar') return 'RED: a scalar subquery over every part of the turn';
    return 'turn';
  }
  if (/\bDISTINCT\s+ON\s*\([^)]*\bdraft_id\b[^)]*\)/iu.test(level) && /\bDESC\b/iu.test(orderBy)) return 'last';
  if (/\bGROUP\s+BY\b[^⟨]*\bdraft_id\b/iu.test(level) || /\(\s*DISTINCT\s+(?:\w+\.)?draft_id\b/iu.test(level)) return 'turn';
  return 'message';
}

/** How a raw literal names agent_outbox at `at`. */
function kindAt(r: Rendered, at: number): string {
  const before = r.text.slice(0, at);
  const after = r.text.slice(at + 'agent_outbox'.length);
  if (r.text.trim() === 'agent_outbox') return 'NAME';
  if (/\.\s*$/u.test(before)) return `QUALIFIED:${/(\w+)\.\s*$/u.exec(before)?.[1] ?? '?'}`;
  if (/^\s*\./u.test(after)) return 'COLUMN';
  if (/\bDELETE\s+FROM\s*$/iu.test(before)) return 'DELETE';
  if (/\bFROM\s*$/iu.test(before)) return /^\s+(?:AS\s+)?\w+\s*,|^\s*,/iu.test(after) ? 'COMMA' : 'FROM';
  if (/\bJOIN\s*$/iu.test(before)) return 'JOIN';
  if (/\bUPDATE\s*$/iu.test(before)) return 'UPDATE';
  if (/\bINSERT\s+INTO\s*$/iu.test(before)) return 'INSERT';
  if (/,\s*$/u.test(before)) return 'COMMA';
  return 'OTHER';
}

const isWrite = (text: string) => /\b(?:UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+agent_outbox\b/iu.test(text);

/** The tables a level brings in, by the name a column would qualify them with (`FROM agent_outbox o` → o ↦ agent_outbox). */
function bindingsOf(level: string): Map<string, string> {
  const out = new Map<string, string>();
  const item = String.raw`(?:ONLY\s+)?(?:LATERAL\s+)?(?:\w+\.)?(?:\w+|⟨sub⟩)(?:\s+(?:AS\s+)?\w+)?`;
  for (const m of level.matchAll(new RegExp(String.raw`\b(?:FROM|JOIN|UPDATE)\s+(${item}(?:\s*,\s*${item})*)`, 'giu'))) {
    for (const part of m[1]!.split(',')) {
      const p = /^\s*(?:ONLY\s+)?(?:LATERAL\s+)?(?:\w+\.)?(\w+|⟨sub⟩)(?:\s+(?:AS\s+)?(\w+))?\s*$/iu.exec(part);
      if (!p) continue;
      const alias = p[2] && !SQL_WORDS.has(p[2].toUpperCase()) ? p[2] : null;
      out.set(alias ?? p[1]!, p[1]!);
    }
  }
  return out;
}

/** [lo, hi) with every parenthesised group inside it folded to `⟨⟩`: what that stretch says at its own level. */
function flat(r: Rendered, lo: number, hi: number): string {
  let out = '';
  for (let i = lo; i < hi; i++) {
    if (r.quoted[i]) out += ' ';
    else if (r.text[i] === '(') {
      let depth = 0;
      let j = i;
      for (; j < hi; j++) {
        if (r.quoted[j]) continue;
        if (r.text[j] === '(') depth++;
        else if (r.text[j] === ')' && --depth === 0) break;
      }
      out += '⟨⟩';
      i = j;
    } else out += r.text[i];
  }
  return out;
}

/** The clause a position stands in: the last clause word before it, at its own level or the nearest one around. */
function clauseAt(r: Rendered, at: number): string {
  let hi = at;
  for (const g of [...groupsAround(r, at), null]) {
    const lo = g ? g.lo + 1 : 0;
    const hit = [...flat(r, lo, hi).matchAll(/\b(SELECT|DISTINCT\s+ON|WHERE|ON|HAVING|SET|RETURNING|GROUP\s+BY|ORDER\s+BY|VALUES|USING|FROM|JOIN)\b/giu)].pop();
    if (hit) return hit[1]!.toUpperCase().replace(/\s+/gu, ' ');
    if (!g) break;
    hi = g.lo;
  }
  return 'NONE';
}

/**
 * Which table a `status` at `at` belongs to, the way postgres resolves it: a qualifier names the nearest level that
 * brings it in; a bare name, the nearest level with a table that HAS a status column. 'unknown': a derived table, or a
 * qualifier no level brings in.
 */
function tableOfStatus(r: Rendered, at: number, qualifier: string | undefined): string | null {
  for (const g of [...groupsAround(r, at), null]) {
    const tables = bindingsOf(levelText(r, g));
    if (qualifier !== undefined) {
      if (tables.has(qualifier)) return tables.get(qualifier) === '⟨sub⟩' ? 'unknown' : tables.get(qualifier)!;
    } else {
      const here = [...tables.values()];
      if (here.includes('agent_outbox')) return 'agent_outbox';
      if (here.includes('⟨sub⟩')) return 'unknown';
      const other = here.find((t) => STATUS_TABLES.has(t));
      if (other) return other;
    }
    if (!g) break;
  }
  return qualifier === undefined ? null : 'unknown';
}

/** The span a token at `pos` stands for. */
const spanAt = (r: Rendered, pos: number) => r.spans.find((s) => s.at === pos) ?? null;

/** The values a filter compares a status against, from the text after (and before) it — 'skip' when it filters nothing positively. */
function filterValues(sf: ts.SourceFile, r: Rendered, at: number, end: number): string[] | null | 'skip' {
  const token = (pos: number) => {
    const s = spanAt(r, pos);
    return s ? resolveSet(sf, s.expr) : null;
  };
  const before = r.text.slice(0, at);
  if (/\bNOT\s*$/iu.test(before)) return 'skip';
  const lhs = /'(\w+)'\s*=\s*$/u.exec(before);
  if (lhs) return [lhs[1]!];
  const after = r.text.slice(end);
  let m = /^\s*=\s*'(\w+)'/u.exec(after);
  if (m) return [m[1]!];
  m = /^(\s*=\s*ANY\s*\(\s*)(‹[^›]*›)(?:::\w+(?:\[\])?)?\s*\)/iu.exec(after);
  if (m) return token(end + m[1]!.length);
  m = /^(\s*=\s*)(‹[^›]*›)/u.exec(after);
  if (m) return token(end + m[1]!.length);
  if (/^\s*(?:<>|!=|NOT\s+IN\b|IS\s+DISTINCT\b)/iu.test(after)) return 'skip';
  m = /^\s*IN\s*\(/iu.exec(after);
  if (!m) return null;
  const open = end + m[0].length - 1;
  let close = -1;
  for (let i = open, depth = 0; i < r.text.length; i++) {
    if (r.quoted[i]) continue;
    if (r.text[i] === '(') depth++;
    else if (r.text[i] === ')' && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close < 0) return null;
  // Items split on the commas outside a string and outside a token (`‹sql.join⦅…, …⦆›` is ONE item).
  const values: string[] = [];
  let from = open + 1;
  let inToken = false;
  const item = (lo: number, hi: number): boolean => {
    const text = r.text.slice(lo, hi);
    const lit = /^\s*'(\w+)'\s*$/u.exec(text);
    const tok = lit ? null : /^(\s*)(‹[^›]*›)(?:::\w+)?\s*$/u.exec(text);
    const v = lit ? [lit[1]!] : tok ? token(lo + tok[1]!.length) : null;
    if (v) values.push(...v);
    return v !== null;
  };
  for (let i = open + 1; i <= close; i++) {
    if (r.text[i] === '‹') inToken = true;
    else if (r.text[i] === '›') inToken = false;
    else if (i === close || (r.text[i] === ',' && !inToken && !r.quoted[i])) {
      if (!item(from, i)) return null;
      from = i + 1;
    }
  }
  return values;
}

/**
 * The positive status filters a raw read puts on agent_outbox's rows — `o.status = 'x'`, `status IN (…)`, `= ANY(‹set›)`,
 * a token `‹agentOutbox.status›` — in WHERE / ON / HAVING, at whatever level. null: a filter this file cannot read.
 */
function rawStatusSets(sf: ts.SourceFile, r: Rendered): (string[] | null)[] {
  const out: (string[] | null)[] = [];
  const hits: { at: number; end: number; qualifier: string | undefined; table: string | null }[] = [];
  const inToken = (i: number) => r.spans.some((s) => i > s.at && i < s.at + s.token.length);
  for (const m of r.text.matchAll(/(?<![\w.‹])(?:(\w+)\.)?status\b/gu)) {
    if (r.quoted[m.index] || inToken(m.index)) continue;
    hits.push({ at: m.index, end: m.index + m[0].length, qualifier: m[1], table: tableOfStatus(r, m.index, m[1]) });
  }
  for (const s of r.spans) {
    if (s.token === '‹agentOutbox.status›') hits.push({ at: s.at, end: s.at + s.token.length, qualifier: '#', table: 'agent_outbox' });
  }
  for (const h of hits) {
    if (h.table !== 'agent_outbox' && h.table !== 'unknown') continue;
    if (!['WHERE', 'ON', 'HAVING'].includes(clauseAt(r, h.at))) continue;
    if (h.table === 'unknown') {
      out.push(null);
      continue;
    }
    const v = filterValues(sf, r, h.at, h.end);
    if (v !== 'skip') out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Drizzle: the chain a call starts (`db.select(…).from(agentOutbox).where(…)…`, `tx.update(agentOutbox).set(…)…`).

interface Chain {
  top: ts.Expression;
  ops: Map<string, ts.Expression[]>;
}

function chainFrom(call: ts.CallExpression): Chain {
  const ops = new Map<string, ts.Expression[]>();
  let at: ts.Expression = call;
  for (;;) {
    const pa = at.parent;
    if (!pa || !ts.isPropertyAccessExpression(pa) || pa.expression !== at) break;
    const next = pa.parent;
    if (!next || !ts.isCallExpression(next) || next.expression !== pa) break;
    ops.set(pa.name.text, [...(ops.get(pa.name.text) ?? []), ...next.arguments]);
    at = next;
  }
  return { top: at, ops };
}

const textOf = (sf: ts.SourceFile, xs: ts.Expression[] | undefined) => (xs ?? []).map((x) => x.getText(sf)).join(' ');

/** The names a statement binds the chain's result to (`const [hit] =`, `const moved =`). */
function boundNames(node: ts.Node): string[] {
  let n: ts.Node = node;
  while (n.parent && (ts.isAwaitExpression(n.parent) || ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent))) n = n.parent;
  const d = n.parent;
  if (!d || !ts.isVariableDeclaration(d) || d.initializer !== n) return [];
  if (ts.isIdentifier(d.name)) return [d.name.text];
  return d.name.elements.flatMap((el) => (ts.isBindingElement(el) && ts.isIdentifier(el.name) ? [el.name.text] : []));
}

/** Is the chain's result one row (`const [x] =`, `.limit(1)`, `(await …)[0]`)? */
function singleRow(chain: Chain, sf: ts.SourceFile): boolean {
  if (/^\s*1\s*$/u.test(textOf(sf, chain.ops.get('limit')))) return true;
  let n: ts.Node = chain.top;
  while (n.parent && (ts.isAwaitExpression(n.parent) || ts.isParenthesizedExpression(n.parent))) n = n.parent;
  const p = n.parent;
  if (p && ts.isVariableDeclaration(p) && p.initializer === n && ts.isArrayBindingPattern(p.name)) return true;
  return !!p && ts.isElementAccessExpression(p) && p.expression === n && p.argumentExpression.getText(sf) === '0';
}

/**
 * The status sets a drizzle condition puts on agentOutbox's rows: `eq`/`inArray` as named, `ne`/`notInArray` as the
 * rest of the CHECK's list. null — never a guess — for one under `or(…)`/`not(…)`, any other comparison, or a `sql`
 * template that says `status`: an OR'd cancel would otherwise intersect to nothing and pass every law vacuously.
 * Follows a local const one level, as `conditionColumns` does.
 */
function drizzleStatusSets(sf: ts.SourceFile, conds: ts.Expression[], depth = 0): (string[] | null)[] {
  const out: (string[] | null)[] = [];
  const walk = (n: ts.Node, under: boolean) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const fn = n.expression.text;
      const first = n.arguments[0] ? unwrap(n.arguments[0]).getText(sf).replace(/\s+/gu, '') : '';
      if (first === 'agentOutbox.status') {
        const v = n.arguments.length === 2 ? resolveSet(sf, n.arguments[1]!) : null;
        if (under || !v) out.push(null);
        else if (fn === 'eq' || fn === 'inArray') out.push(v);
        else if (fn === 'ne' || fn === 'notInArray') out.push(STATUSES.values.filter((x) => !v.includes(x)));
        else out.push(null);
        return;
      }
      if (fn === 'or' || fn === 'not') {
        ts.forEachChild(n, (c) => walk(c, true));
        return;
      }
    }
    if (ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      const r = render(sf, n);
      const says = [...r.text.matchAll(/(?<![\w.])(?:\w+\.)?status\b/gu)].some((m) => !r.quoted[m.index]);
      if (says) {
        out.push(null);
        return;
      }
    }
    if (ts.isIdentifier(n) && depth === 0 && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
      const init = localInit(sf, n.text, n);
      if (init && /\bagentOutbox\.status\b/u.test(init.getText(sf))) {
        for (const v of drizzleStatusSets(sf, [init], depth + 1)) out.push(under ? null : v);
      }
    }
    ts.forEachChild(n, (c) => walk(c, under));
  };
  for (const c of conds) walk(c, false);
  return out;
}

/** The columns a drizzle condition names on agentOutbox, following a local const one level. */
function conditionColumns(sf: ts.SourceFile, conds: ts.Expression[], depth = 0): Set<string> {
  const out = new Set<string>();
  const walk = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'agentOutbox') out.add(n.name.text);
    if (ts.isTemplateExpression(n)) {
      for (const m of render(sf, n).text.matchAll(/\bagent_outbox\.(\w+)/gu)) out.add(m[1]!.replace(/_(\w)/gu, (_s, c: string) => c.toUpperCase()));
    }
    if (ts.isIdentifier(n) && depth === 0 && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
      const init = localInit(sf, n.text, n);
      if (init && /\bagentOutbox\b/u.test(init.getText(sf))) for (const c of conditionColumns(sf, [init], depth + 1)) out.add(c);
    }
    ts.forEachChild(n, walk);
  };
  for (const c of conds) walk(c);
  return out;
}

function intersect(sets: (string[] | null)[]): string[] | 'any' | 'unreadable' {
  if (sets.some((s) => s === null)) return 'unreadable';
  if (sets.length === 0) return 'any';
  return (sets as string[][]).reduce((a, b) => a.filter((x) => b.includes(x)));
}

/** The initializer of a `const` the reference at `id` sees — a `let`, a parameter or an import is no fixed value. */
function constInit(sf: ts.SourceFile, id: ts.Identifier): ts.Expression | null {
  const init = localInit(sf, id.text, id);
  if (!init) return null;
  const decl = init.parent;
  return ts.isVariableDeclaration(decl) && ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0 ? init : null;
}

/** The properties an object a writer hands drizzle carries; `opaque`: some of it this file cannot read. */
interface Props {
  props: { name: string; value: ts.Expression }[];
  opaque: boolean;
}
const merge = (a: Props, b: Props): Props => ({ props: [...a.props, ...b.props], opaque: a.opaque || b.opaque });

/**
 * Every property a `.set(…)` / `.values(…)` argument can write: an object literal (its spreads followed through a local
 * const, as `decideDraft`'s `{ ...queued, body }`), both arms of a conditional, every element of an array of rows.
 * Anything else — a parameter, a call, a computed name — is opaque, never read as «writes nothing».
 */
function propsOf(sf: ts.SourceFile, e: ts.Expression | undefined, depth = 0): Props {
  if (!e || depth > 4) return { props: [], opaque: true };
  const x = unwrap(e);
  if (ts.isConditionalExpression(x)) return merge(propsOf(sf, x.whenTrue, depth + 1), propsOf(sf, x.whenFalse, depth + 1));
  if (ts.isIdentifier(x)) {
    const init = constInit(sf, x);
    return init ? propsOf(sf, init, depth + 1) : { props: [], opaque: true };
  }
  if (ts.isArrayLiteralExpression(x)) {
    return x.elements.reduce<Props>(
      (acc, el) => merge(acc, ts.isSpreadElement(el) ? { props: [], opaque: true } : propsOf(sf, el, depth + 1)),
      { props: [], opaque: false },
    );
  }
  if (!ts.isObjectLiteralExpression(x)) return { props: [], opaque: true };
  let out: Props = { props: [], opaque: false };
  for (const p of x.properties) {
    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name))) {
      out.props.push({ name: p.name.text, value: p.initializer });
    } else if (ts.isShorthandPropertyAssignment(p)) out.props.push({ name: p.name.text, value: p.name });
    else if (ts.isSpreadAssignment(p)) out = merge(out, propsOf(sf, p.expression, depth + 1));
    else out.opaque = true;
  }
  return out;
}

/** The literal values a written `status` can take — null when this file cannot say. */
function statusValues(sf: ts.SourceFile, e: ts.Expression, depth = 0): string[] | null {
  if (depth > 4) return null;
  const x = unwrap(e);
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return [x.text];
  if (ts.isConditionalExpression(x)) {
    const a = statusValues(sf, x.whenTrue, depth + 1);
    const b = statusValues(sf, x.whenFalse, depth + 1);
    return a && b ? [...a, ...b] : null;
  }
  if (ts.isIdentifier(x)) {
    const init = constInit(sf, x);
    return init ? statusValues(sf, init, depth + 1) : null;
  }
  return null;
}

/** What a drizzle write puts on a row: the statuses it writes, whether any of it is unreadable, every column it sets. */
interface Write {
  to: string[];
  unreadable: boolean;
  sets: string[];
}
function writeOf(sf: ts.SourceFile, arg: ts.Expression | undefined): Write {
  const p = propsOf(sf, arg);
  const statuses = p.props.filter((x) => x.name === 'status').map((x) => statusValues(sf, x.value));
  return {
    to: sorted(new Set(statuses.flatMap((s) => s ?? []))),
    unreadable: p.opaque || statuses.some((s) => s === null),
    sets: sorted(new Set(p.props.map((x) => x.name))),
  };
}

/** The statement list a statement sits in. */
function statementsAround(node: ts.Node): { list: readonly ts.Statement[]; at: number } | null {
  let s: ts.Node = node;
  for (; s.parent; s = s.parent) {
    const p = s.parent;
    if (ts.isBlock(p) || ts.isSourceFile(p) || ts.isCaseClause(p) || ts.isDefaultClause(p) || ts.isModuleBlock(p)) {
      return { list: p.statements, at: p.statements.indexOf(s as ts.Statement) };
    }
  }
  return null;
}

const calls = (node: ts.Node, names: readonly string[]): boolean => {
  let hit = false;
  const walk = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.includes(n.expression.text)) hit = true;
    if (!hit) ts.forEachChild(n, walk);
  };
  walk(node);
  return hit;
};

const exits = (s: ts.Statement): boolean =>
  ts.isReturnStatement(s) || ts.isThrowStatement(s) || (ts.isBlock(s) && s.statements.length > 0 && exits(s.statements[s.statements.length - 1]!));

/**
 * Does one of `helpers` run after the chain, in the statements that follow it — and only when the chain moved a row
 * (`if (moved.length > 0) …`, `for (… of rows) …`, or after `if (!hit) return …`)?
 */
function followedBy(chain: Chain, helpers: readonly string[]): 'guarded' | 'unguarded' | 'none' {
  const bound = boundNames(chain.top);
  const around = statementsAround(chain.top);
  if (!around) return 'none';
  const mentions = (n: ts.Node) => bound.some((b) => new RegExp(`\\b${b}\\b`, 'u').test(n.getText()));
  let gated = false;
  let seen: 'unguarded' | 'none' = 'none';
  for (const t of around.list.slice(around.at + 1)) {
    if (calls(t, helpers)) {
      const conditional =
        (ts.isIfStatement(t) && mentions(t.expression)) || ((ts.isForOfStatement(t) || ts.isForInStatement(t)) && mentions(t.expression));
      if (gated || conditional) return 'guarded';
      seen = 'unguarded';
    }
    if (ts.isIfStatement(t) && mentions(t.expression) && exits(t.thenStatement)) gated = true;
  }
  return seen;
}

// ---------------------------------------------------------------------------------------------------------------
// One pass over a source file: everything this fence pins.

const TURN_SQL = ['turnStatusSql', 'turnPartSentSql', 'turnReachedSql', 'turnTextSql'] as const;
const HELPERS = ['insertTurnRows', 'releaseNextPart', 'cancelLaterParts', 'cancelDraftRows', 'partsNet', ...TURN_SQL] as const;
const ALLOWED_IDS = new Set(['object', 'import', 'export', 'span', 'arg0:from', 'arg0:update', 'arg0:insert', 'arg0:delete']);

interface Update extends Write {
  key: string;
  line: number;
  /** The statuses the WHERE lets it move from. */
  from: string[] | 'any' | 'unreadable';
  /** The outbox columns the WHERE names. */
  columns: string[];
  follow: { cancel: ReturnType<typeof followedBy>; release: ReturnType<typeof followedBy> };
}

interface Facts {
  ids: { key: string; ctx: string; line: number }[];
  named: { key: string; kind: string; line: number }[];
  rawReads: { key: string; grain: string; line: number }[];
  rawWrites: { key: string; line: number; text: string }[];
  drizzleReads: { key: string; grain: string; line: number }[];
  /** Positive status sets on READS — Law W: one holding `agent` and not `parked` counts a turn as one part. */
  readSets: { key: string; line: number; set: string[] | null }[];
  updates: Update[];
  inserts: ({ key: string; line: number } & Write)[];
  deletes: { key: string; line: number }[];
  helperCalls: { name: string; key: string }[];
  /** #128: a drizzle column inside a subquery, or handed to a turn helper; an alias a part helper names that is not there. */
  trap128: { key: string; line: number; what: string }[];
}

function ctxOf(id: ts.Identifier): string {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.expression === id) return 'object';
  if (ts.isPropertyAccessExpression(p) && p.name === id) return 'PROPNAME';
  if (ts.isImportSpecifier(p)) return p.propertyName ? 'import-ALIASED' : 'import';
  if (ts.isExportSpecifier(p)) return p.propertyName ? 'export-ALIASED' : 'export';
  if (ts.isVariableDeclaration(p) && p.name === id) return 'declaration';
  if (ts.isQualifiedName(p) && p.left === id) return 'qualified';
  if (ts.isTemplateSpan(p) && p.expression === id) return 'span';
  if (ts.isCallExpression(p) && p.arguments[0] === id && ts.isPropertyAccessExpression(p.expression)) return `arg0:${p.expression.name.text}`;
  if (ts.isCallExpression(p) && p.arguments.includes(id)) return `ARG:${p.expression.getText()}`;
  if (ts.isParameter(p)) return 'PARAM';
  if (ts.isPropertyAssignment(p)) return 'PROPASSIGN';
  return `OTHER:${ts.SyntaxKind[p.kind]}`;
}

/** Is `${expr}` a drizzle column (`${agentDrafts.id}`) — rendered bare in a single-table query (#128)? */
const isTableColumn = (sf: ts.SourceFile, e: ts.Expression) => {
  const x = unwrap(e);
  return ts.isPropertyAccessExpression(x) && ts.isIdentifier(x.expression) && PG_TABLES.has(x.expression.text);
};

const emptyFacts = (): Facts => ({
  ids: [],
  named: [],
  rawReads: [],
  rawWrites: [],
  drizzleReads: [],
  readSets: [],
  updates: [],
  inserts: [],
  deletes: [],
  helperCalls: [],
  trap128: [],
});

function mergeFacts(fs: readonly Facts[]): Facts {
  const out = emptyFacts();
  for (const f of fs) for (const k of Object.keys(out) as (keyof Facts)[]) (out[k] as unknown[]).push(...(f[k] as unknown[]));
  return out;
}

function factsOf(sf: ts.SourceFile): Facts {
  const f = emptyFacts();
  visitAll(sf, (n) => {
    if (ts.isIdentifier(n) && n.text === 'agentOutbox') {
      const ctx = ctxOf(n);
      if (!ALLOWED_IDS.has(ctx)) f.ids.push({ key: keyOf(sf, n), ctx, line: lineOf(sf, n) });
    }

    if (ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isStringLiteral(n)) {
      const r = render(sf, n);
      const key = keyOf(sf, n);
      const line = lineOf(sf, n);
      const write = isWrite(r.text);
      if (write) f.rawWrites.push({ key, line, text: r.text.replace(/\s+/gu, ' ').trim() });
      for (const m of r.text.matchAll(/\bagent_outbox\b/gu)) {
        if (r.quoted[m.index]) {
          // `to_regclass('agent_outbox')`, `table_name = 'agent_outbox'`: a NAME, pinned like one.
          f.named.push({ key, kind: 'QUOTED', line });
          continue;
        }
        const kind = kindAt(r, m.index);
        if (kind === 'FROM' && !write) f.rawReads.push({ key, grain: rawGrain(r, m.index), line });
        else if (!['FROM', 'UPDATE', 'INSERT', 'DELETE'].includes(kind) || !write) f.named.push({ key, kind, line });
      }
      if (/\bagent_outbox\b/u.test(r.text) && !write) for (const set of rawStatusSets(sf, r)) f.readSets.push({ key, line, set });
      if (ts.isTemplateExpression(n) && /\bagent_outbox\b/u.test(r.text)) {
        const locals = new Set([...localsOf(r.text)]);
        for (const s of r.spans) {
          // H1: a drizzle column inside a `(SELECT …)` group is rendered bare by a single-table query — and binds to
          // the subquery's own table (#128). `${table}.column` says which table it means.
          if (isTableColumn(sf, s.expr) && groupsAround(r, s.at).some((g) => /^\(\s*SELECT\b/iu.test(r.text.slice(g.lo, g.lo + 40)))) {
            f.trap128.push({ key, line, what: `H1 ${s.token} inside a subquery` });
          }
          // H3: a part helper names an alias this statement brings in; a bare one never stands inside a subquery.
          const x = unwrap(s.expr);
          if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && /^(?:partNoOf|partNoSql|partKindSql)$/u.test(x.expression.text)) {
            const arg = x.arguments[0] ? unwrap(x.arguments[0]) : null;
            const alias =
              arg && ts.isStringLiteral(arg)
                ? arg.text
                : arg && ts.isCallExpression(arg) && arg.expression.getText(sf) === 'sql.raw' && arg.arguments[0] && ts.isStringLiteral(unwrap(arg.arguments[0]))
                  ? (unwrap(arg.arguments[0]) as ts.StringLiteral).text
                  : null;
            if (!arg && /\bSELECT\b/iu.test(r.text)) f.trap128.push({ key, line, what: `H3 bare ${s.token} inside a statement of its own` });
            else if (arg && (!alias || !locals.has(alias))) f.trap128.push({ key, line, what: `H3 ${s.token} names no alias of this statement` });
          }
        }
      }
    }

    if (!ts.isCallExpression(n)) return;
    if (ts.isIdentifier(n.expression) && (HELPERS as readonly string[]).includes(n.expression.text)) {
      f.helperCalls.push({ name: n.expression.text, key: keyOf(sf, n) });
      // H2: a turn helper's draft is `${table}.column` or an alias — never a drizzle column, bare or in a template.
      if ((TURN_SQL as readonly string[]).includes(n.expression.text) && n.arguments[0]) {
        let arg = unwrap(n.arguments[0]);
        if (ts.isIdentifier(arg)) arg = localInit(sf, arg.text, arg) ?? arg;
        const bad = isTableColumn(sf, arg) || (ts.isTaggedTemplateExpression(arg) && ts.isTemplateExpression(arg.template) && arg.template.templateSpans.some((s) => isTableColumn(sf, s.expression)));
        if (bad) f.trap128.push({ key: keyOf(sf, n), line: lineOf(sf, n), what: `H2 ${n.expression.text}(${arg.getText(sf)})` });
      }
    }
    if (!ts.isPropertyAccessExpression(n.expression) || n.arguments.length < 1) return;
    const op = n.expression.name.text;
    const arg0 = unwrap(n.arguments[0]!);
    if (!ts.isIdentifier(arg0) || arg0.text !== 'agentOutbox') return;
    const key = keyOf(sf, n);
    const line = lineOf(sf, n);
    const chain = chainFrom(n);
    const where = chain.ops.get('where') ?? [];
    if (op === 'from') {
      const whereText = textOf(sf, where);
      const limitText = textOf(sf, chain.ops.get('limit'));
      // `count(DISTINCT ${agentOutbox.draftId})` in the select: one per REPLY, however many parts it has.
      const select = unwrap(n.expression.expression);
      const perDraft = ts.isCallExpression(select) && /\bDISTINCT\s+\$\{\s*agentOutbox\.draftId\s*\}/u.test(textOf(sf, [...select.arguments]));
      const keyed =
        /\bagentOutbox\.draftId\b|\$\{agentOutbox\}\.draft_id\b/u.test(whereText) ||
        /\bdraftId\b/u.test(textOf(sf, chain.ops.get('groupBy'))) ||
        /\bOUTBOX_PARTS_MAX\b/u.test(limitText);
      let grain: string;
      if (/\beq\(\s*agentOutbox\.id\s*,/u.test(whereText)) grain = 'row';
      else if (perDraft) grain = 'turn';
      else if (/\bpartNo\b|\bpart_no\b|\bpartNoSql\b/u.test(whereText)) grain = 'first';
      else if (keyed && singleRow(chain, sf)) grain = /\bdesc\(/u.test(textOf(sf, chain.ops.get('orderBy'))) ? 'last' : 'RED: one part of the turn, ordered by nothing';
      else if (keyed) grain = limitText && !/\bOUTBOX_PARTS_MAX\b/u.test(limitText) ? 'RED: a turn cut by a limit that is not the turn’s' : 'turn';
      else grain = 'message';
      f.drizzleReads.push({ key, grain, line });
      for (const set of drizzleStatusSets(sf, where)) f.readSets.push({ key, line, set });
    } else if (op === 'update') {
      f.updates.push({
        key,
        line,
        ...writeOf(sf, chain.ops.get('set')?.[0]),
        from: intersect(drizzleStatusSets(sf, where)),
        columns: sorted(conditionColumns(sf, where)),
        follow: { cancel: followedBy(chain, ['cancelDraftRows', 'cancelLaterParts']), release: followedBy(chain, ['releaseNextPart']) },
      });
    } else if (op === 'insert') {
      f.inserts.push({ key, line, ...writeOf(sf, chain.ops.get('values')?.[0]) });
    } else if (op === 'delete') {
      f.deletes.push({ key, line });
    }
  });
  return f;
}

const ALL = mergeFacts(tree.map(factsOf));
const all = <K extends keyof Facts>(k: K): Facts[K] => ALL[k];

/** site → sorted list of values — the shape every pinned list below is compared in. */
function bySite<T extends { key: string }>(rows: T[], value: (r: T) => string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.key] ??= []).push(value(r));
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.sort()]));
}

// ─── The laws ───────────────────────────────────────────────────────────────────────────────────────────────────

/** A pinned site: what the fence reads there, and why that is meant. A new site, or a changed one, is red until a
 *  person writes down here which part of the turn it means. */
interface Pin {
  is: string[];
  why: string;
}
type Pins = Record<string, Pin>;
const pinned = (m: Pins) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, sorted(v.is)]));
const subset = (xs: readonly string[], of: readonly string[]) => xs.every((x) => of.includes(x));

/** Every part of a turn carries these alike — insertTurnRows writes each from the turn's own `base`, and nothing
 *  writes them again (writeBreaks) — so a door that picks waiting rows by them alone takes the whole turn or none. */
const TURN_UNIFORM = ['answersTgMessageId', 'clientId', 'draftId', 'leadId', 'managerUserId', 'peerId', 'queuedAt', 'queuedBy'];
const LIVE = ['agent', 'sending'];

/** Law W's readers that mean the waiting HEAD alone, on purpose. */
const LAW_W_EXCEPTIONS: Pins = {
  'wms/agent/outbox-store.ts::dueAgentRow': {
    is: ['agent', 'agent'],
    why: 'the pump steps one row; a parked part is never due — only the send of the part before it moves it',
  },
  'wms/agent/outbox-parts.ts::olderReplyWaitsSql': {
    is: ['agent'],
    why: 'a reply that has not begun is where its first message is, and holds back the newer ones of its chat as one',
  },
  'wms/agent/today.ts::agentSendsSinceSql': {
    is: ['agent'],
    why: 'the morning a reply is held for is written on its first message; its parked parts are left out of the day with it',
  },
  'wms/crm/conversations.ts::resolveChatStates': {
    is: ['agent,sending,sent'],
    why: 'max(queued_at) per dialog: every part carries its turn’s queued_at, and a parked part never stands without part 1 in that set',
  },
};

/** A cancel from the waiting set picked by a column the parts do not share — and why it still takes whole turns. */
const CANCEL_BY_ROW: Pins = {
  'wms/agent/drafts.ts::withdrawMovedReplies': {
    is: ['id'],
    why: 'its ids are EVERY waiting row of the moved chats, read in the same call and judged by bindMoved on clientId/leadId, which every part carries alike',
  },
};

/**
 * The one write that changes a waiting turn in place (third check, R1): a run read the customer's newer line, found
 * nothing in it to answer, and the approved reply that still waits answers up to it now. Every waiting PROSE part moves
 * together, in one statement; the turn's holding part stays on the question it was said for, where the send step ends it.
 * Nothing picks waiting rows by this column, so a turn is still taken whole by every door that stops it.
 */
const MOVES_THE_LINE = new Set(['wms/agent/outbox-parts.ts::moveWaitingParts']);

/** The one door that cancels parked parts alone: the ones behind a part that ended unsent. */
const CANCEL_PARKED_ONLY = new Set(['wms/agent/outbox-parts.ts::cancelLaterParts']);

function lawWOffenders(f: Facts) {
  return f.readSets.flatMap((r) => (r.set && r.set.includes('agent') && !r.set.includes('parked') ? [{ key: r.key, line: r.line, set: sorted(r.set).join(',') }] : []));
}

function readBreaks(f: Facts): string[] {
  const out: string[] = [];
  for (const r of [...f.rawReads, ...f.drizzleReads]) if (r.grain.startsWith('RED')) out.push(`${r.key} L${r.line}: ${r.grain}`);
  for (const r of f.readSets) if (r.set === null) out.push(`${r.key} L${r.line}: a status filter this fence cannot read`);
  for (const o of lawWOffenders(f)) {
    if (!LAW_W_EXCEPTIONS[o.key]?.is.includes(o.set)) out.push(`${o.key} L${o.line}: Law W — reads [${o.set}]: «agent» without «parked» counts a turn as its first part`);
  }
  return out;
}

function writeBreaks(f: Facts): string[] {
  const out: string[] = [];
  const at = (u: { key: string; line: number }) => `${u.key} L${u.line}`;
  for (const u of f.updates) {
    if (u.unreadable) {
      out.push(`${at(u)}: a write this fence cannot read`);
      continue;
    }
    for (const s of u.to) if (!STATUSES.values.includes(s)) out.push(`${at(u)}: writes «${s}» (not in the CHECK)`);
    if (u.to.includes('parked')) out.push(`${at(u)}: L1 — parks a row; only insertTurnRows (outbox-parts.ts) makes a parked part, at birth`);
    const line = MOVES_THE_LINE.has(u.key) && u.sets.join() === 'answersTgMessageId';
    for (const s of u.sets) if (TURN_UNIFORM.includes(s) && !line) out.push(`${at(u)}: sets ${s} — every part carries its turn’s own`);
    if (typeof u.from === 'string') {
      out.push(u.from === 'any' ? `${at(u)}: moves rows whatever their status — name the statuses it moves from` : `${at(u)}: a status filter this fence cannot read`);
      continue;
    }
    const from = u.from;
    if (!from.length) {
      out.push(`${at(u)}: moves rows from no status`);
      continue;
    }
    if (!u.to.length) {
      if (from.includes('parked') && !(line && subset(from, OUTBOX_WAITING))) out.push(`${at(u)}: L5 — edits a parked row in place`);
      continue;
    }
    const cols = u.columns.filter((c) => c !== 'status');
    for (const to of u.to) {
      if (to === 'cancelled') {
        if (!subset(from, OUTBOX_WAITING)) out.push(`${at(u)}: L2 — cancels from [${from}], not from the waiting set`);
        else if (!from.includes('agent')) {
          if (!CANCEL_PARKED_ONLY.has(u.key)) out.push(`${at(u)}: L2 — cancels parked parts alone, outside cancelLaterParts`);
        } else if (!from.includes('parked')) {
          if (u.follow.cancel !== 'guarded') out.push(`${at(u)}: L2 — cancels the waiting head alone and leaves its parked parts behind (follow what it cancelled with cancelDraftRows)`);
        } else {
          const by = CANCEL_BY_ROW[u.key];
          const ok = by ? sorted(cols).join() === sorted(by.is).join() : subset(cols, TURN_UNIFORM);
          if (!ok) out.push(`${at(u)}: L3 — cancels by [${cols}]: a column the parts of one turn do not share cuts the turn in two`);
        }
      } else if (['unknown', 'failed', 'expired'].includes(to)) {
        if (!subset(from, LIVE) || u.follow.cancel !== 'guarded') out.push(`${at(u)}: L4 — ends a part unsent without cancelling the parts behind it (cancelLaterParts)`);
      } else if (to === 'sent') {
        if (!subset(from, LIVE) || u.follow.release === 'none') out.push(`${at(u)}: L4 — sends a part without releasing the next (releaseNextPart)`);
      } else if (to === 'sending') {
        if (from.join() !== 'agent') out.push(`${at(u)}: L6 — claims a send from [${from}]: only a released «agent» row is sent`);
      } else if (to === 'agent') {
        if (!subset(from, LIVE)) out.push(`${at(u)}: L5 — moves a row to «agent» from [${from}]: only outbox-parts.ts releases a parked part, and nothing revives an ended one`);
      } else if (to !== 'parked' && STATUSES.values.includes(to)) out.push(`${at(u)}: writes «${to}» — no law for it`);
    }
  }
  for (const i of f.inserts) {
    const born = i.unreadable ? ['?'] : i.to.length ? i.to : ['agent'];
    if (born.join() !== 'agent') out.push(`${at(i)}: insert law — a drizzle insert is born «${born}»; a parked part is born only in insertTurnRows`);
  }
  return out;
}

/** What each raw write must say, in the words render() gives it. */
const INSERT_MUST = ['‹i === 0 ? ʼagentʼ : ʼparkedʼ›', '‹i + 1›', ...TURN_UNIFORM.map((c) => `base.${c}`)];
/**
 * The offer's PDF (stage 4) is one more row of a turn that is already going: every column the turn shares is read off
 * its last row, it stands right behind it, and it is parked unless that row has gone.
 */
const FILE_INSERT_MUST = [
  "‹gone ? ʼagentʼ : ʼparkedʼ›",
  '‹last.partNo + 1›',
  'FROM agent_outbox l WHERE l.id = ‹last.id›',
  ...TURN_UNIFORM.map((c) => `l.${c.replace(/[A-Z]/gu, (x) => `_${x.toLowerCase()}`)}`),
];
const RELEASE_MUST = ["n.status = 'parked'", "p.status = 'sent'", '‹partNoOf⦅ʼnʼ⦆› = ‹partNoOf⦅ʼpʼ⦆› + 1', 'read_done = true', 'release_at = greatest(n.release_at, p.sent_at)'];
const CANCEL_MUST = ["n.status = 'parked'", '‹partNoOf⦅ʼpʼ⦆› < ‹partNoOf⦅ʼnʼ⦆›'];

function rawWriteBreaks(f: Facts): string[] {
  const out: string[] = [];
  for (const w of f.rawWrites) {
    const at = `${w.key} L${w.line}`;
    const t = w.text;
    if (!w.key.startsWith('wms/agent/outbox-parts.ts::')) {
      out.push(`${at}: a raw write to agent_outbox outside outbox-parts.ts`);
      continue;
    }
    if (/^DELETE\b/iu.test(t)) {
      out.push(`${at}: a raw DELETE — parts leave only with their chat (purgeAgentChat)`);
      continue;
    }
    const sameDraft = /\b(?:n\.draft_id = p\.draft_id|p\.draft_id = n\.draft_id)\b/u.test(t) ? [] : ['the same draft (n.draft_id = p.draft_id)'];
    const missing = (need: string[]) => need.filter((x) => !t.includes(x));
    if (/^INSERT INTO agent_outbox\b/u.test(t)) {
      for (const m of missing(w.key.endsWith('::insertFileRow') ? FILE_INSERT_MUST : INSERT_MUST)) out.push(`${at}: insert law — says nothing of ${m}`);
    } else if (/\bSET status = 'agent'/u.test(t)) {
      for (const m of [...missing(RELEASE_MUST), ...sameDraft]) out.push(`${at}: release — says nothing of ${m}`);
    } else if (/\bSET status = 'cancelled'/u.test(t)) {
      for (const m of [...missing(CANCEL_MUST), ...sameDraft]) out.push(`${at}: cancel — says nothing of ${m}`);
      const list = /\bp\.status IN \(([^)]*)\)/u.exec(t)?.[1];
      const named = list ? sorted([...list.matchAll(/'(\w+)'/gu)].map((m) => m[1]!)) : [];
      if (named.join() !== sorted(TERMINAL_UNSENT).join()) out.push(`${at}: cancel — the part before must have ended unsent, every way: [${named}] is not [${sorted(TERMINAL_UNSENT)}]`);
    } else out.push(`${at}: a raw write this fence has no law for`);
  }
  return out;
}

function namedBreaks(f: Facts): string[] {
  return [
    ...f.named.filter((n) => /^(?:JOIN|COMMA|OTHER|QUALIFIED)/u.test(n.kind)).map((n) => `${n.key} L${n.line}: agent_outbox as ${n.kind} — a JOIN on the outbox answers once per part`),
    ...f.trap128.map((t) => `${t.key} L${t.line}: #128 ${t.what}`),
  ];
}

// ─── The pins ───────────────────────────────────────────────────────────────────────────────────────────────────

const IDS: Pins = {
  'wms/agent/fact-check.ts::runFactCheck': { is: ['arg0:innerJoin', 'arg0:innerJoin'], why: 'the nightly check compares MESSAGES that went (status sent) with the manifest row of the same part, and with the quote of the same row' },
  'wms/agent/fact-check.ts::openChecks': { is: ['arg0:innerJoin', 'arg0:innerJoin'], why: 'whose chat a wrong message went to — by the message’s own id' },
  'wms/agent/fact-check.ts::markCheckSeen': { is: ['arg0:innerJoin'], why: 'the same, for one check' },
  'platform/db/schema/agent.ts::agentOutbox': { is: ['declaration'], why: 'the table itself' },
  'wms/agent/card-io.ts::OutboxRow': { is: ['qualified'], why: 'a type ($inferSelect): reads nothing' },
  'wms/agent/outbox-parts.ts::partNoSql': { is: ['PARAM'], why: 'the default table of the part-number expression' },
  'wms/agent/outbox-parts.ts::blockRefSql': { is: ['PARAM'], why: 'the default table of the carried-block expression' },
  'wms/agent/outbox-parts.ts::wordsOnlySql': { is: ['PARAM'], why: 'the default table of «not the PDF»' },
  'wms/attachments/access.ts::decide': { is: ['PROPNAME'], why: 'the offer PDF’s own row, by its id: whose account it goes from' },
  'wms/agent/outbox-parts.ts::partKindSql': { is: ['PARAM'], why: 'the default table of the part-kind expression' },
  'wms/agent/outbox-parts.ts::outboxPartColumns': { is: ['ARG:getTableColumns'], why: 'the outbox columns a turn read selects, plus the part columns' },
  'wms/agent/outbox-parts.ts::OutboxPartRow': { is: ['qualified'], why: 'a type: reads nothing' },
};

const NAMED: Pins = {
  'platform/ai/schema-card.ts::EXCLUDED_TABLES': { is: ['NAME'], why: 'the AI assistant never reads the outbox' },
  'platform/db/schema/agent.ts::agentOutbox': { is: ['NAME'], why: 'the table’s own name' },
  'wms/agent/config.ts::agentTablesReady': { is: ['QUOTED'], why: 'to_regclass: is the table there' },
  'wms/agent/config.ts::engineSql': { is: ['QUOTED'], why: 'to_regclass + pg_attribute: is 0159’s part number there' },
  'wms/agent/config.ts::disarmAutoInTx': { is: ['COLUMN'], why: '${agentOutbox}.draft_id in its cancel: the outer row’s own draft' },
  'wms/agent/decide.ts::afterMachinePress': { is: ['NAME'], why: 'an audit row’s entity type' },
  'wms/agent/outbox-parts.ts::olderReplyWaitsSql': {
    is: ['COLUMN', 'COLUMN', 'COLUMN', 'COLUMN'],
    why: '${agentOutbox}.manager_user_id, .peer_id, .draft_id, .queued_at: the row the pump is about to take (#128-correct)',
  },
  'wms/agent/outbox-parts.ts::loneHoldingSql': { is: ['COLUMN'], why: '${agentOutbox}.draft_id: the outer row’s own draft — is it a line the code sent alone' },
  'wms/agent/outbox-parts.ts::speaksForAnotherSql': { is: ['COLUMN'], why: '${agentOutbox}.draft_id: the outer row’s own draft — which other question its line speaks for' },
  'wms/agent/outbox-parts.ts::complaintLineSql': { is: ['COLUMN'], why: '${agentOutbox}.draft_id: the outer row’s own draft — is its line a complaint’s, not a question’s (stage 3a P5)' },
  'wms/agent/outbox-parts.ts::ownLineSql': { is: ['COLUMN'], why: 'the outer row’s own draft — is its line one of the two that answer no question: a complaint’s or a hand-over’s (stage 3a)' },
  'wms/agent/outbox-parts.ts::olderCopySql': { is: ['COLUMN'], why: 'the outer row’s own draft — such a line written before its marker had a name' },
  'wms/agent/outbox-parts.ts::handoverLineSql': { is: ['COLUMN'], why: 'the outer row’s own draft — is its line a hand-over’s (stage 3a P3)' },
  'wms/agent/outbox-store.ts::badgesToRestore': { is: ['COLUMN'], why: '${agentOutbox}.manager_user_id inside the account-guard subquery (#128-correct)' },
  'wms/agent/offer-file.ts::queueOfferFile': { is: ['NAME'], why: 'the attachment type of the PDF' },
  'wms/attachments/access.ts::decide': { is: ['NAME'], why: 'the attachment type of the PDF' },
  'wms/agent/purge.ts::PURGED_TABLES': { is: ['NAME'], why: 'the chat purge’s table list' },
  'wms/agent/web-thread.ts::cancelAgentReply': { is: ['NAME'], why: 'an audit row’s entity type' },
  'wms/agent/card-io.ts::takenBackByOf': { is: ['NAME'], why: 'an audit row’s entity type — who took the reply back, read off the two above' },
  'scripts/agent-stage0.ts::volume': { is: ['COLUMN', 'NAME'], why: 'tableExists(…) and a label naming agent_outbox.queued_at' },
};

const RAW_READS: Pins = {
  'wms/agent/cases.ts::complaintToldUpToSql': { is: ['turn'], why: 'which line of his the complaint’s own sentence answered — its draft is that one part (stage 3a P5)' },
  'wms/agent/takeover.ts::overdueSql': { is: ['message'], why: 'has any message of ours gone since the take-over ended — the chat went back by itself then' },
  'wms/agent/kpi.ts::firstSpokeOn': { is: ['message'], why: 'the first message of the machine’s that ever went' },
  'wms/agent/kpi.ts::chatDays': { is: ['message', 'message', 'message'], why: 'the day’s messages that went; the last of ours before the first; is this stored message one of ours' },
  'wms/agent/kpi.ts::funnel': { is: ['turn'], why: 'a priced reply counts as told once any part of it went' },
  'wms/agent/after-sent.ts::queueMissedAfterSent': { is: ['last', 'message', 'turn'], why: 'per sent part; the turn’s last send (DISTINCT ON … sent_at DESC); no part of it still unsettled' },
  'wms/agent/calc-loop.ts::aiPricesOnChain': { is: ['last', 'turn', 'turn'], why: 'any part waiting; the newest sent message; the turn’s newest send' },
  'wms/agent/card-io.ts::humanReplyAt': { is: ['message'], why: 'is this stored message one of ours — per message' },
  'wms/agent/case-card.ts::readCaseFacts': { is: ['head'], why: 'where the case’s holding part stands — a turn holds one, the newest if ever two' },
  'wms/agent/cases.ts::caseCustomerTold': { is: ['turn'], why: 'the draft the case points at SENT its holding part (or perhaps did) — the week’s question' },
  'wms/agent/cases.ts::caseLineDiedSql': {
    is: ['turn', 'turn'],
    why: 'the draft the case points at holds a holding part that ended unsent; none of them on its way, out, or taken back by a person',
  },
  'wms/agent/cases.ts::caseLineToldSql': { is: ['message'], why: 'any holding message of the CHAT with the customer since he asked — one sentence answers for every question' },
  'wms/agent/cases.ts::caseLineWaitingOnSql': { is: ['turn'], why: 'the customer line the case’s own holding part still waits to answer' },
  'wms/agent/cases.ts::pointCaseHolding': { is: ['turn'], why: 'a case stays on the draft whose holding part the customer has' },
  'wms/agent/cases.ts::RELAY_END': {
    is: ['turn', 'turn', 'turn'],
    why: 'what became of the reply an answer went into: any message still to go, any taken back by a person, every prose message gone',
  },
  'wms/agent/cases.ts::readRelay': { is: ['head', 'turn'], why: 'why its first unsent message died; any of them refused by Telegram' },
  'wms/agent/cases.ts::relayHeardInPart': { is: ['turn'], why: 'any of its prose messages with the customer' },
  'wms/agent/context.ts::uncopiedSendsFor': { is: ['message'], why: 'each send not copied into the thread — per message' },
  'wms/agent/context.ts::lastQuoteFor': { is: ['turn'], why: 'the quote’s parts in part order' },
  'wms/agent/holding.ts::waitHeld': { is: ['message', 'message'], why: 'a waiting line of ours went; any message of ours after it' },
  'wms/agent/holding.ts::forcedLineTold': { is: ['turn'], why: 'a lone holding turn born for a held reply of this chat, its message with the customer' },
  'wms/agent/jobs.ts::agentSweep': { is: ['message'], why: 'is this outbound message one of ours — per message' },
  'wms/agent/loop.ts::loopFactsFor': { is: ['message', 'turn'], why: 'each send in the window; a turn’s prose parts joined' },
  'wms/agent/offer-file.ts::filesSoFar': { is: ['turn'], why: 'this reply’s PDF; the chat’s PDFs of a day — file rows only' },
  'wms/agent/outbox-parts.ts::answeredSinceSql': { is: ['message'], why: 'is this stored message the relay of another question’s answer, or the code’s own line — per message' },
  'wms/agent/outbox-parts.ts::holdingLineSql': { is: ['message'], why: 'is this stored message a holding line of ours — per message' },
  'wms/agent/outbox-parts.ts::olderReplyWaitsSql': { is: ['message'], why: 'any older reply of the chat still to begin — its waiting first message' },
  'wms/agent/outbox-parts.ts::turnBeganAt': { is: ['message', 'message'], why: 'the reply that sent this message; the earliest send among its messages' },
  'wms/agent/outbox-parts.ts::turnStatusSql': { is: ['head'], why: 'the turn’s status, read as its head' },
  'wms/agent/outbox-parts.ts::turnPartSentSql': { is: ['turn'], why: 'any part of the turn sent' },
  'wms/agent/outbox-parts.ts::turnTextSql': { is: ['turn'], why: 'the turn’s parts joined in order' },
  'wms/agent/outbox-store.ts::chatFacts': { is: ['message', 'message', 'message', 'message', 'message', 'turn'], why: 'own sends, a person’s press, the caps, the fact this very message quotes (each per message); this turn’s own sends' },
  'wms/agent/outbox-store.ts::ownAverage': { is: ['message'], why: 'the pace of each own message' },
  'wms/agent/outbox-store.ts::blocksSince': { is: ['message'], why: 'each refused send' },
  'wms/agent/read-store.ts::settleReadbacks': { is: ['turn', 'turn'], why: 'the turn’s block part that reached him; which outbound lines are that same turn' },
  'wms/agent/person-wrote.ts::personLines': { is: ['message'], why: 'is this stored message one of ours — per message' },
  'wms/agent/record.ts::standingAviaQuestion': {
    is: ['turn', 'turn'],
    why: 'the draft that carries the flight’s question: any part of the reply a person approved went; the line its waiting parts answer',
  },
  'wms/agent/run.ts::eligibilityFacts': { is: ['message'], why: 'is this outbound message one of ours — per message' },
  'wms/agent/style.ts::humanOutBodies': { is: ['message'], why: 'a person’s messages are the ones not ours — per message' },
  'wms/agent/today.ts::agentSendsSinceSql': {
    is: ['message', 'turn'],
    why: 'each message counts (his 2026-11-21 ⭐: every message of a reply counts), except a turn held for another day’s morning',
  },
  'wms/agent/today.ts::ownSendsBeforeStartSql': { is: ['message'], why: 'each message counts' },
  'wms/agent/web-page.ts::webDrafts': { is: ['turn', 'turn'], why: 'any part of the turn on its way; the turn’s next move' },
  'wms/crm/conversations.ts::resolveChatStates': { is: ['message'], why: 'max(queued_at) per dialog — every part carries the turn’s' },
  'scripts/agent-stage0.ts::volume': { is: ['message'], why: 'a count of sends by day' },
};

const DRIZZLE_READS: Pins = {
  'wms/agent/holding.ts::ownLineStands': { is: ['turn'], why: 'the draft a complaint or a hand-over points at: did its line go, is it on its way, or did a person take it back (stage 3a P5)' },
  'wms/agent/concession.ts::pressedStillStands': { is: ['turn'], why: 'a pressed percent: can any part of its reply still reach the customer (stage 6)' },
  'wms/agent/after-sent.ts::handleAfterSent': { is: ['row', 'turn'], why: 'the sent row; the turn’s parts' },
  'wms/agent/decide.ts::chatMoved': { is: ['message'], why: 'any waiting row of the chat' },
  'wms/agent/drafts.ts::withdrawMovedReplies': { is: ['message'], why: 'every waiting row of the moved chats' },
  'wms/agent/drafts.ts::refreshCardForOutbox': { is: ['row'], why: 'the row in hand' },
  'wms/agent/holding.ts::holdingLinesToday': { is: ['message'], why: 'each holding line of the day counts — per message' },
  'wms/agent/holding.ts::subjectStands': { is: ['message'], why: 'any holding message of the chat on this line of the customer’s or a newer one' },
  'wms/agent/holding.ts::waitingLoneLines': { is: ['message'], why: 'each line of the chat the new one takes back — its place in the day is counted once' },
  'wms/agent/jobs.ts::retireOnHumanReply': { is: ['message'], why: 'is this message one of ours' },
  'wms/agent/outbox-parts.ts::insertFileRow': { is: ['turn'], why: 'every row of the reply, locked in order: the PDF stands behind the last' },
  'wms/agent/outbox-parts.ts::outboxTurnsFor': { is: ['turn'], why: 'the turns of many drafts, every part' },
  'wms/agent/outbox-parts.ts::waitingPartBodies': { is: ['message'], why: 'what of one reply has not gone — each message of it, in the customer’s order' },
  'wms/agent/code-alone.ts::answerToQuestion': { is: ['message'], why: 'the one message that asked the customer about his code: did it go, and when' },
  'wms/agent/code-cancel.ts::stopClosing': { is: ['turn'], why: 'any message of the code’s turns that reached him, or may have' },
  'wms/agent/open-code.ts::closingState': { is: ['message'], why: 'which blocks of the message reached the customer — a resend writes only the rest' },
  'wms/agent/outbox-store.ts::agentRowById': { is: ['row'], why: 'the row in hand' },
  'wms/agent/outbox-store.ts::dueAgentRow': { is: ['message', 'message'], why: 'the pump steps one row at a time' },
  'wms/agent/outbox-store.ts::badgesToRestore': { is: ['first'], why: 'a turn shows one badge: its first part’s' },
  'wms/agent/policy-input.ts::sendCounts': { is: ['message'], why: 'each message counts' },
  'wms/agent/web-page.ts::webDrafts': { is: ['turn'], why: 'the turn’s parts' },
  'wms/agent/web-thread.ts::agentSentIds': { is: ['message'], why: 'each sent message is ours' },
  'wms/agent/web-thread.ts::waitingAgentReplies': { is: ['turn'], why: 'every waiting turn, by its parts' },
  'wms/agent/web-thread.ts::cancelAgentReply': { is: ['row'], why: 'the row in hand' },
};

const HELPER_CALLS: Pins = {
  'wms/agent/calc-loop.ts::aiPricesOnChain': { is: ['turnPartSentSql', 'turnStatusSql'], why: 'a chain’s price reached the customer' },
  'wms/agent/calc-loop.ts::composeOwnerPriceDraft': { is: ['cancelDraftRows'], why: 'retires a price turn whole' },
  'wms/agent/calc-price.ts::submitReplyOf': { is: ['turnStatusSql'], why: 'the submit reply’s state' },
  'wms/agent/decide.ts::redraftNewest': { is: ['turnPartSentSql', 'turnStatusSql'], why: 'a reply part of which went is not redrafted' },
  'wms/agent/decide.ts::afterMachinePress': { is: ['cancelDraftRows'], why: 'after the head is taken back' },
  'wms/agent/decide.ts::decideDraft': { is: ['insertTurnRows'], why: 'the approval writes one row per part' },
  'wms/agent/holding.ts::queueHoldingLine': { is: ['insertTurnRows'], why: 'a holding line alone is a turn of one part, written through the one row writer' },
  'wms/agent/open-code.ts::writeSystemTurn': { is: ['insertTurnRows'], why: 'the message the code wrote (code, address, bot — or the line that takes a code back) is one turn of blocks through the one row writer' },
  'wms/agent/code-cancel.ts::stopClosing': { is: ['cancelDraftRows'], why: 'a code taken back: what of its message has not gone never goes' },
  'wms/agent/jobs.ts::agentSweep': { is: ['partsNet'], why: 'the sweep’s net for a part left parked' },
  'wms/agent/morning.ts::morningFacts': { is: ['turnReachedSql', 'turnStatusSql'], why: 'what reached the customer overnight' },
  'wms/agent/outbox-parts.ts::turnReachedSql': { is: ['turnPartSentSql', 'turnStatusSql'], why: 'its own definition' },
  'wms/agent/outbox-store.ts::applyAgentOutcome': { is: ['cancelLaterParts', 'cancelLaterParts', 'cancelLaterParts', 'releaseNextPart'], why: 'a part that ends unsent stops the rest; a sent one releases the next' },
  'wms/agent/outbox-store.ts::recoverAgentInFlight': { is: ['cancelLaterParts'], why: 'a send lost in flight stops the rest' },
  'wms/agent/sample.ts::drawSample': { is: ['turnPartSentSql'], why: 'the evening sample is of what went' },
  'wms/agent/sample.ts::sampleView': { is: ['turnTextSql'], why: 'the sample shows the whole turn' },
  'wms/agent/uses.ts::usesView': { is: ['turnTextSql'], why: '«Nazoratda bajarilganlar» shows the whole turn' },
  'wms/agent/web-page.ts::webStats': { is: ['turnStatusSql'], why: 'counted per turn' },
  'wms/agent/web-page.ts::autoPanel': { is: ['turnReachedSql', 'turnStatusSql'], why: 'counted per turn' },
  'wms/agent/web-thread.ts::cancelAgentReply': { is: ['cancelDraftRows'], why: 'after the head is taken back' },
  'scripts/agent-calibration.ts::main': { is: ['turnStatusSql'], why: 'the record counts a turn once' },
};

/** Every update, as «to ← from». A changed one is red until the laws above have been read again for it. */
const UPDATES: Pins = {
  'wms/agent/calc-loop.ts::retirePricesOf': { is: ['cancelled←agent,parked'], why: 'by draft' },
  'wms/agent/config.ts::disarmAutoInTx': { is: ['cancelled←agent,parked'], why: 'by draft' },
  'wms/agent/holding.ts::withdrawLoneHoldingLines': { is: ['cancelled←agent,parked'], why: 'by draft: a line alone is a turn of one part' },
  'wms/agent/outbox-parts.ts::withdrawWaitingLoneLines': { is: ['cancelled←agent,parked'], why: 'by chat: a line alone is a turn of one part' },
  'wms/agent/config.ts::setAgentMode': { is: ['cancelled←agent,parked'], why: 'every waiting row' },
  'wms/agent/config.ts::setCalcMarkup': { is: ['cancelled←agent,parked'], why: 'by draft' },
  'wms/agent/config.ts::forceAgentOff': { is: ['cancelled←agent,parked'], why: 'every waiting row' },
  'wms/agent/decide.ts::takeChatInTx': { is: ['cancelled←agent,parked'], why: 'by chat' },
  'wms/agent/decide.ts::afterMachinePress': { is: ['cancelled←agent'], why: 'the unread head, then cancelDraftRows' },
  'wms/agent/decide.ts::decideDraft': { is: ['cancelled←agent,parked'], why: 'replaced prices, by draft' },
  'wms/agent/drafts.ts::withdrawRepliesFor': { is: ['cancelled←agent,parked'], why: 'by chat' },
  'wms/agent/drafts.ts::withdrawMovedReplies': { is: ['cancelled←agent,parked'], why: 'by row id — see CANCEL_BY_ROW' },
  'wms/agent/outbox-parts.ts::cancelDraftRows': { is: ['cancelled←agent,parked'], why: 'by draft' },
  'wms/agent/outbox-parts.ts::moveWaitingParts': { is: ['—←agent,parked'], why: 'the line the waiting turn answers up to — see MOVES_THE_LINE' },
  'wms/agent/outbox-parts.ts::cancelLaterParts': { is: ['cancelled←parked'], why: 'the parts behind one that ended unsent' },
  'wms/agent/outbox-store.ts::claimAgentSend': { is: ['sending←agent'], why: 'the pump’s claim' },
  'wms/agent/outbox-store.ts::applyAgentOutcome': {
    is: ['agent←agent,sending', 'cancelled←agent', 'failed←agent,sending', 'sent←agent,sending', 'unknown←agent,sending', '—←agent', '—←agent', '—←agent'],
    why: 'the pump’s steps',
  },
  'wms/agent/outbox-store.ts::badgeRestored': { is: ['—←cancelled,expired,failed'], why: 'the badge, on an ended row' },
  'wms/agent/outbox-store.ts::recoverAgentInFlight': { is: ['unknown←sending'], why: 'a send lost in flight' },
  'wms/agent/web-thread.ts::cancelAgentReply': { is: ['cancelled←agent'], why: 'the unread head, then cancelDraftRows' },
};

// ─── Probes: each law must see what it exists for, and stay quiet on the right shape ────────────────────────────

function breaksOf(body: string, file = 'src/modules/wms/agent/probe.ts'): string[] {
  const f = factsOf(parse(file, 'async function probeFn(db, tx, id, draftId, patch, at) {\n' + body + '\n}\n'));
  return [...readBreaks(f), ...writeBreaks(f), ...rawWriteBreaks(f), ...namedBreaks(f)];
}

const HEAD_CANCEL =
  "const [row] = await tx.update(agentOutbox).set({ status: 'cancelled', lastError: 'x' }).where(and(eq(agentOutbox.id, id), eq(agentOutbox.status, 'agent'))).returning({ id: agentOutbox.id });";
const RELEASE_SQL =
  "UPDATE agent_outbox n SET status = 'agent', step = 'verify', read_done = true, typing_count = 0, next_step_at = ${at}::timestamptz, step_claimed_at = NULL, release_at = greatest(n.release_at, p.sent_at) FROM agent_outbox p WHERE n.status = 'parked' AND p.draft_id = n.draft_id AND p.status = 'sent' AND ${partNoOf('n')} = ${partNoOf('p')} + 1 RETURNING n.draft_id::text AS draft_id";
const CANCEL_SQL =
  "UPDATE agent_outbox n SET status = 'cancelled', last_error = 'part_cancelled' WHERE n.status = 'parked' AND EXISTS (SELECT 1 FROM agent_outbox p WHERE p.draft_id = n.draft_id AND ${partNoOf('p')} < ${partNoOf('n')} AND p.status IN ('cancelled', 'failed', 'expired', 'unknown')) RETURNING n.draft_id::text AS draft_id";
const raw = (text: string) => 'await tx.execute(sql`' + text + '`);';
const IN_PARTS = 'src/modules/wms/agent/outbox-parts.ts';

const LOUD: [string, string, string, string?][] = [
  ['a scalar subquery over every part', raw('SELECT (SELECT o.status FROM agent_outbox o WHERE o.draft_id = d.id) AS s FROM agent_drafts d'), 'RED'],
  ['one part of the turn, by nothing a part has', "const [row] = await db.select({ id: agentOutbox.id }).from(agentOutbox).where(eq(agentOutbox.draftId, draftId)).limit(1);", 'RED'],
  ['a status filter in or()', "await db.select().from(agentOutbox).where(or(eq(agentOutbox.status, 'agent'), eq(agentOutbox.status, 'parked')));", 'cannot read'],
  ['Law W', raw("SELECT count(*) FROM agent_outbox WHERE status IN ('agent', 'sending')"), 'Law W'],
  ['a JOIN on the outbox', raw('SELECT d.id FROM agent_drafts d JOIN agent_outbox o ON o.draft_id = d.id'), 'JOIN'],
  ['#128: a drizzle column in a subquery', 'await db.select({ n: sql`(SELECT count(*) FROM agent_outbox o WHERE o.draft_id = ${agentDrafts.id})` }).from(agentDrafts);', '#128'],
  ['#128: a drizzle column handed to a turn helper', 'const s = turnStatusSql(sql`${agentDrafts.id}`);', '#128'],
  ['the head cancelled alone', HEAD_CANCEL, 'L2'],
  ['the head cancelled, the parts cancelled whatever it found', HEAD_CANCEL + "\nawait cancelDraftRows(tx, [draftId], 'x');", 'L2'],
  ['a waiting cancel by a column the parts do not share', "await tx.update(agentOutbox).set({ status: 'cancelled', lastError: 'x' }).where(and(eq(agentOutbox.id, id), inArray(agentOutbox.status, [...OUTBOX_WAITING])));", 'L3'],
  ['a row parked after birth', "await tx.update(agentOutbox).set({ status: 'parked' }).where(eq(agentOutbox.draftId, draftId));", 'L1'],
  ['a part sent, the next left parked', "await tx.update(agentOutbox).set({ status: 'sent', sentAt: at }).where(and(eq(agentOutbox.id, id), eq(agentOutbox.status, 'sending')));", 'L4'],
  ['a part failed, the rest left parked', "await tx.update(agentOutbox).set({ status: 'failed' }).where(and(eq(agentOutbox.id, id), eq(agentOutbox.status, 'sending')));", 'L4'],
  ['a parked part claimed for a send', "await tx.update(agentOutbox).set({ status: 'sending' }).where(and(eq(agentOutbox.id, id), inArray(agentOutbox.status, [...OUTBOX_WAITING])));", 'L6'],
  ['a parked part released outside outbox-parts.ts', "await tx.update(agentOutbox).set({ status: 'agent' }).where(and(eq(agentOutbox.draftId, draftId), eq(agentOutbox.status, 'parked')));", 'L5'],
  ['a parked part edited in place', "await tx.update(agentOutbox).set({ body: 'x' }).where(and(eq(agentOutbox.draftId, draftId), inArray(agentOutbox.status, [...OUTBOX_WAITING])));", 'L5'],
  ['a turn column moved', "await tx.update(agentOutbox).set({ queuedAt: at }).where(and(eq(agentOutbox.draftId, draftId), inArray(agentOutbox.status, [...OUTBOX_WAITING])));", 'queuedAt'],
  ['a set the fence cannot read', "await tx.update(agentOutbox).set(patch).where(eq(agentOutbox.id, id));", 'cannot read'],
  ['a status the CHECK refuses', "await tx.update(agentOutbox).set({ status: 'done' }).where(eq(agentOutbox.id, id));", 'not in the CHECK'],
  ['a drizzle insert born parked', "await tx.insert(agentOutbox).values({ status: 'parked', draftId });", 'insert law'],
  ['a raw write outside outbox-parts.ts', raw("UPDATE agent_outbox SET status = 'cancelled' WHERE id = ${id}"), 'outside'],
  ['release: read_done left false', raw(RELEASE_SQL.replace('read_done = true', 'read_done = false')), 'read_done', IN_PARTS],
  ['release: from a part not sent', raw(RELEASE_SQL.replace(" AND p.status = 'sent'", '')), 'release', IN_PARTS],
  ['cancel: only the part right behind', raw(CANCEL_SQL.replace("${partNoOf('p')} < ${partNoOf('n')}", "${partNoOf('p')} + 1 = ${partNoOf('n')}")), 'cancel', IN_PARTS],
  ['cancel: a way of ending unsent left out', raw(CANCEL_SQL.replace(", 'unknown'", '')), 'cancel', IN_PARTS],
  ['a raw insert born parked', raw("INSERT INTO agent_outbox (id, draft_id, status, step, queued_at, part_no) VALUES (${id}::uuid, ${draftId}::uuid, 'parked', 'verify', ${at}::timestamptz, 2)"), 'insert law', IN_PARTS],
  ['a raw delete', raw('DELETE FROM agent_outbox WHERE draft_id = ${draftId}::uuid'), 'DELETE', IN_PARTS],
];

const QUIET: [string, string, string?][] = [
  ['a waiting cancel by draft', "await tx.update(agentOutbox).set({ status: 'cancelled', lastError: 'x' }).where(and(eq(agentOutbox.draftId, draftId), inArray(agentOutbox.status, [...OUTBOX_WAITING])));"],
  [
    'a send that releases the next',
    "const [row] = await tx.update(agentOutbox).set({ status: 'sent', sentAt: at }).where(and(eq(agentOutbox.id, id), eq(agentOutbox.status, 'sending'))).returning({ id: agentOutbox.id });\nif (row) await releaseNextPart(tx, row.id, at, 0);",
  ],
  ['the head cancelled, then its parts', HEAD_CANCEL + "\nif (row) await cancelDraftRows(tx, [draftId], 'x');"],
  ['a turn helper over ${table}.column', 'const s = turnStatusSql(sql`${agentDrafts}.id`);'],
  ['a waiting turn by EXISTS', "await db.select({ id: agentDrafts.id }).from(agentDrafts).where(sql`EXISTS (SELECT 1 FROM agent_outbox o WHERE o.draft_id = ${agentDrafts}.id AND o.status IN ('agent', 'parked'))`);"],
  ['the release as written', raw(RELEASE_SQL), IN_PARTS],
  ['the cancel as written', raw(CANCEL_SQL), IN_PARTS],
];

describe('agent_outbox: every read and write takes a reply as ONE turn of parts (stage 1b P1)', () => {
  it('reads the status CHECK and the sets the code names', () => {
    expect(Number(STATUSES.tag.slice(0, 4))).toBeGreaterThanOrEqual(155);
    expect(sorted(STATUSES.values)).toEqual(['agent', 'cancelled', 'expired', 'failed', 'parked', 'sending', 'sent', 'unknown']);
    expect(sorted(OUTBOX_WAITING)).toEqual(['agent', 'parked']);
    for (const [name, set] of Object.entries(KNOWN_SETS)) expect(set.filter((s) => !STATUSES.values.includes(s)), name).toEqual([]);
    expect(sorted(TERMINAL_UNSENT)).toEqual(['cancelled', 'expired', 'failed', 'unknown']);
    // A drizzle insert that names no status is born with the column's default — the insert law reads it as «agent».
    expect(readFileSync(join(schemaDir, 'agent.ts'), 'utf8')).toMatch(/\bstatus: text\('status'\)\.notNull\(\)\.default\('agent'\)/u);
  });

  it('every other use of agentOutbox in code is one of these', () => {
    expect(bySite(all('ids'), (r) => r.ctx)).toEqual(pinned(IDS));
  });

  it('every text that names agent_outbox without reading or writing it is one of these', () => {
    expect(bySite(all('named'), (r) => r.kind)).toEqual(pinned(NAMED));
  });

  it('every read says which part it means: none is RED, every status filter is readable, Law W holds', () => {
    expect(readBreaks(ALL)).toEqual([]);
    expect(bySite(all('rawReads'), (r) => r.grain)).toEqual(pinned(RAW_READS));
    expect(bySite(all('drizzleReads'), (r) => r.grain)).toEqual(pinned(DRIZZLE_READS));
    expect(bySite(lawWOffenders(ALL), (o) => o.set)).toEqual(pinned(LAW_W_EXCEPTIONS));
  });

  it('every write keeps the turn whole', () => {
    expect(writeBreaks(ALL)).toEqual([]);
    expect(bySite(all('updates'), (u) => `${u.to.join('|') || '—'}←${typeof u.from === 'string' ? u.from : sorted(u.from).join(',')}`)).toEqual(pinned(UPDATES));
    expect(bySite(all('inserts'), () => 'insert')).toEqual({ 'wms/agent/decide.ts::decideDraft': ['insert'] });
    expect(bySite(all('deletes'), () => 'delete')).toEqual({ 'wms/agent/purge.ts::purgeAgentChat': ['delete'] });
    // A one-part reply is born with the same turn columns a part is.
    expect(TURN_UNIFORM.filter((c) => !all('inserts')[0]!.sets.includes(c))).toEqual([]);
  });

  it('the raw writes are outbox-parts.ts’s own, and each says what it must', () => {
    expect(rawWriteBreaks(ALL)).toEqual([]);
    expect(bySite(all('rawWrites'), (w) => w.text.split(' ')[0]!)).toEqual({
      'wms/agent/outbox-parts.ts::insertFileRow': ['INSERT'],
      'wms/agent/outbox-parts.ts::insertTurnRows': ['INSERT'],
      'wms/agent/outbox-parts.ts::releaseNextPart': ['UPDATE'],
      'wms/agent/outbox-parts.ts::partsNet': ['UPDATE', 'UPDATE'],
    });
  });

  it('the part helpers are called where they are meant to be', () => {
    expect(bySite(all('helperCalls'), (r) => r.name)).toEqual(pinned(HELPER_CALLS));
  });

  it('no #128 trap and no JOIN on the outbox', () => {
    expect(namedBreaks(ALL)).toEqual([]);
  });

  it.each(LOUD)('the fence sees %s', (_name, body, expected, file) => {
    const breaks = breaksOf(body, file);
    expect(breaks.some((b) => b.includes(expected)), JSON.stringify(breaks)).toBe(true);
  });

  it.each(QUIET)('the fence stays quiet on %s', (_name, body, file) => {
    expect(breaksOf(body, file)).toEqual([]);
  });
});
