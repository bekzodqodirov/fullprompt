import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Who an agent card reaches is ONE rule (stage 1b P3, plan §4.3 — «a derived fence lists the sites»): a card about a
 * chat goes to `cardRecipients` — the holder on a person's own account, the AI number's «Rahbar» (and the deputy once
 * it climbs) — through the seat-card helper (`notifySeatCard` / `queueSeatCard`), which reads them. A DIRECT staff send
 * under `src/modules/wms/agent/` names its people itself, so every one is listed here with whom it reaches and why: a
 * new direct send — a card written to `userIds: [managerUserId]` again, the pre-1b shape that would leave the AI
 * number's pair out — is red until it is either moved onto the helper or classified on purpose.
 *
 * Counted by the TypeScript parser over the module's code (comments are no calls, #725).
 */

const DIR = 'src/modules/wms/agent';
const DIRECT = new Set(['notifyStaffTelegram', 'queueStaffTelegram']);
const HELPERS = new Set(['notifySeatCard', 'queueSeatCard']);

/** Every direct staff send in the module, by file, with whom it reaches. */
const DIRECT_SITES: Readonly<Record<string, { n: number; who: string }>> = {
  'seat-cards.ts': { n: 1, who: 'THE helper: one copy per `cardRecipients` reader (+ `alsoTo`), each in its own sight' },
  'drafts.ts': { n: 1, who: 'a draft card: `cardRecipients` read on createDraft’s own transaction (#714)' },
  'case-card.ts': { n: 2, who: 'a question card: `cardRecipients` on the claim’s transaction; the deputy’s copy when it climbs' },
  // Stage 3a P1: the people of a TOPIC are no readers of the account's cards — each gets his own copy, by name.
  'case-route-job.ts': { n: 2, who: 'a question put to its topic’s people, one by one (their open places); the climb to the pair, whoever of the two is named' },
  'case-answer-job.ts': { n: 1, who: 'one line to the COLLEAGUE whose answer did not reach the customer — no reader of the account’s cards; the pair hears it through the helper' },
  'escalate.ts': { n: 1, who: 'a draft card’s climb: the deputy’s own copy, after `seatSpeakers` names him under the lock' },
  'auto-send.ts': {
    n: 3,
    who: 'the copies a card ALREADY reached (a silent card that rings, a card rung again — read off their rows) and the step-down alarm (`agentAlarmRecipients`, plan §4.3: stays as it is)',
  },
  'liveness.ts': { n: 2, who: '«AI javob bermayapti» and its clearing: `designated(supervisor)`' },
  'morning.ts': { n: 1, who: 'the 08:40 line: its designated readers' },
  'sample.ts': { n: 1, who: 'the 20:10 sample: its designated readers' },
  'off-reminder.ts': { n: 1, who: 'the forced-off reminder: the designated pair' },
  'takeover.ts': { n: 2, who: 'stage 3a P5: the one who took the chat with 🙋, alone — his hand-back card, and «AI davom ettirsinmi?» (one text, or none, per person)' },
  'complaint-case.ts': { n: 1, who: 'stage 3a P5: a complaint rung again — `cardRecipients({ escalated: true })`, each copy in its own reader’s sight, on the claim’s transaction' },
  'account-state.ts': { n: 1, who: 'the number’s own trouble: `designated(seat_phone)` and the pair (+ `reserve_phone` once it is closed)' },
  'big-customer.ts': { n: 1, who: 'the colleague the big customer was just handed to: his own message, on the hand-over’s transaction' },
  'test-card.ts': { n: 1, who: 'stage 3a P6 «Sinov kartasi»: the one stored person the owner pressed it for; it names no customer' },
  'weekly.ts': { n: 1, who: 'the Monday measurement: its designated readers, each in his own money sight' },
  'fact-check.ts': { n: 1, who: 'the nightly check’s line, in counts: `designated(supervisor)`' },
  'step-down.ts': { n: 1, who: 'an action moved to «So‘rab»: `designated(supervisor)`; it names no customer' },
  'friday.ts': { n: 1, who: 'stage 8 P3: the greeting stopped by blocks — `designated(supervisor)`; it names no customer' },
  'signals.ts': { n: 1, who: 'a signal (big cargo …): its topic’s designated people' },
};

function sendsIn(path: string): { direct: number; helper: number } {
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  let direct = 0;
  let helper = 0;
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
      if (name && DIRECT.has(name)) direct += 1;
      if (name && HELPERS.has(name)) helper += 1;
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  return { direct, helper };
}

describe('every direct staff send under agent/ is classified (stage 1b P3)', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.ts'));
  const counts = Object.fromEntries(files.map((f) => [f, sendsIn(join(DIR, f))]));

  it('the direct sends are exactly the listed ones — a new one is moved onto the seat-card helper or classified here', () => {
    const found = Object.fromEntries(Object.entries(counts).filter(([, c]) => c.direct > 0).map(([f, c]) => [f, c.direct]));
    expect(found).toEqual(Object.fromEntries(Object.entries(DIRECT_SITES).map(([f, s]) => [f, s.n])));
  });

  it('the cards about a chat go through the helper (the fence would be vacuous if nothing did)', () => {
    const helperFiles = Object.entries(counts).filter(([, c]) => c.helper > 0).map(([f]) => f);
    for (const f of ['case-answer-job.ts', 'owner-answer-job.ts', 'calc-loop.ts', 'bot-door.ts', 'jobs.ts', 'lessons.ts']) {
      expect(helperFiles, f).toContain(f);
    }
  });

  it('the helper itself reads the card’s recipients from the one rule', () => {
    // Its code, not the sentence that explains it (#725): `cardRecipients`' own rule over the speakers it has read.
    const src = readFileSync(join(DIR, 'seat-cards.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, '');
    expect(src).toMatch(/const speakers = await seatSpeakers\(input\.managerUserId, handle\);/u);
    expect(src).toMatch(/recipientsOf\(speakers, input\.escalated === true\)/u);
  });
});
