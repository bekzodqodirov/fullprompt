import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentWeeklyReports } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { actorGrants } from '../../platform/rbac/authorize';
import { addDays, mondayOf, tashkentDay } from '../../platform/time/tashkent';
import { companyMoneySight } from '../finance/scope';
import { agentMeasureReady, readAgentConfig } from './config';
import { designated } from './designations';
import { MIN_N, agentKpiForReport, withoutMoney, type AgentKpi, type CargoFigure, type Measured } from './kpi';
import { agentPageReaders } from './signals';
import { AGENT_KPI_PAGE } from './web-door';

/**
 * The Monday report (stage 9 P2): last week in one message, beside the week before it. The facts are built once, stored
 * and never built again — the bracket is the number he was SHOWN last Monday, whatever has been typed since. Counts
 * only, no customer; what the AI cost is said to the readers who may see the company's money and to nobody else.
 */

/** Pure: a figure with the week before it in brackets; a thin figure is its count, in words. */
function shown(now: Measured, before: Measured | undefined, unit: string): string {
  if (now.value === null) return `kam ma’lumot (${now.n} ta, ${MIN_N} tadan boshlab hisoblanadi)`;
  return `${now.value}${unit}${before && before.value !== null ? ` (${before.value}${unit})` : ''}`;
}

const count = (now: number, before: number | undefined) => `${now}${before === undefined ? '' : ` (${before})`}`;

/** «19.10» — the day as his other messages print it. */
const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;

const STEP_WORDS = {
  lead: 'lid',
  sized: 'o‘lchami bor',
  quoted: 'narx aytildi',
  code: 'kod oldi',
  cargo: 'yuki keldi',
  paid: 'to‘ladi',
} as const;

const cargoWords = (cargo: CargoFigure) => `${cargo.m3} m³, ${cargo.kg} kg, ${cargo.receipts} ta prixod`;

const UNREAD = 'o‘qib bo‘lmadi';

function talkLines(kpi: AgentKpi, before: AgentKpi | null): string[] {
  const { conversations, firstAnswer, asked } = kpi;
  if (!conversations || !firstAnswer) return [`💬 Suhbat: ${UNREAD}`];
  const lines = [`💬 Suhbat: ${count(conversations.n, before?.conversations?.n)}`];
  if (conversations.n > 0) {
    lines.push(`Odamsiz bitgani: ${shown(conversations.aloneShare, before?.conversations?.aloneShare, '%')}`);
    lines.push(`⏱ Birinchi javob: ${shown(firstAnswer.medianMinutes, before?.firstAnswer?.medianMinutes, ' daqiqa')}`);
    if (firstAnswer.fast.value !== null) {
      lines.push(`2 daqiqada javob berilgani: ${shown(firstAnswer.fast, before?.firstAnswer?.fast, '%')}`);
    }
  }
  if (asked && asked.n > 0) lines.push(`🙋 Odamdan so‘radi: ${count(asked.n, before?.asked?.n)}, javob olgani ${asked.answered}`);
  return lines;
}

function seatLines(kpi: AgentKpi, before: AgentKpi | null): string[] {
  if (!kpi.seatId) return ['🎯 Lid va yuk: AI o‘rni tanlanmagan'];
  const lines = [
    kpi.funnel
      ? `🎯 Shu haftaning lidlari: ${kpi.funnel.map((row) => `${STEP_WORDS[row.step]} ${row.n}`).join(' → ')}`
      : `🎯 Lidlar: ${UNREAD}`,
  ];
  if (!kpi.results) return [...lines, `📦 Yuk: ${UNREAD}`];
  lines.push(`📦 AI mijozlarining yuki (LTL): ${cargoWords(kpi.results.ltl)}`);
  if (before?.results) lines.push(`Undan oldin: ${cargoWords(before.results.ltl)}`);
  if (kpi.results.ftl.receipts > 0) lines.push(`🚛 Butun mashina (FTL): ${cargoWords(kpi.results.ftl)}`);
  return lines;
}

function qualityLines(kpi: AgentKpi): string[] {
  if (!kpi.quality) return [`👍 Sifat: ${UNREAD}`];
  const { good, bad, unmarked, calcs, calcsReturned, compared, bigger } = kpi.quality;
  const lines: string[] = [];
  if (good + bad + unmarked > 0) lines.push(`👍 Tekshirilgan javob: ${good} to‘g‘ri, ${bad} xato, ${unmarked} belgilanmagan`);
  if (calcs > 0) lines.push(`🧮 VEDga yubordi: ${calcs}, qaytarildi: ${calcsReturned}`);
  if (compared > 0) lines.push(`📐 Yuk aytilganidan katta chiqdi: ${compared} tadan ${bigger} tasi`);
  return lines;
}

/** What the later stages gave it: a line only where there is something to say, and none a stored older week lacks. */
function workLines(kpi: AgentKpi, before: AgentKpi | null): string[] {
  const { told, files, handed, uses } = kpi;
  const lines: string[] = [];
  if (told === null) lines.push(`🏷 Aytilgan narxlar: ${UNREAD}`);
  else if (told && told.n > 0) lines.push(`🏷 Narx aytdi: ${count(told.n, before?.told?.n)}${told.corrected > 0 ? `, keyin tuzatildi ${told.corrected}` : ''}`);
  if (files === null) lines.push(`📎 Fayllar: ${UNREAD}`);
  else if (files && files.n > 0) lines.push(`📎 Fayl keldi: ${count(files.n, before?.files?.n)}, o‘qidi ${files.read}`);
  if (handed === null) lines.push(`🤝 Hamkasblarga berilgan ishlar: ${UNREAD}`);
  else if (handed) {
    if (handed.codes.asked > 0) lines.push(`🔑 Mijoz kodi so‘radi: ${handed.codes.asked}, ochildi ${handed.codes.opened}`);
    const tasks = handed.byTopic.reduce((sum, row) => sum + row.n, 0);
    if (tasks > 0) lines.push(`🤝 Hamkasblarga ish berdi: ${tasks}, bajarildi ${handed.byTopic.reduce((sum, row) => sum + row.done, 0)}`);
    if (handed.complaints > 0) lines.push(`❗ Shikoyat: ${handed.complaints}`);
  }
  if (uses === null) lines.push(`⚠ Xato deb belgilangan ishlari: ${UNREAD}`);
  const mistakes = (uses ?? []).reduce((sum, row) => sum + row.mistakes, 0);
  if (mistakes > 0) lines.push(`⚠ Xato deb belgilangan ishlari: ${mistakes}`);
  return lines;
}

/** The key is absent for a reader without the company's money — then there is no line, not an empty one. */
function costLines(kpi: AgentKpi, before: AgentKpi | null): string[] {
  if (!('cost' in kpi)) return [];
  if (!kpi.cost) return [`💵 AI xarajati: ${UNREAD}`];
  const { usd, won, perConversation, unpriced } = kpi.cost;
  const prior = before?.cost ? ` ($${before.cost.usd.toFixed(2)})` : '';
  const lines = [`💵 AI xarajati: $${usd.toFixed(2)}${prior}, yutilgan lid ${won} ta`];
  if (perConversation.value !== null) lines.push(`Bitta suhbat: $${perConversation.value.toFixed(3)}`);
  if (unpriced > 0) lines.push(`⚠ ${unpriced} ta so‘rov narxi noma’lum, yig‘indiga kirmagan`);
  return lines;
}

/** Pure: the message. `before` is the STORED report of the week before, null when there was none. */
export function weeklyText(week: string, kpi: AgentKpi, before: AgentKpi | null, pageUrl: string | null): string {
  return [
    `🤖 AI haftasi · ${dm(week)}–${dm(addDays(week, 6))}`,
    ...(before ? ['Qavsda undan oldingi hafta.'] : []),
    '',
    ...talkLines(kpi, before),
    ...seatLines(kpi, before),
    ...workLines(kpi, before),
    ...qualityLines(kpi),
    ...costLines(kpi, before),
    ...(pageUrl ? ['', pageUrl] : []),
  ].join('\n');
}

/** Pure: a week on which the AI spoke to nobody and nothing of its own came — no message is worth sending. */
export function weeklyEmpty(kpi: AgentKpi): boolean {
  if (kpi.since === null || kpi.since > kpi.to) return true;
  if (kpi.conversations === null) return false;
  const cargo = kpi.results ? kpi.results.ltl.receipts + kpi.results.ftl.receipts : 0;
  return kpi.conversations.n === 0 && (kpi.funnel?.[0]?.n ?? 0) === 0 && cargo === 0;
}

async function storedWeek(week: string): Promise<AgentKpi | null> {
  const [row] = await db.select({ facts: agentWeeklyReports.facts }).from(agentWeeklyReports).where(eq(agentWeeklyReports.week, week));
  return row ? (row.facts as AgentKpi) : null;
}

/**
 * Last week's report, once. Answers how many people it was queued to (0: nothing to say, already said, or the
 * migration is not here yet). A week whose chats could not be read is not stored: the next ask of the morning tries
 * again, because a stored week is for ever.
 */
export async function sendWeeklyReport(now: Date = new Date()): Promise<number> {
  if (!(await agentMeasureReady())) return 0;
  const config = await readAgentConfig();
  if (!config?.ownerUserId) return 0;
  const week = addDays(mondayOf(tashkentDay(now)), -7);
  if (!(await storedWeek(week))) {
    const built = await agentKpiForReport({ dan: week, gacha: addDays(week, 6) });
    if (weeklyEmpty(built)) return 0;
    if (built.conversations === null) throw new Error('the chats of the week could not be read');
    await db.insert(agentWeeklyReports).values({ week, facts: built }).onConflictDoNothing();
  }
  const [facts, before, recipients] = await Promise.all([storedWeek(week), storedWeek(addDays(week, -7)), designated('supervisor')]);
  if (!facts || recipients.length === 0) return 0;
  const readers = await agentPageReaders(recipients, config);
  const texts = new Map<string, string>();
  for (const userId of recipients) {
    const sight = companyMoneySight({ id: userId, ...(await actorGrants(userId)) }) !== null;
    const view = (kpi: AgentKpi) => (sight ? kpi : withoutMoney(kpi));
    const url = readers.has(userId) ? `${(process.env.APP_URL ?? '').replace(/\/$/u, '')}${AGENT_KPI_PAGE}?davr=otgan-hafta` : null;
    texts.set(userId, weeklyText(week, view(facts), before && view(before), url));
  }
  // The claim stands right before the queue: everything that can fail has already been read.
  const claimed = await db
    .update(agentWeeklyReports)
    .set({ sentAt: sql`now()` })
    .where(and(eq(agentWeeklyReports.week, week), isNull(agentWeeklyReports.sentAt)))
    .returning({ week: agentWeeklyReports.week });
  if (claimed.length === 0) return 0;
  for (const [userId, text] of texts) await notifyStaffTelegram({ userIds: [userId], type: 'AgentWeekly', text });
  logger.info({ week, recipients: recipients.length }, '[agent] weekly report');
  return recipients.length;
}
