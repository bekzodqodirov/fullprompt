import { getTranslations } from 'next-intl/server';
import { backupStatus } from '@/modules/platform/backup/objects';
import { diskLines, formatBytes, type DiskLine } from '@/modules/platform/backup/disk';
import { mayGovernBackup, telegramBackupView, type TelegramBackupView } from '@/modules/platform/backup/telegram';
import { tashkentMinute } from '@/modules/platform/time/tashkent';
import { BackupTelegramForm } from './backup-telegram-form';

/**
 * Is the business actually being copied off this machine?
 *
 * The one subsystem whose failure is invisible from every screen: the app
 * keeps working perfectly while nothing has left the server for a month, and
 * the day anybody finds out is the day they need it. «Check the logs» is not
 * a monitoring strategy for an owner who is not a developer, so the answer
 * goes where he already looks.
 *
 * Deliberately three facts and no chart: when the database last went out,
 * how many files have gone, and how many are still waiting. The last number
 * is the one that says whether the backlog is draining.
 */
export async function BackupPanel({ actor }: { actor: { roles: readonly string[] } }) {
  const t = await getTranslations('backup');
  const tk = await getTranslations('kuzatuv');
  // The disk the backup lands on, read live (B9) — beside the question «did
  // it leave the machine», the question «is there room for tonight's». Its own
  // catch: a disk we could not read prints «noma'lum», never a missing panel.
  const [status, disks, telegram] = await Promise.all([
    backupStatus().catch(() => null),
    diskLines().catch((): DiskLine[] => []),
    telegramBackupView().catch((): TelegramBackupView | null => null),
  ]);
  if (!status && disks.length === 0 && !telegram) return null;
  // «Hamma narsa faqat shu serverda» stops being true the evening the database
  // starts to leave by Telegram — and the photographs still do not.
  const toTelegram = telegram !== null && telegram.target.state !== 'off';

  const mb = (bytes: number) =>
    bytes >= 1024 ** 3
      ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
      : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
  const when = (at: Date | null) =>
    at ? new Date(at).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) : null;

  return (
    <section className="card space-y-2" data-testid="backup-panel">
      <h2 className="section-title">{t('title')}</h2>
      {telegram && <TelegramCopy view={telegram} mayGovern={mayGovernBackup(actor)} />}
      {!status ? null : status.destination === null ? (
        <p className={`text-sm ${toTelegram ? 'text-warn' : 'text-bad'}`} data-testid="backup-offsite-none">
          {t(toTelegram ? 'filesLocalOnly' : 'notConfigured')}
        </p>
      ) : (
        <dl className="space-y-1 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt className="text-ink-500">{t('database')}</dt>
            <dd className="font-mono tabular-nums" data-testid="backup-db">
              {status.lastDump
                ? `${when(status.lastDump.at)} · ${mb(status.lastDump.bytes)}`
                : t('never')}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt className="text-ink-500">{t('files')}</dt>
            <dd className="font-mono tabular-nums" data-testid="backup-files">
              {t('copied', { n: status.objects.copied })}
              {status.objects.remaining > 0 && (
                <span className="ml-2 text-warn">
                  {t('remaining', { n: status.objects.remaining })}
                </span>
              )}
            </dd>
          </div>
        </dl>
      )}
      {disks.length > 0 && (
        <dl className="space-y-1 border-t border-line pt-2 text-sm" data-testid="disk-lines">
          {disks.map((line) => (
            <div key={line.key} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <dt className="text-ink-500">
                {tk(line.key === 'one' ? 'diskOne' : line.key === 'db' ? 'diskDb' : 'diskPhotos')}
              </dt>
              <dd
                className={`font-mono tabular-nums ${
                  line.reading && line.reading.usedPct >= 90
                    ? 'font-bold text-bad'
                    : line.reading && line.reading.usedPct >= 80
                      ? 'font-bold text-warn'
                      : ''
                }`}
              >
                {line.reading
                  ? tk('diskUsage', { pct: line.reading.usedPct, free: formatBytes(line.reading.freeBytes) })
                  : tk('diskUnknown')}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** «22.12 21:00», on the office's clock. */
function dayAndHour(at: Date): string {
  const [day, minute] = tashkentMinute(at).split(' ') as [string, string];
  return `${day.slice(8, 10)}.${day.slice(5, 7)} ${minute}`;
}

/**
 * The evening's dump in ONE person's Telegram (the owner, 2026-12-22). Everybody
 * this panel is drawn for reads the state; who receives the company's database
 * is the super admin's to choose.
 */
async function TelegramCopy({ view, mayGovern }: { view: TelegramBackupView; mayGovern: boolean }) {
  const t = await getTranslations('backup');
  const { target, last } = view;
  const stored = target.state === 'ready' ? target.person.id : target.state === 'off' ? 'off' : '';
  return (
    <div className="space-y-2 border-b border-line pb-3" data-testid="backup-telegram">
      <p className="text-sm font-semibold">{t('tgTitle')}</p>
      {target.state === 'off' ? (
        <p className="text-sm text-warn" data-testid="backup-telegram-off">
          {t('tgIsOff')}
        </p>
      ) : (
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
          <span className="text-ink-500">{t('tgLast')}</span>
          <span className="font-mono tabular-nums" data-testid="backup-telegram-last">
            {last ? `${dayAndHour(last.takenAt)} · ${formatBytes(last.bytes)}` : t('tgNever')}
          </span>
        </p>
      )}
      {/* «Quyida tanlang» only where there is something below to choose from. */}
      {(target.state === 'choose' || target.state === 'gone') && (
        <p className="text-sm font-bold text-bad" data-testid="backup-nobody">
          {t(mayGovern ? 'tgNobody' : 'tgNobodyAsk')}
        </p>
      )}
      {!mayGovern && target.state === 'ready' && (
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
          <span className="text-ink-500">{t('tgWho')}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]" data-testid="backup-person-name">
            {target.person.chatId === null ? `${target.person.name} — ${t('tgNoChat')}` : target.person.name}
          </span>
        </p>
      )}
      {[view.trouble, view.pressTrouble].map(
        (trouble, i) =>
          trouble && (
            <p
              key={i === 0 ? 'evening' : 'press'}
              className="text-sm text-bad [overflow-wrap:anywhere]"
              data-testid={i === 0 ? 'backup-trouble' : 'backup-press-trouble'}
            >
              ⚠ {dayAndHour(trouble.since)} — {trouble.detail}
            </p>
          ),
      )}
      {mayGovern && (
        <>
          <BackupTelegramForm
            key={stored}
            stored={stored}
            people={view.candidates.map((c) => ({ id: c.id, name: c.name, linked: c.chatId !== null }))}
          />
          <p className="text-2xs text-ink-500">{t('tgOpenNote')}</p>
        </>
      )}
    </div>
  );
}
