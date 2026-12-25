import Link from 'next/link';
import type { getTranslations } from 'next-intl/server';
import { HUMAN_TAKEOVER_HOURS } from '@/modules/wms/agent/limits';
import type { WebCase } from '@/modules/wms/agent/web-cases';
import { pageDrawsSend, type WebDraft } from '@/modules/wms/agent/web-page';
import { CaseActions, DraftActions, LessonButton, RememberButtons } from './agent-ui';
import { ComplaintCloseButton } from './inbox-ui';

/**
 * The AI page's cards — a draft, a question put to a person, «remember this?» — drawn by «Kutilmoqda» and by
 * «AI qutisi» from one place, so a press offered in one is the press offered in the other.
 */

export type T = Awaited<ReturnType<typeof getTranslations<'agentAi'>>>;

export function tashkentWhen(d: Date): string {
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Tashkent',
  });
}

/**
 * Whose decision a card is, where the reader's is not (stage 1b P3): on the AI number its pair by name — the head
 * alone for what writes to the knowledge (`approve`), both for a reply — or a sentence that nobody is set yet; on a
 * personal account its holder (leak-5).
 */
export function notDeciding(d: WebDraft, t: T, approve: boolean): string {
  if (d.deciders.onSeat) {
    const [head] = d.deciders.names;
    if (head === undefined) return t('noPair', { section: t('section.kimga') });
    return approve ? t('notApprover', { name: head }) : t('notSpeaker', { names: d.deciders.names.join(', ') });
  }
  return t('notHolder', { name: d.holderName });
}

/**
 * A question the AI put to a person (stage 1b P2, web-cases): the bot's own card text — the same words in both doors —
 * the chat's record beside it, his answer while it waits to be relayed, and the two buttons for whoever may press them.
 */
export function CaseCard({ c, t }: { c: WebCase; t: T }) {
  return (
    <article className="card space-y-2" data-testid="agent-case" data-case-id={c.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-ink-500">
        <span className="min-w-0 [overflow-wrap:anywhere]">{t('holderLine', { name: c.holderName, when: tashkentWhen(c.askedAt) })}</span>
        {c.chatHref && (
          <Link href={c.chatHref} className="font-semibold text-brand-700 underline" data-testid="agent-case-chat">
            {t('openChat')}
          </Link>
        )}
      </div>
      <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink-900 [overflow-wrap:anywhere]" data-testid="agent-case-text">
        {c.cardText}
      </pre>
      {c.answer && (
        <p className="text-sm [overflow-wrap:anywhere]" data-testid="agent-case-answer-text">
          <span className="font-semibold">{t('caseAnswerWaiting', { name: c.answeredBy ?? '—' })}:</span> {c.answer}
        </p>
      )}
      {c.record && (c.record.goal || c.record.nextStep || c.record.claims.length > 0) && (
        <div className="space-y-1 rounded-lg bg-surface-sunken p-2 text-xs text-ink-700 [overflow-wrap:anywhere]" data-testid="agent-case-record">
          <p className="font-semibold">{t('caseRecordTitle')}</p>
          {c.record.goal && (
            <p>
              {t('caseRecordGoal')}: {c.record.goal}
            </p>
          )}
          {c.record.claims.length > 0 && (
            <p>
              {t('caseRecordClaims')}: {c.record.claims.join('; ')}
            </p>
          )}
          {c.record.nextStep && (
            <p>
              {t('caseRecordStep')}: {c.record.nextStep}
            </p>
          )}
        </div>
      )}
      {(c.answerable || c.takeable) && <CaseActions caseId={c.id} answerable={c.answerable} takeable={c.takeable} takeHours={HUMAN_TAKEOVER_HOURS} />}
      {c.closable && <ComplaintCloseButton caseId={c.id} />}
    </article>
  );
}

export function DraftCard({ d, t }: { d: WebDraft; t: T }) {
  return (
    <article className="card space-y-2" data-testid="agent-draft" data-draft-id={d.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-ink-500">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {t('holderLine', { name: d.holderName, when: tashkentWhen(d.createdAt) })}
          {d.version !== null && <span data-testid="agent-version"> · v{d.version}</span>}
        </span>
        {d.chatHref && (
          <Link href={d.chatHref} className="font-semibold text-brand-700 underline" data-testid="agent-open-chat">
            {t('openChat')}
          </Link>
        )}
      </div>
      <pre
        className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink-900 [overflow-wrap:anywhere]"
        data-testid="agent-card-text"
      >
        {d.cardText}
      </pre>
      <DraftActions
        draftId={d.id}
        digest={d.digest}
        body={d.body}
        holder={d.speaks}
        refusal={notDeciding(d, t, false)}
        canEdit={d.canEdit}
        canSend={pageDrawsSend(d)}
        waitingInChat={d.waitingInChat}
        autoWaiting={d.autoWaiting}
      />
      {/* «📝 Tuzatish» wherever the words are the machine's — for everybody the page admits; a lesson also rewrites
          the reply still waiting only where the server would take it (`lessonRewrites`, read for THIS reader — stage
          1b P3: the AI number's head, never its deputy; spec SPEC-P1-v2 §3.1, §3.4). ONE expression before and
          after his save: the save marks the reply as being rewritten (`teach` false) and revalidates, and its answer
          — which older lesson fell out of the prompt — lives in this component's state: unmounted, it was on
          screen for a fifth of a second. While rewriting, the place stays and only the opener goes. */}
      {(d.teach || d.lessonRewriting) && (
        <LessonButton draftId={d.id} teach={d.teach} rewrites={d.lessonRewrites} />
      )}
    </article>
  );
}

export function Empty({ text, testId }: { text: string; testId: string }) {
  return (
    <p className="card text-center text-sm text-ink-500" data-testid={testId}>
      {text}
    </p>
  );
}

/** An answered question whose «write it to the knowledge?» is still open. */
export function RememberCard({ d, t }: { d: WebDraft; t: T }) {
  return (
    <article className="card space-y-2" data-testid="agent-remember-draft">
      <pre className="whitespace-pre-wrap font-sans text-sm text-ink-900 [overflow-wrap:anywhere]">
        {d.cardText}
      </pre>
      {d.knows ? (
        <RememberButtons draftId={d.id} armToken={d.kbArmToken} />
      ) : (
        <p className="text-xs text-ink-500">{notDeciding(d, t, true)}</p>
      )}
      {d.teach && <LessonButton draftId={d.id} teach rewrites={false} />}
    </article>
  );
}
