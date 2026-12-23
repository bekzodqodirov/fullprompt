import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/page';
import { getActor } from '@/modules/platform/rbac/authorize';
import { agentInboxReady, mayRunAgent, readAgentConfig } from '@/modules/wms/agent/config';
import { myQuestions, type MyQuestionEnd } from '@/modules/wms/agent/my-questions';
import { maySpeakForSeat } from '@/modules/wms/agent/speakers';
import { calcWorkspaceHref } from '@/modules/wms/calc/card-door';
import { QuestionForm } from './question-form';

/** Typed over the union: an end with no words is a compile error, never a key printed on the screen (#163). */
const END_KEYS: Record<MyQuestionEnd, string> = {
  mine: 'end.mine',
  released: 'end.released',
  moved: 'end.moved',
  other: 'end.other',
  status: 'end.status',
};

/**
 * «AI savollari» — what the AI seller asked THIS person (stage 3a P2, plan §4.6). Any login: the rows are the reader's
 * own places on the questions, so there is no list to guard; nobody's page shows another's.
 *
 * Reached from the question's own card and from «Bugun» while something waits. The pair reads the same questions on
 * the AI page — whoever of them can open it: the deputy cannot (stage 1a), and is answered here rather than bounced.
 */
export default async function AiQuestionsPage() {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (await agentInboxReady()) {
    const config = await readAgentConfig();
    if (config?.ownerUserId && mayRunAgent(actor, config) && (await maySpeakForSeat(actor.id, config.ownerUserId))) {
      redirect('/suhbatlar/ai?bolim=quti&tur=savol');
    }
  }
  const [{ open, closed }, t, tt, format] = await Promise.all([
    myQuestions(actor.id),
    getTranslations('aiSavollar'),
    getTranslations('agentAi'),
    getFormatter(),
  ]);
  const when = (d: Date) => format.dateTime(d, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="mx-auto max-w-lg space-y-3 md:max-w-3xl">
      <PageHeader icon="chat" title={t('title')} />
      <p className="text-sm text-ink-500">{t('hint')}</p>

      {open.length === 0 && (
        <p className="card text-center text-sm text-ink-500" data-testid="my-questions-empty">
          {t('empty')}
        </p>
      )}

      {open.map((q) => {
        // Whoever is picked for customs need not hold `ved.docs`: he gets no button to a page that sends him home.
        const calcHref = calcWorkspaceHref(actor, q.calcId);
        return (
        <section key={q.caseId} className="card space-y-2" data-testid="my-question">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="min-w-0 font-semibold [overflow-wrap:anywhere]">
              {tt(`topic.${q.topic}`)} · {q.label || '—'}
            </h2>
            <span className="text-xs text-ink-500">{when(q.askedAt)}</span>
          </div>
          <p className="[overflow-wrap:anywhere]">❓ {q.question}</p>
          {q.lines.length > 0 && (
            <ul className="space-y-1 border-l-2 border-line pl-3 text-sm text-ink-500">
              {q.lines.map((l, i) => (
                <li key={i} className="whitespace-pre-line [overflow-wrap:anywhere]">
                  {l}
                </li>
              ))}
            </ul>
          )}
          {calcHref && (
            <Link href={calcHref} className="btn-secondary btn-sm">
              🧮 {t('openCalc')}
            </Link>
          )}
          <QuestionForm caseId={q.caseId} verbatim={q.verbatim} />
        </section>
        );
      })}

      {closed.length > 0 && (
        <details className="card" data-testid="my-questions-closed">
          <summary className="cursor-pointer font-semibold">{t('closed', { n: closed.length })}</summary>
          <ul className="mt-2 divide-y divide-line">
            {closed.map((q) => (
              <li key={q.caseId} className="space-y-1 py-2 text-sm">
                <p className="text-ink-500">
                  {tt(`topic.${q.topic}`)} · {when(q.askedAt)} · {t(END_KEYS[q.end], { name: q.answeredBy ?? '—' })}
                </p>
                {q.question !== null && <p className="[overflow-wrap:anywhere]">❓ {q.question}</p>}
                {q.myAnswer !== null && <p className="whitespace-pre-line [overflow-wrap:anywhere]">✍️ {q.myAnswer}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
