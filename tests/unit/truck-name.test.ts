import { describe, expect, it } from 'vitest';
import { foldPlate, plateText, truckName, truckNameParts } from '@/modules/platform/text/truck-name';

/**
 * The owner, 2026-12-10: «partiya nomi yonida mashina nomi ham korinsin …
 * excelda ham mashina nomerlari korinsin zavod reyslarida ham hudda shunday».
 * One printed form for a truck's name and its plate — every literal below is
 * the form a person reads, typed out, never computed through the function
 * under test (#1115).
 */
describe('truckName — the code with its plate beside it', () => {
  it('prints «code [plate]»', () => {
    expect(truckName('TAS-012', '01A123BC')).toBe('TAS-012 [01A123BC]');
    expect(truckName('ZR-00012', '02B456CC')).toBe('ZR-00012 [02B456CC]');
  });

  it('a plate nobody typed is left out — never a dash, never «[]»', () => {
    expect(truckName('TAS-012', null)).toBe('TAS-012');
    expect(truckName('TAS-012', undefined)).toBe('TAS-012');
    expect(truckName('TAS-012', '')).toBe('TAS-012');
    expect(truckName('TAS-012', '   ')).toBe('TAS-012');
    expect(truckName('TAS-012', ' - ')).toBe('TAS-012');
  });

  it('the plate as typed: trimmed, inner spaces collapsed, case untouched', () => {
    expect(truckName('TAS-012', '  01 A  123 bc ')).toBe('TAS-012 [01 A 123 bc]');
    expect(plateText('\t01A\n123BC ')).toBe('01A 123BC');
  });

  it('a Chinese plate keeps its province and its own «·»', () => {
    expect(truckName('YW-013', '新A·12345')).toBe('YW-013 [新A·12345]');
  });

  it('a truck NAMED by its plate does not print it twice — compared after a fold, by equality', () => {
    // A truck renamed on the road to its plate (rename.codeHintRoad).
    expect(truckName('01A123BC', '01A123BC')).toBe('01A123BC');
    expect(truckName('01A123BC', '01 a 123 bc')).toBe('01A123BC');
    // Typed on a Russian layout: «01А123ВС» is pixel-identical to the Latin name.
    expect(truckName('01A123BC', '01А123ВС')).toBe('01A123BC');
    // A cancelled truck's released name keeps its plate-name (C3).
    expect(truckName('01A123BC (bekor)', '01A123BC')).toBe('01A123BC (bekor)');
    expect(truckName('01A123BC (bekor 2)', '01 A 123 BC')).toBe('01A123BC (bekor 2)');
  });

  it('a plate that merely OCCURS in the code is a real plate and is printed', () => {
    expect(truckName('YW-777', '777')).toBe('YW-777 [777]');
    expect(truckName('KA-1', 'A1')).toBe('KA-1 [A1]');
    expect(truckName('YW-010 (bekor)', '01A123BC')).toBe('YW-010 (bekor) [01A123BC]');
  });

  it('the parts a screen draws obey the same omission', () => {
    expect(truckNameParts('TAS-012', '01A123BC')).toEqual({ code: 'TAS-012', plate: '01A123BC' });
    expect(truckNameParts('01A123BC', '01A123BC')).toEqual({ code: '01A123BC', plate: null });
    expect(truckNameParts('TAS-012', null)).toEqual({ code: 'TAS-012', plate: null });
  });
});

describe('foldPlate — what two spellings of one plate share', () => {
  it('drops spaces and punctuation in any script, upper-cases, makes the Cyrillic look-alikes Latin', () => {
    expect(foldPlate('01 a 123-bc')).toBe('01A123BC');
    expect(foldPlate('01А123ВС')).toBe('01A123BC');
    expect(foldPlate('新A·12345')).toBe('新A12345');
    // Full-width digits off a Chinese keyboard.
    expect(foldPlate('０１A１２３BC')).toBe('01A123BC');
  });
});
