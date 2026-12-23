import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { actingExtension, unsafeByContent, unsafeByName, unsafeFile } from '@/modules/platform/files/unsafe';

/**
 * The owner's rule (2026-12-22, «exe filelarni ochmasin»): a program, an archive or a macro workbook is never opened —
 * under any name, and whatever type its sender declared. Each case is a file as a customer's phone would send it.
 */
const bytes = (...b: number[]) => Uint8Array.from([...b, ...Array<number>(200).fill(0)]);
const EXE = bytes(0x4d, 0x5a, 0x90, 0x00);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n');
const text = (s: string) => Buffer.from(s, 'utf8');

describe('by the name, before a byte is loaded', () => {
  it.each([
    ['setup.exe', 'application/octet-stream', 'program'],
    ['SETUP.EXE', 'application/pdf', 'program'],
    ['invoys.pdf.exe', 'application/pdf', 'program'],
    ['invoys.pdf.exe ', 'application/pdf', 'program'],
    ['invoys.exe.', 'application/pdf', 'program'],
    // Drawn «invoysexe.pdf» by a right-to-left override: the system runs an .exe.
    ['invoys\u202Efdp.exe', 'application/pdf', 'program'],
    ['invoys.ｅｘｅ', 'application/pdf', 'program'],
    ['kurtka.scr', 'image/jpeg', 'program'],
    ['hujjat.js', 'text/plain', 'program'],
    ['ilova.apk', 'application/vnd.android.package-archive', 'program'],
    ['rasm.jpg', 'application/x-msdownload', 'program'],
    ['yorliq.lnk', '', 'program'],
    ['hujjatlar.zip', 'application/zip', 'archive'],
    ['hujjatlar.rar', 'application/octet-stream', 'archive'],
    ['hujjatlar.7z', 'application/x-7z-compressed', 'archive'],
    ['packing.xlsm', 'application/vnd.ms-excel.sheet.macroenabled.12', 'macro'],
    ['packing.xlsx', 'application/vnd.ms-excel.sheet.macroEnabled.12', 'macro'],
  ])('%s (%s) → %s', (name, type, reason) => {
    expect(unsafeByName(name, type)).toBe(reason);
  });

  it.each([
    ['invoys.pdf', 'application/pdf'],
    ['Packing list 0511.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['old.xls', 'application/vnd.ms-excel'],
    ['photo_123.jpg', 'image/jpeg'],
    ['goods.csv', 'text/csv'],
    ['voice_9.oga', 'audio/ogg'],
    // A company called «Exe.Group» and a model number with dots are names, not extensions.
    ['exe.group invoice.pdf', 'application/pdf'],
    ['hujjat', 'application/pdf'],
  ])('%s is read as before', (name, type) => {
    expect(unsafeByName(name, type)).toBeNull();
  });

  it('reads the extension the system would act on', () => {
    expect(actingExtension('a\u200B.p\u200Bdf')).toBe('pdf');
    expect(actingExtension('noext')).toBe('');
  });
});

describe('by the bytes, whatever the name says', () => {
  it('a program renamed to a document is a program', () => {
    for (const fileName of ['invoys.pdf', 'packing.xlsx', 'rasm.jpg', 'list.csv']) {
      expect(unsafeFile({ fileName, contentType: 'application/pdf', body: EXE })).toBe('program');
    }
    expect(unsafeByContent(bytes(0x7f, 0x45, 0x4c, 0x46))).toBe('program');
    expect(unsafeByContent(bytes(0xcf, 0xfa, 0xed, 0xfe))).toBe('program');
    expect(unsafeByContent(text('#!/bin/sh\nrm -rf /\n'))).toBe('program');
    expect(unsafeByContent(bytes(0x4c, 0, 0, 0, 0x01, 0x14, 0x02, 0))).toBe('program');
  });

  it('a program with a PDF header behind it is a program', () => {
    expect(unsafeByContent(Buffer.concat([Buffer.from(EXE), PDF]))).toBe('program');
  });

  it('an archive, and a zip that is no Office file, are not opened', () => {
    expect(unsafeByContent(bytes(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07))).toBe('archive');
    expect(unsafeByContent(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), text('kurtka.exe')]))).toBe('archive');
    expect(unsafeByContent(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), text('AndroidManifest.xml')]))).toBe('program');
  });

  it('a workbook with a macro project is not opened, one without is', () => {
    const macro = readFileSync('tests/fixtures/invoice-macro.xlsm');
    const plain = readFileSync('tests/fixtures/customs-import-sample.xlsx');
    const old = readFileSync('tests/fixtures/invoice-97.xls');
    expect(unsafeByName('invoice-macro.xlsm', '')).toBe('macro');
    // Renamed .xlsx: the macro project inside says it — or, a fixture with none, nothing does.
    expect(unsafeFile({ fileName: 'invoice.xlsx', contentType: '', body: Buffer.concat([macro, text('xl/vbaProject.bin')]) })).toBe('macro');
    expect(unsafeByContent(plain)).toBeNull();
    expect(unsafeByContent(old)).toBeNull();
    expect(unsafeByContent(Buffer.concat([old, Buffer.from('_VBA_PROJECT', 'utf16le')]))).toBe('macro');
  });

  it('a text list that begins like a program, and an ordinary paper, are read', () => {
    expect(unsafeByContent(text('MZ-01,Kurtka,120,450\n'.repeat(20)))).toBeNull();
    expect(unsafeByContent(text('PKG NO.,Goods,QTY\n1,Kurtka,120\n'))).toBeNull();
    expect(unsafeByContent(PDF)).toBeNull();
    expect(unsafeByContent(bytes(0xff, 0xd8, 0xff))).toBeNull();
  });
});
