'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { v4 as uuidv4 } from 'uuid';
import { LotGoodsName } from '@/components/lot-goods-name';
import { foldPlate, truckName } from '@/modules/platform/text/truck-name';
import {
  countedLots,
  EMPTY_DRAFT,
  lineState,
  readTruckDraft,
  sentOf,
  toldLots,
  typeLine,
  type DraftLine,
  type SentCount,
  type Told,
  type TruckCrate,
  type TruckDraft,
  type TruckLot,
} from '@/modules/wms/issue/truck-count';
import { typedNumber } from '@/modules/wms/issue/counter-state';
import { showWrongNumber } from '../../press-store';
import {
  acceptTruckCrateAction,
  acceptTruckLotAction,
  finishTruckCountAction,
  type AcceptLineResult,
} from '../../actions';

/** What was typed, per truck — a phone that falls asleep at line 40 must not lose the 39 above it. */
const draftKey = (batchId: string) => `issue:count:${batchId}`;

function readDraft(batchId: string): TruckDraft {
  try {
    return readTruckDraft(window.sessionStorage.getItem(draftKey(batchId)));
  } catch {
    return EMPTY_DRAFT;
  }
}

type Failure = Extract<AcceptLineResult, { ok: false }>;

/** Refusals about the moment, not about the number: the same press is good in a minute. */
const LATER: ReadonlySet<Failure['error']> = new Set(['busy_retry', 'server_behind', 'unauthenticated']);

export function TruckCount({
  open,
  batchId,
  destWarehouseId,
  truck,
  inTransit,
  far,
  closeHref,
  readAt,
  initialQuery,
  lots: pageLots,
  crates: pageCrates,
}: {
  /** False once nothing is left to count in — the press that got there included. */
  open: boolean;
  batchId: string;
  destWarehouseId: string;
  truck: { code: string; plate: string | null };
  inTransit: boolean;
  /** The system places this truck on the road still — it must be said out loud before it is counted in. */
  far: { place: string | null } | null;
  /** Where a truck with cartons missing is closed — for the manager (`receipts.void`); null for a keeper. */
  closeHref: string | null;
  /** When the server read these numbers. */
  readAt: number;
  initialQuery: string;
  lots: TruckLot[];
  crates: TruckCrate[];
}) {
  const t = useTranslations('issue');
  const ta = useTranslations('issue.accept');
  const router = useRouter();
  const [draft, setDraft] = useState<TruckDraft>(EMPTY_DRAFT);
  // The draft as it is NOW: a run answers sixty lines one by one while the
  // keeper goes on typing the next pallet, and an answer that wrote back the
  // draft the run began with wiped what he had typed since (review KEEP-3).
  const latest = useRef<TruckDraft>(EMPTY_DRAFT);
  const [query, setQuery] = useState(initialQuery);
  const [asking, setAsking] = useState(false);
  const [inYard, setInYard] = useState(false);
  const [running, setRunning] = useState<{ at: number; of: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  /** The lines this run is about, until each is answered — not to be edited under it. */
  const [queued, setQueued] = useState<ReadonlySet<string>>(new Set());
  /** What the server answered about a lot or a crate since the page was read. */
  const [told, setTold] = useState<Record<string, Told>>({});

  useEffect(() => {
    // The numbers live in THIS browser: drawn after hydration, or the server's
    // empty boxes and the phone's filled ones would disagree.
    latest.current = readDraft(batchId);
    setDraft(latest.current);
  }, [batchId]);

  function update(step: (now: TruckDraft) => TruckDraft) {
    const next = step(latest.current);
    latest.current = next;
    setDraft(next);
    try {
      window.sessionStorage.setItem(draftKey(batchId), JSON.stringify(next));
    } catch {
      // A private window keeps the numbers on the screen only.
    }
  }

  const forget = (key: string) =>
    update((now) => ({
      ...now,
      lines: Object.fromEntries(Object.entries(now.lines).filter(([id]) => id !== key)),
      crates: now.crates.filter((id) => id !== key),
    }));
  function put(lotId: string, line: (now: DraftLine | undefined) => DraftLine) {
    setMessage(null);
    setErrors((now) => Object.fromEntries(Object.entries(now).filter(([id]) => id !== lotId)));
    update((now) => ({ ...now, lines: { ...now.lines, [lotId]: line(now.lines[lotId]) } }));
  }
  const type = (lot: TruckLot, text: string) => put(lot.lotId, (now) => typeLine(now, lot, text));
  /** «Hammasi», or «N ta — to'g'ri» under a line that moved: a number about the truck as it is drawn NOW. */
  const set = (lot: TruckLot, text: string) => put(lot.lotId, () => ({ text, base: lot.arrived }));

  const lots = toldLots(pageLots, told, readAt);
  const crates = pageCrates.filter((crate) => !((told[crate.crateId]?.at ?? 0) > readAt));

  const active = lots.filter((lot) => lot.awaiting > 0);
  const done = lots.filter((lot) => lot.awaiting === 0);
  const aboard = active.reduce((sum, lot) => sum + lot.awaiting, 0) + crates.reduce((sum, crate) => sum + crate.n, 0);
  const folded = foldPlate(query);
  const words = query.trim().toLowerCase();
  const matches = (lot: TruckLot) =>
    !words ||
    foldPlate(lot.label).includes(folded) ||
    foldPlate(lot.sub ?? '').includes(folded) ||
    `${lot.zh} ${lot.ru ?? ''}`.toLowerCase().includes(words);
  const isWrong = (lot: TruckLot) => {
    const state = lineState(lot, draft.lines[lot.lotId]);
    return state.kind === 'moved' || (state.kind === 'typed' && state.problem !== null);
  };
  // A line that stops the press is drawn whatever is searched for.
  const shown = active.filter((lot) => matches(lot) || isWrong(lot)).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

  const counted = countedLots(active, draft.lines);
  const ticked = crates.filter((crate) => draft.crates.includes(crate.crateId));
  const wrong = active.some(isWrong);
  // Sent, and the answer never came: they go again first, word for word.
  const unanswered = Object.entries(draft.lines).flatMap(([lotId, line]) => (line.sent ? [{ lotId, sent: line.sent }] : []));
  const total = counted.reduce((sum, row) => sum + row.n, 0) + ticked.reduce((sum, crate) => sum + crate.n, 0);
  const shorts = counted.filter((row) => row.short > 0);

  function refusal(res: Failure): string {
    const detail = res.detail ?? {};
    // Exhaustive over the count door's own refusals (#906).
    switch (res.error) {
      case 'unauthenticated':
        return t('err.unauthenticated');
      case 'forbidden':
        return t('err.forbidden');
      case 'batch_not_found':
      case 'batch_not_unloading':
        return ta('closed');
      case 'count_stale':
        return detail.written ? ta('partly', { n: Number(detail.written) }) : ta('stale');
      case 'count_conflict':
      case 'lot_not_on_truck':
      case 'crate_not_on_batch':
      case 'count_below_arrived':
      case 'undo_needs_reason':
        return ta('stale');
      case 'over_needs_reason':
      case 'over_needs_origin_scope':
      case 'grow_limit':
      case 'grow_refused':
        return ta('over', { n: Number(detail.max ?? 0) });
      case 'busy_retry':
        return t('err.busy_retry');
      case 'batch_rerouted':
        return ta('rerouted', { to: String(detail.to ?? '—') });
      case 'server_behind':
        return t('err.server_behind');
      case 'confirm_arrival_required':
      case 'validation':
        return t('err.validation');
    }
  }

  const lotJob = (lotId: string, sent: SentCount) => ({
    key: lotId,
    go: () => {
      // Written down BEFORE it leaves: whatever happens to the answer, the
      // next press repeats this one and never adds to it.
      update((now) => ({
        ...now,
        lines: { ...now.lines, [lotId]: { ...(now.lines[lotId] ?? { text: String(sent.n), base: sent.seen }), sent } },
      }));
      return acceptTruckLotAction({
        batchId,
        lotId,
        target: sent.target,
        seenArrived: sent.seen,
        pressId: sent.pressId,
        confirmArrival: true,
        seenDestWarehouseId: destWarehouseId,
      });
    },
  });

  async function run() {
    setAsking(false);
    setMessage(null);
    setErrors({});
    const jobs: { key: string; go: () => Promise<AcceptLineResult> }[] = [
      ...unanswered.map(({ lotId, sent }) => lotJob(lotId, sent)),
      ...counted.map((row) => lotJob(row.lot.lotId, sentOf(row, uuidv4()))),
      ...ticked.map((crate) => ({
        key: crate.crateId,
        go: () =>
          acceptTruckCrateAction({
            batchId,
            crateId: crate.crateId,
            pressId: uuidv4(),
            confirmArrival: true,
            seenDestWarehouseId: destWarehouseId,
          }),
      })),
    ];
    const waiting = new Set(jobs.map((job) => job.key));
    setQueued(new Set(waiting));
    const failed: Record<string, string> = {};
    let offline = false;
    for (const [at, job] of jobs.entries()) {
      setRunning({ at: at + 1, of: jobs.length });
      let res: AcceptLineResult;
      try {
        res = await job.go();
      } catch {
        // The road to the server broke: everything not yet answered stays.
        offline = true;
        break;
      }
      waiting.delete(job.key);
      setQueued(new Set(waiting));
      if (res.ok) {
        const { arrived, at: when } = res;
        setTold((now) => ({ ...now, [job.key]: { arrived, at: when } }));
        update((now) => ({ ...now, finishOwed: true }));
        forget(job.key);
        continue;
      }
      failed[job.key] = refusal(res);
      // «Try later» is no «no»: an earlier sending may have been written, and
      // 200 of these 250 may be in the books. It stays as it was sent, and the
      // same press again goes on from wherever it stopped.
      if (LATER.has(res.error)) continue;
      // Answered «no»: nothing of it was written. A number somebody else moved
      // is asked again from an empty box; any other stays typed for a retry.
      if (res.error === 'count_stale' || res.error === 'count_conflict' || res.error === 'count_below_arrived') forget(job.key);
      else {
        update((now) => {
          const line = now.lines[job.key];
          return line ? { ...now, lines: { ...now.lines, [job.key]: { text: line.text, base: line.base } } } : now;
        });
      }
    }
    setQueued(new Set());
    setErrors(failed);
    if (offline) {
      // No refresh: offline, Next answers it with a whole-page load, and the
      // phone is left on the browser's own error page (review KEEP-8).
      setMessage({ ok: false, text: ta('unanswered') });
      setRunning(null);
      return;
    }
    await finish(Object.keys(failed).length);
  }

  /** «Shu edi»: the short lots are said once, and an empty truck closes. `refused` = lines this run could not write. */
  async function finish(refused: number) {
    const also = refused > 0 ? ` ${ta('notWritten', { n: refused })}` : '';
    try {
      const res = await finishTruckCountAction({ batchId, seenDestWarehouseId: destWarehouseId });
      // «Try later» = the short lots have been told to nobody yet: still owed.
      if (res.ok || !LATER.has(res.error)) update((now) => ({ ...now, finishOwed: false }));
      if (!res.ok) setMessage({ ok: false, text: refusal(res) + also });
      else if (res.closed) setMessage({ ok: refused === 0, text: ta('allIn') + also });
      else setMessage({ ok: res.left === 0 && refused === 0, text: ta('left', { n: res.left }) + also });
      router.refresh();
    } catch {
      setMessage({ ok: false, text: ta('unanswered') });
    } finally {
      setRunning(null);
    }
  }

  function retryFinish() {
    setRunning({ at: 1, of: 1 });
    return finish(0);
  }

  const result = message && (
    <div
      role="status"
      data-testid="truck-count-result"
      className={`card space-y-2 text-sm font-semibold ${message.ok ? 'border-good/40 text-good' : 'border-warn/40 text-warn'}`}
    >
      <p>{message.text}</p>
      {!message.ok && closeHref && aboard > 0 && (
        <Link href={closeHref} className="btn-secondary btn-sm">
          {ta('closeShort')}
        </Link>
      )}
      <Link href="/issue" className="btn-primary w-full" data-testid="truck-count-to-issue">
        🤝 {ta('toIssue')}
      </Link>
    </div>
  );

  if (!open) {
    return (
      result || (
        <p className="card text-sm text-ink-700" data-testid="truck-count-closed">
          {ta('closed')}
        </p>
      )
    );
  }

  // Something this phone sent has no answer: the button is for THAT, whatever is typed.
  const owed = unanswered.length > 0 || (draft.finishOwed && total === 0);
  const blocker = total === 0 && !owed ? ta('typeNumber') : null;

  return (
    <div className="space-y-3 pb-40">
      {far && (
        <p className="rounded-lg bg-warn/10 p-3 text-sm font-semibold text-warn" data-testid="truck-count-far">
          ⚠ {far.place ? ta('farPlace', { place: far.place }) : ta('far')}
        </p>
      )}
      {result}
      <p className="text-sm text-ink-700" data-testid="truck-count-aboard">
        {ta('aboard', { n: aboard })}
      </p>

      {/* A filter is never on without its box: the counter's link arrives with
          one, and on a truck of three lots nothing said why two were missing. */}
      {(active.length > 5 || query !== '') && (
        <input
          className="input"
          type="search"
          autoComplete="off"
          placeholder={ta('search')}
          aria-label={ta('search')}
          data-testid="truck-count-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}

      {crates.length > 0 && (
        <section className="card space-y-2">
          <h2 className="section-title">🧰 {ta('crates')}</h2>
          {crates.map((crate) => {
            const on = draft.crates.includes(crate.crateId);
            return (
              <div key={crate.crateId} className="space-y-1">
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 text-sm">
                    <span className="font-mono font-bold">{crate.code}</span>{' '}
                    <span className="font-semibold">{t('crate', { n: crate.n })}</span>
                  </p>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    className={`btn-sm min-h-12 min-w-20 ${on ? 'btn-primary' : 'btn-secondary'}`}
                    data-testid={`truck-crate-${crate.code}`}
                    disabled={queued.has(crate.crateId)}
                    onClick={() => {
                      setMessage(null);
                      update((now) => ({
                        ...now,
                        crates: on ? now.crates.filter((id) => id !== crate.crateId) : [...now.crates, crate.crateId],
                      }));
                    }}
                  >
                    {on ? '✓' : ta('came')}
                  </button>
                </div>
                {errors[crate.crateId] && <p className="text-xs font-semibold text-bad">{errors[crate.crateId]}</p>}
              </div>
            );
          })}
        </section>
      )}

      {shown.map((lot) => {
        const line = draft.lines[lot.lotId];
        const state = lineState(lot, line);
        const text = state.kind === 'empty' ? '' : state.kind === 'sent' ? String(state.sent.n) : state.text;
        const problem = state.kind === 'typed' ? state.problem : null;
        const red = problem !== null || state.kind === 'moved';
        const full = state.kind === 'typed' && !problem && state.short === 0;
        const locked = state.kind === 'sent' || queued.has(lot.lotId);
        const said = errors[lot.lotId] ?? (state.kind === 'moved' ? ta('stale') : null);
        return (
          <div key={lot.lotId} className="card space-y-1" data-testid="truck-count-line">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="break-words font-mono font-extrabold text-brand-700">
                  {lot.label} {lot.sub && <span className="text-xs font-semibold text-ink-500">{lot.sub}</span>}
                </p>
                <LotGoodsName className="text-sm text-ink-700" zh={lot.zh} ru={lot.ru} />
                <p className="text-xs text-ink-500">
                  {lot.arrived > 0
                    ? ta('sentArrived', { sent: lot.departed, arrived: lot.arrived, n: lot.awaiting })
                    : ta('sent', { n: lot.awaiting })}
                </p>
              </div>
              <div className="w-20 shrink-0">
                <input
                  className={`input text-center font-mono text-lg font-extrabold ${red ? '!border-bad text-bad' : ''}`}
                  inputMode="numeric"
                  autoComplete="off"
                  // Empty and never pre-filled: the number is what was COUNTED.
                  placeholder="0"
                  aria-label={t('countOf', { lot: lot.label })}
                  aria-invalid={red}
                  data-testid={`truck-count-${lot.lotId}`}
                  value={text}
                  readOnly={locked}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => type(lot, e.target.value)}
                />
              </div>
              <button
                type="button"
                className={`btn-sm min-h-12 shrink-0 font-mono ${full ? 'btn-primary' : 'btn-secondary'}`}
                aria-pressed={full}
                data-testid={`truck-count-all-${lot.lotId}`}
                disabled={locked}
                onClick={() => set(lot, full ? '' : String(lot.awaiting))}
              >
                {lot.awaiting}
              </button>
            </div>
            {problem && (
              <p className="text-xs font-semibold text-bad" data-testid="truck-count-problem">
                {problem === 'over' ? ta('over', { n: lot.awaiting }) : t('notNumber')}
              </p>
            )}
            {state.kind === 'sent' && !queued.has(lot.lotId) && (
              <p className="text-xs font-semibold text-warn" data-testid="truck-count-unanswered">
                ⏳ {errors[lot.lotId] ?? ta('lineUnanswered')}
              </p>
            )}
            {said && !problem && state.kind !== 'sent' && (
              <p className="text-xs font-semibold text-bad" data-testid="truck-count-said">
                {said}
              </p>
            )}
            {/* Never under a refusal of his own press: how much of it stands is not «N more». */}
            {state.kind === 'moved' && !errors[lot.lotId] && (typedNumber(state.text) ?? 0) > 0 && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                data-testid="truck-count-keep"
                onClick={() => set(lot, state.text)}
              >
                ✓ {t('lineKeep', { n: typedNumber(state.text) ?? 0 })}
              </button>
            )}
          </div>
        );
      })}
      {shown.length === 0 && active.length > 0 && (
        <p className="card text-sm text-ink-500">{t('notFound', { q: query.trim() })}</p>
      )}

      {done.length > 0 && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-semibold text-ink-700">✅ {ta('done', { n: done.length })}</summary>
          <ul className="mt-2 space-y-1">
            {done.map((lot) => (
              <li key={lot.lotId} className="flex justify-between gap-2">
                <span className="min-w-0 truncate">
                  <span className="font-mono font-bold">{lot.label}</span> {lot.ru ?? lot.zh}
                </span>
                <span className="shrink-0">
                  {lot.arrived} / {lot.departed}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="pb-safe fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface-raised shadow-[0_-2px_8px_rgba(0,0,0,0.06)]">
        <div className="mx-auto max-h-[70dvh] max-w-lg space-y-2 overflow-y-auto p-3 md:max-w-3xl">
          {asking ? (
            <div className="space-y-2" data-testid="truck-count-confirm">
              <p className="text-sm font-semibold">
                {ta('confirm', { truck: truckName(truck.code, truck.plate), n: total })}
              </p>
              <p className="text-xs text-ink-700">{inTransit ? ta('confirmArrival') : ta('confirmFinal')}</p>
              {shorts.length > 0 ? (
                <div className="space-y-1 rounded-lg bg-bad/10 p-2 text-sm text-bad">
                  {shorts.slice(0, 12).map((row) => (
                    <p key={row.lot.lotId} className="font-semibold">
                      {ta('short', { lot: row.lot.label, n: row.n, of: row.lot.awaiting, short: row.short })}
                    </p>
                  ))}
                  {shorts.length > 12 && <p>… +{shorts.length - 12}</p>}
                  <p className="text-xs">{ta('shortNote')}</p>
                </div>
              ) : (
                <p className="text-sm font-semibold text-good">{ta('exact')}</p>
              )}
              {far && (
                <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    data-testid="truck-count-in-yard"
                    checked={inYard}
                    onChange={(e) => setInYard(e.target.checked)}
                  />
                  {ta('inYard', { truck: truckName(truck.code, truck.plate) })}
                </label>
              )}
              <div className="flex gap-2">
                <button type="button" className="btn-secondary flex-1" onClick={() => setAsking(false)}>
                  {t('back')}
                </button>
                <button
                  type="button"
                  className="btn-primary flex-1"
                  data-testid="truck-count-yes"
                  disabled={far !== null && !inYard}
                  onClick={() => void run()}
                >
                  {ta('yes')}
                </button>
              </div>
            </div>
          ) : aboard === 0 && !owed ? (
            <button
              type="button"
              className="btn-primary w-full"
              data-testid="truck-count-finish"
              disabled={running !== null || inTransit}
              onClick={() => void retryFinish()}
            >
              ✅ {ta('finish')}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary w-full"
              data-testid="truck-count-accept"
              disabled={running !== null || (blocker !== null && !wrong)}
              // A repeat is not a new count: nothing in it is there to confirm.
              onClick={() => {
                if (wrong) showWrongNumber();
                else if (total > 0) setAsking(true);
                else void (unanswered.length > 0 ? run() : retryFinish());
              }}
            >
              {running
                ? ta('running', { at: running.at, of: running.of })
                : wrong
                  ? t('giveFix')
                  : (blocker ?? (total === 0 ? `🔄 ${ta('resend')}` : `🔢 ${ta('accept', { n: total })}`))}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
