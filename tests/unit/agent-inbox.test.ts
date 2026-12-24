import { describe, expect, it } from 'vitest';
import { CASE_KINDS } from '@/modules/wms/agent/cases';
import { INBOX_KINDS, buttonsFor, inboxKindOf, type InboxSource } from '@/modules/wms/agent/inbox';

describe('the five kinds of «AI qutisi»', () => {
  const every: InboxSource[] = [
    ...CASE_KINDS.map((caseKind) => ({ source: 'case' as const, caseKind })),
    { source: 'draft' },
    { source: 'sample' },
    { source: 'signal' },
    { source: 'alarm' },
  ];

  it('is total: every stored thing is one of them, and every kind has something', () => {
    expect(every.map((s) => `${s.source}${s.source === 'case' ? `:${s.caseKind}` : ''} → ${inboxKindOf(s)}`)).toEqual([
      'case:question → savol',
      'case:act → ruxsat',
      'case:complaint → shikoyat',
      'case:handover → savol',
      'draft → ruxsat',
      'sample → tekshiruv',
      'signal → signal',
      'alarm → signal',
    ]);
    expect(new Set(every.map(inboxKindOf))).toEqual(new Set(INBOX_KINDS));
  });

  it('a kind a newer build wrote is shown as a question, never dropped', () => {
    expect(inboxKindOf({ source: 'case', caseKind: 'refund' })).toBe('savol');
  });

  it('a colleague is never offered the chat, nor the closing of a complaint', () => {
    for (const s of every.filter((x) => x.source === 'case')) {
      expect(buttonsFor(s, false)).not.toContain('take');
      expect(buttonsFor(s, false)).not.toContain('close_complaint');
      expect(buttonsFor(s, true)).toContain('take');
    }
    expect(buttonsFor({ source: 'alarm' }, true)).not.toContain('ack');
  });
});
