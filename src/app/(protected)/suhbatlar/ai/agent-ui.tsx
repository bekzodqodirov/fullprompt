'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import {
  agentAddFactAction,
  agentApproveStyleAction,
  agentAutoArmAction,
  agentAutoCategoriesAction,
  agentAutoFeedbackAction,
  agentAutoNightAction,
  agentAutoPerDayAction,
  agentAutoPriceHoldAction,
  agentAutoStopAction,
  agentAutoTalkHoldAction,
  agentAviaDaysAction,
  agentAviaRateAction,
  agentCaseAnswerAction,
  agentCaseTakeAction,
  agentDecideAction,
  agentEditFactAction,
  agentEditCloseAction,
  agentEditOpenAction,
  agentLessonActiveAction,
  agentLessonDeleteAction,
  agentLessonEditAction,
  agentLessonOpenAction,
  agentLessonSaveAction,
  agentModeAction,
  agentNumbersAction,
  agentMarkupAction,
  agentMarkupConfirmAction,
  agentOpenLimitAction,
  agentOwnTextAction,
  agentOwnerAction,
  agentPersonaAction,
  agentSeatAction,
  agentRememberAction,
  agentRetireFactAction,
  agentSendCapsAction,
  agentConfirmTariffAction,
  agentPrevouchTariffAction,
  agentSessionAction,
  type AgentActionResult,
} from '@/modules/wms/agent/web-actions';
// The kinds' one home (a pure module): never the gate, which would pull the send step into this bundle.
import { AUTO_SEND_CATEGORIES, type AutoWaits } from '@/modules/wms/agent/auto-categories';
// The lesson's limits — a pure module too (its one import, the owner's word, has none).
import { LESSON_LIMITS } from '@/modules/wms/agent/lesson-rules';
import { CATEGORY_KEYS, errorKey } from './labels';

/**
 * The page's buttons. Each calls ONE server action — the same function the
 * staff bot's press calls — and says a refusal in words (`labels.ts` maps the
 * code; nothing here prints a code). Inputs are CONTROLLED and survive a
 * refusal: React resets an uncontrolled form after its action, and a typed
 * reply that vanished on «policy_block» is the round-49 complaint (#463).
 * No `router.refresh()`: every action revalidates the page itself (#1242) — but for a press on a card that is over,
 * whose sentence would leave the screen with the card (web-actions `run`).
 */

/**
 * `errorValues`: what a refusal's sentence is filled with — a form whose refusal names its bounds hands them here
 * (the daily count, the account limits), so no bundle types a constant a second time. Unused by every other key.
 */
export function useAction(errorValues?: Record<string, number>) {
  const t = useTranslations('agentAi');
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = (work: () => Promise<AgentActionResult>, onOk?: (res: AgentActionResult) => void) =>
    start(async () => {
      const res = await work();
      if (res.ok) {
        setError(null);
        setNote(res.message ?? null);
        onOk?.(res);
      } else {
        setNote(null);
        const words = t(errorKey(res.error) as 'errors.unknown', { ...errorValues, name: res.name ?? '—' });
        // A money refusal names the number it read as a price (F7) — never «a price» about a text with none.
        setError(res.detail ? `${words} ${t('errors.figureRead', { figure: res.detail })}` : words);
      }
    });
  return { pending, error, note, run };
}

export function Feedback({ error, note }: { error: string | null; note: string | null }) {
  return (
    <>
      {error && (
        <p className="text-sm font-semibold text-bad" data-testid="agent-error" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="whitespace-pre-wrap text-sm text-ink-700" data-testid="agent-note">
          {note}
        </p>
      )}
    </>
  );
}

/**
 * ✅ ✏️ ❌ 🙋 on one draft. Drawn for whoever its press would take (`holder` — the page reads `WebDraft.speaks`,
 * speakers `maySpeakForSeat`): a message leaves a personal account only by its holder (leak-5), the AI number by its
 * pair — the head and the deputy (stage 1b P3). Everyone else who may open the page reads the card and is told
 * whose decision it is (`refusal`). No ✅ on a blocked draft (leak-3): ✏️ is the way through — and ✏️ only for a
 * reader who sees every figure of the reply (`canEdit`, law 4): a box would open on the figure his card masks, and
 * `decideDraft` refuses his words anyway (`price_hidden`). He keeps ✅ ❌ 🙋 (his answer q7 a).
 */
export function DraftActions({
  draftId,
  digest,
  body,
  holder,
  refusal,
  canEdit,
  canSend,
  waitingInChat,
  autoWaiting = false,
}: {
  draftId: string;
  digest: string;
  body: string;
  holder: boolean;
  /** The sentence drawn where the reader does not decide — whose decision it is. */
  refusal: string;
  /** The ✏️ box opens for this reader: he sees every figure of the reply (`WebDraft.canEdit`). */
  canEdit: boolean;
  canSend: boolean;
  /** The chat's approved replies still waiting — 🙋 takes them back too, so it asks first (F10). */
  waitingInChat: number;
  /** «O'zi yuborish» counts down on this card: ⏸ first, and ✅ is «send now» — the bot's keyboard. */
  autoWaiting?: boolean;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(body);
  // The card's words the box was last filled with. While the text still equals them he has typed nothing of his own, and
  // the box opens on the card as it stands; once he has, it is his — a refusal never costs him what he wrote (#463).
  const [base, setBase] = useState(body);
  if (!holder) {
    return (
      <p className="text-xs text-ink-500" data-testid="agent-not-holder">
        {refusal}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {autoWaiting && (
          <button
            type="button"
            className="btn-primary"
            disabled={pending}
            data-testid="agent-auto-stop"
            onClick={() => run(() => agentAutoStopAction(draftId))}
          >
            ⏸ {t('autoStop')}
          </button>
        )}
        {canSend && (
          <button
            type="button"
            className={autoWaiting ? 'btn-secondary' : 'btn-primary'}
            disabled={pending}
            data-testid="agent-send"
            onClick={() => run(() => agentDecideAction(draftId, 'send', digest))}
          >
            ✅ {autoWaiting ? t('sendNow') : t('send')}
          </button>
        )}
        {canEdit && (
          <button
            type="button"
            className="btn-secondary"
            disabled={pending}
            data-testid="agent-edit"
            onClick={() => {
              if (editing) {
                // …and the reply is given back: it was held for this box alone (review F2a).
                setEditing(false);
                run(() => agentEditCloseAction(draftId));
                return;
              }
              // The server FIRST (fix pass B, C1): a reply counting down to the machine's press stops before the box
              // opens — never his typing while the AI's own text goes. «Kech» when the press already went: no box.
              run(
                () => agentEditOpenAction(draftId),
                (res) => {
                  const now = res.text ?? base;
                  if (text === base) setText(now);
                  setBase(now);
                  setEditing(true);
                },
              );
            }}
          >
            ✏️ {t('edit')}
          </button>
        )}
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          data-testid="agent-reject"
          onClick={() => run(() => agentDecideAction(draftId, 'reject', null))}
        >
          ❌ {t('reject')}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          data-testid="agent-human"
          onClick={() => {
            if (waitingInChat > 0 && !window.confirm(t('humanWithdrawConfirm', { count: waitingInChat }))) return;
            run(() => agentDecideAction(draftId, 'human', null));
          }}
        >
          🙋 {t('human')}
        </button>
      </div>
      {!canEdit && (
        <p className="text-xs text-ink-500" data-testid="agent-edit-hidden">
          {t('errors.price_hidden')}
        </p>
      )}
      {editing && canEdit && (
        <div className="space-y-2" data-testid="agent-edit-box">
          <label className="label" htmlFor={`own-${draftId}`}>
            {t('ownTextLabel')}
          </label>
          <textarea
            id={`own-${draftId}`}
            className="input h-28"
            value={text}
            maxLength={4000}
            onChange={(event) => setText(event.target.value)}
            data-testid="agent-own-text"
          />
          <p className="text-xs text-ink-500">{t('ownTextHint')}</p>
          <button
            type="button"
            className="btn-primary"
            disabled={pending || text.trim() === ''}
            data-testid="agent-own-save"
            onClick={() =>
              run(
                () => agentOwnTextAction(draftId, text),
                () => {
                  // His words ARE the card's now: the next ✏️ opens on whatever the card holds then.
                  setBase(text);
                  setEditing(false);
                },
              )
            }
          >
            {t('ownTextSave')}
          </button>
        </div>
      )}
      <Feedback error={error} note={note} />
    </div>
  );
}

/**
 * «Savollar»'s two buttons on a question the AI put to a person (stage 1b P2) — the bot's own doors: ✍️ his answer
 * (case-answer `storeCaseAnswer`, refused in the same words as in the bot) and 🙋 the chat (decide `takeCaseChat`).
 * The box is controlled and survives a refusal (#463) — one with words in it stands even when the page draws the
 * question answered meanwhile: a colleague was quicker, and what he typed is not thrown away. An answer stays, drawn as
 * answered, with the line saying so. A chat taken closes the question, and the page is left as it is (web-actions
 * `agentCaseTakeAction`): the line saying for how long the chat is his stands where the buttons were.
 */
export function CaseActions({
  caseId,
  answerable,
  takeable,
  takeHours,
}: {
  caseId: string;
  answerable: boolean;
  takeable: boolean;
  /** How long a taken chat stays a person's (limits `HUMAN_TAKEOVER_HOURS`, the server's) — said once it is taken. */
  takeHours: number;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [text, setText] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [taken, setTaken] = useState(false);
  // The question closed with his 🙋, so the page would take neither button any more.
  if (taken) {
    return (
      <p className="text-sm text-good" data-testid="agent-case-done">
        {t('caseTaken', { hours: takeHours })}
      </p>
    );
  }
  return (
    <div className="space-y-2" data-testid="agent-case-actions">
      {(answerable || text !== '') && (
        <>
          <label className="label" htmlFor={`case-${caseId}`}>
            {t('caseAnswerLabel')}
          </label>
          <textarea
            id={`case-${caseId}`}
            className="input h-28"
            value={text}
            maxLength={4096}
            onChange={(event) => setText(event.target.value)}
            data-testid="agent-case-answer"
          />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {answerable && (
          <button
            type="button"
            className="btn-primary"
            disabled={pending || text.trim() === ''}
            data-testid="agent-case-send"
            onClick={() =>
              run(
                () => agentCaseAnswerAction(caseId, text),
                () => {
                  setText('');
                  setDone(t('caseAnswerTaken'));
                },
              )
            }
          >
            {t('caseAnswerSend')}
          </button>
        )}
        {takeable && (
          <button
            type="button"
            className="btn-secondary"
            disabled={pending}
            data-testid="agent-case-take"
            onClick={() => run(() => agentCaseTakeAction(caseId), () => setTaken(true))}
          >
            {t('caseTake')}
          </button>
        )}
      </div>
      {done && (
        <p className="text-sm text-good" data-testid="agent-case-done">
          {done}
        </p>
      )}
      <Feedback error={error} note={note} />
    </div>
  );
}

/** «Bilimga yozaymi?» after he answered the question himself — the bot's 📌 / 👤 / ✖, one press each. */
export function RememberButtons({ draftId, armToken }: { draftId: string; armToken: string | null }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          data-testid="agent-remember-general"
          onClick={() => run(() => agentRememberAction(draftId, 'g', armToken ?? undefined))}
        >
          📌 {armToken ? t('rememberGeneralConfirm') : t('rememberGeneral')}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          data-testid="agent-remember-client"
          onClick={() => run(() => agentRememberAction(draftId, 'u'))}
        >
          👤 {t('rememberClient')}
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={pending}
          data-testid="agent-remember-skip"
          onClick={() => run(() => agentRememberAction(draftId, 'z'))}
        >
          ✖ {t('rememberSkip')}
        </button>
      </div>
      <Feedback error={error} note={note} />
    </div>
  );
}

/** A general fact — the exact words the agent may state to every customer. */
export function FactForm() {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  return (
    <div className="card space-y-2" data-testid="agent-fact-form">
      <h3 className="text-sm font-bold">{t('factAdd')}</h3>
      <label className="label" htmlFor="fact-question">
        {t('factQuestion')}
      </label>
      <input
        id="fact-question"
        className="input"
        value={question}
        maxLength={300}
        onChange={(event) => setQuestion(event.target.value)}
        data-testid="agent-fact-question"
      />
      <label className="label" htmlFor="fact-answer">
        {t('factAnswer')}
      </label>
      <textarea
        id="fact-answer"
        className="input h-28"
        value={answer}
        maxLength={2000}
        onChange={(event) => setAnswer(event.target.value)}
        data-testid="agent-fact-answer"
      />
      <p className="text-xs text-ink-500">{t('factHint')}</p>
      <button
        type="button"
        className="btn-primary"
        disabled={pending || answer.trim() === ''}
        data-testid="agent-fact-save"
        onClick={() =>
          run(
            () => agentAddFactAction(question, answer),
            () => {
              setQuestion('');
              setAnswer('');
            },
          )
        }
      >
        {t('factSave')}
      </button>
      <Feedback error={error} note={note} />
    </div>
  );
}

/**
 * ✏️ on one fact: its words in the add form's boxes, saved as a NEW approved
 * fact while the old one is retired (web-kb `editKbFact`) — the same money
 * and «nothing personal» refusals as adding, said in words.
 */
export function FactEditor({ factId, question, answer }: { factId: string; question: string | null; answer: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(question ?? '');
  const [a, setA] = useState(answer);
  if (!open) {
    return (
      <button
        type="button"
        className="btn-ghost !min-h-8 !px-2 text-xs"
        data-testid="agent-fact-edit"
        onClick={() => setOpen(true)}
      >
        ✏️ {t('factEdit')}
      </button>
    );
  }
  return (
    <div className="w-full space-y-2" data-testid="agent-fact-edit-box">
      <label className="label" htmlFor={`fact-q-${factId}`}>
        {t('factQuestion')}
      </label>
      <input
        id={`fact-q-${factId}`}
        className="input"
        value={q}
        maxLength={300}
        onChange={(event) => setQ(event.target.value)}
        data-testid="agent-fact-edit-question"
      />
      <label className="label" htmlFor={`fact-a-${factId}`}>
        {t('factAnswer')}
      </label>
      <textarea
        id={`fact-a-${factId}`}
        className="input h-28"
        value={a}
        maxLength={2000}
        onChange={(event) => setA(event.target.value)}
        data-testid="agent-fact-edit-answer"
      />
      <p className="text-xs text-ink-500">{t('factEditHint')}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={pending || a.trim() === ''}
          data-testid="agent-fact-edit-save"
          onClick={() => run(() => agentEditFactAction(factId, q, a), () => setOpen(false))}
        >
          {t('factEditSave')}
        </button>
        <button type="button" className="btn-secondary" disabled={pending} onClick={() => setOpen(false)}>
          {t('factEditCancel')}
        </button>
      </div>
      <Feedback error={error} note={null} />
    </div>
  );
}

/** His avia rate, $/kg — an empty box means avia is not quoted. Refused in words, never rounded. */
export function AviaRateForm({ current }: { current: number | null }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const initial = current === null ? '' : String(current);
  const [value, setValue] = useState(initial);
  return (
    <div className="space-y-1" data-testid="agent-avia-rate">
      <label className="label" htmlFor="agent-avia-rate-input">
        {t('ruleAviaRateLabel')}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="agent-avia-rate-input"
          className="input min-w-0 flex-1"
          inputMode="decimal"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          data-testid="agent-avia-rate-input"
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value.trim() === initial}
          data-testid="agent-avia-rate-save"
          onClick={() => run(() => agentAviaRateAction(value))}
        >
          {t('save')}
        </button>
      </div>
      <Feedback error={error} note={null} />
    </div>
  );
}

export function RetireButton({ factId }: { factId: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn-ghost !min-h-8 !px-2 text-xs"
        disabled={pending}
        data-testid="agent-fact-retire"
        onClick={() => {
          if (!window.confirm(t('factRetireConfirm'))) return;
          run(() => agentRetireFactAction(factId));
        }}
      >
        {t('factRetire')}
      </button>
      {error && <span className="text-xs font-semibold text-bad">{error}</span>}
    </span>
  );
}

/** On (shadow — he approves every reply) or off (the kill switch: nothing left to send). */
export function ModeSwitch({ running }: { running: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      {running ? (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          data-testid="agent-mode-off"
          onClick={() => {
            if (!window.confirm(t('modeOffConfirm'))) return;
            run(() => agentModeAction('off'));
          }}
        >
          ⏹ {t('modeOff')}
        </button>
      ) : (
        <button
          type="button"
          className="btn-primary"
          disabled={pending}
          data-testid="agent-mode-on"
          onClick={() => run(() => agentModeAction('shadow'))}
        >
          🤖 {t('modeOn')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** Whose account the agent speaks from — the super_admin's choice, while it is off. */
/**
 * «Bu akkaunt — AI sotuvchi (alohida hodim)» (SPEC-P2-v2 K4) — a super_admin's press naming the account the AI
 * speaks from as the AI's own seat, and its undo. The service asks the role and that the user is the holder.
 */
export function SeatButtons({ holderId, holds, named }: { holderId: string; holds: boolean; named: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        {!holds && (
          <button
            type="button"
            className="btn-secondary"
            disabled={pending}
            data-testid="agent-seat-set"
            onClick={() => run(() => agentSeatAction(holderId))}
          >
            🤖 {t('seatSet')}
          </button>
        )}
        {named && (
          <button
            type="button"
            className="btn-secondary"
            disabled={pending}
            data-testid="agent-seat-clear"
            onClick={() => run(() => agentSeatAction(null))}
          >
            {t('seatClear')}
          </button>
        )}
      </div>
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * His markup on the VED's answer (SPEC-P2-v2 §2.1): percent or a fixed sum, and the value — EMPTY means «no markup», the
 * AI quotes the VED's own figure (his §00 A1). Refused out of bounds in words, never rounded.
 */
export function MarkupForm({ kind, value }: { kind: string; value: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [k, setK] = useState(kind === 'fixed' ? 'fixed' : 'percent');
  const [v, setV] = useState(value);
  const changed = k !== kind || v.trim() !== value;
  return (
    <div className="space-y-1" data-testid="agent-markup-form">
      <label className="label" htmlFor="agent-markup-value">
        {t('markupValueLabel')}
      </label>
      <div className="flex flex-wrap gap-2">
        <select
          className="input w-auto"
          aria-label={t('markupKindLabel')}
          value={k}
          disabled={pending}
          onChange={(event) => setK(event.target.value)}
          data-testid="agent-markup-kind"
        >
          <option value="percent">{t('markupKindPercent')}</option>
          <option value="fixed">{t('markupKindFixed')}</option>
        </select>
        <input
          id="agent-markup-value"
          className="input min-w-0 flex-1"
          inputMode="decimal"
          value={v}
          disabled={pending}
          onChange={(event) => setV(event.target.value)}
          data-testid="agent-markup-value"
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || !changed}
          data-testid="agent-markup-save"
          onClick={() => run(() => agentMarkupAction(k, v))}
        >
          {t('save')}
        </button>
      </div>
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * «✅ Ustama to'g'ri» (§2.1, his §7 Q5 ⭐): he vouches for the rule this page SHOWS (`rule`, its canonical string) — the
 * next VED price may go by itself. A rule another writer moved since is refused in words (fix pass 1, finding 9).
 */
export function MarkupConfirmButton({ rule }: { rule: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      <button type="button" className="btn-secondary" disabled={pending} data-testid="agent-markup-confirm" onClick={() => run(() => agentMarkupConfirmAction(rule))}>
        {t('markupConfirm')}
      </button>
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * The flight's days (stage 1a P7, his 2 b «3-5 kun») — the avia rate's box and door: «N-M» whole days, N below M, M up
 * to `max`. The service folds spaces and a typed dash and refuses anything else in words (`bad_avia_days`).
 */
export function AviaDaysForm({ current, max }: { current: string; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ max });
  const [value, setValue] = useState(current);
  return (
    <div className="space-y-1" data-testid="agent-avia-days">
      <label className="label" htmlFor="agent-avia-days-input">
        {t('aviaDaysLabel')}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="agent-avia-days-input"
          className="input min-w-0 flex-1"
          inputMode="numeric"
          value={value}
          disabled={pending}
          onChange={(event) => setValue(event.target.value)}
          data-testid="agent-avia-days-input"
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value.trim() === current}
          data-testid="agent-avia-days-save"
          onClick={() => run(() => agentAviaDaysAction(value))}
        >
          {t('save')}
        </button>
      </div>
      <p className="text-xs text-ink-500">{t('aviaDaysHint', { max })}</p>
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * The persona's name (stage 1a P3) — a super_admin's box: letters and single spaces up to `max`, or empty for no name.
 * The service folds white space and refuses anything else in words (`bad_persona`).
 */
export function PersonaForm({ current, max }: { current: string; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ max });
  const [value, setValue] = useState(current);
  return (
    <div className="space-y-1" data-testid="agent-persona-form">
      <label className="label" htmlFor="agent-persona-input">
        {t('personaTitle')}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="agent-persona-input"
          className="input min-w-0 flex-1"
          maxLength={max}
          value={value}
          disabled={pending}
          onChange={(event) => setValue(event.target.value)}
          data-testid="agent-persona-input"
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value.trim() === current}
          data-testid="agent-persona-save"
          onClick={() => run(() => agentPersonaAction(value))}
        >
          {t('save')}
        </button>
      </div>
      <Feedback error={error} note={null} />
    </div>
  );
}

/** The AI seat's open-calc cap (SPEC-P2-v2 §1.3) — a super_admin's box; a whole number, refused out of bounds. */
export function OpenLimitForm({ current }: { current: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [value, setValue] = useState(String(current));
  return (
    <div className="space-y-1" data-testid="agent-open-limit">
      <label className="label" htmlFor="agent-open-limit-input">
        {t('openLimitLabel')}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="agent-open-limit-input"
          className="input min-w-0 flex-1"
          inputMode="numeric"
          value={value}
          disabled={pending}
          onChange={(event) => setValue(event.target.value)}
          data-testid="agent-open-limit-input"
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value.trim() === String(current)}
          data-testid="agent-open-limit-save"
          onClick={() => run(() => agentOpenLimitAction(value))}
        >
          {t('save')}
        </button>
      </div>
      <Feedback error={error} note={null} />
    </div>
  );
}

export function OwnerPicker({
  options,
  current,
}: {
  options: { id: string; label: string }[];
  current: string | null;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [value, setValue] = useState(current ?? '');
  return (
    <div className="space-y-2" data-testid="agent-owner-picker">
      <label className="label" htmlFor="agent-owner">
        {t('ownerPick')}
      </label>
      <div className="flex flex-wrap gap-2">
        <select
          id="agent-owner"
          className="input min-w-0 flex-1"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          data-testid="agent-owner-select"
        >
          <option value="">{t('ownerNone')}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value === (current ?? '')}
          data-testid="agent-owner-save"
          onClick={() => run(() => agentOwnerAction(value || null))}
        >
          {t('save')}
        </button>
      </div>
      <Feedback error={error} note={null} />
    </div>
  );
}

/** «Eski serverda Telegram sessiyasi yo'q qilindi» — the agent cannot leave «off» until somebody says so (ban-9). */
export function SessionConfirm() {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        data-testid="agent-session-confirm"
        onClick={() => {
          if (!window.confirm(t('sessionConfirmAsk'))) return;
          run(() => agentSessionAction());
        }}
      >
        {t('sessionConfirm')}
      </button>
      <Feedback error={error} note={null} />
    </div>
  );
}

export function NumbersForm({
  humanPauseMin,
  dailyDraftCap,
  dailyTokenCap,
}: {
  humanPauseMin: number;
  dailyDraftCap: number;
  dailyTokenCap: number;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [values, setValues] = useState({
    humanPauseMin: String(humanPauseMin),
    dailyDraftCap: String(dailyDraftCap),
    dailyTokenCap: String(dailyTokenCap),
  });
  const field = (key: keyof typeof values, label: string, hint: string) => (
    <div className="space-y-1">
      <label className="label" htmlFor={`agent-${key}`}>
        {label}
      </label>
      <input
        id={`agent-${key}`}
        className="input"
        inputMode="numeric"
        value={values[key]}
        onChange={(event) => setValues((was) => ({ ...was, [key]: event.target.value }))}
        data-testid={`agent-number-${key}`}
      />
      <p className="text-xs text-ink-500">{hint}</p>
    </div>
  );
  return (
    <div className="space-y-2" data-testid="agent-numbers">
      {field('humanPauseMin', t('numPause'), t('numPauseHint'))}
      {field('dailyDraftCap', t('numDrafts'), t('numDraftsHint'))}
      {field('dailyTokenCap', t('numTokens'), t('numTokensHint'))}
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        data-testid="agent-numbers-save"
        onClick={() => run(() => agentNumbersAction(values), () => undefined)}
      >
        {t('save')}
      </button>
      <Feedback error={error} note={note} />
    </div>
  );
}

export function StyleApprove() {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="btn-primary"
        disabled={pending}
        data-testid="agent-style-approve"
        onClick={() => run(() => agentApproveStyleAction())}
      >
        {t('styleApprove')}
      </button>
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * «O'zi yuborish» on or off. Arming is the account holder's alone, and asks
 * first — from then on a reply the rules admit leaves his account without his
 * press; switching off is the holder's or any super_admin's, and never asks.
 * What arming would refuse (the agent off, the number not «Ish raqami») is
 * said by the panel BEFORE the press (fix pass B, C9), and the button is then
 * not offered — never a confirm about a switch that cannot move. A refusal
 * the page could not know of is still said in words.
 */
export function AutoArmButtons({
  armed,
  canArm,
  canDisarm,
  armBlocked = false,
  waits,
}: {
  armed: boolean;
  canArm: boolean;
  canDisarm: boolean;
  /** Arming would be refused for a reason the panel already says above the button. */
  armBlocked?: boolean;
  /**
   * What waits on its card by the boxes he ticked (auto-categories `autoWaitsOf`) — REQUIRED: the confirm promises a
   * hold only beside a ticked box and names WHICH price waits and which stays his, as the bot's arming words do (the
   * merged-tree seam review, finding 5; the independent check of the seam fixes, F3).
   */
  waits: AutoWaits;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  if (armed && !canDisarm) return null;
  if (!armed && !canArm) {
    return (
      <p className="text-xs text-ink-500" data-testid="agent-auto-holder-only">
        {t('autoArmHolderOnly')}
      </p>
    );
  }
  return (
    <div className="space-y-1">
      {armed ? (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          data-testid="agent-auto-disarm"
          onClick={() => run(() => agentAutoArmAction(false))}
        >
          ⏹ {t('autoDisarm')}
        </button>
      ) : (
        <button
          type="button"
          className="btn-primary"
          disabled={pending || armBlocked}
          data-testid="agent-auto-arm"
          onClick={() => {
            if (armBlocked) return;
            if (!window.confirm(t('autoArmConfirm', { waits }))) return;
            run(() => agentAutoArmAction(true));
          }}
        >
          🤖 {t('autoArm')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * Which kinds go by themselves — a replace-all of the boxes (the seven of `AUTO_SEND_CATEGORIES`; the page drops
 * «Narx» on a server one migration behind 0148 and «Hisoblatish» / «VED narxi» one behind 0149, `kinds`). Controlled, posted as one list by the action (never a
 * form whose disabled box posts nothing, #171); a reader who may not change it sees the boxes and no save.
 */
export function AutoCategoriesForm({
  current,
  editable,
  kinds = AUTO_SEND_CATEGORIES,
}: {
  current: readonly string[];
  editable: boolean;
  kinds?: readonly (typeof AUTO_SEND_CATEGORIES)[number][];
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  // Only the boxes drawn (stage 1a: the three he still ticks) — the four ordinary kinds are stored by the writer
  // whatever is posted, and a box nobody can see must not make a save look changed.
  const stored = current.filter((c) => (kinds as readonly string[]).includes(c));
  const [chosen, setChosen] = useState<string[]>(stored);
  const changed = chosen.length !== stored.length || chosen.some((c) => !stored.includes(c));
  return (
    <div className="space-y-2" data-testid="agent-auto-categories">
      <p className="text-sm font-semibold">{t('autoCategoriesTitle')}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {kinds.map((c) => (
          <label key={c} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={chosen.includes(c)}
              disabled={!editable || pending}
              onChange={(event) =>
                setChosen((was) => (event.target.checked ? [...was.filter((x) => x !== c), c] : was.filter((x) => x !== c)))
              }
              data-testid={`agent-auto-category-${c}`}
            />
            {t(CATEGORY_KEYS[c] as 'category.greeting')}
          </label>
        ))}
      </div>
      <p className="text-xs text-ink-500">{t('autoCategoriesHint')}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || !changed}
          data-testid="agent-auto-categories-save"
          onClick={() => run(() => agentAutoCategoriesAction(chosen))}
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** A typed whole number, or null for an empty box — anything else is the action's own `bad_value`, said in words. */
function typedCap(raw: string): number | null | 'bad' {
  const s = raw.trim();
  if (s === '') return null;
  return /^\d+$/u.test(s) ? Number(s) : 'bad';
}

/**
 * The layer's daily count (0148, his «7 chegara qoyma»): an empty box is «no cap», a number is a cap. The
 * holder's alone, as the kinds are; a reader who may not change it sees the value and no save. Controlled — a
 * refusal keeps what he typed (#463).
 */
export function AutoPerDayForm({ current, editable, max }: { current: number | null; editable: boolean; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ max });
  const [value, setValue] = useState(current === null ? '' : String(current));
  const typed = typedCap(value);
  const changed = typed !== current;
  return (
    <div className="space-y-1" data-testid="agent-auto-per-day">
      <label className="label" htmlFor="agent-auto-per-day-input">
        {t('autoPerDayLabel')}
      </label>
      <input
        id="agent-auto-per-day-input"
        className="input"
        inputMode="numeric"
        value={value}
        disabled={!editable || pending}
        placeholder="—"
        onChange={(event) => setValue(event.target.value)}
        data-testid="agent-auto-per-day-input"
      />
      <p className="text-xs text-ink-500">{t('autoPerDayHint', { max })}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || !changed}
          data-testid="agent-auto-per-day-save"
          onClick={() => run(() => agentAutoPerDayAction(value))}
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * A hold in whole seconds (stage 1a, his 11 a): the box the talk hold and the price hold share. Controlled — a refusal
 * keeps what he typed (#463); the service says the bounds in words.
 */
function HoldBox({
  id,
  label,
  hint,
  current,
  editable,
  bounds,
  save,
}: {
  id: string;
  label: string;
  hint: string;
  current: number;
  editable: boolean;
  bounds: { min: number; max: number };
  save: (raw: string) => Promise<AgentActionResult>;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ min: bounds.min, max: bounds.max });
  const [value, setValue] = useState(String(current));
  const changed = value.trim() !== String(current);
  return (
    <div className="space-y-1" data-testid={id}>
      <label className="label" htmlFor={`${id}-input`}>
        {label}
      </label>
      <input
        id={`${id}-input`}
        className="input"
        inputMode="numeric"
        value={value}
        disabled={!editable || pending}
        onChange={(event) => setValue(event.target.value)}
        data-testid={`${id}-input`}
      />
      <p className="text-xs text-ink-500">{hint}</p>
      {editable && (
        <button type="button" className="btn-secondary" disabled={pending || !changed} data-testid={`${id}-save`} onClick={() => run(() => save(value))}>
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** «Oddiy javob kutishi (soniya)» (J34): 0 — ordinary talk goes at once, day and night; a number brings back ⏸. */
export function AutoTalkHoldForm({ current, editable, max }: { current: number; editable: boolean; max: number }) {
  const t = useTranslations('agentAi');
  return (
    <HoldBox
      id="agent-auto-talk-hold"
      label={t('autoTalkHoldLabel')}
      hint={t('autoTalkHoldHint', { max })}
      current={current}
      editable={editable}
      bounds={{ min: 0, max }}
      save={agentAutoTalkHoldAction}
    />
  );
}

/** «Narx kutishi (soniya)»: the layer's own hold, which a price — table or VED — waits on its card with ⏸. */
export function AutoPriceHoldForm({ current, editable, bounds }: { current: number; editable: boolean; bounds: { min: number; max: number } }) {
  const t = useTranslations('agentAi');
  return (
    <HoldBox
      id="agent-auto-price-hold"
      label={t('autoPriceHoldLabel')}
      hint={t('autoPriceHoldHint', { min: bounds.min, max: bounds.max })}
      current={current}
      editable={editable}
      bounds={bounds}
      save={agentAutoPriceHoldAction}
    />
  );
}

/**
 * Which prices go by themselves at night (stage 1a, his 4 a): one choice of three, each in his words (the page hands
 * them in, translated — the values are the setting's own). Talk is never barred at night; the hint says so.
 */
export function AutoNightForm({
  current,
  editable,
  options,
}: {
  current: string;
  editable: boolean;
  options: readonly { value: string; label: string }[];
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [value, setValue] = useState(current);
  return (
    <div className="space-y-1" data-testid="agent-auto-night">
      <label className="label" htmlFor="agent-auto-night-select">
        {t('autoNightLabel')}
      </label>
      <select
        id="agent-auto-night-select"
        className="input"
        value={value}
        disabled={!editable || pending}
        onChange={(event) => setValue(event.target.value)}
        data-testid="agent-auto-night-select"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <p className="text-xs text-ink-500">{t('autoNightHint')}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value === current}
          data-testid="agent-auto-night-save"
          onClick={() => run(() => agentAutoNightAction(value))}
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * The account-protection limits (0148, his «4 hozircha qolsin … o'zgartirish imkoni»): the agent's day and hour
 * caps, empty = today's default. The holder's or a super_admin's (`setSendCaps`). Controlled.
 */
export function SendCapsForm({
  stored,
  editable,
  bounds,
}: {
  stored: { dayCap: number | null; hourCap: number | null };
  editable: boolean;
  /** The most each box takes (send-caps `SEND_CAP_BOUNDS`) — what a refused number is told. */
  bounds: { dayMax: number; hourMax: number };
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ dayMax: bounds.dayMax, hourMax: bounds.hourMax });
  const [values, setValues] = useState({
    dayCap: stored.dayCap === null ? '' : String(stored.dayCap),
    hourCap: stored.hourCap === null ? '' : String(stored.hourCap),
  });
  const field = (key: keyof typeof values, label: string) => (
    <div className="space-y-1">
      <label className="label" htmlFor={`agent-caps-${key}`}>
        {label}
      </label>
      <input
        id={`agent-caps-${key}`}
        className="input"
        inputMode="numeric"
        value={values[key]}
        disabled={!editable || pending}
        placeholder="—"
        onChange={(event) => setValues((was) => ({ ...was, [key]: event.target.value }))}
        data-testid={`agent-caps-${key}`}
      />
    </div>
  );
  return (
    <div className="space-y-2" data-testid="agent-caps-form">
      {field('dayCap', t('capsDay'))}
      {field('hourCap', t('capsHour'))}
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          data-testid="agent-caps-save"
          onClick={() => run(() => agentSendCapsAction(values))}
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * «✅ Tarif to'g'ri» (0148, spec §1.6) — vouches for the China column this page was drawn with (`seen`, its stamp):
 * a column written since is refused in words. The bot's 14-day notice carries the same press.
 */
export function TariffConfirmButton({ seen }: { seen: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending || seen === ''}
        data-testid="agent-tariff-confirm"
        onClick={() => run(() => agentConfirmTariffAction(seen))}
      >
        {t('tariffConfirm')}
      </button>
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * «✅ 01.01 dagi tarif to'g'ri» (stage 4 «Sana», DECISIONS #1880) — vouches AHEAD for the China column as it will
 * stand on `day` (`seen`, the stamp the page drew for that day), so the morning a list comes into force does not
 * hold every priced reply for his ✅.
 */
export function TariffPrevouchButton({ seen, day, label }: { seen: string; day: string; label: string }) {
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending || seen === ''}
        data-testid="agent-tariff-prevouch-confirm"
        onClick={() => run(() => agentPrevouchTariffAction(seen, day))}
      >
        {label}
      </button>
      <Feedback error={error} note={null} />
    </div>
  );
}

/** «👎 Xato edi» on a reply the machine sent — the bot's op `f`; asks first, because a second one in a week switches the layer off. */
export function AutoBadButton({ draftId }: { draftId: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn-ghost !min-h-8 !px-2 text-xs"
        disabled={pending}
        data-testid="agent-auto-bad"
        onClick={() => {
          if (!window.confirm(t('autoBadConfirm'))) return;
          run(() => agentAutoFeedbackAction(draftId));
        }}
      >
        👎 {t('autoBad')}
      </button>
      {error && <span className="text-xs font-semibold text-bad">{error}</span>}
    </span>
  );
}

/**
 * «📝 Tuzatish» on a row whose words are the machine's (0148, spec SPEC-P1-v2 §3): he says where the AI was wrong,
 * and the save is itself the confirmation — the lesson is read by every chat's prompt from then on. Drawn for
 * everybody the page admits (a super_admin may teach); only the account holder's lesson on a reply still waiting
 * also rewrites that reply (`rewrites`, said before he types). The server FIRST, like ✏️: a reply counting down
 * stops before the box opens. Controlled — a refusal keeps what he typed (#463).
 */
export function LessonButton({ draftId, teach, rewrites }: { draftId: string; teach: boolean; rewrites: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  // `teach` false: the reply is being rewritten from the lesson just saved here — no second 📝, and the save's
  // answer below stays (the page keeps this component mounted for exactly that).
  return (
    <div className="space-y-2">
      {teach && (
        <button
          type="button"
          className="btn-ghost !min-h-8 !px-2 text-xs"
          disabled={pending}
          data-testid="agent-lesson-open"
          onClick={() => {
            if (open) {
              setOpen(false);
              return;
            }
            run(() => agentLessonOpenAction(draftId), () => setOpen(true));
          }}
        >
          📝 {t('lessonTeach')}
        </button>
      )}
      {teach && open && (
        <div className="space-y-2" data-testid="agent-lesson-box">
          <label className="label" htmlFor={`lesson-${draftId}`}>
            {t('lessonBoxLabel')}
          </label>
          <textarea
            id={`lesson-${draftId}`}
            className="input h-28"
            value={text}
            maxLength={LESSON_LIMITS.maxChars}
            onChange={(event) => setText(event.target.value)}
            data-testid="agent-lesson-text"
          />
          <p className="text-xs text-ink-500">
            {t('lessonBoxHint', { max: LESSON_LIMITS.maxChars })} {rewrites ? t('lessonBoxRewrites') : t('lessonBoxTeaches')}
          </p>
          <button
            type="button"
            className="btn-primary"
            disabled={pending || text.trim() === ''}
            data-testid="agent-lesson-save"
            onClick={() =>
              run(
                () => agentLessonSaveAction(draftId, text),
                () => {
                  setOpen(false);
                  setText('');
                },
              )
            }
          >
            {t('lessonSave')}
          </button>
        </div>
      )}
      <Feedback error={error} note={note} />
    </div>
  );
}

/**
 * One lesson on the «Saboqlar» tab: its words corrected (the add box's own refusals), switched off or on, deleted.
 * Controlled — a refused edit keeps what he typed.
 */
export function LessonEditor({ lessonId, text, active, confirmed }: { lessonId: string; text: string; active: boolean; confirmed: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(text);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-ghost !min-h-8 !px-2 text-xs"
          disabled={pending}
          data-testid="agent-lesson-edit"
          onClick={() => {
            setValue(text);
            setOpen((was) => !was);
          }}
        >
          ✏️ {t('lessonEdit')}
        </button>
        <button
          type="button"
          className="btn-ghost !min-h-8 !px-2 text-xs"
          disabled={pending}
          data-testid="agent-lesson-toggle"
          onClick={() => run(() => agentLessonActiveAction(lessonId, !active))}
        >
          {active ? t('lessonSwitchOff') : t('lessonSwitchOn')}
        </button>
        <button
          type="button"
          className="btn-ghost !min-h-8 !px-2 text-xs"
          disabled={pending}
          data-testid="agent-lesson-delete"
          onClick={() => {
            if (!window.confirm(t('lessonDeleteConfirm'))) return;
            run(() => agentLessonDeleteAction(lessonId));
          }}
        >
          {t('lessonDelete')}
        </button>
      </div>
      {open && (
        <div className="space-y-2" data-testid="agent-lesson-edit-box">
          <textarea
            className="input h-28"
            value={value}
            maxLength={LESSON_LIMITS.maxChars}
            aria-label={t('lessonBoxLabel')}
            onChange={(event) => setValue(event.target.value)}
            data-testid="agent-lesson-edit-text"
          />
          <p className="text-xs text-ink-500">{t('lessonBoxHint', { max: LESSON_LIMITS.maxChars })}</p>
          <button
            type="button"
            className="btn-primary"
            // An unconfirmed lesson (typed in the bot, «✅ Saqlash» never pressed) is confirmed by this save as it stands.
            disabled={pending || value.trim() === '' || (confirmed && value.trim() === text.trim())}
            data-testid="agent-lesson-edit-save"
            onClick={() => run(() => agentLessonEditAction(lessonId, value), () => setOpen(false))}
          >
            {t('save')}
          </button>
        </div>
      )}
      <Feedback error={error} note={note} />
    </div>
  );
}
