import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { EmptyState } from '@/components/ui/page';
import { issuingWarehousesOf } from '@/modules/wms/warehouses/issuing';
import { IssueScreen } from './issue-screen';

export default async function IssuePage() {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('scan.issue')) redirect('/');
  const t = await getTranslations('issue');
  // Only some warehouses hand cargo to a client (owner: TAS and AND). The
  // permission alone used to offer this screen at every warehouse, including
  // the Chinese ones where no client has ever collected anything.
  const whs = await issuingWarehousesOf(actor);

  return (
    <div className="mx-auto max-w-lg md:max-w-3xl">
      <h1 className="mb-3 text-xl font-bold">🤝 {t('title')}</h1>
      {whs.length === 0 ? (
        <EmptyState icon="handshake" title={t('noIssuingWarehouse')} />
      ) : (
        <IssueScreen warehouses={whs} />
      )}
    </div>
  );
}
