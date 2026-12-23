import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { quoteWriterFor, writerWroteCard } from '@/modules/wms/crm/service';
import { calcWorkspaceHref, wonDealsOfLead } from '@/modules/wms/calc/card-door';
import { leadTakesJobs } from '@/modules/wms/calc/service';
import { canWriteDeal } from '@/modules/wms/deals/service';
import { clients, leads } from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { salesManagerOptions } from '@/modules/platform/rbac/queries';
import { getSetting } from '@/modules/platform/settings/service';
import { Panel } from '@/components/panel';
import { activeLostReasonLabels, listSources, listStages } from '@/modules/wms/crm/service';
import { leadFormStages } from '@/modules/wms/crm/stage-law';
import { personPickableSources } from '@/modules/wms/crm/agent-source';
import { customFieldsData } from '@/modules/platform/fields/view';
import { convertLeadAction, updateLeadAction } from '../../actions';
import { CustomFieldInputs } from '@/components/custom-fields';
import { LeadForm } from '../lead-form';
import { leadLoadMode } from '@/modules/wms/ftl/read';
import { mayRevertFtl } from '@/modules/wms/ftl/door';
import { LeadFacts } from './facts';
import { ConvertForm } from './convert-form';
import { StageMover } from './stage-mover';
import { TasksPanel } from '@/components/tasks-panel';
import { AiToldPrices } from '@/components/ai-told-prices';
import { CalcPanel } from '@/components/calc-panel';
import { HistoryTab } from '@/components/history-tab';
import { ClientFeed } from '@/components/client-feed';
import { TelegramThread } from '@/components/telegram-thread';
import { TelegramLookback } from '@/components/telegram-lookback';
import { CallsPanel } from '@/components/calls-panel';
import { CardCols } from '@/components/card-cols';
import {
  canReadTg,
  conversationClientForLead,
  leadOwnChatRows,
  tgViewerFor,
} from '@/modules/wms/crm/conversations';
import { leadThreadSource } from '@/modules/wms/crm/conversation-row';
import { mayOpenLead } from '@/modules/wms/crm/lead-door';
import { mayOpenClientLedger } from '@/modules/wms/finance/scope';
import { ThreadSeen } from '@/components/thread-seen';
import { threadReadMarks } from '@/modules/wms/crm/thread';

/** One lead: where it stands, what was said, and the button that ends it. */
export default async function LeadPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** `hodim` = whose Telegram conversation to read in the panel (2026-08-07). */
  searchParams: Promise<{ hodim?: string; chodim?: string; yangi?: string }>;
}) {
  const { id } = await params;
  const { hodim, chodim, yangi } = await searchParams;
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('crm.leads')) redirect('/');
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, id) });

  if (!lead) notFound();
  // A sealed VED calculation locks the quote on this card (docs/VED.md law 2)
  // — `quoteLockedFor`'s rule, read once: locked while the writer stands, and
  // the job that wrote the number linked for the VED (his 2026-10-27).
  const writer = await quoteWriterFor('lead', id);
  const quoteLocked = writer?.stands === true;
  const quoteCalcHref = writerWroteCard(writer, lead.quotedAmount) ? calcWorkspaceHref(actor, writer.requestId) : null;
  // A WON lead's jobs moved to their deals; the card says where (a card
  // link, not the breakdown — drawn for whoever the deal card admits).
  const wonDeals = await wonDealsOfLead(id);
  // The thread's filter and the calls' filter live on the same URL; a link
  // that changes one must carry the other (#514 — a literal string drops it).
  const cardHref = (patch: { hodim?: string | null; chodim?: string | null }) => {
    const q = new URLSearchParams();
    const h = 'hodim' in patch ? patch.hodim : hodim;
    const c = 'chodim' in patch ? patch.chodim : chodim;
    if (h) q.set('hodim', h);
    if (c) q.set('chodim', c);
    const qs = q.toString();
    return `/crm/leads/${lead.id}${qs ? `?${qs}` : ''}`;
  };
  // A sales manager works their own leads; seeing someone else's would let
  // two people call the same person about the same cargo. ONE predicate,
  // asked by every door that points here — the chat list, the dock, the
  // nudge's button and the pulse — so none of them draws a link this bounces.
  if (!mayOpenLead(actor, lead)) redirect('/crm');

  const t = await getTranslations('crm');
  const tc = await getTranslations('common');
  const tf = await getTranslations('ftl');
  const tcalc = await getTranslations('calc');
  // LTL / FTL (0135): null = the server is one migration behind (no control, no chip).
  const loadMode = await leadLoadMode(lead.id);
  const [sources, stages, managers, custom, codePrefix, lostReasonList] = await Promise.all([
    listSources(),
    listStages(),
    // The lead's current owner too: the same bare <select> that erased
    // client managers erases lead owners the same way.
    salesManagerOptions(lead.ownerId),
    // The lead card is the one form in the app that carries built-in and
    // custom inputs in the SAME FormData, so it renders the inputs itself
    // rather than the standalone panel.
    customFieldsData('lead', id),
    getSetting('client_code_prefix'),
    activeLostReasonLabels(),
  ]);

  // The lead's own stage KIND, whatever its `active` flag — the question the
  // server's refusal asks (`leadTakesJobs`), so the card never offers a form
  // the server refuses, nor hides one it would take.
  const takesJobs = await leadTakesJobs(lead.id);

  const update = updateLeadAction.bind(null, id);
  const convert = convertLeadAction.bind(null, id);
  // The conversation this lead belongs to, when there is one — shared by the
  // lenta and the dock's card marker.
  const dockClientId = await conversationClientForLead(lead);
  // That client's row, read once: its code for the won dialog and its book
  // for the lenta's money. When the lead carries a client it IS this one —
  // `conversationClientForLead` answers `lead.clientId` first.
  const dockClient = dockClientId
    ? await db.query.clients.findFirst({ where: eq(clients.id, dockClientId) })
    : undefined;
  // The lead's own client CODE, for the won dialog's confirm-only mode: a
  // lead that already carries a client wins by opening a new deal, and the
  // dialog names whose (round 107).
  const clientCodeOnLead = lead.clientId ? (dockClient?.clientCode ?? null) : null;
  // The lenta prints a client's money only for whoever that client's ledger
  // admits (docs/CARD-TABS.md) — nothing when no client resolves.
  const feedMoney = dockClient ? mayOpenClientLedger(actor, dockClient) : false;
  // WHICH chat this card is about — the lead's own standing conversation
  // first, the phone-matched client's only when the lead has none — decided
  // ONCE and handed to the panel and the dock marker alike, so the two can
  // never tell two stories (round 52's rule; the lead chats round's judge,
  // fourth finding). The lenta and the calls keep the phone-matched client:
  // this is a rule about the CHAT.
  const threadSource = leadThreadSource({
    ownLeadRows: canReadTg(actor) ? await leadOwnChatRows(lead.id, tgViewerFor(actor)) : 0,
    resolvedClientId: dockClientId,
  });
  // The lenta's read marks, «as of» the newest message BEFORE the lenta is
  // drawn (a note landing after it stays ● — never read for the person).
  const readMarks = await threadReadMarks([
    { kind: 'lead' as const, id: lead.id },
    ...(dockClientId ? [{ kind: 'client' as const, id: dockClientId }] : []),
  ]);

  return (
    // Wide like the funnel it came from: the amoCRM card shape (owner,
    // 2026-07-28) is timeline on the left, facts in a rail on the right —
    // a max-w-lg column has no room for either.
    <div className="mx-auto max-w-lg space-y-3 md:max-w-none">
      <Link href="/crm" className="text-sm font-semibold text-brand-700">
        ← {t('funnel')}
      </Link>
      <h1 className="text-xl font-bold [overflow-wrap:anywhere]">{lead.name}</h1>
      {/* The dock opens straight into this card's conversation — when that
          conversation is a CLIENT's. A lead's own chat has no dock thread
          (the drawer is client-keyed), so the marker is dropped rather than
          opening the drawer onto a different person's chat than the panel. */}
      {threadSource.kind === 'client' && (
        <span data-dock-client={threadSource.clientId} hidden />
      )}

      <StageMover
        leadId={id}
        currentId={lead.stageId}
        lostReasons={lostReasonList}
        defaultName={lead.company || lead.name}
        clientCode={clientCodeOnLead}
        stages={stages.map((stage) => ({
          id: stage.id,
          name: stage.name,
          kind: stage.kind,
          color: stage.color,
        }))}
      />
      {lead.lostReason && (
        <p className="card !py-2 text-sm text-bad">✖ {lead.lostReason}</p>
      )}

      <CardCols
        main={
          /* A lead who is already a client — converted, or an existing
             customer asking about another job — brings their conversation
             with them. A brand new prospect has none, and the panel simply
             does not render. */
          <>
            <ClientFeed clientId={dockClientId} money={feedMoney} leadId={lead.id} limit={60} tall />
            <ThreadSeen refs={readMarks} />
            {/* The chat stands BESIDE the lenta, never inside it (round 21). */}
            <TelegramThread
              clientId={threadSource.kind === 'client' ? threadSource.clientId : null}
              // A lead the chat itself opened (round 82) shows that chat here.
              leadId={lead.id}
              // «Hisoblatishga yuborish» from the client's chat drawn HERE lands
              // on this lead while it is open (judge product-5), never on a
              // second card; the server decides by the lead's stage.
              calcTarget={threadSource.kind === 'client' ? { kind: 'lead_client', id: lead.id } : undefined}
              leadTakesJobs={takesJobs}
              hodim={hodim}
              // `who` and not `id`: this page already has an `id` (the lead's).
              hrefFor={(who) => cardHref({ hodim: who })}
            />
            <CallsPanel
              clientId={dockClientId}
              lead={{ id: lead.id, phone: lead.phone }}
              hodim={chodim}
              hrefFor={(who) => cardHref({ chodim: who })}
            />
          </>
        }
        rail={
          <>
      {/* The «Записать контакт» form used to sit here (owner, 2026-07-28:
          "lentaning pastida emas, yon tarafdagi menyuda tursin"). He took it
          off entirely on 2026-08-08 — «crm kartada shu zapis yozish kerak
          emas, lenta bor» — so a lead is written about in ONE place, the
          lenta below. The «keyingi kontakt» date it also carried is not
          lost: the ✏️ form has always held that pair, and it is what
          /crm/today reads. */}
      {/* The facts FIRST — they were invisible until round 61, buried in the
          folded ✏️ form below, so reading a lead's phone number meant opening
          an editor and reading it out of an input. */}
      <LeadFacts
        values={{
          phone: lead.phone ?? '',
          company: lead.company ?? '',
          note: lead.note ?? '',
        }}
        sourceName={sources.find((row) => row.id === lead.sourceId)?.name ?? ''}
        ownerName={managers.find((row) => row.id === lead.ownerId)?.fullName ?? ''}
        quote={
          lead.quotedAmount
            ? [
                `${Number(lead.quotedAmount).toLocaleString('ru-RU')} ${lead.quotedCurrency ?? 'USD'}`,
                lead.quotedVolumeM3 ? `${Number(lead.quotedVolumeM3)} m³` : '',
                lead.quotedWeightKg ? `${Number(lead.quotedWeightKg)} kg` : '',
              ]
                .filter(Boolean)
                .join(' · ')
            : ''
        }
        nextAction={[lead.nextActionAt, lead.nextActionNote].filter(Boolean).join(' · ')}
        quoteCalcHref={quoteCalcHref}
      />
      {wonDeals.length > 0 ? (
        <p className="card !py-2 text-sm [overflow-wrap:anywhere]" data-testid="lead-calc-won-deal">
          {tcalc('kartaWonDeal')}{' '}
          {wonDeals.map((deal, i) => (
            <span key={deal.id}>
              {i > 0 ? ', ' : ''}
              {canWriteDeal(actor.permissions) ? (
                <Link href={`/bitimlar/${deal.id}`} className="font-mono font-semibold text-brand-700 underline">
                  {deal.code}
                </Link>
              ) : (
                <span className="font-mono font-semibold">{deal.code}</span>
              )}
            </span>
          ))}
        </p>
      ) : null}
      {/* FTL shows, LTL — the default — stays silent; never an empty fact,
          which CardFacts would list as «To'ldirilmagan» on every lead (0135). */}
      {loadMode === 'ftl' ? (
        <p className="text-sm" data-testid="lead-ftl-chip">
          <span className="chip chip-neutral">🚛 {tf('ftlLong')}</span>
        </p>
      ) : null}

      {/* Directly under the phone number it is about: «somebody here already
          has a Telegram chat with this number» (round 82). Renders nothing
          when there is no match, which is most cards. */}
      <TelegramLookback phone={lead.phone} leadId={lead.id} clientId={lead.clientId} />

      {lead.clientId ? (
        <div className="flex gap-2">
          <Link
            href={`/admin/clients/${lead.clientId}`}
            className="card block min-w-0 flex-1 text-sm font-semibold text-good"
          >
            ✅ {t('alreadyClient')} →
          </Link>
          {/* The lead is won and coded — the next thing a salesperson does is
              open the JOB (owner: "lead voronkadan bitim voronkaga oson
              o'tilishi kerak"). One tap, client pre-picked. */}
          <Link
            // `lead=` carries the quote: the price agreed on the LEAD is the
            // price the deal opens with, typed once (round 71).
            href={`/bitimlar/new?client=${lead.clientId}&lead=${lead.id}`}
            data-testid="lead-to-deal"
            className="card flex items-center text-sm font-bold text-brand-700"
          >
            🤝 {t('openDeal')}
          </Link>
        </div>
      ) : (
        // Open once the lead reaches a won stage: at that moment minting the
        // client card is the only thing left to do, and hiding it behind a
        // tap is how a won deal sits around without a code for a week.
        <Panel
          title={`🤝 ${t('convert')}`}
          open={stages.find((stage) => stage.id === lead.stageId)?.kind === 'won'}
        >
          <ConvertForm
            action={convert}
            defaultName={lead.company || lead.name}
            codePrefix={String(codePrefix)}
          />
        </Panel>
      )}

      <Panel title={`✏️ ${tc('edit')}`} testId="lead-edit-panel">
        {/* Losing a lead belongs to the board, which asks why. The lead's OWN
            stage stays in the list even when it is lost, or the select would
            fall back to its first option and Save would revive it. */}
        <LeadForm
          quoteLocked={quoteLocked}
          quoteCalcHref={quoteCalcHref}
          load={loadMode ? { initial: loadMode, office: mayRevertFtl(actor) } : null}
          action={update}
          sources={personPickableSources(sources, lead.sourceId).map((row) => ({
            id: row.id,
            label: row.name,
          }))}
          stages={leadFormStages(stages, lead.stageId).map((row) => ({ id: row.id, label: row.name }))}
          owners={managers.map((row) => ({ id: row.id, label: row.fullName }))}
          initial={{
            name: lead.name,
            phone: lead.phone ?? '',
            company: lead.company ?? '',
            sourceId: lead.sourceId ?? '',
            stageId: lead.stageId,
            ownerId: lead.ownerId ?? '',
            note: lead.note ?? '',
            quotedAmount: lead.quotedAmount ?? '',
            quotedCurrency: lead.quotedCurrency ?? '',
            quotedVolumeM3: lead.quotedVolumeM3 ?? '',
            quotedWeightKg: lead.quotedWeightKg ?? '',
            nextActionAt: lead.nextActionAt ?? '',
            nextActionNote: lead.nextActionNote ?? '',
          }}
        >
          <CustomFieldInputs {...custom} />
        </LeadForm>
      </Panel>

      <CalcPanel
        forceOpen={yangi === 'hisob'}
        entityType="lead"
        entityId={id}
        revalidate={`/crm/leads/${id}`}
        clientName={lead.company || lead.name}
        takesJobs={takesJobs}
      />
      <AiToldPrices card={{ type: 'lead', id }} />
      <TasksPanel
        entityType="lead"
        entityId={id}
        revalidate={`/crm/leads/${id}`}
      />

      {/* The lead was the one card in the app with no history, and it is the
          one that now records a row per corrected field. Folded, because a
          salesperson opens this card to call somebody, not to audit it. */}
          </>
        }
        tail={
          /* Last on a phone: the audit trail is what you consult, never what
             you came for (owner: «istoriya tarix mobileda eng pastda»). */
          <Panel title={`🕓 ${tc('history')}`} testId="lead-history-panel">
            <HistoryTab entityType="lead" entityId={id} />
          </Panel>
        }
      />
    </div>
  );
}
