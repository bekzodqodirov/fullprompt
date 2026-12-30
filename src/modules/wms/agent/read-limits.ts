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
  /** The files service keeps a video up to 60 MB; the listener takes one up to 50 (`MAX_TG_VIDEO_BYTES`). */
  videoBytes: 60 * 1024 * 1024,
  /** A voice note — or a video's sound — longer than this is a person's to hear. */
  voiceMaxSec: 300,
  heardChars: 2_500,
  workers: 2,
  /** pg-boss gives up on a job here — past the reader's own 150 s leash and a video's 30 s of cutting, or a slow reading is billed twice. */
  jobExpireS: 200,
  /** A row still `reading` after this died with its process. */
  stallMs: 5 * 60_000,
  storageMs: 10_000,
} as const;
