import type PgBoss from 'pg-boss';
import { eq } from 'drizzle-orm';
import { db } from '../db/client';
import { notifications, users } from '../db/schema';
import { logger } from '../logger';
import { isTelegramMuted } from '../notifications/mutes';
import { readdress, SEAT_DIGEST_HEAD } from '../notifications/seat-mail';
import { aboutLabels, bindingsOf, myDay, overdueByAssignee, telegramDue } from './service';
import { canLogInSql } from '../users/login';
import { agentSeatUserId } from '../settings/agent-seat';

export const JOB_TASKS_MORNING = 'tasks.morning';

/**
 * "What is on you today" — one message per person, first thing.
 *
 * Per recipient and never broadcast, for the same reason the CRM digest is: a
 * list of somebody else's work is a message people learn to swipe away. Silent
 * when a person has nothing due — a daily message that is usually empty trains
 * exactly that habit.
 *
 * The text is built here and stored whole; `renderTelegramText` sends a
 * pre-rendered body as-is (DECISIONS #164), so no case has to be added there.
 */
async function deliver(
  userId: string,
  text: string,
  tasks: MyDayMessage['tasks'] = [],
): Promise<void> {
  // The AI seat's own day is read by its pair (1c), under a heading: it lands beside their own.
  for (const readerId of await readdress(db, [userId], 'TasksDue')) {
    const body = readerId === userId ? text : `${SEAT_DIGEST_HEAD}\n\n${text}`;
    const user = await db.query.users.findFirst({ where: eq(users.id, readerId) });
    const muted = isTelegramMuted(user?.mutedNotificationTypes, 'TasksDue');
    await db.insert(notifications).values({
      userId: readerId,
      channel: 'telegram',
      type: 'TasksDue',
      // The tasks the «✅» buttons close ride beside the text (round C); the
      // drain builds the rows from them at send time (`buttonsFor`).
      payload: tasks.length > 0 ? { text: body, tasks } : { text: body },
      status: muted ? 'muted' : 'pending',
      error: muted ? 'muted by user' : null,
    });
  }
}

export function taskLine(
  task: { typeIcon: string | null; title: string; dueAt: Date | null; allDay: boolean },
  late: boolean,
  now: Date,
) {
  // Late: WHEN it was due. Today: only a timed task's hour — «today» is
  // already the heading — unless that hour falls on ANOTHER Tashkent day.
  // The bucket is the UTC day (kept on purpose), so a task due at 01:30
  // tomorrow in Tashkent sits under «Bugunga», and «· 01:30» alone read as a
  // time already past (round C review, STAFF-TODAY-TIME-NO-DATE).
  const when = task.dueAt
    ? late
      ? ` ⚠️ ${telegramDue(task.dueAt, task.allDay, now)}`
      : task.allDay
        ? ''
        : ` · ${sameTashkentDay(task.dueAt, now) ? telegramDue(task.dueAt, false, now).split(' ')[1] : telegramDue(task.dueAt, false, now)}`
    : '';
  return `${late ? '🔴' : '•'} ${task.typeIcon ?? ''} ${task.title}${when}`.replace(/\s+/g, ' ');
}

function sameTashkentDay(a: Date, b: Date): boolean {
  const TASHKENT_MS = 5 * 3_600_000;
  return new Date(a.getTime() + TASHKENT_MS).toISOString().slice(0, 10) === new Date(b.getTime() + TASHKENT_MS).toISOString().slice(0, 10);
}

/**
 * How many tasks the day message offers to close with a button — the rest
 * are one tap away in the app. One number for the text's list of ids and the
 * keyboard built from it (staff-bot's `dayButtons` reads it from here).
 */
export const DAY_BUTTONS = 8;

export interface MyDayMessage {
  text: string;
  /**
   * Overdue first, then today's — the ones a «✅» button is drawn for. `calc`
   * names the OPEN calc request a task carries the clock of: its row is a
   * link to the job's screen and never a «✅» (review telegram-mechanics-3).
   */
  tasks: { id: string; title: string; calc?: string | null }[];
}

/** The line that keeps «Muddatsiz» work from vanishing off the day message (spec §7). */
export function undatedLine(count: number): string {
  return count > 0 ? `\n\n+ ${count} ta muddatsiz` : '';
}

/** «📋 Bugun» with nothing due today: said, with the undated pile counted. */
export function emptyDayText(undated: number): string {
  return `✅ Bugunga ochiq vazifa yo‘q.${undatedLine(undated)}`;
}

/**
 * One person's day as a Telegram text — the morning digest's body, ALSO
 * served on demand by the staff bot's «Bugun» button (round 35): the same
 * words in the push and the pull, so nobody wonders which one is right.
 * Null when there is nothing due — an empty list is not a message.
 *
 * Round C: it also names the tasks its «✅» buttons close (at most eight,
 * overdue first) — the digest and the button draw the same rows.
 *
 * «Today» stays the UTC day, deliberately: `/bugun`, the home banner and the
 * dock all measure against the same `endOfToday`, and moving the convention
 * in one of them would make them disagree about what is due (round 47).
 */
export async function composeMyDay(userId: string, now = new Date()): Promise<MyDayMessage | null> {
  const endOfToday = new Date(now);
  endOfToday.setUTCHours(23, 59, 59, 999);
  const day = await myDay(userId, endOfToday);
  const late = day.overdue;
  const today = day.today;
  if (late.length + today.length === 0) return null;

  const labels = await aboutLabels([...late, ...today]);
  const listed = [...late.slice(0, 15), ...today.slice(0, 15)].slice(0, DAY_BUTTONS);
  // An unanswerable «is it a calc job?» draws the ordinary row: the press is
  // re-checked and refused in words, and the digest must still go out.
  const bindings = await bindingsOf(listed).catch((err: unknown) => {
    logger.warn({ err }, '[tasks] day list bindings unreadable — drawing plain rows');
    return new Map<string, { kind: string; recordId: string; open: boolean }>();
  });
  const about = (task: (typeof late)[number]) => {
    const key = task.entityType && task.entityId ? `${task.entityType}:${task.entityId}` : null;
    const label = key ? labels.get(key) : null;
    return label ? `\n   ${label}` : '';
  };

  const parts: string[] = [];
  if (late.length) {
    // The COUNT is the real total, the lines are a slice of it (`myDay` caps
    // each group). Printing the slice's length would tell somebody carrying
    // 187 late tasks that they have 40.
    parts.push(
      `🔴 Kechikkan (${day.counts.overdue})\n` +
        late.slice(0, 15).map((task) => taskLine(task, true, now) + about(task)).join('\n'),
    );
  }
  if (today.length) {
    parts.push(
      `🟡 Bugunga (${day.counts.today})\n` +
        today.slice(0, 15).map((task) => taskLine(task, false, now) + about(task)).join('\n'),
    );
  }
  return {
    // A person whose deadlines are all «Muddatsiz» used to be told «nothing
    // open» — the count says where the rest of their work is (spec §7).
    text: `✅ Sizning vazifalaringiz\n\n${parts.join('\n\n')}${undatedLine(day.counts.undated)}`,
    tasks: listed.map((task) => {
      const binding = bindings.get(task.id);
      return binding?.kind === 'calc' && binding.open
        ? { id: task.id, title: task.title, calc: binding.recordId }
        : { id: task.id, title: task.title };
    }),
  };
}

/**
 * «📋 Bugun»'s whole reply — the digest's words when there is anything due,
 * otherwise the empty sentence with the undated pile counted. The digest
 * itself stays SILENT on such a day (an empty daily message trains people to
 * swipe it away); a person who ASKED is answered.
 */
export async function bugunReply(userId: string, now = new Date()): Promise<MyDayMessage> {
  const day = await composeMyDay(userId, now);
  if (day) return day;
  const endOfToday = new Date(now);
  endOfToday.setUTCHours(23, 59, 59, 999);
  const counts = (await myDay(userId, endOfToday)).counts;
  return { text: emptyDayText(counts.undated), tasks: [] };
}

/** The day as text alone — for the readers that draw no buttons (the AI tool). */
export async function composeMyDayText(userId: string, now = new Date()): Promise<string | null> {
  return (await composeMyDay(userId, now))?.text ?? null;
}

export async function sendTaskDigest(now = new Date()): Promise<number> {
  // One pass over the overdue rows tells us WHO has anything at all, so a
  // company of twenty does not become twenty queries for twenty empty days.
  const overdue = await overdueByAssignee(now);
  const candidates = new Set<string>(overdue.keys());
  for (const row of await db
    .select({ id: users.id })
    .from(users)
    .where(canLogInSql())) {
    candidates.add(row.id);
  }
  // The AI seat may be a user who never signs in; its day still has readers once its pair is designated.
  const seat = await agentSeatUserId();
  if (seat && !(await readdress(db, [seat], 'TasksDue')).includes(seat)) candidates.add(seat);

  let sent = 0;
  for (const userId of candidates) {
    const day = await composeMyDay(userId, now);
    if (!day) continue;
    await deliver(userId, day.text, day.tasks);
    sent += 1;
  }

  sent += await notifyAuthorsOfOverdue(overdue);
  return sent;
}

/**
 * Tell the person who ASSIGNED the work that it is late (owner: "ikkalasiga
 * habar ketsin").
 *
 * The author is the manager in this system — there is no reporting hierarchy,
 * and inventing one to answer this would be a second org chart to maintain
 * beside the real one. Work you gave somebody is work you are waiting on, so
 * the person waiting is exactly who wants to know.
 *
 * Grouped per author and never sent to yourself: a self-assigned task already
 * appeared in the message above, and the same list twice is how a channel
 * stops being read.
 */
async function notifyAuthorsOfOverdue(
  overdue: Map<string, Awaited<ReturnType<typeof overdueByAssignee>> extends Map<string, infer T> ? T : never>,
): Promise<number> {
  const byAuthor = new Map<
    string,
    { title: string; assigneeName: string | null; dueAt: Date | null; allDay: boolean }[]
  >();
  for (const [assigneeId, rows] of overdue) {
    for (const row of rows) {
      if (row.createdBy === assigneeId) continue;
      byAuthor.set(row.createdBy, [
        ...(byAuthor.get(row.createdBy) ?? []),
        { title: row.title, assigneeName: row.assigneeName, dueAt: row.dueAt, allDay: row.allDay },
      ]);
    }
  }

  let sent = 0;
  for (const [authorId, rows] of byAuthor) {
    const lines = rows
      .slice(0, 20)
      .map(
        (row) =>
          `🔴 ${row.title} — ${row.assigneeName ?? '?'}${
            row.dueAt ? ` ⚠️ ${telegramDue(row.dueAt, row.allDay)}` : ''
          }`,
      )
      .join('\n');
    const more = rows.length > 20 ? `\n… va yana ${rows.length - 20} ta` : '';
    await deliver(
      authorId,
      `⏰ Siz bergan vazifalar kechikdi (${rows.length})\n\n${lines}${more}`,
    );
    sent += 1;
  }
  return sent;
}

export async function registerTaskWorkers(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_TASKS_MORNING);
  // 08:00 Asia/Tashkent (UTC+5, no DST) — ahead of both the CRM digest at
  // 08:30 and the warehouse one at 09:00, because this is the message that
  // decides what the day looks like.
  await boss.schedule(JOB_TASKS_MORNING, '0 3 * * *');
  await boss.work(JOB_TASKS_MORNING, async () => {
    try {
      const sent = await sendTaskDigest();
      logger.info({ sent }, 'task digest run');
    } catch (err) {
      logger.error({ err }, 'task digest failed');
      throw err;
    }
  });
}
