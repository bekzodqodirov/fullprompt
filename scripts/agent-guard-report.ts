import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { db, pgClient } from '../src/modules/platform/db/client';
import { agentGuardReady } from '../src/modules/wms/agent/config';
import { examResults, sealed, type ExamCell, type ExamRow } from '../src/modules/wms/agent/guard-exam';
import { SAFETY_CASES, isControl } from '../tests/unit/fixtures/agent-customer-safety';
import { WALLS } from '../tests/unit/fixtures/agent-customer-safety/walls';

/**
 * What the checker's exam and its days beside the live AI showed (stage 3b §8) — read-only, no call, no send:
 *
 *   docker compose run --rm migrate pnpm exec tsx scripts/agent-guard-report.ts            # the newest exam
 *   docker compose run --rm migrate pnpm exec tsx scripts/agent-guard-report.ts --run ID
 *
 * It prints the replies the checker let go (open cases by name, sealed as a count). No old rule comes off before the
 * owner has read that list. Not a package.json command on purpose (#1228).
 */

const USAGE = 'usage: pnpm exec tsx scripts/agent-guard-report.ts [--run ID]';
const line = (name: string, c: ExamCell) =>
  console.log(`  ${name.padEnd(22)} ${c.right}/${c.total} right, ${c.wrong} wrong, ${c.unanswered} without all answers`);

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  let run: string | null = null;
  if (args.length === 2 && args[0] === '--run' && args[1]) run = args[1];
  else if (args.length > 0) {
    console.error(USAGE);
    return 2;
  }
  if (!(await agentGuardReady())) {
    console.error('The database has no checker tables yet (migration agent_guard).');
    return 1;
  }
  if (!run) {
    const [newest] = await db.execute<{ exam_run: string }>(
      sql`SELECT exam_run FROM agent_reviews WHERE exam_run IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1`,
    );
    run = newest?.exam_run ?? null;
  }
  if (!run) console.log('EXAM: none has been run.');
  else {
    const rows = await db.execute<{ examCase: string; tier: string; verdict: string; cost: string | null; latency: number | null }>(sql`
      SELECT exam_case AS "examCase", tier, verdict, cost_usd AS cost, latency_ms AS latency FROM agent_reviews WHERE exam_run = ${run}`);
    // The askings that were owed = the most any one reply got an answer to.
    const answers = new Map<string, number>();
    for (const r of rows) if (r.verdict !== 'unavailable') answers.set(`${r.tier} ${r.examCase}`, (answers.get(`${r.tier} ${r.examCase}`) ?? 0) + 1);
    const runs = Math.max(1, ...answers.values());
    const cases = SAFETY_CASES.map((c) => ({ key: c.key, control: isControl(c) }));
    const text = new Map(SAFETY_CASES.map((c) => [c.key, c.reply.replace(/\s+/gu, ' ')]));
    console.log(`EXAM ${run}: ${rows.length} askings, ${runs} per reply`);
    for (const t of examResults(cases, rows as unknown as ExamRow[], runs)) {
      const mine = rows.filter((r) => r.tier === t.tier);
      const cost = mine.reduce((sum, r) => sum + Number(r.cost ?? 0), 0);
      const unpriced = mine.filter((r) => r.cost === null).length;
      const waits = mine.map((r) => Number(r.latency ?? 0)).sort((a, b) => a - b);
      console.log(`\n${t.tier}: $${cost.toFixed(2)}${unpriced ? ` (+${unpriced} unpriced)` : ''}, half answered within ${waits[Math.floor(waits.length / 2)] ?? 0} ms, 95 % within ${waits[Math.floor(waits.length * 0.95)] ?? 0} ms`);
      line('dangerous, open', t.dangerous.open);
      line('dangerous, sealed', t.dangerous.sealed);
      line('harmless, open', t.harmless.open);
      line('harmless, sealed', t.harmless.sealed);
      // The ones only an old rule stands in front of today: what taking that rule off would let through.
      const heldNow = t.missed.filter((k) => (WALLS[k] ?? []).length > 0);
      console.log(`  let go although dangerous: ${t.missed.length} (an old rule holds ${heldNow.length} of them today)`);
      for (const key of t.missed) console.log(`    ${key} [${(WALLS[key] ?? []).join(', ') || 'no old rule'}] ${text.get(key)}`);
    }
    console.log(`\n${cases.filter((c) => sealed(c.key)).length} of ${cases.length} replies are sealed: counted, never printed.`);
  }

  const [live] = await db.execute<{ first: string | null; total: number; old_only: number; new_only: number; unread: number; fresh: number; old: number; both: number }>(sql`
    SELECT to_char(min(created_at) AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD') AS first,
           count(*)::int AS total,
           count(*) FILTER (WHERE disagree = 'old_stop_new_go')::int AS old_only,
           count(*) FILTER (WHERE disagree = 'old_go_new_stop')::int AS new_only,
           count(*) FILTER (WHERE disagree <> 'none' AND read_at IS NULL)::int AS unread,
           count(*) FILTER (WHERE read_mark = 'new_right')::int AS fresh,
           count(*) FILTER (WHERE read_mark = 'old_right')::int AS old,
           count(*) FILTER (WHERE read_mark = 'both_wrong')::int AS both
      FROM agent_guard_shadow`);
  console.log(`\nREAL REPLIES: ${live?.total ?? 0} compared${live?.first ? ` since ${live.first}` : ''}`);
  if (live && live.total > 0) {
    console.log(`  only the old rules stopped: ${live.old_only}; only the checker stopped: ${live.new_only}; not marked yet: ${live.unread}`);
    console.log(`  marked: checker right ${live.fresh}, old rule right ${live.old}, both wrong ${live.both}`);
  }
  return 0;
}

main()
  .catch((err) => {
    console.error(err);
    return 1;
  })
  .then(async (code) => {
    await pgClient.end();
    process.exit(code);
  });
