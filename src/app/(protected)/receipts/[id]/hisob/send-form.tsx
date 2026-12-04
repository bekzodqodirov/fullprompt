'use client';

import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { v4 as uuidv4 } from 'uuid';
import { lineNeeds, missingFields, type CalcField, type CalcSection } from '@/modules/wms/calc/intake';
import type { NeedLaw } from '@/modules/wms/calc/needs';
import { FIELD_LABELS, SECTION_LABELS } from '@/modules/wms/calc/labels';
import { readNumberCell } from '@/modules/wms/calc/number-cell';
import type { HisobChoice, HisobDealPick, HisobDealState } from '@/modules/wms/deals/hisob-choice';
import { measureNeedText } from '@/app/(protected)/hisoblash/[id]/words';
import { sendToCalcAction, type HisobSendState } from './actions';
import { hisobErrorKey } from './words';

/** A deal as the page hands it over — law 4: never a quote, a discount or a note. */
export interface HisobFormDeal {
  id: string;
  code: string;
  title: string | null;
  cargo: string;
  state: HisobDealState;
}

export interface HisobFormLine {
  key: string;
  name: string;
  pieces: number | null;
  tnvedCode: string | null;
  /** The lot's letter, for the card's small line. */
  lot: string;
}

/**
 * The press half of «🧮 Hisoblatishga yuborish» — phone-first: one column,
 * 16 px inputs (`.input`), one card per goods line.
 *
 * Controlled inputs and no `<form action>`: a refusal («bo‘limni tanlang», a
 * deal sealed meanwhile) must not empty what the person typed (#377/#419/
 * #463). The note id is minted HERE and travels with every press of this
 * form, so a double tap or a retry after a dropped connection is the SAME
 * press to the server (its deal is derived from it, its job found by it).
 *
 * What the VED will ask is computed live by the queue's own checklist
 * (`lineNeeds` / `missingFields` with the book's laws the page read) and
 * never refuses the send — the card form's convention: the VED asks.
 */
export function HisobSendForm({
  refused,
  back,
  receiptId,
  qayt,
  sections,
  fromCity,
  totals,
  lines,
  laws,
  choice,
  deals,
  ownDeal,
  dealsSeen,
}: {
  /** The page's refusal NOW — drawn only while nothing was sent from this form. */
  refused: string | null;
  /** Where «← qaytish» goes on a refusal (the card, or the list). */
  back: string;
  receiptId: string;
  qayt: 'bitimsiz' | null;
  sections: CalcSection[];
  fromCity: string;
  totals: { boxes: number; kg: number; m3: number };
  lines: HisobFormLine[];
  laws: [string, NeedLaw][];
  choice: HisobChoice;
  deals: HisobFormDeal[];
  ownDeal: { id: string; code: string; title: string | null; cargo: string } | null;
  dealsSeen: string;
}) {
  const t = useTranslations('hisoblatish');
  const tc = useTranslations('calc');
  const [pending, startTransition] = useTransition();
  const [noteId] = useState(() => uuidv4());
  const [section, setSection] = useState<CalcSection | null>(sections.length === 1 ? sections[0]! : null);
  const [toCity, setToCity] = useState('Toshkent');
  const [note, setNote] = useState('');
  const [cells, setCells] = useState<Record<string, { pieces: string; netto: string }>>(() =>
    Object.fromEntries(lines.map((l) => [l.key, { pieces: l.pieces === null ? '' : String(l.pieces), netto: '' }])),
  );
  const [pick, setPick] = useState<HisobDealPick | null>(() => {
    if (choice.kind === 'own') return { kind: 'own' };
    if (choice.kind === 'auto') return { kind: 'deal', id: choice.dealId };
    if (choice.kind === 'new') return { kind: 'new' };
    if (choice.kind === 'choose' && choice.preselect) return { kind: 'deal', id: choice.preselect };
    return null;
  });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<HisobSendState | null>(null);

  const lawMap = useMemo(() => new Map(laws), [laws]);
  const customs = section === 'rastamojka' || section === 'podklyuch';
  const road = section === 'yolkira' || section === 'podklyuch';
  const linkOnly = pick?.kind === 'link';

  /** Each cell read the ONE way the calculation reads a typed number (`readNumberCell`). */
  const read = (raw: string) => readNumberCell(raw);
  const problems = lines.flatMap((line) => {
    const cell = cells[line.key]!;
    const fields = customs ? (['pieces', 'netto'] as const) : (['pieces'] as const);
    return fields
      .map((field) => ({ line, field, raw: cell[field], read: read(cell[field]) }))
      .filter((p) => p.read.state === 'ambiguous' || p.read.state === 'bad');
  });

  const goods = lines.map((line) => {
    const cell = cells[line.key]!;
    const pieces = read(cell.pieces);
    const netto = read(cell.netto);
    return {
      name: line.name,
      quantity: pieces.state === 'ok' && pieces.value > 0 ? pieces.value : null,
      weightKg: customs && netto.state === 'ok' && netto.value > 0 ? netto.value : null,
      tnvedCode: line.tnvedCode,
    };
  });

  // The queue's own checklist, live — what the VED will ask, never a refusal.
  const facts = {
    fromCity,
    toCity: road ? toCity.trim() || null : null,
    weightKg: totals.kg > 0 ? totals.kg : null,
    volumeM3: totals.m3 > 0 ? totals.m3 : null,
    goods,
    lineWeightsStated: true,
  };
  const missing = section ? missingFields(section, facts, lawMap).filter((f) => f !== 'itemMeasure' && f !== 'lineNeed') : [];
  const needs = section ? lineNeeds(section, facts, lawMap) : [];
  const askTexts = [
    ...missing.map((f) => tc(FIELD_LABELS[f as CalcField] as 'fields.goods')),
    ...needs.slice(0, 8).map((need) =>
      need.pinned.length > 0
        ? need.pinned
            .map((n) =>
              measureNeedText(tc, {
                reason: 'measure_missing',
                itemSeq: need.index + 1,
                itemLabel: need.name,
                unit: n.unit,
                half: n.why,
                rate: n.rate,
              }),
            )
            .filter(Boolean)
            .join('; ')
        : tc('sendTable.askAny', { row: String(need.index + 1), label: need.name }),
    ),
  ];

  const setCell = (key: string, field: 'pieces' | 'netto', value: string) =>
    setCells((prev) => ({ ...prev, [key]: { ...prev[key]!, [field]: value } }));

  const submit = () => {
    setError(null);
    if (!pick) {
      setError('pick');
      return;
    }
    if (!linkOnly && !section) {
      setError('section');
      return;
    }
    if (!linkOnly && problems.length > 0) {
      setError('numbers');
      return;
    }
    startTransition(async () => {
      const res = await sendToCalcAction({
        receiptId,
        noteId,
        section: section ?? 'rastamojka',
        toCity,
        pick,
        dealsSeen,
        lines: lines.map((line, i) => ({
          key: line.key,
          pieces: goods[i]!.quantity,
          nettoKg: goods[i]!.weightKg,
        })),
        note,
        qayt,
      });
      if (res.ok) setDone(res);
      else setError(res.error ?? 'error');
    });
  };

  if (done) {
    const sentAsks = done.asks
      ? [
          ...done.asks.missing
            .filter((f) => f !== 'itemMeasure' && f !== 'lineNeed')
            .map((f) => tc(FIELD_LABELS[f as CalcField] as 'fields.goods')),
          ...done.asks.lines.slice(0, 8).map((l) =>
            l.pinned.length > 0
              ? l.pinned
                  .map((n) =>
                    measureNeedText(tc, {
                      reason: 'measure_missing',
                      itemSeq: l.row,
                      itemLabel: l.label,
                      unit: n.unit,
                      half: n.why,
                      rate: n.rate,
                    }),
                  )
                  .filter(Boolean)
                  .join('; ')
              : tc('sendTable.askAny', { row: String(l.row), label: l.label }),
          ),
        ]
      : [];
    return (
      <div className="card space-y-3 text-sm" data-testid="hisob-sent">
        <p className="text-base font-semibold text-good">
          {done.linked
            ? t('linked', { code: done.dealCode ?? '—' })
            : done.existing
              ? t('sentAgain', { code: done.dealCode ?? '—' })
              : t('sent', { code: done.dealCode ?? '—' })}
        </p>
        {sentAsks.length > 0 ? (
          <div className="rounded-lg border border-warn/50 p-2 text-xs" data-testid="hisob-sent-asks">
            <p className="font-semibold text-warn">{t('sentAsks')}</p>
            <ul className="mt-1 space-y-0.5 text-ink-600">
              {sentAsks.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <Link
          href={done.back ?? `/receipts/${receiptId}?bitim=1`}
          className="btn-primary w-full"
          data-testid="hisob-back"
        >
          ← {qayt === 'bitimsiz' ? t('backList') : t('back')}
        </Link>
      </div>
    );
  }

  if (refused) {
    return (
      <div className="card text-sm text-ink-700" data-testid="hisob-refused" data-code={refused}>
        <p>{t(hisobErrorKey(refused))}</p>
        <p className="mt-2">
          <Link href={back} className="font-semibold text-brand-700">
            ← {qayt === 'bitimsiz' ? t('backList') : t('back')}
          </Link>
        </p>
      </div>
    );
  }

  const choose = choice.kind === 'choose' ? choice : null;
  const dealById = new Map(deals.map((d) => [d.id, d]));
  const dealLabel = (d: { code: string; title: string | null; cargo: string }) =>
    [d.code, d.title, d.cargo].filter(Boolean).join(' · ');

  return (
    <div className="space-y-4" data-testid="hisob-form">
      {/* The deal — fixed, taken by itself, new, or chosen (13a). */}
      <fieldset className="card space-y-2" data-testid="hisob-deal">
        <legend className="label">{t('deal')}</legend>
        {choice.kind === 'own' && ownDeal ? (
          <p className="text-sm break-words" data-testid="hisob-deal-own">
            {t('dealOwn', { code: dealLabel(ownDeal) })}
          </p>
        ) : null}
        {choice.kind === 'auto' ? (
          <p className="text-sm break-words" data-testid="hisob-deal-auto">
            {t('dealAuto', { code: dealLabel(dealById.get(choice.dealId) ?? { code: '—', title: null, cargo: '' }) })}
          </p>
        ) : null}
        {choice.kind === 'new' ? (
          <p className="text-sm" data-testid="hisob-deal-new">
            {t('dealNew')}
          </p>
        ) : null}
        {choose ? (
          <div className="space-y-1.5" role="radiogroup">
            {choose.send.map((id) => {
              const d = dealById.get(id);
              if (!d) return null;
              return (
                <label key={id} className="flex min-h-12 items-start gap-2 rounded-lg border border-line p-2 text-sm">
                  <input
                    type="radio"
                    name="hisob-deal"
                    className="mt-1 h-5 w-5 shrink-0"
                    checked={pick?.kind === 'deal' && pick.id === id}
                    onChange={() => setPick({ kind: 'deal', id })}
                    data-testid={`hisob-deal-send-${d.code}`}
                  />
                  <span className="min-w-0 break-words">
                    {dealLabel(d)}
                    {d.state === 'shell' ? <span className="ml-1 text-xs text-ink-500">({t('dealShell')})</span> : null}
                  </span>
                </label>
              );
            })}
            {choose.linkOnly.map((id) => {
              const d = dealById.get(id);
              if (!d) return null;
              return (
                <label key={id} className="flex min-h-12 items-start gap-2 rounded-lg border border-line p-2 text-sm">
                  <input
                    type="radio"
                    name="hisob-deal"
                    className="mt-1 h-5 w-5 shrink-0"
                    checked={pick?.kind === 'link' && pick.id === id}
                    onChange={() => setPick({ kind: 'link', id })}
                    data-testid={`hisob-deal-link-${d.code}`}
                  />
                  <span className="min-w-0 break-words">
                    {t('dealLinkOnly', { code: dealLabel(d) })}
                    <span className="block text-xs text-ink-500">
                      {d.state === 'in_calc' ? t('dealInCalc') : t('dealHasCalc')}
                    </span>
                  </span>
                </label>
              );
            })}
            {choose.allowNew ? (
              <label className="flex min-h-12 items-center gap-2 rounded-lg border border-line p-2 text-sm">
                <input
                  type="radio"
                  name="hisob-deal"
                  className="h-5 w-5 shrink-0"
                  checked={pick?.kind === 'new'}
                  onChange={() => setPick({ kind: 'new' })}
                  data-testid="hisob-deal-new-option"
                />
                <span>{t('dealNewOption')}</span>
              </label>
            ) : null}
          </div>
        ) : null}
      </fieldset>

      {!linkOnly ? (
        <>
          {/* What is to be calculated — the road only from China. */}
          <fieldset className="card space-y-2" data-testid="hisob-sections">
            <legend className="label">{t('section')}</legend>
            <div className="flex flex-wrap gap-2">
              {sections.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSection(s)}
                  className={section === s ? 'btn-primary' : 'btn-secondary'}
                  aria-pressed={section === s}
                  data-testid={`hisob-section-${s}`}
                >
                  {tc(SECTION_LABELS[s] as 'sections.yolkira')}
                </button>
              ))}
            </div>
            {sections.length === 1 ? <p className="text-xs text-ink-500">{t('sectionUzOnly')}</p> : null}
            {road ? (
              <label className="block">
                <span className="label">{t('toCity')}</span>
                <input
                  className="input"
                  value={toCity}
                  onChange={(e) => setToCity(e.target.value)}
                  maxLength={120}
                  data-testid="hisob-to-city"
                />
              </label>
            ) : null}
          </fieldset>

          {/* One card per goods line — the counts and the netto for customs. */}
          <section className="space-y-2" data-testid="hisob-lines">
            <h2 className="label">{t('lines')}</h2>
            {lines.map((line, i) => {
              const cell = cells[line.key]!;
              return (
                <div key={line.key} className="card space-y-2" data-testid={`hisob-line-${i}`}>
                  <p className="font-semibold text-ink-900 break-words">{line.name}</p>
                  <p className="text-xs text-ink-500">
                    {[line.lot ? t('lot', { letter: line.lot }) : null, line.tnvedCode ? t('code', { code: line.tnvedCode }) : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {customs ? (
                    // One column (§3.3): two boxes side by side sat at different heights
                    // under labels of unequal length at 360 px in uz once the phone's text
                    // is enlarged (about 1.15× and up — measured by the as-built review).
                    <div className="space-y-2">
                      <label className="block min-w-0">
                        <span className="text-xs text-ink-600">{t('pieces')}</span>
                        <input
                          className="input"
                          inputMode="decimal"
                          value={cell.pieces}
                          onChange={(e) => setCell(line.key, 'pieces', e.target.value)}
                          data-testid={`hisob-pieces-${i}`}
                        />
                      </label>
                      <label className="block min-w-0">
                        <span className="text-xs text-ink-600">{t('netto')}</span>
                        <input
                          className="input"
                          inputMode="decimal"
                          value={cell.netto}
                          onChange={(e) => setCell(line.key, 'netto', e.target.value)}
                          data-testid={`hisob-netto-${i}`}
                        />
                      </label>
                    </div>
                  ) : null}
                  {problems
                    .filter((p) => p.line.key === line.key)
                    .map((p) =>
                      p.read.state === 'ambiguous' ? (
                        <p key={p.field} className="flex flex-wrap items-center gap-2 text-xs text-warn">
                          <span>{t('ambiguous', { raw: p.raw })}</span>
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => setCell(line.key, p.field, p.read.state === 'ambiguous' ? p.read.decimalText : p.raw)}
                          >
                            {p.read.decimalText}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => setCell(line.key, p.field, p.read.state === 'ambiguous' ? p.read.thousandsText : p.raw)}
                          >
                            {p.read.thousandsText}
                          </button>
                        </p>
                      ) : (
                        <p key={p.field} className="text-xs text-bad">
                          {t('bad', { raw: p.raw })}
                        </p>
                      ),
                    )}
                </div>
              );
            })}
          </section>

          {section ? (
            <div
              className={`rounded-lg border p-2 text-xs ${askTexts.length > 0 ? 'border-warn/50' : 'border-good/40'}`}
              data-testid="hisob-asks"
            >
              {askTexts.length > 0 ? (
                <>
                  <p className="font-semibold text-warn">{t('asks')}</p>
                  <ul className="mt-1 space-y-0.5 text-ink-600">
                    {askTexts.map((text, i) => (
                      <li key={i}>{text}</li>
                    ))}
                  </ul>
                  <p className="mt-1 text-ink-500">{t('asksHint')}</p>
                </>
              ) : (
                <p className="text-good">{t('asksNone')}</p>
              )}
            </div>
          ) : null}

          <label className="block">
            <span className="label">{t('note')}</span>
            <textarea
              className="input h-28 py-2"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1500}
              data-testid="hisob-note"
            />
          </label>
        </>
      ) : null}

      {error ? (
        <p className="rounded-lg border border-bad/40 p-2 text-sm text-bad" role="alert" data-testid="hisob-error" data-code={error}>
          {error === 'pick'
            ? t('pickDeal')
            : error === 'section'
              ? t('pickSection')
              : error === 'numbers'
                ? t('fixNumbers')
                : t(hisobErrorKey(error))}
          {error === 'deal_changed' ? (
            <button type="button" className="btn-secondary btn-sm ml-2" onClick={() => window.location.reload()}>
              {t('reload')}
            </button>
          ) : null}
        </p>
      ) : null}

      <button
        type="button"
        className="btn-primary w-full"
        disabled={pending}
        onClick={submit}
        data-testid="hisob-send"
      >
        {pending ? t('sending') : linkOnly ? t('link') : t('send')}
      </button>
    </div>
  );
}
