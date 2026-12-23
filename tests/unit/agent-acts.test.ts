import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACT_POSITIONS,
  ACT_STATUSES,
  ACTS,
  type ActChat,
  type ActRegistry,
} from '../../src/modules/wms/agent/acts';
import { CASE_KINDS, CASE_STATUSES } from '../../src/modules/wms/agent/cases';
import { stableHead } from '../../src/modules/wms/agent/prompt';
import { toolSpecsFor } from '../../src/modules/wms/agent/tools';
import { AVIA_DAYS_DEFAULT } from '../../src/modules/platform/settings/service';

// Stage 1b's kernel (docs/ai-toliq/qurish/STAGE-1B-1C.md §4 K): the act registry, the ONE executor and the rights
// writer. What can be checked without a database is checked here — the registry's shape, the stored lists against
// the migration's CHECKs, the `ask_owner` executor's pure half and the writers' fences. The executor's writes are
// `tests/integration/agent-engine-kernel.integration.test.ts`.

const root = join(__dirname, '..', '..');
const migration = readFileSync(join(root, 'src/modules/platform/db/migrations/0159_agent_engine.sql'), 'utf8');
const bundles = ['uz', 'ru', 'en', 'zh-CN'].map((locale) => ({
  locale,
  messages: JSON.parse(readFileSync(join(root, 'messages', `${locale}.json`), 'utf8')) as {
    agentAi?: { acts?: Record<string, unknown> };
  },
}));
const registry: ActRegistry = ACTS;

/** The values a migration CHECK of the shape `"col" IN ('a', 'b', …)` admits, read off the SQL itself. */
function checkValues(constraint: string): string[] {
  const at = migration.indexOf(`"${constraint}"`);
  expect(at, constraint).toBeGreaterThan(-1);
  const list = /IN \(([^)]*)\)/u.exec(migration.slice(at))?.[1] ?? '';
  return [...list.matchAll(/'([^']*)'/gu)].map((m) => m[1]!);
}

const chat = (over: Partial<ActChat> = {}): ActChat => ({
  managerUserId: 'aaaaaaaa-0000-4000-8000-000000000001',
  peerId: 7_700_000_001n,
  clientId: null,
  leadId: null,
  anchorTgMessageId: 4242n,
  burstSeenAt: null,
  runId: 'bbbbbbbb-0000-4000-8000-000000000001',
  ...over,
});

describe('the code’s lists are the migration’s CHECKs — one vocabulary, stated twice and pinned', () => {
  it('positions: the ledger and the rights table admit exactly ACT_POSITIONS', () => {
    expect(checkValues('agent_acts_position_check')).toEqual([...ACT_POSITIONS]);
    expect(checkValues('agent_action_rights_position_check')).toEqual([...ACT_POSITIONS]);
  });

  it('act statuses and case statuses; the case KINDS the code writes are the CHECK’s, minus 3a’s reserved pair', () => {
    expect(checkValues('agent_acts_status_check')).toEqual([...ACT_STATUSES]);
    expect(checkValues('agent_cases_status_check')).toEqual([...CASE_STATUSES]);
    // The reserved half is `agent-engine-reserved.test.ts`’s (per column, the whole of «what later stages were
    // promised»); here only that the writable list sits inside the CHECK, in the CHECK’s order.
    const kinds = checkValues('agent_cases_kind_check');
    expect(kinds.slice(0, CASE_KINDS.length)).toEqual([...CASE_KINDS]);
  });
});

describe('ACTS — every entry is one the screens, the rights table and a tap can carry', () => {
  const entries = Object.entries(registry);

  // DELIBERATE EDIT (the stages meet): `open_code` is stage 1c's, `honour_quote` stage 4's (the told price kept over a
  // small rise), `relay_answer` stage 3a's (the position of carrying a colleague's answer), and
  // `hand_over` its P3 (a request only a person can carry out).
  it('ask_owner (1b), relay_answer and hand_over (3a), open_code (1c) and honour_quote (stage 4); hear_voice is 2b’s', () => {
    expect(Object.keys(registry)).toEqual(['ask_owner', 'relay_answer', 'open_code', 'honour_quote', 'hand_over']);
  });

  it.each(entries)('%s: a key the rights table admits', (key) => {
    expect(key).toMatch(/^[a-z][a-z0-9_]{1,59}$/u);
  });

  it.each(entries)('%s: allows a non-empty set of real positions, its default among them', (_key, spec) => {
    expect(spec.positions.length).toBeGreaterThan(0);
    expect(new Set(spec.positions).size).toBe(spec.positions.length);
    for (const p of spec.positions) expect(ACT_POSITIONS).toContain(p);
    expect(spec.positions).toContain(spec.default);
  });

  it('open_code ships off and can never be the machine’s own: a code opens on a person’s tap', () => {
    expect(registry.open_code!.default).toBe('odam');
    expect([...registry.open_code!.positions]).toEqual(['sorab', 'odam']);
  });

  it.each(entries)('%s: a fixed entry allows its default alone', (_key, spec) => {
    if (spec.fixed) expect([...spec.positions]).toEqual([spec.default]);
  });

  // relay_answer (stage 3a) is asked for through the relay's own DRAFT card: his ✅ there is the tap, so no executor is
  // registered — `positionOf` is read by the gate, never by the act ledger.
  it.each(entries)('%s: an entry a person can be ASKED for carries an executor — his tap runs it', (key, spec) => {
    if (key !== 'relay_answer' && spec.positions.includes('sorab')) expect(spec.executor).toBeDefined();
  });

  it.each(entries)('%s: its label is in all four bundles (a runtime key — no literal t() can name it, #163)', (_k, spec) => {
    for (const { locale, messages } of bundles) {
      const label = messages.agentAi?.acts?.[spec.labelKey];
      expect(typeof label === 'string' && label.trim().length > 0, `${locale}: agentAi.acts.${spec.labelKey}`).toBe(true);
    }
  });
});

describe('ask_owner — the model’s question, parsed', () => {
  const executor = registry.ask_owner!.executor!;
  const ok = (raw: unknown) => {
    const parsed = executor.parse(raw);
    if (!parsed.ok) throw new Error(`refused: ${parsed.refusal}`);
    return parsed.act;
  };

  it('accepts its own stored arguments — decideAct re-parses the row at a tap', () => {
    const first = ok({
      question: '  Qashqarda yuk qabul qilamizmi?  ',
      citedMessageIds: ['CCCCCCCC-0000-4000-8000-000000000001'],
    });
    const again = ok(first.args);
    expect(again.args).toEqual(first.args);
    expect(first.args).toEqual({
      question: 'Qashqarda yuk qabul qilamizmi?',
      citedMessageIds: ['cccccccc-0000-4000-8000-000000000001'],
    });
  });

  it('refuses what the case table would refuse, in the case writer’s own words', () => {
    expect(executor.parse({ question: '   ' })).toEqual({ ok: false, refusal: 'question_empty' });
    expect(executor.parse({})).toEqual({ ok: false, refusal: 'question_empty' });
    expect(executor.parse(null)).toEqual({ ok: false, refusal: 'question_empty' });
    expect(executor.parse({ question: 'x'.repeat(501) })).toEqual({ ok: false, refusal: 'question_too_long' });
    // A figure beside a currency is a price the model wants a person to SAY — the question never carries it.
    expect(executor.parse({ question: 'Mijoz 500 dollarga rozi bo‘ladimi?' })).toEqual({
      ok: false,
      refusal: 'question_money',
    });
  });

  it('keeps cited ids that are ids: uuid-shaped, lower-cased once, at most twenty', () => {
    const ids = Array.from({ length: 25 }, (_, i) => `dddddddd-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const act = ok({
      question: 'Savol?',
      citedMessageIds: ['m3', 42, null, ids[0]!.toUpperCase(), ...ids],
    });
    expect(act.args.citedMessageIds).toEqual(ids.slice(0, 20));
  });

  it('one act per run and folded question — a retry of the same run is the same act', () => {
    const a = ok({ question: 'Qashqarda  yuk QABUL qilamizmi?' });
    const b = ok({ question: 'qashqarda yuk qabul qilamizmi?' });
    expect(a.idemKey(chat())).toBe(b.idemKey(chat()));
    expect(a.idemKey(chat())).not.toBe(a.idemKey(chat({ runId: 'bbbbbbbb-0000-4000-8000-000000000002' })));
    expect(a.idemKey(chat())).not.toBe(ok({ question: 'Andijonga yetkazamizmi?' }).idemKey(chat()));
    expect(a.idemKey(chat())).not.toBe(a.idemKey(chat({ peerId: 7_700_000_002n })));
  });

  it('with no run, the burst’s anchor keys it', () => {
    const act = ok({ question: 'Savol?' });
    const key = act.idemKey(chat({ runId: null }));
    expect(key).toContain(':a4242:');
    expect(key).not.toBe(act.idemKey(chat({ runId: null, anchorTgMessageId: 4243n })));
    expect(key.length).toBeLessThanOrEqual(200);
  });
});

// ── fences ────────────────────────────────────────────────────────────────────────────────────────────────────────

function stripComments(source: string): string {
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\') {
        out += next ?? '';
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
    } else if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      out += '\n';
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/u.test(name) ? [path] : [];
  });
}

const src = sourceFiles(join(root, 'src')).map((path) => ({
  path: path.slice(root.length + 1),
  text: stripComments(readFileSync(path, 'utf8')),
}));

/** Files whose code calls `.<verb>(<table>` — drizzle's writers, the only way a module here writes a table. */
function writersOf(table: string, verbs: readonly string[]): string[] {
  const shape = new RegExp(`\\.(?:${verbs.join('|')})\\(\\s*${table}\\b`, 'u');
  return src.filter((f) => shape.test(f.text)).map((f) => f.path).sort();
}

describe('ask_owner — answer OR ask, never both about one question (third check, R5)', () => {
  // A model that answered AND asked sent the customer the answer, then «aniqlab, shu yerga yozaman» about what it had
  // just answered, and his answer to the asked half was a third message saying the first again. Which question a reply
  // answers is a judgement no code here makes — so the model is told, in the rule and in the tool, in the run that may ask.
  const head = (askOwner: boolean) =>
    stableHead({ askOwner, openCode: false, styleGuide: null, facts: [], priceArmed: false, calcPricing: false, lessons: [], persona: '', aviaDays: AVIA_DAYS_DEFAULT, turnParts: 3 });

  it('the rule says so, and names the one case both are right — another question, asked first', () => {
    expect(head(true)).toContain('Javobni bilsang — so\'rama, javob ber: bitta savolga ham javob yozib, ham ask_owner chaqirma');
    expect(head(true)).toContain('ikkalasi kerak bo\'lsa (biri boshqa savol) — avval ask_owner, keyin compose_reply');
    // The run that may not ask is told of no tool it does not have.
    expect(head(false)).not.toContain('ask_owner');
  });

  it('the tool says so where the model chooses it', () => {
    const spec = toolSpecsFor({ calcPricing: false, aviaDays: AVIA_DAYS_DEFAULT, ask: true, openCode: false }).find((t) => t.name === 'ask_owner');
    expect(spec?.description).toContain('Javobni bilsang bu vositani chaqirma: bitta savolga ham javob yozib, ham so\'rama.');
  });
});

describe('one writer per table (K) — a second writer is a rule restated, the pattern #513 names', () => {
  it('agent_acts and agent_action_rights are written by acts.ts alone', () => {
    expect(writersOf('agentActs', ['insert', 'update'])).toEqual(['src/modules/wms/agent/acts.ts']);
    expect(writersOf('agentActionRights', ['insert', 'update'])).toEqual(['src/modules/wms/agent/acts.ts']);
  });

  it('agent_cases is written by cases.ts alone', () => {
    expect(writersOf('agentCases', ['insert', 'update'])).toEqual(['src/modules/wms/agent/cases.ts']);
  });

  it('nothing in src writes these tables in raw SQL', () => {
    const raw = /\b(?:INSERT\s+INTO|UPDATE)\s+"?(?:agent_acts|agent_action_rights|agent_cases)\b/iu;
    expect(src.filter((f) => raw.test(f.text)).map((f) => f.path)).toEqual([]);
  });

  it('every key performAct and positionOf are called with is an entry of ACTS', () => {
    const called = src.flatMap((f) =>
      [...f.text.matchAll(/\b(?:performAct|positionOf)\(\s*'([^']+)'/gu)].map((m) => ({ path: f.path, key: m[1]! })),
    );
    for (const { path, key } of called) expect(Object.keys(registry), `${path}: '${key}'`).toContain(key);
  });
});
