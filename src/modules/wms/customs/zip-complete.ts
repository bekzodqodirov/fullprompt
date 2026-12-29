/**
 * Does this xlsx still have its END?
 *
 * A zip's table of contents is written LAST, so a file that was cut while it
 * was being copied opens with the right four bytes and has no contents list.
 * exceljs does not refuse one: its reader waits for the rest for ever, and the
 * admin reads «o'qilyapti» about a file that will never be read (2026-12-29,
 * the owner's quarterly base).
 *
 * Judged by the end record alone (its signature, and that the list it points
 * at lies before it). Not a full check of the archive: a damaged middle is the
 * reader's to find, and `STALL_MS` in import-service.ts ends the wait.
 */
const END_RECORD = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
/** The record's own 22 bytes plus the longest comment the format allows. */
const END_SPAN = 22 + 0xffff;

export function zipComplete(bytes: Buffer): boolean {
  const from = Math.max(0, bytes.length - END_SPAN);
  for (
    let at = bytes.lastIndexOf(END_RECORD);
    at >= from;
    at = at > 0 ? bytes.lastIndexOf(END_RECORD, at - 1) : -1
  ) {
    if (at + 22 > bytes.length) continue;
    const size = bytes.readUInt32LE(at + 12);
    const offset = bytes.readUInt32LE(at + 16);
    // A zip64 archive writes «look in the other record» here.
    if (size === 0xffffffff || offset === 0xffffffff) return true;
    if (offset + size <= at) return true;
  }
  return false;
}
