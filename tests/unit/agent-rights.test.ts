import { describe, expect, it } from 'vitest';
import { AUTO_SEND_CATEGORIES } from '@/modules/wms/agent/auto-categories';
import { ACT_POSITIONS, ACTS, type ActPosition } from '@/modules/wms/agent/acts';
import {
  asksFirst,
  inForce,
  LOCKED_RIGHTS,
  RIGHT_KEYS,
  RIGHTS,
  rightsOf,
  rightUsesOf,
  siblingsOf,
  type OpenRight,
  type RightFacts,
  type RightKey,
} from '@/modules/wms/agent/right-list';

/** «Huquqlar» (stage 3b): what a reply performs, and which position is in force. */
const nothing = (): RightFacts => ({ actionTypes: [], tools: [], ledger: [], systemAck: false, honestLine: false, chinaAddress: false });
const stored = (rows: Partial<Record<RightKey, ActPosition>>) => new Map(Object.entries(rows) as [RightKey, ActPosition][]);

describe('what a reply performs', () => {
  it('a reply that does nothing else is ordinary talk, and only that one is', () => {
    expect(rightsOf(nothing())).toEqual(['talk']);
    expect(rightsOf({ ...nothing(), honestLine: true })).toEqual(['say_ai']);
  });

  it.each<[RightKey, Partial<RightFacts>]>([
    ['say_ai', { honestLine: true }],
    ['media_line', { systemAck: true }],
    ['quote_fact', { tools: [{ name: 'kb_search', ok: true }] }],
    ['tell_status', { tools: [{ name: 'cargo_status', ok: true }] }],
    ['tell_china_address', { chinaAddress: true }],
    ['tell_table_price', { tools: [{ name: 'yolkira_estimate', ok: true, estimate: true }] }],
    ['tell_avia_price', { ledger: [{ origin: 'tool', tool: 'avia_estimate' }] }],
    ['tell_calc_price', { tools: [{ name: 'calc_price', ok: true }] }],
    ['submit_calc', { actionTypes: ['calc_submit'] }],
  ])('%s', (key, facts) => {
    expect(rightsOf({ ...nothing(), ...facts })).toEqual([key]);
  });

  it('every action is named when a reply performs several', () => {
    const all = rightsOf({
      ...nothing(),
      chinaAddress: true,
      tools: [
        { name: 'kb_search', ok: true },
        { name: 'yolkira_estimate', ok: true, estimate: true },
      ],
    });
    expect(all.sort()).toEqual(['quote_fact', 'tell_china_address', 'tell_table_price']);
  });

  it('an estimate that refused told no price', () => {
    expect(rightsOf({ ...nothing(), tools: [{ name: 'yolkira_estimate', ok: true, estimate: false }] })).toEqual(['talk']);
  });

  it('a tool that failed performed nothing', () => {
    expect(rightsOf({ ...nothing(), tools: [{ name: 'cargo_status', ok: false }] })).toEqual(['talk']);
  });
});

describe('the position in force', () => {
  it('with no row stored nothing is asked — today’s behaviour, whatever the reply performs', () => {
    const everything: RightFacts = {
      actionTypes: ['calc_submit'],
      tools: ['kb_search', 'cargo_status', 'calc_price', 'own_balance'].map((name) => ({ name, ok: true })).concat([{ name: 'concede', ok: true, estimate: true } as never]),
      ledger: [
        { origin: 'tool', tool: 'yolkira_estimate' },
        { origin: 'tool', tool: 'avia_estimate' },
      ],
      systemAck: true,
      honestLine: true,
      chinaAddress: true,
    };
    const uses = rightUsesOf(everything, new Map());
    expect(uses).toHaveLength(RIGHT_KEYS.length - 1); // all but talk
    // Stage 6's two were a person's before the list (the gate refused every balance; there was no discount): they ask.
    expect(uses.filter((u) => asksFirst(u.position)).map((u) => u.action).sort()).toEqual(['give_discount', 'tell_balance']);
    expect(rightUsesOf(nothing(), new Map())).toEqual([{ action: 'talk', position: 'ozi' }]);
  });

  it('a row beats the default', () => {
    expect(rightUsesOf(nothing(), stored({ talk: 'sorab' }))).toEqual([{ action: 'talk', position: 'sorab' }]);
  });

  it('a price whose box is off is asked, whatever the row says', () => {
    expect(inForce('tell_table_price', stored({ tell_table_price: 'ozi' }), ['faq'])).toEqual({ position: 'sorab', chosen: true, tickOff: true });
    expect(inForce('tell_table_price', stored({ tell_table_price: 'nazoratda' }), ['price']).position).toBe('nazoratda');
    expect(inForce('talk', new Map(), [])).toEqual({ position: 'ozi', chosen: false, tickOff: false });
  });

  it('the truck price and the flight price share one box', () => {
    expect(siblingsOf('tell_table_price')).toEqual(['tell_avia_price']);
    expect(siblingsOf('talk')).toEqual([]);
  });
});

describe('the list itself', () => {
  it('a default is one of the positions offered, a tick is a real box, and no key is listed twice', () => {
    for (const k of RIGHT_KEYS) {
      const r = RIGHTS[k] as OpenRight;
      expect(r.positions).toContain(r.default);
      if (r.tick) expect(AUTO_SEND_CATEGORIES).toContain(r.tick);
    }
    for (const l of Object.values(LOCKED_RIGHTS)) expect(ACT_POSITIONS).toContain(l.position);
    const open = Object.keys(ACTS).filter((k) => !(ACTS as Record<string, { fixed?: boolean }>)[k]!.fixed);
    const names = [...RIGHT_KEYS, ...Object.keys(LOCKED_RIGHTS), ...open];
    expect(new Set(names).size).toBe(names.length);
  });
});
