import { describe, expect, it } from 'vitest';
import { optionsQuestionText, optionsSystem, readOptions } from '@/modules/wms/tnved/options';

/** «🤖 Arzonroq kod bormi?» — what the model is asked and what of its answer is used. */
const option = (code: string) => ({ code, name: 'x', why: 'y', certainty: 'sure' as const });
const answer = (codes: string[]) => ({ current_fits: 'yes' as const, current_note: ' ok ', question: ' ', options: codes.map(option) });

describe('the codes offered for a good', () => {
  it('are whole codes, each once, never the one the row has, and at most five', () => {
    const got = readOptions(
      answer(['6403120000', '6404 11 000 0', '6404110000', '6405', '6405100000', '6405200000', '6405900000', '6401100000', '6402120000']),
      '6403120000',
    );
    expect(got.options.map((o) => o.code)).toEqual(['6404110000', '6405100000', '6405200000', '6405900000', '6401100000']);
    expect(got).toMatchObject({ currentFits: 'yes', currentNote: 'ok', question: '' });
    expect(readOptions(answer([]), '').currentFits).toBe('none');
  });

  it('the model is told the good and never the money', () => {
    const text = optionsQuestionText({ name: 'Кеды\nдетские', code: '', unit: 'пара', quantity: 200, netto: 100, answer: 'верх из ткани' });
    expect(text).toBe(
      'Товар: Кеды детские\nКод сейчас: не указан\nКоличество: 200 пара\nНетто: 100 кг\nОдна единица весит: 0.5 кг\nОтвет сотрудника на твой вопрос: верх из ткани',
    );
    const system = optionsSystem('uz');
    expect(system).toContain('не предлагай никогда');
    expect(system).toContain('узбекском');
    expect(text + system).not.toMatch(/\$|%/);
  });
});
