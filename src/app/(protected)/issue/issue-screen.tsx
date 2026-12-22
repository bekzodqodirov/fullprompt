'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { TruckName } from '@/components/truck-name';
import { truckName } from '@/modules/platform/text/truck-name';
import {
  dropPending,
  keepPending,
  readPending,
  searchMarkings,
  searchOwners,
  searchParties,
  searchTrucks,
  type PendingPress,
} from '@/modules/wms/issue/counter-state';
import type { IncomingTruck } from '@/modules/wms/issue/incoming';
import type { IssueParties } from '@/modules/wms/issue/parties';
import type { IssueParty } from '@/modules/wms/issue/party';
import type { IssuedGroup } from '@/modules/wms/issue/service';
import { CounterPerson } from './counter-person';
import { DoneCard } from './done-card';
import { pressKey, readSession, travelling, writeSession } from './press-store';

interface WarehouseOption {
  id: string;
  code: string;
}

/** `/api/issue/parties`, whole. */
interface Shelf extends IssueParties {
  incoming: IncomingTruck[];
  mayAccept: boolean;
  at: string;
}

/** Rows drawn before «yana»: the search covers everybody whatever is drawn. */
const FIRST_ROWS = 60;

/** Truck chips drawn before «yana»: newest first, and a warehouse keeps leftovers of forty old trucks. */
const FIRST_TRUCKS = 8;

/** Lost answers asked about at once; the rest on the next look. */
const PENDING_ASKED = 5;

/** The chip for cargo that came on no truck of ours. */
const NO_TRUCK = 'none';

/**
 * «Yuk berish» (docs/YUK-BERISH.md §3; the owner, 2026-12-22): which trucks
 * stand here by their numbers, who is waiting off each, and — a tap away — the
 * person's cargo to be COUNTED out. The whole warehouse is read once and
 * searched on the phone, so a name typed at the counter costs no request.
 */
export function IssueScreen({ warehouses }: { warehouses: WarehouseOption[] }) {
  const t = useTranslations('issue');
  const format = useFormatter();
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [picked, setChip] = useState<string | null>(null);
  const [allChips, setAllChips] = useState(false);
  const [rows, setRows] = useState(FIRST_ROWS);
  const [open, setOpen] = useState<IssueParty | null>(null);
  /** Presses nobody answered, and what became of each: written (its groups), or never written (none). */
  const [late, setLate] = useState<{ id: string; at: string; press: PendingPress; groups: IssuedGroup[] }[]>([]);
  const asked = useRef(0);
  const inside = useRef(false);
  const [nudge, setNudge] = useState(0);
  /** Gone to «Berilganlar» while an answer travels: what is said here now nobody reads. */
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  /** The warehouse on the screen NOW: an answer about the one before it is not drawn under this one. */
  const here = useRef(warehouses[0]?.id ?? '');

  /**
   * «Hammasi», «Berish», no answer, «Orqaga» — and the person is gone from the
   * list, because everything of theirs was handed over: nothing here said so.
   * Or the press never reached the server, the cartons are in the car, and the
   * list looked as if nobody had pressed. While a person is open their own
   * screen asks.
   */
  const settle = useCallback(async (at: string) => {
    for (const press of readPending(readSession(pressKey(at))).slice(0, PENDING_ASKED)) {
      const elsewhere = () => gone.current || inside.current || here.current !== at;
      if (elsewhere()) return;
      const party = press.party.join(',');
      try {
        const res = await fetch(`/api/issue/list?warehouseId=${at}&clientIds=${party}&press=${press.id}&party=${party}`);
        if (!res.ok) return;
        const { wrote } = (await res.json()) as { wrote: IssuedGroup[] };
        if (elsewhere()) return;
        if (wrote.length === 0) {
          // Not written. The id is kept: the same press again is still one press.
          if (press.told || travelling.has(press.id)) continue;
        } else {
          const left = dropPending(readPending(readSession(pressKey(at))), press.id);
          writeSession(pressKey(at), left.length > 0 ? JSON.stringify(left) : null);
        }
        setLate((now) => [...now.filter((row) => row.id !== press.id), { id: press.id, at, press, groups: wrote }]);
      } catch {
        return;
      }
    }
  }, []);

  const load = useCallback(async (at: string) => {
    if (!at) return;
    // «Yozilmagan» holds only while the press is still owed: written since from
    // the person's own screen, the card must not contradict it.
    const owed = new Set(readPending(readSession(pressKey(at))).flatMap((press) => (press.told ? [] : [press.id])));
    setLate((now) => now.filter((row) => row.at !== at || row.groups.length > 0 || owed.has(row.id)));
    // A slow answer about the PREVIOUS warehouse must not land under the new one.
    const mine = ++asked.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/issue/parties?warehouseId=${at}`);
      const data = res.ok ? ((await res.json()) as Shelf) : null;
      if (mine !== asked.current) return;
      setFailed(data ? null : String(res.status));
      if (data) setShelf(data);
      if (data && !inside.current) void settle(at);
    } catch {
      if (mine === asked.current) setFailed('offline');
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, [settle]);

  useEffect(() => {
    // The list is fetched, so «loading» begins here: the same request again on
    // a retry and on coming back to the tab.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(warehouseId);
  }, [load, warehouseId]);

  // The phone comes out of the pocket: a colleague has been handing cargo out.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === 'visible') void load(warehouseId);
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [load, warehouseId]);

  function switchWarehouse(id: string) {
    // The same warehouse chosen again asks for nothing: emptied here, the list
    // would never come back — the request follows the CHANGE of warehouse.
    if (id === warehouseId) return;
    // Emptied BEFORE the request: people left standing under the new heading
    // are the previous warehouse's customers and phone numbers (#975).
    setShelf(null);
    setFailed(null);
    setChip(null);
    setQuery('');
    setOpen(null);
    here.current = id;
    setWarehouseId(id);
  }

  function enter(party: IssueParty) {
    inside.current = true;
    setOpen(party);
    window.scrollTo(0, 0);
  }

  const parties = shelf?.parties ?? [];
  const noTruckBoxes = parties.reduce(
    (sum, party) => sum + party.codes.reduce((s, c) => s + c.lines.reduce((x, l) => x + (l.truckId ? 0 : l.n), 0), 0),
    0,
  );
  // The truck chosen, while something of it still stands here: its last
  // customer served, the list goes back to everybody instead of to an empty
  // «bu skladda yuk yo'q» with no chip lit.
  const chip =
    picked !== null && (picked === NO_TRUCK ? noTruckBoxes > 0 : (shelf?.trucks ?? []).some((truck) => truck.id === picked))
      ? picked
      : null;

  if (open) {
    return (
      <CounterPerson
        key={`${warehouseId}|${open.key}`}
        warehouseId={warehouseId}
        party={open}
        firstTruck={chip}
        nudge={nudge}
        onLate={() => {
          setNudge((n) => n + 1);
          void load(here.current);
        }}
        onLeave={() => {
          inside.current = false;
          setOpen(null);
          setQuery('');
          void load(warehouseId);
          window.scrollTo(0, 0);
        }}
      />
    );
  }

  const searching = query.trim() !== '';
  // A plate typed into the search is a truck, exactly as its chip is.
  const named = searching ? searchTrucks(shelf?.trucks ?? [], query) : [];
  const onTruck = (party: IssueParty, truckId: string) =>
    party.codes.some((code) => code.lines.some((line) => (line.truckId ?? NO_TRUCK) === truckId));
  // Words are asked of EVERYBODY: the customer at the counter does not know
  // which truck is lit, and «topilmadi» about somebody standing here sends him home.
  const inChip = chip && !searching ? parties.filter((party) => onTruck(party, chip)) : parties;
  const byWords = searchParties(inChip, query);
  const byTruck = named.length
    ? inChip.filter((party) => !byWords.includes(party) && named.some((truck) => onTruck(party, truck.id)))
    : [];
  const shown = [...byWords, ...byTruck];
  const unclaimed = searchMarkings(shelf?.unclaimed ?? [], query);
  const incoming = shelf?.incoming ?? [];
  // …and a truck nobody accepted yet answers to its plate too.
  const incomingNamed = searching ? searchTrucks(incoming, query) : [];
  const near = searching ? incomingNamed : incoming.filter((truck) => truck.near);
  const far = searching ? [] : incoming.filter((truck) => !truck.near);
  // The customer is at the counter and his cargo is still on a truck nobody
  // accepted: «nothing found» would send him home (judge K4).
  const aboard = searching
    ? incoming.flatMap((truck) => searchOwners(truck.owners, query).map((owner) => ({ truck, owner })))
    : [];
  const boxesOf = (party: IssueParty) =>
    chip && !searching
      ? party.codes.reduce((s, c) => s + c.lines.reduce((x, l) => x + ((l.truckId ?? NO_TRUCK) === chip ? l.n : 0), 0), 0)
      : party.boxes;

  return (
    <div className="space-y-3 pb-6">
      <div className="flex flex-wrap items-center gap-2">
        {warehouses.length > 1 && (
          <div className="w-28 shrink-0">
            <select
              className="input"
              aria-label={t('warehouse')}
              data-testid="issue-warehouse"
              value={warehouseId}
              onChange={(e) => switchWarehouse(e.target.value)}
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <input
            className="input"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder={t('search')}
            aria-label={t('search')}
            data-testid="issue-search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setRows(FIRST_ROWS);
            }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
        <button
          type="button"
          className="btn-ghost btn-sm"
          data-testid="issue-refresh"
          disabled={loading}
          onClick={() => void load(warehouseId)}
        >
          🔄{' '}
          {shelf
            ? t('listAt', { time: format.dateTime(new Date(shelf.at), { hour: '2-digit', minute: '2-digit' }) })
            : t('refresh')}
        </button>
        <Link href={`/issue/berilgan?wh=${warehouseId}`} className="btn-secondary btn-sm" data-testid="issue-handed">
          🕘 {t('handedLink')}
        </Link>
      </div>

      {failed && (
        <div className="card space-y-2 border-bad/40" role="alert" data-testid="issue-list-failed">
          <p className="text-sm font-semibold text-bad">
            {failed === 'offline' ? t('listOffline') : t('listFailed', { code: failed })}
          </p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void load(warehouseId)}>
            🔄 {t('retry')}
          </button>
        </div>
      )}
      {!shelf && loading && <p className="p-2 text-sm text-ink-500">{t('loading')}</p>}

      {late
        .filter((row) => row.at === warehouseId)
        .map((row) => {
          const dismiss = () => {
            setLate((now) => now.filter((other) => other.id !== row.id));
            if (row.groups.length > 0) return;
            // Read, and it need not come back with the next refresh.
            const kept = keepPending(readPending(readSession(pressKey(row.at))), { ...row.press, told: true });
            writeSession(pressKey(row.at), JSON.stringify(kept));
          };
          if (row.groups.length > 0) {
            const boxes = row.groups.reduce((sum, group) => sum + group.boxes, 0);
            return <DoneCard key={row.id} warehouseId={row.at} done={{ replay: true, groups: row.groups, boxes }} onNext={dismiss} />;
          }
          const party = parties.find((candidate) => candidate.codes.some((code) => row.press.party.includes(code.clientId)));
          return (
            <div key={row.id} className="card space-y-2 border-bad/40" role="alert" data-testid="issue-press-lost">
              <p className="text-sm font-semibold text-bad">
                ⚠ {t(party ? 'pressLost' : 'pressLostGone', { who: row.press.who ?? '—' })}
              </p>
              <div className="flex gap-2">
                {party && (
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    data-testid="issue-press-lost-open"
                    onClick={() => {
                      dismiss();
                      enter(party);
                    }}
                  >
                    {t('pressLostOpen')}
                  </button>
                )}
                {!party && (
                  <Link href={`/issue/berilgan?wh=${row.at}`} className="btn-secondary btn-sm">
                    🕘 {t('handedLink')}
                  </Link>
                )}
                <button type="button" className="btn-secondary btn-sm" onClick={dismiss}>
                  ✕
                </button>
              </div>
            </div>
          );
        })}

      {near.length > 0 && (
        <section className="card space-y-1.5" data-testid="issue-incoming">
          <h2 className="section-title">🚚 {t('incomingTitle')}</h2>
          {near.map((truck) => (
            <IncomingRow key={truck.id} truck={truck} mayAccept={shelf!.mayAccept} />
          ))}
        </section>
      )}

      {shelf && !searching && (shelf.trucks.length > 0 || noTruckBoxes > 0) && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('trucks')} data-testid="issue-trucks">
          <TruckChip on={chip === null} onClick={() => setChip(null)}>
            {t('allTrucks')}
          </TruckChip>
          {shelf.trucks
            .filter((truck, at) => allChips || at < FIRST_TRUCKS || truck.id === chip)
            .map((truck) => (
              <TruckChip key={truck.id} on={chip === truck.id} onClick={() => setChip(chip === truck.id ? null : truck.id)}>
                🚚 <TruckName code={truck.code} plate={truck.plate} /> · {truck.boxes}
              </TruckChip>
            ))}
          {noTruckBoxes > 0 && (
            <TruckChip on={chip === NO_TRUCK} onClick={() => setChip(chip === NO_TRUCK ? null : NO_TRUCK)}>
              {t('noTruck')} · {noTruckBoxes}
            </TruckChip>
          )}
          {!allChips && shelf.trucks.length > FIRST_TRUCKS && (
            <TruckChip on={false} onClick={() => setAllChips(true)}>
              {t('showMore', { n: shelf.trucks.length - FIRST_TRUCKS })}
            </TruckChip>
          )}
        </div>
      )}

      {aboard.length > 0 && (
        <ul className="space-y-1.5" data-testid="issue-aboard">
          {aboard.slice(0, 8).map(({ truck, owner }) => (
            <li key={`${truck.id}|${owner.clientId ?? owner.code}`} className="card border-warn/40 text-sm">
              <p>
                <span className="font-mono font-extrabold text-brand-700">{owner.code}</span>{' '}
                {t('aboard', { truck: truckName(truck.code, truck.plate), n: owner.n })}
              </p>
              {shelf!.mayAccept ? (
                <Link
                  href={`/issue/mashina/${truck.id}?q=${encodeURIComponent(owner.code)}`}
                  className="btn-secondary btn-sm mt-1.5"
                  data-testid="issue-aboard-accept"
                >
                  🔢 {t('incomingAccept')}
                </Link>
              ) : (
                <p className="text-xs text-ink-500">{t('incomingOffice')}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {shelf && (
        <section className="space-y-1.5">
          {shown.length > 0 && (
            <h2 className="section-title">
              {t('waitingHere')} · {shown.length}
            </h2>
          )}
          {shown.length === 0 && aboard.length === 0 && unclaimed.length === 0 && incomingNamed.length === 0 && (
            <p className="card text-sm text-ink-500" data-testid="issue-empty">
              {searching ? t('notFound', { q: query.trim() }) : t('empty')}
            </p>
          )}
          {shown.slice(0, rows).map((party) => (
            <button
              key={party.key}
              type="button"
              data-testid="issue-party"
              className="card-tap block w-full text-left"
              onClick={() => enter(party)}
            >
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate font-semibold">{party.name}</span>
                <span className="shrink-0 font-mono text-lg font-extrabold">{boxesOf(party)}</span>
                <span className="shrink-0 text-xs text-ink-500">📦</span>
              </span>
              <span className="flex flex-wrap gap-x-3 text-sm text-ink-500">
                {party.codes.map((code) => (
                  <span key={code.clientId} className="whitespace-nowrap">
                    <span className="font-mono font-bold text-brand-700">{code.code}</span>
                    {party.codes.length > 1 && ` ${code.boxes}`}
                  </span>
                ))}
                {party.phones[0] && <span className="whitespace-nowrap">{party.phones[0]}</span>}
              </span>
            </button>
          ))}
          {shown.length > rows && (
            <button type="button" className="btn-secondary w-full" onClick={() => setRows(rows + FIRST_ROWS)}>
              {t('showMore', { n: shown.length - rows })}
            </button>
          )}
        </section>
      )}

      {unclaimed.length > 0 && (
        <section className="card space-y-1" data-testid="issue-unclaimed">
          <h2 className="section-title">❓ {t('unclaimedHere')}</h2>
          <p className="text-xs text-ink-500">{t('unclaimedHint')}</p>
          {unclaimed.map((row) => (
            <Link
              key={row.receiptId}
              href={`/receipts/${row.receiptId}`}
              className="flex min-h-11 items-center justify-between gap-2 border-t border-line py-1.5 text-sm"
            >
              <span className="min-w-0 break-words font-mono font-bold">{row.marking}</span>
              <span className="shrink-0 text-ink-500">{t('boxesN', { n: row.boxes })} →</span>
            </Link>
          ))}
        </section>
      )}

      {far.length > 0 && (
        <details className="card" data-testid="issue-far">
          <summary className="cursor-pointer text-sm font-semibold text-ink-700">
            {t('incomingFar', { n: far.length })}
          </summary>
          <div className="mt-2 space-y-1.5">
            {far.map((truck) => (
              <IncomingRow key={truck.id} truck={truck} mayAccept={shelf!.mayAccept} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function TruckChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-testid="issue-truck-chip"
      className={`btn-sm max-w-full ${on ? 'btn-primary' : 'btn-secondary'}`}
      onClick={onClick}
    >
      <span className="min-w-0">{children}</span>
    </button>
  );
}

function IncomingRow({ truck, mayAccept }: { truck: IncomingTruck; mayAccept: boolean }) {
  const t = useTranslations('issue');
  const words = (
    <>
      {/* As wide as its name: a long plate sends the link to a line of its own. */}
      <span className="max-w-full">
        <span className="font-mono font-extrabold">
          <TruckName code={truck.code} plate={truck.plate} />
        </span>{' '}
        <span className="whitespace-nowrap text-ink-500">· {t('boxesN', { n: truck.awaiting })}</span>
      </span>
      <span className="ml-auto font-semibold text-brand-700">{mayAccept ? `${t('incomingAccept')} →` : ''}</span>
    </>
  );
  return mayAccept ? (
    <Link
      href={`/issue/mashina/${truck.id}`}
      className="flex min-h-11 flex-wrap items-center gap-x-2 border-t border-line py-1.5 text-sm first-of-type:border-t-0"
      data-testid={`issue-incoming-${truck.code}`}
    >
      {words}
    </Link>
  ) : (
    <div className="flex min-h-11 flex-wrap items-center gap-x-2 border-t border-line py-1.5 text-sm">{words}</div>
  );
}
