/**
 * Files the machine never opens (the owner, 2026-12-22: «exe filelarni ochmasin»): a program under any name, an
 * archive (what is inside it is unknown until it is unpacked, and nothing here unpacks one), and a workbook that
 * carries macros. Judged twice, and either one is enough: by the NAME before a byte is fetched, and by the CONTENT
 * once there are bytes — «invoys.pdf» that is a Windows program is a program.
 *
 * Nothing in this system ever RUNS a customer's file; this is the wall in front of parsing one and of handing one to
 * a model. Pure, and imports nothing.
 */

export type UnsafeReason = 'program' | 'archive' | 'macro';

/** Extensions an operating system runs, installs or follows — Windows, macOS, Linux, Android, and script hosts. */
const PROGRAM_EXT = new Set([
  'exe', 'msi', 'msix', 'msp', 'mst', 'com', 'scr', 'pif', 'cpl', 'dll', 'sys', 'drv', 'ocx', 'bat', 'cmd', 'ps1', 'psm1', 'vb', 'vbs',
  'vbe', 'js', 'jse', 'mjs', 'ws', 'wsf', 'wsh', 'wsc', 'sct', 'hta', 'reg', 'inf', 'lnk', 'url', 'scf', 'chm', 'hlp', 'msc', 'gadget',
  'application', 'appref-ms', 'appx', 'appxbundle', 'jar', 'jnlp', 'class', 'apk', 'xapk', 'apks', 'aab', 'ipa', 'dex', 'app', 'dmg',
  'pkg', 'command', 'workflow', 'scpt', 'sh', 'bash', 'zsh', 'csh', 'ksh', 'run', 'bin', 'elf', 'so', 'dylib', 'deb', 'rpm', 'appimage',
  'desktop', 'py', 'pyc', 'pyw', 'pl', 'rb', 'php', 'ade', 'adp', 'mde', 'xll', 'xla', 'xlam', 'wll', 'library-ms', 'search-ms', 'settingcontent-ms',
]);
const ARCHIVE_EXT = new Set([
  'zip', 'zipx', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'tbz2', 'xz', 'txz', 'zst', 'lz', 'lzma', 'cab', 'arj', 'ace', 'lzh', 'iso', 'img', 'vhd', 'vhdx',
]);
const MACRO_EXT = new Set(['xlsm', 'xltm', 'docm', 'dotm', 'pptm', 'potm', 'ppsm', 'sldm']);

/**
 * The extension a system would act on. Invisible and direction-changing characters go first — «invoys\u202Efdp.exe» is
 * drawn «invoysexe.pdf» and is an .exe — and so do trailing dots and spaces, which Windows drops.
 */
export function actingExtension(fileName: string): string {
  const name = fileName
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/[\s.]+$/u, '')
    .toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).trim();
}

const PROGRAM_TYPES =
  /^application\/(?:x-(?:ms)?download|x-msdos-program|x-msi|x-ms-installer|x-ms-shortcut|x-executable|x-elf|x-mach-binary|x-sh|x-shellscript|x-bat|x-dosexec|java-archive|x-java-archive|vnd\.android\.package-archive|vnd\.microsoft\.portable-executable|x-apple-diskimage|hta|javascript|x-javascript)$|^text\/(?:javascript|x-sh|x-python|vbscript)$/u;
const ARCHIVE_TYPES =
  /^application\/(?:zip|x-zip|x-zip-compressed|x-rar|x-rar-compressed|vnd\.rar|x-7z-compressed|x-tar|gzip|x-gzip|x-bzip2?|x-xz|zstd|vnd\.ms-cab-compressed|x-iso9660-image)$/u;

/** By the name and the declared type alone — asked before the file is downloaded or loaded. */
export function unsafeByName(fileName: string, contentType: string): UnsafeReason | null {
  const ext = actingExtension(fileName);
  const type = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  if (PROGRAM_EXT.has(ext) || PROGRAM_TYPES.test(type)) return 'program';
  if (ARCHIVE_EXT.has(ext) || ARCHIVE_TYPES.test(type)) return 'archive';
  if (MACRO_EXT.has(ext) || /\.macroenabled\.12$/u.test(type)) return 'macro';
  return null;
}

const startsWith = (b: Uint8Array, ...sig: number[]): boolean => b.length >= sig.length && sig.every((v, i) => b[i] === v);

/** ASCII `text` anywhere in the bytes, each character followed by `gap` zero bytes (1 = UTF-16LE). */
function holds(body: Uint8Array, text: string, gap: 0 | 1): boolean {
  const buf = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return buf.includes(Buffer.from(text, gap === 1 ? 'utf16le' : 'latin1'));
}

/**
 * By the bytes. A program's own first bytes — Windows (MZ and a zero in its header: a text list that begins «MZ-01,…»
 * holds none), Linux, macOS, Java, Android, a shortcut, a script's «#!» — an archive's, and a workbook with a macro
 * project inside: an .xlsx's `vbaProject.bin` (a zip writes its entry names plainly), an .xls's `_VBA_PROJECT` stream.
 */
export function unsafeByContent(body: Uint8Array): UnsafeReason | null {
  if (startsWith(body, 0x4d, 0x5a) && body.subarray(0, 128).includes(0)) return 'program';
  if (startsWith(body, 0x7f, 0x45, 0x4c, 0x46)) return 'program';
  if (startsWith(body, 0xfe, 0xed, 0xfa, 0xce) || startsWith(body, 0xfe, 0xed, 0xfa, 0xcf)) return 'program';
  if (startsWith(body, 0xce, 0xfa, 0xed, 0xfe) || startsWith(body, 0xcf, 0xfa, 0xed, 0xfe)) return 'program';
  if (startsWith(body, 0xca, 0xfe, 0xba, 0xbe) || startsWith(body, 0x64, 0x65, 0x78, 0x0a)) return 'program';
  if (startsWith(body, 0x4c, 0x00, 0x00, 0x00, 0x01, 0x14, 0x02, 0x00)) return 'program';
  if (startsWith(body, 0x23, 0x21)) return 'program';
  if (startsWith(body, 0x52, 0x61, 0x72, 0x21, 0x1a, 0x07)) return 'archive';
  if (startsWith(body, 0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) return 'archive';
  if (startsWith(body, 0x1f, 0x8b) || startsWith(body, 0x4d, 0x53, 0x43, 0x46)) return 'archive';
  if (startsWith(body, 0x50, 0x4b, 0x03, 0x04)) {
    if (holds(body, 'vbaProject.bin', 0)) return 'macro';
    // An APK or a JAR is a zip too: only an Office package goes on, and that is what `[Content_Types].xml` says.
    if (!holds(body, '[Content_Types].xml', 0)) return holds(body, 'AndroidManifest.xml', 0) || holds(body, 'META-INF/', 0) ? 'program' : 'archive';
  }
  if (startsWith(body, 0xd0, 0xcf, 0x11, 0xe0) && holds(body, '_VBA_PROJECT', 1)) return 'macro';
  return null;
}

/** Both walls at once, for a file whose bytes are here. */
export function unsafeFile(file: { fileName: string; contentType: string; body: Uint8Array }): UnsafeReason | null {
  return unsafeByName(file.fileName, file.contentType) ?? unsafeByContent(file.body);
}
