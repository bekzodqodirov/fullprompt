/**
 * Which papers a TNVED code asks for (docs/TOVAR-HUJJATLARI.md) — pure, shared by the server and the browser.
 *
 * Two directions in one shape: what the goods need to LEAVE China and what they need to ENTER Uzbekistan. A Chinese
 * code agrees with ours only on its first six digits, so every Chinese rule is written at six and is `partial` unless
 * the whole heading is meant.
 */
export const DOC_DIRECTIONS = ['cn_export', 'uz_import'] as const;
export type DocDirection = (typeof DOC_DIRECTIONS)[number];

/**
 * `ban` — the paper does not exist: the goods are prohibited. `info` — worth a line, never a question: it concerns a
 * rare version of ordinary goods (waste, protected species, military-grade parameters), and asking it of every bag
 * and every tap would teach people to press past the list.
 */
export const DOC_KINDS = {
  X_BAN: { dir: 'cn_export', ban: true },
  X_LIC: { dir: 'cn_export' },
  X_DUAL: { dir: 'cn_export' },
  X_FIRE: { dir: 'cn_export' },
  X_DG: { dir: 'cn_export' },
  X_BATT: { dir: 'cn_export' },
  X_INSP: { dir: 'cn_export' },
  X_QUAR: { dir: 'cn_export' },
  X_FOOD: { dir: 'cn_export' },
  X_TOX: { dir: 'cn_export' },
  X_PEST: { dir: 'cn_export' },
  X_DRUG: { dir: 'cn_export' },
  X_MED: { dir: 'cn_export' },
  X_CIG: { dir: 'cn_export' },
  X_TECH: { dir: 'cn_export', info: true },
  X_CITES: { dir: 'cn_export', info: true },
  X_REL: { dir: 'cn_export', info: true },
  // No code asks for it: a brand is on the goods, not in the TNVED. Asked where the client said «mashhur brend».
  X_BRAND: { dir: 'cn_export' },
  BAN: { dir: 'uz_import', ban: true },
  DRON: { dir: 'uz_import', ban: true },
  PIRO: { dir: 'uz_import', ban: true },
  IKR: { dir: 'uz_import' },
  VET: { dir: 'uz_import' },
  SAN: { dir: 'uz_import' },
  CERT: { dir: 'uz_import' },
  DECL: { dir: 'uz_import' },
  TR: { dir: 'uz_import' },
  RADIO: { dir: 'uz_import' },
  MARK: { dir: 'uz_import' },
  AKSIZ: { dir: 'uz_import' },
  MED: { dir: 'uz_import' },
  OGIT: { dir: 'uz_import' },
  OZON: { dir: 'uz_import' },
  SPEC: { dir: 'uz_import' },
  SPIRT: { dir: 'uz_import' },
  PORT: { dir: 'uz_import' },
  QUROL: { dir: 'uz_import' },
  ROHS: { dir: 'uz_import' },
  WASTE: { dir: 'uz_import', info: true },
} as const satisfies Record<string, { dir: DocDirection; ban?: true; info?: true }>;

export type DocKind = keyof typeof DOC_KINDS;
export const DOC_KIND_LIST = Object.keys(DOC_KINDS) as DocKind[];
export const isDocKind = (value: unknown): value is DocKind => typeof value === 'string' && Object.hasOwn(DOC_KINDS, value);
const metaOf = (kind: DocKind): { dir: DocDirection; ban?: true; info?: true } => DOC_KINDS[kind];
export const isBanKind = (kind: DocKind) => metaOf(kind).ban === true;
export const dirOf = (kind: DocKind) => metaOf(kind).dir;

/** Worst first. `maybe` = only some goods under the code; `later` = the act is not in force yet. */
export const DOC_LEVELS = ['ban', 'need', 'maybe', 'later', 'info'] as const;
export type DocLevel = (typeof DOC_LEVELS)[number];
const rank = (level: DocLevel) => DOC_LEVELS.indexOf(level);
/** A prohibition leads even where it is about some of the goods: that is the cargo that never comes back. */
const byWeight = (a: { kind: DocKind; level: DocLevel }, b: { kind: DocKind; level: DocLevel }) =>
  Number(isAsked(b.level) && isBanKind(b.kind)) - Number(isAsked(a.level) && isBanKind(a.kind)) ||
  rank(a.level) - rank(b.level) ||
  DOC_KIND_LIST.indexOf(a.kind) - DOC_KIND_LIST.indexOf(b.kind);

export interface DocRule {
  id: string;
  kind: DocKind;
  codeFrom: string;
  codeTo: string;
  partial: boolean;
  goods: string | null;
  condition: string | null;
  act: string;
  actUrl: string | null;
  actNote: string | null;
  codeSource: 'act' | 'old' | 'ours';
  validFrom: string | null;
  validTo: string | null;
  checked: boolean;
}

export type DocReason = Pick<
  DocRule,
  'id' | 'goods' | 'condition' | 'act' | 'actUrl' | 'actNote' | 'codeSource' | 'validFrom' | 'checked'
>;

export interface DocNeed {
  kind: DocKind;
  level: DocLevel;
  reasons: DocReason[];
}

export interface CodeDocs {
  needs: DocNeed[];
  /** Kinds the law names for a NEIGHBOUR of this exact code (same first six digits) and not for it. */
  near: DocKind[];
}

export const NO_DOCS: CodeDocs = { needs: [], near: [] };

/** «8517.13» → '851713'; under four digits a code says nothing about papers. */
export const docCode = (raw: string): string | null => {
  const code = raw.replace(/\D/g, '');
  return code.length >= 4 && code.length <= 10 ? code : null;
};

function levelOf(rule: DocRule, lo: string, hi: string, day: string): DocLevel {
  const meta = metaOf(rule.kind);
  if (meta.info) return 'info';
  if (rule.validFrom !== null && rule.validFrom > day) return 'later';
  // A shorter code than the act's own holds goods the act does not name.
  if (rule.partial || rule.codeFrom > lo || rule.codeTo < hi) return 'maybe';
  return meta.ban ? 'ban' : 'need';
}

/** What the rules say about one code on a day, the worst first. */
export function docsForCode(rules: readonly DocRule[], raw: string, day: string): CodeDocs {
  const code = docCode(raw);
  if (code === null) return NO_DOCS;
  const lo = code.padEnd(10, '0');
  const hi = code.padEnd(10, '9');
  const six = code.slice(0, 6);
  const found = new Map<DocKind, DocNeed>();
  const near = new Set<DocKind>();
  for (const rule of rules) {
    if (rule.validTo !== null && rule.validTo < day) continue;
    if (rule.codeFrom > hi || rule.codeTo < lo) {
      const meta = metaOf(rule.kind);
      if (
        code.length === 10 &&
        meta.dir === 'uz_import' &&
        !meta.info &&
        (rule.validFrom === null || rule.validFrom <= day) &&
        rule.codeFrom <= `${six}9999` &&
        rule.codeTo >= `${six}0000`
      ) {
        near.add(rule.kind);
      }
      continue;
    }
    const level = levelOf(rule, lo, hi, day);
    const reason: DocReason = {
      id: rule.id,
      goods: rule.goods,
      condition: rule.condition,
      act: rule.act,
      actUrl: rule.actUrl,
      actNote: rule.actNote,
      codeSource: rule.codeSource,
      validFrom: rule.validFrom,
      checked: rule.checked,
    };
    const have = found.get(rule.kind);
    if (!have) found.set(rule.kind, { kind: rule.kind, level, reasons: [reason] });
    else {
      if (rank(level) < rank(have.level)) {
        have.level = level;
        have.reasons.unshift(reason);
      } else have.reasons.push(reason);
    }
  }
  const needs = [...found.values()].sort(byWeight);
  return { needs, near: DOC_KIND_LIST.filter((kind) => near.has(kind) && !found.has(kind)) };
}

/**
 * Prohibited goods leave on an admin's or a logist's word only (`mayOverrideTrackGate`). The VED may say of a code that
 * holds BOTH prohibited and ordinary goods that these are the ordinary ones: that is their trade, not a permission.
 */
export const banNeedsPass = (kind: DocKind, level: DocLevel, state: 'ready' | 'not_needed') =>
  isBanKind(kind) && !(level === 'maybe' && state === 'not_needed');

/** A level a person must answer before the truck leaves. */
export const isAsked = (level: DocLevel) => level === 'ban' || level === 'need' || level === 'maybe';

/**
 * What the client's own words ask for, whatever the code says (0181): a toy with a battery in it stands under a toy's
 * code, and no rule about batteries touches that code.
 */
export const SPECIAL_DOCS: Record<'battery' | 'liquid' | 'powder' | 'brand', DocKind> = {
  battery: 'X_BATT',
  liquid: 'X_DG',
  powder: 'X_DG',
  brand: 'X_BRAND',
};

export interface TruckDocKind {
  kind: DocKind;
  level: DocLevel;
  codes: { code: string; level: DocLevel; names: string[] }[];
  reasons: DocReason[];
}

/** The same papers read the other way round: per kind, which goods of the list ask for it. */
export function docsByKind(
  rows: readonly { code: string; name: string }[],
  docs: ReadonlyMap<string, CodeDocs> | Record<string, CodeDocs | undefined>,
  dirs: readonly DocDirection[] = DOC_DIRECTIONS,
): TruckDocKind[] {
  const of = (code: string) => (docs instanceof Map ? docs.get(code) : (docs as Record<string, CodeDocs | undefined>)[code]);
  const out = new Map<DocKind, TruckDocKind>();
  for (const row of rows) {
    const code = row.code.replace(/\D/g, '');
    for (const need of of(code)?.needs ?? []) {
      if (!dirs.includes(dirOf(need.kind))) continue;
      const kind: TruckDocKind = out.get(need.kind) ?? { kind: need.kind, level: need.level, codes: [], reasons: [] };
      if (rank(need.level) < rank(kind.level)) kind.level = need.level;
      const known = kind.codes.find((c) => c.code === code);
      if (known) {
        if (!known.names.includes(row.name)) known.names.push(row.name);
      } else kind.codes.push({ code, level: need.level, names: [row.name] });
      for (const reason of need.reasons) if (!kind.reasons.some((r) => r.id === reason.id)) kind.reasons.push(reason);
      out.set(need.kind, kind);
    }
  }
  return [...out.values()].sort(byWeight);
}

/** Which way a truck's goods are judged: nothing for a trip that crosses neither border. */
export function truckDirections(origin: string | null, dest: string | null): DocDirection[] {
  const [from, to] = [origin?.trim().toUpperCase() ?? '', dest?.trim().toUpperCase() ?? ''];
  const out: DocDirection[] = [];
  if (from === 'CN' && to !== 'CN') out.push('cn_export');
  if (to === 'UZ' && from !== 'UZ') out.push('uz_import');
  return out;
}
