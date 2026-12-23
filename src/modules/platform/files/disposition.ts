/**
 * A file route's `Content-Disposition` as a download, keeping the file name it
 * carries — the plain and the RFC 5987 (Cyrillic, Chinese) one alike.
 */
export function asDownload(header: string | null): string {
  if (!header) return 'attachment';
  const params = header.indexOf(';');
  return params < 0 ? 'attachment' : `attachment${header.slice(params)}`;
}

/** What Windows, a phone or the header itself refuses in a file name. */
const REFUSED = /[\\/:*?"<>|\p{Cc}]/gu;

/**
 * A document's file name from what it is about: «TAS-012 01A123BC invoys.xlsx»
 * (the owner, 2026-12-22 — every truck's invoice used to land in Downloads
 * under one name). Blank parts are left out; no part can carry a character a
 * disk refuses.
 */
export function documentFileName(parts: readonly (string | number | null | undefined)[], ext: string): string {
  const words = parts
    .map((part) => String(part ?? '').replace(REFUSED, ' ').replace(/\s+/gu, ' ').trim())
    .filter(Boolean);
  return `${words.join(' ') || 'file'}.${ext}`;
}

/** RFC 5987 file name, so a Cyrillic or Chinese one survives the header. */
export function contentDisposition(fileName: string | null, inline: boolean): string {
  const kind = inline ? 'inline' : 'attachment';
  const name = (fileName ?? 'file').replace(/["\r\n]/g, '');
  const ascii = name.replace(/[^\x20-\x7e]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
