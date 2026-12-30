import type { ComposedAction } from '../agent/types';
import type { PolicyHit } from '../agent/policy';
import type { PolicyMemory } from '../agent/policy-input';

/** What a run left on its draft: what the press judges again, and what a person reads beside the letter. */
export interface MailRun {
  blocks: PolicyHit[];
  warnings: PolicyHit[];
  notes: string[];
  actions: ComposedAction[];
  memory: PolicyMemory | null;
  category?: string;
  tokens?: { in: number; out: number };
  /** The VED's answer to the job this letter landed was told. */
  calcTold?: true;
}

export const mailRunOf = (raw: unknown): MailRun => {
  const r = (raw ?? {}) as Partial<MailRun>;
  return { ...r, blocks: r.blocks ?? [], warnings: r.warnings ?? [], notes: r.notes ?? [], actions: r.actions ?? [], memory: r.memory ?? null };
};
