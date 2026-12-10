/**
 * «TAS-012 [01A123BC]» — a truck's NAME with its PLATE beside it, the one
 * printed form every surface uses (the owner, 2026-12-10: «partiya nomi
 * yonida mashina nomi ham korinsin … excelda ham mashina nomerlari korinsin
 * zavod reyslarida ham hudda shunday»). A batch and a factory trip are both
 * a truck with a code and a plate, so both pass through here.
 *
 * SQUARE brackets, never round ones, and that is measured, not taste: a
 * round group already follows a truck code all over the house — the route
 * («TAS-012 (KA→TAS1)»), the status («Partiya: TAS-012 (yo‘lda)»), a list of
 * trucks («R-1234 (YW-013)»), a released number's name itself («YW-010
 * (bekor)») — so «(plate)» would stack or nest and read as a second fact or
 * a second truck. «[…]» collides with none of them, needs no message in the
 * four bundles rewritten, and is nothing special to ICU (only {} ' # are). A
 * Chinese plate may itself carry «·» («新A·12345»), which a «code · plate»
 * form would split.
 *
 * The plate is printed as the logist typed it, whitespace trimmed and
 * collapsed — no case change, no letters swapped. It is LEFT OUT when blank,
 * and when it is the truck's own name: a truck renamed on the road to its
 * plate (rename.codeHintRoad «masalan KA-77, 01A777BA»), or a cancelled one
 * whose released name keeps it (C3), would otherwise read «01A777BA
 * [01A777BA]». That comparison is by EQUALITY after a fold, never by
 * containment — a plate «777» on «YW-777» is a real plate and is printed.
 *
 * Pure and import-free on purpose: platform's notification renderer prints a
 * frozen payload's truck through it (platform must never import wms), wms
 * builds Excel cells and Telegram texts through it, and the browser renders
 * `<TruckName>` (components/truck-name.tsx) from it.
 */

/**
 * The Cyrillic capitals that are pixel-identical to Latin ones — a plate
 * typed on a Russian layout («01А123ВС») is the same plate as «01A123BC» and
 * must compare equal (batch-code.ts warns about the same look-alikes).
 */
export const PLATE_LOOKALIKES: Readonly<Record<string, string>> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'H',
  О: 'O',
  Р: 'P',
  С: 'C',
  Т: 'T',
  У: 'Y',
  Х: 'X',
};

/**
 * What two spellings of one plate have in common: NFKC (full-width digits a
 * Chinese keyboard types), upper case, the look-alikes made Latin, and every
 * character that is not a letter or a digit (in ANY script — a province's 新
 * stays) removed. Exported for the bot's and ⌘K's plate lookup, so «01 A 123
 * BC» typed into a chat finds the truck stored as «01A123BC».
 */
export function foldPlate(text: string): string {
  return text
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[АВЕКМНОРСТУХ]/gu, (c) => PLATE_LOOKALIKES[c] ?? c)
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The plate as printed: trimmed, inner whitespace collapsed; null when there is nothing to print. */
export function plateText(plate: string | null | undefined): string | null {
  if (typeof plate !== 'string') return null;
  const shown = plate.trim().replace(/\s+/gu, ' ');
  return foldPlate(shown) === '' ? null : shown;
}

/**
 * The two halves a screen draws separately (the code as a link, the plate
 * muted beside it) — the same omission rule as `truckName`, so a screen and
 * a cell cannot disagree about whether a plate is shown.
 */
export function truckNameParts(
  code: string,
  plate: string | null | undefined,
): { code: string; plate: string | null } {
  const shown = plateText(plate);
  if (shown === null) return { code, plate: null };
  const folded = foldPlate(shown);
  // A released number's name carries its own round tail («YW-010 (bekor)»);
  // the name it was given is what the plate is compared with.
  const named = code.replace(/\s*\([^()]*\)\s*$/u, '');
  if (foldPlate(code) === folded || foldPlate(named) === folded) return { code, plate: null };
  return { code, plate: shown };
}

/**
 * «TAS-012 [01A123BC]», or the code alone. `plate` is a REQUIRED argument —
 * a caller that has none passes null, so «forgot to read the plate» is a
 * compile error and never a quiet bare code (#790's rule).
 */
export function truckName(code: string, plate: string | null | undefined): string {
  const parts = truckNameParts(code, plate);
  return parts.plate === null ? code : `${code} [${parts.plate}]`;
}
