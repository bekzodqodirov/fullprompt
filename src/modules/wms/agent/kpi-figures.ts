import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentEngineReady, agentGuardReady, agentQuotesReady, agentSensesReady } from './config';
import { AGENT_TOPICS, type AgentTopic } from './designations';
import type { RightUse } from './right-list';

/**
 * What the AI DID with the powers the later stages gave it (stage 9): prices told, files read, customer codes, work
 * handed to people, and the actions it used by itself with the mistakes marked against them. Counts and nothing else —
 * a told price is counted, never summed or shown (law 4), and a mistake is said beside the number of uses, because a
 * percent of four uses says nothing.
 *
 * Every reader asks its own migration first. `undefined` is «this server does not keep it yet» and draws nothing;
 * `null`, which only the caller's failure makes, is said as «could not be read».
 */
export interface Span {
  from: Date;
  to: Date;
}

export const at = (moment: Date) => sql`${moment.toISOString()}::timestamptz`;

/** `IN (…)` over the AI's own numbers — never empty: every reader is asked with at least the one in use. */
export const among = (ids: readonly string[]) => sql`(${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`;

export const TOLD_KINDS = ['table', 'avia', 'calc', 'owner'] as const;
export type ToldKind = (typeof TOLD_KINDS)[number];

export interface ToldPrices {
  n: number;
  byKind: { kind: ToldKind; n: number }[];
  /** Corrected afterwards: the calculation came out dearer and the customer was told so. */
  corrected: number;
}

export async function toldPrices(holders: readonly string[], span: Span): Promise<ToldPrices | undefined> {
  if (!(await agentQuotesReady())) return undefined;
  const rows = [
    ...(await db.execute<{ kind: ToldKind; n: number; corrected: number }>(sql`
      SELECT kind, count(*)::int AS n, count(*) FILTER (WHERE status = 'corrected')::int AS corrected
        FROM agent_quotes
       WHERE manager_user_id IN ${among(holders)} AND told_at >= ${at(span.from)} AND told_at < ${at(span.to)}
       GROUP BY kind`)),
  ];
  return {
    n: rows.reduce((sum, row) => sum + row.n, 0),
    byKind: TOLD_KINDS.flatMap((kind) => rows.filter((row) => row.kind === kind).map((row) => ({ kind, n: row.n }))),
    corrected: rows.reduce((sum, row) => sum + row.corrected, 0),
  };
}

export interface FilesRead {
  n: number;
  read: number;
  /** Not opened, or not understood: a person looked at it. */
  unread: number;
  /** Marked wrong by a person. */
  wrong: number;
  /** What it said back about a file, and what the customer answered to that. */
  readbacks: { n: number; confirmed: number; corrected: number };
}

export async function filesRead(holders: readonly string[], span: Span): Promise<FilesRead | undefined> {
  if (!(await agentSensesReady())) return undefined;
  const mine = sql`manager_user_id IN ${among(holders)} AND created_at >= ${at(span.from)} AND created_at < ${at(span.to)}`;
  const [row] = [
    ...(await db.execute<{ n: number; read: number; unread: number; wrong: number; said: number; confirmed: number; corrected: number }>(sql`
      SELECT f.*, b.*
        FROM (SELECT count(*)::int AS n,
                     count(*) FILTER (WHERE status = 'done')::int AS read,
                     count(*) FILTER (WHERE status IN ('failed', 'skipped'))::int AS unread,
                     count(*) FILTER (WHERE feedback = 'bad')::int AS wrong
                FROM agent_readings WHERE ${mine}) f,
             (SELECT count(*)::int AS said,
                     count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
                     count(*) FILTER (WHERE status = 'corrected')::int AS corrected
                FROM agent_readbacks WHERE ${mine}) b`)),
  ];
  const { said = 0, confirmed = 0, corrected = 0, n = 0, read = 0, unread = 0, wrong = 0 } = row ?? {};
  return { n, read, unread, wrong, readbacks: { n: said, confirmed, corrected } };
}

export interface HandedWork {
  /** Customer codes it asked to open, and those a person's press opened. */
  codes: { asked: number; opened: number };
  /** Tasks it gave to colleagues, by what they were about, in the designations' order. */
  byTopic: { topic: AgentTopic; n: number; done: number }[];
  complaints: number;
}

export async function handedWork(holders: readonly string[], span: Span): Promise<HandedWork | undefined> {
  if (!(await agentEngineReady())) return undefined;
  const [codes, cases] = await Promise.all([
    db.execute<{ asked: number; opened: number }>(sql`
      SELECT count(*)::int AS asked, count(*) FILTER (WHERE status = 'done')::int AS opened
        FROM agent_acts
       WHERE act = 'open_code' AND manager_user_id IN ${among(holders)}
         AND created_at >= ${at(span.from)} AND created_at < ${at(span.to)}`),
    db.execute<{ kind: string; topic: string; n: number; done: number }>(sql`
      SELECT kind, topic, count(*)::int AS n, count(answered_at)::int AS done
        FROM agent_cases
       WHERE kind IN ('handover', 'complaint') AND manager_user_id IN ${among(holders)}
         AND asked_at >= ${at(span.from)} AND asked_at < ${at(span.to)}
       GROUP BY kind, topic`),
  ]);
  const handed = [...cases].filter((row) => row.kind === 'handover');
  return {
    codes: [...codes][0] ?? { asked: 0, opened: 0 },
    byTopic: (Object.keys(AGENT_TOPICS) as AgentTopic[]).flatMap((topic) =>
      handed.filter((row) => row.topic === topic).map((row) => ({ topic, n: row.n, done: row.done })),
    ),
    complaints: [...cases].reduce((sum, row) => sum + (row.kind === 'complaint' ? row.n : 0), 0),
  };
}

export interface ActionUse {
  action: RightUse['action'];
  n: number;
  /** Of them, released by a person's ✅. */
  byPerson: number;
  mistakes: number;
}

/** Most mistakes first, then most used: the page is read from the top. */
export async function actionUses(holders: readonly string[], span: Span): Promise<ActionUse[] | undefined> {
  if (!(await agentGuardReady())) return undefined;
  const rows = await db.execute<{ action: ActionUse['action']; n: number; person: number; mistakes: number }>(sql`
    SELECT action, count(*)::int AS n, count(*) FILTER (WHERE released_by = 'person')::int AS person,
           count(mistake_at)::int AS mistakes
      FROM agent_action_uses
     WHERE manager_user_id IN ${among(holders)} AND used_at >= ${at(span.from)} AND used_at < ${at(span.to)}
     GROUP BY action
     ORDER BY count(mistake_at) DESC, count(*) DESC, action`);
  return [...rows].map((row) => ({ action: row.action, n: row.n, byPerson: row.person, mistakes: row.mistakes }));
}
