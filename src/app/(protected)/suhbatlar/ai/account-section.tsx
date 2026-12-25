import type { getTranslations } from 'next-intl/server';
import { calendarDaysBetween, tashkentDay } from '@/modules/platform/time/tashkent';
import { accountPanel } from '@/modules/wms/agent/account-state';
import {
  RAMP_PER_DAY_MAX,
  readReserve,
  reserveCandidates,
  switchRefusals,
} from '@/modules/wms/agent/accounts';
import { ACCOUNT_STATE_KEYS, ACCOUNT_STEP_KEYS, RESERVE_NEED_KEYS } from './labels';
import { AccountStateForm, ReserveCheckedButton, ReserveForm, ReserveRampForm, ReserveSwitchButton } from './account-ui';

type T = Awaited<ReturnType<typeof getTranslations<'agentAi'>>>;

/** After this many days nobody can say the reserve's SIM is still paid (the operators take a silent number back). */
const CHECK_EVERY_DAYS = 30;

/** The state of the number the AI speaks from, and what a person has to do about it. Nothing before 0161's table. */
export async function AccountStateSection({
  t,
  holderId,
  mayState,
}: {
  t: T;
  holderId: string | null;
  mayState: boolean;
}) {
  const panel = await accountPanel(holderId);
  if (!panel) return null;
  const bad = panel.state !== 'ok';
  return (
    <section className="card space-y-2" data-testid="agent-account" data-state={panel.state}>
      <h2 className="section-title">{t('account.title')}</h2>
      <p className={`text-sm font-semibold [overflow-wrap:anywhere] ${bad ? 'text-bad' : 'text-good'}`} data-testid="agent-account-now">
        {panel.phone} · {t(ACCOUNT_STATE_KEYS[panel.state] as 'account.state.ok')}
      </p>
      {panel.state !== 'ok' && <p className="text-sm text-ink-700">{t(ACCOUNT_STEP_KEYS[panel.state] as 'account.step.limited')}</p>}
      {panel.writeFirstOffUntil && (
        <p className="text-sm text-ink-700" data-testid="agent-account-quiet-until">
          {t('account.quietUntil', { day: panel.writeFirstOffUntil.split('-').reverse().join('.') })}
        </p>
      )}
      {bad && mayState && <AccountStateForm accountId={panel.accountId} signedOut={panel.signedOut} />}
    </section>
  );
}

/** The reserve number: who it is, whether it is healthy, and everything that still stands before a move. */
export async function ReserveSection({ t, ready, now }: { t: T; ready: boolean; now: Date }) {
  if (!ready) return null;
  const [reserve, candidates] = await Promise.all([readReserve(now), reserveCandidates()]);
  const refusals = switchRefusals(reserve);
  const options = candidates.map((c) => ({ id: c.id, label: `${c.name} · ${c.phone}` }));
  // A reserve that is no longer a candidate (signed out, box unticked) stays in its own list, or a save would drop it.
  if (reserve && !options.some((o) => o.id === reserve.userId)) {
    options.unshift({ id: reserve.userId, label: `${reserve.name} · ${reserve.phone ?? '—'}` });
  }
  const checkedDays = reserve?.phoneCheckedAt ? calendarDaysBetween(tashkentDay(reserve.phoneCheckedAt), tashkentDay(now)) : null;
  return (
    <section className="card space-y-3" data-testid="agent-reserve">
      <h2 className="section-title">{t('reserve.title')}</h2>
      <p className="text-xs text-ink-500">{t('reserve.hint')}</p>
      <ReserveForm key={reserve?.userId ?? ''} current={reserve?.userId ?? ''} candidates={options} />
      {options.length === 0 && (
        <p className="text-sm text-ink-700" data-testid="agent-reserve-none">
          {t('reserve.noCandidates')}
        </p>
      )}
      {reserve && (
        <>
          <p
            className={`text-sm ${checkedDays === null || checkedDays > CHECK_EVERY_DAYS ? 'text-warn' : 'text-ink-700'}`}
            data-testid="agent-reserve-age"
          >
            {checkedDays === null
              ? t('reserve.neverChecked')
              : checkedDays === 0
                ? t('reserve.checkedToday')
                : t('reserve.checkedAgo', { days: checkedDays })}
          </p>
          <ReserveCheckedButton />
          <ReserveRampForm key={reserve.rampPerDay} perDay={reserve.rampPerDay} max={RAMP_PER_DAY_MAX} />
        </>
      )}
      {reserve && refusals.length === 0 ? (
        <ReserveSwitchButton perDay={reserve.rampPerDay} />
      ) : (
        <div className="space-y-1" data-testid="agent-reserve-needs">
          <p className="text-sm font-semibold">{t('reserve.needTitle')}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-700">
            {refusals.map((r) => (
              <li key={r}>{t(RESERVE_NEED_KEYS[r] as 'reserve.need.no_reserve')}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
