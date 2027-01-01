import { birthdaysOn } from '@/modules/platform/broadcast/birthdays';
import { mayBroadcast } from '@/modules/platform/broadcast/service';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { homeTileGroups } from '@/modules/platform/rbac/workspaces';
import { hiddenHrefs } from '@/modules/platform/nav/usage';
import { isAnalyst } from '@/modules/platform/ai/tools';
import { AdminDashboard } from './admin-dashboard';
import { IncomingTrucks } from './incoming-trucks';
import { Icon, type IconName } from '@/components/ui/icon';
import { Section } from '@/components/ui/page';
import { myDay } from '@/modules/platform/tasks/service';
import { endOfToday } from '@/modules/platform/tasks/view';
import { mayOpenQuestions, myPrixodWork } from '@/modules/wms/receipts/questions';
import { type WarehouseFlowCounts } from '@/modules/wms/home/flow';
import { homeIncomingTrucks, type HomeTruckGroup } from '@/modules/wms/home/incoming-trucks';
import {
  buildHomeFlow,
  type LogistFlowCounts,
  type MoneyFlowCounts,
  type SalesFlowCounts,
  type VedFlowCounts,
} from '@/modules/wms/home/role-flows';
import { OFFICE_TZ, tashkentDay } from '@/modules/platform/time/tashkent';

/**
 * Home.
 *
 * Two jobs, in this order: put the one thing this person came to do under
 * their thumb, and let them reach everything else without thinking.
 *
 * For the four working roles the screen goes further (owner: "har bir hodim
 * qiladigan ishiga qarab layout tuz"): their day is a SEQUENCE, so the top
 * of their home is that sequence, each step carrying the live number that
 * says whether it needs them right now — the warehouse day for warehouse
 * staff, the verdict queue for the logist, the call list for sales, the
 * money screen for the accountant. Who gets which is `buildHomeFlow`'s one
 * decision. Everyone else (the owner included, on purpose) keeps the tile
 * layout, generated from the same navigation model as the sidebar and the
 * tab bar, so a new screen appears everywhere at once.
 */

export default async function HomePage() {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const t = await getTranslations('home');

  const label = async (namespace: string, key: string) =>
    (await getTranslations(namespace as 'home'))(key as 'receiving');

  const flow = await buildHomeFlow(actor, tashkentDay());
  // The most-opened screen of the app: a fault in this list costs the list, never the home.
  const incoming =
    flow?.kind === 'warehouse'
      ? await homeIncomingTrucks(actor).catch((err: unknown) => {
          console.error('[home] incoming trucks could not be read', err);
          return [];
        })
      : [];

  const viewer = { permissions: actor.permissions, roles: actor.roles };
  // The tiles are grouped by WORKSPACE (2026-09-26) — the same job names the
  // sidebar and the ••• sheet use — and the workflow rows above are not
  // repeated as tiles. `hiddenHrefs()` is the menu's own switch-off list
  // (the AI tile exists only once its server key does).
  const tWs = await getTranslations('ws');
  const groups: { title: string; items: { href: string; label: string; icon: IconName }[] }[] = [];
  for (const group of homeTileGroups(viewer, flow?.hrefs ?? [], hiddenHrefs())) {
    const items = [];
    for (const tile of group.tiles) {
      items.push({
        href: tile.href,
        label: await label(tile.item.namespace, tile.item.labelKey),
        icon: tile.item.icon,
      });
    }
    groups.push({ title: tWs(`name.${group.workspace}` as 'name.home'), items });
  }

  // Work somebody gave THIS person, on the screen everyone opens.
  //
  // Load-bearing rather than decorative: warehouse staff no longer carry
  // "my day" in their menu (the owner: they need warehouse work and nothing
  // else), so without this line a task assigned to a packer would exist and
  // never be seen. Hiding a screen must never be able to hide the work.
  const tt = await getTranslations('tasks');
  const day = await myDay(actor.id, endOfToday());
  /**
   * The COUNTS and not the rows' length. `myDay` caps each bucket at 40, so
   * `.length` topped out at 80 — and this banner is the screen everybody
   * opens, one tap from `/bugun`, which prints the true total with «+N». Two
   * screens disagreeing about the same person's workload is exactly what the
   * round that added the cap set out to stop.
   */
  const due = day.counts.overdue + day.counts.today;

  // Today's birthdays (0109, his 6c): the admins see every client's, a
  // seller their own clients'. The super admin's links open the message to
  // that one client; everybody else's open the card (the broadcast is his).
  const broadcaster = mayBroadcast(actor);
  const birthdays =
    broadcaster || actor.roles.includes('admin')
      ? await birthdaysOn(tashkentDay())
      : actor.permissions.has('crm.leads')
        ? await birthdaysOn(tashkentDay(), actor.id)
        : [];

  // «Meniki» of /savollar, for everybody a prixod's work can fall on (part 5) — a failed read is a home without the row.
  const prixodWork = mayOpenQuestions(actor)
    ? await myPrixodWork(actor).catch((err: unknown) => {
        console.warn('[home] prixod work not read', err instanceof Error ? err.message : err);
        return null;
      })
    : null;
  const tsv = await getTranslations('savollar');

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-ink-500">{new Date().toLocaleDateString('en-GB', { timeZone: OFFICE_TZ })}</p>
        {/* Two lines at most: a long full name used to push the first action
            below the fold on a 360 px screen. */}
        <h1 className="line-clamp-2 text-xl leading-tight">
          {t('welcome', { name: actor.fullName })}
        </h1>
      </div>

      {due > 0 && (
        <Link
          href="/bugun"
          data-testid="home-tasks"
          className={`flex items-center gap-3 rounded-2xl border p-3 shadow-card ${
            day.overdue.length > 0
              ? 'border-bad/30 bg-bad/10 text-bad'
              : 'border-warn/30 bg-warn/10 text-warn'
          }`}
        >
          <span className="text-xl">{day.counts.overdue > 0 ? '🔴' : '🟡'}</span>
          <span className="min-w-0 flex-1 font-bold">
            {day.counts.overdue > 0 ? tt('overdue') : tt('dueToday')} · {due}
          </span>
          <Icon name="chevronRight" className="h-5 w-5 opacity-70" />
        </Link>
      )}

      {birthdays.length > 0 && (
        <div
          data-testid="home-birthdays"
          className="rounded-2xl border border-good/30 bg-good/10 p-3 text-sm shadow-card"
        >
          <p className="font-bold text-good">🎂 {t('birthdays')}</p>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            {birthdays.map((b) => (
              <Link
                key={b.id}
                href={broadcaster ? `/admin/xabarlar?kod=${encodeURIComponent(b.clientCode)}` : `/admin/clients/${b.id}`}
                className="font-semibold text-ink-900 underline decoration-good/40"
              >
                {b.clientCode} · {b.name}
              </Link>
            ))}
          </p>
        </div>
      )}

      {prixodWork && prixodWork.mine > 0 && (
        <FlowRow
          href="/savollar?holat=meniki"
          icon="clipboard"
          label={tsv('homeMine')}
          sub={prixodWork.late > 0 ? tsv('homeLate', { n: prixodWork.late }) : null}
          count={prixodWork.mine}
          warn={prixodWork.late > 0}
          testid="home-prixod-work"
        />
      )}

      {flow ? (
        flow.kind === 'warehouse' ? (
          <WarehouseFlow flow={flow.counts} incoming={incoming} />
        ) : flow.kind === 'logist' ? (
          <LogistFlow flow={flow.counts} />
        ) : flow.kind === 'sales' ? (
          <SalesFlow flow={flow.counts} />
        ) : flow.kind === 'ved' ? (
          <VedFlow flow={flow.counts} />
        ) : (
          <AccountantFlow flow={flow.counts} />
        )
      ) : null}

      {/* The company's own numbers, for whoever runs it (round 107, item 4).
          NO LONGER exclusive with the role flows (round 109, the owner:
          «dashboard menda korinmadiku super adminda nega unday bolyabti»).
          The exclusivity WAS the cause: `buildHomeFlow` answers for any
          working role a person also carries, and an admin who sells too —
          which is how his own accounts are set up, one advert lead having
          landed on «bir admin va sotuvchi» — got the seller's day and no
          dashboard at all. The one person it was built for was the one
          person who could not see it. Both now, in the order they are used:
          the day's work above, the company below it. */}
      {isAnalyst(actor) ? <AdminDashboard actor={actor} /> : null}

      {/* The testid fences m9p's tile-pair measurement to the GRID — the
          dashboard above also links /bitimlar, and a bare `.first()` would
          measure the wrong element. */}
      <div data-testid="home-tiles" className="space-y-6">
        {groups.map((group) => (
          <Section key={group.title} title={group.title}>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {group.items.map((item) => (
                <Tile key={item.href} {...item} />
              ))}
            </div>
          </Section>
        ))}
      </div>
    </div>
  );
}

/**
 * The warehouse day, drawn as the day: receive is the big button — it is
 * 90 % of the work — and under it the remaining steps in the order they
 * happen, each with the number that says whether it needs attention now.
 * A row that reads «Yuklash · 2» is an instruction; a bare tile is a door.
 */
async function WarehouseFlow({ flow, incoming }: { flow: WarehouseFlowCounts; incoming: HomeTruckGroup[] }) {
  const t = await getTranslations('home');
  const tb = await getTranslations('batches');

  // Round 47, the owner's item 9: «skladga kutilayotgan yuklar degan narsa
  // kerak emas — faqat kelishi kutilayotgan partiyani qo'shsang bo'lgani».
  // A promise is a sales fact — it is written by a salesperson, chased by a
  // salesperson, and there is nothing a packer can DO with one. What the
  // warehouse acts on is a truck, so the promise row is gone and the trucks
  // heading here ride on the batches row instead. Both numbers make one badge
  // because both are answered on the same board.
  const batchSub = [
    flow.trucksIncoming > 0 && `🚛 ${t('flowTrucks', { n: flow.trucksIncoming })}`,
    flow.loadingBatches > 0 && `📦 ${t('flowLoading', { n: flow.loadingBatches })}`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Section title={t('flowTitle')}>
      <div className="space-y-2">
        <FlowRow
          href="/receive"
          icon="inbox"
          testid="flow-receive"
          label={t('receiving')}
          count={0}
          sub={null}
        />
        <IncomingTrucks groups={incoming} />
        <FlowRow
          href="/batches"
          icon="truck"
          testid="flow-batches"
          label={tb('title')}
          count={flow.trucksIncoming + flow.loadingBatches}
          sub={batchSub || null}
        />
        <FlowRow
          href="/issue"
          icon="handshake"
          testid="flow-issue"
          label={t('handover')}
          count={flow.readyBoxes}
          sub={flow.readyBoxes > 0 ? t('flowReady', { n: flow.readyBoxes }) : null}
        />
      </div>
    </Section>
  );
}

/**
 * The logist's day: rule on the plans, watch the trucks. Unscoped on
 * purpose — a logist watches the whole company's movement, which is exactly
 * what the shared warehouse counts return for an unscoped actor.
 */
async function LogistFlow({ flow }: { flow: LogistFlowCounts }) {
  const t = await getTranslations('home');
  const ta = await getTranslations('arrivals');
  const tp = await getTranslations('plans');
  const tb = await getTranslations('batches');
  const td = await getTranslations('dashboard');
  const tz = await getTranslations('pickups');
  const tlc = await getTranslations('lotCheck');
  const tu = await getTranslations('uncollected');
  const tbz = await getTranslations('bitimsiz');
  const ttk = await getTranslations('taxRefundTrack');

  const wh = flow.warehouse;
  const incoming = wh.trucksIncoming + wh.expectedWaiting;
  const arrivalsSub = [
    wh.trucksIncoming > 0 && `🚛 ${t('flowTrucks', { n: wh.trucksIncoming })}`,
    wh.expectedWaiting > 0 && `📦 ${t('flowExpected', { n: wh.expectedWaiting })}`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Section title={t('flowTitle')}>
      <div className="space-y-2">
        <FlowRow
          href="/plans"
          icon="clipboard"
          testid="logist-flow-hero"
          label={tp('title')}
          count={flow.plansPending}
          sub={flow.plansPending > 0 ? t('flowPlansPending', { n: flow.plansPending }) : null}
        />
        <FlowRow
          href="/batches"
          icon="truck"
          testid="logist-flow-batches"
          label={t('loading')}
          count={wh.loadingBatches}
          sub={wh.loadingBatches > 0 ? t('flowLoading', { n: wh.loadingBatches }) : null}
        />
        <FlowRow
          href="/arrivals"
          icon="clock"
          testid="logist-flow-arrivals"
          label={ta('title')}
          count={incoming}
          warn={wh.expectedLate > 0}
          sub={
            arrivalsSub || wh.expectedLate > 0 ? (
              <>
                {arrivalsSub}
                {wh.expectedLate > 0 && (
                  <span className="text-warn">
                    {arrivalsSub && ' · '}⚠ {t('flowLate', { n: wh.expectedLate })}
                  </span>
                )}
              </>
            ) : null
          }
        />
        <FlowRow
          href="/transit"
          icon="map"
          testid="logist-flow-transit"
          label={tb('transitReport')}
          count={wh.trucksIncoming}
          sub={null}
        />
        <FlowRow
          href={
            flow.pickups.noCost > 0
              ? '/zavod?holat=xarajatsiz'
              : flow.pickups.costNoCargo > 0
                ? '/zavod?holat=closed'
                : '/zavod?holat=arrived'
          }
          icon="truck"
          testid="logist-flow-pickups"
          label={tz('title')}
          count={flow.pickups.noCost + flow.pickups.unlinked + flow.pickups.costNoCargo + flow.pickups.staleOpen}
          warn={flow.pickups.noCost > 0 || flow.pickups.costNoCargo > 0}
          sub={
            flow.pickups.noCost || flow.pickups.unlinked || flow.pickups.costNoCargo || flow.pickups.staleOpen
              ? [
                  flow.pickups.noCost ? `⚠ ${tz('homeNoCost', { n: flow.pickups.noCost })}` : '',
                  flow.pickups.costNoCargo ? `⚠ ${tz('homeCostNoCargo', { n: flow.pickups.costNoCargo })}` : '',
                  flow.pickups.unlinked ? tz('homeUnlinked', { n: flow.pickups.unlinked }) : '',
                  flow.pickups.staleOpen ? tz('homeStaleOpen', { n: flow.pickups.staleOpen }) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : null
          }
        />
        <FlowRow
          href="/dashboard"
          icon="wallet"
          testid="logist-flow-costs"
          label={td('costMissing')}
          count={flow.costMissing}
          warn={flow.costMissing > 0}
          sub={null}
        />
        {/* 0116: every client's cargo waiting past the warn line in Tashkent
            and Andijan. A missed budget (null) leaves a plain link. */}
        <FlowRow
          href="/my-clients/olib-ketilmagan"
          icon="clock"
          testid="logist-flow-uncollected"
          label={tu('homeRow')}
          count={flow.uncollected ?? 0}
          warn={(flow.uncollected ?? 0) > 0}
          sub={flow.uncollected ? tu('homeSub', { n: flow.uncollected }) : null}
        />
        {/* «Yuk ma'lumoti tekshirildi» (0123): the worklist his request is
            about — prixods in a Chinese warehouse nobody has confirmed with
            the client — opening on exactly that filter. */}
        <FlowRow
          href="/stock?tek=yoq"
          icon="check"
          testid="logist-flow-unchecked"
          label={tlc('homeRow')}
          count={flow.unchecked ?? 0}
          warn={(flow.unchecked ?? 0) > 0}
          sub={flow.unchecked ? tlc('prixodCount', { n: flow.unchecked }) : null}
        />
        {/* «Bitimsiz / hisobsiz yuk» (0153): the «Sotuvchisiz» bucket — cargo no seller
            will hear about, so the office is the one who must. Not drawn one migration
            behind; a missed budget (null) leaves a plain link. */}
        {flow.bitimsizOn && (
          <FlowRow
            href="/my-clients/bitimsiz?sotuvchi=none"
            icon="handshake"
            testid="logist-flow-bitimsiz"
            label={tbz('homeRow')}
            count={flow.bitimsiz ?? 0}
            warn={(flow.bitimsiz ?? 0) > 0}
            sub={flow.bitimsiz ? tbz('homeSellerless', { n: flow.bitimsiz }) : null}
          />
        )}
        {/* Tax refunds nobody has moved (0169) — what the morning message lists. */}
        {flow.taxRefund !== null && (
          <FlowRow
            href="/tax-refund"
            icon="wallet"
            testid="logist-flow-tax-refund"
            label={ttk('title')}
            sub={null}
            count={flow.taxRefund}
            warn={flow.taxRefund > 0}
          />
        )}
      </div>
    </Section>
  );
}

/**
 * The sales day starts with the phone: who promised to be called today. The
 * scope is always the manager themselves — sales_manager holds no view_all.
 */
async function SalesFlow({ flow }: { flow: SalesFlowCounts }) {
  const t = await getTranslations('home');
  const tc = await getTranslations('crm');
  const tg = await getTranslations('cargo');
  const tdl = await getTranslations('deals');
  const tt = await getTranslations('tasks');
  const tu = await getTranslations('uncollected');
  const tbz = await getTranslations('bitimsiz');

  return (
    <Section title={t('flowTitle')}>
      <div className="space-y-2">
        <FlowRow
          href="/crm/today"
          icon="phone"
          testid="sales-flow-hero"
          label={tc('today')}
          count={flow.callsDue}
          warn={flow.callsOverdue > 0}
          sub={flow.callsOverdue > 0 ? `⚠ ${tt('overdue')} · ${flow.callsOverdue}` : null}
        />
        {/* Bitimlar then CRM, in that order and next to each other — the
            same pairing the tile grid now leads with (nav.ts sectionSales),
            so the two shapes of this screen do not argue about where a
            salesperson's jobs live. */}
        <FlowRow
          href="/bitimlar"
          icon="handshake"
          testid="sales-flow-deals"
          label={tdl('title')}
          count={flow.openDeals}
          sub={null}
        />
        <FlowRow
          href="/crm"
          icon="target"
          testid="sales-flow-crm"
          label={tc('funnel')}
          count={flow.openLeads}
          sub={null}
        />
        <FlowRow
          href="/suhbatlar"
          icon="chat"
          testid="sales-flow-chats"
          label={tc('conversations')}
          count={flow.waitingChats}
          warn={flow.waitingChats > 0}
          sub={flow.waitingChats > 0 ? `✉️ ${tc('waitingOnUs')}` : null}
        />
        <FlowRow
          href="/my-clients?filter=debt"
          icon="wallet"
          testid="sales-flow-debtors"
          label={tg('withDebt')}
          count={flow.debtors}
          sub={null}
        />
        {/* 0116: my clients' cargo waiting past the warn line — the same
            count the list opens on (`uncollectedHref` names the seller for
            a viewer whose bare page would show every client). */}
        <FlowRow
          href={flow.uncollectedHref}
          icon="clock"
          testid="sales-flow-uncollected"
          label={tu('homeRow')}
          count={flow.uncollected}
          warn={flow.uncollected > 0}
          sub={flow.uncollected > 0 ? tu('homeSub', { n: flow.uncollected }) : null}
        />
        {/* «Bitimsiz / hisobsiz yuk» (0153): my clients' prixods with no deal (❌) or no
            calculation price (⚠️) — the list's own count, opening on exactly those rows. */}
        {flow.bitimsiz && (
          <FlowRow
            href={flow.bitimsizHref}
            icon="handshake"
            testid="sales-flow-bitimsiz"
            label={tbz('homeRow')}
            count={flow.bitimsiz.noDeal + flow.bitimsiz.noCalc}
            warn={flow.bitimsiz.noDeal + flow.bitimsiz.noCalc > 0}
            sub={
              flow.bitimsiz.noDeal + flow.bitimsiz.noCalc > 0
                ? tbz('homeSub', { noDeal: flow.bitimsiz.noDeal, noCalc: flow.bitimsiz.noCalc })
                : null
            }
          />
        )}
      </div>
    </Section>
  );
}

/**
 * The VED manager's day (round 30, the last working role without a home):
 * the hisoblash queue first — it is the only queue with MINUTES on it —
 * then the paperwork the departed trucks are waiting on, then the goods
 * still without a code.
 */
async function VedFlow({ flow }: { flow: VedFlowCounts }) {
  const t = await getTranslations('home');
  const tlc = await getTranslations('lotCheck');
  return (
    <Section title={t('flowTitle')}>
      <div className="space-y-2">
        {/* The calculation queue is the hero again (VED phase A): it is the
            only queue in the company with MINUTES on it, and the person who
            keeps it moving is this one. Drawn even at zero — the href is
            named in the flow's `hrefs`, so its tile is suppressed below, and
            a row hidden on a quiet morning would leave no door at all
            (round 83's trap). `ved-flow-hero` keeps its testid: round 24's
            rule says a hero is an ordinary row, and the testid names the
            POSITION rather than the destination. */}
        <FlowRow
          href="/hisoblash"
          icon="report"
          testid="ved-flow-hero"
          label={t('flowCalcOpen')}
          count={flow.calcOpen}
          warn={flow.calcLate > 0}
          sub={flow.calcLate > 0 ? `${flow.calcLate} ${t('flowCalcLate')}` : null}
        />
        <FlowRow
          href="/batches"
          icon="inbox"
          testid="ved-flow-papers"
          label={t('flowDocsPending')}
          count={flow.docsPending}
          warn={flow.docsPending > 0}
          sub={null}
        />
        <FlowRow
          href="/bitimlar"
          icon="report"
          testid="ved-flow-tnved"
          label={t('flowTnvedMissing')}
          count={flow.tnvedMissing}
          sub={null}
        />
        {/* The logist's worklist row, for the VED too (his 1a) — the VED is
            the one who finds the mismatch while making the invoice. */}
        <FlowRow
          href="/stock?tek=yoq"
          icon="check"
          testid="ved-flow-unchecked"
          label={tlc('homeRow')}
          count={flow.unchecked ?? 0}
          warn={(flow.unchecked ?? 0) > 0}
          sub={flow.unchecked ? tlc('prixodCount', { n: flow.unchecked }) : null}
        />
        {/* «Tasdiqlash kerak» (0119): the guesses on this person's seals,
            drawn only when there are some — the control screen has its own
            door from /hisoblash, so a quiet row here would be noise, and the
            href is not in the flow's `hrefs` (no tile is suppressed by it). */}
        {flow.calcLinksPending > 0 && (
          <FlowRow
            href="/hisoblash/nazorat"
            icon="check"
            testid="ved-flow-links"
            label={t('flowCalcLinks')}
            count={flow.calcLinksPending}
            warn
            sub={null}
          />
        )}
      </div>
    </Section>
  );
}

/**
 * The accountant's day is the money's day: where it sits, who owes it, what
 * has not been posted yet.
 */
async function AccountantFlow({ flow }: { flow: MoneyFlowCounts }) {
  const t = await getTranslations('home');
  const tacc = await getTranslations('accounting');
  const td = await getTranslations('dashboard');
  const tfin = await getTranslations('finance');

  const usd = (value: number) => `$${value.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

  return (
    <Section title={t('flowTitle')}>
      <div className="space-y-2">
        <FlowRow
          href="/accounting"
          icon="briefcase"
          testid="acc-flow-hero"
          label={tacc('title')}
          count={0}
          sub={
            <>
              {td('monthCharged')} {usd(flow.snapshot.revenueMonth)} · {td('monthPaidNet')}{' '}
              {usd(flow.snapshot.paidMonth)}
              {/* The net figure's three parts, each the number the cash flow
                  and the register print for the same month (U26). */}
              <span className="block" data-testid="acc-flow-paid-parts">
                {td('monthPaidParts', {
                  till: usd(flow.snapshot.paidParts.toTill),
                  partner: usd(flow.snapshot.paidParts.viaPartner),
                  refunded: usd(flow.snapshot.paidParts.refunded),
                })}
              </span>
            </>
          }
        />
        <FlowRow
          href="/accounting/receivables"
          icon="wallet"
          testid="acc-flow-receivables"
          label={tacc('receivables')}
          count={flow.snapshot.debtors}
          warn={flow.snapshot.receivableOld > 0}
          sub={
            flow.snapshot.receivable > 0 ? (
              <>
                {usd(flow.snapshot.receivable)}
                {flow.snapshot.receivableOld > 0 && (
                  <span className="text-warn">
                    {' · '}⚠ {td('debtOld', { amount: usd(flow.snapshot.receivableOld) })}
                  </span>
                )}
              </>
            ) : null
          }
        />
        {/* 0104: landed cargo with no price — the list whose rows the
            counter's ban refuses, all history (the owner's Q4 c). */}
        <FlowRow
          href="/finance/narxsiz"
          icon="wallet"
          testid="acc-flow-unbilled"
          label={tfin('unbilledLink')}
          count={flow.unbilled ?? 0}
          warn={(flow.unbilled ?? 0) > 0}
          sub={flow.unbilled ? t('flowUnbilled', { n: flow.unbilled }) : null}
        />
        <FlowRow
          href="/finance/reestr?joylanmagan=1"
          icon="exchange"
          testid="acc-flow-unassigned"
          label={t('flowUnassignedPayments')}
          count={flow.unassignedPayments}
          warn={flow.unassignedPayments > 0}
          sub={null}
        />
        {/* 0101: cargo costs the warehouse or the logist typed, whose kassa
            only the accountant can name — or mark as a colleague's own money,
            or merge with the expense it was typed a second time as. */}
        <FlowRow
          href="/accounting/xarajat-kassa"
          icon="wallet"
          testid="acc-flow-cost-kassa"
          label={t('flowUnplacedCosts')}
          count={flow.unplacedCosts}
          warn={flow.unplacedCosts > 0}
          sub={null}
        />
        {/* Round 29: who paid what, row for row — the read half of «kimdan
            qancha pul oldim»; the write half stays on the client's ledger. */}
        <FlowRow
          href="/finance/reestr"
          icon="report"
          testid="acc-flow-payments"
          label={tfin('paymentsRegister')}
          count={0}
          // The register's OWN figure — every payment of the month, no
          // refund — because that is the page this row opens (U26).
          sub={`${td('monthPayments')} ${usd(flow.snapshot.paidParts.toTill + flow.snapshot.paidParts.viaPartner)}`}
        />
        {/* Rent and salaries whose day has come and nobody has paid (owner's
            Q6): nothing posts by itself, so this is the list a kassa holder
            works from — «To'landi» on the day the money actually leaves. */}
        <FlowRow
          href="/accounting/expenses#recurring"
          icon="calendar"
          testid="acc-flow-recurring"
          label={t('flowRecurringDue')}
          count={flow.recurringDue}
          warn={flow.recurringDue > 0}
          sub={flow.recurringDue > 0 ? tacc('recurring') : null}
        />
        <FlowRow
          href="/dashboard"
          icon="chart"
          testid="acc-flow-costs"
          label={td('costMissing')}
          count={flow.costMissing}
          warn={flow.costMissing > 0}
          sub={null}
        />
      </div>
    </Section>
  );
}

function FlowRow({
  href,
  icon,
  label,
  sub,
  count,
  warn = false,
  testid,
}: {
  href: string;
  icon: IconName;
  label: string;
  sub: React.ReactNode;
  count: number;
  warn?: boolean;
  testid: string;
}) {
  return (
    <Link href={href} data-testid={testid} className="card-tap flex items-center gap-3 !p-3">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold leading-tight">{label}</span>
        {sub && <span className="block text-xs text-ink-500">{sub}</span>}
      </span>
      {/* The number only when there IS one: a zero pill on every quiet row
          teaches the eye to skip the pills entirely. */}
      {count > 0 && (
        <span
          data-testid={`${testid}-count`}
          className={`num rounded-full px-2.5 py-0.5 text-sm font-extrabold ${
            warn ? 'bg-warn/10 text-warn' : 'bg-brand-50 text-brand-700'
          }`}
        >
          {count}
        </span>
      )}
      <Icon name="chevronRight" className="h-5 w-5 shrink-0 text-ink-500 opacity-60" />
    </Link>
  );
}

/**
 * Icon left, label right — from `sm` up. On a phone the icon sits ABOVE the
 * label, still left-aligned.
 *
 * A stacked tile centred the text, and Russian/Uzbek screen names are long —
 * "Инвентаризация" broke across three ragged lines. Reading left to right
 * also matches the sidebar and the sheet, so the same screen looks the same
 * wherever it is offered. But at 360 px a two-column tile leaves the label
 * ~90 px beside its icon, narrower than one long word, and `anywhere` then
 * cut the word itself — «Календар/ь», «Инвентари/зация», «Админист/
 * рирование» (measured, the owner's «oynab ketibti»). Above the icon the
 * label gets the tile's whole width and breaks between words, at 13 px so
 * «Инвентаризация» and «Управленческий» fit whole (134 and 135 px at 14 px in
 * a 133 px box). «Администрирование» fits nowhere at two columns: `hyphens`
 * breaks it with a hyphen where the phone has the language's dictionary, and
 * `anywhere` stays as the net that keeps it from widening the page (#400).
 */
function Tile({ href, label, icon }: { href: string; label: string; icon: IconName }) {
  return (
    <Link
      href={href}
      className="card-tap flex min-h-16 flex-col items-start gap-1.5 !p-3 sm:flex-row sm:items-center sm:gap-2.5"
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700 sm:h-9 sm:w-9">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <span className="text-[13px] font-bold leading-tight hyphens-auto [overflow-wrap:anywhere] sm:text-sm">{label}</span>
    </Link>
  );
}
