import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { EmptyState, PageHeader } from '@/components/ui/page';
import { trimMeasure } from '@/modules/wms/receipts/card-totals';
import { isClerk, isMine, mayOpenQuestions, questionRows, visibleRows, type QuestionRow } from '@/modules/wms/receipts/questions';
import { maySeeDay } from '@/modules/wms/receipts/work-door';
import { questionsReady } from '@/modules/wms/receipts/questions-ready';
import { turnFaces } from './words';

const SHOWN = 200;
const TABS = ['meniki', 'savol', 'ved', 'logist', 'kechikkan', 'tugagan'] as const;
type Tab = (typeof TABS)[number];
const TONE = { good: 'text-good', warn: 'text-warn', bad: 'text-bad' };

/**
 * «Prixod savollari» (0180, docs/PRIXOD-TARTIBI.md): every prixod still in
 * China, whose turn it is and what is missing. «Meniki» first — a person opens
 * the page to see what THEY owe today.
 */
export default async function QuestionsPage({ searchParams }: { searchParams: Promise<{ holat?: string; q?: string }> }) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!mayOpenQuestions(actor)) redirect('/');
  const t = await getTranslations('savollar');
  if (!(await questionsReady())) {
    return (
      <div className="mx-auto max-w-lg space-y-4 md:max-w-4xl">
        <PageHeader icon="clipboard" title={t('title')} />
        <p className="text-sm text-ink-500">{t('errors.server_behind')}</p>
      </div>
    );
  }
  const params = await searchParams;
  const q = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 80);
  const needle = q.toLowerCase();
  const everything = await questionRows({ now: new Date() });
  const clerks = everything[0]?.clerks ?? [];
  const clerk = isClerk(actor, clerks);
  // Said only to whoever can cure it, and only while there is something for that person to do.
  const nobody =
    clerks.length === 0 && actor.permissions.has('admin.users.manage')
      ? everything.filter((row) => row.askerId === null && row.owed.some((one) => one.owner === 'ask')).length
      : 0;
  const all = visibleRows(everything, actor).filter(
    (row) =>
      !needle ||
      [row.code, row.number, row.clientName, row.goodsName, row.askerName, row.vedName].some((value) =>
        (value ?? '').toLowerCase().includes(needle),
      ),
  );
  const inTab: Record<Tab, (row: QuestionRow) => boolean> = {
    meniki: (row) => isMine(row, actor, clerk),
    savol: (row) => row.owed.some((one) => one.owner === 'ask'),
    ved: (row) => row.owed.some((one) => one.owner === 'ved'),
    logist: (row) => row.owed.some((one) => one.owner === 'logist'),
    kechikkan: (row) => row.late > 0,
    tugagan: (row) => row.turn === 'done',
  };
  const label: Record<Tab, string> = {
    meniki: t('tabs.mine'),
    savol: t('tabs.ask'),
    ved: t('tabs.ved'),
    logist: t('tabs.logist'),
    kechikkan: t('tabs.late'),
    tugagan: t('tabs.done'),
  };
  const asked = TABS.find((tab) => tab === params.holat);
  // Nobody's «mine» is the logist's: he opens the page to see what he waits for.
  const tab: Tab = asked ?? (all.some(inTab.meniki) ? 'meniki' : 'savol');
  const tabRows = all.filter(inTab[tab]).sort((a, b) => b.late - a.late || a.receivedAt.getTime() - b.receivedAt.getTime());
  const rows = tabRows.slice(0, SHOWN);
  const href = (to: Tab) => `/savollar?${new URLSearchParams({ holat: to, ...(q ? { q } : {}) })}`;

  return (
    <div className="mx-auto max-w-lg space-y-4 md:max-w-4xl">
      <PageHeader icon="clipboard" title={t('title')} />
      <p className="text-sm text-ink-500">{t('hint')}</p>
      {maySeeDay(actor) && (
        <Link href="/savollar/kun" className="btn-secondary btn-sm" data-testid="questions-day">
          📋 {t('day.title')}
        </Link>
      )}
      {nobody > 0 && (
        <p className="rounded-lg bg-warn/10 p-3 text-sm font-semibold text-warn" data-testid="questions-no-clerk">
          ⚠️ {t('noClerk', { n: nobody })}{' '}
          <Link href="/admin/users" className="underline">
            {t('noClerkDoor')}
          </Link>
        </p>
      )}
      <div className="flex flex-wrap gap-2" data-testid="questions-tabs">
        {TABS.map((key) => (
          <Link key={key} href={href(key)} data-testid={`questions-tab-${key}`} className={key === tab ? 'chip-brand' : 'chip-neutral'}>
            {label[key]} <b>{all.filter(inTab[key]).length}</b>
          </Link>
        ))}
      </div>
      <form method="get" className="flex gap-2">
        <input type="hidden" name="holat" value={tab} />
        <input name="q" defaultValue={q} className="input min-w-0 flex-1" placeholder={t('search')} aria-label={t('search')} />
        <button type="submit" className="btn-secondary">
          🔍
        </button>
      </form>
      {tabRows.length > rows.length && (
        <p className="text-xs text-ink-500">{t('capped', { shown: rows.length, total: tabRows.length })}</p>
      )}
      {rows.length === 0 ? (
        <EmptyState icon="clipboard" title={t(tab === 'meniki' ? 'emptyMine' : 'empty')} />
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
              <Link
                key={row.receiptId}
                href={`/receipts/${row.receiptId}#savollar`}
                className="card block space-y-1 !p-3 text-sm"
                data-testid="questions-row"
              >
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-mono font-bold text-brand-700 [overflow-wrap:anywhere]">{row.code ?? t('unclaimed')}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{row.goodsName}</span>
                </p>
                <p className="text-xs text-ink-500">
                  {row.number} · {row.warehouse} · {row.boxes} 📦 · {trimMeasure(row.kg.toFixed(2))} kg · {trimMeasure(row.m3.toFixed(3))} m³
                </p>
                {row.returned && <p className="text-bad [overflow-wrap:anywhere]">↩️ {row.returned.reason}</p>}
                {turnFaces(row, t).map((face) => (
                  <p key={face.text} className={`font-semibold [overflow-wrap:anywhere] ${TONE[face.tone]}`}>
                    {face.text}
                  </p>
                ))}
              </Link>
          ))}
        </div>
      )}
    </div>
  );
}
