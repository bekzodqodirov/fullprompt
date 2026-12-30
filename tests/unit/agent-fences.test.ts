import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '@/modules/platform/db/schema';
import { isTelegramMuted, UNMUTABLE_TYPES } from '@/modules/platform/notifications/mutes';
import { AGENT_OPS, buttonsFor, parseCallback } from '@/modules/platform/telegram/staff-bot';
import { PURGED_TABLES } from '@/modules/wms/agent/purge';
import { TOOL_SPECS } from '@/modules/wms/agent/tools';

/**
 * The AI sotuvchi's fences — each derived from the code it guards, so a file
 * or a table added next month is caught the day it lands.
 */

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesUnder(p) : /\.tsx?$/.test(name) ? [p] : [];
  });
}

const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('the agent reads nothing wider than its own chat (review leak-11)', () => {
  const FORBIDDEN = ['platform/ai/tools', 'platform/ai/sql-runner', 'wms/bot/lookup', 'wms/search'];
  const files = filesUnder('src/modules/wms/agent');

  it('no file under wms/agent imports the staff toolset, the SQL runner, the staff lookup or the search', () => {
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const src = strip(readFileSync(file, 'utf8'));
      for (const bad of FORBIDDEN) {
        const re = new RegExp(`from\\s+['"][^'"]*${bad.replace('/', '\\/')}['"]|import\\(\\s*['"][^'"]*${bad.replace('/', '\\/')}['"]`);
        expect(re.test(src), `${file} imports ${bad}`).toBe(false);
      }
    }
  });

  it('the toolset is the closed list the review agreed', () => {
    expect(TOOL_SPECS.map((t) => t.name).sort()).toEqual(
      // avia_estimate: his 2026-10-24 rate × the customer's kilos (§17.14).
      // calc_price: the VED answer's CLIENT price, computed by code (SPEC-P2-v2 §2.3) — offered only while the run quotes them.
      // ask_owner: the model's question to a person, a case beside the reply (stage 1b P2) — offered only to a run that may ask;
      // avia_address beside it: the flight's address, asked on the reply's own card (his 17 c, review REG-1).
      // open_code: the code and the address asked of a person, the code itself never the model's (stage 1c P6).
      // receiving_address: our warehouse in China, only once the customer said the road (stage 3b) — offered with ready texts on.
      // concede, payment_claim, debt_request: the customer's own words about money, each a person's answer (stage 6).
      // hand_over: a request only a person can carry out becomes his task; the model names LINES, never a number (3a P3).
      ['ask_owner', 'avia_address', 'avia_estimate', 'calc_checklist', 'calc_price', 'cargo_status', 'cargo_volume', 'compose_reply', 'concede', 'debt_request', 'hand_over', 'kb_search', 'open_code', 'own_balance', 'payment_claim', 'receiving_address', 'yolkira_estimate'].sort(),
    );
    // compose_reply is the strict terminal one; nothing takes a client id or a code.
    expect(TOOL_SPECS.find((t) => t.name === 'compose_reply')!.strict).toBe(true);
    for (const t of TOOL_SPECS) {
      const props = Object.keys((t.input_schema as { properties: Record<string, unknown> }).properties);
      for (const p of props) expect(/client|code|phone|peer/i.test(p), `${t.name}.${p}`).toBe(false);
    }
  });
});

/**
 * Law 4 inside the agent (SPEC-P2-v2 §2.6, judge money 14): a calculation's AMOUNTS are read by ONE file — calc-price,
 * whose only output is the client price (and the holder's own card line). Defined by what is READ, so it is neither red
 * on day one nor vacuous:
 *  - calc-loop's `amountText` is the holder's own «💵 Hisob javobi keldi» text — passed in by calc/service, never
 *    selected here, and named by no pattern below;
 *  - drafts' `offerStandsSql` is a predicate (a row stands or not) — no amount leaves it;
 *  - the offer step's `recordOffer` call (part 2's P4) writes the client price and reads no amount back.
 */
const LAW4_READS: readonly RegExp[] = [
  /\banswer_amount\b|\banswerAmount\b/u,
  /\b(?:total_usd|customs_usd|freight_usd|extras_usd|discount_usd)\b|\b(?:totalUsd|customsUsd|freightUsd|extrasUsd|discountUsd)\b/u,
  /\bbreakdown\b/u,
  /\b(?:standingAnchorsFor|currentSealFor|loadWorkspace|quoteWriterFor|lastReleasedOfferFor)\b/u,
];

/** The one file that may read a calculation's amounts. */
const LAW4_READER = join('src/modules/wms/agent', 'calc-price.ts');

function law4Violations(files: readonly { path: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (f.path === LAW4_READER) continue;
    for (const re of LAW4_READS) if (re.test(f.src)) out.push(`${f.path} ${re.source}`);
  }
  return out;
}

describe('law 4 — the VED’s figure is read by calc-price alone (SPEC-P2-v2 §2.6)', () => {
  const files = filesUnder('src/modules/wms/agent').map((path) => ({ path, src: strip(readFileSync(path, 'utf8')) }));

  it('no agent file but calc-price selects an answer amount, a seal’s money columns or a calculation reader', () => {
    expect(files.length).toBeGreaterThan(10);
    expect(law4Violations(files)).toEqual([]);
  });

  it('…and calc-price is the one that does (re-anchor: the fence must see its subject)', () => {
    const reader = files.find((f) => f.path === LAW4_READER);
    expect(reader, 're-anchor: calc-price.ts').toBeDefined();
    expect(LAW4_READS.slice(0, 2).every((re) => re.test(reader!.src))).toBe(true);
  });

  it('a planted read anywhere else is caught — the fence is not vacuous', () => {
    const planted = [{ path: join('src/modules/wms/agent', 'tools.ts'), src: "const rows = await db.execute(sql`SELECT r.answer_amount FROM calc_requests r`);" }];
    expect(law4Violations(planted)).toHaveLength(1);
    expect(law4Violations([{ path: join('src/modules/wms/agent', 'run.ts'), src: 'const w = await loadWorkspace(id);' }])).toHaveLength(1);
    expect(law4Violations([{ path: join('src/modules/wms/agent', 'run.ts'), src: 'select({ t: calcVersions.totalUsd })' }])).toHaveLength(1);
  });
});

describe('a purged chat takes every agent copy with it (review leak-9)', () => {
  /** Tables keyed by (account, Telegram person) that the purge treats on purpose elsewhere. */
  const HANDLED_ELSEWHERE: Record<string, string> = {
    tg_messages: 'purgeExcludedChat deletes them itself',
    tg_outbox: 'kept deliberately — a queue record, not the conversation (round 22)',
    tg_chat_rules: 'the exclude decision IS the rule',
    tg_chat_reads: 'a read pointer, no text',
    tg_peer_index: 'a phone hash, no text',
    payment_claims: 'the accountant’s record of money a customer says he sent — a finance fact, like the ledger row it is matched to (0170)',
  };

  it('every table with manager_user_id + peer_id is named by the purge or by a reason', () => {
    const keyed: string[] = [];
    for (const value of Object.values(schema)) {
      if (!value || typeof value !== 'object' || !(Symbol.for('drizzle:IsDrizzleTable') in (value as object))) continue;
      const cols = (Object.values(getTableColumns(value as never)) as { name: string }[]).map((c) => c.name);
      if (cols.includes('manager_user_id') && cols.includes('peer_id')) keyed.push(getTableName(value as never));
    }
    expect(keyed).toContain('agent_drafts');
    for (const table of keyed) {
      const named = (PURGED_TABLES as readonly string[]).includes(table) || table in HANDLED_ELSEWHERE;
      expect(named, `${table} is keyed by chat and the purge does not name it`).toBe(true);
    }
  });

  it('every table with an FK to agent_drafts is named by the purge or by a reason (0148, spec §3.2)', () => {
    /** Tables that point at a draft and are deliberately NOT a chat's copy. */
    const SURVIVES: Record<string, string> = {
      agent_lessons:
        'his instruction to EVERY chat, refused personal details at write — it survives the purge with draft_id NULL (0148)',
      agent_offers:
        'a money fact: the offer row survives every chat purge, and so must its «the machine wrote it» mark, or the machine’s offer becomes payable (0149, SPEC-P2-v2 §2.4a)',
    };
    const pointing: string[] = [];
    for (const value of Object.values(schema)) {
      if (!value || typeof value !== 'object' || !(Symbol.for('drizzle:IsDrizzleTable') in (value as object))) continue;
      const fks = getTableConfig(value as never).foreignKeys;
      if (fks.some((fk) => getTableName(fk.reference().foreignTable) === 'agent_drafts')) pointing.push(getTableName(value as never));
    }
    expect(pointing).toEqual(expect.arrayContaining(['agent_outbox', 'agent_auto_verdicts', 'agent_lessons']));
    for (const table of pointing) {
      const named = (PURGED_TABLES as readonly string[]).includes(table) || table in SURVIVES;
      expect(named, `${table} points at a draft and the purge does not name it`).toBe(true);
    }
    // A table the purge leaves standing must let its draft go: SET NULL, never a refusal of the purge's DELETE.
    for (const table of Object.keys(SURVIVES)) {
      const t = Object.values(schema).find((v) => v && typeof v === 'object' && Symbol.for('drizzle:IsDrizzleTable') in (v as object) && getTableName(v as never) === table);
      const fk = getTableConfig(t as never).foreignKeys.find((f) => getTableName(f.reference().foreignTable) === 'agent_drafts');
      expect(fk?.onDelete, table).toBe('set null');
    }
  });

  it('every agent card type is blanked by the purge, or is about no chat (review I5)', () => {
    /** Types that name an account or a day, never one customer's chat. */
    const NO_CHAT: Record<string, string> = {
      AgentMail: 'a letter in the AI’s mailbox (0179) — no Telegram chat to purge',
      AgentCapReached: "the day's cap — no customer in it",
      AgentForcedOff: 'the account switched itself off — no customer in it',
      TgAccountPaused: 'the account was limited — no customer in it',
      AgentAccountState: 'the AI’s number is limited, frozen or gone and what to do about it — no customer in it (stage 7)',
      AgentTariffNotice: 'the website table runs out and the China column is his to vouch for (0148, §1.6) — no customer in it',
      // Stage 1a (0151, §4.5): three lines that count and link to the page — never a customer's name, text or phone
      // (leak-13), so one text serves every recipient and no chat is quoted. `AgentSignal` names a chat's lead and is
      // blanked by the purge instead (J15).
      AgentMorning: 'yesterday’s counts by reason and a link to the page — no customer in it (stage 1a §4.5)',
      AgentTestCard: '«Sinov kartasi»: a fixed sentence that names nobody (stage 3a §4.6)',
      AgentWeekly: 'last week in counts and a link to the page — no customer in it (stage 9 P2)',
      AgentSample: 'how many replies wait to be marked tonight and a link to the page — no customer in it (stage 1a §4.5)',
      AgentLiveness: 'how many customers wait and since when, and a link to the page — no customer in it (stage 1a §4.5)',
    };
    const src = strip(readFileSync('src/modules/wms/agent/purge.ts', 'utf8'));
    const where = src.slice(src.indexOf('function chatCardsWhere'), src.indexOf('export async function purgeAgentChat'));
    expect(where.length, 're-anchor: chatCardsWhere').toBeGreaterThan(100);
    for (const type of UNMUTABLE_TYPES) {
      const named = where.includes(`'${type}'`) || type in NO_CHAT;
      expect(named, `${type} can quote a chat and the purge does not blank it`).toBe(true);
    }
  });

  it('every AgentNotice writer names the chat by the very key the purge matches a notice by (identity review)', () => {
    const purge = strip(readFileSync('src/modules/wms/agent/purge.ts', 'utf8'));
    const where = purge.slice(purge.indexOf('function chatCardsWhere'), purge.indexOf('export async function purgeAgentChat'));
    const clause = where.slice(where.indexOf("'AgentNotice'"));
    const key = /payload\}->>'([a-zA-Z]+)' = \$\{String\(input\.peerId\)\}/u.exec(clause)?.[1];
    expect(key, 're-anchor: the purge’s AgentNotice clause').toBeTruthy();
    const writers = filesUnder('src').filter((file) => /type:\s*'AgentNotice'/u.test(strip(readFileSync(file, 'utf8'))));
    expect(writers.length, 're-anchor: an AgentNotice writer').toBeGreaterThan(0);
    for (const file of writers) {
      const src = strip(readFileSync(file, 'utf8'));
      for (const at of [...src.matchAll(/type:\s*'AgentNotice'/gu)].map((m) => m.index!)) {
        // The call's own object: from the type to the call's closing «})».
        const call = src.slice(at, src.indexOf('})', at));
        expect(call, `${file}: an AgentNotice without the chat the purge finds it by`).toMatch(
          new RegExp(`extra:\\s*\\{[^}]*\\b${key}:\\s*String\\(`, 'u'),
        );
      }
    }
  });

  /**
   * The big-cargo signal (stage 1a, J15): its copies sit on the rows of the colleagues HE designated — never only the
   * account holder's — so the purge must find it by the CHAT it names (both payload keys) with no recipient term, and
   * every writer must put both keys in its payload. Zero writers is allowed until P4 lands `sendSignal`; the planted
   * cases below keep the writer half from being vacuous meanwhile.
   */
  const SIGNAL_KEYS = ['managerUserId', 'peerId'] as const;
  function signalWriterViolations(file: string, src: string): string[] {
    const out: string[] = [];
    for (const at of [...src.matchAll(/type:\s*'AgentSignal'/gu)].map((m) => m.index!)) {
      const call = src.slice(at, src.indexOf('})', at));
      const extra = /extra:\s*\{([^}]*)\}/u.exec(call)?.[1];
      if (extra === undefined) {
        out.push(`${file}: an AgentSignal with no extra`);
        continue;
      }
      if (!/\bmanagerUserId\b/u.test(extra)) out.push(`${file}: an AgentSignal without managerUserId`);
      // `'0'` is «no chat»: a signal about a client handed over names his code and a card, never a chat's words.
      if (!/\bpeerId:\s*(?:String\(|'0'(?=\s*(?:,|$)))/u.test(extra)) out.push(`${file}: an AgentSignal without peerId: String(…)`);
    }
    return out;
  }

  it('the purge finds a signal by the chat it names, on every recipient’s row — both keys, no recipient term (J15)', () => {
    const purge = strip(readFileSync('src/modules/wms/agent/purge.ts', 'utf8'));
    const where = purge.slice(purge.indexOf('function chatCardsWhere'), purge.indexOf('export async function purgeAgentChat'));
    const from = where.indexOf("'AgentSignal'");
    expect(from, 're-anchor: the purge’s AgentSignal clause').toBeGreaterThan(0);
    // Up to the next alternative, or to the end of the function when it is the last one.
    const rest = where.slice(from);
    const clause = rest.includes('OR (') ? rest.slice(0, rest.indexOf('OR (')) : rest;
    for (const key of SIGNAL_KEYS) expect(clause, key).toContain(`->>'${key}'`);
    expect(clause).toContain('${String(input.peerId)}');
    expect(clause, 'a recipient term would blank the holder’s copy and leave the colleagues’').not.toMatch(/notifications\.userId/u);
  });

  it('every AgentSignal writer names the chat by both keys the purge matches it by (J15)', () => {
    const writers = filesUnder('src').filter((file) => /type:\s*'AgentSignal'/u.test(strip(readFileSync(file, 'utf8'))));
    const violations = writers.flatMap((file) => signalWriterViolations(file, strip(readFileSync(file, 'utf8'))));
    expect(violations).toEqual([]);
    // Not vacuous while P4's writer is still to come: a planted writer of each wrong shape is named, the right one is not.
    const call = (extra: string) => `await notifyStaffTelegram({ userIds, type: 'AgentSignal', text, ${extra} })`;
    expect(signalWriterViolations('x.ts', call('extra: { managerUserId: holderId, peerId: String(peerId) }'))).toEqual([]);
    expect(signalWriterViolations('x.ts', call('extra: { peerId: String(peerId) }'))).toHaveLength(1);
    expect(signalWriterViolations('x.ts', call('extra: { managerUserId: holderId, peerId }'))).toHaveLength(1);
    expect(signalWriterViolations('x.ts', call('silent: true'))).toHaveLength(1);
  });

  it('the purge asks 0151’s probe BEFORE its transaction and touches the two 1a tables only under it (J14)', () => {
    // One migration behind the tables do not exist: a DELETE on them inside the transaction would abort the whole
    // purge, and «🚫 Shaxsiy» would purge nothing at all.
    const src = strip(readFileSync('src/modules/wms/agent/purge.ts', 'utf8'));
    const body = src.slice(src.indexOf('export async function purgeAgentChat'));
    const probe = /const (\w+) = await agentToliq1aReady\(\);/u.exec(body);
    expect(probe, 're-anchor: the 0151 probe in purgeAgentChat').not.toBeNull();
    expect(probe!.index).toBeLessThan(body.indexOf('db.transaction('));
    const open = body.indexOf(`if (${probe![1]}) {`);
    expect(open, 're-anchor: the guarded block').toBeGreaterThan(body.indexOf('db.transaction('));
    let depth = 0;
    let close = open;
    for (let i = body.indexOf('{', open); i < body.length; i += 1) {
      if (body[i] === '{') depth += 1;
      else if (body[i] === '}' && --depth === 0) {
        close = i;
        break;
      }
    }
    const guarded = body.slice(open, close);
    for (const table of ['agentSignals', 'agentSamples']) {
      expect(guarded, `${table} is deleted under the probe`).toContain(`tx.delete(${table})`);
      expect(body.split(`tx.delete(${table})`).length - 1, `${table} is deleted nowhere else`).toBe(1);
    }
  });

  it('purgeExcludedChat calls the agent purge before it deletes the messages', () => {
    const src = strip(readFileSync('src/modules/wms/crm/chat-rules.ts', 'utf8'));
    const body = src.slice(src.indexOf('export async function purgeExcludedChat'));
    expect(body.indexOf('purgeAgentChat(')).toBeGreaterThan(0);
    expect(body.indexOf('purgeAgentChat(')).toBeLessThan(body.indexOf('db.delete(tgMessages)'));
  });
});

describe('platform still reaches wms only by dynamic import', () => {
  it('the static platform → wms imports are exactly the two that predate this round', () => {
    // A VALUE import is the dependency the rule forbids; `import type` is
    // erased at compile time (Sakkiz round 3's collector names wms's shapes
    // that way, docs/SAKKIZ-R3.md K13), so it is not one.
    const offenders = filesUnder('src/modules/platform').filter((file) =>
      /^import(?!\s+type\b)[^;]*from\s+['"][^'"]*\/wms\//m.test(strip(readFileSync(file, 'utf8'))),
    );
    expect(offenders.map((f) => f.replace(/^src\/modules\/platform\//, '')).sort()).toEqual(
      ['telegram/bot.ts', 'telegram/client-cabinet.ts'].sort(),
    );
  });
});

describe('the agent’s cards cannot be muted (his Q16 ⭐)', () => {
  it('not by name, not by group, not by «all»', () => {
    for (const type of UNMUTABLE_TYPES) {
      expect(isTelegramMuted(['all'], type), type).toBe(false);
      expect(isTelegramMuted([type], type), type).toBe(false);
    }
    // …and everything else still mutes as before.
    expect(isTelegramMuted(['all'], 'TaskAssigned')).toBe(true);
  });
});

describe('the ag: grammar', () => {
  it('parses every op with a uuid, the digest only as eight hex — and refuses a non-letter (stage 1b took the last six letters, `q` among them)', () => {
    const id = '0f1e2d3c-4b5a-4968-8776-655443322110';
    for (const op of AGENT_OPS) expect(parseCallback(`ag:${op}:${id}`)).toEqual({ kind: 'agent', op, id });
    expect(parseCallback(`ag:s:${id}:a1b2c3d4`)).toEqual({ kind: 'agent', op: 's', id, digest: 'a1b2c3d4' });
    expect(parseCallback(`ag:s:${id}:zzzz`)).toBeNull();
    // Every letter a-z is taken now (STAGE-1B-1C.md §4.0), so the «unknown op» example is a digit and a capital.
    expect([...'abcdefghijklmnopqrstuvwxyz'].every((l) => (AGENT_OPS as readonly string[]).includes(l))).toBe(true);
    expect(parseCallback(`ag:7:${id}`)).toBeNull();
    expect(parseCallback(`ag:Q:${id}`)).toBeNull();
    // The old approval grammar is untouched.
    expect(parseCallback(`a:1:${id}`)).toMatchObject({ kind: 'approval' });
  });

  it('the wms door’s press letters are the parser’s own — derived, never restated (spec SPEC-P1-v2 §6)', () => {
    const door = strip(readFileSync('src/modules/wms/agent/bot-door.ts', 'utf8'));
    expect(door).toMatch(/import type \{ AgentOp as BotAgentOp \} from '\.\.\/\.\.\/platform\/telegram\/staff-bot'/u);
    expect(door).toMatch(/export type AgentOp = BotAgentOp;/u);
    // No second list of letters anywhere in the door: a union of one-letter strings is the restatement.
    expect(door).not.toMatch(/export type AgentOp\s*=\s*'[a-z]'/u);
  });
});

describe('every button an agent card DRAWS is one the parser takes (spec SPEC-P1-v2 §6, #939)', () => {
  // The grammar test above walks AGENT_OPS — the letters the parser knows. This one walks the KEYBOARDS: an
  // unparsed callback is answered by nobody and spins for fifteen seconds, and a button drawn with a letter the
  // parser never learned (or an id it refuses) is found only here. Every payload SHAPE is built — each key the
  // cards write, on and off — so a key added next month is one more line in `FLAGS`, not a new test.
  const id = '0f1e2d3c-4b5a-4968-8776-655443322110';
  const FLAGS = ['live', 'blocked', 'kbAsk', 'ask', 'teach', 'autoSent', 'autoBad', 'autoCancel'] as const;
  const drawn = new Set<string>();
  const check = (type: string, payload: Record<string, unknown>) => {
    for (const b of (buttonsFor(type, payload) ?? []).flat()) {
      if (!('callback_data' in b)) continue;
      const parsed = parseCallback(b.callback_data);
      expect(parsed, `${type} ${JSON.stringify(payload)} draws «${b.text}» → ${b.callback_data}`).toMatchObject({ kind: 'agent' });
      expect(AGENT_OPS as readonly string[]).toContain((parsed as { op: string }).op);
      expect(Buffer.byteLength(b.callback_data), b.callback_data).toBeLessThanOrEqual(64);
      drawn.add((parsed as { op: string }).op);
    }
  };

  it('the draft card, in every shape its payload can take', () => {
    for (let mask = 0; mask < 2 ** FLAGS.length; mask++) {
      const flags = Object.fromEntries(FLAGS.map((f, i) => [f, (mask & (1 << i)) !== 0]));
      for (const digest of ['a1b2c3d4', undefined]) {
        for (const autoAt of [null, '2026-11-13T10:00:00.000Z']) {
          check('AgentDraft', { draftId: id, kind: 'reply', text: 'x', ...flags, ...(digest ? { digest } : {}), autoAt });
        }
      }
    }
    // …and it really drew them: ✅ ✏️ ❌ 🙋, the countdown's ⏸, the sent card's 👎, the remember row, ✍️ and 📝.
    for (const op of ['s', 'e', 'r', 'h', 'a', 'f', 'g', 'u', 'z', 'j', 'l']) expect([...drawn], op).toContain(op);
  });

  it('the other agent cards, and the rows the door itself draws under a press', async () => {
    check('AgentTariffNotice', { holderId: id, fingerprint: 'a1b2c3d4', text: 'x' });
    check('AgentCalcAnswered', { requestId: id, priceable: true, text: 'x' });
    check('AgentStranger', { ruleId: id, text: 'x' });
    check('AgentCodeEcho', { ruleId: id, clientId: '019a2b3c-4d5e-7f00-8a1b-2c3d4e5f6071', text: 'x' });
    // The AI's own question (stage 1b P2): «✍️ Javob yozish» and «🙋 Suhbat meniki» while it waits — and an answered,
    // closed or expired card draws none (its link is a URL button, outside this walk). An id in capitals is lowered:
    // the parser takes the lowercase shape only.
    check('AgentCase', { caseId: id, live: true, text: 'x' });
    check('AgentCase', { caseId: id.toUpperCase(), live: true, text: 'x' });
    expect(buttonsFor('AgentCase', { caseId: id, live: false, text: 'x' })).toBeNull();
    expect(buttonsFor('AgentCase', { caseId: id, text: 'x' })).toBeNull();
    expect(buttonsFor('AgentCase', { caseId: 'not-a-case', live: true, text: 'x' })).toBeNull();
    for (const op of ['t', 'p', 'n', 'k', 'x', 'c', 'b', 'i', 'm']) expect([...drawn], op).toContain(op);
    // The «📌/👤/✖» row under his ✍️ answer's acknowledgement (§2.3) is drawn by the door, not by a card.
    const { answerKbRow } = await import('@/modules/wms/agent/bot-door');
    const row = answerKbRow(id).flat();
    expect(row.map((b) => b.callback_data)).toEqual([`ag:g:${id}`, `ag:u:${id}`, `ag:z:${id}`]);
    for (const b of row) expect(parseCallback(b.callback_data), b.callback_data).toMatchObject({ kind: 'agent' });
    // A lesson's echo («✅ Saqlash / ✖ Bekor», §3.2) and 👎's «📝 Sababini yozish» (§3.5) are the lessons service's rows.
    const { lessonEchoRow, lessonWhyRow } = await import('@/modules/wms/agent/lessons');
    const taught = [...lessonEchoRow(id, 'a1b2c3d4').flat(), ...lessonWhyRow(id).flat()];
    expect(taught.map((b) => b.callback_data)).toEqual([`ag:y:${id}:a1b2c3d4`, `ag:v:${id}`, `ag:l:${id}`]);
    for (const b of taught) {
      expect(parseCallback(b.callback_data), b.callback_data).toMatchObject({ kind: 'agent' });
      expect(Buffer.byteLength(b.callback_data), b.callback_data).toBeLessThanOrEqual(64);
    }
  });

  it('…and every `ag:` callback the door’s source writes names a letter the parser knows', () => {
    const door = strip(readFileSync('src/modules/wms/agent/bot-door.ts', 'utf8'));
    const letters = [...door.matchAll(/callback_data: `ag:([a-z]):/gu)].map((m) => m[1]!);
    expect(letters.length, 're-anchor: the door’s own buttons').toBeGreaterThan(3);
    for (const op of letters) expect(AGENT_OPS as readonly string[], op).toContain(op);
    // …and the lessons service's, which draws its own three.
    const lessons = strip(readFileSync('src/modules/wms/agent/lessons.ts', 'utf8'));
    const taught = [...lessons.matchAll(/callback_data: `ag:([a-z]):/gu)].map((m) => m[1]!);
    expect(taught.sort(), 're-anchor: the lessons’ own buttons').toEqual(['l', 'v', 'y']);
    for (const op of taught) expect(AGENT_OPS as readonly string[], op).toContain(op);
  });
});

describe('the stranger and echo cards (review I1)', () => {
  const rule = '0f1e2d3c-4b5a-4968-8776-655443322110';
  const client = '019a2b3c-4d5e-7f00-8a1b-2c3d4e5f6071';

  it('both echo buttons carry the echoed client’s tail, and both parse', () => {
    const rows = buttonsFor('AgentCodeEcho', { ruleId: rule, clientId: client, text: 'x' })!;
    const data = rows.flat().map((b) => ('callback_data' in b ? b.callback_data : ''));
    expect(data).toEqual([`ag:c:${rule}:4e5f6071`, `ag:b:${rule}:4e5f6071`]);
    for (const d of data) expect(parseCallback(d)).toMatchObject({ kind: 'agent', id: rule, digest: '4e5f6071' });
  });

  it('a closed card draws no buttons — not the echo, not the stranger card', () => {
    expect(buttonsFor('AgentCodeEcho', { ruleId: rule, clientId: client, text: 'x', live: false })).toBeNull();
    expect(buttonsFor('AgentStranger', { ruleId: rule, text: 'x', live: false })).toBeNull();
    expect(buttonsFor('AgentStranger', { ruleId: rule, text: 'x' })).not.toBeNull();
  });

  it('a purged calculation answer offers no price — «💵» would arm a wait whose link is gone', () => {
    const answer = { requestId: rule, priceable: true, text: 'x' };
    expect(buttonsFor('AgentCalcAnswered', answer)).not.toBeNull();
    expect(buttonsFor('AgentCalcAnswered', { ...answer, live: false })).toBeNull();
  });
});

describe('a general fact refuses a name by any word of it (review I3)', () => {
  it('«Laylo opa» is Laylo Karimova’s; a bare number, a two-letter word and a stranger are not', async () => {
    const { nameNeedles, personalBits } = await import('@/modules/wms/agent/kb');
    expect(personalBits('Laylo opa, yakshanba dam olamiz.', ['Laylo Karimova'])).toContain('Laylo');
    expect(personalBits('Karimova xonim, dam olamiz.', ['Laylo Karimova'])).toContain('Karimova');
    expect(personalBits('Yakshanba ombor dam oladi.', ['Laylo Karimova', 'Shahzod Aliyev 123456', null])).toEqual([]);
    // The whole name, then its words of three or more characters with a letter
    // (never «Bo», «Li» or «777»); the apostrophe stays inside a name.
    expect(nameNeedles(['Bo Li 777', "O'ktam Ali"])).toEqual(["O'ktam Ali", 'Bo Li 777', "O'ktam", 'Ali']);
    expect(personalBits('ktam yozdi', ["O'ktam"])).toEqual([]);
  });

  it('…and by the name as a customer is actually greeted: a suffix on it, in Cyrillic, with any apostrophe', async () => {
    const { maskForModel, personalBits } = await import('@/modules/wms/agent/kb');
    const names = ['Shahzod Aliyev', 'Laylo Karimova', "O'ktam Xo'jayev", 'Ali Valiyev'];
    // The reviewer's four, each of which a whole-word match let through.
    expect(personalBits('Shahzodjon, yakshanba ombor dam oladi.', names)).toContain('Shahzod');
    expect(personalBits('Layloxon opa, yakshanba ombor dam oladi.', names)).toContain('Laylo');
    expect(personalBits('Шахзод ака, якшанба омбор дам олади.', names)).toContain('Shahzod');
    expect(personalBits('Oʻktam aka, yakshanba ombor dam oladi.', names)).toContain("O'ktam");
    expect(personalBits('Хўжаев ака, дам оламиз.', names)).toContain("Xo'jayev");
    // A three-letter name takes only a name's endings: «Alijon» is Ali, «Alibaba» is not.
    expect(personalBits('Alijon aka, dam olamiz.', names)).toContain('Ali');
    expect(personalBits('Alibaba orqali buyurtma bering.', names)).toEqual([]);
    expect(personalBits('Yakshanba ombor dam oladi.', names)).toEqual([]);
    // The mask covers the word as it was written, suffix and script included.
    expect(maskForModel('Шахзоджон, salom', names)).toBe('[ism], salom');
  });

  it('the 📌 yes is a button on the question with an eight-hex token — the one the parser takes', async () => {
    const src = strip(readFileSync('src/modules/wms/agent/bot-door.ts', 'utf8'));
    expect(src).toMatch(/callback_data: `ag:g:\$\{draftId\}:\$\{token\}`/);
    expect(src).toMatch(/randomBytes\(4\)\.toString\('hex'\)/);
    expect(parseCallback('ag:g:0f1e2d3c-4b5a-4968-8776-655443322110:a1b2c3d4')).toMatchObject({ op: 'g', digest: 'a1b2c3d4' });
  });
});

describe('a code is one token on a carton — never «word + number», never a piece of a link (answers review)', () => {
  it('the company’s own seeded facts carry no personal bit', async () => {
    const { personalBits } = await import('@/modules/wms/agent/kb');
    const { SEED_FACTS } = await import('@/modules/wms/agent/seed-kb');
    // avia@2 (stage 1a P7): the seed's avia fact, its day count gone to his setting.
    for (const key of ['min_shipment@1', 'tashkent_map@1', 'avia@2', 'certificate@1', 'transit@1']) {
      const f = SEED_FACTS.find((s) => s.key === key)!;
      expect(personalBits(`${f.question}\n${f.answer}`), key).toEqual([]);
    }
    expect(personalBits('Avto orqali eng kamida 1 kub yoki 100 kg dan yuk qabul qilamiz.')).toEqual([]);
    expect(personalBits('Xarita: https://yandex.uz/maps/-/CXQr78ni yoki yandex.uz/maps/-/AB12cd')).toEqual([]);
  });

  it('…while a customer’s code is still refused, however it is written and wherever it stands', async () => {
    const { personalBits } = await import('@/modules/wms/agent/kb');
    expect(personalBits('GS555 ning yuki keldi.')).toEqual(['GS555']);
    expect(personalBits('kod: gs555')).toEqual(['GS555']);
    expect(personalBits('(GS-555) yuki')).toEqual(['GS555']);
    expect(personalBits('Ｇｓ５５５ yuki')).toEqual(['GS555']);
    // A link beside it hides nothing outside it.
    expect(personalBits('https://yandex.uz/maps/-/CXQr78ni — GS555 uchun')).toEqual(['GS555']);
  });

  it('writeKbFact is the one writer of a fact — the page’s ✎ included', () => {
    const offenders = filesUnder('src').filter((file) => /\.insert\(\s*kbFacts\s*\)/u.test(strip(readFileSync(file, 'utf8'))));
    expect(offenders).toEqual(['src/modules/wms/agent/kb.ts']);
  });
});

describe('a short reference is taken from the id’s random tail', () => {
  it('two facts minted the same minute (one v7 clock head) get different refs', async () => {
    const { kbRef } = await import('@/modules/wms/agent/kb');
    const a = '019a2b3c-4d5e-7f00-8a1b-2c3d4e5f6071';
    const b = '019a2b3c-4d5e-7f00-9b2c-3d4e5f607182';
    expect(kbRef(a)).not.toBe(kbRef(b));
  });
});

describe('a card his own words go out on counts the same text (final review K3)', () => {
  /** Every `ownerPolicyFor(…)` call in src, cut at its own closing bracket, with the function it sits in. */
  function ownerPolicyCalls(): { file: string; fn: string; args: string }[] {
    const out: { file: string; fn: string; args: string }[] = [];
    for (const file of filesUnder('src')) {
      const src = strip(readFileSync(file, 'utf8'));
      let at = src.indexOf('ownerPolicyFor(');
      while (at !== -1) {
        const before = src.slice(0, at);
        const isDecl = /export\s+async\s+function\s+$/.test(before);
        if (!isDecl) {
          let depth = 0;
          let end = at + 'ownerPolicyFor'.length;
          for (; end < src.length; end++) {
            if (src[end] === '(') depth++;
            else if (src[end] === ')' && --depth === 0) break;
          }
          const fn = [...before.matchAll(/(?:async\s+)?function\s+(\w+)/g)].at(-1)?.[1] ?? '?';
          out.push({ file, fn, args: src.slice(at + 'ownerPolicyFor('.length, end) });
        }
        at = src.indexOf('ownerPolicyFor(', at + 1);
      }
    }
    return out;
  }

  it('the three doors that WRITE a card name the chat; only the ✅ press and the letter’s, which ask the blocks alone, pass null', () => {
    const calls = ownerPolicyCalls();
    const byFn = new Map(calls.map((c) => [c.fn, c]));
    // The 💵 draft from his typed figure, his ✏️ text, and (stage 3a P2) a card number typed by a colleague — words no
    // model wrote, on a card for the pair's ✅.
    for (const door of ['composeOwnerPriceDraft', 'submitOwnText', 'runOwnerTriggered']) {
      const call = byFn.get(door);
      expect(call, door).toBeDefined();
      expect(call!.args, door).toMatch(/peerId/);
      expect(call!.args, door).toMatch(/strip/);
    }
    const nulls = calls.filter((c) => /,\s*null\s*$/.test(c.args.trim()));
    expect(nulls.map((c) => c.fn)).toEqual(['decideDraft', 'pressSend']);
    expect(calls.length).toBe(5);
  });
});

describe('a form of address names nobody (the 📌 rule «Ha, bo‘ladi aka.» beside a client named «Aka»)', () => {
  it('reads every spelling of the honorifics, and no real name', async () => {
    const { isAddressWord } = await import('@/modules/wms/agent/style');
    for (const w of ['aka', 'Aka', 'AKA', 'opa', 'uka', 'akajon', 'Ака', 'опа', 'брат', "tog'a", 'tog‘a', 'togʻa']) {
      expect(isAddressWord(w), w).toBe(true);
    }
    for (const w of ['Jasur', 'Akmal', 'Akbar', 'Opahon', 'Umriddin', 'Bobur', 'akaxon']) expect(isAddressWord(w), w).toBe(false);
  });
});
