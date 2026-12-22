'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { v4 as uuidv4 } from 'uuid';
import { Scanner } from '@/components/scan/scanner';
import { armScanAudio, scanFeedback } from '@/components/scan/feedback';
import {
  enqueueScan,
  flushScans,
  isSendableCode,
  pendingScans,
  type SyncAck,
} from '@/offline/scan-outbox';
import { codeIdentity } from '@/modules/wms/labels/code-identity';
import { codesToUnmark } from '@/offline/ack-verdict';
import { countOnlyLotOf, type CountOnlyLot } from '@/offline/count-only';
import { isScanRefusal, type ScanRefusal } from '@/offline/scan-refusal';
import { rerouteVerdict, snapshotRerouted } from '@/offline/reroute-acks';
import { isOwnCodeShape, looksLikeRetailBarcode } from '@/offline/code-shape';

interface MemberBox {
  shortCode: string;
  status: string;
  letter: string | null;
  lotId: string;
  productNameZh: string;
  clientCode: string | null;
  marking: string | null;
  crateCode?: string | null;
}
interface Snapshot {
  /**
   * `destWarehouseId`/`destCode`: the destination this snapshot was drawn for
   * (the reroute review). Absent from a snapshot cached by an older build.
   */
  batch: { id: string; code: string; status: string; destWarehouseId?: string; destCode?: string | null };
  boxes: MemberBox[];
  crates: { code: string; boxShortCodes: string[] }[];
  /** Lots the office counts on this truck (0112). Absent from a cached old snapshot. */
  countOnly?: CountOnlyLot[];
  /** The count-only list reached its cap (review phone-3) — absent from an old snapshot. */
  countOnlyCapped?: boolean;
}

/**
 * W5 unload mode (spec 6.5): scan everything off the truck. On-manifest →
 * stock here; a known box that is NOT on the manifest is auto-transferred
 * (orange toast, logist alerted — edge case 4, reality wins); unknown QR →
 * red toast with a link to the unclaimed intake. Fully offline-capable.
 */
export function UnloadScreen({ batchId, countHref }: { batchId: string; countHref?: string }) {
  const t = useTranslations('unloading');
  const tc = useTranslations('common');
  const tr = useTranslations('scanRefusal');
  const tca = useTranslations('countAccept');
  const tcount = useTranslations('countLoad');
  /**
   * The phone's refusal of a count-only lot, in words (0112): a literal
   * switch, so every key is one the bundles can see (#163).
   */
  const refusalText = useCallback(
    (detail: ScanRefusal, lot: string) => {
      switch (detail) {
        case 'lot_counted':
          return tr('lot_counted', { lot });
        case 'qr_less_count_only':
          return tr('qr_less_count_only', { lot });
        case 'reserved_reason':
          return tr('reserved_reason');
        case 'box_issued':
          return tr('box_issued', { lot });
      }
    },
    [tr],
  );
  /** The latest snapshot for the ack handler, which outlives a render. */
  const snapRef = useRef<Snapshot | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  /** Why there is no snapshot yet — `null` while it is simply still loading. */
  const [snapError, setSnapError] = useState<
    { kind: 'forbidden' | 'offline' | 'server' | 'rerouted'; status?: number; to?: string } | null
  >(null);
  /**
   * The truck was rerouted away from this warehouse (the reroute round) — by
   * the server's 409 on the snapshot, a changed destination on a 200, or a
   * scan's `batch_rerouted` ack FOR THIS TRUCK. While set, a red line says
   * where it goes now and nothing more is queued; a later snapshot naming the
   * destination this screen was opened for (the truck sent back) clears it.
   */
  const [reroutedTo, setReroutedTo] = useState<string | null>(null);
  /**
   * The destination this screen was opened for — the first snapshot's. Every
   * queued scan carries it (`expectDestId`), and the server refuses a row
   * whose truck no longer goes there, for EVERY viewer (the reroute review:
   * an unscoped logist's scans at the old gate landed at the new one).
   */
  const baseDest = useRef<string | null>(null);
  /** Rows of trucks this person may not touch, still on the phone — a line, not a toast. */
  const [withheldN, setWithheldN] = useState(0);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState<string[]>([]);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(true);
  const [flash, setFlash] = useState<'ok' | 'dup' | 'bad' | null>(null);
  const [toast, setToast] = useState<{ text: string; intake?: boolean } | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cacheKey = `gsr-unload-${batchId}`;
  /**
   * The snapshot's version (round 110, the loading screen's twin). Kashgar
   * unloads the Chinese trucks, so this screen sits on the same slow link and
   * re-read the same whole manifest every 15 seconds.
   */
  const snapEtag = useRef<string | null>(null);

  const applySnapshot = useCallback((data: Snapshot) => {
    snapRef.current = data;
    if (baseDest.current === null) baseDest.current = data.batch.destWarehouseId ?? null;
    setSnapshot(data);
    // "Accepted here" is "no longer in transit" — NOT "in_stock". A customs or
    // distribution destination lands cargo straight in ready_for_pickup, and
    // matching on in_stock alone left the counter at 0 there for ever.
    setDone(new Set(data.boxes.filter((b) => b.status !== 'in_transit').map((b) => b.shortCode)));
  }, []);

  useEffect(() => {
    void (async () => {
      let failure: { kind: 'forbidden' | 'offline' | 'server'; status?: number } = {
        kind: 'offline',
      };
      try {
        const res = await fetch(`/api/batches/${batchId}/planned`);
        if (res.ok) {
          const data = (await res.json()) as Snapshot;
          snapEtag.current = res.headers.get('etag');
          localStorage.setItem(cacheKey, JSON.stringify(data));
          applySnapshot(data);
          setSnapError(null);
          return;
        }
        // Rerouted away from this warehouse (the reroute round): the cached
        // snapshot is DROPPED, never applied — it is a manifest for a truck
        // that is not coming here, and scanning against it would queue rows
        // the server can only refuse.
        if (res.status === 409) {
          const body = (await res.json().catch(() => null)) as { to?: unknown } | null;
          const to = typeof body?.to === 'string' ? body.to : '—';
          localStorage.removeItem(cacheKey);
          setReroutedTo(to);
          setSnapError({ kind: 'rerouted', to });
          return;
        }
        // A refusal is not a bad connection, and the screen used to say
        // neither: it sat on the word «Yuklanmoqda…» for ever, with no
        // camera under it, which is indistinguishable from a broken scanner.
        /*
         * The server ANSWERED — with a refusal or an error — and that is not
         * «нет связи». The Kashgar report (owner, 2026-08-26) arrived as a
         * screenshot of this exact sentence, and the sentence could not say
         * whether the phone never reached the server or the server answered
         * 500: the words are the diagnosis, so they must name the class.
         */
        failure =
          res.status === 401 || res.status === 403
            ? { kind: 'forbidden' }
            : { kind: 'server', status: res.status };
      } catch {
        /* genuinely offline */
      }
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        applySnapshot(JSON.parse(cached) as Snapshot);
        return;
      }
      setSnapError(failure);
    })();
  }, [batchId, cacheKey, applySnapshot]);

  const refreshPending = useCallback(async () => {
    setPending((await pendingScans()).length);
  }, []);

  const handleAcks = useCallback(
    (acks: SyncAck[]) => {
      /**
       * A scan the server REFUSED must stop being green.
       *
       * The counter and the lot lines are driven by `done`, which the screen
       * fills the moment a code is scanned — right, because the phone is
       * meant to work with no network. What was missing is the other half:
       * every path that puts a code in has to have a path that takes it back
       * out. A queue flushed after the logist pressed «Tushirish tugadi»
       * comes back `rejected / batch_not_unloading` for EVERY row, and the
       * screen went on reading 150/150 with every line green while those 150
       * cartons stood in the warehouse recorded as missing in transit. One
       * toast (a single slot, overwritten by the next) was the whole of the
       * telling.
       */
      // Whose reroute: only THIS truck's latches the screen. The outbox is one
      // queue for every truck, so a neighbour's rerouted rows come back here
      // too — they are named in a toast and never block this truck's scans.
      const reroute = rerouteVerdict(acks, batchId);
      for (const ack of acks) {
        if (ack.result === 'auto_transfer') {
          setToast({
            text: `📦❗ ${t('autoTransferred')} ${ack.boxes?.map((b) => b.shortCode).join(', ') ?? ''}`,
          });
        } else if (ack.result === 'unknown_code') {
          setToast({ text: `❓ ${t('unknownCode')}`, intake: true });
        } else if (ack.result === 'rejected') {
          // BEFORE the count-only refusals: a truck rerouted away is not a
          // lot the office counts, and its lot label means nothing here. Said
          // once below, per truck, by `rerouteVerdict`.
          if (ack.detail === 'batch_rerouted') {
            continue;
          } else if (ack.detail === 'batch_not_found') {
            // A truck deleted while its scans waited (the reroute round's
            // per-row answer): words, never the bare code.
            setToast({ text: `❌ ${t('errors.not_found')}` });
          } else if (isScanRefusal(ack.detail)) {
            // A lot the office counts: said by NAME, the server's words and
            // the phone's own being the same sentence (0112).
            const snap = snapRef.current;
            const code = ack.scannedCode ?? '';
            const lot =
              countOnlyLotOf(code, snap?.boxes ?? [], snap?.countOnly)?.label ??
              lotLabelOf(snap?.boxes.find((b) => b.shortCode.toUpperCase() === code.toUpperCase())) ??
              code;
            setToast({ text: `❌ ${refusalText(ack.detail, lot)}` });
          } else {
            setToast({ text: `❌ ${ack.detail ?? 'rejected'}` });
          }
        }
      }
      const refused = codesToUnmark(acks);
      if (refused.length) {
        setDone((prev) => {
          const next = new Set(prev);
          for (const code of refused) next.delete(code);
          return next;
        });
        // Counted, because one toast cannot report a hundred and fifty — but
        // a count-only lot's refusal is already a sentence naming the lot,
        // and a bare «N refused» over it would hide what to do.
        const plain = acks.filter(
          (a) =>
            (a.result === 'rejected' || a.result === 'unknown_code') &&
            !isScanRefusal(a.detail) &&
            a.detail !== 'batch_rerouted',
        ).length;
        if (plain > 0 || refused.length > 1) {
          setToast({ text: `❌ ${t('serverRefused', { n: refused.length })}` });
        }
      }
      // LAST, so no count toast writes over it: the marks are back off, and
      // the one thing to know is where the truck went.
      if (reroute.own) {
        setReroutedTo(reroute.own);
        setToast({ text: t('batchRerouted', { to: reroute.own }) });
      } else if (reroute.elsewhere.length > 0) {
        setToast({
          text: reroute.elsewhere
            .map((other) => t('otherTruckRerouted', { code: other.code ?? '—', to: other.to, n: other.n }))
            .join(' '),
        });
      }
    },
    [t, refusalText, batchId],
  );

  /**
   * `sync` = also re-read the truck's snapshot.
   *
   * It used to be unconditional, and `accept()` calls this after EVERY scan
   * — so unloading a 200-box truck pulled the whole manifest 200 times
   * (round 110). The loading screen has had the split since round 9's
   * #248-250; this screen, which is the one Kashgar uses on the same
   * China→Europe link, never got it.
   */
  const flush = useCallback(
    async ({ sync }: { sync?: boolean } = {}) => {
      try {
        const { acks, discarded, refusedForbidden, withheld } = await flushScans();
        handleAcks(acks);
        // A body the server threw out is not a network problem, and saying
        // «offline» about it is how a jammed queue looked like bad wifi.
        if (discarded.length > 0) {
          setToast({ text: `❌ ${t('serverRefused', { n: discarded.length })}` });
          setDone((prev) => {
            const next = new Set(prev);
            for (const row of discarded) next.delete(row.code);
            return next;
          });
        }
        // Rows of a truck this person may not touch stay on the phone — and
        // since the reroute round they no longer stop the others: said as
        // exactly that, not as «session expired», and on its own line under
        // the sync banner rather than in the one toast slot, which it would
        // otherwise take from every scan's own answer on every flush.
        setWithheldN(withheld);
        if (withheld === 0 && refusedForbidden) setToast({ text: `🚫 ${t('notYourTruck')}` });
        setOnline(true);
        // Live counter across phones: merge the server's unloaded set in.
        if (sync) {
          try {
            const res = await fetch(`/api/batches/${batchId}/planned`, {
              headers: snapEtag.current ? { 'If-None-Match': snapEtag.current } : undefined,
            });
            // Rerouted away while the screen was open (the reroute round).
            if (res.status === 409) {
              const body = (await res.json().catch(() => null)) as { to?: unknown } | null;
              localStorage.removeItem(cacheKey);
              setReroutedTo(typeof body?.to === 'string' ? body.to : '—');
            }
            // 304 = nobody has scanned anything since the last tick: no body on
            // the wire, nothing to parse, nothing to re-render.
            if (res.ok) {
              const data = (await res.json()) as Snapshot;
              snapEtag.current = res.headers.get('etag');
              localStorage.setItem(cacheKey, JSON.stringify(data));
              snapRef.current = data;
              if (baseDest.current === null) baseDest.current = data.batch.destWarehouseId ?? null;
              // The destination as the server has it now, for every viewer:
              // moved away → the red line (an unscoped viewer never gets the
              // 409), back to the one this screen was opened for → cleared.
              setReroutedTo(snapshotRerouted(baseDest.current, data.batch));
              setSnapshot(data);
              setDone((prev) => {
                const next = new Set(prev);
                for (const b of data.boxes) if (b.status !== 'in_transit') next.add(b.shortCode);
                return next;
              });
            }
          } catch {
            /* snapshot refresh is best-effort */
          }
        }
      } catch {
        setOnline(false);
      }
      await refreshPending();
    },
    [handleAcks, refreshPending, batchId, cacheKey, t],
  );

  /**
   * One flush in flight at a time, with a follow-up for whatever arrived
   * behind it — the loading screen's `flushSoon`, for the same reason: an
   * operator clears a pallet at three boxes a second and each scan used to
   * start its own request. Coalesced, never DELAYED: a scan sends
   * immediately when nothing is in flight, because the last carton and
   * «Tushirish tugadi» happen in the same second.
   */
  const flushing = useRef(false);
  /** Set while a flush is in flight and more scans arrived behind it. */
  const again = useRef(false);
  const flushSoon = useCallback(() => {
    // The follow-up recurses through a local `run`, not through the callback
    // itself: the compiler's lint refuses a const that reads its own name.
    const run = () => {
      flushing.current = true;
      void flush().finally(() => {
        flushing.current = false;
        if (again.current) {
          again.current = false;
          run();
        }
      });
    };
    if (flushing.current) {
      again.current = true;
      return;
    }
    run();
  }, [flush]);

  useEffect(() => {
    const up = () => {
      setOnline(true);
      void flush({ sync: true });
    };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOnline(navigator.onLine);
    // No `sync` here: the effect above has just read the snapshot, and both
    // effects firing on mount downloaded the whole truck TWICE (round 110).
    void flush();
    // A phone in a pocket must not poll. The screen locks between pallets and
    // the tick went on asking every 15 seconds — for nothing on the phone's
    // side, and for a real query on the server's, times every phone in the
    // warehouse (round 74's one-process ceiling). Coming back is a sync, so
    // the first thing a woken screen shows is current.
    const tick = () => {
      if (document.visibilityState === 'visible') void flush({ sync: true });
    };
    const interval = setInterval(tick, 15_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      document.removeEventListener('visibilitychange', tick);
      clearInterval(interval);
    };
  }, [flush]);

  // iOS unlocks the beep only inside a user gesture — arm on mount.
  useEffect(() => armScanAudio(), []);

  function feedback(kind: 'ok' | 'dup' | 'bad') {
    setFlash(kind);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 450);
    scanFeedback(kind);
  }

  async function accept(
    codes: string[],
    scan: { code: string; method: 'qr' | 'manual'; manualReason?: string },
  ) {
    // Rerouted away: nothing more is queued — every row would only come back
    // refused, and a green mark that is taken back a minute later is worse
    // than a red one now.
    if (reroutedTo) {
      feedback('bad');
      setToast({ text: t('batchRerouted', { to: reroutedTo }) });
      return;
    }
    setDone((prev) => {
      const next = new Set(prev);
      for (const c of codes) next.add(c);
      return next;
    });
    feedback('ok');
    await enqueueScan({
      clientEventUuid: uuidv4(),
      batchId,
      code: scan.code,
      method: scan.method,
      manualReason: scan.manualReason,
      addedOnSpot: false,
      scannedAt: new Date().toISOString(),
      scanType: 'unload',
      // The destination this screen was opened for: the server refuses the
      // row if the truck no longer goes there, whoever pressed.
      ...(baseDest.current ? { expectDestId: baseDest.current } : {}),
    });
    await refreshPending();
    flushSoon();
  }

  function onCode(code: string, method: 'qr' | 'manual' = 'qr', manualReason?: string) {
    if (!snapshot) return;
    // FIRST: a factory's retail barcode (8-14 digits, never one of ours —
    // ours always carry a dash) is no box at all. Unknown codes are queued ON
    // PURPOSE here (reality wins at unload), so without this one would land
    // as an «unknown carton» with the unclaimed-intake toast; refused here,
    // out loud (DECISIONS #1224 — the identify sheet it used to open is gone).
    if (!isOwnCodeShape(code) && looksLikeRetailBarcode(code)) {
      feedback('bad');
      setToast({ text: `❓ ${t('foreignCode')}` });
      return;
    }
    // A Chinese carton carries the supplier's own QR too, and that one is a
    // URL. It is not an unknown BOX — the server cannot even parse it — and
    // queueing it used to make the server refuse the whole body, so every
    // good scan behind it stopped leaving the phone (silently, under an
    // «offline» banner).
    if (!isSendableCode(code)) {
      feedback('bad');
      setToast({ text: `❓ ${t('foreignCode')}` });
      return;
    }
    // A lot the office counts on this truck (0112, Q4/Q8): refused here, at
    // once and offline, before the server would say the same. Nothing is
    // queued — the office's number is the lot's whole answer.
    const counted = countOnlyLotOf(code, snapshot.boxes, snapshot.countOnly);
    if (counted) {
      feedback('bad');
      setToast({
        text: `❌ ${refusalText(counted.mode === 'counted' ? 'lot_counted' : 'qr_less_count_only', counted.label)}`,
      });
      return;
    }
    const crate = snapshot.crates.find((c) => c.code === code);
    const memberCodes = crate ? crate.boxShortCodes : [code];
    const known = new Set(snapshot.boxes.map((b) => b.shortCode));

    if (memberCodes.every((c) => done.has(c) || extra.includes(c))) {
      feedback('dup');
      setToast({ text: `🔁 ${t('alreadyScanned')} ${code}` });
      return;
    }
    if (crate || memberCodes.every((c) => known.has(c))) {
      void accept(memberCodes, { code, method, manualReason });
      return;
    }
    // Not on the manifest: send anyway — the server decides auto-transfer vs
    // unknown; reality wins at unload (edge case 4).
    setExtra((prev) => [...new Set([...prev, ...memberCodes])]);
    void accept([], { code, method, manualReason });
  }

  if (!snapshot) {
    if (!snapError) return <p className="p-4 text-ink-500">{tc('loading')}</p>;
    // Not «retry»: pressing again answers the same — the truck goes elsewhere.
    if (snapError.kind === 'rerouted') {
      return (
        <div className="card space-y-3 !p-4 text-center" data-testid="snapshot-error">
          <p role="alert" className="font-semibold text-bad" data-testid="unload-rerouted">
            {t('batchRerouted', { to: snapError.to ?? '—' })}
          </p>
          <Link href="/" className="btn-secondary w-full">
            {tc('back')}
          </Link>
        </div>
      );
    }
    return (
      <div className="card space-y-3 !p-4 text-center" data-testid="snapshot-error">
        <p className="font-semibold text-bad">
          {snapError.kind === 'forbidden'
            ? tc('scanTruckForbidden')
            : snapError.kind === 'server'
              ? tc('scanSnapshotServer', { n: snapError.status ?? 0 })
              : tc('scanSnapshotOffline')}
        </p>
        <button type="button" className="btn-primary w-full" onClick={() => location.reload()}>
          {tc('retry')}
        </button>
      </div>
    );
  }

  const total = snapshot.boxes.length;
  const doneCount = snapshot.boxes.filter((b) => done.has(b.shortCode)).length;
  const countOnlyMode = new Map((snapshot.countOnly ?? []).map((l) => [l.lotId, l.mode]));
  // The sticker sheet lists what a PHONE may take: a count-only lot's
  // loose cartons are the office's (0112), a crated one is taken as its crate.
  const unscanned = snapshot.boxes.filter(
    (b) => !done.has(b.shortCode) && !(countOnlyMode.has(b.lotId) && !b.crateCode),
  );
  const byLot = new Map<
    string,
    {
      label: string;
      sub: string | null;
      product: string;
      total: number;
      done: number;
      mode: 'counted' | 'qrless' | null;
    }
  >();
  for (const box of snapshot.boxes) {
    const identity = codeIdentity(box.marking, box.clientCode);
    const entry = byLot.get(box.lotId) ?? {
      label: `${identity.main}-${box.letter}`,
      sub: identity.sub,
      product: box.productNameZh,
      total: 0,
      done: 0,
      mode: countOnlyMode.get(box.lotId) ?? null,
    };
    entry.total += 1;
    if (done.has(box.shortCode)) entry.done += 1;
    byLot.set(box.lotId, entry);
  }

  return (
    <div
      className={`space-y-3 pb-6 transition-colors ${flash === 'ok' ? 'bg-good/15' : flash ? 'bg-bad/15' : ''}`}
    >
      <div
        className={`rounded-lg p-2 text-center text-sm font-semibold ${
          online
            ? pending > 0
              ? 'bg-orange-100 text-orange-800'
              : 'bg-good/10 text-good'
            : 'bg-bad/15 text-bad'
        }`}
        data-testid="sync-banner"
      >
        {online
          ? pending > 0
            ? `🔄 ${t('syncing', { n: pending })}`
            : `✅ ${t('online')}`
          : `📴 ${t('offline', { n: pending })}`}
      </div>

      {/* Rerouted away while this screen was open (the reroute round): said
          above the scanner, where the eye is, and held there — a toast is one
          slot the next scan writes over. */}
      {reroutedTo && (
        <div
          role="alert"
          data-testid="unload-rerouted"
          className="sticky top-16 z-10 space-y-2 rounded-lg bg-bad/15 p-3 text-center text-sm font-semibold text-bad"
        >
          <p>{t('batchRerouted', { to: reroutedTo })}</p>
          {/* A person standing at the NEW warehouse reloads into its own
              snapshot; one at the old gets the same sentence back. */}
          <button type="button" className="btn-secondary w-full" onClick={() => location.reload()}>
            {tc('updateNow')}
          </button>
        </div>
      )}

      {withheldN > 0 && (
        <p className="text-center text-xs text-ink-500" data-testid="scan-withheld">
          🚫 {tc('scanWithheld', { n: withheldN })}
        </p>
      )}

      <Scanner active onCode={(code) => onCode(code)} />

      {/* The loading screen's sentence, on the sibling that reads the same
          capped snapshot (review of the fixes, ui2-6). */}
      {snapshot.countOnlyCapped && (
        <p className="text-center text-xs text-ink-500" data-testid="count-only-capped">
          {tcount('countOnlyCapped')}
        </p>
      )}

      <p className="text-center font-mono text-4xl font-extrabold" data-testid="unload-counter">
        {doneCount}
        <span className="text-ink-400">/{total}</span> 📦
        {extra.length > 0 && (
          <span className="ml-2 text-lg text-orange-600">+{extra.length}❗</span>
        )}
      </p>

      <div className="card space-y-1 !p-3">
        {[...byLot.values()].map((lot) => (
          <div key={lot.label} className="flex items-center gap-2 text-sm">
            <span className="font-mono font-extrabold text-brand-700">
              {lot.label}
              {lot.sub && (
                <span className="block font-sans text-2xs font-normal text-ink-500">{lot.sub}</span>
              )}
            </span>
            <span className="min-w-0 flex-1 truncate text-ink-700">{lot.product}</span>
            {lot.mode === 'counted' && (
              <span className="chip-brand shrink-0" data-testid="unload-lot-counted">
                {tca('chipCounted')}
              </span>
            )}
            {lot.mode === 'qrless' && (
              <span className="chip-warn shrink-0" data-testid="unload-lot-qrless">
                {tca('chipQrless')}
              </span>
            )}
            <span className={`font-semibold ${lot.done === lot.total ? 'text-good' : ''}`}>
              {lot.done}/{lot.total}
            </span>
          </div>
        ))}
      </div>

      <button
        type="button"
        data-testid="manual-open"
        className="btn-secondary w-full"
        onClick={() => setManualOpen(true)}
      >
        🏷 {t('stickerLost')}
      </button>
      {countHref && (
        <Link href={countHref} className="btn-secondary w-full" data-testid="open-count-accept">
          {tca('openCountAccept')}
        </Link>
      )}

      {toast && (
        <div
          className="space-y-1 rounded-lg bg-gray-800 p-2 text-sm font-semibold text-white"
          data-testid="unload-toast"
        >
          <button type="button" className="w-full text-left" onClick={() => setToast(null)}>
            {toast.text}
          </button>
          {toast.intake && (
            <Link href="/receive" className="block rounded bg-surface-raised/20 p-2 text-center">
              📥 {t('openIntake')}
            </Link>
          )}
        </div>
      )}

      {manualOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60"
          onClick={() => setManualOpen(false)}
        >
          <div
            className="max-h-[80vh] w-full max-w-md space-y-2 overflow-y-auto rounded-t-2xl bg-surface-raised p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="font-bold">🏷 {t('stickerLostHint')}</p>
            <div className="flex gap-2">
              <input
                data-testid="manual-code"
                autoFocus
                autoCapitalize="characters"
                className="input flex-1 font-mono uppercase"
                placeholder="YW26-000123"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value.toUpperCase())}
              />
              <button
                type="button"
                data-testid="manual-submit"
                className="btn-primary px-4"
                onClick={() => {
                  if (manualCode.trim().length >= 4) {
                    onCode(manualCode.trim(), 'manual', 'sticker_lost');
                    setManualCode('');
                    setManualOpen(false);
                  }
                }}
              >
                ✓
              </button>
            </div>
            <p className="text-xs font-semibold text-ink-500">{t('unscannedList')}</p>
            {unscanned.slice(0, 80).map((box) => (
              <button
                key={box.shortCode}
                type="button"
                className="flex w-full items-center gap-2 rounded-lg border border-line p-2 text-left text-sm hover:bg-surface-sunken"
                onClick={() => {
                  onCode(box.shortCode, 'manual', 'sticker_lost');
                  setManualOpen(false);
                }}
              >
                <span className="font-mono font-bold">{box.shortCode}</span>
                <span className="font-mono font-extrabold text-brand-700">
                  {codeIdentity(box.marking, box.clientCode).main}-{box.letter}
                </span>
                <span className="min-w-0 flex-1 truncate text-ink-500">{box.productNameZh}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** «GS777-A» for a snapshot carton, the way the lot rows print it. */
function lotLabelOf(box: MemberBox | undefined): string | null {
  if (!box) return null;
  return `${codeIdentity(box.marking, box.clientCode).main}-${box.letter}`;
}
