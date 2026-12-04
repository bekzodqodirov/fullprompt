'use server';

import { revalidatePath } from 'next/cache';
import { getActor } from '@/modules/platform/rbac/authorize';
import { requestMeta } from '@/modules/platform/auth/session';
import { isServerBehind } from '@/modules/platform/db/errors';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { writeAudit } from '@/modules/platform/audit/service';
import { logger } from '@/modules/platform/logger';
import { CalcError, calcOpenRefusal, openCalcRequest, requestAsks } from '@/modules/wms/calc/service';
import { landingItems, type CalcGoodsFact } from '@/modules/wms/calc/intake';
import { isCalcSection } from '@/modules/wms/calc/labels';
import { queueCalcPrefill } from '@/modules/wms/calc/prefill-queue';
import { dealTitleFor } from '@/modules/wms/calc/deal-title';
import { cardOfNote, clientSellerFor, rootRequestOfNote } from '@/modules/wms/calc/intake-land';
import { bornWithRefusal, DealError, linkReceipt, refileRefusal } from '@/modules/wms/deals/service';
import { hisobDealOwner, isHisPrixod, mayEditDealTerms, mayHisoblatish } from '@/modules/wms/deals/door';
import {
  hisobDealChoices,
  hisobDealsSeen,
  hisobOwnIn,
  hisobPickRefusal,
  hisobRecheckRefusal,
  type HisobDealIn,
  type HisobDealPick,
  type HisobOwnDeal,
} from '@/modules/wms/deals/hisob-choice';
import { ftlDoorFor } from '@/modules/wms/ftl/door';
import { mayReadReceipt } from '@/modules/wms/receipts/read-door';
import { calcStateOptions, calcStatesFor } from '@/modules/wms/receipts/calc-state';
import { sentFromReady } from '@/modules/wms/receipts/taxrefund-ready';
import {
  calcSendGoodsFor,
  hisobDealsFor,
  hisobPrixodFor,
  hisobRefileFacts,
  hisobRoadFromChina,
  prixodInOpenCalc,
  type CalcSendGoods,
  type HisobPrixod,
} from '@/modules/wms/receipts/calc-send';
import { mintHisobDeal } from '@/modules/wms/receipts/calc-send-deal';
import { db } from '@/modules/platform/db/client';

/**
 * «🧮 Hisoblatishga yuborish» — the press (0153, docs/TAX-REFUND-BITIMSIZ.md
 * §J9). Everything the page drew is RE-DERIVED here, in the order the judge
 * wrote down, because the page may be twenty minutes and a colleague's press
 * old:
 *
 *   (0) the new tables are there (`sentFromReady`), FIRST — before anything
 *       is minted; the door (`mayHisoblatish` over the facts `refileRefusal`
 *       reads, with the target the press will use); a retry or twin of THIS
 *       press (its note) answers «✅ yuborildi» or finishes on the deal it
 *       already minted; then, on the pool and before anything is written: the
 *       queue's cap, «born with» (a new deal), the refile rule, the choice the
 *       page drew (`dealsSeen` — a deal sealed or opened meanwhile is
 *       `deal_changed`), `already_in_calc`, the road from Uzbekistan;
 *   (1) a NEW deal is born WITH its note in one transaction, its id derived
 *       from the note's (`mintHisobDeal`) — a twin cannot mint two;
 *   (2) the prixod onto the deal through the one link door (`linkReceipt`,
 *       the presser's FTL door REQUIRED);
 *   (3) the job, written with the prixod it was sent from (the row the seal
 *       links back by, §J10); a twin's `existing` returns BEFORE the pass is
 *       queued;
 *   (4) the prixod's own History line («Hisoblatishga yuborildi»);
 *   (5) the answer — the page prints «✅ VEDga yuborildi», what the VED will
 *       ask (`requestAsks`, its own catch), and the way back to the card at
 *       its deal block (`?bitim=1` — a server action's redirect would drop a
 *       #fragment) or to the bitimsiz list (`?qayt=bitimsiz`, validated).
 *
 * An `openCalcRequest` refusal after (1)-(2) is a race that remains — the
 * deal exists with its note and the prixod on it; a second press of the same
 * form finishes on that deal (stated, as `landCodedRequest` states it).
 */

export interface HisobSendLine {
  /** `CalcSendLine.key` — the server reads the row back by it, never the name. */
  key: string;
  /** PIECES, as the person left the box (prefilled from the tarkib). */
  pieces: number | null;
  /** NETTO kg of this line — never prefilled: nothing stored is netto. */
  nettoKg: number | null;
}

export interface HisobSendInput {
  receiptId: string;
  /** Minted by the page — the press's retry key. */
  noteId: string;
  section: string;
  toCity: string;
  pick: HisobDealPick;
  /** `hisobDealsSeen` as the page drew it. */
  dealsSeen: string;
  lines: HisobSendLine[];
  note: string;
  /** `bitimsiz` = back to the list; anything else = the card. */
  qayt: string | null;
}

export interface HisobSendState {
  ok?: boolean;
  error?: string;
  /** The deal the job went on. */
  dealCode?: string;
  /** A retry or twin of a press that had already landed. */
  existing?: boolean;
  /** «🔗 Faqat biriktirish» — the prixod went onto a deal, no job was opened. */
  linked?: boolean;
  /** Where «← qaytish» goes. */
  back?: string;
  /** What the VED will still ask — the queue's own checklist, read back. */
  asks?: { missing: string[]; lines: { row: number; label: string; pinned: { unit: string; why: 'baza' | 'duty' | 'excise'; rate: number | null }[]; anyMeasure: boolean }[] };
}

/** «Prixod R-12dan: Kurtka, Shim +2 · 12 kor. · 340 kg · 2.1 m³» — the job's note, stored Uzbek (the bot's house style). */
function sendNoteText(prixod: HisobPrixod, goods: CalcSendGoods, typed: string): string {
  const names = goods.lots.map((lot) => lot.shownName.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const head = names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '');
  const line = `Prixod ${prixod.number ?? '—'}dan: ${head || '—'} · ${goods.boxes} kor. · ${goods.kg} kg · ${goods.m3} m³`;
  const own = typed.trim().slice(0, 1500);
  return own ? `${line}\n${own}` : line;
}

/**
 * A success revalidates the card and the bitimsiz list — or the phone's Back
 * draws them from the router cache with «❌» and «🧮» still on (the review of
 * the fixes, measured in a browser: an action that revalidates nothing leaves
 * the client cache as it was). The revalidation re-renders the send page too,
 * into «already_in_calc»; the page keeps the form mounted for exactly that
 * (it draws a refusal only while nothing was sent from it), so the answer and
 * what the VED will ask stay on screen — the round's own e2e lost them when
 * the page swapped the form out.
 */
function revalidateSent(receiptId: string) {
  revalidatePath(`/receipts/${receiptId}`);
  revalidatePath('/my-clients/bitimsiz');
}

const backOf = (receiptId: string, qayt: string | null) =>
  qayt === 'bitimsiz' ? '/my-clients/bitimsiz' : `/receipts/${receiptId}?bitim=1`;

/** A posted count or weight: finite, not negative, not absurd — or nothing. */
function figure(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(n) && n > 0 && n < 1e9 ? n : null;
}

export async function sendToCalcAction(input: HisobSendInput): Promise<HisobSendState> {
  const actor = await getActor();
  if (!actor) return { error: 'unauthenticated' };
  if (!isUuidShaped(input.receiptId) || !isUuidShaped(input.noteId)) return { error: 'validation' };
  if (!isCalcSection(input.section)) return { error: 'bad_section' };
  // A posted pick is a claim (#531): its shape here, its deal against the
  // derived choice below.
  const pickOk =
    input.pick?.kind === 'own' ||
    input.pick?.kind === 'new' ||
    ((input.pick?.kind === 'deal' || input.pick?.kind === 'link') && isUuidShaped(input.pick.id));
  if (!pickOk || !Array.isArray(input.lines) || typeof input.dealsSeen !== 'string') return { error: 'validation' };
  const section = input.section;
  const receiptId = input.receiptId;
  const noteId = input.noteId;
  const back = backOf(receiptId, input.qayt);

  try {
    // (0) The tables FIRST — before anything is read for a write or minted.
    if (!(await sentFromReady())) return { error: 'server_behind' };

    const prixod = await hisobPrixodFor(receiptId);
    if (!prixod || !(await mayReadReceipt(actor, { id: receiptId, warehouseId: prixod.warehouseId }))) {
      return { error: 'receipt_not_found' };
    }
    if (prixod.voided) return { error: 'voided' };
    if (prixod.status !== 'confirmed') return { error: 'receipt_not_confirmed' };
    if (!prixod.clientId) return { error: 'no_client' };
    const clientId = prixod.clientId;
    const facts = hisobRefileFacts(prixod);

    // The choice the page drew, derived again from the same readers.
    const own = prixod.ownDeal;
    const stateOpts = await calcStateOptions();
    const [states, deals] = await Promise.all([
      calcStatesFor(db, [receiptId], stateOpts),
      own ? Promise.resolve([]) : hisobDealsFor(receiptId, clientId),
    ]);
    const usable = deals.filter((d) => mayHisoblatish(actor, facts, { ownerId: d.ownerId }));
    const mayNew = mayHisoblatish(actor, facts);
    const facts0 = states.get(receiptId);
    const ownIn: HisobOwnDeal | null = hisobOwnIn(own, facts0?.state);
    const elsewhere = facts0?.elsewhere ? { kind: facts0.elsewhere.kind, id: facts0.elsewhere.id } : null;
    const dealIns: HisobDealIn[] = usable.map((d) => ({ id: d.id, state: d.state, createdAt: d.createdAt }));

    // The door, over the target THIS press uses (§J9): the VED and the
    // warehouse never pass it; a seller only on cargo that is his (or onto a
    // deal of his own, for a loose prixod).
    const pick = input.pick;
    const targetOwner =
      pick.kind === 'own'
        ? { ownerId: own?.ownerId ?? null }
        : pick.kind === 'deal' || pick.kind === 'link'
          ? { ownerId: deals.find((d) => d.id === pick.id)?.ownerId ?? null }
          : undefined;
    if (!mayHisoblatish(actor, facts, targetOwner)) {
      return { error: !mayEditDealTerms(actor.permissions) || actor.warehouseScoped ? 'forbidden' : 'not_your_cargo' };
    }

    // (0b) A retry or a twin of THIS press: the note is its key.
    const prior = await cardOfNote(noteId, actor.id, clientId);
    if (prior === 'foreign') return { error: 'note_taken' };
    if (await rootRequestOfNote(noteId)) {
      return { ok: true, existing: true, back, ...(prior ? { dealCode: prior.label } : {}) };
    }

    const goods = await calcSendGoodsFor(receiptId);
    const posted = new Map(input.lines.map((line) => [line.key, line]));
    const customs = section !== 'yolkira';
    const goodsFacts: CalcGoodsFact[] = goods.lots.flatMap((lot) =>
      lot.lines.map((line) => {
        const typed = posted.get(line.key);
        // Pieces the person corrected win; a cleared box is no count. The
        // line weight is the person's NETTO or nothing (MR-7).
        const pieces = typed ? figure(typed.pieces) : line.pieces;
        return {
          name: line.name,
          quantity: pieces,
          weightKg: customs && typed ? figure(typed.nettoKg) : null,
          tnvedCode: line.tnvedCode,
        };
      }),
    );

    const meta = await requestMeta();
    const ctx = { actorId: actor.id, ...meta };

    // (0) The refusals, on the pool, before anything is written — the judge's
    // order. A RESUMED press (its deal minted with its note, its job not yet
    // opened) asks the ones that still mean something: its choice is a deal.
    let resumed = prior !== null && prior.kind === 'deal' ? prior : null;
    if (prior !== null && resumed === null) return { error: 'note_taken' };
    const capped = await calcOpenRefusal(actor.id, goodsFacts.length);
    if (capped) return { error: capped };
    let refusal: string | null = null;
    if (!resumed && pick.kind === 'new') refusal = await bornWithRefusal(receiptId, clientId);
    const refileTarget = resumed || pick.kind === 'new' ? undefined : pick.kind === 'own' ? own?.id : pick.id;
    const notHis = await refileRefusal(actor, receiptId, refileTarget);
    if (notHis) return { error: notHis };
    if (!resumed && !refusal) {
      // The most specific truth first: an open job already NAMES this prixod —
      // refused in those words, whatever else the list says and whatever the
      // pick, as the page refuses it (a detached prixod goes back onto its
      // job's deal from the card's deal cell; the review of the fixes found a
      // link exception here that no page could reach).
      if (await prixodInOpenCalc(receiptId)) refusal = 'already_in_calc';
      else {
        const choice = hisobDealChoices(dealIns, ownIn, { mayNew, elsewhere });
        if (choice.kind === 'refused') refusal = choice.reason;
        else if (hisobDealsSeen(dealIns, ownIn) !== input.dealsSeen) refusal = 'deal_changed';
        else refusal = hisobPickRefusal(choice, pick);
      }
    }
    if (refusal) {
      // A TWIN of this very press (a retry crossing a slow first answer) may
      // have minted its deal and filed the prixod since the retry key was
      // read — which changes exactly what these refusals look at. That is no
      // refusal: finish on the twin's deal.
      const twin = await cardOfNote(noteId, actor.id, clientId);
      resumed = twin && twin !== 'foreign' && twin.kind === 'deal' ? twin : null;
      if (!resumed) return { error: refusal };
    }
    if (section !== 'rastamojka' && !hisobRoadFromChina(prixod)) return { error: 'section_not_for_uz' };

    // The move, under the client's lock and only from where THIS press read
    // the prixod (`hisob` — the review of the fixes: two presses picking two
    // deals each moved the cargo, and the job opened on the deal the cargo had
    // just left). A twin of this press linked it a moment ago: the row now
    // stands on THIS deal, which is what was asked. Anything else is the
    // link's own refusal, said in words.
    const linkOnce = async (target: string, opts: { bornWith?: boolean }) => {
      try {
        await linkReceipt(receiptId, target, ctx, ftlDoorFor(actor), {
          ...opts,
          hisob: { clientId, expectDealId: own?.id ?? null },
        });
      } catch (err) {
        const now = await hisobPrixodFor(receiptId);
        if (!(err instanceof DealError) || now?.ownDeal?.id !== target) throw err;
      }
    };

    if (!resumed && pick.kind === 'link') {
      // «🔗 Faqat biriktirish»: the deal already carries its calculation — the
      // prixod goes onto it and no second job is opened. Guarded like the
      // move below: only from where this press read it.
      await linkOnce(pick.id, {});
      revalidateSent(receiptId);
      return { ok: true, linked: true, back, dealCode: deals.find((d) => d.id === pick.id)?.code ?? '' };
    }

    let dealId: string;
    let dealCode: string;
    let bornWith = false;
    if (resumed) {
      // An earlier attempt of this very press minted the deal with its note
      // and stopped before the job: finish on it, never mint a second.
      dealId = resumed.id;
      dealCode = resumed.label;
      bornWith = true;
    } else if (pick.kind === 'new') {
      // (1) The deal, born with its note — the client's seller's when the
      // office presses for him (DOOR-2), the presser's on his own cargo.
      const ownerId = hisobDealOwner({
        presserId: actor.id,
        viaOwn: isHisPrixod(actor.id, facts),
        clientSeller: await clientSellerFor(clientId),
      });
      const minted = await mintHisobDeal({
        noteId,
        noteText: sendNoteText(prixod, goods, input.note),
        clientId,
        title: dealTitleFor(
          section,
          goodsFacts.map((g) => g.name),
          { clientCode: prixod.clientCode ?? '', at: new Date() },
        ),
        ownerId,
        ctx,
      });
      if (minted) {
        dealId = minted.id;
        dealCode = minted.code;
      } else {
        // A twin committed the deal first: it is this note's card now.
        const twin = await cardOfNote(noteId, actor.id, clientId);
        if (!twin || twin === 'foreign' || twin.kind !== 'deal') return { error: 'deal_changed' };
        dealId = twin.id;
        dealCode = twin.label;
      }
      bornWith = true;
    } else {
      const chosen = pick.kind === 'own' ? own : deals.find((d) => d.id === pick.id);
      if (!chosen) return { error: 'deal_changed' };
      dealId = chosen.id;
      dealCode = chosen.code;
    }

    // (2) The prixod onto the deal — the one link door. Its own deal: nothing
    // to move (`linkReceipt` writes nothing for the deal it is on).
    if (dealId !== own?.id) await linkOnce(dealId, bornWith ? { bornWith: true } : {});

    // (3) The job, with the prixod it was sent from — the seal's link back.
    const opened = await openCalcRequest(
      {
        entityType: 'deal',
        entityId: dealId,
        section,
        // The receiving warehouse's NAME: the VED's zone guess reads it; the
        // zone itself is the VED's to choose (#770 b), never passed.
        fromCity: prixod.warehouseName,
        toCity: section === 'rastamojka' ? null : input.toCity.trim().slice(0, 120) || 'Toshkent',
        weightKg: goods.kg > 0 ? goods.kg : null,
        volumeM3: goods.m3 > 0 ? goods.m3 : null,
        // The lots' kg are BRUTTO and never a line's (MR-7): the line weights
        // are STATED — the person's netto, or none.
        items: landingItems({ goods: goodsFacts, weightKg: goods.kg, volumeM3: goods.m3, lineWeightsStated: true }),
        ...(bornWith ? { noteId } : { note: { id: noteId, text: sendNoteText(prixod, goods, input.note) } }),
        source: 'card',
        // Not a bot door (docs/IKKI-ESHIK.md §0.1).
        intakeDoor: null,
        sentFromReceiptId: receiptId,
        // The press's sentence again, under the client's lock and on the
        // job's own transaction: a colleague's press a moment ago may have
        // opened a job on this deal or on another card of the client.
        sentFromRecheck: async (tx) => {
          const now = (await calcStatesFor(tx, [receiptId], stateOpts)).get(receiptId);
          return hisobRecheckRefusal(
            now ? { state: now.state, dealId: now.dealId, elsewhere: now.elsewhere !== null } : null,
            dealId,
            own === null,
          );
        },
      },
      ctx,
    );
    // A twin of this press opened it: what it got, and no second pass.
    if (opened.existing) return { ok: true, existing: true, back, dealCode };
    await queueCalcPrefill({ requestId: opened.id, staffId: actor.id, section });

    // (4) The prixod's own History line. Caught: the job is already queued.
    await writeAudit(db, ctx, {
      entityType: 'receipt',
      entityId: receiptId,
      action: 'update',
      // The deal's code alone: History prints the value verbatim in every locale, and the
      // section is the bot's word («podklyuch»), not a reader's (the as-built review).
      after: { calcSent: dealCode },
    }).catch((err) => logger.error({ err, receiptId }, '[hisob] calcSent audit not written'));

    // (5) What the VED will ask — its own catch: a failed read must not turn
    // a sent job into an error on the seller's phone.
    let asks: HisobSendState['asks'];
    try {
      const read = await requestAsks(opened.id);
      asks = {
        missing: read.missing,
        lines: read.lines.map((l) => ({
          row: l.seq,
          label: l.name,
          pinned: l.pinned.map((n) => ({ unit: n.unit, why: n.why, rate: n.rate })),
          anyMeasure: l.anyMeasure,
        })),
      };
    } catch (err) {
      logger.warn({ err, requestId: opened.id }, '[hisob] what-is-missing read failed');
    }
    revalidateSent(receiptId);
    return { ok: true, dealCode, back, asks };
  } catch (err) {
    if (err instanceof CalcError) return { error: err.code };
    if (err instanceof DealError) return { error: err.code };
    if (isServerBehind(err)) {
      logger.error({ err }, '[hisob] server behind — a migration this release needs is not applied');
      return { error: 'server_behind' };
    }
    throw err;
  }
}
