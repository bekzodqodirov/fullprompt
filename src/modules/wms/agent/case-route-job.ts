import { logger } from '../../platform/logger';
import type { AgentCaseClosedJob, AgentCaseRouteJob } from './queues';

/**
 * The worker's side of a case's ROUTES (`JOB_AGENT_EVENT {case_route | case_closed}`, stage 3a §4.0 K8). The kernel
 * ships the two doors and the queue's dispatch; P1 «Yo'naltirish» fills them. Nothing queues either kind before that, so
 * a job arriving here says so in the log rather than being swallowed.
 */

/** Call the people whose hour has come on this case now, instead of waiting for the minute's sweep (P1). */
export async function handleCaseRoute(job: AgentCaseRouteJob): Promise<{ outcome: string } | null> {
  logger.warn({ caseId: job.caseId }, '[agent] case route job has no handler yet');
  return null;
}

/** A case ended: its copies on the other people's phones are redrawn in words (P1). */
export async function handleCaseClosed(job: AgentCaseClosedJob): Promise<{ outcome: string } | null> {
  logger.warn({ caseId: job.caseId }, '[agent] case closed job has no handler yet');
  return null;
}
