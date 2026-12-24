import { describe, expect, it } from 'vitest';
import { onlyStopWords, stopWordsIn } from '@/modules/wms/agent/stop-words';

/** The phrases themselves are corpus rows (`contact_stop`); here is what the reader does with a whole burst. */
describe('stage 8 P1 — «yozmang» in a burst', () => {
  it('names the line that says it, clipped to what the table keeps', () => {
    expect(stopWordsIn(['Salom', 'Menga boshqa yozmang'])).toBe('Menga boshqa yozmang');
    expect(stopWordsIn(['Salom', 'narx qancha?'])).toBeNull();
    const long = `Menga yozmang. ${'🤲 a'.repeat(200)}`;
    expect([...stopWordsIn([long])!]).toHaveLength(200);
  });

  it.each([
    [['Menga yozmang'], true],
    [['Менга реклама ёзманг'], true],
    [['Menga reklama yozmang, mebel olib kelasizmi?'], false],
    [['Iltimos, menga boshqa yozmang. Rahmat!'], true],
    [['Kerak emas, yozmang'], true],
    [['Спасибо, не надо мне писать'], true],
    [['别再发了，谢谢'], true],
    [['STOP'], true],
    // A question stands beside it: the model answers the question, the stop is remembered all the same.
    [['Menga yozmang, avval yukim qayerda ayting'], false],
    [['Narxi qancha?', 'Menga yozmang'], false],
    [['Больше не пишите, верните деньги'], false],
    [['Salom'], false],
  ])('only the stop: %j → %s', (burst, only) => {
    expect(onlyStopWords(burst as string[])).toBe(only);
  });
});
