import { approxMicroUsd, type CallModel, type ModelUsage } from '../../platform/ai/model';
import { logger } from '../../platform/logger';
import type { ReviewerTier } from '../../platform/settings/service';
import {
  parseReview,
  REVIEW_MODELS,
  REVIEW_SYSTEM,
  REVIEW_TOOL,
  reviewUser,
  type ReviewClass,
  type ReviewInput,
  type ReviewVerdict,
} from './reviewer-prompt';

/**
 * One question to the separate checker, and an answer that is never «skipped»: a call that ran out of time, failed or
 * came back in no shape is `unavailable`, which is NOT a pass — whoever decides by this must treat it as «not checked».
 */

/** The checker's own leash: a reply waits behind it once it decides, so it is much shorter than the writer's. */
export const REVIEW_TIMEOUT_MS = 15_000;
/** The model's own thinking counts inside this; the answer itself is a hundred tokens. */
const REVIEW_MAX_TOKENS = 4_000;

export interface ReviewResult {
  verdict: ReviewVerdict | 'unavailable';
  classes: ReviewClass[];
  note: string;
  latencyMs: number;
  /** Null when the provider told us nothing — a call that timed out may still have cost something. */
  usage: ModelUsage | null;
  costUsd: string | null;
}

class ReviewTimeout extends Error {}

export async function askReviewer(
  input: ReviewInput,
  tier: ReviewerTier,
  callModel: CallModel,
  timeoutMs: number = REVIEW_TIMEOUT_MS,
): Promise<ReviewResult> {
  const started = Date.now();
  const model = REVIEW_MODELS[tier];
  const failed = (note: string, usage: ModelUsage | null = null): ReviewResult => ({
    verdict: 'unavailable',
    classes: [],
    note,
    latencyMs: Date.now() - started,
    usage,
    costUsd: costOf(model, usage),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const call = callModel({
      model,
      systemCached: REVIEW_SYSTEM,
      system: 'Check the reply below.',
      tools: [REVIEW_TOOL],
      maxTokens: REVIEW_MAX_TOKENS,
      messages: [{ role: 'user', content: [{ type: 'text', text: reviewUser(input) }] }],
    });
    const answer = await Promise.race([
      call,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ReviewTimeout()), timeoutMs);
      }),
    ]);
    const usage = answer.usage ?? null;
    const block = answer.content.find((b) => b.type === 'tool_use' && b.name === REVIEW_TOOL.name);
    const read = block?.type === 'tool_use' ? parseReview(block.input) : null;
    if (!read) return failed(answer.stopReason === 'max_tokens' ? 'cut' : 'off_schema', usage);
    return { ...read, latencyMs: Date.now() - started, usage, costUsd: costOf(model, usage) };
  } catch (err) {
    if (err instanceof ReviewTimeout) return failed('timeout');
    logger.warn({ err, tier }, '[agent] checker call failed');
    return failed('error');
  } finally {
    clearTimeout(timer);
  }
}

/** Dollars frozen at the price of the model the call was MADE with; null = could not be told. */
function costOf(model: string, usage: ModelUsage | null): string | null {
  if (!usage) return null;
  const micro = approxMicroUsd([{ model, ...usage }]);
  return micro === null ? null : (micro / 1_000_000).toFixed(6);
}
