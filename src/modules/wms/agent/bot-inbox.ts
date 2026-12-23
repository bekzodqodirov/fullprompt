import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCaseRoutes, agentCases, agentDesignations } from '../../platform/db/schema';
import { clipText } from '../../platform/telegram/format';
import { agentEngineReady, agentInboxReady, agentToliq1aReady, mayRunAgent, readAgentConfig } from './config';
import { INBOX_KINDS, inboxCounts, inboxFor, type InboxCounts, type InboxKind, type InboxRow } from './inbox';
import type { WebViewer } from './web-page';

/**
 * «/aiquti» — «AI qutisi» read in the staff bot (stage 3a §4.6). It lists and links and never decides: the buttons are
 * on the cards the person already has, and on the page. Everything in it is `inboxFor`'s, already in his own sight, so
 * the bot can show nobody more than his screen does.
 */

const KIND_WORDS: Record<InboxKind, string> = {
  savol: 'savol',
  ruxsat: 'ruxsat',
  shikoyat: 'shikoyat',
  tekshiruv: 'tekshirilmagan javob',
  signal: 'signal',
};
const KIND_MARK: Record<InboxKind, string> = { savol: '❓', ruxsat: '✋', shikoyat: '❗️', tekshiruv: '🧪', signal: '🔔' };

/** How many of the oldest lines a phone reads at a glance; the rest are a count and the page's. */
export const BOT_INBOX_LINES = 5;

export const BOT_INBOX_EMPTY = '🤖 AI qutisi\nHozir AI sizdan hech narsa kutmayapti.';

const waited = (minutes: number): string =>
  minutes < 60 ? `${minutes} daqiqa` : `${Math.floor(minutes / 60)} soat${minutes % 60 ? ` ${minutes % 60} daqiqa` : ''}`;

/** Pure: the message. `url` null — the server has no address of its own, and the words stand without a button. */
export function botInboxText(counts: InboxCounts, rows: readonly InboxRow[], url: string | null): string {
  const some = INBOX_KINDS.filter((k) => counts[k] > 0);
  if (some.length === 0) return BOT_INBOX_EMPTY;
  // A sample is marked on the page and says nothing by itself; it keeps its count and gives its line to a question.
  const lines = rows
    .filter((r) => r.kind !== 'tekshiruv')
    .sort((a, b) => a.since.getTime() - b.since.getTime())
    .slice(0, BOT_INBOX_LINES);
  const total = some.reduce((sum, k) => sum + counts[k], 0) - counts.tekshiruv;
  const out = [`🤖 AI qutisi: ${some.map((k) => `${counts[k]} ${KIND_WORDS[k]}`).join(' · ')}`];
  for (const r of lines) {
    const who = r.source === 'alarm' ? 'AI sotuvchi jim qoldi' : (r.label ?? '—');
    const what = r.text ? `: ${clipText(r.text.replace(/\s+/gu, ' '), 90)}` : r.source === 'draft' ? ': javob ✅ kutmoqda' : '';
    out.push(`${KIND_MARK[r.kind]} ${clipText(who, 60)}${what} — ${waited(r.minutes)}`);
  }
  if (total > lines.length) out.push(`… yana ${total - lines.length} ta`);
  if (url) out.push(url);
  return out.join('\n');
}

/** Is «/aiquti» worth offering to this person? The AI page's readers, anybody chosen for a topic, anybody asked. */
export async function hasAgentInbox(actor: { id: string; roles: readonly string[] }): Promise<boolean> {
  if (!(await agentEngineReady())) return false;
  if (mayRunAgent(actor, await readAgentConfig())) return true;
  if ((await agentToliq1aReady()) && (await db.select({ one: sql`1` }).from(agentDesignations).where(eq(agentDesignations.userId, actor.id)).limit(1)).length > 0)
    return true;
  if (!(await agentInboxReady())) return false;
  const mine = await db
    .select({ one: sql`1` })
    .from(agentCaseRoutes)
    .innerJoin(agentCases, eq(agentCases.id, agentCaseRoutes.caseId))
    .where(and(eq(agentCaseRoutes.userId, actor.id), isNull(agentCaseRoutes.closedAt), isNotNull(agentCaseRoutes.notifiedAt), eq(agentCases.status, 'open')))
    .limit(1);
  return mine.length > 0;
}

/** A person nobody ever asked reads the same «nothing waits»: that is true of him, and it needs no refusal. */
export async function agentInboxForBot(
  actor: { id: string; roles: readonly string[]; permissions: ReadonlySet<string> },
  now: Date = new Date(),
): Promise<string> {
  const viewer: WebViewer = { id: actor.id, roles: actor.roles, permissions: actor.permissions };
  const [counts, rows, config] = await Promise.all([inboxCounts(viewer, now), inboxFor(viewer, {}, now), readAgentConfig()]);
  const base = (process.env.APP_URL ?? '').replace(/\/$/u, '');
  const page = mayRunAgent(actor, config) ? '/suhbatlar/ai?bolim=quti' : '/ai-savollar';
  return botInboxText(counts, rows, base === '' ? null : `${base}${page}`);
}
