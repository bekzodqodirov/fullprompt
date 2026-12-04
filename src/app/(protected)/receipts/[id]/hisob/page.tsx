import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { getActor } from '@/modules/platform/rbac/authorize';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { PageHeader } from '@/components/ui/page';
import { mayEditDealTerms, mayHisoblatish } from '@/modules/wms/deals/door';
import { withCargo } from '@/modules/wms/deals/service';
import { hisobDealChoices, hisobDealsSeen, hisobOwnIn, type HisobDealIn, type HisobOwnDeal } from '@/modules/wms/deals/hisob-choice';
import { bookLawsFor } from '@/modules/wms/calc/book-laws';
import type { CalcSection } from '@/modules/wms/calc/intake';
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
} from '@/modules/wms/receipts/calc-send';
import { hisobErrorKey } from './words';
import { HisobSendForm, type HisobFormDeal } from './send-form';

/**
 * «🧮 Hisoblatishga yuborish» (0153, docs/TAX-REFUND-BITIMSIZ.md §3.3 and §J9;
 * his «usha yerdan hisobga jonatish imkoni») — a prixod with no deal, or with a
 * deal whose price did not come out of a VED calculation, is sent to the VED
 * from here: the page is PREFILLED from the prixod (the goods, the totals, the
 * warehouse) and the person only says what is to be calculated, where to, and
 * — when the client has open deals — which one. Phone-first: one column,
 * 16 px inputs, one card per goods line.
 *
 * The door is `mayHisoblatish` — the deal terms (17a) and the refile rule,
 * composed — over the facts `refileRefusal` reads, asked here AND by the press
 * with the target it will use. The VED and the warehouse never get the form:
 * the VED RECEIVES this job (he ticks tax refund instead), and the warehouse
 * does not open deals. Every probe first: one migration behind there is no
 * form at all (§J1).
 *
 * Law 4: every deal this page hands the form is projected to its code, title,
 * cargo line and state — never a quote, a discount or a note — and the form
 * fetches nothing of its own.
 */
export default async function HisobSendPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ qayt?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const { id } = await params;
  const { qayt } = await searchParams;
  if (!isUuidShaped(id)) notFound();
  const prixod = await hisobPrixodFor(id);
  if (!prixod) notFound();
  if (!(await mayReadReceipt(actor, { id, warehouseId: prixod.warehouseId }))) notFound();

  const t = await getTranslations('hisoblatish');
  const fromList = qayt === 'bitimsiz';
  const back = fromList ? '/my-clients/bitimsiz' : `/receipts/${id}`;
  const header = (
    <PageHeader
      title={t('title')}
      subtitle={
        <span data-testid="hisob-prixod">
          {t('prixod', { number: prixod.number ?? '—' })}
          {prixod.clientCode ? ` · ${prixod.clientCode}${prixod.clientName ? ` — ${prixod.clientName}` : ''}` : ''}
        </span>
      }
      back={{ href: back, label: fromList ? t('backList') : t('back') }}
    />
  );
  const refused = (code: string) => (
    <div className="mx-auto max-w-xl space-y-4" data-testid="hisob-page">
      {header}
      <div className="card text-sm text-ink-700" data-testid="hisob-refused" data-code={code}>
        <p>{t(hisobErrorKey(code))}</p>
        <p className="mt-2">
          <Link href={back} className="font-semibold text-brand-700">
            ← {fromList ? t('backList') : t('back')}
          </Link>
        </p>
      </div>
    </div>
  );

  // The new tables first: one migration behind, no form and no button (§J1).
  if (!(await sentFromReady())) return refused('server_behind');
  if (prixod.voided) return refused('voided');
  if (prixod.status !== 'confirmed') return refused('receipt_not_confirmed');
  if (!prixod.clientId) return refused('no_client');

  const facts = hisobRefileFacts(prixod);
  const own = prixod.ownDeal;
  const deals = own ? [] : await hisobDealsFor(id, prixod.clientId);
  const usable = deals.filter((d) => mayHisoblatish(actor, facts, { ownerId: d.ownerId }));
  const mayNew = mayHisoblatish(actor, facts);
  const door = own ? mayHisoblatish(actor, facts, { ownerId: own.ownerId }) : mayNew || usable.length > 0;
  if (!door) {
    return refused(!mayEditDealTerms(actor.permissions) || actor.warehouseScoped ? 'forbidden' : 'not_your_cargo');
  }

  const [states, goods, busy] = await Promise.all([
    calcStateOptions().then((opts) => calcStatesFor(db, [id], opts)),
    calcSendGoodsFor(id),
    prixodInOpenCalc(id),
  ]);
  const state = states.get(id) ?? null;
  const ownIn: HisobOwnDeal | null = hisobOwnIn(own, state?.state);
  const dealIns: HisobDealIn[] = usable.map((d) => ({ id: d.id, state: d.state, createdAt: d.createdAt }));
  const choice = hisobDealChoices(dealIns, ownIn, {
    mayNew,
    elsewhere: state?.elsewhere ? { kind: state.elsewhere.kind, id: state.elsewhere.id } : null,
  });
  const allLines = goods.lots.flatMap((lot) =>
    lot.lines.map((line) => ({ ...line, lot: lot.letter ?? '' })),
  );
  const laws = await bookLawsFor(allLines.map((l) => l.tnvedCode));

  // Law 4: what reaches the form is the code, the title, the cargo line and
  // the state — `withCargo` reads sizes only, and nothing else is carried.
  const cargoRows = await withCargo([
    ...usable.map((d) => ({ id: d.id, quotedVolumeM3: d.quotedVolumeM3, quotedWeightKg: d.quotedWeightKg })),
    ...(own ? [{ id: own.id, quotedVolumeM3: own.quotedVolumeM3, quotedWeightKg: own.quotedWeightKg }] : []),
  ]);
  const cargoOf = new Map(cargoRows.map((row) => [row.id, row.cargo]));
  const formDeals: HisobFormDeal[] = usable.map((d) => ({
    id: d.id,
    code: d.code,
    title: d.title,
    cargo: cargoOf.get(d.id) ?? '',
    state: d.state,
  }));
  const formOwn = own ? { id: own.id, code: own.code, title: own.title, cargo: cargoOf.get(own.id) ?? '' } : null;
  const sections: CalcSection[] = hisobRoadFromChina(prixod) ? ['rastamojka', 'yolkira', 'podklyuch'] : ['rastamojka'];

  const stateLine = (() => {
    if (!state) return null;
    if (state.state === 'no_deal') return t('state.no_deal');
    if (state.state === 'closed') return t('state.closed');
    if (state.state === 'in_calc') return t('state.in_calc');
    if (state.state === 'ok') return t('state.ok');
    return state.typed ? t('state.no_calc_typed') : t('state.no_calc');
  })();
  const elsewhere = state?.elsewhere ?? null;
  const elsewhereLine = elsewhere
    ? elsewhere.kind === 'deal'
      ? t('elsewhereDeal', {
          mark: elsewhere.state === 'open' ? '⏳' : '✔',
          code: elsewhere.label,
          owner: elsewhere.ownerName ?? '—',
        })
      : t('elsewhereLead', {
          mark: elsewhere.state === 'open' ? '⏳' : '✔',
          name: elsewhere.label,
          owner: elsewhere.ownerName ?? '—',
        })
    : null;

  const refusal = busy ? 'already_in_calc' : choice.kind === 'refused' ? choice.reason : null;

  return (
    <div className="mx-auto max-w-xl space-y-4" data-testid="hisob-page">
      {header}
      <section className="card space-y-2 text-sm" data-testid="hisob-summary">
        <p>
          <span className="text-ink-500">{t('warehouse')}: </span>
          <span className="font-semibold" data-testid="hisob-warehouse">
            {prixod.warehouseName}
          </span>
        </p>
        <ul className="space-y-1.5" data-testid="hisob-goods">
          {goods.lots.map((lot) => (
            <li key={lot.lotId} className="rounded-lg border border-line px-2.5 py-1.5">
              <p className="font-semibold text-ink-900 break-words">
                {lot.letter ? `${lot.letter} · ` : ''}
                {lot.shownName}
              </p>
              <p className="text-xs text-ink-500">
                {t('lotFigures', { boxes: String(lot.boxCount), kg: String(Number(lot.kg)), m3: String(Number(lot.m3)) })}
              </p>
              {lot.tarkib === 'standing' && lot.lines.length > 0 ? (
                <p className="text-xs text-ink-600 break-words" data-testid="hisob-tarkib">
                  {t('tarkibLines')}:{' '}
                  {lot.lines.map((line) => (line.pieces ? `${line.name} (${line.pieces})` : line.name)).join(', ')}
                </p>
              ) : null}
              {lot.tarkib === 'stale' ? (
                <p className="text-xs text-warn" data-testid="hisob-tarkib-stale">
                  {t('tarkibStale')}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="font-semibold" data-testid="hisob-total">
          {t('total', { boxes: String(goods.boxes), kg: String(goods.kg), m3: String(goods.m3) })}
        </p>
        {stateLine ? (
          <p className="text-ink-700" data-testid="hisob-state" data-state={state?.state}>
            {stateLine}
          </p>
        ) : null}
        {elsewhereLine ? (
          <p className="text-xs text-ink-600" data-testid="hisob-elsewhere">
            {elsewhereLine}
          </p>
        ) : null}
      </section>

      {/* ALWAYS the form, at this one place, with the refusal as a prop: the
          press revalidates the card and the list on a success (so the phone's
          Back draws them fresh), and that revalidation re-renders THIS page
          too — into «already_in_calc». A refusal drawn instead of the form
          would unmount it with the answer it was showing (the round's own
          e2e); kept mounted, the form keeps «✅ VEDga yuborildi» and draws the
          refusal only while nothing was sent from it. */}
      <HisobSendForm
        refused={refusal}
        back={back}
        receiptId={id}
        qayt={fromList ? 'bitimsiz' : null}
        sections={sections}
        fromCity={prixod.warehouseName}
        totals={{ boxes: goods.boxes, kg: goods.kg, m3: goods.m3 }}
        lines={allLines.map((l) => ({ key: l.key, name: l.name, pieces: l.pieces, tnvedCode: l.tnvedCode, lot: l.lot }))}
        laws={[...laws.entries()]}
        choice={choice}
        deals={formDeals}
        ownDeal={formOwn}
        dealsSeen={hisobDealsSeen(dealIns, ownIn)}
      />
    </div>
  );
}
