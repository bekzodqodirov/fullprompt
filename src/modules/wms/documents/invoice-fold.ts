import type { DraftFigures } from './invoice-draft';

/**
 * «Boshqasiga qo'shish» (docs/FURA-INVOYSI.md, the owner 2026-12-30): a very
 * light good travels inside another good's places — pure, one arithmetic for
 * the screen and the paper.
 *
 * Every row keeps its OWN typed figures and only remembers its host (`into`),
 * so a fold is undone by forgetting it and nothing is ever counted twice.
 * What the paper adds up:
 *   · the host's places and brutto take the guest's;
 *   · a guest that is the same declared good (code, unit, price, customs
 *     scope, tax-refund answer) becomes part of the host's row whole;
 *   · any other guest STAYS on the paper under its own name, code, count and
 *     netto. Dropped, it would be cargo aboard that the customs paper does
 *     not name, and its kilos would be declared under another good's code.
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
  /** null: its brutto is counted in the host's row. */
  brutto: number | null;
  marks: { text: string; red: boolean }[];
  /** The rows travelling inside this one, and whether each kept a row of its own. */
  guests: { line: T; merged: boolean }[];
  /** The host's place in the printed list, 1-based; null = not a guest. */
  hostNo: number | null;
}

/** The row a line travels inside: aboard, and not a guest itself. */
export function hostOf<T extends Pick<FoldLine, 'key' | 'into' | 'gone'>>(line: T, byKey: ReadonlyMap<string, T>): T | null {
  if (line.into === null || line.into === line.key || line.gone) return null;
  const host = byKey.get(line.into);
  return host && !host.gone && host.into === null ? host : null;
}

export const sameDeclaredGood = (a: FoldLine, b: FoldLine): boolean =>
  a.code !== '' && a.code === b.code && a.unit === b.unit && a.price === b.price && a.scope === b.scope && a.taxRefund === b.taxRefund;

const kilos = (n: number) => Number(n.toFixed(3));

/** The printed rows in order: each host, then the guests that keep their own row. */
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
      netto: kilos(merged.reduce((sum, g) => sum + g.netto, line.netto)),
      brutto: kilos(guests.reduce((sum, g) => sum + g.line.brutto, line.brutto)),
      marks,
      guests,
      hostNo: null,
    });
    const hostNo = out.length;
    for (const guest of guests) {
      if (guest.merged) continue;
      out.push({
        line: guest.line,
        name: guest.line.name,
        quantity: guest.line.quantity,
        places: 'part',
        netto: guest.line.netto,
        brutto: null,
        marks: guest.line.marks.map((mark) => ({ ...mark, red: true })),
        guests: [],
        hostNo,
      });
    }
  }
  return out;
}

const figure = (n: number) => String(Number(n.toFixed(3)));

/** «GS777-B Кабель: 20 шт, нетто 1.2 кг, брутто 1.5 кг, мест 1» — what one guest added, for the hidden column. */
export function guestNote(line: FoldLine, merged: boolean): string {
  const stickers = line.marks.map((mark) => mark.text).join(', ');
  return [
    `${stickers ? `${stickers} ` : ''}${line.name}${line.code ? ` (${line.code})` : ''}: ${figure(line.quantity)} ${line.unit}`,
    ...(line.unit === 'кг' ? [] : [`нетто ${figure(line.netto)} кг`]),
    `брутто ${figure(line.brutto)} кг`,
    ...(typeof line.places === 'number' ? [`мест ${line.places}`] : []),
    merged ? 'объединено с этой строкой' : 'есть отдельной строкой ниже',
  ].join(', ');
}
