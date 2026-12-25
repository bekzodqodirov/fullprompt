import { createHash } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { ANALYST_MODEL, STAFF_MODEL } from '../../platform/ai/model';
import { agentVersions } from '../../platform/db/schema/agent';
import { logger } from '../../platform/logger';
import type { AviaDays } from '../../platform/settings/service';
import { agentVersionsReady } from './config';
import type { KbHit } from './kb';
import type { PromptLesson } from './lesson-rules';
import { stableHead } from './prompt';
import { storedActs, storedRights } from './rights';

/**
 * What the AI knew when it wrote (stage 9 P4): «the replies got worse since Tuesday» needs to know what changed on
 * Tuesday. A version is the SET of things that shape every reply; its number is said beside a reply in the journal
 * and splits a period on «AI ko'rsatkichlari». Read-only: there is no «go back to v13» — his corrections, facts and
 * rights are each undone where they were made.
 */
export const VERSION_PARTS = ['rules', 'lessons', 'facts', 'rights', 'models'] as const;
export type VersionPart = (typeof VERSION_PARTS)[number];
export type VersionParts = Record<VersionPart, string>;

const digestOf = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 12);

export interface VersionInput {
  styleGuide: string | null;
  persona: string;
  aviaDays: AviaDays;
  turnParts: number;
  priceArmed: boolean;
  /** Replies are put together from the ready texts (stage 3b): another rule in the head. */
  readyTexts: boolean;
  lessons: readonly PromptLesson[];
  facts: readonly KbHit[];
  /** Stored positions, by key — an order the database gives must not make a version. */
  rights: ReadonlyMap<string, string>;
}

/**
 * Pure. The rules are the prompt's head with every rule that depends on the CHAT switched on — whether it holds a
 * file, waits for a VED price or may ask a colleague — and with the lessons and facts out: they are parts of their
 * own, and a version must be the company's, never one chat's.
 */
export function versionPartsOf(input: VersionInput): VersionParts {
  const head = stableHead({
    styleGuide: input.styleGuide,
    facts: [],
    priceArmed: input.priceArmed,
    calcPricing: true,
    lessons: [],
    persona: input.persona,
    aviaDays: input.aviaDays,
    turnParts: input.turnParts,
    askOwner: true,
    openCode: true,
    topics: true,
    money: true,
    eyes: true,
    readyTexts: input.readyTexts,
  });
  return {
    rules: digestOf(head),
    lessons: digestOf(JSON.stringify(input.lessons)),
    facts: digestOf(JSON.stringify(input.facts.map((fact) => [fact.ref, fact.answer]))),
    rights: digestOf(JSON.stringify([...input.rights].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))),
    models: digestOf(JSON.stringify([STAFF_MODEL, ANALYST_MODEL])),
  };
}

export const versionDigest = (parts: VersionParts): string => digestOf(VERSION_PARTS.map((part) => `${part}:${parts[part]}`).join('|'));

/** The last answer, by digest: every run asks and a version moves about as often as he edits something. */
let known: { digest: string; id: number } | null = null;

export function __forgetVersion(): void {
  known = null;
}

/**
 * The number of what this run knows, minted if it is new. Never the reason a customer waits: anything wrong is a
 * draft with no version. On the POOL and outside every transaction — it is asked between two model calls.
 */
export async function versionFor(input: Omit<VersionInput, 'rights'>): Promise<number | null> {
  try {
    if (!(await agentVersionsReady())) return null;
    const [rights, acts] = [await storedRights(), await storedActs()];
    const parts = versionPartsOf({ ...input, rights: new Map<string, string>([...rights, ...acts]) });
    const digest = versionDigest(parts);
    if (known?.digest === digest) return known.id;
    const read = async () => (await db.select({ id: agentVersions.id }).from(agentVersions).where(eq(agentVersions.digest, digest)))[0]?.id;
    // Read first: an INSERT that conflicts still spends a number, and «v14» would jump on every restart.
    let id = await read();
    if (id === undefined) {
      const [born] = await db.insert(agentVersions).values({ digest, parts }).onConflictDoNothing().returning({ id: agentVersions.id });
      id = born?.id ?? (await read());
    }
    if (id === undefined) return null;
    known = { digest, id };
    return id;
  } catch (err) {
    logger.warn({ err }, '[agent] the version of a reply was not stamped');
    return null;
  }
}

export interface VersionRow {
  id: number;
  firstSeenAt: Date;
  /** What moved since the version before it; empty for the first. */
  changed: VersionPart[];
}

/** Pure: newest first in, each said against the one before it. The oldest one read has nobody to be said against. */
export function versionRowsOf(rows: readonly { id: number; firstSeenAt: Date; parts: unknown }[]): VersionRow[] {
  const partsOf = (raw: unknown) => (raw ?? {}) as Partial<VersionParts>;
  return rows.map((row, i) => {
    const before = rows[i + 1];
    return {
      id: row.id,
      firstSeenAt: row.firstSeenAt,
      changed: before ? VERSION_PARTS.filter((part) => partsOf(row.parts)[part] !== partsOf(before.parts)[part]) : [],
    };
  });
}

/** The newest versions, newest first. */
export async function recentVersions(limit = 5): Promise<VersionRow[]> {
  if (!(await agentVersionsReady())) return [];
  const rows = await db.select().from(agentVersions).orderBy(desc(agentVersions.id)).limit(limit + 1);
  return versionRowsOf(rows).slice(0, limit);
}

/** A draft's version, out of its policy — null for one no model wrote, or written before 0166. */
export function versionOfPolicy(policy: unknown): number | null {
  const version = (policy as { version?: unknown } | null)?.version;
  return typeof version === 'number' && Number.isInteger(version) && version > 0 ? version : null;
}
