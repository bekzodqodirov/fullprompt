import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import { logger } from '../logger';
import { redeliveryReady } from './redelivery-ready';

/**
 * The bot's one-message waits, durable (0130, Q5 a).
 *
 * «Natijani yozib yuboring», «Hodim» → the phone, an advert's «send your
 * number», a cabinet link code's contact step — each is something a person
 * was ASKED for, and until this round each lived only in this process's
 * memory, so a deploy forgot the question while the bot dropped the answer.
 * Now the backlog is kept, so the answer comes back: the question must too.
 *
 * MEMORY STAYS THE READER. Every reader on the ladder stays synchronous (a
 * delete-on-read at the heart of a ladder whose order eight test files pin)
 * and one process polls, so memory is authoritative while it lives; the table
 * only has to survive it. When durable, every arm and drop appends a write to
 * ONE promise chain — order preserved, never awaited on the poller except
 * where a consumer must: a consumer awaits the DELETE before its effect runs,
 * so a hydrated wait is never an already-used one.
 */

export type WaitKind =
  | 'task'
  | 'staff_entry'
  | 'ad_visit'
  | 'cabinet_link'
  // The AI sotuvchi's three one-text answers (0138): the owner's edited reply,
  // his price, the client code he opened for a stranger.
  | 'agent_edit'
  | 'agent_price'
  | 'agent_code'
  // Files or forwards sent in a row while no collection, draft or capture is
  // open (0141, docs/IKKI-ESHIK.md §4.1): ONE offer per burst, kept across a
  // deploy. Its payload and its arming are the burst door's own.
  | 'burst'
  // «📎 Fayl qo‘shish» under a prixod's message (0146, docs/PRIXOD-XABARI.md
  // §C.5): which prixod the chat is feeding files to. receipt-files.ts's own.
  | 'receipt_files'
  // The AI sotuvchi's two one-text waits of 0148 (spec §2.2, §3.1): his answer to the AI's question
  // («✍️ Savolga javob»), and a lesson he gives the AI («📝 Tuzatish»).
  | 'agent_answer'
  | 'agent_lesson'
  // «✍️ Javob yozish» under a case card (0159, stage 1b P2): the person's answer to the AI's question, keyed by the
  // CASE — the question no longer lives on the reply draft.
  | 'agent_case'
  // «✍️ Ichida nima borini yozish» under a prixod's questions (0182): receipt-ask-door.ts's own.
  | 'receipt_goods'
  // «📄 Invoysni yuborish» pressed by a CLIENT (0183): client-side-door.ts's own.
  | 'client_invoice';

/** Unix SECONDS, Telegram's unit. */
export interface WaitEntry<P> {
  payload: P;
  armedAt: number;
  expiresAt: number;
}

export type WaitVerdict = 'answers' | 'early' | 'expired';

/**
 * Pure. `early` only when the caller says the rule applies (a backlog TEXT
 * against a task wait, §3.4.3): a message that cannot have been written in
 * answer to a prompt that did not exist yet.
 */
export function waitVerdict(entry: { armedAt: number; expiresAt: number }, atSec: number, earlyApplies: boolean): WaitVerdict {
  if (atSec >= entry.expiresAt) return 'expired';
  if (earlyApplies && atSec < entry.armedAt) return 'early';
  return 'answers';
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

const memory = new Map<string, WaitEntry<unknown>>();
const keyOf = (chatId: bigint | number | string, kind: WaitKind) => `${kind}:${String(chatId)}`;

let durable = false;
let writes: Promise<void> = Promise.resolve();
let writeCount = 0;
let warned = false;

function queueWrite(op: () => Promise<unknown>): void {
  if (!durable) return;
  writes = writes
    .then(async () => {
      if (!(await redeliveryReady())) return;
      writeCount += 1;
      await op();
    })
    .catch((err: unknown) => {
      // One line per process: a table that refuses every write must not
      // drown the log, and memory still answers while the process lives.
      if (!warned) logger.warn({ err }, '[bot] wait not written to the table');
      warned = true;
    });
}

/** How far back Telegram keeps an update — the reach of a hydrate, of a press on its prompt, of a merge. */
export const WAIT_REACH_S = 86_400;

/**
 * Arm (or re-arm) a wait. `merge(prev)` says whether the existing entry is the
 * SAME target; then the new entry keeps the earliest prompt's time and the
 * latest expiry — a second prompt for the same thing never makes an answer to
 * the first one «early» (judge Q5H-1).
 *
 * The previous entry need NOT be unexpired by the processing clock (Q5-2): a
 * re-tap processed after a restart is processed late, and the first prompt's
 * wait may have run out by the clock while the person's answer to it — dated
 * inside its window — still sits in the backlog. Bounded instead by the
 * reach: the merged entry must stay pressable (`takeTaskPendingFor`) for its
 * whole new life. Stated trade: a backlog text dated between the first
 * expiry and the re-press now answers, where without the re-tap it would be
 * judged expired.
 */
export function armWait<P extends object>(
  chatId: bigint | number,
  kind: WaitKind,
  payload: P,
  ttlMs: number,
  armedAtSec: number,
  merge?: (prev: P) => boolean,
): void {
  const key = keyOf(chatId, kind);
  const ttl = Math.max(1, Math.round(ttlMs / 1000));
  const prev = memory.get(key) as WaitEntry<P> | undefined;
  const same =
    prev !== undefined && merge !== undefined && nowSec() + ttl - prev.armedAt <= WAIT_REACH_S && merge(prev.payload);
  const entry: WaitEntry<P> = same
    ? {
        payload,
        armedAt: Math.min(prev!.armedAt, armedAtSec),
        expiresAt: Math.max(prev!.expiresAt, armedAtSec + ttl),
      }
    : { payload, armedAt: armedAtSec, expiresAt: armedAtSec + ttl };
  memory.set(key, entry);
  queueWrite(() =>
    db.execute(sql`
      INSERT INTO telegram_chat_waits (chat_id, kind, payload, armed_at, expires_at)
      VALUES (${String(chatId)}::bigint, ${kind}, ${JSON.stringify(entry.payload)}::jsonb,
              to_timestamp(${entry.armedAt}::double precision), to_timestamp(${entry.expiresAt}::double precision))
      ON CONFLICT (chat_id, kind) DO UPDATE
        SET payload = EXCLUDED.payload, armed_at = EXCLUDED.armed_at, expires_at = EXCLUDED.expires_at`),
  );
}

/** Memory only — the verdict is the caller's. */
export function readWait<P>(chatId: bigint | number, kind: WaitKind): WaitEntry<P> | null {
  return (memory.get(keyOf(chatId, kind)) as WaitEntry<P> | undefined) ?? null;
}

/** Every wait of one kind, from memory — the boot's owed bursts (burst.ts `drawOwedBursts`). */
export function waitsOfKind<P>(kind: WaitKind): { chatId: string; entry: WaitEntry<P> }[] {
  const prefix = `${kind}:`;
  const out: { chatId: string; entry: WaitEntry<P> }[] = [];
  for (const [key, entry] of memory) {
    if (key.startsWith(prefix)) out.push({ chatId: key.slice(prefix.length), entry: entry as WaitEntry<P> });
  }
  return out;
}

/**
 * Is a wait of this kind live with its payload's `key` one of `values` — in this process's memory, or in the table the
 * bot writes every wait to? For a reader in ANOTHER process than the bot (the AI sotuvchi's send step runs in the
 * listener, which arms and hydrates no wait, so memory alone answered «no» there while he was typing — fix pass 3 of
 * the full AI seller, calc-price `ownerPricedChain`). Read-only: memory answers first, the table only what memory does
 * not hold; one migration behind 0130 there is no table, and memory is the whole answer.
 */
export async function waitLiveFor(kind: WaitKind, key: string, values: readonly string[]): Promise<boolean> {
  if (values.length === 0) return false;
  const at = nowSec();
  for (const { entry } of waitsOfKind<Record<string, unknown>>(kind)) {
    const v = entry.payload?.[key];
    if (entry.expiresAt > at && typeof v === 'string' && values.includes(v)) return true;
  }
  if (!(await redeliveryReady())) return false;
  const rows = await db.execute<{ armed: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM telegram_chat_waits
       WHERE kind = ${kind} AND expires_at > now()
         AND payload->>${key} IN (${sql.join(values.map((v) => sql`${v}`), sql`, `)})
    ) AS armed`);
  return rows[0]?.armed === true;
}

export function dropWait(chatId: bigint | number, kind: WaitKind): void {
  const key = keyOf(chatId, kind);
  // Only what memory holds: the table never holds a wait this process does
  // not know (hydration loads it all), and the draft's door drops on every
  // start — a DELETE per «➕ Topshiriq» for nothing.
  if (!memory.has(key)) return;
  memory.delete(key);
  queueWrite(() =>
    db.execute(sql`DELETE FROM telegram_chat_waits WHERE chat_id = ${String(chatId)}::bigint AND kind = ${kind}`),
  );
}

/** Production only (startTelegramBot); a test file opts in. Off = memory only, exactly as before 0130. */
export function setDurableWaits(on: boolean): void {
  durable = on;
}

/** The write chain as it stands — the stop awaits it, and so does every consumer before its effect. */
export function flushWaitWrites(): Promise<void> {
  return writes;
}

/**
 * Load the table into memory before the first getUpdates. A wait that
 * expired by the CLOCK can still be answered by a backlog message dated
 * inside its window, so the load reaches back as far as Telegram can (24 h).
 * Memory wins where it already holds a key.
 */
export async function hydrateWaits(): Promise<number> {
  await flushWaitWrites();
  if (!durable || !(await redeliveryReady())) return 0;
  const rows = await db.execute<{
    chat_id: string;
    kind: WaitKind;
    payload: unknown;
    armed_at: string | number;
    expires_at: string | number;
  }>(sql`
    SELECT chat_id::text AS chat_id, kind, payload,
           extract(epoch FROM armed_at)::bigint AS armed_at,
           extract(epoch FROM expires_at)::bigint AS expires_at
      FROM telegram_chat_waits
     WHERE expires_at > now() - make_interval(secs => ${WAIT_REACH_S})`);
  let loaded = 0;
  for (const row of rows) {
    const key = keyOf(row.chat_id, row.kind);
    if (memory.has(key)) continue;
    memory.set(key, { payload: row.payload, armedAt: Number(row.armed_at), expiresAt: Number(row.expires_at) });
    loaded += 1;
  }
  return loaded;
}

/** Tests: a restart, as far as memory is concerned. */
export function __forgetWaitMemory(): void {
  memory.clear();
}

/** Tests: how many upserts/deletes were SENT to the table (0 while durable is off or not ready). */
export function __waitWriteCount(): number {
  return writeCount;
}

/** Tests: stall the write chain until the returned release is called — «awaited before the effect», deterministically. */
export function __holdWaitWrites(): () => void {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  writes = writes.then(() => gate);
  return release;
}
