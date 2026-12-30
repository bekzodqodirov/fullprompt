import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { users } from './platform';
import { calcRequests, leads } from './wms';

/** The AI sotuvchi's mailbox (0179, wms/agent-mail). Writers: agent-mail/store.ts, run.ts and decide.ts. */

export const mailBox = pgTable('mail_box', {
  id: boolean('id').primaryKey().default(true),
  address: text('address').notNull(),
  uidValidity: bigint('uid_validity', { mode: 'number' }).notNull(),
  lastUid: bigint('last_uid', { mode: 'number' }).notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  okAt: timestamp('ok_at', { withTimezone: true }),
  error: text('error'),
});

export const mailThreads = pgTable(
  'mail_threads',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    seq: bigint('seq', { mode: 'bigint' }).generatedAlwaysAsIdentity().unique(),
    fromAddress: text('from_address').notNull(),
    fromName: text('from_name'),
    subject: text('subject').notNull().default(''),
    skipped: text('skipped'),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    filesConfirmedAt: timestamp('files_confirmed_at', { withTimezone: true }),
    filesConfirmedBy: uuid('files_confirmed_by').references(() => users.id, { onDelete: 'set null' }),
    lastInAt: timestamp('last_in_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('mail_threads_last_idx').on(t.lastInAt.desc())],
);

export const mailMessages = pgTable(
  'mail_messages',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    seq: bigint('seq', { mode: 'bigint' }).generatedAlwaysAsIdentity().unique(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => mailThreads.id, { onDelete: 'cascade' }),
    direction: text('direction').$type<'in' | 'out'>().notNull(),
    messageId: text('message_id').notNull().unique(),
    subject: text('subject').notNull().default(''),
    body: text('body').notNull().default(''),
    refusedFiles: jsonb('refused_files').$type<{ name: string; why: string }[]>().notNull().default([]),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('mail_messages_thread_idx').on(t.threadId, t.seq),
    check('mail_messages_direction_check', sql`${t.direction} IN ('in', 'out')`),
  ],
);

export const MAIL_DRAFT_STATUSES = ['writing', 'pending', 'sending', 'sent', 'unknown', 'failed', 'no_reply', 'rejected', 'superseded'] as const;
export type MailDraftStatus = (typeof MAIL_DRAFT_STATUSES)[number];

export const mailDrafts = pgTable(
  'mail_drafts',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => mailThreads.id, { onDelete: 'cascade' }),
    anchorId: uuid('anchor_id')
      .notNull()
      .references(() => mailMessages.id, { onDelete: 'cascade' }),
    status: text('status').$type<MailDraftStatus>().notNull().default('writing'),
    body: text('body').notNull().default(''),
    glossUz: text('gloss_uz').notNull().default(''),
    ownText: boolean('own_text').notNull().default(false),
    instruction: text('instruction'),
    question: text('question'),
    /** `MailRun` (agent-mail/types.ts). */
    run: jsonb('run').notNull().default({}),
    error: text('error'),
    calcRequestId: uuid('calc_request_id').references(() => calcRequests.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('mail_drafts_live_unique').on(t.threadId).where(sql`${t.status} IN ('writing', 'pending', 'sending')`),
    index('mail_drafts_thread_idx').on(t.threadId, t.createdAt.desc()),
    index('mail_drafts_created_idx').on(t.createdAt.desc()),
    check('mail_drafts_sent_check', sql`(${t.status} = 'sent') = (${t.sentAt} IS NOT NULL)`),
  ],
);
