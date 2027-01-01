import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { BackLink } from '@/components/back-link';
import { PageHeader } from '@/components/ui/page';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { clientVedRows, vedTeam } from '@/modules/wms/receipts/client-ved';
import { currentDeputy } from '@/modules/wms/receipts/deputy';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { questionsReady } from '@/modules/wms/receipts/questions-ready';
import { ClientVedSelect, DeputyForm, VedTeam } from './ved-forms';

const SHOWN = 100;

/** «Mijozlar va VED» (0180, docs/PRIXOD-TARTIBI.md): one client, one VED — and who is away. */
export default async function ClientVedsPage({ searchParams }: { searchParams: Promise<{ q?: string; ved?: string }> }) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('admin.users.manage')) redirect('/');
  const t = await getTranslations('savollar');
  if (!(await questionsReady())) {
    return (
      <div className="mx-auto max-w-lg space-y-4 md:max-w-3xl">
        <PageHeader icon="users" title={t('ved.title')} />
        <p className="text-sm text-ink-500">{t('errors.server_behind')}</p>
      </div>
    );
  }
  const params = await searchParams;
  const q = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 80);
  const ved = params.ved === 'yoq' ? null : isUuidShaped(params.ved) ? params.ved : undefined;
  const [deputy, members, rows, untied] = await Promise.all([
    currentDeputy(new Date()),
    vedTeam(),
    clientVedRows({ q, ved }),
    clientVedRows({ ved: null }).then((list) => list.length),
  ]);
  const options = members.map(({ id, name }) => ({ id, name }));
  return (
    <div className="mx-auto max-w-lg space-y-4 md:max-w-3xl">
      <BackLink href="/savollar" label={t('title')} />
      <PageHeader icon="users" title={t('ved.title')} />
      <VedTeam key={`team:${members.map((m) => `${m.id}:${m.clients > 0}`).join()}`} members={members} untied={untied} />
      <DeputyForm key={`deputy:${deputy?.userId ?? ''}`} members={members} deputy={deputy} today={tashkentDay()} />
      <form method="get" className="flex gap-2">
        {params.ved && <input type="hidden" name="ved" value={params.ved} />}
        <input name="q" defaultValue={q} className="input min-w-0 flex-1" placeholder={t('ved.search')} aria-label={t('ved.search')} />
        <button type="submit" className="btn-secondary">
          🔍
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        <Link href="/savollar/ved" className={ved === undefined ? 'chip-brand' : 'chip-neutral'}>
          {t('ved.all')}
        </Link>
        <Link href="/savollar/ved?ved=yoq" className={ved === null ? 'chip-brand' : 'chip-neutral'}>
          {t('ved.none')} <b>{untied}</b>
        </Link>
        {members
          .filter((member) => member.clients > 0)
          .map((member) => (
            <Link key={member.id} href={`/savollar/ved?ved=${member.id}`} className={ved === member.id ? 'chip-brand' : 'chip-neutral'}>
              {member.name} <b>{member.clients}</b>
            </Link>
          ))}
      </div>
      {rows.length > SHOWN && <p className="text-xs text-ink-500">{t('capped', { shown: SHOWN, total: rows.length })}</p>}
      <div className="card divide-y divide-line !p-0">
        {rows.slice(0, SHOWN).map((row) => (
          <div key={row.id} className="flex items-center gap-3 p-3 text-sm" data-testid="client-ved-row">
            <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <b className="font-mono">{row.code}</b> {row.name}
              <span className="block text-xs text-ink-500">{t('ved.prixods', { n: row.prixods })}</span>
            </p>
            <ClientVedSelect clientId={row.id} vedId={row.vedId} options={options} />
          </div>
        ))}
      </div>
    </div>
  );
}
