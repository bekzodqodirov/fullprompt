import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { zipComplete } from '@/modules/wms/customs/zip-complete';

const whole = readFileSync('tests/fixtures/customs-import-sample.xlsx');

describe('an xlsx that lost its end', () => {
  it('passes a whole file, a trailing comment included', () => {
    expect(zipComplete(whole)).toBe(true);
    const commented = Buffer.concat([whole, Buffer.from('izoh')]);
    expect(zipComplete(commented)).toBe(true);
  });

  it.each([0.5, 0.9, 0.99])('refuses one cut at %s of its length', (share) => {
    expect(zipComplete(whole.subarray(0, Math.floor(whole.length * share)))).toBe(false);
  });

  it('refuses one cut inside the end record itself, and an empty one', () => {
    expect(zipComplete(whole.subarray(0, whole.length - 6))).toBe(false);
    expect(zipComplete(Buffer.alloc(0))).toBe(false);
  });

  it('refuses a cut file that merely holds the end mark somewhere', () => {
    // The whole file's own end record behind a cut body: its list of
    // contents is said to lie further than the file goes.
    const end = whole.subarray(whole.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')));
    expect(zipComplete(Buffer.concat([whole.subarray(0, 4000), end]))).toBe(false);
  });
});
