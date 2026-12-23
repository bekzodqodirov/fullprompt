/**
 * Every number of stage 2's eyes in one place (docs/ai-toliq/qurish/STAGE-2.md §4.0). Apart from `limits.ts` on
 * purpose: that file is in the listener's import closure and none of this is the listener's.
 */
export const READ_LIMITS = {
  /** How long a run waits for a reading before the customer is told «ko'rib chiqyapman» (measured from the row's birth). */
  waitCapMs: 30_000,
  /** …looking again this often. */
  lookAgainS: 6,
  /** At most this many files of one burst are read; the rest are skipped and named. */
  filesPerBurst: 6,
  /** Goods rows the «O'qiganim» block prints before «+N». */
  sheetRows: 6,
  nameChars: 60,
  bodyChars: 4_000,
  /** One Telegram message (`AGENT_LIMITS.maxReplyChars`, asked of each part). */
  blockChars: 700,
  /** One set of figures is shown at most twice; after that the customer types them. */
  asksPerSheet: 2,
  workers: 2,
  /** pg-boss gives up on a job here — past the reader's own 150 s leash, or a slow reading is billed twice. */
  jobExpireS: 200,
  /** A row still `reading` after this died with its process. */
  stallMs: 5 * 60_000,
  storageMs: 10_000,
} as const;
