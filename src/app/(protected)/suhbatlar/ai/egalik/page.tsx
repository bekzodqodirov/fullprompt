import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/page';
import { getActor } from '@/modules/platform/rbac/authorize';
import { db } from '@/modules/platform/db/client';
import { logger } from '@/modules/platform/logger';
import { AGENT_BIG_CUSTOMER_M3_MAX, getSetting } from '@/modules/platform/settings/service';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { personNames } from '@/modules/wms/agent/card-reader';
import { mayGovernAgent, mayRunAgent, readAgentConfig } from '@/modules/wms/agent/config';
import { designatedRows } from '@/modules/wms/agent/designations';
import { AGENT_PAGE } from '@/modules/wms/agent/web-door';
import { companyMoneySight } from '@/modules/wms/finance/scope';
import { kpiPayable } from '@/modules/wms/staff/kpi-service';
import { seatCounting } from '@/modules/wms/staff/seat-mode';
import { OwnershipForm } from './ownership-form';

/**
 * «AI mijozlari kimniki» (stage 5 P5): one choice of three, the monthly line past which a client of the AI's is asked
 * about, and whether the seat's KPI is payable. Opened by whoever opens the AI page; written by the seat's own door
 * (`mayGovernAgent`), so for everybody else the boxes are read-only. What the seat is still owed stands above the
 * choice, because the choice also decides whether it will ever be paid.
 */
export default async function AgentOwnershipPage() {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const config = await readAgentConfig();
  if (!mayRunAgent(actor, config)) redirect('/');
  const t = await getTranslations('agentAi');
  const [counting, bigCustomerM3, rota, bigCustomerPeople] = await Promise.all([
    seatCounting(),
    getSetting('agent_big_customer_m3_month'),
    designatedRows('handover_seller', db),
    designatedRows('big_customer', db),
  ]);
  const seatName = counting.seatId ? ((await personNames([counting.seatId])).get(counting.seatId) ?? '—') : null;
  let owedUsd: number | null = null;
  if (counting.seatIds.length > 0 && companyMoneySight(actor)) {
    try {
      // A number the AI moved away from is still owed what it earned: one sum over all of them.
      let sum = 0;
      for (const id of counting.seatIds) sum += (await kpiPayable(db, id, tashkentDay())).payableUsd;
      owedUsd = sum;
    } catch (err) {
      // The choice must stay reachable on a morning the KPI cannot be read; the line is simply not drawn.
      logger.error({ err }, '[agent] seat payable could not be read');
    }
  }
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader icon="chat" back={{ href: `${AGENT_PAGE}?bolim=sozlamalar`, label: t('title') }} title={t('egalik.title')} subtitle={t('egalik.subtitle')} />
      <p className="card text-sm" data-testid="egalik-seat">
        {seatName ? t('egalik.seat', { name: seatName }) : t('egalik.noSeat')}
        {owedUsd !== null && (
          <span className="mt-1 block font-semibold tabular-nums" data-testid="egalik-owed">
            {t('egalik.owed', { usd: owedUsd.toFixed(2) })}
          </span>
        )}
      </p>
      <OwnershipForm
        ownership={counting.ownership}
        pay={counting.pay}
        bigCustomerM3={Number(bigCustomerM3)}
        max={AGENT_BIG_CUSTOMER_M3_MAX}
        editable={mayGovernAgent(actor)}
        rotaEmpty={rota.length === 0}
        bigCustomerEmpty={bigCustomerPeople.length === 0}
      />
      <Link href={`${AGENT_PAGE}?bolim=kimga`} className="btn-secondary" data-testid="egalik-people">
        {t('egalik.people')}
      </Link>
    </div>
  );
}
