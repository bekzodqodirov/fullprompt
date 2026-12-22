/**
 * A file route's `Content-Disposition` as a download, keeping the file name it
 * carries — the plain and the RFC 5987 (Cyrillic, Chinese) one alike.
 */
export function asDownload(header: string | null): string {
  if (!header) return 'attachment';
  const params = header.indexOf(';');
  return params < 0 ? 'attachment' : `attachment${header.slice(params)}`;
}
