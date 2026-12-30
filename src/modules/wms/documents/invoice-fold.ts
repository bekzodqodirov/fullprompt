import type { DraftFigures } from './invoice-draft';

/**
 * «Boshqasiga qo'shish» (docs/FURA-INVOYSI.md, the owner 2026-12-30): a very
 * light good travels inside another good's places — pure, one arithmetic for
 * the screen and the paper.
 *
 * Every row keeps its OWN typed figures and only remembers its host (`into`),
 * so a fold is undone by forgetting it and nothing is ever counted twice.
 * What the paper adds up (his second word of the same day: no row of its own):
 *   · the host's places, brutto and netto take the guest's;
 *   · a guest that is the same declared good (code, unit, price, tax-refund
 *     answer) adds its count too and is simply part of the row;
 *   · any other guest is written out in the «Также в этой позиции» column —
 *     name, code, count, weights, places, value — and its value joins the
 *     row's amount. That column is the ONLY place the paper names it, so it is
 *     VISIBLE whenever such a guest exists: cargo aboard that the customs
 *     paper does not name is undeclared cargo.
 * Cargo another person clears (`scope`) is another declaration and is never a guest.
 */
export interface FoldLine extends DraftFigures {
  key: string;
  into: string | null;
  gone: boolean;
  marks: { text: string; red: boolean }[];
  taxRefund: boolean;
  scope: string;
}

export interface FoldedRow<T extends FoldLine> {
  line: T;
  name: string;
  quantity: number;
  places: number | 'part' | null;
  netto: number;
  brutto: number;
  /** The value of the guests that are another good, joined to the row's own price × count. */
  extraAmount: number;
  marks: { text: string; red: boolean }[];
  /** The rows travelling inside this one; `merged` = the same declared good. */
  guests: { line: T; merged: boolean }[];
}

/** The row a line travels inside: aboard, and not a guest itself. */
export function hostOf<T extends Pick<FoldLine, 'key' | 'into' | 'gone' | 'scope'>>(line: T, byKey: ReadonlyMap<string, T>): T | null {
  if (line.into === null || line.into === line.key || line.gone) return null;
  const host = byKey.get(line.into);
  return host && !host.gone && host.into === null && host.scope === line.scope ? host : null;
}

export const sameDeclaredGood = (a: FoldLine, b: FoldLine): boolean =>
  a.code !== '' && a.code === b.code && a.unit === b.unit && a.price === b.price && a.taxRefund === b.taxRefund;

const kilos = (n: number) => Number(n.toFixed(3));

/** The printed rows in order: every good that is not inside another. */
export function foldRows<T extends FoldLine>(lines: readonly T[]): FoldedRow<T>[] {
  const aboard = lines.filter((line) => !line.gone);
  const byKey = new Map(aboard.map((line) => [line.key, line]));
  const guestsOf = new Map<string, T[]>();
  const hosts: T[] = [];
  for (const line of aboard) {
    const host = hostOf(line, byKey);
    if (host) guestsOf.set(host.key, [...(guestsOf.get(host.key) ?? []), line]);
    else hosts.push(line);
  }
  const out: FoldedRow<T>[] = [];
  for (const line of hosts) {
    const guests = (guestsOf.get(line.key) ?? []).map((guest) => ({ line: guest, merged: sameDeclaredGood(line, guest) }));
    const merged = guests.filter((g) => g.merged).map((g) => g.line);
    const names = [line.name];
    for (const guest of merged) if (!names.some((name) => name.toLowerCase() === guest.name.toLowerCase())) names.push(guest.name);
    const marks = line.marks.map((mark) => ({ ...mark }));
    for (const mark of guests.flatMap((g) => g.line.marks)) {
      const own = marks.find((m) => m.text === mark.text);
      if (own) own.red = true;
      else marks.push({ text: mark.text, red: true });
    }
    const stated = [line, ...guests.map((g) => g.line)].map((l) => l.places).filter((p): p is number => typeof p === 'number');
    out.push({
      line,
      name: names.join(', '),
      quantity: kilos(merged.reduce((sum, g) => sum + g.quantity, line.quantity)),
      places: stated.length > 0 ? stated.reduce((sum, p) => sum + p, 0) : line.places,
      netto: kilos(guests.reduce((sum, g) => sum + g.line.netto, line.netto)),
      brutto: kilos(guests.reduce((sum, g) => sum + g.line.brutto, line.brutto)),
      marks,
      guests,
      extraAmount: Number(
        guests.reduce((sum, g) => (g.merged ? sum : sum + Number(((g.line.price ?? 0) * g.line.quantity).toFixed(2))), 0).toFixed(2),
      ),
    });
  }
  return out;
}

const figure = (n: number) => String(Number(n.toFixed(3)));

/** «Кабель, ТН ВЭД 8544429009: 20 шт, нетто 1.2 кг, брутто 1.5 кг, мест 1, стоимость 12.5 $» — one guest, whole. */
export function guestNote(line: FoldLine, merged: boolean): string {
  return [
    `${line.name}${line.code ? `, ТН ВЭД ${line.code}` : ''}: ${figure(line.quantity)} ${line.unit}`,
    ...(line.unit === 'кг' && line.quantity === line.netto ? [] : [`нетто ${figure(line.netto)} кг`]),
    `брутто ${figure(line.brutto)} кг`,
    ...(typeof line.places === 'number' ? [`мест ${line.places}`] : []),
    ...(line.price !== null ? [`стоимость ${figure(Number((line.price * line.quantity).toFixed(2)))} $`] : []),
    ...(line.taxRefund ? ['возврат НДС'] : []),
    ...(merged ? ['тот же товар, учтён в количестве'] : []),
  ].join(', ');
}
