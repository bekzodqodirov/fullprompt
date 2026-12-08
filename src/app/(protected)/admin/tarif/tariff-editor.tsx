'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { parseTypedMoney } from '@/modules/wms/calc/money-input';
import { siteDiffersIn } from '@/modules/wms/agent/site-estimate';
import {
  bandCovers,
  columnProblem,
  defaultUnitAt,
  laterListsHoldingReplaced,
  latestListDate,
  listContentKey,
  listDateLabel,
  listDateRefusal,
  listRefusal,
  MAX_TARIFF_BANDS,
  storedBand,
  unitChanges,
  type TariffListBand,
} from '@/modules/wms/calc/tariff-rule';
import { saveTariffListAction } from './actions';

/**
 * «Yangi narxlar» — a whole list for one zone from one date (docs/TARIF-ROYXAT.md D7, his 2.2 a).
 *
 * It opens on the list IN FORCE ON THE CHOSEN DATE — every band with ITS unit, never re-defaulted (the 1000+ band
 * re-typed with «kg» forgotten priced 25 t at $12 instead of $15,000) — and he changes only what changed: a price,
 * an edge, a row added or removed. When the date crosses another list the rows follow it (or, once typed in, the
 * screen asks), because a list built on the wrong base silently undoes the list in between (judge MR-3); a list
 * dated LATER than the chosen one is named, because this save never reaches past it (judge MR-2 / MPC-1). A band
 * whose UNIT differs from the base list's at its density is asked about before the save (judge OWN-2).
 *
 * The live check is the save's own (`listRefusal` + `columnProblem`, #513), so the button is never pressed onto a
 * refusal the screen could have said. A refused save keeps every typed cell (#377/#419/#463).
 *
 * On a phone each band takes two lines — «dan – gacha», then «narx · birlik · ✕» — because one line leaves a
 * density box 24 px of text and «1000» reads «100» (judge OWN-1); every input is 16 px there, or iOS zooms (#1306).
 */

type Row = { key: number; min: string; max: string; price: string; perKg: boolean };
export type EditorList = { date: string; bands: TariffListBand[] };

const toRows = (bands: readonly TariffListBand[], from: number): Row[] =>
  bands.length === 0
    ? [{ key: from, min: '1', max: '', price: '', perKg: false }]
    : bands.map((b, i) => ({
        key: from + i,
        min: String(b.min),
        max: b.max === null ? '' : String(b.max),
        price: String(b.price),
        perKg: b.perKg,
      }));

/** The newest list on or before `date` among the zone's lists from today on — the base a list at `date` builds on. */
function baseFor(lists: readonly EditorList[], date: string): EditorList | null {
  let best: EditorList | null = null;
  for (const l of lists) if (l.date <= date && (best === null || l.date > best.date)) best = l;
  return best;
}

/** The rows as bands, or the 1-based number of the first row that is not a number. */
function readRows(rows: readonly Row[]): { bands: TariffListBand[] } | { badRow: number } {
  const bands: TariffListBand[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]!;
    const min = parseTypedMoney(r.min);
    const price = parseTypedMoney(r.price);
    const max = r.max.trim() === '' ? null : parseTypedMoney(r.max);
    if (min === null || price === null || (r.max.trim() !== '' && max === null)) return { badRow: i + 1 };
    const band = storedBand({ min, max, price, perKg: r.perKg });
    if (!(band.price > 0) || band.min < 0 || (band.max !== null && band.max < band.min)) return { badRow: i + 1 };
    bands.push(band);
  }
  return { bands };
}

const INPUT = 'input input-sm min-w-0 font-mono tabular-nums max-md:!text-base';

export function TariffEditor(props: {
  zone: string;
  stamp: string;
  today: string;
  /** The zone's lists that can still matter — the one in force today and every later one, oldest first. */
  lists: readonly EditorList[];
  startDate: string;
  /**
   * «✏️ O‘zgartirish» on a list dated after today edits THAT list at its own date (review SCREEN-1): the date box is
   * shown, not offered — a new date would write a second list and leave the edited one standing, under a
   * «✅ Saqlandi» drawn beside it.
   */
  lockDate?: boolean;
  /**
   * Rows to open on instead of the base list's (the «↩ oldingi narxlar» door) — the base stays the list in force,
   * and the line above the rows names where they came from (review SCREEN-6).
   */
  prefill?: { date: string; bands: readonly TariffListBand[] };
  /** A zone with no list yet may be filled from another column in one press — never written without his Save. */
  copyFrom: { label: string; bands: readonly TariffListBand[] } | null;
  /** The China column: the website table's last day, for the AI sentences (judge OWN-7). null = another zone. */
  site: { until: string } | null;
  openLabel: string;
  testid: string;
}) {
  const t = useTranslations('calc');
  const tc = useTranslations('common');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  /**
   * What the last save here wrote — its date and its content — so «✅ Saqlandi» is drawn only while THAT list stands
   * (review SCREEN-1; the independent check SAVED-1: an undo or a later edit at the same date replaced it).
   */
  const [saved, setSaved] = useState<{ date: string; key: string } | null>(null);
  const [date, setDate] = useState(props.startDate);
  const [base, setBase] = useState<EditorList | null>(() => baseFor(props.lists, props.startDate));
  const [rows, setRows] = useState<Row[]>(() => toRows(baseFor(props.lists, props.startDate)?.bands ?? [], 0));
  const [nextKey, setNextKey] = useState(100);
  const [touched, setTouched] = useState(false);
  /**
   * Where the rows came from — the list in force, the «↩ oldingi narxlar» prefill, or another column's copy. The line
   * above the rows names it, and only while it is still true (fixes' review SCR-R1: a rebase re-fills from the list in
   * force, and the undo's «replaces today's list» stops being true off today).
   */
  const [origin, setOrigin] = useState<'base' | 'prefill' | 'copy'>('base');

  const read = useMemo(() => readRows(rows), [rows]);
  // A date nobody may save leads the check, and nothing is re-filled from a list «in force» on it (review SCREEN-2).
  const dateBad = listDateRefusal(date, props.today);
  const due = dateBad ? base : baseFor(props.lists, date);
  // The rows' base must still be the list in force on the date — by its date AND its content (review SCREEN-3):
  // a colleague's save at the same date leaves the date equal and the rows built on a list that is gone. While it
  // holds, the page's current stamp vouches for exactly the list the rows were built on, so that stamp is posted.
  const baseMoved =
    (due?.date ?? '') !== (base?.date ?? '') ||
    (due !== null && base !== null && listContentKey(due.bands) !== listContentKey(base.bands));
  const check = useMemo(() => {
    if (dateBad) return t(`errors.${dateBad}` as 'errors.not_found');
    if ('badRow' in read) return t('tariffCheckRow', { n: read.badRow });
    const refusal = listRefusal({ zone: props.zone, date, bands: read.bands }, props.today);
    if (refusal === null) return null;
    const problem = columnProblem(read.bands);
    if (problem?.kind === 'gap' && problem.to === null) return t('tariffCheckTop', { from: problem.from });
    if (problem?.kind === 'gap') return t('tariffCheckGap', { from: problem.from, to: problem.to ?? '' });
    if (problem?.kind === 'overlap') return t('tariffCheckOverlap', { at: problem.at });
    return t.has(`errors.${refusal}`) ? t(`errors.${refusal}` as 'errors.not_found') : refusal;
  }, [read, date, dateBad, props.zone, props.today, t]);

  const bands = 'badRow' in read ? [] : read.bands;
  // The save's own «nothing would change» (`tariff_same`), known before the press (review SCREEN-8) — a quiet line,
  // not the warning chip: the editor OPENS on the list in force, so this is its first state, not a mistake.
  // Against the list in force ON THE DATE (the save's own `tariff_same` reads that one), and never beside the rebase
  // panel — while the base moved the two sentences would contradict each other (fixes' review SCR-R3).
  const same = check === null && !baseMoved && due !== null && listContentKey(bands) === listContentKey(due.bands);
  // The rows a live overlap falls in are marked, the way the page's table marks a stored one (judge OWN-3).
  const live = 'badRow' in read ? null : columnProblem(read.bands);
  const overlapAt = live?.kind === 'overlap' ? live.at : null;
  // Nothing is said about a date nobody may save — not the later lists, not the website's rows (fixes' review SCR-R4):
  // with the box cleared every list would read as «later», today's own included.
  const later = dateBad ? [] : props.lists.filter((l) => l.date > date);
  const laterOld = dateBad ? [] : laterListsHoldingReplaced(base?.bands ?? null, bands, props.lists, date);
  const units = unitChanges(base?.bands ?? null, bands);
  // While the website table is the price (through its last day), a China row it prices otherwise stops the AI
  // quoting in that density (`tariff_mismatch`) — said per row, not in one general sentence (judge OWN-7).
  const siteRows = !dateBad && props.site && date <= props.site.until ? bands.map((b) => siteDiffersIn(b)) : null;
  // The list in force TODAY, if any — what «hozirgi narxlar» means in the future-date sentence (SCR-R5).
  const current = props.lists.find((l) => l.date <= props.today) ?? null;

  const restart = (at: string, from?: readonly TariffListBand[], kind: 'prefill' | 'copy' = 'prefill') => {
    const b = baseFor(props.lists, at);
    setBase(b);
    setRows(toRows(from ?? b?.bands ?? [], nextKey));
    setNextKey((k) => k + MAX_TARIFF_BANDS + 1);
    setTouched(from !== undefined);
    setOrigin(from === undefined ? 'base' : kind);
  };

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-secondary btn-sm"
          data-testid={`${props.testid}-open`}
          onClick={() => {
            setDate(props.startDate);
            restart(props.startDate, props.prefill?.bands);
            setError(null);
            setSaved(null);
            setOpen(true);
          }}
        >
          {props.openLabel}
        </button>
        {/* Only while the list it names still stands — a 🗑 since takes the sentence away (fixes' review SCR-R7). */}
        {saved && props.lists.some((l) => l.date === saved.date && listContentKey(l.bands) === saved.key) ? (
          <span className="text-xs text-good" data-testid={`${props.testid}-saved`}>
            {t('tariffSavedFrom', { date: listDateLabel(saved.date) })}
          </span>
        ) : null}
      </div>
    );
  }

  // Any edit takes the last refusal away — it was about rows that are no longer there (review SCREEN-8).
  const set = (key: number, patch: Partial<Row>) => {
    setTouched(true);
    setError(null);
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const replaces = props.lists.some((l) => l.date === date);
  /**
   * What the save does to the column, in one sentence — decided by the date first (a refused one says nothing, SCR-R4)
   * and, for a later date, by the list in force on it (`due`, never the rows' base): up to that date it may be today's
   * list, a later list, or nothing at all (fixes' review SCR-R5).
   */
  const whenLine = (): string | null => {
    if (dateBad) return null;
    if (replaces) {
      return date === props.today
        ? t('tariffReplacesToday', { date: listDateLabel(date) })
        : t('tariffReplaces', { date: listDateLabel(date) });
    }
    // A zone with no list in force today has no «old prices» to keep (the independent check WL-2).
    if (date === props.today) {
      return current
        ? t('tariffFromToday', { date: listDateLabel(date) })
        : t('tariffFromTodayNone', { date: listDateLabel(date) });
    }
    // Every list dated after today and before the chosen date applies in its turn — all of them are named, not only
    // the newest (the independent check WL-1).
    const between = props.lists.filter((l) => l.date > props.today && l.date < date);
    if (between.length === 0) {
      return current
        ? t('tariffFutureNote', { date: listDateLabel(date) })
        : t('tariffFutureNoteNone', { date: listDateLabel(date) });
    }
    const dates = between.map((l) => listDateLabel(l.date)).join(', ');
    return current
      ? t('tariffFutureNoteAfter', { date: listDateLabel(date), first: listDateLabel(between[0]!.date), dates })
      : t('tariffFutureNoteAfterNone', { date: listDateLabel(date), first: listDateLabel(between[0]!.date), dates });
  };
  const laterDates = later.map((l) => listDateLabel(l.date)).join(', ');
  const unitWords = (perKg: boolean) => (perKg ? t('tariffUnitKg') : t('tariffUnitM3'));

  return (
    <div className="w-full space-y-2 rounded-lg border border-line p-2" data-testid={props.testid}>
      <label className="block text-2xs">
        <span className="label">{t('tariffFromDate')}</span>
        <input
          type="date"
          className="input input-sm !w-44 max-md:!text-base"
          data-testid="tariff-edit-date"
          min={props.today}
          max={latestListDate(props.today)}
          value={date}
          readOnly={props.lockDate}
          disabled={props.lockDate}
          onChange={(e) => {
            const at = e.target.value;
            setDate(at);
            setError(null);
            // Untouched rows follow the list in force on the new date; typed rows are kept and the screen asks.
            // Never on a date nobody may save (review SCREEN-2): the rows stay what they were.
            if (!touched && listDateRefusal(at, props.today) === null && (baseFor(props.lists, at)?.date ?? '') !== (base?.date ?? '')) {
              restart(at);
            }
          }}
        />
      </label>
      {props.prefill && origin === 'prefill' && date === props.today && !dateBad ? (
        <p className="text-2xs text-ink-500" data-testid="tariff-edit-base">
          {t('tariffBaseUndo', { date: listDateLabel(props.prefill.date) })}
        </p>
      ) : base && !dateBad ? (
        <p className="text-2xs text-ink-500" data-testid="tariff-edit-base">
          {t('tariffBase', { date: listDateLabel(base.date) })}
        </p>
      ) : null}
      {baseMoved && !dateBad ? (
        <div className="space-y-1 rounded bg-warn/10 p-2 text-xs text-warn" data-testid="tariff-edit-rebase">
          <p>{due ? t('tariffBaseMoved', { date: listDateLabel(due.date) }) : t('tariffBaseMovedNone')}</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => restart(date)}>
            {due ? t('tariffRebase', { date: listDateLabel(due.date) }) : t('tariffRebaseEmpty')}
          </button>
        </div>
      ) : null}
      {props.copyFrom && !base && !dateBad ? (
        <div className="space-y-1">
          <button
            type="button"
            className="btn-secondary btn-sm"
            data-testid="tariff-edit-copy"
            onClick={() => restart(date, props.copyFrom!.bands, 'copy')}
          >
            {t('tariffCopyFrom', { zone: props.copyFrom.label })}
          </button>
          {/* A copy, never a follow — said where it is pressed, not only in the docs (judge OWN-5). */}
          <p className="text-2xs text-ink-500" data-testid="tariff-edit-copy-note">
            {t('tariffCopyNote', { zone: props.copyFrom.label })}
          </p>
        </div>
      ) : null}

      {/* The header row is a desktop row; a phone's rows open filled, so no placeholder says which box is which. */}
      <p className="text-2xs text-ink-500 sm:hidden" data-testid="tariff-edit-phone-labels">
        {t('tariffPhoneLabels')}
      </p>
      {/* Fixed widths for the unit and ✕ columns, in the header AND every row, so the two grids line up (SCREEN-9). */}
      <div className="hidden grid-cols-[1fr_1fr_1.3fr_5.5rem_2.75rem] items-end gap-1 text-2xs text-ink-500 sm:grid">
        <span>{t('minDensity')} kg/m³</span>
        <span>{t('maxDensity')} kg/m³</span>
        <span>{t('price')} $</span>
        <span>{t('tariffUnit')}</span>
        <span className="sr-only">{t('tariffRemoveRow')}</span>
      </div>
      {rows.map((r, i) => {
        const differs = siteRows?.[i] ?? null;
        return (
          <div
            key={r.key}
            className={`space-y-0.5 ${overlapAt !== null && bands[i] && bandCovers(bands[i]!, overlapAt) ? 'rounded bg-warn/10' : ''}`}
            data-testid="tariff-edit-row"
            data-overlap={overlapAt !== null && bands[i] && bandCovers(bands[i]!, overlapAt) ? 'true' : undefined}
          >
            <div className="grid grid-cols-2 items-center gap-1 sm:grid-cols-[1fr_1fr_1.3fr_5.5rem_2.75rem]">
              <input
                className={INPUT}
                inputMode="decimal"
                placeholder={t('minDensity')}
                aria-label={`${t('minDensity')} ${i + 1}`}
                data-testid="tariff-edit-min"
                value={r.min}
                onChange={(e) => set(r.key, { min: e.target.value })}
              />
              <input
                className={INPUT}
                inputMode="decimal"
                placeholder={`${t('maxDensity')} ∞`}
                aria-label={`${t('maxDensity')} ${i + 1}`}
                data-testid="tariff-edit-max"
                value={r.max}
                onChange={(e) => set(r.key, { max: e.target.value })}
              />
              <div className="col-span-2 grid grid-cols-[1fr_auto_auto] items-center gap-1 sm:contents">
                <input
                  className={INPUT}
                  inputMode="decimal"
                  placeholder={`${t('price')} $`}
                  aria-label={`${t('price')} ${i + 1}`}
                  data-testid="tariff-edit-price"
                  value={r.price}
                  onChange={(e) => set(r.key, { price: e.target.value })}
                />
                <select
                  className="input input-sm !w-auto max-md:!text-base"
                  aria-label={`${t('tariffUnit')} ${i + 1}`}
                  data-testid="tariff-edit-unit"
                  value={r.perKg ? 'kg' : 'm3'}
                  onChange={(e) => set(r.key, { perKg: e.target.value === 'kg' })}
                >
                  <option value="m3">/ m³</option>
                  <option value="kg">/ kg</option>
                </select>
                <button
                  type="button"
                  className="btn-ghost btn-sm ml-1 min-w-9 !px-2"
                  aria-label={`${t('tariffRemoveRow')} ${i + 1}`}
                  data-testid="tariff-edit-remove"
                  disabled={rows.length <= 1}
                  onClick={() => {
                    setTouched(true);
                    setError(null);
                    setRows((all) => all.filter((x) => x.key !== r.key));
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
            {differs ? (
              <p className="text-2xs text-warn" data-testid="tariff-edit-site">
                {t('tariffSiteDiffers', {
                  at: differs.at,
                  price: `$${differs.price} / ${differs.perKg ? 'kg' : 'm³'}`,
                  date: listDateLabel(props.site!.until),
                })}
              </p>
            ) : null}
          </div>
        );
      })}
      <button
        type="button"
        className="btn-ghost btn-sm"
        data-testid="tariff-edit-add"
        disabled={rows.length >= MAX_TARIFF_BANDS}
        onClick={() => {
          // A new row starts where the last one ends, in the unit the base list has THERE (the 1000+ band re-added
          // after its row was removed comes back «/ kg»), else the row above's — never a blind «m³» (judge OWN-2).
          const last = rows.at(-1);
          const lastMax = last ? parseTypedMoney(last.max) : null;
          const from = lastMax === null ? null : Math.floor(lastMax) + 1;
          setTouched(true);
          setError(null);
          setRows((all) => [
            ...all,
            {
              key: nextKey,
              min: from === null ? '' : String(from),
              max: '',
              price: '',
              perKg: defaultUnitAt(base?.bands ?? null, from, last?.perKg ?? false),
            },
          ]);
          setNextKey((k) => k + 1);
        }}
      >
        {t('tariffAddRow')}
      </button>

      <p className="text-xs text-ink-700" data-testid="tariff-edit-when">
        {whenLine()}
      </p>
      {later.length > 0 ? (
        <div className="space-y-0.5 rounded bg-warn/10 p-2 text-xs text-warn" data-testid="tariff-edit-later">
          <p>{t('tariffLater', { dates: laterDates })}</p>
          {laterOld.map((x) => (
            <p key={x.date}>{t('tariffLaterOld', { date: listDateLabel(x.date), n: x.n })}</p>
          ))}
        </div>
      ) : null}
      {units.length > 0 ? (
        <div className="space-y-0.5 rounded bg-warn/10 p-2 text-xs text-warn" data-testid="tariff-edit-units">
          {units.map((u) => (
            <p key={u.min}>
              {t('tariffUnitChanged', {
                range: `${u.min}–${u.max ?? '∞'}`,
                was: unitWords(u.wasPerKg),
                now: unitWords(!u.wasPerKg),
              })}
            </p>
          ))}
        </div>
      ) : null}
      {dateBad ? null : props.site && date <= props.site.until ? (
        <div className="space-y-0.5 rounded bg-warn/10 p-2 text-xs text-warn" data-testid="tariff-edit-ai">
          <p>{t('tariffAiNote', { date: listDateLabel(props.site.until) })}</p>
          {/* Every China list costs one ✅ on the day it comes into force (tariff-watch), whatever its date (OWN-7). */}
          <p>{t('tariffAiVouch', { date: listDateLabel(date) })}</p>
        </div>
      ) : props.site ? (
        <p className="rounded bg-warn/10 p-2 text-xs text-warn" data-testid="tariff-edit-ai-after">
          {t('tariffAiAfter', { date: listDateLabel(date) })}
        </p>
      ) : null}
      {check ? (
        <p className="chip chip-warn whitespace-normal" data-testid="tariff-edit-check">
          {check}
        </p>
      ) : same ? (
        <p className="text-xs text-ink-500" data-testid="tariff-edit-same">
          {t('tariffSameHint', { date: listDateLabel(due!.date) })}
        </p>
      ) : null}
      {error ? (
        <p className="chip chip-warn whitespace-normal" data-testid="tariff-edit-error">
          {t.has(`errors.${error}`) ? t(`errors.${error}` as 'errors.not_found') : error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary btn-sm"
          data-testid="tariff-edit-save"
          disabled={pending || check !== null || same || baseMoved || 'badRow' in read}
          onClick={() => {
            if ('badRow' in read) return;
            // Each question once, in words, before anything is sent: a later list this save does not reach, and a
            // band whose unit changed from the list it was built on.
            if (later.length > 0 && !window.confirm(t('tariffLaterConfirm', { dates: laterDates }))) return;
            if (units.length > 0 && !window.confirm(t('tariffUnitConfirm', { n: units.length }))) return;
            startTransition(async () => {
              const result = await saveTariffListAction({
                zone: props.zone,
                date,
                bands: read.bands,
                seenStamp: props.stamp,
                baseDate: base?.date ?? '',
              });
              if ('error' in result && result.error) {
                setError(result.error);
                return;
              }
              setError(null);
              setSaved({ date, key: listContentKey(read.bands) });
              setOpen(false);
              router.refresh();
            });
          }}
        >
          {/* The label never names a day the save would not write (review SCREEN-2). */}
          {dateBad ? tc('save') : t('tariffSaveFrom', { date: listDateLabel(date) })}
        </button>
        <button
          type="button"
          className="btn-ghost btn-sm"
          data-testid="tariff-edit-cancel"
          onClick={() => setOpen(false)}
          disabled={pending}
        >
          {tc('cancel')}
        </button>
      </div>
    </div>
  );
}
