import { clientTagOptions } from '@/modules/platform/clients/service';
import { desc, eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { clients, clientTelegramLinks } from '@/modules/platform/db/schema';
import { getSetting } from '@/modules/platform/settings/service';
import { mayOpenClientCard } from '@/modules/platform/clients/card-door';
import { mayOpenClientLedger } from '@/modules/wms/finance/scope';
import { getBotUsername } from '@/modules/platform/telegram/bot';
import { CardCols } from '@/components/card-cols';
import { CustomFieldsPanel } from '@/components/custom-fields-panel';
import { HistoryTab } from '@/components/history-tab';
import { CargoSummary } from '@/components/cargo-summary';
import { getActor } from '@/modules/platform/rbac/authorize';
import { salesManagerOptions } from '@/modules/platform/rbac/queries';
import { toggleClientActiveAction, updateClientAction } from '../actions';
import { createClientCabinetCodeAction, revokeClientCabinetLinkAction } from '../cabinet-actions';
import { ClientSms } from '@/components/client-sms';
import { AddressCardButton } from '../address-card-button';
import { addressFlashOf } from '../address-flash';
import { ClientForm } from '../client-form';
import { ClientCrmSections } from '../../../crm/client-crm';
import { TasksPanel } from '@/components/tasks-panel';
import { ClientFeed } from '@/components/client-feed';
import { TelegramThread } from '@/components/telegram-thread';
import { TelegramLookback } from '@/components/telegram-lookback';
import { CallsPanel } from '@/components/calls-panel';
import { ClientDeals } from '@/components/client-deals';
import { ClientCard } from '@/components/client-card';
import { ThreadSeen } from '@/components/thread-seen';
import { threadReadMarks } from '@/modules/wms/crm/thread';

export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** `hodim` = whose Telegram conversation to read in the panel (2026-08-07). */
  searchParams: Promise<{ hodim?: string; chodim?: string; manzil?: string }>;
}) {
  const { id } = await params;
  const { hodim, chodim, manzil } = await searchParams;
  // Where the full form's mint sent the address card (0152) — a sentence and
  // nothing else, so the param is read as one of the closed set or not at all.
  const addressFlash = addressFlashOf(manzil);
  const actor = await getActor();
  if (!actor) redirect('/login');
  // Sales staff read the card their CRM sends them to; only an admin edits
  // it or mints a cabinet link. The door is «Umumiy»'s — the same function
  // the card's strip and the admin layout ask.
  const canEdit = actor.permissions.has('clients.manage');
  if (!mayOpenClientCard(actor)) redirect('/');
  const client = await db.query.clients.findFirst({ where: eq(clients.id, id) });
  if (!client) notFound();

  const tc = await getTranslations('common');
  const tcab = await getTranslations('clients');
  const tcargo = await getTranslations('cargo');
  const format = await getFormatter();
  /**
   * The money on this card asks round 91's question, not the pre-91 one —
   * and since the ledger became this card's «Pul» tab (the owner's 4a), it
   * asks it through the tab's own door: whoever the ledger would admit sees
   * the money here, nobody else.
   *
   * `finance.view` is a SELLER's own-book grant — `sales_manager` holds it
   * alongside `clients.view_own` — so `finance.view || finance.manage` meant
   * any seller reading any client's card saw that client's charged, paid and
   * outstanding totals, and every trip's money line with them. #638 closed
   * exactly this on /finance and #702 closed it in the bot's lookup; the
   * client card is the one door that never learned. It is reachable by
   * clicking, not only by typing a uuid: /suhbatlar links straight here, and
   * a Telegram conversation is scoped to the manager's ACCOUNT, never to who
   * owns the client. The lenta below is the second surface that had not
   * learned it (docs/CARD-TABS.md): it takes the same answer.
   */
  const canSeeMoney = mayOpenClientLedger(actor, client);
  // Only the admin half of the card needs these — a sales manager reading a
  // card should not cost a settings read and a call to Telegram.
  const managers = canEdit ? await salesManagerOptions(client.salesManagerId) : [];
  const codePrefix = canEdit ? await getSetting('client_code_prefix') : '';
  const tagOptions = canEdit ? await clientTagOptions() : { sectors: [], cargoKinds: [] };
  const cabinetLinks = canEdit
    ? await db
        .select()
        .from(clientTelegramLinks)
        .where(eq(clientTelegramLinks.clientId, id))
        .orderBy(desc(clientTelegramLinks.createdAt))
        .then((rows) => rows.filter((r) => r.status !== 'revoked'))
    : [];
  const botUsername = canEdit ? await getBotUsername() : null;
  const update = updateClientAction.bind(null, id);
  const toggle = toggleClientActiveAction.bind(null, id);

  // The thread's filter and the calls' filter live on the same URL; a link
  // that changes one must carry the other (#514 — a literal string drops it).
  const cardHref = (patch: { hodim?: string | null; chodim?: string | null }) => {
    const q = new URLSearchParams();
    const h = 'hodim' in patch ? patch.hodim : hodim;
    const c = 'chodim' in patch ? patch.chodim : chodim;
    if (h) q.set('hodim', h);
    if (c) q.set('chodim', c);
    const qs = q.toString();
    return `/admin/clients/${client.id}${qs ? `?${qs}` : ''}`;
  };
  // The lenta's read marks, «as of» the newest message BEFORE the lenta is
  // drawn (a note landing after it stays ● — never read for the person).
  const readMarks = await threadReadMarks([{ kind: 'client' as const, id: client.id }]);

  return (
    // The h1, the copy chip and the «Umumiy | Pul» strip are the shell's —
    // the same header the ledger draws, so the two tabs read as one card.
    <ClientCard client={client} active="umumiy">
    <div className="space-y-6">
      {/* The first row of the body, not the shell: deactivating is this
          tab's act, and the shell is shared with a ledger that has none. It
          is still the first danger/primary button on the page. */}
      {canEdit && (
        <form action={toggle} className="flex justify-end">
          <button type="submit" className={client.active ? 'btn-danger' : 'btn-primary'}>
            {client.active ? tc('deactivate') : tc('activate')}
          </button>
        </form>
      )}
      {/* The dock opens straight into this client's conversation from here. */}
      <span data-dock-client={client.id} hidden />

      <CardCols
        main={
          <>
            {/* Owner: the card has to answer "where is this client's cargo
                and what do they owe" without a trip to two other screens. */}
            <section className="card space-y-2">
              <h2 className="text-lg font-bold">📦 {tcargo('title')}</h2>
              <CargoSummary
                clientId={client.id}
                money={canSeeMoney}
                yuklarHref={`/admin/clients/${client.id}/yuklar`}
              />
            </section>

            {/* What was actually said, in the place it was actually said —
                the working surface of the card (owner: the amoCRM shape).
                Its money rows are the ledger's, for the ledger's audience. */}
            <ClientFeed clientId={client.id} money={canSeeMoney} tall />
            <ThreadSeen refs={readMarks} />
            <TelegramThread
              clientId={client.id}
              hodim={hodim}
              hrefFor={(who) => cardHref({ hodim: who })}
            />
            <CallsPanel
              clientId={client.id}
              hodim={chodim}
              hrefFor={(who) => cardHref({ chodim: who })}
            />
          </>
        }
        rail={
          <>
      {canEdit ? (
        <>
          {/* No read-only facts block on THIS card, unlike the lead's and the
              deal's: their ✏️ forms are folded, so a facts block is the only
              way to read a phone without opening an editor. This form is
              always open and shows the same fields — a block above it would
              print every value twice (2026-08-07, when the values stopped
              being editable in place and the duplication became visible). */}
          <ClientForm
            action={update}
            managers={managers}
            codePrefix={codePrefix}
            initial={{
              clientCode: client.clientCode,
              name: client.name,
              phones: (client.phones as string[]).join(', '),
              salesManagerId: client.salesManagerId ?? '',
              messengerNote: client.messengerNote ?? '',
              notes: client.notes ?? '',
              birthday: client.birthday ?? '',
              sector: client.sector ?? '',
              cargoKinds: client.cargoKinds.join(', '),
            }}
            tagOptions={tagOptions}
          />
        </>
      ) : (
        (client.phones as string[]).length > 0 && (
          <p className="card num text-sm">📞 {(client.phones as string[]).join(', ')}</p>
        )
      )}

      {/* «Somebody here already has a chat with this number» (round 82). The
          FIRST phone only: a client with three numbers would otherwise get
          three panels saying the same thing, and the first is the one every
          other phone-matching path in this system uses. */}
      <TelegramLookback phone={(client.phones as string[])[0]} clientId={client.id} />

      {/* 0152: the address card again, to whoever is reading the card — for
          a code older than the card, or a message lost in a long chat. Never
          on a deactivated code (review P1-DOORS-4): it would send a supplier
          a retired marking, and the service refuses it too. */}
      {client.active && (
        <AddressCardButton clientId={client.id} flash={addressFlash} self={client.salesManagerId === actor.id} />
      )}

      {client.active && <ClientSms clientId={client.id} phones={client.phones} />}

      {/* Phase 2.2: Telegram cabinet — staff mints a one-time deep link and
          sends it to the client; the client sees cargo/photos/debt in the bot.
          Minting one is an admin job, so the whole panel is admin-only. */}
      {canEdit && (
      <section className="card space-y-2">
        <h2 className="text-lg font-bold">🤖 {tcab('cabinetTitle')}</h2>
        <p className="text-xs text-ink-500">{tcab('cabinetHint')}</p>
        {cabinetLinks.map((link) => (
          <div key={link.id} className="flex flex-wrap items-center gap-2 border-b border-line pb-2 text-sm last:border-0">
            {link.status === 'linked' ? (
              <span className="font-semibold text-good">
                ✅ {tcab('cabinetLinked')}
                {link.linkedAt && ` · ${format.dateTime(new Date(link.linkedAt), { dateStyle: 'short' })}`}
              </span>
            ) : botUsername && link.linkCode ? (
              <>
                {/* The code label guards against sending another tab's link
                    to the wrong client (owner's incident). */}
                <span className="shrink-0 font-mono font-extrabold text-brand-700">
                  {client.clientCode}
                </span>
                <input
                  readOnly
                  className="input flex-1 font-mono text-xs"
                  value={`https://t.me/${botUsername}?start=${link.linkCode}`}
                />
              </>
            ) : (
              <span className="text-ink-500">{tcab('cabinetPending')}</span>
            )}
            <form action={revokeClientCabinetLinkAction}>
              <input type="hidden" name="linkId" value={link.id} />
              <button type="submit" className="text-xs font-semibold text-bad underline">
                ✖ {tcab('cabinetRevoke')}
              </button>
            </form>
          </div>
        ))}
        <form action={createClientCabinetCodeAction}>
          <input type="hidden" name="clientId" value={client.id} />
          <button type="submit" className="btn-secondary">
            🔗 {tcab('cabinetNewCode')}
          </button>
        </form>
      </section>
      )}

      {/* The jobs we are doing for them, and which of those has gone wrong. */}
      <ClientDeals clientId={client.id} />

      {/* The fields the owner added to a client, whatever they are. */}
      <TasksPanel
        entityType="client"
        entityId={client.id}
        revalidate={`/admin/clients/${client.id}`}
      />

      <CustomFieldsPanel
        entityType="client"
        entityId={client.id}
        revalidate={`/admin/clients/${client.id}`}
      />

      {/* Phase 2.3: the sales side of the card — what was said and the other
          codes the same person holds. */}
      <ClientCrmSections clientId={client.id} clientName={client.name} />

          </>
        }
        tail={
          /* The same place the lead and deal cards keep it: last on a phone,
             under the lenta on a desktop. It was the last thing in the RAIL
             here, which is the middle of the page on a phone and, on a
             desktop, the one column a pinned facts panel scrolls over. */
          <section>
            <h2 className="mb-2 text-lg font-bold">{tc('history')}</h2>
            <HistoryTab entityType="client" entityId={client.id} />
          </section>
        }
      />
    </div>
    </ClientCard>
  );
}
