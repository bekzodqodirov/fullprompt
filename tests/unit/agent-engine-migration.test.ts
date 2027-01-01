import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 0159 `agent_engine` (stage 1b, docs/ai-toliq/qurish/STAGE-1B-1C.md §3) read as TEXT — the promise its header makes
 * is «lists only WIDEN, so rolling the code back over this schema keeps working», and a promise about a migration is
 * checked against the migration, never restated beside it:
 *
 *  - every CHECK it re-makes admits everything the PREVIOUS definition admitted (found by walking the journal back,
 *    never typed here), and changes nothing but its lists — or, where it is no list, only ORs a case into a conjunct;
 *  - it narrows nothing else: no dropped table or column, no `SET NOT NULL`, no new NOT NULL column without a default,
 *    no row written or rewritten, and a CHECK it adds to an OLD table is on a counted list with why old rows pass it;
 *  - the drizzle declaration of every CHECK it defines says exactly what the SQL says (a twin left behind is a
 *    declaration that lies, found by nobody — the reserved-values fence reads the code's lists, not the twins);
 *  - no statement touches `ai_calc_passes` (stage 2 bills a reading on its own table), nothing is granted to the
 *    assistant's reader role, and NO migration or script writes a row of `agent_action_rights`: it ships empty, and a
 *    missing row is «Faqat odam» — a migration never makes a choice for him.
 *
 * Which values may be WRITTEN is `agent-engine-reserved.test.ts`'s; that the database takes them is
 * `agent-engine-kernel.integration.test.ts`'s.
 */

const root = join(__dirname, '..', '..');
const DIR = join(root, 'src/modules/platform/db/migrations');
const SCHEMA = join(root, 'src/modules/platform/db/schema');
const TAG = '0159_agent_engine';

const journal = JSON.parse(readFileSync(join(DIR, 'meta/_journal.json'), 'utf8')) as {
  entries: { idx: number; when: number; tag: string }[];
};
const tags = journal.entries.map((e) => e.tag);

/** A migration's SQL with its line comments gone (a sentence about a statement is not one); the breakpoint stays. */
function sqlOf(tag: string): string {
  return readFileSync(join(DIR, `${tag}.sql`), 'utf8').replace(/--(?!> statement-breakpoint)[^\n]*/gu, '');
}

const SQL = sqlOf(TAG);

/** The text between the `(` at `open` and its matching `)`, string literals ('' escapes included) skipped. */
function balanced(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'") {
      i += 1;
      while (i < text.length && !(text[i] === "'" && text[i + 1] !== "'")) i += text[i] === "'" ? 2 : 1;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error(`unbalanced parenthesis at ${open}`);
}

/** The body of the LAST definition of CHECK `name` in `text` — inline in a CREATE TABLE or by ADD CONSTRAINT, the
 * name quoted or not (0119 re-made two CHECKs unquoted; a finder blind to that spelling reads an older list). */
function checkOf(text: string, name: string): string | null {
  const hit = [...text.matchAll(new RegExp(`CONSTRAINT\\s+"?${name}"?\\s+CHECK\\s*\\(`, 'giu'))].at(-1);
  return hit ? balanced(text, hit.index! + hit[0].length - 1) : null;
}

/** Every CHECK a text DEFINES, by name, in order. */
function checksDefined(text: string): string[] {
  return [...text.matchAll(/CONSTRAINT\s+"?([a-z0-9_]+)"?\s+CHECK\s*\(/giu)].map((m) => m[1]!);
}

/** Every constraint a text DROPS, by name. */
function constraintsDropped(text: string): string[] {
  return [...text.matchAll(/DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?"?([a-z0-9_]+)"?/giu)].map((m) => m[1]!);
}

/** Tables a text creates. */
function tablesCreated(text: string): string[] {
  return [...text.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([a-z0-9_]+)"?/giu)].map((m) => m[1]!);
}

/**
 * An expression compared by MEANING of its spelling: names unquoted, keywords and names upper-cased, whitespace
 * collapsed — all OUTSIDE string literals, which are data and copied byte for byte (a regex `'^[a-z]…'` must not
 * compare equal to `'^[A-Z]…'`).
 */
function norm(expression: string): string {
  let out = '';
  for (let i = 0; i < expression.length; i += 1) {
    const ch = expression[i]!;
    if (ch === "'") {
      let j = i + 1;
      while (j < expression.length && !(expression[j] === "'" && expression[j + 1] !== "'")) j += expression[j] === "'" ? 2 : 1;
      out += expression.slice(i, j + 1);
      i = j;
    } else if (ch === '"') {
      continue;
    } else if (/\s/u.test(ch)) {
      if (!out.endsWith(' ') && !out.endsWith('(')) out += ' ';
    } else if (ch === ',') {
      out = `${out.trimEnd()}, `;
    } else if (ch === ')') {
      out = `${out.trimEnd()})`;
    } else {
      out += ch.toUpperCase();
    }
  }
  return out.replace(/ {2,}/gu, ' ').trim();
}

/** The `IN ( … )` lists of a NORMALISED expression, each as its literals. */
function inLists(normalised: string): string[][] {
  return [...normalised.matchAll(/\bIN ?\(([^()]*)\)/gu)].map((m) => [...m[1]!.matchAll(/'((?:[^']|'')*)'/gu)].map((v) => v[1]!));
}

/** A normalised expression with every list's contents elided: what must not move when only a list widens. */
function elided(normalised: string): string {
  return normalised.replace(/\bIN ?\([^()]*\)/gu, 'IN (…)');
}

/** The top-level operands of `op` (AND / OR) in a normalised expression — never inside parentheses or literals. */
function operands(normalised: string, op: 'AND' | 'OR'): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < normalised.length; i += 1) {
    const ch = normalised[i];
    if (ch === "'") {
      i += 1;
      while (i < normalised.length && !(normalised[i] === "'" && normalised[i + 1] !== "'")) i += normalised[i] === "'" ? 2 : 1;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (depth === 0 && normalised.startsWith(` ${op} `, i)) {
      // `BETWEEN a AND b` is one operand: its AND belongs to the BETWEEN.
      if (op === 'AND' && /\bBETWEEN \S+$/u.test(normalised.slice(from, i))) continue;
      parts.push(normalised.slice(from, i).trim());
      from = i + op.length + 2;
    }
  }
  parts.push(normalised.slice(from).trim());
  return parts;
}

/** `( x )` → `x`, only when the parentheses enclose the whole expression. */
function unwrapped(normalised: string): string {
  let e = normalised.trim();
  while (e.startsWith('(') && balanced(e, 0).length === e.length - 2) e = e.slice(1, -1).trim();
  return e;
}

/**
 * Does `next` admit every row `previous` admits, by the one other shape a re-make here takes: the same conjuncts in
 * the same order, each either unchanged or the old conjunct OR-ed with a new case. Anything else is not provably a
 * relaxation from the text, and is refused.
 */
function relaxes(previous: string, next: string): boolean {
  const before = operands(norm(previous), 'AND');
  const after = operands(norm(next), 'AND');
  if (before.length !== after.length) return false;
  return before.every((conjunct, i) => {
    if (unwrapped(after[i]!) === unwrapped(conjunct)) return true;
    const disjuncts = operands(unwrapped(after[i]!), 'OR');
    return disjuncts.length > 1 && unwrapped(disjuncts[0]!) === unwrapped(conjunct);
  });
}

/** The last migration BEFORE 0159, in journal order, that defines CHECK `name` — its tag and its body. */
function previousDefinition(name: string): { tag: string; body: string } | null {
  for (const tag of tags.slice(0, tags.indexOf(TAG)).reverse()) {
    const body = checkOf(sqlOf(tag), name);
    if (body !== null) return { tag, body };
  }
  return null;
}

/** What 0159 does that could refuse a row an older release writes or holds — empty for a migration that only relaxes. */
function narrowings(text: string, remade: readonly string[], replaced: readonly string[]): string[] {
  const found: string[] = [];
  const statements = text.split('--> statement-breakpoint').map((s) => s.replace(/\s+/gu, ' ').trim()).filter(Boolean);
  const created = new Set(tablesCreated(text));
  for (const s of statements) {
    if (/\bDROP\s+(?:TABLE|COLUMN|TYPE|VIEW)\b/iu.test(s)) found.push(`drops: ${s}`);
    if (/\bSET\s+NOT\s+NULL\b/iu.test(s)) found.push(`sets not null: ${s}`);
    if (/\bRENAME\b/iu.test(s)) found.push(`renames: ${s}`);
    if (/\bALTER\s+COLUMN\s+"?[a-z0-9_]+"?\s+(?:SET\s+DATA\s+)?TYPE\b/iu.test(s)) found.push(`retypes: ${s}`);
    if (/^(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE)\b/iu.test(s)) found.push(`writes rows: ${s}`);
    for (const m of s.matchAll(/\bADD\s+COLUMN\s+"?([a-z0-9_]+)"?([^,]*)/giu)) {
      if (/\bNOT\s+NULL\b/iu.test(m[2]!) && !/\bDEFAULT\b/iu.test(m[2]!)) found.push(`not-null column without a default: ${m[1]}`);
    }
    const dropped = /\bDROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?"?([a-z0-9_]+)"?/iu.exec(s)?.[1];
    if (dropped && !remade.includes(dropped) && !replaced.includes(dropped)) found.push(`drops a constraint for good: ${dropped}`);
    const unique = /^CREATE\s+UNIQUE\s+INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?"?[a-z0-9_]+"?\s+ON\s+"?([a-z0-9_]+)"?/iu.exec(s)?.[1];
    if (unique && !created.has(unique)) found.push(`unique index on an old table: ${unique}`);
    const altered = /^ALTER\s+TABLE\s+"?([a-z0-9_]+)"?\s+ADD\s+CONSTRAINT\s+"?([a-z0-9_]+)"?/iu.exec(s);
    if (altered && !created.has(altered[1]!) && !remade.includes(altered[2]!)) found.push(`new rule on an old table: ${altered[2]}`);
  }
  return found;
}

// ── the drizzle twins ─────────────────────────────────────────────────────────────────────────────────────────────

const schemaFiles = readdirSync(SCHEMA).filter((f) => f.endsWith('.ts'));
/** Every `check('<name>', sql`…`)` in the schema, its interpolated columns written as the SQL names them. */
const twins = new Map<string, { file: string; body: string }[]>();
for (const file of schemaFiles) {
  const text = readFileSync(join(SCHEMA, file), 'utf8');
  for (const m of text.matchAll(/check\(\s*'([a-z0-9_]+)'\s*,\s*sql`([^`]*)`/gu)) {
    const body = m[2]!.replace(/\$\{\w+\.(\w+)\}/gu, (_, prop: string) => `"${prop.replace(/[A-Z]/gu, (c) => `_${c.toLowerCase()}`)}"`);
    twins.set(m[1]!, [...(twins.get(m[1]!) ?? []), { file, body }]);
  }
}

// ── what 0159 does ────────────────────────────────────────────────────────────────────────────────────────────────

const defined = checksDefined(SQL);
const dropped = constraintsDropped(SQL);
const remade = dropped.filter((name) => defined.includes(name));
/** Dropped and not defined again under the same name: each named with what replaces it and why that only widens. */
const REPLACED: Record<string, string> = {
  agent_outbox_draft_id_key:
    'one outbox row per DRAFT becomes one per (draft, part): `UNIQUE (draft_id, part_no)` — every set of rows the old key admitted, the new one admits',
};
/** CHECKs 0159 adds to tables an older release already writes, each with why every row it can hold passes. */
const NEW_ON_OLD_TABLES: Record<string, string> = {
  agent_drafts_anchor_check: 'the anchor was NOT NULL until this migration dropped that, so every old row has one',
  agent_outbox_part_no_check: 'the column is born here with DEFAULT 1',
  agent_outbox_part_kind_check: 'the column is born here with DEFAULT \'prose\'',
  agent_outbox_block_ref_check: 'the column is born here, NULL',
  agent_outbox_answers_check: 'the answered line was NOT NULL until this migration dropped that',
  agent_outbox_draft_part_key: 'see REPLACED: the dropped key made every draft_id unique, so every (draft_id, 1) is',
};

describe('the readers of this file find what they are for — on the migrations that taught them', () => {
  it('a definition is found quoted or not, inline or added; a comment is not one', () => {
    expect(checkOf('ALTER TABLE t ADD CONSTRAINT foo_check CHECK (x IN (\'a\', \'b\'));', 'foo_check')).toBe("x IN ('a', 'b')");
    expect(checkOf('CREATE TABLE t (x text, CONSTRAINT "foo_check" CHECK ((x)::text <> \'(\'))', 'foo_check')).toBe("(x)::text <> '('");
    expect(checkOf(sqlOf('0119_price_icons'), 'ai_calc_passes_kind_check')).not.toBeNull();
    expect(sqlOf(TAG)).not.toMatch(/^\s*-- /mu);
    expect(SQL).toContain('--> statement-breakpoint');
  });

  it('0159 re-makes exactly the six CHECKs the plan names, and drops one key it replaces', () => {
    expect([...remade].sort()).toEqual([
      'agent_drafts_kind_check',
      'agent_outbox_body_check',
      'agent_outbox_status_check',
      'agent_runs_trigger_check',
      'tasks_origin_check',
      'telegram_chat_waits_kind_check',
    ]);
    expect(dropped.filter((name) => !remade.includes(name))).toEqual(Object.keys(REPLACED));
  });

  it('relaxes: an OR-ed case is a relaxation; a narrower bound, a new conjunct or a dropped OR is not', () => {
    const old = 'length(btrim("body")) > 0 AND length("body") <= 4000';
    expect(relaxes(old, '(length(btrim("body")) > 0 OR "part_kind" = \'file\') AND length("body") <= 4000')).toBe(true);
    expect(relaxes(old, old)).toBe(true);
    expect(relaxes(old, 'length(btrim("body")) > 0 AND length("body") <= 3000')).toBe(false);
    expect(relaxes(old, `${old} AND "part_no" = 1`)).toBe(false);
    expect(relaxes(`(${old}) OR x`, old)).toBe(false);
    // `BETWEEN 1 AND 9` is ONE operand of an AND, not two.
    expect(operands(norm('"n" BETWEEN 1 AND 9 AND "m" > 0'), 'AND')).toEqual(['N BETWEEN 1 AND 9', 'M > 0']);
  });

  it('narrowings: names each way a migration could refuse what an older release writes', () => {
    const create = 'CREATE TABLE "new_t" ("id" uuid);\n--> statement-breakpoint\n';
    const found = narrowings(
      [
        create,
        'ALTER TABLE "old_t" ALTER COLUMN "x" SET NOT NULL;',
        'ALTER TABLE "old_t" ADD COLUMN "y" text NOT NULL;',
        'ALTER TABLE "old_t" ADD COLUMN "z" text NOT NULL DEFAULT \'a\';',
        'ALTER TABLE "old_t" DROP COLUMN "w";',
        'INSERT INTO "agent_action_rights" ("action", "position") VALUES (\'open_code\', \'ozi\');',
        'ALTER TABLE "old_t" DROP CONSTRAINT "old_t_key";',
        'ALTER TABLE "old_t" ADD CONSTRAINT "old_t_new_check" CHECK ("x" > 0);',
        'ALTER TABLE "new_t" ADD CONSTRAINT "new_t_check" CHECK ("id" IS NOT NULL);',
        'ALTER TABLE "old_t" ALTER COLUMN "v" TYPE integer;',
        'CREATE UNIQUE INDEX "old_t_once" ON "old_t" ("x");',
        'CREATE UNIQUE INDEX "new_t_once" ON "new_t" ("id");',
      ].join('\n--> statement-breakpoint\n'),
      [],
      [],
    );
    expect(found.map((f) => f.split(':')[0])).toEqual([
      'sets not null',
      'not-null column without a default',
      'drops',
      'writes rows',
      'drops a constraint for good',
      'new rule on an old table',
      'retypes',
      'unique index on an old table',
    ]);
  });
});

describe('0159 only relaxes — rolling the code back over it keeps working', () => {
  it.each(remade)('%s admits everything its previous definition admitted', (name) => {
    const previous = previousDefinition(name);
    expect(previous, `${name}: no definition before ${TAG}`).not.toBeNull();
    const before = norm(previous!.body);
    const after = norm(checkOf(SQL, name)!);
    if (elided(before) === elided(after)) {
      const [oldLists, newLists] = [inLists(before), inLists(after)];
      expect(newLists.length, name).toBe(oldLists.length);
      oldLists.forEach((list, i) => {
        for (const value of list) expect(newLists[i], `${name} (${previous!.tag}) lost '${value}'`).toContain(value);
        expect(new Set(newLists[i]).size, `${name}: a value twice`).toBe(newLists[i]!.length);
        // It was re-made for a reason: something was added.
        expect(newLists[i]!.length, `${name}: re-made unchanged`).toBeGreaterThan(list.length);
      });
    } else {
      expect(relaxes(previous!.body, checkOf(SQL, name)!), `${name}: not provably wider than ${previous!.tag}`).toBe(true);
    }
  });

  it('it narrows nothing else; every rule it adds to an old table is on the counted list, with why old rows pass it', () => {
    const found = narrowings(SQL, remade, Object.keys(REPLACED));
    const newRules = found.filter((f) => f.startsWith('new rule on an old table: ')).map((f) => f.slice('new rule on an old table: '.length));
    expect(found.filter((f) => !f.startsWith('new rule on an old table: '))).toEqual([]);
    expect(newRules.sort()).toEqual(Object.keys(NEW_ON_OLD_TABLES).sort());
  });

  it('the replaced key: 0138 made draft_id unique inline (postgres names that `agent_outbox_draft_id_key`); the new key leads with it', () => {
    const create = sqlOf('0138_ai_sotuvchi');
    const at = /CREATE\s+TABLE\s+"agent_outbox"\s*\(/u.exec(create);
    expect(at).not.toBeNull();
    const body = balanced(create, at!.index + at![0].length - 1);
    expect(body).toMatch(/"draft_id"\s[^,]*\bUNIQUE\b/u);
    expect(norm(SQL)).toContain('ALTER TABLE AGENT_OUTBOX ADD CONSTRAINT AGENT_OUTBOX_DRAFT_PART_KEY UNIQUE (DRAFT_ID, PART_NO)');
  });

  it('touches no `ai_calc_passes` (stage 2 bills a reading on its own table) and grants nothing', () => {
    expect(SQL).not.toMatch(/ai_calc_passes/iu);
    expect(SQL).not.toMatch(/\bGRANT\b/iu);
  });
});

describe('agent_action_rights ships EMPTY — a missing row is «Faqat odam», and nothing makes the choice for him', () => {
  it('no migration inserts a row', () => {
    for (const tag of tags) expect(sqlOf(tag), tag).not.toMatch(/\bINSERT\s+INTO\s+"?agent_action_rights"?/iu);
  });

  it('no script (the seeds included) names the table — only the screen’s one writer, `setActionRight`, does', () => {
    const files = (function walk(dir: string): string[] {
      return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return walk(path);
        return /\.(?:ts|tsx|mjs|js|sh|sql)$/u.test(name) ? [path] : [];
      });
    })(join(root, 'scripts'));
    expect(files.length).toBeGreaterThan(0);
    expect(files.some((f) => f.endsWith('seed.ts'))).toBe(true);
    const naming = files.filter((f) => /agentActionRights|agent_action_rights/u.test(readFileSync(f, 'utf8')));
    expect(naming.map((f) => f.slice(root.length + 1))).toEqual([]);
  });
});

/** A later migration may widen a CHECK again (0182 added a bot wait): the declaration says what the LAST one says. */
const lastBody = (name: string) => tags.map((tag) => checkOf(sqlOf(tag), name)).filter((body) => body !== null).at(-1)!;

describe('the drizzle declaration of every CHECK 0159 defines says what the SQL says', () => {
  it('the twin reader sees the declarations (and writes a column as the SQL names it)', () => {
    expect(twins.get('agent_drafts_anchor_check')?.[0]?.body).toContain('"anchor_tg_message_id" IS NOT NULL');
    expect(defined.length).toBeGreaterThan(30);
  });

  it.each(defined)('%s', (name) => {
    const declared = twins.get(name) ?? [];
    expect(declared.length, `${name}: ${declared.length} drizzle declarations`).toBe(1);
    expect(norm(declared[0]!.body), `${name} in schema/${declared[0]!.file}`).toBe(norm(lastBody(name)));
  });
});
