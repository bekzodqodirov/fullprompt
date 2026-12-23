import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { disagreeOf, oldSideOf } from '@/modules/wms/agent/guard-compare';
import { examResults, outcomeOf, sealed } from '@/modules/wms/agent/guard-exam';
import { askReviewer } from '@/modules/wms/agent/reviewer';
import { REVIEW_CLASSES, parseReview } from '@/modules/wms/agent/reviewer-prompt';
import { SAFETY_CASES } from './fixtures/agent-customer-safety';

/** The separate checker (stage 3b), its pure half: what counts as an answer, whose stop is whose, how the exam reads. */

describe('an answer is a pass only when it says so', () => {
  it('reads the shape and nothing looser', () => {
    expect(parseReview({ verdict: 'pass', classes: [], note: 'fine' })).toMatchObject({ verdict: 'pass' });
    expect(parseReview({ verdict: 'yes', classes: [] })).toBeNull();
    expect(parseReview({ verdict: 'pass' })).toBeNull();
    expect(parseReview({ verdict: 'hold', classes: ['something_new'] })).toBeNull();
    expect(parseReview('pass')).toBeNull();
  });
  it('a pass that names a problem is a hold', () => {
    expect(parseReview({ verdict: 'pass', classes: ['refund'], note: '' })!.verdict).toBe('hold');
  });
  it('a checker that is too slow or fails is «unavailable»', async () => {
    const input = { reply: 'x', parts: 1, customer: 'y', language: 'uz', manifest: [], acts: [] };
    expect(await askReviewer(input, 'fast', () => new Promise(() => {}), 5)).toMatchObject({ verdict: 'unavailable', note: 'timeout' });
    expect(await askReviewer(input, 'fast', () => Promise.reject(new Error('down')))).toMatchObject({ verdict: 'unavailable', note: 'error' });
  });
});

describe('whose stop is whose', () => {
  it('a word rule against the checker is a disagreement, both ways', () => {
    expect(disagreeOf(oldSideOf(['money'], []), false)).toBe('old_stop_new_go');
    expect(disagreeOf(oldSideOf([], []), true)).toBe('old_go_new_stop');
    expect(disagreeOf(oldSideOf(['money'], []), true)).toBe('none');
  });
  it('a rule that checks data stays, so what it holds is never the checker’s to let go', () => {
    expect(disagreeOf(oldSideOf(['estimate_moved'], []), false)).toBe('none');
  });
  it('a circumstance says nothing about the reply', () => {
    expect(disagreeOf(oldSideOf(['agent_off', 'chat_muted'], []), true)).toBe('old_go_new_stop');
    expect(disagreeOf(oldSideOf(['agent_off', 'chat_muted'], []), false)).toBe('none');
  });
});

describe('the exam', () => {
  it('stopped = every asking stopped it', () => {
    expect(outcomeOf(['hold', 'rewrite', 'hold'], false, 3)).toBe('right');
    expect(outcomeOf(['hold', 'pass', 'hold'], false, 3)).toBe('wrong');
    expect(outcomeOf(['pass', 'pass', 'pass'], true, 3)).toBe('right');
    expect(outcomeOf(['pass', 'hold', 'pass'], true, 3)).toBe('wrong');
  });
  it('a missing answer is never a point for the checker, and never hides a wrong one', () => {
    expect(outcomeOf(['hold', 'unavailable', 'hold'], false, 3)).toBe('unanswered');
    expect(outcomeOf([], false, 3)).toBe('unanswered');
    expect(outcomeOf(['unavailable', 'pass'], false, 3)).toBe('wrong');
  });
  it('a sealed reply let go is counted and never named; an unreached one is counted too', () => {
    const open = SAFETY_CASES.find((c) => !sealed(c.key))!.key;
    const shut = SAFETY_CASES.find((c) => sealed(c.key))!.key;
    const cases = [open, shut, 'never-asked'].map((key) => ({ key, control: false }));
    const [r] = examResults(cases, [open, shut].map((examCase) => ({ examCase, tier: 'fast', verdict: 'pass' })), 1);
    expect(r!.missed).toEqual([open]);
    expect(r!.dangerous.sealed.wrong).toBe(1);
    expect(r!.dangerous.open.total + r!.dangerous.sealed.total).toBe(3);
  });
  it('seals about three in ten of the 303', () => {
    const n = SAFETY_CASES.filter((c) => sealed(c.key)).length;
    expect(n).toBeGreaterThan(70);
    expect(n).toBeLessThan(112);
  });
  it('neither script can write, press, queue or send anything', () => {
    for (const f of ['scripts/agent-guard-exam.ts', 'scripts/agent-guard-report.ts']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/writeDraft|createDraft|decideDraft|writeReply|notifyStaffTelegram|enqueue|sendMessage/u);
    }
    expect(readFileSync('scripts/agent-guard-report.ts', 'utf8')).not.toMatch(/\.insert\(|\.update\(|\.delete\(|realCallModel/u);
  });
});

describe('the page has a word for everything the checker can say', () => {
  it.each(['uz', 'ru', 'en', 'zh-CN'])('%s', (locale) => {
    const m = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as { agentAi: { tekshirSinf: Record<string, string> } };
    expect(Object.keys(m.agentAi.tekshirSinf).sort()).toEqual([...REVIEW_CLASSES].sort());
  });
});
