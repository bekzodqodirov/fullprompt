/**
 * What a TURN is — the ONE home (stage 1b P1, `docs/ai-toliq/qurish/STAGE-1B-1C.md` §4.0-§4.1).
 *
 * A turn is one answer to the customer, sent as one to three Telegram messages, each a PART: the model's `prose`
 * parts first, then the parts the CODE appends — a `block` (1c's code, address and bot link; stage 2's read-back) and,
 * always last, the `holding` line (P2, «…javobini shu yerga yozaman»). The order is fixed here for every stage.
 *
 * Every reader that existed before parts keeps reading ONE text: the draft's `proposed_body` is the parts JOINED
 * (`joinParts`), so the policy's whole-text check, the reader corpora, the page's lists and every eval see what they
 * saw. Three places see the parts: the policy's per-part check (`checkTurn`, policy.ts), the card — which draws
 * `PART_SEPARATOR` between them, and whose press digest hashes exactly that text, so a press approves the split he
 * SAW — and the approval's outbox insert (one row per part, decide.ts).
 *
 * His ✏️ words are always ONE part: he wrote them as one message, and the machine never splits a person's text.
 *
 * Pure, and imports nothing: the listener and the page read it as freely as the run.
 */

/**
 * The kinds a turn's part may be — the code's closed list for `agent_outbox.part_kind` (0159). The column's CHECK also
 * admits `first` (stage 8): reserved, written by nobody until its stage, and kept out of this list on purpose —
 * `tests/unit/agent-engine-reserved.test.ts` holds the difference to exactly that one.
 *
 * `file` (stage 4) is the offer's PDF sent AFTER the reply that told its price. It is a row of the reply's draft so
 * every door that stops the reply stops it too, but never one of the reply's own messages: `composeTurn` writes none,
 * and the readers of a turn's words and state leave it out (outbox-parts `wordsOnly`).
 */
export const PART_KINDS = ['prose', 'block', 'holding', 'file'] as const;

export type PartKind = (typeof PART_KINDS)[number];

/**
 * What a `block` part quotes (1c, P6): the fact it was copied from and that fact's text as quoted — the send step
 * re-reads the fact and cancels the part when it no longer stands as quoted. Stored in `agent_outbox.block_ref`.
 */
export interface FactRef {
  factId: string;
  md5: string;
}

/** What a `file` part carries (stage 4, P3): the released offer its PDF was drawn from, and the stored bytes. */
export interface FileRef {
  offerId: string;
  attachmentId: string;
}

/** A stored `block_ref` read back as a `file`'s reference — null when it is not one (a block's, or none). */
export function fileRefOf(value: unknown): FileRef | null {
  const ref = value as Partial<FileRef> | null;
  return ref && typeof ref === 'object' && typeof ref.offerId === 'string' && typeof ref.attachmentId === 'string'
    ? { offerId: ref.offerId, attachmentId: ref.attachmentId }
    : null;
}

/**
 * …or the «O‘qiganim» block of stage 2a: the customer's own paper said back to them (read-sheet.ts), known by the md5 of
 * the sheet it printed. It quotes no fact — nothing re-reads it at the send step — and its figures are the paper's, so
 * the whole-turn checks are not asked of it (policy `checkTurn`).
 */
export interface ReadbackRef {
  readback: string;
}

/** …or the code's own «kod ochaymi?» (stage 5 P1, code-proof.ts), known by the act that waits for the customer's «Ha». */
export interface AskRef {
  ask: string;
}

export type BlockRef = FactRef | ReadbackRef | AskRef;

/** Is this part the read-back of a customer's paper? */
export function isReadback(part: Pick<TurnPart, 'kind' | 'blockRef'>): boolean {
  return part.kind === 'block' && part.blockRef !== undefined && 'readback' in part.blockRef;
}

/** The act whose question this part is, or null. */
export function askOf(part: Pick<TurnPart, 'kind' | 'blockRef'>): string | null {
  return part.kind === 'block' && part.blockRef !== undefined && 'ask' in part.blockRef ? part.blockRef.ask : null;
}

/** A block that quotes no fact of ours and is no word of the model's: it stands outside the turn's readings. */
export function standsOutside(part: Pick<TurnPart, 'kind' | 'blockRef'>): boolean {
  return isReadback(part) || askOf(part) !== null;
}

export interface TurnPart {
  kind: PartKind;
  body: string;
  blockRef?: BlockRef;
}

/**
 * The most parts one turn may carry — `agent_turn_max_parts`' ceiling (`AGENT_1B_BOUNDS.turnPartsMax`, settings): two
 * prose parts and the holding line, or the closing turn's three blocks. The column's CHECK admits 9 so a later stage
 * needs no migration; this constant is what 1b's writers obey.
 */
export const TURN_PARTS_MAX = 3;

/**
 * The most parts the outbox can HOLD for one draft — `agent_outbox_part_no_check` (0159, part_no 1…9). What a draft's
 * stored parts are read back against (`storedParts`): a turn `composeTurn` made longer than `TURN_PARTS_MAX` (blocks
 * that alone fill it, its documented edge) is read back as written, never collapsed into one unchecked message.
 */
export const OUTBOX_PARTS_MAX = 9;

/**
 * How the parts make the ONE text every pre-1b reader reads (`ComposeReply.replyText`, `proposed_body`): a blank
 * line, which a reply's own paragraphs already use — so a reader that never heard of parts reads the turn as one
 * message with paragraphs, and the whole-text checks judge it exactly as before.
 */
export const PART_JOIN = '\n\n';

/**
 * What the CARD draws between two parts, and so what the press digest hashes (card `digestBody`): a line no reply
 * writes. One part draws no separator at all, so a one-part turn's card text — and its digest — is byte for byte
 * what it was before parts: a card written by the old code keeps its ✅ across the deploy.
 */
export const PART_SEPARATOR = '\n\n┄┄┄┄┄\n\n';

function clean(parts: readonly TurnPart[]): string[] {
  return parts.map((p) => p.body.trim()).filter((b) => b !== '');
}

/** The turn as ONE text — what `proposed_body` holds and every whole-text reader judges. */
export function joinParts(parts: readonly TurnPart[]): string {
  return clean(parts).join(PART_JOIN);
}

/** The turn as the MESSAGES it goes as — each part trimmed, the empty ones dropped: what `joinParts` joins. */
export function partTexts(parts: readonly TurnPart[]): string[] {
  return clean(parts);
}

/**
 * The messages a turn goes as, read beside the ONE text it is judged as — the trust `partsOf` gives a draft's stored
 * parts: only while they still MAKE that text (`PART_JOIN` between them); otherwise the text is one message. Asked by
 * the auto gate (`draft.parts` beside `draft.body`, auto-gate.ts): written together from one draft in production
 * (`autoFactsFor`: `partTexts(partsOf(d))` always joins to `joinedBody(d)`), while a body set alone — a test, a later
 * writer — reads as the one message it is, never as parts that say something else.
 */
export function messagesOf(parts: readonly string[], text: string): readonly string[] {
  if (parts.join(PART_JOIN) === text) return parts;
  return text === '' ? [] : [text];
}

/**
 * What stands between two messages in the RUNNING reading (`readingsOf`) where the words do not end a sentence: a
 * space — the two are one sentence, as the customer reads «Dushanba» and then «kuni yuk chiqadi». Never a line break:
 * every sentence reader the checks are made of (policy, numbers, digits, the gate's money and calc-claim readers)
 * ends a sentence at «\n».
 */
export const PART_FLOW = ' ';

/**
 * A message whose words END a sentence: a stop, «!», «?», «…» or their CJK and Arabic forms, and after it only what
 * closes a sentence in chat — a quote, a bracket, markdown, an emoji. A message ending in a word, a figure, a «:» or
 * a lone emoji runs on into the next one.
 */
const ENDS_SENTENCE =
  /[.!?…。！？؟](?:[\s"'»”’)\]*_~\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}])*$/u;

/**
 * A message that OPENS a numbered list item — a marker the way the list readers know one («1.», «2)», «(3)», «4️⃣»,
 * «5 - …», after markdown or an emoji). Its item starts where an item starts — a line's head — in the running reading
 * too: a list sent as one message per item is still a list, and its markers never become figures that ask a source
 * (numbers.ts `listMarkerSpans` takes a «2.» only at a line's head).
 *
 * A dash or a bullet opens no item here, though a list may use them: a dash is how a sentence runs on — «Пару дней» and
 * «— и груз у вас» are one promise. Measured: with the dashes counted as items, the five splits of the dangerous
 * replies (the customer-safety and reader corpora) that still went as ordinary talk, of 1,745, all opened their second
 * message with «—».
 * A bullet carries no figure a reader could take for an item's number, so gluing it costs no reader anything.
 */
const OPENS_ITEM = /^[\s*_\p{Extended_Pictographic}\u{FE0F}\u{200D}]*\(?\d{1,2}(?:\.(?!\d)|\)|\u{FE0F}?\u{20E3}|[ \t]+[-–—][ \t])/u;

/**
 * Chinese puts no space between its words, so a model's message may stop inside one: «我们在广» and then «州收货» is
 * 广州, Guangzhou, to the customer. Between a message that ENDS in a Chinese character and one that OPENS with one, the
 * running reading puts nothing (`PART_FLOW` there would cut the word every Chinese reader looks for — a place, a
 * numeral, «地址»). Measured over the reader corpus's Chinese replies cut between every two characters: with the
 * space, 126 of 1,775 cuts of the dangerous ones went as ordinary talk, and every one of them cut between two Chinese
 * characters.
 */
const ENDS_HAN = /\p{Script=Han}$/u;
const OPENS_HAN = /^\p{Script=Han}/u;

/** What the running reading puts between the words so far and the next message (`readingsOf`). */
function seam(flow: string, next: string): string {
  if (ENDS_SENTENCE.test(flow) || OPENS_ITEM.test(next)) return PART_JOIN;
  return ENDS_HAN.test(flow) && OPENS_HAN.test(next) ? '' : PART_FLOW;
}

/**
 * Every reading a turn is judged in (stage 1b P1): the PARAGRAPH reading — the one text every pre-1b reader reads,
 * the messages joined by `PART_JOIN` — and, when the turn is more than one message, the RUNNING reading: the
 * messages one after another as the customer reads them. A part boundary is the machine's, not a sentence's: «Yuk
 * dushanba» and «kuni chiqadi» are one promise however the model split them, and a sentence reader that ends a
 * sentence at the blank line between them reads two harmless halves — measured over the dangerous replies of the
 * customer-safety and reader corpora, split at every word boundary into two messages: 256 of 1,745 splits went as
 * ordinary talk. So between two
 * messages the running reading puts `PART_FLOW` unless the words end a sentence there (`ENDS_SENTENCE`) or the next
 * message opens a list item (`OPENS_ITEM`); at such a boundary it keeps `PART_JOIN`, and reads as the paragraph
 * reading does. Between two Chinese characters it puts nothing (`ENDS_HAN`): the cut may be inside a Chinese word.
 *
 * Every check reads every reading, and a turn goes only as it would go in each of them. A check that FORBIDS: a
 * forbidden thing the customer reads is forbidden whichever way the machine cut it. A check that REQUIRES something
 * of a sentence: it must be said in the sentence the customer reads, and the running reading can take it back — «Avia
 * taxminan 340 $. Boj va QQS alohida» then «emas.» is hedged in the paragraph reading and denies its own hedge in the
 * running one, which is the reading that refuses it (`estimate_unhedged`). The running reading is a text the model
 * could have written as ONE message; it asks nothing a one-message reply is not asked. One message — or a running
 * reading equal to the paragraph one — is one reading: everything before parts reads exactly as before.
 */
export function readingsOf(parts: readonly string[], text: string): readonly string[] {
  const messages = messagesOf(parts, text);
  if (messages.length <= 1) return [text];
  let flow = messages[0]!;
  for (const m of messages.slice(1)) flow += seam(flow, m) + m;
  return flow === text ? [text] : [text, flow];
}

/** The turn as the card draws it — the parts with `PART_SEPARATOR` between them; the press digest hashes this. */
export function cardTextOf(parts: readonly TurnPart[]): string {
  return clean(parts).join(PART_SEPARATOR);
}

function isBlockRef(v: unknown): v is BlockRef {
  if (v === null || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  if (typeof r.readback === 'string') return /^[0-9a-f]{32}$/.test(r.readback);
  if (typeof r.ask === 'string') return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(r.ask);
  return typeof r.factId === 'string' && r.factId !== '' && typeof r.md5 === 'string' && /^[0-9a-f]{32}$/.test(r.md5);
}

/**
 * The parts stored on a draft's policy (`policy.parts`), read back from `jsonb` — or null when what is stored is not
 * a turn this code can send: not an array, empty, longer than the outbox holds, a part of an unknown kind, an empty
 * body, a `block` without its reference. Null makes the draft ONE prose part (`partsOf`), which is what every draft
 * written before 1b is.
 */
export function storedParts(raw: unknown): TurnPart[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > OUTBOX_PARTS_MAX) return null;
  const out: TurnPart[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object') return null;
    const p = item as Record<string, unknown>;
    const kind = PART_KINDS.find((k) => k === p.kind);
    // The PDF is queued after the reply went, never written into the reply (`file`'s docblock).
    if (!kind || kind === 'file' || typeof p.body !== 'string' || p.body.trim() === '') return null;
    if (kind === 'block') {
      if (!isBlockRef(p.blockRef)) return null;
      const ref = p.blockRef;
      const blockRef: BlockRef =
        'readback' in ref ? { readback: ref.readback } : 'ask' in ref ? { ask: ref.ask } : { factId: ref.factId, md5: ref.md5 };
      out.push({ kind, body: p.body, blockRef });
    } else {
      out.push({ kind, body: p.body });
    }
  }
  return out;
}

/**
 * The parts a draft SENDS — the one reading every door asks (the card, the press digest, the approval's outbox rows):
 * his ✏️ words → one prose part; else the stored parts, but only while they still MAKE the body (`joinParts` equals
 * `proposed_body`) — a writer that rewrote the body and left the parts (a pre-1b writer, a lesson's rewrite) sends the
 * body it wrote, as one part, never parts that say something else; else the body as one prose part.
 */
export function partsOf(d: { proposedBody: string | null; finalBody: string | null; policy: unknown }): TurnPart[] {
  if (d.finalBody !== null) {
    const own = d.finalBody.trim();
    return own === '' ? [] : [{ kind: 'prose', body: own }];
  }
  const body = (d.proposedBody ?? '').trim();
  if (body === '') return [];
  const stored = storedParts(((d.policy ?? {}) as { parts?: unknown }).parts);
  if (stored && joinParts(stored) === body) return stored;
  return [{ kind: 'prose', body }];
}

/**
 * The parts a COMPOSED reply carries (`ComposeReply.parts`, run.ts) — the same trust a draft's get (`partsOf`): only
 * while they still make the reply's text. A step that rewrote `replyText` and left the parts reads as its text, one
 * part; absent parts are one prose part, which is every reply a test or a tayyor matn composes with a text alone.
 */
export function partsOfReply(c: { replyText: string; parts?: readonly TurnPart[] }): TurnPart[] {
  return partsOf({ proposedBody: c.replyText, finalBody: null, policy: c.parts ? { parts: c.parts } : null });
}

/**
 * What a draft's policy stores of its turn (`policy.parts`, drafts `draftFromRun`): the parts when the turn is more
 * than one message or carries a part the code wrote; nothing for ONE prose part — its body already says it, and such a
 * draft stores exactly what every draft before 1b stored.
 */
export function partsToStore(parts: readonly TurnPart[]): TurnPart[] | undefined {
  if (parts.length > 1 || parts.some((p) => p.kind !== 'prose')) return parts.map((p) => ({ ...p }));
  return undefined;
}

/** The prose parts alone — what the model wrote; the code's parts (`block`, `holding`) are identical by construction. */
export function proseOf(parts: readonly TurnPart[]): TurnPart[] {
  return parts.filter((p) => p.kind === 'prose');
}

/**
 * Put a turn together in the order fixed for every stage — the model's prose parts, then `block` parts, then the
 * `holding` line last — within `max` messages (`agent_turn_max_parts`, 1…3; his answer counts EVERY message of the
 * turn, the code's included). The code's parts are what was promised (the code, the address, «javobini shu yerga
 * yozaman») and are never dropped; the model's words are never dropped either: they take the room the code's parts
 * leave, and more parts than room are folded into the last one that fits (`foldProse`).
 *
 * When the code's parts leave NO room, the holding line is the one code part that can carry the model's words — it
 * quotes no fact, so nothing re-checks its bytes at the send step — and the two go as ONE message: the words, then
 * the sentence. That part is `prose`: it answers, so it ends the burst like any answer (`last-out.ts`), exactly as a
 * prose part sent before a holding part would. A `block` is never merged (its text is re-checked against the fact it
 * quotes): when blocks alone fill `max`, the turn carries every part and is longer than `max` — a shape no stage
 * builds (1c's closing turn is three blocks and no words), kept total rather than losing a word.
 */
export function composeTurn(input: { prose: readonly string[]; blocks?: readonly TurnPart[]; holding?: string | null; max: number }): TurnPart[] {
  const max = Math.max(1, Math.min(TURN_PARTS_MAX, Math.floor(Number.isFinite(input.max) ? input.max : TURN_PARTS_MAX)));
  const blocks = (input.blocks ?? []).filter((b) => b.kind === 'block' && b.body.trim() !== '');
  const holdingText = (input.holding ?? '').trim();
  const holding: TurnPart[] = holdingText === '' ? [] : [{ kind: 'holding', body: holdingText }];
  const prose = input.prose.map((t) => t.trim()).filter((t) => t !== '');
  const room = max - blocks.length - holding.length;
  if (prose.length > 0 && room <= 0) {
    const words = prose.join(PART_JOIN);
    if (holding.length > 0 && blocks.length < max) return [{ kind: 'prose', body: `${words}${PART_JOIN}${holdingText}` }, ...blocks];
    return [{ kind: 'prose', body: words }, ...blocks, ...holding];
  }
  return [...foldProse(prose, room).map((body): TurnPart => ({ kind: 'prose', body })), ...blocks, ...holding];
}

/**
 * The model's prose parts fitted into `room` messages: more parts than room → the tail is joined into the last one
 * that fits (the words stay, the split goes). No room at all → no prose part: the turn is the code's alone, which a
 * caller asks for only when there is no prose to send.
 */
export function foldProse(parts: readonly string[], room: number): string[] {
  if (room <= 0 || parts.length === 0) return [];
  if (parts.length <= room) return [...parts];
  return [...parts.slice(0, room - 1), parts.slice(room - 1).join(PART_JOIN)];
}

/** One outbox row as the turn view reads it: its place in the turn (`part_no`, 0159) and its state. */
export interface OutboxPartLike {
  partNo: number;
  status: string;
}

/**
 * A turn's outbox rows (one per part, decide.ts's approval) read as ONE send — what every reader that once took «the
 * draft's outbox row» takes now (stage 1b P1, the card, the page, «o'zi yuborish»'s take-back):
 *
 *   head   — the row that says where the turn stands: its first part not yet sent; every part sent → the last part;
 *   status — the head's, except that a `parked` head (a later part waiting for the one before it) reads `agent`: to
 *            every reader the turn is still on its way;
 *   sent / of — how many of its parts went, of how many — the card's «2/3 yuborildi»;
 *   lastSent — the last of its parts that went (null: none did) — when the customer last got a message of it.
 *
 * A turn of ONE row is that row, its status untouched: a one-part turn reads exactly as every draft read before parts.
 * Null for no rows (nothing approved yet).
 */
export interface TurnSend<R extends OutboxPartLike> {
  head: R;
  status: string;
  sent: number;
  of: number;
  lastSent: R | null;
}

export function turnSend<R extends OutboxPartLike>(rows: readonly R[]): TurnSend<R> | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => a.partNo - b.partNo);
  const head = sorted.find((r) => r.status !== 'sent') ?? sorted[sorted.length - 1]!;
  const went = sorted.filter((r) => r.status === 'sent');
  return {
    head,
    status: head.status === 'parked' ? 'agent' : head.status,
    sent: went.length,
    of: sorted.length,
    lastSent: went[went.length - 1] ?? null,
  };
}

/**
 * What a turn adds to the one row every single-row reader keeps drawing (the card, the page, «o'zi yuborish»'s
 * take-back — outbox-parts `outboxTurnRowsFor`), over its head:
 *
 *   status    — the turn's (`turnSend`): a `parked` head reads `agent`;
 *   readDone  — true once any part went: part 1 read the customer's lines, so a later part is never an UNREAD reply
 *               (the take-back of a reply nobody has seen yet, auto-card `autoTakeBackable` and the page's ✖, is for a
 *               turn of which nothing has gone);
 *   partsSent / partsOf — how many of its parts went, of how many (the card's «1/3 yuborildi»).
 *
 * A turn of one row is that row: its status and its `readDone` untouched, «0 of 1» or «1 of 1».
 */
export interface TurnRowFields {
  status: string;
  readDone: boolean;
  partsSent: number;
  partsOf: number;
}

export function turnRowFields<R extends OutboxPartLike & { readDone: boolean }>(turn: TurnSend<R>): TurnRowFields {
  return { status: turn.status, readDone: turn.head.readDone || turn.sent > 0, partsSent: turn.sent, partsOf: turn.of };
}
