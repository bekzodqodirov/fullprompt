'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LightboxImg } from '@/components/lightbox-img';
import { DensityBadge } from '@/components/density-badge';
import { submitPlanAction } from '../actions';
import { codeIdentity } from '@/modules/wms/labels/code-identity';
import { QrlessChip } from '@/components/qrless-chip';
import { LotCheckChip } from '@/components/lot-check-chip';
import { LotGoodsName } from '@/components/lot-goods-name';
import { chipFace, type CheckFilter, type LotCheckState } from '@/modules/wms/receipts/lot-check-face';
import { TaxRefundChip } from '@/components/tax-refund-chip';
import { NotReadyChip } from '@/components/not-ready-chip';
import type { OwesStep } from '@/modules/wms/planning/readiness';
import { TruckName } from '@/components/truck-name';
import { labelList, TruckLabels } from '@/components/truck-labels';
import { addSums, factoryPickKey, type FactoryOwner, type OpenFactoryTrip } from '@/modules/wms/planning/factory-view';
import { FactoryPicks, pickableLoads } from './factory-picks';
import { editorRowShown, filterActive, type EditorFilterRow } from '@/modules/wms/planning/editor-filter';

interface WarehouseOption {
  id: string;
  code: string;
}
interface PresetOption {
  id: string;
  name: string;
  maxKg: number;
  maxM3: number;
}
interface StockLot {
  lotId: string;
  letter: string | null;
  productNameZh: string;
  /** As the lists show it: a standing tarkib's «first +N», else the lot's own (`plannableStock`). */
  productNameRu: string | null;
  clientCode: string | null;
  marking: string | null;
  available: number;
  perBoxKg: number;
  perBoxM3: number;
  /** Null for a lot only on the road: it has stood here no days at all. */
  daysInStock: number | null;
  photoId: string | null;
  /**
   * Which truck(s) brought it here, as printed (`arrivalLabel`: «KAS-012
   * [01A123BC]», a factory trip's «ZR-… [plate] · factory») — empty for a
   * walk-in. An array since 2026-12-10 (one nowrap unit per truck); a string
   * in a snapshot the service worker cached before it (`labelList`).
   */
  arrival: string[] | string;
  /** Of `available`, the QR-siz cartons (0112); absent in a snapshot cached before it. */
  qrless?: number;
  /**
   * «Yuk ma'lumoti tekshirildi» (0123). Optional: a snapshot the service
   * worker cached before it lacks it, and absent draws no chip — never ❓.
   */
  check?: LotCheckState;
  receiptId?: string;
  /**
   * «🧾 Tax refund» (0153): the lot's prixod is marked. Optional: a snapshot
   * cached before it lacks it, and absent draws no chip.
   */
  taxRefund?: boolean;
  /**
   * Yo'ldagi yuk (docs/YOLDAGI-YUK.md §4): cartons of this lot on a truck bound
   * here, less what approved plans already owe — present only when the box is
   * ticked and the lot has any. A lot ONLY on the road has `available: 0`.
   */
  road?: { free: number; trucks: RoadTruckView[] };
}
interface RoadTruckView {
  code: string;
  /** Beside the code (2026-12-10); absent from a snapshot cached before it. */
  plate?: string | null;
  state: 'gate' | 'road' | 'unknown';
  eta: string | null;
}
interface FactoryTripView {
  code: string;
  /** The trip's truck plate (2026-12-10); absent from a snapshot cached before it. */
  plate?: string | null;
  status: string;
  lines: { owner: string; goods: string; boxes: number }[];
}

/** What a row may take: the shelf, and the road's free part while the box is ticked. */
export function takeMax(lot: Pick<StockLot, 'available' | 'road'>, road: boolean): number {
  return lot.available + (road ? (lot.road?.free ?? 0) : 0);
}
interface StockCrate {
  crateId: string;
  code: string;
  kind: string;
  clientCode: string | null;
  boxCount: number;
  kg: number;
  m3: number;
  daysInStock: number;
  /** As `StockLot.arrival` — every member lot's trucks, once each. */
  arrival: string[] | string;
  /** Its member lots and how many are checked / asked (0123); absent = no badge. */
  lotsTotal?: number;
  lotsChecked?: number;
  lotsAsked?: number;
  /** The prixods inside; absent from a snapshot cached before 0181. */
  receiptIds?: string[];
  /** Of its member lots, the ones a tax-refund prixod's (0153); absent = no chip. */
  lotsTaxRefund?: number;
}

/** A figure under the goods on a phone; its unit is drawn there, where the column's heading is not. */
const CELL = 'max-md:order-2 max-md:px-0 max-md:py-1 max-md:text-xs';

/** A crate is ✅ only when every lot inside is; ❓ when one is asked here. */
function crateCheck(crate: StockCrate, askable: boolean): LotCheckState | undefined {
  if (crate.lotsTotal === undefined || crate.lotsChecked === undefined) return undefined;
  if (crate.lotsTotal > 0 && crate.lotsChecked === crate.lotsTotal) return 'checked';
  if (askable && (crate.lotsAsked ?? 0) > 0) return 'none';
  return undefined;
}

/**
 * W3 plan editor: pick origin/dest + truck, tick lots (partial counts OK),
 * watch the live kg/m³ gauges — over capacity turns red but never blocks
 * (spec 6.3). Submit → version to the agent.
 */
export function PlanEditor({
  warehouses,
  destinations,
  presets,
  densityThresholds,
  resubmit,
  initialRoad = false,
}: {
  /** Where this planner may load FROM — their own warehouses. */
  warehouses: WarehouseOption[];
  /** Where cargo may be sent — everywhere. */
  destinations: WarehouseOption[];
  presets: PresetOption[];
  /** From admin settings — the owner's numbers, not a constant of ours. */
  densityThresholds: { light: number; medium: number; heavy: number };
  resubmit?: {
    planId: string;
    originWarehouseId: string;
    destWarehouseId: string;
    truckPresetId: string | null;
    lines: { lotId: string; boxCount: number }[];
    crateIds: string[];
    /** The version has a road part — it reopens with the box ticked. */
    road?: boolean;
    /** The factory loads the version took (0156). */
    factory?: ({ pickupId: string } & FactoryOwner)[];
  };
  /** «🚚 Yo'ldagi yuklar ham» on at first: `?yol=1`, or a resubmit with a road part. */
  initialRoad?: boolean;
}) {
  const t = useTranslations('plans');
  const tc = useTranslations('common');
  const tf = useTranslations('planFactory');
  const tq = useTranslations('qrsiz');
  const tlc = useTranslations('lotCheck');
  const ttr = useTranslations('taxRefund');
  const chipLabels = { checked: tlc('chipChecked'), stale: tlc('chipStale'), none: tlc('chipNone') };
  const router = useRouter();
  // Nothing is chosen in advance but a person's only warehouse: the first two of the list used to stand here, a route
  // nobody drives, and the plan went to the agent under it.
  const [originId, setOriginId] = useState(
    resubmit?.originWarehouseId ?? (warehouses.length === 1 ? warehouses[0]!.id : ''),
  );
  const [destId, setDestId] = useState(resubmit?.destWarehouseId ?? '');
  const [presetId, setPresetId] = useState(resubmit?.truckPresetId ?? presets[0]?.id ?? '');
  const [lots, setLots] = useState<StockLot[]>([]);
  const [stockCrates, setStockCrates] = useState<StockCrate[]>([]);
  /** The ❓ is asked at this origin (a Chinese warehouse). */
  const [askable, setAskable] = useState(false);
  /**
   * The check filter (docs/YUK-TEKSHIRUV.md §6) — RENDER-ONLY: it narrows
   * what the table and the crate list draw, never `lots`, the selection or
   * the Σ, so a ticked row that the filter hides is still counted and still
   * sent.
   */
  const [tek, setTek] = useState<CheckFilter | 'all'>('all');
  /**
   * «🧾 Tax refund» only (0153, docs/TAX-REFUND-BITIMSIZ.md §J4) — render-only
   * like the check filter, and ANDed with it in one `shown` rule. `trOn` =
   * the mark is on this server; its toggle is drawn only then.
   */
  const [trOnly, setTrOnly] = useState(false);
  const [trOn, setTrOn] = useState(false);
  /** What each unready prixod still owes (docs/PRIXOD-TARTIBI.md) — a warning beside the row, never a gate. */
  const [owes, setOwes] = useState<Record<string, OwesStep[]>>({});
  /** The list did not load — said, never drawn as an empty warehouse. */
  const [stockFailed, setStockFailed] = useState(false);
  /** The first answer for this origin has arrived (ok or failed) — before it, «loading», never «empty». */
  const [loaded, setLoaded] = useState(false);
  /** The check is on this server (0123 landed); its filter is drawn only then. */
  const [checksOn, setChecksOn] = useState(false);
  /** Picks a re-read found gone from the warehouse and took out — said once. */
  const [pruned, setPruned] = useState(0);
  /**
   * «🚚 Yo'ldagi yuklar ham» (docs/YOLDAGI-YUK.md §4): the road half is asked
   * for, merged into `lots`, and a row may take its free road part. `roadOn`
   * = this server has the road at all; the box is drawn only then.
   */
  const [road, setRoad] = useState(initialRoad);
  const [roadOn, setRoadOn] = useState(initialRoad);
  const [roadFailed, setRoadFailed] = useState(false);
  const [factoryTrips, setFactoryTrips] = useState<FactoryTripView[]>([]);
  /**
   * Factory cargo a plan may take (docs/ZAVOD-PLANDA.md): asked with every
   * read, whatever the road box says. `factoryOn` = this server can take it;
   * without it the road's read-only list stands, as before 0156.
   */
  const [factoryOn, setFactoryOn] = useState(false);
  const [factoryFailed, setFactoryFailed] = useState(false);
  const [factory, setFactory] = useState<OpenFactoryTrip[]>([]);
  const [factoryPicks, setFactoryPicks] = useState<Set<string>>(
    () => new Set(resubmit?.factory?.map((load) => factoryPickKey(load.pickupId, load)) ?? []),
  );
  /** Road picks the person's own untick took back — said, never silent. */
  const [roadDropped, setRoadDropped] = useState(0);
  /**
   * An untick waiting for the road-less answer: the picks are clamped against
   * THAT answer's shelf, never against the list on screen — which is empty
   * while a read is in flight and shelf-only when the road half failed, so the
   * untick used to take every pick with it (review editor#6). It names the
   * ORIGIN it was asked at: another warehouse's answer must not clamp these
   * picks, and a change of origin forgets it (review of the fixes, editor#8).
   */
  const untickFor = useRef<string | null>(null);
  const effectOrigin = useRef(originId);
  /** «Qayta yuklash»: a read again with nothing changed. */
  const [reloadKey, setReloadKey] = useState(0);
  const [selection, setSelection] = useState<Map<string, number>>(
    () => new Map(resubmit?.lines.map((l) => [l.lotId, l.boxCount]) ?? []),
  );
  const [selectedCrates, setSelectedCrates] = useState<Set<string>>(
    () => new Set(resubmit?.crateIds ?? []),
  );
  // The picks as they stand NOW, for the re-read that fires from an event
  // listener (its closure holds the picks of the render that attached it).
  const picksRef = useRef({ selection, selectedCrates, factoryPicks });
  useEffect(() => {
    picksRef.current = { selection, selectedCrates, factoryPicks };
  }, [selection, selectedCrates, factoryPicks]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorLot, setErrorLot] = useState<string | null>(null);
  // The plan holds cargo that is not «Tayyor» and the reader may pass it (part 6).
  const [passing, setPassing] = useState<string | null>(null);

  useEffect(() => {
    // Origin changed: empty the table immediately (leaving the old origin's
    // rows visible invited counts typed into rows that were about to vanish)
    // and abort any in-flight fetch so a stale response can't overwrite.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLots([]);
    setStockCrates([]);
    setAskable(false);
    setStockFailed(false);
    setLoaded(false);
    setPruned(0);
    setRoadFailed(false);
    setFactoryTrips([]);
    setFactory([]);
    setFactoryFailed(false);
    if (effectOrigin.current !== originId) {
      effectOrigin.current = originId;
      untickFor.current = null;
      setRoadDropped(0);
    }
    if (!originId) return;
    const controller = new AbortController();
    /**
     * One read of this origin's list. `quiet` is the re-read when the tab
     * comes back into view (the ❓ chip opens the lot's card in a NEW tab,
     * so the tick happens elsewhere): the rows are replaced in place — the
     * selection is keyed by lot and stays — and a failed quiet read keeps
     * what is on screen rather than calling it a failure.
     */
    const load = async (quiet: boolean) => {
      // A deadline on the first read: a request that hangs (a Chinese
      // warehouse's network) is a list that did not load, said in words.
      // A plain timer and a per-call controller, not `AbortSignal.any` —
      // older iPhones have no such function and would never load the list.
      const call = new AbortController();
      const follow = () => call.abort();
      controller.signal.addEventListener('abort', follow);
      const timer = quiet ? null : setTimeout(() => call.abort(), 20_000);
      try {
        const res = await fetch(`/api/plans/stock?warehouseId=${originId}${road ? '&road=1' : ''}`, {
          signal: call.signal,
          // The re-read on return must not answer from before the tick.
          ...(quiet ? { cache: 'no-store' as const } : {}),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            lots: StockLot[];
            crates?: StockCrate[];
            askable?: boolean;
            checks?: boolean;
            taxRefund?: boolean;
            owes?: Record<string, OwesStep[]>;
            roadOn?: boolean;
            roadFailed?: boolean;
            factoryTrips?: FactoryTripView[];
            factoryOn?: boolean;
            factoryFailed?: boolean;
            factory?: OpenFactoryTrip[];
          };
          setLots(data.lots);
          setStockCrates(data.crates ?? []);
          setAskable(Boolean(data.askable));
          setChecksOn(Boolean(data.checks));
          setTrOn(Boolean(data.taxRefund));
          setOwes(data.owes ?? {});
          setRoadOn(Boolean(data.roadOn));
          setRoadFailed(Boolean(data.roadFailed));
          setFactoryTrips(data.factoryTrips ?? []);
          setFactoryOn(Boolean(data.factoryOn));
          setFactoryFailed(Boolean(data.factoryFailed));
          // A quiet read whose factory half failed keeps the trips on screen.
          if (!quiet || !data.factoryFailed) setFactory(data.factory ?? []);
          if (quiet && data.factoryOn && !data.factoryFailed) {
            // A load another truck was promised meanwhile, or one that has
            // been received: taken out and said, like a lot that is gone.
            const open = pickableLoads(data.factory ?? []);
            const held = picksRef.current.factoryPicks;
            const kept = new Set([...held].filter((key) => open.has(key)));
            if (kept.size !== held.size) {
              setFactoryPicks(kept);
              setPruned((n) => n + held.size - kept.size);
            }
          }
          setStockFailed(false);
          const clamping = !road && untickFor.current === originId;
          if (clamping) {
            // The person's untick, against the answer it asked for: every pick
            // back to its shelf part, road-only picks out — said in one line.
            untickFor.current = null;
            const shelf = new Map(data.lots.map((lot) => [lot.lotId, lot.available]));
            const kept = new Map<string, number>();
            let dropped = 0;
            for (const [lotId, count] of picksRef.current.selection) {
              const max = shelf.get(lotId) ?? 0;
              if (max <= 0) dropped += 1;
              else {
                if (count > max) dropped += 1;
                kept.set(lotId, Math.min(count, max));
              }
            }
            if (dropped > 0) setSelection(kept);
            setRoadDropped(dropped);
          }
          // A road half that did not come prunes nothing: a road pick is not
          // «gone» because its half of the answer failed. Nor does the answer
          // that just clamped an untick — it has said what it took, and the
          // picks it read are the ones before the clamp.
          if (quiet && !data.roadFailed && !clamping) {
            // A pick the warehouse no longer has (another plan reserved it,
            // it went into a crate) would be invisible, uncountable and
            // refused at submit — take it out and say so.
            const available = new Map(data.lots.map((lot) => [lot.lotId, takeMax(lot, road)]));
            const crateIds = new Set((data.crates ?? []).map((crate) => crate.crateId));
            const picks = picksRef.current;
            let gone = 0;
            let clamped = false;
            const nextSelection = new Map<string, number>();
            for (const [lotId, count] of picks.selection) {
              const max = available.get(lotId) ?? 0;
              if (max <= 0) gone += 1;
              else {
                if (count > max) clamped = true;
                nextSelection.set(lotId, Math.min(count, max));
              }
            }
            const nextCrates = new Set<string>();
            for (const crateId of picks.selectedCrates) {
              if (crateIds.has(crateId)) nextCrates.add(crateId);
              else gone += 1;
            }
            if (gone > 0 || clamped) setSelection(nextSelection);
            if (nextCrates.size !== picks.selectedCrates.size) setSelectedCrates(nextCrates);
            // A clamp is said like a prune (objection editor#0): a pick that
            // shrank by itself is a plan the person did not send.
            if (gone > 0 || clamped) setPruned((n) => n + gone + (clamped ? 1 : 0));
          }
        } else if (!quiet) {
          setStockFailed(true);
        }
      } catch {
        // An abort is the origin changing; anything else (offline, a body
        // that did not parse, the deadline) is a list that did not load —
        // said, never drawn as an empty warehouse.
        if (!controller.signal.aborted && !quiet) setStockFailed(true);
      } finally {
        if (timer) clearTimeout(timer);
        controller.signal.removeEventListener('abort', follow);
        if (!quiet && !controller.signal.aborted) setLoaded(true);
      }
    };
    void load(false);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [originId, road, reloadKey]);

  /**
   * The person's own untick (never the initial state of a resubmit): the list
   * is read again without the road, and its answer clamps the picks (above).
   */
  function toggleRoad(next: boolean) {
    untickFor.current = next ? null : originId;
    setRoadDropped(0);
    setRoad(next);
  }

  const preset = presets.find((p) => p.id === presetId);
  /**
   * ONE «is this row drawn» for lots and crates alike (§J4,
   * `editorRowShown`): the check filter AND the tax-refund filter. Every
   * door's number asks it with that door pressed, so each says how many rows
   * it would show.
   */
  const lotRow = (lot: StockLot): EditorFilterRow => ({ check: lot.check, tr: lot.taxRefund === true });
  const crateRow = (crate: StockCrate): EditorFilterRow => ({
    check: crateCheck(crate, askable),
    tr: (crate.lotsTaxRefund ?? 0) > 0,
  });
  const shownLots = lots.filter((lot) => editorRowShown(lotRow(lot), { check: tek, trOnly }, askable));
  const shownCrates = stockCrates.filter((crate) => editorRowShown(crateRow(crate), { check: tek, trOnly }, askable));
  const countShown = (check: CheckFilter | 'all', trFilter: boolean) =>
    lots.filter((lot) => editorRowShown(lotRow(lot), { check, trOnly: trFilter }, askable)).length +
    stockCrates.filter((crate) => editorRowShown(crateRow(crate), { check, trOnly: trFilter }, askable)).length;
  const checkCount = (value: CheckFilter) => countShown(value, trOnly);
  /** The tax-refund toggle: drawn while there is a marked row to show — or while it is on. */
  const trDoor =
    trOn && (trOnly || lots.some((lot) => lot.taxRefund === true) || stockCrates.some((c) => (c.lotsTaxRefund ?? 0) > 0));
  /**
   * Ticked rows a filter is hiding — said, so nobody plans them twice; asked
   * whenever ANY filter is on (a ticked row the tax-refund filter hides is
   * as invisible as one the check hides).
   */
  const hiddenPicked = !filterActive({ check: tek, trOnly })
    ? 0
    : lots.filter((lot) => (selection.get(lot.lotId) ?? 0) > 0 && !shownLots.includes(lot)).length +
      stockCrates.filter((crate) => selectedCrates.has(crate.crateId) && !shownCrates.includes(crate)).length;
  /**
   * Picks the list on screen does not hold — a road pick whose half of the
   * answer failed, a lot that left the shelf before a resubmit opened. They
   * are in no row, no Σ and no gauge, yet the submit would send them: the
   * agent would get a heavier truck than anyone saw (review editor#7). Named,
   * and the submit waits until they are reloaded or taken out.
   */
  const unseen =
    loaded && !stockFailed
      ? [...selection.keys()].filter((lotId) => !lots.some((lot) => lot.lotId === lotId))
      : [];
  /** Ticked prixods that are not «Tayyor»: said beside the send button, so nobody learns it from the border. */
  const unready = new Set(
    [
      ...lots.filter((lot) => (selection.get(lot.lotId) ?? 0) > 0).flatMap((lot) => lot.receiptId ?? []),
      ...stockCrates.filter((crate) => selectedCrates.has(crate.crateId)).flatMap((crate) => crate.receiptIds ?? []),
    ].filter((id) => owes[id]),
  ).size;
  const factoryLoads = useMemo(() => pickableLoads(factory), [factory]);
  /** The same for a factory pick: its trip did not load, closed, or went to another truck. */
  const unseenFactory =
    loaded && !stockFailed ? [...factoryPicks].filter((key) => !factoryLoads.has(key)) : [];
  const unseenCount = unseen.length + unseenFactory.length;
  const totals = useMemo(() => {
    let boxes = 0;
    let kg = 0;
    let m3 = 0;
    let fromRoad = 0;
    for (const lot of lots) {
      const count = selection.get(lot.lotId) ?? 0;
      boxes += count;
      kg += count * lot.perBoxKg;
      m3 += count * lot.perBoxM3;
      fromRoad += Math.max(0, count - lot.available);
    }
    // A crate is ONE place: its boxes ride inside, so places = loose boxes
    // + selected crates while boxes/kg/m³ still count everything.
    let places = boxes;
    for (const crate of stockCrates) {
      if (!selectedCrates.has(crate.crateId)) continue;
      boxes += crate.boxCount;
      kg += crate.kg;
      m3 += crate.m3;
      places += 1;
    }
    // Factory cargo: every carton the factory named, and the weight it gave.
    // What it did not give is counted apart, so the gauges never read a
    // half-unknown truck as a light one.
    const fromFactory = addSums(
      [...factoryPicks].flatMap((key) => factoryLoads.get(key)?.owner.sum ?? []),
    );
    boxes += fromFactory.boxes;
    places += fromFactory.boxes;
    kg += fromFactory.kg;
    m3 += fromFactory.m3;
    const whole = fromFactory.boxesWithoutKg === 0 && fromFactory.boxesWithoutM3 === 0;
    return {
      boxes,
      places,
      fromRoad,
      fromFactory: fromFactory.boxes,
      whole,
      kg: Math.round(kg * 10) / 10,
      m3: Math.round(m3 * 1000) / 1000,
      // A density over a part-known weight would be an invented figure.
      density: whole && m3 > 0 ? Math.round(kg / m3) : null,
    };
  }, [lots, stockCrates, selection, selectedCrates, factoryPicks, factoryLoads]);

  function setCount(lotId: string, raw: string, max: number) {
    const n = Math.max(0, Math.min(max, Number(raw) || 0));
    setSelection((prev) => {
      const next = new Map(prev);
      if (n === 0) next.delete(lotId);
      else next.set(lotId, n);
      return next;
    });
  }

  async function submit() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await submitPlanAction({
        planId: resubmit?.planId,
        originWarehouseId: originId,
        destWarehouseId: destId,
        truckPresetId: presetId || undefined,
        lines: [...selection.entries()].map(([lotId, boxCount]) => ({ lotId, boxCount })),
        crateIds: [...selectedCrates],
        road,
        unreadyReason: passing?.trim() || undefined,
        factory: [...factoryPicks].flatMap((key) => {
          const load = factoryLoads.get(key);
          return load ? [{ pickupId: load.pickupId, clientId: load.clientId, marking: load.marking }] : [];
        }),
      });
      if (res.ok) router.push(`/plans/${res.planId}`);
      else {
        setError(res.error ?? 'error');
        if (res.error === 'prixod_not_ready' && res.canPass) setPassing((was) => was ?? '');
        // «Not enough» names the lot and what IS there (`lotId:free`).
        const [lotId, free] = (res.detail ?? '').split(':');
        const lot = lots.find((l) => l.lotId === lotId);
        setErrorLot(
          res.error === 'factory_gone' || res.error === 'factory_taken' || res.error === 'prixod_not_ready'
            ? (res.detail ?? null)
            : lot && free !== undefined
            ? `${codeIdentity(lot.marking, lot.clientCode).main}-${lot.letter} · ${free}`
            : null,
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  const gauge = (value: number, max: number | undefined, unit: string) => {
    const pct = max ? Math.min(150, (value / max) * 100) : 0;
    const over = max ? value > max : false;
    return (
      <div className="min-w-0 flex-1">
        <div className="flex justify-between text-[11px] font-semibold">
          <span>
            {value} {unit}
          </span>
          {max ? (
            <span className={over ? 'text-bad' : 'text-ink-500'}>
              / {max} {unit}
            </span>
          ) : null}
        </div>
        {max ? (
          <div className="h-2 overflow-hidden rounded bg-surface-sunken">
            <div
              className={`h-full ${over ? 'bg-red-600' : 'bg-brand-600'}`}
              style={{ width: `${Math.min(100, pct)}%` }}
            />
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-3 pb-44">
      <div className="card flex flex-wrap items-center gap-2 !p-3">
        <select
          data-testid="plan-origin"
          aria-label={t('origin')}
          className="input !w-32 shrink-0 font-mono font-bold"
          value={originId}
          onChange={(e) => {
            setOriginId(e.target.value);
            // The new origin leaves the destination list; a value it no longer offers would still be posted.
            if (e.target.value === destId) setDestId('');
          }}
          disabled={!!resubmit}
        >
          <option value="" disabled>
            {t('origin')}
          </option>
          {warehouses.map((wh) => (
            <option key={wh.id} value={wh.id}>
              {wh.code}
            </option>
          ))}
        </select>
        <span className="font-bold">→</span>
        <select
          data-testid="plan-dest"
          aria-label={t('dest')}
          className="input !w-32 shrink-0 font-mono font-bold"
          value={destId}
          onChange={(e) => setDestId(e.target.value)}
          disabled={!!resubmit}
        >
          <option value="" disabled>
            {t('dest')}
          </option>
          {destinations
            .filter((wh) => wh.id !== originId)
            .map((wh) => (
              <option key={wh.id} value={wh.id}>
                {wh.code}
              </option>
            ))}
        </select>
        <select
          aria-label={t('truck')}
          className="input min-w-0 flex-1"
          value={presetId}
          onChange={(e) => setPresetId(e.target.value)}
        >
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <a
          href="/admin/trucks"
          aria-label={t('manageTrucks')}
          title={t('manageTrucks')}
          className="btn-secondary !min-h-10 shrink-0 px-3"
        >
          ⚙️
        </a>
      </div>

      {/* «Yuk ma'lumoti tekshirildi»: three filters, each naming how many
          rows it would show, on a line that wraps. Shown only when there is
          anything to choose between. */}
      {pruned > 0 && (
        <p role="status" className="text-xs font-semibold text-warn" data-testid="plan-picks-pruned">
          ⚠ {tlc('pruned', { n: pruned })}
        </p>
      )}

      {roadOn && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-sm font-semibold" data-testid="plan-road-toggle">
            <input
              type="checkbox"
              data-testid="plan-road"
              className="h-5 w-5"
              checked={road}
              onChange={(e) => toggleRoad(e.target.checked)}
            />
            🚚 {t('roadToggle')}
          </label>
          {road && <p className="text-xs text-ink-500">{t('roadHint')}</p>}
          {roadDropped > 0 && (
            <p role="status" className="text-xs font-semibold text-warn" data-testid="plan-road-dropped">
              ⚠ {t('roadDropped', { n: roadDropped })}
            </p>
          )}
          {road && roadFailed && (
            <p role="alert" className="text-xs font-semibold text-bad" data-testid="plan-road-failed">
              {t('roadFailed')}
            </p>
          )}
        </div>
      )}

      {((checksOn && lots.length + stockCrates.length > 0) || trDoor) && (
        <div className="space-y-1" data-testid="plan-check-filter">
          <div className="flex flex-wrap gap-2 text-sm">
            {checksOn && (
              [
                { value: 'all' as const, testid: 'plan-check-filter-all', text: `${tlc('filterAll')} · ${countShown('all', trOnly)}` },
                { value: 'ha' as const, testid: 'plan-check-filter-yes', text: `✅ ${tlc('filterChecked')} · ${checkCount('ha')}` },
                { value: 'yoq' as const, testid: 'plan-check-filter-no', text: `❓ ${tlc('filterUnchecked')} · ${checkCount('yoq')}` },
              ] as const
            ).map((door) => (
              <button
                key={door.value}
                type="button"
                data-testid={door.testid}
                aria-pressed={tek === door.value}
                onClick={() => setTek(door.value)}
                className={`rounded-lg border px-3 py-1.5 ${
                  tek === door.value
                    ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700'
                    : 'border-line text-ink-700'
                }`}
              >
                {door.text}
              </button>
            ))}
            {/* «🧾 Tax refund» (0153, §J4): a toggle on the same wrapping row. */}
            {trDoor && (
              <button
                type="button"
                data-testid="plan-tr-filter"
                aria-pressed={trOnly}
                onClick={() => setTrOnly((on) => !on)}
                className={`rounded-lg border px-3 py-1.5 ${
                  trOnly ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line text-ink-700'
                }`}
              >
                🧾 {ttr('filter')} · {countShown(tek, true)}
              </button>
            )}
          </div>
        </div>
      )}
      {/* Outside the filters' block: it speaks for EITHER filter, and a
          filter must never hide a ticked row silently (§J4). */}
      {hiddenPicked > 0 && (
        <p className="text-xs font-semibold text-warn" data-testid="plan-check-hidden">
          ⚠ {tlc('hiddenPicked', { n: hiddenPicked })}
        </p>
      )}

      {shownCrates.length > 0 && (
        <div className="card space-y-1 !p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">
            🧰 {t('cratesOnePlace')}
          </p>
          {shownCrates.map((crate) => {
            const on = selectedCrates.has(crate.crateId);
            const crateState = crateCheck(crate, askable);
            return (
              <button
                key={crate.crateId}
                type="button"
                data-testid={`crate-${crate.code}`}
                className={`flex w-full flex-wrap items-baseline gap-2 rounded-lg border-2 p-2 text-left text-sm ${
                  on ? 'border-brand-500 bg-brand-50' : 'border-line'
                }`}
                onClick={() =>
                  setSelectedCrates((prev) => {
                    const next = new Set(prev);
                    if (next.has(crate.crateId)) next.delete(crate.crateId);
                    else next.add(crate.crateId);
                    return next;
                  })
                }
              >
                <span className="font-bold">{on ? '☑' : '☐'}</span>
                <span className="font-mono font-extrabold text-brand-700">
                  {crate.code}
                  {labelList(crate.arrival).length > 0 && (
                    <span className="block font-sans text-2xs font-normal text-ink-500">
                      🚚 <TruckLabels labels={labelList(crate.arrival)} />
                    </span>
                  )}
                </span>
                <span className="font-mono font-bold">{crate.clientCode ?? '?'}</span>
                <span className="text-ink-700">{crate.boxCount} 📦</span>
                {/* Plain text, never a link: the row is a <button>. */}
                {crateState === 'checked' && (
                  <span className="chip-good whitespace-nowrap" data-testid="crate-check" data-state="checked">
                    ✅
                  </span>
                )}
                {crateState === 'none' && (
                  <span className="chip-neutral whitespace-nowrap" data-testid="crate-check" data-state="none">
                    ❓ {crate.lotsAsked}/{crate.lotsTotal}
                  </span>
                )}
                {/* A crate carrying a tax-refund prixod's lot (0153) — plain text, the row is a button. */}
                {(crate.lotsTaxRefund ?? 0) > 0 && <TaxRefundChip label={ttr('chip')} testId="crate-tax-refund" />}
                {(crate.receiptIds ?? []).some((id) => owes[id]) && (
                  <span className="text-2xs font-semibold text-warn" data-testid="crate-not-ready">
                    ❌ {t('notReadyCount', { n: (crate.receiptIds ?? []).filter((id) => owes[id]).length })}
                  </span>
                )}
                <span className="ml-auto whitespace-nowrap font-mono text-xs">
                  {crate.kg}kg {crate.m3}m³
                </span>
                <span className="whitespace-nowrap text-xs text-ink-500">
                  = 1 {t('place')}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="card !p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm max-md:block md:min-w-[720px]" id="plan-stock-table">
            <thead className="max-md:hidden">
              <tr className="border-b border-line-strong bg-surface-sunken text-left text-xs uppercase tracking-wide text-ink-500">
                <th className="p-2">📷</th>
                <th className="p-2">{t('code')}</th>
                <th className="p-2">{t('product')}</th>
                <th className="p-2 text-right">📦</th>
                {/* The same numbers, in the same order, as the stock table
                    (owner: "plan berayotganda kg/m³ ko'rinib tursin, sklad
                    ostatkaga o'xshab") — you plan by weight and volume, so
                    the figures have to be on the row you are ticking. */}
                <th className="p-2 text-right">kg/📦</th>
                <th className="p-2 text-right">Σ kg</th>
                <th className="p-2 text-right">m³</th>
                <th className="p-2 text-right">kg/m³</th>
                <th className="p-2 text-right">{t('days')}</th>
                <th className="p-2 text-center">{t('take')}</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {shownLots.map((lot) => {
                const count = selection.get(lot.lotId) ?? 0;
                // Yo'ldagi yuk: the road's free part, while the box is ticked.
                const roadFree = road ? (lot.road?.free ?? 0) : 0;
                const max = takeMax(lot, road);
                // Once boxes are ticked the row shows what you are TAKING,
                // not what is on the shelf: on a partial take the shelf
                // figure answers a question nobody asked. A lot only on the
                // road shows what the road holds, not «0».
                const shown = count > 0 ? count : lot.available > 0 ? lot.available : roadFree;
                const kg = lot.perBoxKg * shown;
                const m3 = lot.perBoxM3 * shown;
                const density = lot.perBoxM3 > 0 ? lot.perBoxKg / lot.perBoxM3 : null;
                const id = codeIdentity(lot.marking, lot.clientCode);
                return (
                  <tr
                    key={lot.lotId}
                    // On a phone a row is a small card: the photo and the code, the count under the thumb, then the goods and
                    // the figures. The table needed 720 px, so the box to type in was off the screen.
                    className={`border-b border-line max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:px-2 max-md:py-2 ${count > 0 ? 'bg-brand-50' : ''}`}
                  >
                    <td className="p-1.5 max-md:p-0">
                      {lot.photoId ? (
                        <LightboxImg attachmentId={lot.photoId} className="h-10 w-10 rounded object-cover" />
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap p-2 font-mono font-extrabold text-brand-700 max-md:min-w-0 max-md:flex-1 max-md:p-0">
                      {id.main}-{lot.letter}
                      {id.sub && (
                        <span className="block font-sans text-2xs font-normal text-ink-500">
                          {id.sub}
                        </span>
                      )}
                      {/* The cell is nowrap for the code; the trucks wrap
                          BETWEEN each other instead of widening the table past
                          a phone — each «CODE [plate]» one unbreakable unit,
                          so a plate never wraps onto the next truck's line. */}
                      {labelList(lot.arrival).length > 0 && (
                        <span
                          className="block whitespace-normal font-sans text-2xs font-normal text-ink-500"
                          data-testid="lot-arrival"
                        >
                          🚚 <TruckLabels labels={labelList(lot.arrival)} />
                        </span>
                      )}
                      {/* The road part, worded so it is never read as the
                          arrival line above: how many, on which truck, when. */}
                      {road && lot.road && lot.road.trucks.length > 0 && (
                        <span
                          className="block whitespace-normal font-sans text-2xs font-semibold text-brand-700"
                          data-testid="lot-road"
                        >
                          🚚 {t('roadLine', { n: lot.road.free })}{' '}
                          {/* Each truck one unit with its plate; the «;» rides
                              at the start of the next one (#624). */}
                          {lot.road.trucks.map((truck, i) => (
                            <span key={`${truck.code}-${i}`} className="whitespace-nowrap">
                              {i > 0 && '; '}
                              <TruckName code={truck.code} plate={truck.plate ?? null} />
                              {truck.state === 'gate'
                                ? ` · ${t('roadAtGate')}`
                                : truck.eta
                                  ? ` · ${truck.eta}`
                                  : ''}
                            </span>
                          ))}
                        </span>
                      )}
                      {(lot.qrless ?? 0) > 0 && (
                        <span className="block">
                          <QrlessChip n={lot.qrless!} total={lot.available} label={tq('chip')} />
                        </span>
                      )}
                      {/* AFTER the code (the specs read the cell's first
                          token). A ❓ / ⚠ opens the lot's card in a NEW tab:
                          the ticks of this plan live only in this page. */}
                      {chipFace(lot.check, askable) && (
                        <span className="block">
                          <LotCheckChip
                            face={chipFace(lot.check, askable)}
                            labels={chipLabels}
                            href={
                              chipFace(lot.check, askable) !== 'checked' && lot.receiptId
                                ? `/receipts/${lot.receiptId}#lot-${lot.lotId}`
                                : undefined
                            }
                            newTab
                          />
                        </span>
                      )}
                      {/* «🧾 Tax refund» (0153): the prixod's mark, after the check. */}
                      {lot.taxRefund && (
                        <span className="block">
                          <TaxRefundChip label={ttr('chip')} testId="lot-tax-refund" />
                        </span>
                      )}
                    </td>
                    {/* The cell keeps its width; the NAME shortens inside it and
                        a tarkib's «+N» never does (LotGoodsName). */}
                    <td className="p-2 max-md:order-1 max-md:basis-full max-md:px-0 max-md:pb-0 md:max-w-44">
                      <LotGoodsName zh={lot.productNameZh} ru={lot.productNameRu} />
                      <NotReadyChip owes={lot.receiptId ? owes[lot.receiptId] : undefined} />
                    </td>
                    <td className={`p-2 text-right font-semibold ${CELL} max-md:after:content-['_📦']`}>
                      {count > 0 ? (
                        <span className="text-brand-700">
                          {count}
                          {/* «6/0» about a lot only on the road reads as an error. */}
                          {lot.available > 0 && <span className="text-ink-500">/{lot.available}</span>}
                        </span>
                      ) : (
                        lot.available
                      )}
                      {roadFree > 0 && (
                        <span className="block whitespace-nowrap text-2xs text-brand-700" data-testid="lot-road-free">
                          +{roadFree}🚚
                        </span>
                      )}
                    </td>
                    <td className={`p-2 text-right ${CELL} max-md:after:content-['_kg/📦']`}>{Math.round(lot.perBoxKg * 10) / 10}</td>
                    <td
                      className={`p-2 text-right font-semibold ${CELL} max-md:after:content-['_kg'] ${count > 0 ? 'text-brand-700' : ''}`}
                    >
                      {Math.round(kg)}
                    </td>
                    <td className={`p-2 text-right ${CELL} max-md:after:content-['_m³'] ${count > 0 ? 'text-brand-700' : ''}`}>
                      {Math.round(m3 * 100) / 100}
                    </td>
                    <td className={`p-2 text-right ${CELL}`}>
                      <DensityBadge density={density} thresholds={densityThresholds} />
                    </td>
                    <td className="p-2 text-right text-ink-500 max-md:hidden">{lot.daysInStock ?? '—'}</td>
                    <td className="p-1.5 text-center max-md:p-0">
                      <div className="inline-flex items-center gap-1">
                        {/* ✓ keeps its meaning — the SHELF — so ticking the
                            box never quietly adds a road part to a lot taken
                            whole as before; «🚚» adds the road on purpose. */}
                        {lot.available > 0 && (
                          <button
                            type="button"
                            aria-label={`all-${lot.letter}`}
                            className={`rounded-md px-2 py-1.5 text-xs font-bold ${
                              count === lot.available
                                ? 'bg-brand-600 text-white'
                                : 'bg-surface-sunken text-ink-700'
                            }`}
                            onClick={() =>
                              setCount(lot.lotId, count === lot.available ? '0' : String(lot.available), max)
                            }
                          >
                            ✓
                          </button>
                        )}
                        {roadFree > 0 && (
                          <button
                            type="button"
                            aria-label={`road-${lot.letter}`}
                            data-testid={`take-road-${lot.letter}`}
                            className={`rounded-md px-2 py-1.5 text-xs font-bold ${
                              count === max ? 'bg-brand-600 text-white' : 'bg-surface-sunken text-ink-700'
                            }`}
                            onClick={() => setCount(lot.lotId, count === max ? String(lot.available) : String(max), max)}
                          >
                            🚚
                          </button>
                        )}
                        <input
                          data-testid={`take-${lot.letter}`}
                          aria-label={`take-${lot.letter}`}
                          className="input-cell !w-16 text-center"
                          inputMode="numeric"
                          value={count || ''}
                          placeholder="0"
                          onChange={(e) => setCount(lot.lotId, e.target.value, max)}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {stockFailed ? (
          <p role="alert" className="p-4 text-sm font-semibold text-bad" data-testid="plan-stock-failed">
            {t('stockFailed')}
          </p>
        ) : !originId ? (
          <p className="p-4 text-sm text-ink-500" data-testid="plan-pick-origin">
            {t('pickOrigin')}
          </p>
        ) : !loaded ? (
          <p className="p-4 text-sm text-ink-500" data-testid="plan-stock-loading">
            {tc('loading')}
          </p>
        ) : lots.length + stockCrates.length > 0 && shownLots.length + shownCrates.length === 0 ? (
          // An empty FILTER is not an empty warehouse — said in its own
          // words, counting the crates as well as the loose lots.
          <p className="p-4 text-sm text-ink-500" data-testid="plan-check-nomatch">
            {tlc('noMatch')}
          </p>
        ) : (
          // An empty warehouse is one with neither loose lots nor crates.
          lots.length === 0 &&
          stockCrates.length === 0 && <p className="p-4 text-sm text-ink-500">{t('noStock')}</p>
        )}
      </div>

      {/* Factory cargo heading here (0156): taken as a promise, attached by
          itself when it is received. A server without 0156 shows the trips
          and plans none of them. */}
      {loaded && factoryOn && (
        <FactoryPicks trips={factory} failed={factoryFailed} picks={factoryPicks} onChange={setFactoryPicks} />
      )}
      {!factoryOn && road && factoryTrips.length > 0 && (
        <details className="card !p-3 text-sm" data-testid="plan-factory-trips">
          <summary className="cursor-pointer font-semibold">
            🏭 {t('factoryTrips', { n: factoryTrips.length })}
          </summary>
          <ul className="mt-2 space-y-2">
            {factoryTrips.map((trip) => (
              <li key={trip.code}>
                <p className="font-mono font-bold">
                  <TruckName code={trip.code} plate={trip.plate ?? null} />
                </p>
                {trip.lines.map((line, i) => (
                  <p key={i} className="text-xs text-ink-700">
                    {line.owner} · {line.goods} · {line.boxes} 📦
                  </p>
                ))}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-500">{t('factoryTripsHint')}</p>
        </details>
      )}

      {unseenCount > 0 && (
        <div role="alert" className="space-y-2 rounded-lg bg-warn/10 p-3 text-sm" data-testid="plan-unseen">
          <p className="font-semibold text-warn">⚠ {t('unseenPicks', { n: unseenCount })}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => setReloadKey((k) => k + 1)}>
              {tc('retry')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              data-testid="plan-unseen-drop"
              onClick={() => {
                setSelection((prev) => {
                  const next = new Map(prev);
                  for (const lotId of unseen) next.delete(lotId);
                  return next;
                });
                setFactoryPicks((prev) => new Set([...prev].filter((key) => factoryLoads.has(key))));
              }}
            >
              {t('unseenDrop')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-bad/10 p-3 text-sm font-semibold text-bad">
          {t(`errors.${error}` as never) || tc('error')}
          {errorLot && <span className="block font-mono text-xs">{errorLot}</span>}
        </p>
      )}
      {passing !== null && (
        <label className="label block">
          {t('unreadyReason')}
          <input className="input mt-1" value={passing} maxLength={300} data-testid="plan-unready-reason" onChange={(e) => setPassing(e.target.value)} />
        </label>
      )}

      <div className="pb-safe fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface-raised shadow-[0_-2px_8px_rgba(0,0,0,0.06)]">
        <div className="mx-auto max-w-4xl space-y-2 px-4 py-2.5">
          <div className="flex items-center gap-4">
            <span className="whitespace-nowrap text-sm font-bold">
              Σ {totals.boxes} 📦
              {/* On its own line: at 360 px a wider Σ squeezes both gauges
                  until «60 kg / 24000 kg» breaks inside its number. */}
              {totals.fromRoad > 0 && (
                <span className="block text-2xs text-brand-700" data-testid="plan-total-road">
                  🚚 {totals.fromRoad}
                </span>
              )}
              {totals.fromFactory > 0 && (
                <span className="block text-2xs text-brand-700" data-testid="plan-total-factory">
                  🏭 {totals.fromFactory}
                </span>
              )}
              {totals.places !== totals.boxes && (
                <span className="text-ink-700"> · {totals.places} {t('place')}</span>
              )}
            </span>
            {gauge(totals.kg, preset ? preset.maxKg : undefined, 'kg')}
            {gauge(totals.m3, preset ? preset.maxM3 : undefined, 'm³')}
            {totals.density !== null && (
              <span
                className="whitespace-nowrap font-mono text-xs font-bold text-ink-700"
                title={t('avgDensity')}
              >
                Ø {totals.density} kg/m³
              </span>
            )}
          </div>
          {!totals.whole && (
            <p className="text-xs font-semibold text-warn" data-testid="plan-total-unknown">
              ⚠ {tf('totalUnknown')}
            </p>
          )}
          {unready > 0 && (
            <p className="text-xs font-semibold text-warn" data-testid="plan-not-ready">
              ❌ {t('notReadyPicked', { n: unready })}
            </p>
          )}
          <button
            type="button"
            data-testid="submit-plan"
            className="btn-primary w-full disabled:opacity-50"
            disabled={submitting || totals.boxes === 0 || !destId || unseenCount > 0}
            onClick={submit}
          >
            {submitting ? tc('loading') : `📤 ${t('submitToAgent')}`}
          </button>
        </div>
      </div>
    </div>
  );
}
