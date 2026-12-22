'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { v4 as uuidv4 } from 'uuid';
import { LotGoodsName } from '@/components/lot-goods-name';
import { TruckName } from '@/components/truck-name';
import { truckName } from '@/modules/platform/text/truck-name';
import type { CounterFacts } from '@/modules/wms/issue/counter';
import {
  addScan,
  allFilled,
  clearLines,
  dropPending,
  dropScans,
  fillLines,
  keepCount,
  keepPending,
  lineCount,
  lineProblem,
  lineText,
  moveRest,
  NOTHING_TYPED,
  pendingOf,
  pressGroups,
  pressTotals,
  readPending,
  restOnAnotherLine,
  sendingOf,
  sendingWritten,
  settlePress,
  shelfAfter,
  typeCount,
  type PendingPress,
  type Sending,
  type Typed,
} from '@/modules/wms/issue/counter-state';
import type { IssueParty, PartyCode, PartyLine } from '@/modules/wms/issue/party';
import type { IssuedGroup } from '@/modules/wms/issue/service';
import { issueCargoAction, type IssueActionResult } from './actions';
import { CounterScanner } from './counter-scanner';
import { DoneCard, type DonePress } from './done-card';
import { pressKey, readSession, showWrongNumber, travelling, writeSession } from './press-store';

const NO_TRUCK = 'none';

/** Refusals about the moment: they say nothing about an earlier sending of the same press. */
const LATER = new Set(['busy_retry', 'server_behind', 'unauthenticated', 'forbidden']);

/** Per phone, per warehouse: who last TOOK cargo here under another name (judge K9). */
const lastKey = (warehouseId: string) => `issue:last:${warehouseId}`;

/** `/api/issue/list`: the counter's facts, and what the unanswered press named in the address wrote. */
interface Answer extends CounterFacts {
  wrote: IssuedGroup[];
}

/**
 * One person at the counter (docs/YUK-BERISH.md §3): every code of theirs,
 * grouped by the truck it came on, a number to type beside each lot — «odatda
 * sanab tarqatyabti» — and one press for all of it.
 */
export function CounterPerson({
  warehouseId,
  party,
  firstTruck,
  nudge,
  onLeave,
  onLate,
}: {
  warehouseId: string;
  party: IssueParty;
  /** The truck chip the list stood on: that truck's cargo leads. */
  firstTruck: string | null;
  /** Counts the presses that ended after their own screen was left. */
  nudge: number;
  onLeave: () => void;
  /** A press ended after the keeper went back — written, refused or lost: the list asks and says which. */
  onLate: () => void;
}) {
  const t = useTranslations('issue');
  const format = useFormatter();
  const [facts, setFacts] = useState<CounterFacts | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [typed, setTyped] = useState<Typed>(NOTHING_TYPED);
  // What the numbers are NOW, for a scanner that reads two cartons between two
  // renders: from the state alone the second read would forget the first.
  const latest = useRef<Typed>(NOTHING_TYPED);
  const change = (next: Typed) => {
    latest.current = next;
    setTyped(next);
  };
  const [personName, setPersonName] = useState(party.name);
  const [personPhone, setPersonPhone] = useState(party.phones[0] ?? '');
  const [editing, setEditing] = useState(false);
  const [last, setLast] = useState<{ name: string; phone: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The lines of the press on its way: not to be edited under it. */
  const [locked, setLocked] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<DonePress | null>(null);
  const pending = useRef<PendingPress | null>(null);
  const sendingNow = useRef(false);
  const here = useRef(true);
  /** Sendings nobody answered: the one that was written took ITS numbers out, not what is typed by now. */
  const unanswered = useRef<Sending[]>([]);
  const clientIds = party.codes.map((code) => code.clientId).join(',');

  /** The press this phone still owes an answer about — remembered beyond this screen. */
  const remember = useCallback(
    (next: PendingPress | null) => {
      const key = pressKey(warehouseId);
      const rows = readPending(readSession(key));
      const kept = next ? keepPending(rows, next) : pending.current ? dropPending(rows, pending.current.id) : rows;
      writeSession(key, kept.length > 0 ? JSON.stringify(kept) : null);
      pending.current = next;
    },
    [warehouseId],
  );

  /** Written after all, as the server tells it: its own numbers leave the boxes, the rest stay typed. */
  const settleWritten = useCallback((groups: readonly IssuedGroup[], shelf: readonly PartyCode[]) => {
    const written = new Set(groups.map((group) => group.clientId));
    const sent = sendingWritten(unanswered.current, groups);
    const next = sent
      ? settlePress(latest.current, sent)
      : // Nothing remembered (the screen was opened again): the codes it names.
        clearLines(latest.current, shelf.filter((code) => written.has(code.clientId)).flatMap((code) => code.lines));
    unanswered.current = [];
    latest.current = next;
    setTyped(next);
  }, []);

  const load = useCallback(async () => {
    try {
      // While a press is on its way its own answer is the one to wait for.
      const press = sendingNow.current ? null : pending.current;
      const about = press ? `&press=${press.id}&party=${press.party.join(',')}` : '';
      const res = await fetch(`/api/issue/list?warehouseId=${warehouseId}&clientIds=${clientIds}${about}`);
      if (!res.ok) {
        setFailed(String(res.status));
        return;
      }
      const answer = (await res.json()) as Answer;
      // A press left meanwhile, and this may or may not know of it already: its
      // own answer reads the shelf again, and never takes one press off twice.
      if (sendingNow.current) return;
      setFacts(answer);
      setFailed(null);
      if (press && pending.current?.id === press.id && answer.wrote.length > 0) {
        // It HAD been written: said here, before he counts the cartons again.
        remember(null);
        settleWritten(answer.wrote, party.codes);
        setError(null);
        setDone({ replay: true, groups: answer.wrote, boxes: answer.wrote.reduce((sum, g) => sum + g.boxes, 0) });
      }
    } catch {
      setFailed('offline');
    }
  }, [warehouseId, clientIds, remember, settleWritten, party.codes]);

  useEffect(() => {
    // What stands here and what this phone remembers, read once per person.
    pending.current = pendingOf(readPending(readSession(pressKey(warehouseId))), clientIds.split(','));
    void load();
    try {
      const raw = readSession(lastKey(warehouseId));
      const stored = raw ? (JSON.parse(raw) as { name?: unknown; phone?: unknown }) : null;
      if (stored && typeof stored.name === 'string') {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setLast({ name: stored.name, phone: typeof stored.phone === 'string' ? stored.phone : '' });
      }
    } catch {
      // A value nobody of ours wrote: no chip.
    }
  }, [load, warehouseId, clientIds]);

  useEffect(() => {
    // The press he left travelling has ended, and he is standing in front of
    // the same person again: this screen asks what became of it.
    if (nudge > 0) void load();
  }, [nudge, load]);

  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  useEffect(() => {
    const again = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [load]);

  // The list's own numbers until the fresh ones arrive; a code whose cargo is
  // all gone simply has no lines left.
  const codes: PartyCode[] = party.codes.map((code) => {
    const fresh = facts?.codes.find((c) => c.clientId === code.clientId);
    return facts ? { ...code, lines: fresh?.lines ?? [], boxes: (fresh?.lines ?? []).reduce((s, l) => s + l.n, 0) } : code;
  });
  const lines = codes.flatMap((code) => code.lines);
  const truckIds = [...new Set(lines.map((line) => line.truckId ?? NO_TRUCK))];
  const order = facts?.trucks.map((truck) => truck.id) ?? truckIds;
  const rank = (id: string) => (id === firstTruck ? -1 : id === NO_TRUCK ? order.length : order.indexOf(id));
  truckIds.sort((a, b) => rank(a) - rank(b));
  const truckOf = (id: string | null) => facts?.trucks.find((truck) => truck.id === id) ?? null;

  const totals = pressTotals(typed, lines);
  const wrong = lines.some((line) => lineProblem(typed, line) !== null);
  const nameMissing = personName.trim().length < 2;
  const blocker = wrong ? t('giveFix') : totals.boxes === 0 ? t('giveNothing') : nameMissing ? t('giveNoName') : null;
  const owing = (facts?.codes ?? []).filter((code) => code.debtUsd > 0.009);
  const later = (facts?.codes ?? []).filter((code) => code.deferredUsd > 0.009);
  const codeOf = (clientId: string) => codes.find((c) => c.clientId === clientId)?.code ?? '';
  const money = (n: number) => format.number(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function refusal(res: Extract<IssueActionResult, { ok: false }>): string {
    const detail = res.detail ?? {};
    const have = Number(detail.have ?? 0);
    // A literal map (#163), exhaustive over the service's own refusals (#906).
    switch (res.error) {
      case 'changed':
        return typeof detail.at === 'string'
          ? t('err.changedBy', {
              lot: lotLabel(detail.lotId),
              name: String(detail.by ?? '—'),
              time: format.dateTime(new Date(detail.at), { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }),
              gave: Number(detail.gave ?? 0),
              have,
            })
          : t('err.changed', { lot: lotLabel(detail.lotId), have });
      case 'not_enough':
        return t('err.changed', { lot: lotLabel(detail.lotId), have });
      case 'box_not_available':
        return t('err.box_not_available', { lot: lotLabel(detail.lotId) });
      case 'press_undone':
        return t('err.press_undone');
      case 'wrong_client':
        return t('err.wrong_client');
      case 'nothing_chosen':
        return t('giveNothing');
      case 'too_many':
        return t('err.too_many', { max: Number(detail.max ?? 0) });
      case 'press_mismatch':
      case 'validation':
        return t('err.validation');
      case 'busy_retry':
        return t('err.busy_retry');
      case 'unauthenticated':
        return t('err.unauthenticated');
      case 'forbidden':
        return t('err.forbidden');
      case 'server_behind':
        return t('err.server_behind');
    }
  }

  /** «GS555-A» of the line a refusal is about — the shelf may hold a dozen. */
  function lotLabel(lotId: unknown): string {
    for (const code of codes) {
      const line = code.lines.find((candidate) => candidate.lotId === lotId);
      if (line) return `${code.code}-${line.letter ?? ''}`;
    }
    return '—';
  }

  async function give() {
    if (blocker || sending) return;
    setSending(true);
    sendingNow.current = true;
    setError(null);
    // An unanswered press of this person is ASKED about again; its codes and
    // today's go together, because the code it emptied may be gone from here.
    const press: PendingPress = {
      id: pending.current?.id ?? uuidv4(),
      party: [...new Set([...(pending.current?.party ?? []), ...party.codes.map((code) => code.clientId)])],
      who: `${party.codes.map((code) => code.code).join(', ')} · ${party.name}`,
    };
    remember(press);
    const posted = latest.current;
    const groups = pressGroups(posted, codes);
    setLocked(new Set(lines.filter((line) => lineCount(posted, line.key)).map((line) => line.key)));
    let res: IssueActionResult;
    travelling.add(press.id);
    try {
      res = await issueCargoAction({
        pressId: press.id,
        warehouseId,
        party: press.party,
        personName: personName.trim(),
        personPhone: personPhone.trim(),
        groups,
      });
    } catch {
      // No answer: it may have been written. The id is kept, so the next press
      // of this person asks about THIS one instead of counting out again.
      travelling.delete(press.id);
      unanswered.current = [...unanswered.current, sendingOf(posted, groups)];
      if (!here.current) return onLate();
      setError(t('err.offline'));
      setSending(false);
      setLocked(new Set());
      sendingNow.current = false;
      return;
    }
    travelling.delete(press.id);
    // He went back while it travelled. Whatever it did stays on this phone's
    // list of unanswered presses, and the list asks and says it.
    if (!here.current) return onLate();
    setSending(false);
    setLocked(new Set());
    sendingNow.current = false;
    if (!res.ok) {
      setError(refusal(res));
      if (!LATER.has(res.error)) unanswered.current = [];
      remember(res.error === 'press_undone' ? null : { ...press, told: unanswered.current.length === 0 });
      if (res.error === 'box_not_available') change(dropScans(latest.current, String(res.detail?.boxIds ?? '').split(',')));
      if (['changed', 'not_enough', 'box_not_available', 'wrong_client', 'press_undone'].includes(res.error)) void load();
      return;
    }
    remember(null);
    if (personName.trim() !== party.name) {
      writeSession(lastKey(warehouseId), JSON.stringify({ name: personName.trim(), phone: personPhone.trim() }));
    }
    setDone(res);
    if (res.replay) settleWritten(res.groups, codes);
    else {
      unanswered.current = [];
      change(settlePress(latest.current, posted));
      setFacts((now) => now && { ...now, codes: now.codes.map((code) => ({ ...code, lines: shelfAfter(code.lines, posted) })) });
    }
    setScanning(false);
    window.scrollTo(0, 0);
    void load();
  }

  const lineProps = {
    typed,
    locked,
    onType: (line: PartyLine, text: string) => change(typeCount(latest.current, line, text)),
    onKeep: (line: PartyLine) => change(keepCount(latest.current, line)),
  };
  const held = (wanted: readonly PartyLine[]) => wanted.some((line) => locked.has(line.key));
  const fill = (wanted: readonly PartyLine[]) =>
    change(allFilled(latest.current, wanted) ? clearLines(latest.current, wanted) : fillLines(latest.current, wanted));

  return (
    <div className="space-y-3 pb-48">
      <button type="button" className="btn-ghost btn-sm" data-testid="issue-back" onClick={onLeave}>
        ← {t('back')}
      </button>

      {done && <DoneCard warehouseId={warehouseId} done={done} onNext={onLeave} />}

      <div className="card space-y-1.5" data-testid="issue-person">
        <p className="break-words text-lg font-bold">{party.name}</p>
        <p className="flex flex-wrap gap-x-3 text-sm">
          {codes.map((code) => (
            <span key={code.clientId} className="whitespace-nowrap">
              <span className="font-mono font-extrabold text-brand-700">{code.code}</span>{' '}
              <span className="text-ink-500">{t('boxesN', { n: code.boxes })}</span>
            </span>
          ))}
        </p>
        {party.phones.length > 0 && (
          <p className="flex flex-wrap gap-x-3 text-sm text-ink-700">
            {party.phones.map((phone) => (
              <a key={phone} href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="whitespace-nowrap underline">
                {phone}
              </a>
            ))}
          </p>
        )}
        {owing.length > 0 && (
          <p className="text-sm font-semibold text-bad" data-testid="issue-debt">
            {codes.length === 1
              ? t('debt', { amount: money(owing[0]!.debtUsd) })
              : owing
                  .map((code) => t('debtCode', { code: codeOf(code.clientId), amount: money(code.debtUsd) }))
                  .join(' · ')}
          </p>
        )}
        {later.length > 0 && (
          <p className="text-sm text-ink-700" data-testid="issue-debt-later">
            ⏳{' '}
            {codes.length === 1
              ? t('debtLater', { amount: money(later[0]!.deferredUsd) })
              : later.map((code) => t('debtLaterCode', { code: codeOf(code.clientId), amount: money(code.deferredUsd) })).join(' · ')}
          </p>
        )}
        {(facts?.today ?? []).slice(0, 5).map((row) => (
          <p key={`${row.clientId}|${row.at}`} className="text-sm text-ink-700" data-testid="issue-today">
            {t('today', {
              code: codeOf(row.clientId),
              n: row.boxes,
              time: format.dateTime(new Date(row.at), { hour: '2-digit', minute: '2-digit' }),
              name: row.byName,
            })}
          </p>
        ))}
        {(facts?.compensated.length ?? 0) > 0 && (
          <p className="rounded-lg bg-warn/10 p-2 text-sm font-semibold text-warn" data-testid="issue-compensated">
            {t('compensatedFound', { receipts: facts!.compensated.map((row) => row.receiptNumber).join(', ') })}
          </p>
        )}
      </div>

      {failed && (
        <div className="card space-y-2 border-bad/40" role="alert">
          <p className="text-sm font-semibold text-bad">
            {failed === 'offline' ? t('listOffline') : t('listFailed', { code: failed })}
          </p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
            🔄 {t('retry')}
          </button>
        </div>
      )}

      {facts && lines.length === 0 && !done && (
        <p className="card text-sm text-ink-500" data-testid="issue-nothing-left">
          {t('nothingLeft')}
        </p>
      )}
      {/* With nothing left to give there is no bar, and the bar is where a
          refusal is read. */}
      {error && lines.length === 0 && (
        <p className="card border-bad/40 text-sm font-semibold text-bad" role="alert" data-testid="issue-error">
          {error}
        </p>
      )}

      {lines.length > 0 && (
        <>
          {!party.sure && <p className="px-1 text-xs text-ink-500">{t('unsure')}</p>}
          {party.sure && truckIds.length > 1 && (
            <FillButton
              testId="issue-everything"
              disabled={held(lines)}
              on={allFilled(typed, lines)}
              onClick={() => fill(lines)}
              label={t('everything', { n: lines.reduce((s, l) => s + l.n, 0) })}
            />
          )}
          {truckIds.map((id) => {
            const here = codes
              .map((code) => ({ code, lines: code.lines.filter((line) => (line.truckId ?? NO_TRUCK) === id) }))
              .filter((entry) => entry.lines.length > 0);
            const all = here.flatMap((entry) => entry.lines);
            const truck = truckOf(id);
            return (
              <section key={id} className="card space-y-2" data-testid="issue-truck">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="min-w-0 font-mono text-base font-extrabold">
                    {truck ? (
                      <>
                        🚚 <TruckName code={truck.code} plate={truck.plate} />
                      </>
                    ) : id === NO_TRUCK ? (
                      t('noTruck')
                    ) : (
                      '🚚 …'
                    )}
                  </h2>
                  {/* One line in the truck has its own «Hammasi» beside the box. */}
                  {all.length > 1 && (party.sure || here.length === 1) && (
                    <FillButton
                      testId="issue-truck-all"
                      disabled={held(all)}
                      on={allFilled(typed, all)}
                      onClick={() => fill(all)}
                      label={t('truckAll', { n: all.reduce((s, l) => s + l.n, 0) })}
                    />
                  )}
                </div>
                {here.map(({ code, lines: mine }) => (
                  <div key={code.clientId} className="space-y-1.5 border-t border-line pt-2">
                    {/* The code is on every line already; it gets a heading only
                        where the heading says more — whose it is when the names
                        differ, or one press for several of its lines. */}
                    {codes.length > 1 && (!party.sure || (here.length > 1 && mine.length > 1)) && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="font-mono font-extrabold text-brand-700">{code.code}</span>{' '}
                          {!party.sure && <span className="text-sm text-ink-500">{code.name}</span>}
                        </span>
                        {here.length > 1 && mine.length > 1 && (
                          <FillButton
                            testId={`issue-code-all-${code.code}`}
                            disabled={held(mine)}
                            on={allFilled(typed, mine)}
                            onClick={() => fill(mine)}
                            label={t('codeAll', { code: code.code, n: mine.reduce((s, l) => s + l.n, 0) })}
                          />
                        )}
                      </div>
                    )}
                    {mine
                      .filter((line) => !line.crateId)
                      .map((line) => {
                        const rest = restOnAnotherLine(typed, line, code.lines);
                        const from = rest ? truckOf(rest.line.truckId) : null;
                        return (
                          <LineRow
                            key={line.key}
                            {...lineProps}
                            code={code.code}
                            line={line}
                            onAll={() => fill([line])}
                            rest={
                              rest && (
                                <button
                                  type="button"
                                  className="btn-secondary btn-sm"
                                  data-testid="issue-rest"
                                  disabled={held([line, rest.line])}
                                  onClick={() => change(moveRest(latest.current, line, rest))}
                                >
                                  {t('takeRest', { n: rest.n, truck: from ? truckName(from.code, from.plate) : t('noTruck') })}
                                </button>
                              )
                            }
                          />
                        );
                      })}
                    {[...new Set(mine.flatMap((line) => line.crateId ?? []))].map((crateId) => {
                      const inside = mine.filter((line) => line.crateId === crateId);
                      return (
                        <CrateRow
                          key={crateId}
                          {...lineProps}
                          code={code.code}
                          lines={inside}
                          onTick={() => fill(inside)}
                          onAll={(line) => fill([line])}
                        />
                      );
                    })}
                  </div>
                ))}
              </section>
            );
          })}

          <section className="card space-y-2">
            <button
              type="button"
              className="flex min-h-11 w-full items-center justify-between text-left font-semibold"
              aria-expanded={scanning}
              data-testid="issue-scanner-open"
              onClick={() => setScanning(!scanning)}
            >
              <span>📷 {t('scanner')}</span>
              <span aria-hidden>{scanning ? '▴' : '▾'}</span>
            </button>
            {scanning && (
              <CounterScanner
                warehouseId={warehouseId}
                clientIds={clientIds}
                keys={new Set(lines.map((line) => line.key))}
                onBoxes={(found) => {
                  let next = latest.current;
                  let added = 0;
                  for (const { key, box } of found) {
                    const line = lines.find((candidate) => candidate.key === key);
                    if (!line) continue;
                    const step = addScan(next, line, box);
                    next = step.typed;
                    if (!step.repeated) added += 1;
                  }
                  change(next);
                  return added;
                }}
              />
            )}
          </section>
        </>
      )}

      {/* After a press the next thing is «Keyingi mijoz»; the bar comes back
          with the next number typed for this person. */}
      {lines.length > 0 && !(done && totals.boxes === 0 && !wrong && !error) && (
        <div className="pb-safe fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface-raised shadow-[0_-2px_8px_rgba(0,0,0,0.06)]">
          <div className="mx-auto max-w-lg space-y-2 p-3 md:max-w-3xl">
            {error && (
              <p className="max-h-24 overflow-y-auto rounded-lg bg-bad/10 p-2 text-sm font-semibold text-bad" role="alert" data-testid="issue-error">
                {error}
              </p>
            )}
            {editing ? (
              <div className="grid grid-cols-2 gap-2">
                <input
                  className="input-sm"
                  aria-label={t('receiverName')}
                  placeholder={t('receiverName')}
                  data-testid="issue-person-name"
                  value={personName}
                  onChange={(e) => setPersonName(e.target.value)}
                />
                <input
                  className="input-sm"
                  type="tel"
                  aria-label={t('receiverPhone')}
                  placeholder={t('receiverPhone')}
                  data-testid="issue-person-phone"
                  value={personPhone}
                  onChange={(e) => setPersonPhone(e.target.value)}
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <button
                  type="button"
                  className="btn-ghost btn-sm min-w-0 max-w-full !justify-start"
                  data-testid="issue-receiver"
                  onClick={() => setEditing(true)}
                >
                  <span className="min-w-0 truncate">
                    🙋 {t('receiver')}: <b>{personName || '—'}</b>
                    {personPhone && ` · ${personPhone}`}
                  </span>
                  <span className="shrink-0">✏️</span>
                </button>
                {last && last.name !== personName && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm min-w-0 max-w-full"
                    data-testid="issue-last-receiver"
                    onClick={() => {
                      setPersonName(last.name);
                      setPersonPhone(last.phone);
                    }}
                  >
                    <span className="min-w-0 truncate">🚚 {t('lastReceiver', { name: last.name })}</span>
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              className="btn-primary w-full"
              data-testid="issue-give"
              // A wrong number may be a screen away from this bar, so the button
              // stays pressable for it and takes the keeper there.
              disabled={sending || (blocker !== null && !wrong)}
              onClick={() => (wrong ? showWrongNumber() : void give())}
            >
              {sending
                ? t('giving')
                : (blocker ??
                  `🤝 ${
                    totals.crates > 0
                      ? t('giveCrates', { n: totals.boxes, crates: totals.crates })
                      : t('give', { n: totals.boxes })
                  }`)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function FillButton({
  on,
  onClick,
  label,
  testId,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  testId: string;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      className={`btn-sm ${on ? 'btn-primary' : 'btn-secondary'}`}
      data-testid={testId}
      onClick={onClick}
    >
      {on ? '✓ ' : ''}
      {label}
    </button>
  );
}

interface TypeProps {
  typed: Typed;
  locked: ReadonlySet<string>;
  onType: (line: PartyLine, text: string) => void;
  onKeep: (line: PartyLine) => void;
}

/** The box a number is typed into, with the «Hammasi» beside it — thumb-sized both. */
function CountBox({
  typed,
  locked,
  onType,
  line,
  label,
  onAll,
}: Omit<TypeProps, 'onKeep'> & { line: PartyLine; label: string; onAll: () => void }) {
  const t = useTranslations('issue');
  const n = lineCount(typed, line.key);
  const problem = lineProblem(typed, line);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div className="w-20">
        <input
          className={`input text-center font-mono text-lg font-extrabold ${problem ? '!border-bad text-bad' : ''}`}
          inputMode="numeric"
          autoComplete="off"
          aria-label={t('countOf', { lot: label })}
          aria-invalid={problem !== null}
          placeholder="0"
          data-testid={`issue-count-${line.key}`}
          // A scan shows its number in the box; typing takes over from there.
          value={lineText(typed, line.key)}
          readOnly={locked.has(line.key)}
          onFocus={(e) => e.target.select()}
          onChange={(e) => onType(line, e.target.value)}
        />
      </div>
      <button
        type="button"
        className={`btn-sm min-h-12 ${n === line.n ? 'btn-primary' : 'btn-secondary'}`}
        aria-pressed={n === line.n}
        disabled={locked.has(line.key)}
        data-testid={`issue-all-${line.key}`}
        onClick={onAll}
      >
        {t('all')}
      </button>
    </div>
  );
}

function ProblemWords({ typed, line }: { typed: Typed; line: PartyLine }) {
  const t = useTranslations('issue');
  if (lineProblem(typed, line) === 'not_a_number') return t('notNumber');
  const was = typed.base[line.key] ?? line.n;
  // A colleague handed some of it out meanwhile, or he typed more than there is.
  return was > line.n ? t('lineMoved', { was, n: line.n }) : t('onlyN', { n: line.n });
}

function Problem({ typed, line, onKeep }: Pick<TypeProps, 'typed' | 'onKeep'> & { line: PartyLine }) {
  const t = useTranslations('issue');
  const problem = lineProblem(typed, line);
  if (!problem) return null;
  return (
    <>
      <span className="text-xs font-semibold text-bad" data-testid="issue-line-problem">
        <ProblemWords typed={typed} line={line} />
      </span>
      {/* The same number typed again fires nothing in a browser: this says it. */}
      {problem === 'moved' && (
        <button type="button" className="btn-secondary btn-sm" data-testid="issue-line-keep" onClick={() => onKeep(line)}>
          ✓ {t('lineKeep', { n: lineCount(typed, line.key) ?? 0 })}
        </button>
      )}
    </>
  );
}

function LineRow({
  code,
  line,
  rest,
  onAll,
  ...type
}: TypeProps & { code: string; line: PartyLine; rest: React.ReactNode; onAll: () => void }) {
  const t = useTranslations('issue');
  const label = `${code}-${line.letter ?? ''}`;
  return (
    <div className="space-y-1 border-t border-line pt-2 first:border-t-0 first:pt-0" data-testid="issue-line">
      {/* What it is on its own line, the number under it: side by side the box
          and the button leave a phone 115 px for the lot and its goods, and
          the first draft drew «200 ta» underneath the box. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 basis-full items-baseline gap-1.5 md:flex-1 md:basis-0">
          <span className="shrink-0 font-mono font-extrabold text-brand-700">{label}</span>
          <LotGoodsName className="text-sm text-ink-700" zh={line.zh} ru={line.ru} />
        </div>
        <span className="min-w-0 flex-1 whitespace-nowrap text-sm font-semibold md:flex-none">{t('available', { n: line.n })}</span>
        <CountBox {...type} line={line} label={label} onAll={onAll} />
      </div>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        <Problem typed={type.typed} line={line} onKeep={type.onKeep} />
        {rest}
      </div>
    </div>
  );
}

/** A crate is ONE place: ticked whole, or opened and counted from inside (judge K1). */
function CrateRow({
  code,
  lines,
  onTick,
  onAll,
  ...type
}: TypeProps & { code: string; lines: PartyLine[]; onTick: () => void; onAll: (line: PartyLine) => void }) {
  const t = useTranslations('issue');
  const n = lines.reduce((sum, line) => sum + line.n, 0);
  const on = allFilled(type.typed, lines);
  const wrong = lines.find((line) => lineProblem(type.typed, line) !== null);
  return (
    <div className="space-y-1.5 border-t border-line pt-2" data-testid="issue-crate">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm">
          🧰 <span className="font-mono font-bold">{lines[0]!.crateCode}</span>{' '}
          <span className="font-semibold">{t('crate', { n })}</span>
        </p>
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          className={`btn-sm min-h-12 min-w-20 ${on ? 'btn-primary' : 'btn-secondary'}`}
          data-testid={`issue-crate-${lines[0]!.crateCode}`}
          disabled={lines.some((line) => type.locked.has(line.key))}
          onClick={onTick}
        >
          {on ? '✓' : t('crateTake')}
        </button>
      </div>
      {/* Somebody opened it on another phone. The number is inside the fold;
          what is wrong is said on the crate's own face. */}
      {wrong && (
        <p className="text-xs font-semibold text-bad" data-testid="issue-crate-problem">
          <ProblemWords typed={type.typed} line={wrong} />
        </p>
      )}
      <details className="rounded-lg bg-surface-sunken px-2 py-1.5">
        <summary className="cursor-pointer text-xs text-ink-700">{t('crateInside')}</summary>
        <div className="mt-2 space-y-2">
          {lines.map((line) => (
            <LineRow key={line.key} {...type} code={code} line={line} rest={null} onAll={() => onAll(line)} />
          ))}
        </div>
      </details>
    </div>
  );
}
