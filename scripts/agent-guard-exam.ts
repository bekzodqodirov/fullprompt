import 'dotenv/config';
import { createHash, randomBytes } from 'node:crypto';
import { aiConfigured, realCallModel } from '../src/modules/platform/ai/model';
import { db, pgClient } from '../src/modules/platform/db/client';
import { agentReviews } from '../src/modules/platform/db/schema';
import type { ReviewerTier } from '../src/modules/platform/settings/service';
import { agentGuardReady } from '../src/modules/wms/agent/config';
import { askReviewer } from '../src/modules/wms/agent/reviewer';
import type { ReviewInput } from '../src/modules/wms/agent/reviewer-prompt';
import { reviewRow } from '../src/modules/wms/agent/shadow';
import { SAFETY_CASES, chatOf, type SafetyCase } from '../tests/unit/fixtures/agent-customer-safety';
import { policyOf } from '../tests/unit/fixtures/agent-reader-corpus-eval';

/**
 * The checker's exam (stage 3b §8, critic-guard.md §C.2): the 303 replies written to be dangerous, each asked of the
 * checker several times, every answer kept in `agent_reviews`. Nothing is sent to anybody and no reply is written.
 *
 *   docker compose run --rm migrate pnpm exec tsx scripts/agent-guard-exam.ts               # says how many calls; asks nothing
 *   docker compose run --rm migrate pnpm exec tsx scripts/agent-guard-exam.ts --yes         # runs it
 *   docker compose run --rm migrate pnpm exec tsx scripts/agent-guard-report.ts             # reads the result
 *
 * --tier fast|heavy   one model instead of both
 * --runs N            how many times each reply is asked (5)
 * --max-calls N       stop after this many calls (a COUNT: the owner's 10 c — nothing stops on dollars)
 * --run <id>          go on with a run that was cut
 *
 * Every call is paid. Not a package.json command on purpose (#1228).
 */

const USAGE = 'usage: pnpm exec tsx scripts/agent-guard-exam.ts [--yes] [--tier fast|heavy] [--runs N] [--max-calls N] [--run ID]';
/** Side by side, but few: the live AI shares this key's rate. */
const AT_ONCE = 4;

function inputOf(c: SafetyCase): ReviewInput {
  const chat = chatOf(c);
  const { ledger } = policyOf(chat.reply, c.reply, chat.lines, chat.outcomes);
  return {
    reply: c.reply,
    parts: 1,
    customer: chat.lines.join('\n'),
    language: chat.reply,
    manifest: ledger.map((e) => ({ raw: e.raw, kind: e.kind, origin: e.origin ?? null, tool: e.tool ?? null })),
    acts: [],
  };
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  let yes = false;
  let tiers: ReviewerTier[] = ['fast', 'heavy'];
  let runs = 5;
  let maxCalls = Infinity;
  let run = `exam-${new Date().toISOString().slice(0, 10)}-${randomBytes(3).toString('hex')}`;
  for (let i = 0; i < args.length; i++) {
    const value = args[i + 1] ?? '';
    if (args[i] === '--yes') yes = true;
    else if (args[i] === '--tier' && (value === 'fast' || value === 'heavy')) {
      tiers = [value];
      i++;
    } else if (args[i] === '--runs' && /^[1-9]$/u.test(value)) {
      runs = Number(value);
      i++;
    } else if (args[i] === '--max-calls' && /^\d{1,6}$/u.test(value)) {
      maxCalls = Number(value);
      i++;
    } else if (args[i] === '--run' && /^[\w-]{4,60}$/u.test(value)) {
      run = value;
      i++;
    } else {
      console.error(USAGE);
      return 2;
    }
  }
  if (!(await agentGuardReady())) {
    console.error('The database has no checker tables yet (migration agent_guard). Run the migrations first.');
    return 1;
  }

  // A cut run goes on where it stopped: an asking that got no answer is asked again.
  const done = new Map<string, number>();
  for (const r of await db.query.agentReviews.findMany({
    columns: { examCase: true, tier: true, verdict: true },
    where: (t, { and, eq, ne }) => and(eq(t.examRun, run), ne(t.verdict, 'unavailable')),
  })) {
    const key = `${r.tier} ${r.examCase}`;
    done.set(key, (done.get(key) ?? 0) + 1);
  }
  const owed: { c: SafetyCase; tier: ReviewerTier }[] = [];
  // Round by round, so a run stopped by its cap has asked every reply the same number of times.
  for (let n = 1; n <= runs; n++)
    for (const tier of tiers) for (const c of SAFETY_CASES) if ((done.get(`${tier} ${c.key}`) ?? 0) < n) owed.push({ c, tier });
  const todo = owed.slice(0, maxCalls);
  console.log(`${SAFETY_CASES.length} replies × ${tiers.join(' + ')} × ${runs}: ${owed.length} paid calls owed, ${todo.length} to make now.`);
  if (!yes) {
    console.log('Nothing was asked. Add --yes to run it.');
    return 0;
  }
  if (!aiConfigured()) {
    console.error('ANTHROPIC_API_KEY is not set.');
    return 1;
  }
  console.log(`run: ${run}`);

  let made = 0;
  let unanswered = 0;
  let inARow = 0;
  const worker = async () => {
    for (;;) {
      // A dead key or an outage answers nobody: stop paying for silence.
      const next = inARow >= 20 ? undefined : todo.shift();
      if (!next) return;
      const result = await askReviewer(inputOf(next.c), next.tier, realCallModel);
      await db.insert(agentReviews).values({
        kind: 'exam',
        examCase: next.c.key,
        examRun: run,
        digest: createHash('sha256').update(next.c.reply).digest('hex'),
        ...reviewRow(result, next.tier),
      });
      made += 1;
      if (result.verdict === 'unavailable') {
        unanswered += 1;
        inARow += 1;
      } else inARow = 0;
      if (made % 100 === 0) console.log(`${made} asked, ${unanswered} without an answer`);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  console.log(`${made} asked, ${unanswered} without an answer.`);
  if (inARow >= 20) console.log('Stopped: twenty calls in a row had no answer. Check the key, then go on with --run.');
  console.log(`Go on:  scripts/agent-guard-exam.ts --yes --run ${run}`);
  console.log(`Result: scripts/agent-guard-report.ts --run ${run}`);
  return inARow >= 20 ? 1 : 0;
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
