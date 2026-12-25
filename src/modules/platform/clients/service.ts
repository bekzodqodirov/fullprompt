import { calendarDay } from '../time/tashkent';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type Tx } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { agentCodeOpens, clients } from '../db/schema';
import { writeAudit, type AuditContext } from '../audit/service';
import { getSetting } from '../settings/service';
import { nextClientCode } from './code';
import { autoLinkClientToVerifiedChats } from '../telegram/client-cabinet';

/**
 * Creating a client card, in one place.
 *
 * It used to live entirely inside the admin server action, which was fine
 * until CRM needed to turn a lead into a client and would otherwise have
 * duplicated the code generator, the uniqueness race handling and the cabinet
 * auto-link — three things that must not drift apart.
 */

export class ClientError extends Error {
  constructor(public readonly code: 'validation' | 'code_exists' | 'code_format') {
    super(code);
  }
}

export const newClientSchema = z.object({
  /** Empty ⇒ the system assigns the next sequential code (DECISIONS #115). */
  clientCode: z.string().trim().max(20).default(''),
  name: z.string().trim().min(1).max(200),
  phones: z.array(z.string().trim()).default([]),
  salesManagerId: z.string().uuid().optional(),
  messengerNote: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(2000).optional(),
  /** The contact person's birthday, a real calendar day (0109). */
  birthday: z
    .string()
    .refine((v) => v === '' || calendarDay(v) !== null)
    .optional(),
  sector: z.string().trim().max(120).optional(),
  cargoKinds: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  active: z.boolean().default(true),
});
export type NewClientInput = z.input<typeof newClientSchema>;

/**
 * Real-world markings are arbitrary short codes (444, GS277, A55 — the
 * owner's Kashgar stock file), so a manual code accepts any 2–10
 * alphanumerics; generated codes use the configured prefix.
 */
export function isValidClientCode(code: string): boolean {
  return /^[A-Z0-9]{2,10}$/.test(code);
}

/**
 * Who may open a client code.
 *
 * Round 111, the owner: «hamma account uchun navbarda + iconkada lid ochish
 * bor, shu yerga klient code ochishni ham qoshishimiz kerak boladi». Until now
 * this was `clients.manage`, which the sales_manager role does not carry — so
 * the seller who signs the customer could raise a lead but not the code that
 * goes on their cartons, and had to ask an admin for it.
 *
 * Stated as ONE exported predicate rather than the pair written out at each
 * door, because there are two doors (the app bar decides whether to draw the
 * button, the action decides whether to obey it) and a screen that offers what
 * the action refuses is worse than neither.
 *
 * It deliberately does NOT answer «may this person read the client book» —
 * that is still `clients.manage`, and a seller who mints a code sees it
 * through their own screens, by the money scope, because they are stamped as
 * its manager (#637-640).
 */
export const CLIENT_MINT_PERMISSIONS = ['clients.manage', 'crm.leads'] as const;

export function canMintClient(permissions: { has(code: string): boolean }): boolean {
  return CLIENT_MINT_PERMISSIONS.some((code) => permissions.has(code));
}

/**
 * The insert, retried when the code it minted turned out to be taken.
 *
 * The generator serialises against ITSELF with an advisory lock, so two
 * automatic creates can never pick the same number (measured: ten at once,
 * ten different codes; without the lock only two of the ten survived). What
 * the lock cannot cover is a MANUAL code typed at the same instant — that
 * path takes no lock, because a typed code is a fact rather than a draw from
 * a sequence. Losing that race used to tell somebody who typed nothing at
 * all that «this code is taken»; the honest answer is to take the next one.
 *
 * A typed code that is taken is still refused, first time and every time —
 * there the message is the truth and retrying would silently hand the person
 * a different code from the one they wrote on the carton.
 */
const CODE_ATTEMPTS = 3;

async function insertWithFreeCode(
  values: typeof clients.$inferInsert,
  manual: boolean,
  prefix: string,
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.transaction(async (tx) => {
        if (!manual) values.clientCode = await nextClientCode(tx, prefix);
        const [inserted] = await tx.insert(clients).values(values).returning();
        return inserted;
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // Two people typing the same manual code at once both pass the
      // pre-check above; the loser must see "code taken", not a crash page.
      if (manual || attempt >= CODE_ATTEMPTS) throw new ClientError('code_exists');
    }
  }
}

export async function createClient(rawInput: NewClientInput, ctx: AuditContext) {
  if (!ctx.actorId) throw new ClientError('validation');
  const parsed = newClientSchema.safeParse(rawInput);
  if (!parsed.success) throw new ClientError('validation');
  const input = parsed.data;
  const code = input.clientCode.toUpperCase();

  const manual = code.length > 0;
  if (manual) {
    if (!isValidClientCode(code)) throw new ClientError('code_format');
    const existing = await db.query.clients.findFirst({
      where: sql`upper(${clients.clientCode}) = ${code}`,
    });
    if (existing) throw new ClientError('code_exists');
  }

  // Read BEFORE the transaction opens, and that is the whole point of the
  // line: getSetting() runs on the POOL, so asking for it while already
  // holding a transaction's connection needs a SECOND one. The pool is
  // max: 10 and it belongs to the whole application — so ten people creating
  // a client in the same moment left all ten connections `idle in
  // transaction` waiting for an eleventh that can never come, and every
  // other screen for every other person stopped with them, permanently.
  // MEASURED against this code: nine at once finished in 121 ms, twelve
  // never returned and pg_stat_activity showed exactly ten backends parked
  // on `begin`. Nothing else in src/ asks for a second connection inside a
  // transaction — tests/unit/tx-pool.test.ts keeps it that way.
  const prefix = manual ? '' : await getSetting('client_code_prefix');

  const values = {
    clientCode: code,
    name: input.name,
    phones: input.phones.filter(Boolean),
    salesManagerId: input.salesManagerId || null,
    messengerNote: input.messengerNote || null,
    notes: input.notes || null,
    birthday: input.birthday || null,
    sector: input.sector || null,
    cargoKinds: input.cargoKinds,
    active: input.active,
  };

  const row = await insertWithFreeCode(values, manual, prefix);
  if (!row) throw new ClientError('validation');

  await writeAudit(db, ctx, {
    entityType: 'client',
    entityId: row.id,
    action: 'create',
    after: values as unknown as Record<string, unknown>,
  });

  // A person often holds several codes on one phone — if that phone already
  // passed cabinet verification, the new code joins their chat automatically.
  await autoLinkClientToVerifiedChats(row.id, ctx.actorId).catch(() => {});

  return row;
}

/**
 * The words already in use for a client's trade and cargo (0109) — offered
 * back on the form so «kiyim», «Kiyim» and «kiyim-kechak» converge on one,
 * which is what makes the broadcast's filter worth anything.
 */
export async function clientTagOptions(): Promise<{ sectors: string[]; cargoKinds: string[] }> {
  const [sectors, kinds] = await Promise.all([
    db.execute<{ v: string }>(sql`
      SELECT DISTINCT sector AS v FROM clients WHERE sector IS NOT NULL AND active ORDER BY 1 LIMIT 300`),
    db.execute<{ v: string }>(sql`
      SELECT DISTINCT unnest(cargo_kinds) AS v FROM clients WHERE active ORDER BY 1 LIMIT 300`),
  ]);
  return { sectors: sectors.map((r) => r.v), cargoKinds: kinds.map((r) => r.v) };
}

/** «kiyim, poyabzal , kiyim» → ['kiyim', 'poyabzal']: trimmed, blanks and repeats dropped. */
export function splitTags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const tag = part.trim().replace(/\s+/g, ' ');
    const key = tag.toLocaleLowerCase('ru');
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

/**
 * Closing a code the AI's number opened by mistake (stage 5 «Xato kod», `wms/agent/code-cancel.ts`) — inside ITS
 * transaction. Narrow on purpose: only a client the machine's register knows (`agent_code_opens`), never a way to
 * switch any customer off. The number itself is burned: codes are never reused.
 *
 * The phones LEAVE the card for its note: an inactive client is still a row of the phone book the listener matches by
 * (`clientBook`), so the same person's next message would go on being filed under a card nobody opens.
 */
export async function retireMachineClientTx(tx: Tx, clientId: string, why: string, ctx: AuditContext): Promise<boolean> {
  const [row] = await tx
    .select({ code: clients.clientCode, active: clients.active, phones: clients.phones, notes: clients.notes })
    .from(clients)
    .innerJoin(agentCodeOpens, eq(agentCodeOpens.clientId, clients.id))
    .where(eq(clients.id, clientId))
    .for('update', { of: clients });
  if (!row || !row.active) return false;
  const phones = (row.phones as string[] | null) ?? [];
  const notes = [row.notes?.trim() || null, phones.length > 0 ? `${why} 📞 ${phones.join(', ')}` : why].filter(Boolean).join('\n');
  await tx.update(clients).set({ active: false, phones: [], notes, updatedAt: new Date() }).where(eq(clients.id, clientId));
  await writeAudit(tx, ctx, {
    entityType: 'client',
    entityId: clientId,
    action: 'update',
    before: { active: true, phones, notes: row.notes },
    after: { active: false, phones: [], notes },
  });
  return true;
}
