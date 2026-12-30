import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { AutoRefresh } from '@/components/auto-refresh';
import { LightboxImg } from '@/components/lightbox-img';
import { PageHeader } from '@/components/ui/page';
import { getActor } from '@/modules/platform/rbac/authorize';
import { MAIL_PAGE, mailReady, mayReadMail } from '@/modules/wms/agent-mail/config';
import { LETTER_ITSELF } from '@/modules/wms/agent-mail/store';
import { mailThreadView } from '@/modules/wms/agent-mail/page';
import { mailRunOf } from '@/modules/wms/agent-mail/types';
import { hitWords } from '@/modules/wms/agent/card';
import { calcWorkspaceHref } from '@/modules/wms/calc/card-door';
import { MailAnswer, MailRedraft } from '../mail-ui';
import { MAIL_STATE_CHIP } from '../state-chip';

/** One conversation: the letters, what the AI would answer, and what a person does with it. */
export const dynamic = 'force-dynamic';

export default async function MailThreadPage({ params }: { params: Promise<{ threadId: string }> }) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!(await mayReadMail(actor)) || !(await mailReady())) redirect('/');
  const { threadId } = await params;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(threadId)) notFound();
  const view = await mailThreadView(threadId);
  if (!view) notFound();
  const { thread, letters, draft, calcId } = view;
  const [t, format] = await Promise.all([getTranslations('agentMail'), getFormatter()]);
  const run = mailRunOf(draft?.run);
  const writing = draft?.status === 'writing' || draft?.status === 'sending';
  const pending = draft?.status === 'pending' ? draft : null;
  // A letter that waits for the AI, or for its own files, changes under the reader.
  const alive = writing || (!draft && !thread.skipped);
  const calcHref = calcWorkspaceHref(actor, calcId);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {alive && <AutoRefresh ms={5000} />}
      <PageHeader icon="chat" back={{ href: MAIL_PAGE, label: t('title') }} title={<span className="break-words">{thread.subject || t('noSubject')}</span>} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-0 break-all">{thread.fromName ? `${thread.fromName} · ${thread.fromAddress}` : thread.fromAddress}</span>
        {thread.skipped ? <span className="chip chip-neutral">{t(`skippedWhy.${thread.skipped}`)}</span> : <span className={MAIL_STATE_CHIP[draft?.status ?? 'new']} data-testid="mail-thread-state">{t(`state.${draft?.status ?? 'new'}`)}</span>}
        {thread.leadId && (actor.permissions.has('crm.leads') || actor.permissions.has('clients.manage')) && (
          <Link href={`/crm/leads/${thread.leadId}`} className="underline" data-testid="mail-lead">
            {t('lead')}
          </Link>
        )}
        {calcHref && (
          <Link href={calcHref} className="underline">
            {t('calc')}
          </Link>
        )}
      </div>

      <section className="space-y-3" data-testid="mail-letters">
        {letters.map((m) => {
          const refused = m.refusedFiles.filter((f) => f.name !== LETTER_ITSELF).map((f) => f.name);
          return (
            <article key={m.id} className={`card space-y-2 ${m.direction === 'out' ? 'ml-6 bg-brand-50' : ''}`}>
              <p className="flex flex-wrap justify-between gap-x-3 text-xs text-ink-500">
                <span className="font-semibold">{m.direction === 'out' ? t('us') : (thread.fromName ?? thread.fromAddress)}</span>
                <span>{format.dateTime(m.sentAt, { dateStyle: 'short', timeStyle: 'short' })}</span>
              </p>
              <p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{m.body || t('noText')}</p>
              {m.files.length > 0 && (
                <ul className="space-y-1.5 text-sm">
                  {m.files.map((f) => (
                    <li key={f.id} className="flex items-center gap-2">
                      {f.photo && <LightboxImg attachmentId={f.id} alt={f.name} />}
                      <span className="min-w-0">
                        <a href={`/api/attachments/${f.id}`} download={f.name} className="break-all underline">
                          📎 {f.name}
                        </a>
                        {f.read && <span className="block text-xs text-ink-500">{f.read}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {refused.length > 0 && <p className="break-all text-xs text-warn">⚠ {t('refusedFiles', { names: refused.join(', ') })}</p>}
            </article>
          );
        })}
      </section>

      {!thread.skipped && (
        <section className="card space-y-3" data-testid="mail-draft">
          <h2 className="text-lg font-bold">{t('answer')}</h2>
          {writing && <p className="text-sm text-ink-600">⏳ {t('busy')}</p>}
          {draft?.status === 'failed' && <p className="text-sm text-bad">⚠ {t(`why.${draft.error && t.has(`why.${draft.error}`) ? draft.error : 'ai_failed'}`)}</p>}
          {draft?.status === 'unknown' && <p className="text-sm text-warn">⚠ {t('press.unsure')}</p>}
          {pending?.error && t.has(`press.${pending.error}`) && <p className="text-sm text-bad">⚠ {t(`press.${pending.error}`)}</p>}
          {pending?.question && (
            <p className="rounded-lg bg-warn/10 p-2 text-sm" data-testid="mail-question">
              ❓ {t('question')}: {pending.question}
            </p>
          )}
          {pending && !pending.ownText && (run.blocks.length > 0 || run.warnings.length > 0 || run.notes.length > 0) && (
            <ul className="space-y-0.5 text-sm" data-testid="mail-hits">
              {run.blocks.map((h, i) => <li key={`b${i}`} className="text-bad">⛔ {hitWords(h)}</li>)}
              {run.warnings.map((h, i) => <li key={`w${i}`} className="text-warn">⚠ {hitWords(h)}</li>)}
              {run.notes.map((n, i) => <li key={`n${i}`} className="text-ink-600">ℹ️ {n}</li>)}
            </ul>
          )}
          {pending && run.actions.length > 0 && <p className="text-sm text-ink-600">🧮 {t('calcGoes')}</p>}
          <MailAnswer key={draft?.id ?? 'none'} threadId={thread.id} draftId={pending?.id ?? null} body={pending?.body ?? ''} busy={writing} />
          {pending?.glossUz && (
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold">{t('gloss')}</summary>
              <p className="mt-1 whitespace-pre-wrap break-words">{pending.glossUz}</p>
            </details>
          )}
        </section>
      )}
      {!thread.skipped && <MailRedraft threadId={thread.id} files={view.readFigures} busy={writing} />}
    </div>
  );
}
