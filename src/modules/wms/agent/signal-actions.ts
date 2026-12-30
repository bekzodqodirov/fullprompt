'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { requestMeta } from '@/modules/platform/auth/session';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { getActor, type Actor } from '@/modules/platform/rbac/authorize';
import { mayRunAgent, readAgentConfig } from './config';
import { AGENT_TOPICS, DesignationError, setDesignations } from './designations';
import { closeComplaint } from './complaint-case';
import { ackSignal } from './signal-ack';
import { markSample } from './sample';
import { sendTestCard, TestCardError } from './test-card';
import {
  SignalSettingError,
  setAskSettings,
  setAgentOwnership,
  setBigCargoSettings,
  setEscalateMinutes,
  setHoldingOn,
  setQuoteRules,
  setCodeRules,
  restartCodeWatch,
  setReadSettings,
  setLivenessMinutes,
  setTurnMaxParts,
  setWorkTime,
} from './signal-settings';
import { AGENT_PAGE } from './web-door';
import type { AgentActionResult } from './web-actions';

/**
 * The page's doors for stage 1a's «Kim javob beradi» and «Kunlik tekshiruv» (§4.5), in their own file — the AI
 * page's actions file is shared by four packages, and an action of this one there would be a conflict in every
 * merge. The same shape as its doors: the page's own gate first (`mayRunAgent`), then the ONE function that asks
 * its own narrower question (`setDesignations` — `mayGovernAgent`; the sample — the arming rule; the alarm's
 * minutes — `mayTuneAuto`), and a refusal back as a CODE the page turns into words (`labels.ts`). Stage 1b's four
 * tuning boxes (the deputy's minutes, the working time, the messages a reply may take, the holding line) live here
 * for the same reason, each through its `signal-settings.ts` writer (`mayTuneAuto`).
 */

type Gate = { actor: Actor; ctx: { actorId: string; ip: string | null; userAgent: string | null } };

async function gate(): Promise<Gate | { error: string }> {
  const actor = await getActor();
  if (!actor) return { error: 'forbidden' };
  let config;
  try {
    config = await readAgentConfig();
  } catch (err) {
    if (isServerBehind(err)) return { error: 'not_ready' };
    throw err;
  }
  if (!mayRunAgent(actor, config)) return { error: 'forbidden' };
  const meta = await requestMeta();
  return { actor, ctx: { actorId: actor.id, ...meta } };
}

async function run(work: (g: Gate) => Promise<AgentActionResult | void>): Promise<AgentActionResult> {
  const g = await gate();
  if ('error' in g) return { ok: false, error: g.error };
  try {
    const out = await work(g);
    revalidatePath(AGENT_PAGE);
    return out ?? { ok: true };
  } catch (err) {
    if (isServerBehind(err)) return { ok: false, error: 'not_ready' };
    logger.error({ err }, '[agent] signal web action failed');
    throw err;
  }
}

/** The designation's refusals in the page's codes (`not_ready` / `forbidden` are the page's own). */
const DESIGNATION_ERROR = {
  not_ready: 'not_ready',
  forbidden: 'forbidden',
  unknown_topic: 'designation_unknown_topic',
  too_many: 'designation_too_many',
  not_staff: 'designation_not_staff',
} as const;

/** «Kim javob beradi»: one topic's people, replaced, in the order given (the first is rank 1). */
export async function agentDesignationsAction(topic: string, userIds: string[]): Promise<AgentActionResult> {
  if (typeof topic !== 'string' || !Array.isArray(userIds) || userIds.some((id) => typeof id !== 'string')) {
    return { ok: false, error: 'designation_not_staff' };
  }
  return run(async ({ actor, ctx }) => {
    try {
      await setDesignations(actor, topic, userIds, ctx);
    } catch (err) {
      if (err instanceof DesignationError) return { ok: false, error: DESIGNATION_ERROR[err.code] };
      throw err;
    }
  });
}

/** The big-cargo line and its words — a super_admin's (the service asks). */
export async function agentBigCargoAction(values: { m3: string; words: boolean }): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setBigCargoSettings(actor, { m3: typeof values?.m3 === 'string' ? values.m3 : '', words: values?.words === true }, ctx);
    } catch (err) {
      if (err instanceof SignalSettingError) return { ok: false, error: err.code };
      throw err;
    }
  });
}

/** The liveness alarm's minutes — the holder's or a super_admin's (the service asks). */
export async function agentLivenessAction(raw: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      await setLivenessMinutes(actor, typeof raw === 'string' ? raw : '', ctx);
    } catch (err) {
      if (err instanceof SignalSettingError) return { ok: false, error: err.code };
      throw err;
    }
  });
}

/** One of the tuning writers, its refusal back as the page's code (`labels.ts` — every `SignalSettingRefusal` is one). */
async function tuned(work: (g: Gate) => Promise<unknown>): Promise<AgentActionResult> {
  return run(async (g) => {
    try {
      await work(g);
    } catch (err) {
      if (err instanceof SignalSettingError) return { ok: false, error: err.code };
      throw err;
    }
  });
}

/** «O‘rinbosarga ham — shuncha ish daqiqasidan keyin» (stage 1b; the service asks `mayTuneAuto`). */
export async function agentEscalateAction(raw: string): Promise<AgentActionResult> {
  return tuned(({ actor, ctx }) => setEscalateMinutes(actor, typeof raw === 'string' ? raw : '', ctx));
}

/** «Ish vaqti» — the hours and the days in one save (stage 1b). */
export async function agentWorkTimeAction(values: { hours: string; days: string }): Promise<AgentActionResult> {
  return tuned(({ actor, ctx }) =>
    setWorkTime(actor, { hours: typeof values?.hours === 'string' ? values.hours : '', days: typeof values?.days === 'string' ? values.days : '' }, ctx),
  );
}

/** «Bir javobda ko‘pi bilan nechta xabar» (stage 1b). */
export async function agentTurnPartsAction(raw: string): Promise<AgentActionResult> {
  return tuned(({ actor, ctx }) => setTurnMaxParts(actor, typeof raw === 'string' ? raw : '', ctx));
}

/** «Aytilgan narx» — the card, the days, the sheet and the kept difference in one save (stage 4). */
export async function agentQuoteRulesAction(values: { card: boolean; validDays: string; pdf: string; keepUsd: string; discountButtons: string }): Promise<AgentActionResult> {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return tuned(({ actor, ctx }) =>
    setQuoteRules(
      actor,
      { card: values?.card === true, validDays: text(values?.validDays), pdf: text(values?.pdf), keepUsd: text(values?.keepUsd), discountButtons: text(values?.discountButtons) },
      ctx,
    ),
  );
}

/** The holding line on or off (stage 1b). Anything but `true` is off — never a guess at «on». */
export async function agentHoldingAction(on: boolean): Promise<AgentActionResult> {
  return tuned(({ actor, ctx }) => setHoldingOn(actor, on === true, ctx));
}

/** «Savollar kimga boradi» (stage 3a) — the mode, the cap and the clocks in one save. */
export async function agentAskSettingsAction(values: {
  routing: string;
  openCap: string;
  complaintRemind: string;
  takeoverAsk: boolean;
  sellerPriceDays: string;
}): Promise<AgentActionResult> {
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return run(async ({ actor, ctx }) => {
    try {
      await setAskSettings(
      actor,
      {
        routing: text(values?.routing),
        openCap: text(values?.openCap),
        complaintRemind: text(values?.complaintRemind),
        takeoverAsk: values?.takeoverAsk === true,
        sellerPriceDays: text(values?.sellerPriceDays),
      },
      ctx,
      );
    } catch (err) {
      if (!(err instanceof SignalSettingError)) throw err;
      if (err.topics.length === 0) return { ok: false, error: err.code };
      // The refusal names the topics, so he knows which people to look at without counting the blocks below.
      const t = await getTranslations('agentAi');
      return { ok: false, error: err.code, name: err.topics.map((x) => t(AGENT_TOPICS[x].label as 'topic.supervisor')).join(', ') };
    }
  });
}

/** «Sinov kartasi» — one harmless card to one chosen person (`test-card.ts` asks who may send it and to whom). */
export async function agentTestCardAction(topic: string, userId: string): Promise<AgentActionResult> {
  return run(async ({ actor, ctx }) => {
    try {
      const sent = await sendTestCard(actor, typeof topic === 'string' ? topic : '', typeof userId === 'string' ? userId : '', ctx);
      return { ok: true, name: sent.name };
    } catch (err) {
      if (err instanceof TestCardError) return { ok: false, error: err.code };
      throw err;
    }
  });
}

/** The file-reading switch and its daily limits (stage 2a) — every field's type is the browser's word, so each is checked. */
export async function agentReadSettingsAction(input: { on: boolean; voice: boolean; minutes: string; day: string; heavy: string; chat: string; tier: string }): Promise<AgentActionResult> {
  const text = (raw: unknown) => (typeof raw === 'string' ? raw : '');
  return tuned(({ actor, ctx }) =>
    setReadSettings(
      actor,
      { on: input?.on === true, voice: input?.voice === true, minutes: text(input?.minutes), day: text(input?.day), heavy: text(input?.heavy), chat: text(input?.chat), tier: text(input?.tier) },
      ctx,
    ),
  );
}

/** «✅ Shikoyat yopildi» on the page — the bot's `cx` (complaint-case). */
export async function agentComplaintCloseAction(caseId: string): Promise<AgentActionResult> {
  if (typeof caseId !== 'string' || !isUuidShaped(caseId)) return { ok: false, error: 'not_found' };
  return run(async ({ actor }) => {
    const r = await closeComplaint(actor.id, caseId, new Date());
    if (r.ok) return;
    return { ok: false, error: r.code === 'closed' ? 'case_over' : r.code === 'not_allowed' ? 'complaint_not_allowed' : r.code };
  });
}

/** «✅ Tekshirdim» on the page — the bot's `ak`: a person the signal was sent to, and nobody else. */
export async function agentSignalAckAction(signalId: string): Promise<AgentActionResult> {
  if (typeof signalId !== 'string' || !isUuidShaped(signalId)) return { ok: false, error: 'not_found' };
  return run(async ({ actor }) => {
    const r = await ackSignal(actor.id, signalId);
    if (r === 'not_yours') return { ok: false, error: 'signal_not_yours' };
    if (r === 'not_ready') return { ok: false, error: 'not_ready' };
  });
}

/** 👍 / 👎 on a sampled reply — 👎 is the card's own 👎 too (the service). */
export async function agentSampleMarkAction(day: string, draftId: string, mark: 'good' | 'bad'): Promise<AgentActionResult> {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(day) || typeof draftId !== 'string' || !isUuidShaped(draftId) || (mark !== 'good' && mark !== 'bad')) {
    return { ok: false, error: 'sample_not_found' };
  }
  return run(async ({ actor }) => {
    const r = await markSample(actor, { day, draftId, mark });
    if (!r.ok) return { ok: false, error: r.code === 'not_ready' ? 'not_ready' : `sample_${r.code}` };
    // A 👎 that disarmed the layer changes the auto panel too.
    if (r.disarmed) revalidatePath('/suhbatlar', 'layout');
  });
}

/** «AI mijozlari kimniki» — its own page beside the AI page, so both are redrawn. */
export async function agentOwnershipAction(values: { ownership: string; bigCustomerM3: string; pay: string }): Promise<AgentActionResult> {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return run(async ({ actor, ctx }) => {
    try {
      await setAgentOwnership(actor, { ownership: text(values?.ownership), bigCustomerM3: text(values?.bigCustomerM3), pay: text(values?.pay) }, ctx);
    } catch (err) {
      if (err instanceof SignalSettingError) return { ok: false, error: err.code };
      throw err;
    }
    revalidatePath(`${AGENT_PAGE}/egalik`);
  });
}

/** «Mijozga kod ochish» — the day's limit, the watch, the quiet code and the expected arrival in one save (stage 5). */
export async function agentCodeRulesAction(values: {
  perDay: string;
  watchDays: string;
  idleDays: string;
  expectedArrival: boolean;
}): Promise<AgentActionResult> {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return tuned(({ actor, ctx }) =>
    setCodeRules(
      actor,
      {
        perDay: text(values?.perDay),
        watchDays: text(values?.watchDays),
        idleDays: text(values?.idleDays),
        expectedArrival: values?.expectedArrival === true,
      },
      ctx,
    ),
  );
}

/** «Kuzatuvni bugundan qayta boshlash» (stage 5). */
export async function agentCodeWatchAction(): Promise<AgentActionResult> {
  return tuned(({ actor, ctx }) => restartCodeWatch(actor, ctx));
}
