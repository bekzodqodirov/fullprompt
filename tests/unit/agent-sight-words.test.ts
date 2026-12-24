import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { HIDDEN_INLINE, HIDDEN_LINE, SIGHT_TWINS, VED_WORDS, sightWords, twinWords } from '@/modules/wms/agent/sight-words';

/**
 * Stage 1b, review LEAK-1 (law 4, his answer 17 «VED narxi va mijoz narxi birga — faqat sizda»): the server's own words
 * that name the VED's price or the markup («VED narxi», «ustama», «VED chegirma») reach a person below the owner's sight
 * only through `sightWords` (sight-words.ts), which says them again in words that name what happened and never what the
 * price was made of. Masking the figures alone left those sentences on a seller's card; a review found them, and «found
 * by a reviewer» must not be the only way the next one is found. This reads the agent module, and every file that
 * imports it, with TypeScript's own parser (a comment is no node, so a sentence ABOUT «VED narxi» is never a site), and
 * holds three things:
 *  1. LITERALS — every string or template piece in the agent module carrying such words, outside a `sightWords(…)` call,
 *     is on the counted list below by the declaration it stands in, with where its words reach;
 *  2. USES — from those declarations the values are followed: a use whose words leave by its own declaration's value (a
 *     top-level const's initializer, a function's return) makes that declaration a carrier too, followed the same way;
 *     every other use — a card input, a reply, a page, the model's tool result, another module — is a SINK, and every
 *     sink is on the counted list below with why the words are safe there. A use whose value travels through a local
 *     into its function's return (which the syntax walk cannot see) is listed as a RESULT, and its function is followed;
 *  3. WORDS — every listed literal whose words reach a card, a press's answer, a seat card or the morning line is said
 *     by `sightWords`, at both sights below `all`, whole or inline, with no such word left: a twin, never the catch-all
 *     «🔒» line, which is a net for what nobody wrote (a model-written question), not a way to word the server's own
 *     sentences.
 * A per-sight text (`SightText`: one branch per reader's sight, calc-loop's seat card) is followed as ONE value, since
 * which branch a word stands in is not a question of syntax: that each branch below `all` holds none of the words is
 * proven by its behaviour — `agent-full-p2-price.integration.test.ts`, «law 4 on the words a press and a seat card say».
 * Every list is exact both ways — a new site in a listed place is red, and so is a listed one that went away — and keyed
 * by file and declaration, never by line, so an edit above them does not move the fence.
 */

const AGENT = 'src/modules/wms/agent';
const ROOTS = ['src', 'scripts'];

/**
 * Where a literal's words reach: below `all` (a draft card — `sightedInput` rewrites it per copy; a press's answer —
 * `agentPress`'s `refusal`; a seat card — calc-loop's per-sight texts; the morning line — per recipient), or never
 * below it (`owner`: the holder's or a super_admin's own command reply, the tuner page, the `all` branch of a per-sight
 * text, a card line drawn for the owner's sight alone; `model`: the model's tool result, read by no person), or the twin
 * list itself.
 */
type Reach = 'card' | 'press' | 'seat' | 'morning' | 'owner' | 'model' | 'twins';
const BELOW_ALL: ReadonlySet<Reach> = new Set<Reach>(['card', 'press', 'seat', 'morning']);

/** Every declaration holding such a literal, keyed `file › declaration`, with how many it holds and where they reach. */
const ALLOWED_LITERALS: Record<string, { count: number; reaches: readonly Reach[]; why: string }> = {
  'offer-words.ts › OFFER_REFUSAL_WORDS': {
    count: 2,
    reaches: ['card'],
    why: 'why an offer was not written — stored on the draft (`afterSent.offer`) and drawn as a card note (`afterSentLines`)',
  },
  'offer-words.ts › OFFER_WORDS': { count: 1, reaches: ['card'], why: 'the same offer notes, their frame' },
  'quote-card.ts › QUOTE_SKIP_WORDS': {
    count: 1,
    reaches: ['card'],
    why: 'the same note for a told price; kept on `agent_quotes.card_skip` too, which the lead and deal cards say through `sightWords`',
  },
  'auto-card.ts › AUTO_PRESS_WORDS': {
    count: 1,
    reaches: ['card'],
    why: 'why the machine press refused — `autoRefusedLine` on the card through `withAutoLine`',
  },
  'auto-gate.ts › AUTO_REFUSAL_WORDS': {
    count: 2,
    reaches: ['card', 'morning'],
    why: 'the gate\'s refusal words — the card\'s «O‘zi ketmadi» line (`refusalWordOf`) and the 08:40 line (`morningWordOf`)',
  },
  'bot-door.ts › DECIDE_WORDS': { count: 1, reaches: ['press'], why: 'a press\'s refusal toast — `agentPress`\'s `refusal`' },
  'bot-door.ts › NIGHT_PRICE_WORDS': {
    count: 2,
    reaches: ['owner'],
    why: '«/agent auto on» — printed only after `setAutoArmed` armed it, i.e. to the holder or a super_admin',
  },
  'bot-door.ts › nightPriceWords': { count: 2, reaches: ['owner'], why: 'the same arming reply' },
  'bot-door.ts › autoMediaWords': { count: 2, reaches: ['owner'], why: 'the same arming reply' },
  'bot-door.ts › WAITS_WORDS': { count: 2, reaches: ['owner'], why: 'the same arming reply' },
  'bot-door.ts › STAYS_WORDS': { count: 2, reaches: ['owner'], why: 'the same arming reply' },
  'bot-door.ts › autoArmedWords': { count: 1, reaches: ['owner'], why: 'the same arming reply' },
  'calc-loop.ts › queueCalcAnswer': {
    count: 2,
    reaches: ['owner'],
    why: 'the `all` branch of the seat card\'s price line — `own` and `none` read their own branch, no VED word in either',
  },
  'calc-markup.ts › ruleWords': {
    count: 3,
    reaches: ['owner'],
    why: 'the markup rule in words — the tuner page (`calcMarkupView`) and the card\'s `calcLine`, drawn for `all` alone',
  },
  'calc-price.ts › CALC_PRICE_REFUSAL_WORDS': {
    count: 2,
    reaches: ['card', 'seat', 'model'],
    why: 'why the AI does not quote a VED price — the seat card (wrapped per sight), the offer notes, the model\'s tool result',
  },
  'card-io.ts › CANCEL_WORDS': { count: 1, reaches: ['card'], why: 'a cancel reason on the card\'s status line' },
  'card-io.ts › STALE_WORDS': { count: 1, reaches: ['card'], why: 'a stale reason on the card\'s status line' },
  'card-io.ts › CALC_PRICE_TITLE': { count: 1, reaches: ['card'], why: 'the card\'s title' },
  'card-io.ts › CALC_PRICE_TITLE_NONE': { count: 1, reaches: ['card'], why: 'the card\'s title' },
  'card-io.ts › CALC_PRICE_SUPERSEDED_LINE': { count: 1, reaches: ['card'], why: 'the card\'s status line' },
  'run.ts › CALC_PRICE_MANY': { count: 1, reaches: ['card'], why: 'a card note (`settleCalcPrices`)' },
  'sight-words.ts › SIGHT_TWINS': { count: SIGHT_TWINS.length, reaches: ['twins'], why: 'the twin list itself' },
  'tools.ts › CALC_DESTINATION_TAKEN_WORDS': { count: 1, reaches: ['model'], why: 'appended to the model\'s tool result' },
  'tools.ts › calcPrice': {
    count: 3,
    reaches: ['model', 'card'],
    why: 'the refusal goes to the model; the two `sources` labels are the card\'s numbers line, said per copy (`saidInline`)',
  },
};

/** Every use that is a sink or a result, keyed `path › declaration › name used`, counted. */
const ALLOWED_USES: Record<string, { count: number; into: 'result' | 'sink'; why: string }> = {
  // Sinks — where the words stop: a reader whose sight is `all`, a text every copy says in its reader's words, or the model.
  'src/app/(protected)/suhbatlar/ai/page.tsx › KnowledgeSection › calcMarkupView': {
    count: 1,
    into: 'sink',
    why: 'the tuner page, behind `mayRunAgent` (the super_admin role or the holder) — the markup is what he sets there',
  },
  'src/app/(protected)/suhbatlar/ai/huquqlar/page.tsx › ruleWord › refusalWordOf': {
    count: 1,
    into: 'sink',
    why: '«Huquqlar», behind `mayRunAgent` as the tuner page is (the super_admin role or the holder); a rule’s name, never a figure',
  },
  'src/modules/platform/telegram/agent-bot.ts › registerAgentCommand › agentCommand': {
    count: 1,
    into: 'sink',
    why: '«/agent» — the VED words only in «/agent auto on», which `setAutoArmed` lets the holder or a super_admin press',
  },
  'src/modules/wms/agent/after-sent.ts › handleAfterSent › quoteStep': {
    count: 1,
    into: 'sink',
    why: '`recordMark` stores it as `afterSent.offer`, drawn only as a card note; the job\'s outcome goes to the log alone',
  },
  'src/modules/wms/agent/quote-card.ts › tableConcessionStep › QUOTE_SKIP_WORDS': {
    count: 1,
    into: 'sink',
    why: 'the same skip column of the told price\'s ledger row, for a discount off the tariff table',
  },
  'src/modules/wms/agent/tools.ts › concede › calcPrice': {
    count: 1,
    into: 'sink',
    why: 'the conceded price is said by the one tool that prices a VED answer — the model\'s tool result, as `calc_price`\'s own',
  },
  'src/modules/wms/agent/quote-card.ts › estimateQuotes › QUOTE_SKIP_WORDS': {
    count: 2,
    into: 'sink',
    why: '`settleQuoteCard` keeps the reason on the ledger row (the cards say it through `sightWords`); the other is the card note',
  },
  'src/modules/wms/agent/told-low.ts › honourQuoteExecutor › carryToldPrice': {
    count: 1,
    into: 'sink',
    why: 'the act\'s stored result; the signal prints the reason alone, and `OFFER_*` words of this door name no sum',
  },
  'src/modules/wms/agent/told-low.ts › carrySame › carryToldPrice': { count: 1, into: 'sink', why: 'the log alone' },
  'src/modules/wms/agent/calc-loop.ts › announceAgentCalc › queueCalcAnswer': {
    count: 1,
    into: 'sink',
    why: 'a per-sight text (`SightText`) — each seat copy draws its reader\'s branch, the words are in `all`\'s alone',
  },
  'src/modules/wms/agent/calc-price.ts › calcPriceFor › cardLineOf': {
    count: 1,
    into: 'sink',
    why: '`cardLine` — the card draws it for `all` alone (card-io `calcLine`), the seat card in its `all` branch alone',
  },
  'src/modules/wms/agent/card-io.ts › renderDraftCardFull › calcPriceTitle': {
    count: 1,
    into: 'sink',
    why: 'into the card\'s input, which `sightedInput` says in each copy\'s words',
  },
  'src/modules/wms/agent/card-io.ts › renderDraftCardFull › statusLine': { count: 1, into: 'sink', why: 'the same card input' },
  'src/modules/wms/agent/card-io.ts › renderDraftCardFull › withAutoLine': { count: 1, into: 'sink', why: 'the same card input' },
  'src/modules/wms/agent/run.ts › runLoop › runTool': {
    count: 1,
    into: 'sink',
    why: 'a tool result: its text to the model, its `sources` to the card\'s numbers line, said per copy',
  },
  'src/modules/wms/agent/run.ts › handleInbound › settleCalcPrices': { count: 1, into: 'sink', why: 'a card note' },
  'src/modules/wms/agent/run.ts › runOwnerTriggered › settleCalcPrices': { count: 1, into: 'sink', why: 'a card note' },
  // Results — the words go on, as the declaration's own value; the fence follows that declaration in turn.
  'src/modules/wms/agent/after-sent.ts › offerStep › offerOne': { count: 1, into: 'result', why: 'pushed onto the lines `offerStep` returns' },
  'src/modules/wms/agent/auto-card.ts › autoRefusalWords › AUTO_PRESS_WORDS': {
    count: 1,
    into: 'result',
    why: 'the local `words` it returns',
  },
  'src/modules/wms/agent/bot-door.ts › autoArmedWords › STAYS_WORDS': { count: 1, into: 'result', why: 'into `kept`, in the text it returns' },
  'src/modules/wms/agent/bot-door.ts › autoArmedWords › autoMediaWords': { count: 1, into: 'result', why: 'into `kept`, in the text it returns' },
  'src/modules/wms/agent/bot-door.ts › autoArmedWords › WAITS_WORDS': { count: 1, into: 'result', why: 'into `held`, in the text it returns' },
  'src/modules/wms/agent/bot-door.ts › autoArmedWords › nightPriceWords': { count: 1, into: 'result', why: 'into `held`, in the text it returns' },
  'src/modules/wms/agent/morning.ts › morningLine › morningWordOf': { count: 1, into: 'result', why: 'into the lines it returns joined' },
  'src/modules/wms/agent/morning.ts › morningLine › noDraftWordOf': { count: 1, into: 'result', why: 'into the lines it returns joined' },
};

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) return [];
    return statSync(p).isDirectory() ? filesUnder(p) : /\.tsx?$/u.test(name) && !/\.d\.ts$/u.test(name) ? [p] : [];
  });
}

function visit(node: ts.Node, fn: (n: ts.Node) => void): void {
  fn(node);
  ts.forEachChild(node, (c) => visit(c, fn));
}

const parsed = new Map<string, ts.SourceFile>();
function parse(file: string): ts.SourceFile {
  let s = parsed.get(file);
  if (!s) {
    const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    s = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind);
    parsed.set(file, s);
  }
  return s;
}

const lineOf = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;

/** The top-level statement a node stands in, and the name it declares (null for an expression statement). */
function topOf(node: ts.Node): { stmt: ts.Statement; name: string | null } {
  let n: ts.Node = node;
  while (n.parent && !ts.isSourceFile(n.parent)) n = n.parent;
  const stmt = n as ts.Statement;
  let name: string | null = null;
  if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) && stmt.name) name = stmt.name.text;
  else if (ts.isVariableStatement(stmt)) {
    for (const d of stmt.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.pos <= node.pos && node.end <= d.end) name = d.name.text;
    }
  } else if (ts.isExportAssignment(stmt)) name = 'default';
  return { stmt, name };
}

/** Inside the words of a `sightWords(…)` call — said in the reader's words at the call, whatever it is. */
function insideSightWords(node: ts.Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'sightWords') return true;
  }
  return false;
}

function resolveSpec(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join('src', spec.slice(2));
  else if (spec.startsWith('.')) base = normalize(join(dirname(from), spec));
  else return null;
  for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) if (existsSync(base + ext)) return base + ext;
  return null;
}

function declares(file: string, name: string): boolean {
  return parse(file).statements.some(
    (st) =>
      ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name?.text === name) ||
      (ts.isVariableStatement(st) && st.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name)),
  );
}

/** Where an exported name is declared — through `export { … } from` and `export * from`, so a barrel walks around nothing. */
function originOf(file: string, name: string, seen = new Set<string>()): [string, string] {
  if (seen.has(file) || declares(file, name)) return [file, name];
  seen.add(file);
  for (const st of parse(file).statements) {
    if (!ts.isExportDeclaration(st) || !st.moduleSpecifier || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const target = resolveSpec(file, st.moduleSpecifier.text);
    if (!target) continue;
    if (st.exportClause && ts.isNamedExports(st.exportClause)) {
      const el = st.exportClause.elements.find((e) => e.name.text === name);
      if (el) return originOf(target, (el.propertyName ?? el.name).text, seen);
    } else if (!st.exportClause) {
      const [f, n] = originOf(target, name, seen);
      if (declares(f, n)) return [f, n];
    }
  }
  return [file, name];
}

const keyOf = (file: string, name: string) => `${file}›${name}`;

/** The property of a top-level object-literal initializer a node stands under ('*': the whole value). */
function propOf(node: ts.Node, stmt: ts.Statement): string {
  if (!ts.isVariableStatement(stmt)) return '*';
  const d = stmt.declarationList.declarations.find((x) => x.pos <= node.pos && node.end <= x.end);
  let init = d?.initializer;
  while (init && (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init))) init = init.expression;
  if (!init || !ts.isObjectLiteralExpression(init)) return '*';
  for (const p of init.properties) {
    if (p.pos <= node.pos && node.end <= p.end && (ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && p.name) {
      return ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : '*';
    }
  }
  return '*';
}

interface Literal {
  /** `file › declaration`, the file relative to the agent module. */
  key: string;
  line: number;
  text: string;
  /** Inside a `sightWords(…)` call — not listed, but its words are checked like a listed card's. */
  wrapped: boolean;
  /** The carrier it seeds: absolute file › declaration, and the property of an object literal it stands under. */
  seed: { target: string; prop: string } | null;
}

/** Every literal of the agent module carrying the words — what the lists and the closure start from. */
function literals(): Literal[] {
  const out: Literal[] = [];
  for (const file of filesUnder(AGENT)) {
    const src = parse(file);
    const rel = file.slice(AGENT.length + 1);
    // The twin list is the mechanism: counted like any other site, never followed (its readers ARE the sight).
    const mechanism = rel === 'sight-words.ts';
    visit(src, (n) => {
      if (!(ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n))) return;
      if (!VED_WORDS.test(n.text)) return;
      const { stmt, name } = topOf(n);
      const wrapped = insideSightWords(n);
      out.push({
        key: `${rel} › ${name ?? '<module>'}`,
        line: lineOf(n),
        text: n.text,
        wrapped,
        seed: wrapped || mechanism || !name ? null : { target: keyOf(file, name), prop: propOf(n, stmt) },
      });
    });
  }
  return out;
}

/** Per file: local name → [declaring file, declared name] ('*': a module namespace). */
function bindingsOf(file: string): Map<string, [string, string]> {
  const src = parse(file);
  const out = new Map<string, [string, string]>();
  for (const st of src.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) out.set(st.name.text, [file, st.name.text]);
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) out.set(d.name.text, [file, d.name.text]);
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const target = resolveSpec(file, st.moduleSpecifier.text);
      if (!target) continue;
      const nb = st.importClause?.namedBindings;
      if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) out.set(el.name.text, originOf(target, (el.propertyName ?? el.name).text));
      if (nb && ts.isNamespaceImport(nb)) out.set(nb.name.text, [target, '*']);
    }
  }
  // Dynamic imports: `const { A, B: C } = await import('x')` and `const m = await import('x')`.
  visit(src, (n) => {
    if (!ts.isVariableDeclaration(n) || !n.initializer) return;
    let init: ts.Expression = n.initializer;
    if (ts.isAwaitExpression(init)) init = init.expression;
    if (!ts.isCallExpression(init) || init.expression.kind !== ts.SyntaxKind.ImportKeyword) return;
    const arg = init.arguments[0];
    if (!arg || !ts.isStringLiteralLike(arg)) return;
    const target = resolveSpec(file, arg.text);
    if (!target) return;
    if (ts.isIdentifier(n.name)) out.set(n.name.text, [target, '*']);
    else if (ts.isObjectBindingPattern(n.name)) {
      for (const el of n.name.elements) {
        if (ts.isIdentifier(el.name)) out.set(el.name.text, originOf(target, ((el.propertyName as ts.Identifier | undefined) ?? el.name).text));
      }
    }
  });
  return out;
}

/** A name read as a value — never a property's name, a declaration's own name, an import's specifier, a JSX attribute. */
function isReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isMethodSignature(p)) && p.name === id) return false;
  if (ts.isBindingElement(p)) return false;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false;
  if ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isParameter(p)) && p.name === id) return false;
  if (ts.isJsxAttribute(p) || ts.isQualifiedName(p)) return false;
  return true;
}

const COMPARE = new Set([
  ts.SyntaxKind.InKeyword,
  ts.SyntaxKind.InstanceOfKeyword,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
]);
const PASS_LOGICAL = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

/**
 * The expression a reference's words travel in — null where none of them can be read out: a type, an index, a key's
 * test (`Object.hasOwn`, `in`), a comparison, a condition, a negation.
 */
function carrierOf(ref: ts.Node): ts.Node | null {
  let c: ts.Node = ref;
  for (;;) {
    const p = c.parent;
    if (!p) return c;
    if (ts.isTypeNode(p) || ts.isTypeQueryNode(p)) return null;
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === c) {
      c = p;
      continue;
    }
    if (ts.isElementAccessExpression(p) && p.argumentExpression === c) return null;
    if (ts.isCallExpression(p) && p.expression === c) {
      c = p;
      continue;
    }
    if (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertionExpression(p)) {
      c = p;
      continue;
    }
    if (ts.isCallExpression(p)) return /^Object\.(hasOwn|keys)$/u.test(p.expression.getText()) ? null : c;
    if (ts.isBinaryExpression(p) && COMPARE.has(p.operatorToken.kind)) return null;
    if (ts.isBinaryExpression(p) && PASS_LOGICAL.has(p.operatorToken.kind)) {
      c = p;
      continue;
    }
    if (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken) return null;
    if (ts.isTypeOfExpression(p)) return null;
    if (ts.isConditionalExpression(p)) {
      if (p.condition === c) return null;
      c = p;
      continue;
    }
    return c;
  }
}

/** Whether the words in `node` leave by its top-level declaration's own value: a const's initializer, a function's return. */
function flowsOut(node: ts.Node): boolean {
  let returned = false;
  for (let c: ts.Node = node, p = node.parent; p; c = p, p = p.parent) {
    if (ts.isSourceFile(p)) return ts.isVariableStatement(c) || (ts.isFunctionDeclaration(c) && returned);
    if (ts.isReturnStatement(p)) {
      returned = true;
      continue;
    }
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p) || ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p)) {
      const exprBody = ts.isArrowFunction(p) && p.body === c;
      if (!returned && !exprBody) return false;
      returned = false;
      if (ts.isFunctionDeclaration(p)) return ts.isSourceFile(p.parent);
      continue; // the function as a value: wherever IT goes
    }
    if (returned) {
      const control =
        ts.isBlock(p) ||
        ts.isIfStatement(p) ||
        ts.isTryStatement(p) ||
        ts.isCatchClause(p) ||
        ts.isSwitchStatement(p) ||
        ts.isCaseBlock(p) ||
        ts.isCaseClause(p) ||
        ts.isDefaultClause(p) ||
        ts.isForStatement(p) ||
        ts.isForOfStatement(p) ||
        ts.isForInStatement(p) ||
        ts.isWhileStatement(p) ||
        ts.isDoStatement(p) ||
        ts.isLabeledStatement(p);
      if (control) continue;
      return false;
    }
    if (ts.isVariableDeclaration(p) || ts.isVariableDeclarationList(p)) continue;
    if (ts.isVariableStatement(p)) return ts.isSourceFile(p.parent);
    if (ts.isStatement(p) || ts.isBlock(p)) return false;
  }
  return false;
}

interface Use {
  /** `path › declaration › name used`, the path relative to the repository. */
  key: string;
  into: 'result' | 'sink';
  line: number;
}

/** The closure from the literals: every carrier, and every use that is a sink or a listed result. */
function closure(seeds: readonly Literal[]): { tracked: Map<string, Set<string>>; uses: Use[] } {
  const tracked = new Map<string, Set<string>>();
  const track = (k: string, prop: string): boolean => {
    let s = tracked.get(k);
    if (!s) {
      s = new Set();
      tracked.set(k, s);
    }
    if (s.has(prop) || s.has('*')) return false;
    if (prop === '*') s.clear();
    s.add(prop);
    return true;
  };
  for (const l of seeds) if (l.seed) track(l.seed.target, l.seed.prop);

  const all = ROOTS.flatMap(filesUnder);
  const candidates = all.filter((f) => f.startsWith(`${AGENT}/`) || /wms\/agent\/|\.\.\/agent\//u.test(readFileSync(f, 'utf8')));
  const bindings = new Map(candidates.map((f) => [f, bindingsOf(f)] as const));

  let uses: Use[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    uses = [];
    for (const file of candidates) {
      const src = parse(file);
      const b = bindings.get(file)!;
      const inAgent = file.startsWith(`${AGENT}/`);
      visit(src, (n) => {
        if (!ts.isIdentifier(n) || !isReference(n)) return;
        const bound = b.get(n.text);
        if (!bound) return;
        let target: string;
        let refNode: ts.Node = n;
        if (bound[1] === '*') {
          if (!ts.isPropertyAccessExpression(n.parent) || n.parent.expression !== n) return;
          const [f, name] = originOf(bound[0], n.parent.name.text);
          target = keyOf(f, name);
          refNode = n.parent;
        } else target = keyOf(bound[0], bound[1]);
        const props = tracked.get(target);
        if (!props) return;
        const { stmt, name } = topOf(refNode);
        // A function naming itself (recursion) is not a use of its words.
        if (target === keyOf(file, name ?? '') && ts.isFunctionDeclaration(stmt)) return;
        const up = refNode.parent;
        const accessed = up && ts.isPropertyAccessExpression(up) && up.expression === refNode ? up.name.text : null;
        if (!props.has('*') && accessed !== null && !props.has(accessed)) return;
        if (insideSightWords(refNode)) return;
        const carrier = carrierOf(refNode);
        if (carrier === null) return;
        if (inAgent && name && flowsOut(carrier)) {
          if (track(keyOf(file, name), propOf(refNode, stmt))) changed = true;
          return;
        }
        const key = `${file} › ${name ?? '<module>'} › ${target.split('›')[1]}`;
        if (inAgent && name && ALLOWED_USES[key]?.into === 'result') {
          if (track(keyOf(file, name), propOf(refNode, stmt))) changed = true;
          uses.push({ key, into: 'result', line: lineOf(n) });
          return;
        }
        uses.push({ key, into: 'sink', line: lineOf(n) });
      });
    }
  }
  return { tracked, uses };
}

const LITERALS = literals();
const { tracked: TRACKED, uses: USES } = closure(LITERALS);

function exact<T extends { key: string }>(found: readonly T[], allowed: Record<string, { count: number }>, label: (f: T) => string) {
  const named = found.filter((f) => !(f.key in allowed)).map(label);
  const counts = new Map<string, number>();
  for (const f of found) counts.set(f.key, (counts.get(f.key) ?? 0) + 1);
  const drift = Object.entries(allowed)
    .filter(([key, a]) => (counts.get(key) ?? 0) !== a.count)
    .map(([key, a]) => `${key}: listed ${a.count}, found ${counts.get(key) ?? 0}`);
  return { named, drift };
}

describe('the VED price and the markup reach a person below the owner’s sight only in that person’s words (stage 1b LEAK-1)', () => {
  it('the fence reads the sites it names — not an empty tree', () => {
    expect(LITERALS.filter((l) => !l.wrapped).length).toBeGreaterThanOrEqual(30);
    expect(LITERALS.some((l) => l.wrapped)).toBe(true);
    for (const carrier of ['card-io.ts›CANCEL_WORDS', 'auto-gate.ts›AUTO_REFUSAL_WORDS', 'bot-door.ts›DECIDE_WORDS', 'morning.ts›morningWordOf']) {
      expect(TRACKED.has(`${AGENT}/${carrier}`), carrier).toBe(true);
    }
    expect(USES.filter((u) => u.into === 'sink').length).toBeGreaterThanOrEqual(10);
  });

  it('every literal carrying the words is a listed one, counted by its declaration', () => {
    const { named, drift } = exact(
      LITERALS.filter((l) => !l.wrapped),
      ALLOWED_LITERALS,
      (l) => `${l.key} (line ${l.line}) — «${l.text.slice(0, 60)}»`,
    );
    expect(named).toEqual([]);
    expect(drift).toEqual([]);
  });

  it('every use of them that leaves the module’s own values is a listed sink or result, counted', () => {
    const { named, drift } = exact(USES, ALLOWED_USES, (u) => `${u.key} (line ${u.line}) — ${u.into}`);
    expect(named).toEqual([]);
    expect(drift).toEqual([]);
    const wrongWay = USES.filter((u) => ALLOWED_USES[u.key] && ALLOWED_USES[u.key]!.into !== u.into).map((u) => `${u.key}: listed ${ALLOWED_USES[u.key]!.into}, found ${u.into}`);
    expect(wrongWay).toEqual([]);
  });

  it('every literal that reaches a card, a press, a seat card or the morning line has its twin — never the «🔒» line', () => {
    const checked = LITERALS.filter((l) => l.wrapped || (ALLOWED_LITERALS[l.key]?.reaches ?? []).some((r) => BELOW_ALL.has(r)));
    expect(checked.length).toBeGreaterThanOrEqual(15);
    const leaks: string[] = [];
    for (const l of checked) {
      if (VED_WORDS.test(twinWords(l.text))) leaks.push(`${l.key} (line ${l.line}) — «${l.text}» → «${twinWords(l.text)}»`);
      for (const sight of ['own', 'none'] as const) {
        const whole = sightWords(l.text, sight);
        const inline = sightWords(l.text, sight, { inline: true });
        if (VED_WORDS.test(whole) || whole.includes(HIDDEN_LINE)) leaks.push(`${l.key} (line ${l.line}) ${sight} — «${whole}»`);
        if (VED_WORDS.test(inline) || inline === HIDDEN_INLINE) leaks.push(`${l.key} (line ${l.line}) ${sight} inline — «${inline}»`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('every twin is said without the words, and no twin holds a phrase of the list', () => {
    for (const [phrase, twin] of SIGHT_TWINS) {
      expect(VED_WORDS.test(phrase), phrase).toBe(true);
      expect(VED_WORDS.test(twin), twin).toBe(false);
      for (const [other] of SIGHT_TWINS) expect(twin.toLowerCase().includes(other.toLowerCase()), `${twin} ⊃ ${other}`).toBe(false);
    }
    for (let i = 1; i < SIGHT_TWINS.length; i++) expect(SIGHT_TWINS[i - 1]![0].length).toBeGreaterThanOrEqual(SIGHT_TWINS[i]![0].length);
  });
});

describe('sightWords', () => {
  it('the owner reads the server’s sentence as written', () => {
    const text = '🧮 VED narxi + ustama\nVED chegirma bergan — bu narxga ustama qo‘shilmaydi';
    expect(sightWords(text, 'all')).toBe(text);
    expect(sightWords(text, 'all', { inline: true })).toBe(text);
  });

  it('below it a sentence is said by its twin, capitalised where it starts a sentence', () => {
    expect(sightWords('VED narxi yuborilmadi.', 'own')).toBe('Narx yuborilmadi.');
    expect(sightWords('Avval VED narxini so‘rang.', 'none')).toBe('Avval narxni so‘rang.');
    expect(sightWords('Bajarildi. VED narxi kutilmoqda', 'own')).toBe('Bajarildi. Narx kutilmoqda');
    // After an emoji the sentence still starts; the emoji stays where it was.
    expect(sightWords('💱 Ustama o‘zgardi — bu narx yuborilmaydi.', 'own')).toBe('💱 Narx hisobi o‘zgardi — bu narx yuborilmaydi.');
    // A count in front is inside the sentence: the twin stays lower case, as the phrase was.
    expect(sightWords('1 — ustama o‘zgargan — birinchi VED narxini o‘zingiz tasdiqlang', 'own')).toBe(
      '1 — narx hisobi o‘zgargan — birinchi narxni o‘zingiz tasdiqlang',
    );
    // Inline is never capitalised: it stands inside somebody else's line.
    expect(sightWords('VED narxi (ustamasiz)', 'none', { inline: true })).toBe('narx');
  });

  it('a whole sentence is said before a shorter phrase inside it', () => {
    expect(sightWords('VED chegirma bergan — ustamali narx kartaga yozilmaydi', 'own')).toBe('Hisob sharti bunga yo‘l qo‘ymaydi');
    expect(twinWords('🧮 VED narxi (ustamasiz)')).toBe('🧮 Narx javobi');
  });

  it('a line nobody gave a twin is withheld whole — the reader learns a line was there, not what it said', () => {
    expect(sightWords('Birinchi qator\nustama 5 % qo‘shiladi\nUchinchi qator', 'own')).toBe(`Birinchi qator\n${HIDDEN_LINE}\nUchinchi qator`);
    expect(sightWords('VED 120 dollar dedi', 'none')).toBe(HIDDEN_LINE);
    expect(sightWords('ustama 5 %', 'own', { inline: true })).toBe(HIDDEN_INLINE);
    expect(sightWords('Narx 120 $', 'own')).toBe('Narx 120 $');
  });

  it('twinWords says every phrase in the case its twin is written in', () => {
    expect(twinWords('VED javobi yoki ustama o‘zgardi — bu narx yuborilmadi')).toBe('narx hisobi o‘zgardi — bu narx yuborilmadi');
    expect(twinWords('hech narsa')).toBe('hech narsa');
  });
});
