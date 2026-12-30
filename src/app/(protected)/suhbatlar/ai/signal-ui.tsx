'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  agentBigCargoAction,
  agentDesignationsAction,
  agentAskSettingsAction,
  agentEscalateAction,
  agentHoldingAction,
  agentQuoteRulesAction,
  agentCodeRulesAction,
  agentCodeWatchAction,
  agentReadSettingsAction,
  agentLivenessAction,
  agentSampleMarkAction,
  agentTestCardAction,
  agentTurnPartsAction,
  agentWorkTimeAction,
} from '@/modules/wms/agent/signal-actions';
import { Feedback, useAction } from './agent-ui';

/**
 * Stage 1a's buttons on /suhbatlar/ai (§4.5): «Kim javob beradi» (one list per topic) with the big-cargo and the
 * liveness boxes under their topics, and «Kunlik tekshiruv»'s 👍 / 👎 — and stage 1b's four tuning boxes (the
 * deputy's minutes and the working time under «Rahbar va o‘rinbosar», the messages a reply may take and the holding
 * line beside «O‘zi yuborish»'s holds). Each calls ONE server action of its own (`signal-actions.ts`) and says a
 * refusal in words (`labels.ts`). Inputs are CONTROLLED and survive a refusal; no `router.refresh()` — every action
 * revalidates the page itself (#1242).
 */

export interface Person {
  id: string;
  name: string;
}

/**
 * One topic's people, in order (the first is rank 1): ↑ moves a person up, ✕ takes one off, the picker adds one;
 * «Saqlash» appears only once the list differs from what is stored. An empty list clears the topic (the fallback
 * then answers, and the page says to whom).
 */
export function DesignationEditor({
  topic,
  stored,
  candidates,
  max,
  marks,
}: {
  topic: string;
  stored: Person[];
  candidates: Person[];
  max: number;
  /** Drawn on a SAVED person's row: reachability and the test card. A person just added has none until «Saqlash». */
  marks: Record<string, ReactNode>;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, note, run } = useAction({ max });
  const [list, setList] = useState<Person[]>(stored);
  const [pick, setPick] = useState('');
  const changed = list.map((p) => p.id).join(',') !== stored.map((p) => p.id).join(',');
  const free = candidates.filter((c) => !list.some((p) => p.id === c.id));
  const move = (i: number) => setList((l) => (i <= 0 ? l : [...l.slice(0, i - 1), l[i]!, l[i - 1]!, ...l.slice(i + 1)]));
  return (
    <div className="space-y-2" data-testid={`agent-kimga-editor-${topic}`}>
      {list.length > 0 && (
        <ol className="space-y-2" data-testid="agent-kimga-stored">
          {list.map((p, i) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="agent-kimga-draft-row">
              <span className="text-xs text-ink-500">{t('kimgaRank', { n: i + 1 })}</span>
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]" data-testid={marks[p.id] ? 'agent-kimga-person' : undefined}>
                {p.name}
              </span>
              <span className="ml-auto flex gap-1">
                {i > 0 && (
                  <button type="button" className="btn-secondary min-h-9 px-2" disabled={pending} onClick={() => move(i)} aria-label={t('kimgaUp')}>
                    ↑
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary min-h-9 px-2"
                  disabled={pending}
                  onClick={() => setList((l) => l.filter((x) => x.id !== p.id))}
                  aria-label={t('kimgaRemove')}
                  data-testid="agent-kimga-remove"
                >
                  ✕
                </button>
              </span>
              {marks[p.id] && (
                <span className="flex basis-full flex-wrap items-center gap-x-2 gap-y-1">
                  {marks[p.id]}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {list.length < max && free.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input min-w-0 flex-1"
            value={pick}
            disabled={pending}
            onChange={(event) => setPick(event.target.value)}
            aria-label={t('kimgaPick')}
            data-testid={`agent-kimga-pick-${topic}`}
          >
            <option value="">{t('kimgaPick')}</option>
            {free.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-secondary"
            disabled={pending || pick === ''}
            onClick={() => {
              const person = free.find((c) => c.id === pick);
              if (person) setList((l) => [...l, person]);
              setPick('');
            }}
            data-testid={`agent-kimga-add-${topic}`}
          >
            +
          </button>
        </div>
      )}
      {changed && (
        <button
          type="button"
          className="btn-primary"
          disabled={pending}
          onClick={() => run(() => agentDesignationsAction(topic, list.map((p) => p.id)))}
          data-testid={`agent-kimga-save-${topic}`}
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={note} />
    </div>
  );
}

/** «Sinov kartasi»: proves the road to one chosen person before a customer depends on it. */
export function TestCardButton({ topic, userId }: { topic: string; userId: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [sentTo, setSentTo] = useState<string | null>(null);
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-2">
      <button
        type="button"
        className="btn-secondary btn-sm"
        disabled={pending}
        onClick={() => {
          setSentTo(null);
          run(() => agentTestCardAction(topic, userId), (res) => setSentTo(res.name ?? '—'));
        }}
        data-testid="agent-kimga-test"
      >
        🔔 {t('testCard')}
      </button>
      {sentTo !== null && (
        <span className="text-xs font-semibold text-good [overflow-wrap:anywhere]" data-testid="agent-kimga-test-sent">
          {t('testCardSent', { name: sentTo })}
        </span>
      )}
      <Feedback error={error} note={null} />
    </span>
  );
}

/** «Katta yuk — shuncha kubdan» and «"Fura" so‘zi ham signal bersin» — a super_admin's (the service asks). */
export function BigCargoForm({ m3, words, editable, max }: { m3: number; words: boolean; editable: boolean; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ max });
  const [value, setValue] = useState(String(m3));
  const [byWords, setByWords] = useState(words);
  const changed = value.trim() !== String(m3) || byWords !== words;
  return (
    <div className="space-y-1" data-testid="agent-big-cargo">
      <label className="label" htmlFor="agent-big-cargo-m3">
        {t('bigCargoM3Label')}
      </label>
      <input
        id="agent-big-cargo-m3"
        className="input"
        inputMode="numeric"
        value={value}
        disabled={!editable || pending}
        onChange={(event) => setValue(event.target.value)}
        data-testid="agent-big-cargo-m3"
      />
      <p className="text-xs text-ink-500">{t('bigCargoM3Hint', { max })}</p>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={byWords}
          disabled={!editable || pending}
          onChange={(event) => setByWords(event.target.checked)}
          data-testid="agent-big-cargo-words"
        />
        {t('bigCargoWordsLabel')}
      </label>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || !changed}
          onClick={() => run(() => agentBigCargoAction({ m3: value, words: byWords }))}
          data-testid="agent-big-cargo-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** «Mijoz javobsiz qolsa ogohlantirish (daqiqa)» — the holder's or a super_admin's (the service asks). */
export function LivenessForm({ minutes, editable, min, max }: { minutes: number; editable: boolean; min: number; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ min, max });
  const [value, setValue] = useState(String(minutes));
  return (
    <div className="space-y-1" data-testid="agent-liveness">
      <label className="label" htmlFor="agent-liveness-minutes">
        {t('livenessLabel')}
      </label>
      <input
        id="agent-liveness-minutes"
        className="input"
        inputMode="numeric"
        value={value}
        disabled={!editable || pending}
        onChange={(event) => setValue(event.target.value)}
        data-testid="agent-liveness-minutes"
      />
      <p className="text-xs text-ink-500">{t('livenessHint', { min, max })}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value.trim() === String(minutes)}
          onClick={() => run(() => agentLivenessAction(value))}
          data-testid="agent-liveness-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** «O‘rinbosarga ham — shuncha ish daqiqasidan keyin» (stage 1b; the holder's or a super_admin's — the service asks). */
export function EscalateForm({ minutes, editable, min, max }: { minutes: number; editable: boolean; min: number; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ min, max });
  const [value, setValue] = useState(String(minutes));
  return (
    <div className="space-y-1" data-testid="agent-escalate">
      <label className="label" htmlFor="agent-escalate-minutes">
        {t('escalateLabel')}
      </label>
      <input
        id="agent-escalate-minutes"
        className="input"
        inputMode="numeric"
        value={value}
        disabled={!editable || pending}
        onChange={(event) => setValue(event.target.value)}
        data-testid="agent-escalate-minutes"
      />
      <p className="text-xs text-ink-500">{t('escalateHint', { min, max })}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value.trim() === String(minutes)}
          onClick={() => run(() => agentEscalateAction(value))}
          data-testid="agent-escalate-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * «Savollar kimga boradi» (stage 3a) — whether a question goes to the topic's own people or to the pair, how many one
 * colleague holds, and the three clocks around it. One save; every box is controlled, so a refusal keeps what was typed.
 */
export function AskForm({
  routing,
  openCap,
  complaintRemind,
  takeoverAsk,
  sellerPriceDays,
  editable,
  blocked,
  empty,
}: {
  routing: 'pair' | 'topics';
  openCap: number;
  complaintRemind: number;
  takeoverAsk: boolean;
  sellerPriceDays: number;
  editable: boolean;
  /** Topics whose chosen people cannot be reached, by name — «topics» is refused while one stands. */
  blocked: string[];
  /** Topics nobody is chosen for, by name — their questions go to the pair. */
  empty: string[];
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const stored = {
    routing: routing as string,
    openCap: String(openCap),
    complaintRemind: String(complaintRemind),
    takeoverAsk,
    sellerPriceDays: String(sellerPriceDays),
  };
  const [values, setValues] = useState(stored);
  const off = !editable || pending;
  const changed = (Object.keys(stored) as (keyof typeof stored)[]).some((k) => values[k] !== stored[k]);
  const number = (key: 'openCap' | 'complaintRemind' | 'sellerPriceDays', label: string) => (
    <div className="space-y-1">
      <label className="label" htmlFor={`agent-ask-${key}`}>
        {label}
      </label>
      <input
        id={`agent-ask-${key}`}
        className="input"
        inputMode="numeric"
        value={values[key]}
        disabled={off}
        onChange={(event) => {
          const next = event.target.value;
          setValues((v) => ({ ...v, [key]: next }));
        }}
        data-testid={`agent-ask-${key}`}
      />
    </div>
  );
  return (
    <div className="space-y-2" data-testid="agent-ask">
      <div className="space-y-1">
        <label className="label" htmlFor="agent-ask-routing">
          {t('askRoutingLabel')}
        </label>
        <select
          id="agent-ask-routing"
          className="input"
          value={values.routing}
          disabled={off}
          onChange={(event) => {
            const next = event.target.value;
            setValues((v) => ({ ...v, routing: next }));
          }}
          data-testid="agent-ask-routing"
        >
          <option value="pair">{t('askRouting.pair')}</option>
          <option value="topics">{t('askRouting.topics')}</option>
        </select>
        <p className="text-xs text-ink-500">{t('askRoutingHint')}</p>
      </div>
      {/* Said BEFORE the press: the service refuses the first sentence and lets the second one through. */}
      {values.routing === 'topics' && blocked.length > 0 && (
        <p className="text-sm font-semibold text-bad [overflow-wrap:anywhere]" data-testid="agent-ask-blocked">
          ⛔ {t('askBlocked', { topics: blocked.join(', ') })}
        </p>
      )}
      {values.routing === 'topics' && empty.length > 0 && (
        <p className="text-sm text-warn [overflow-wrap:anywhere]" data-testid="agent-ask-empty">
          ⚠ {t('askEmpty', { topics: empty.join(', ') })}
        </p>
      )}
      {number('openCap', t('askOpenCapLabel'))}
      {number('complaintRemind', t('askComplaintLabel'))}
      {number('sellerPriceDays', t('askSellerDaysLabel'))}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.takeoverAsk}
          disabled={off}
          onChange={(event) => {
            const next = event.target.checked;
            setValues((v) => ({ ...v, takeoverAsk: next }));
          }}
          data-testid="agent-ask-takeover"
        />
        {t('askTakeoverLabel')}
      </label>
      {editable && (
        <button type="button" className="btn-secondary" disabled={pending || !changed} onClick={() => run(() => agentAskSettingsAction(values))} data-testid="agent-ask-save">
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/**
 * «Ish vaqti» — the colleagues' hours and days (stage 1b), one save for both. The page hands them in the stored
 * shapes («09:00-19:00», «1-6»); the boxes are two clock inputs and two day pickers, and the save posts the same
 * shapes back (the service folds and refuses — a cleared clock is refused in words, never read as midnight).
 */
export function WorkTimeForm({ hours, days, editable }: { hours: string; days: string; editable: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [startAt, endAt] = splitRange(hours);
  const [fromDay, toDay] = splitRange(days);
  const [start, setStart] = useState(startAt);
  const [end, setEnd] = useState(endAt);
  const [from, setFrom] = useState(fromDay);
  const [to, setTo] = useState(toDay);
  const nextHours = `${start}-${end}`;
  const nextDays = `${from}-${to}`;
  const changed = nextHours !== hours || nextDays !== days;
  // Literal keys, so the bundles' own test sees every one (#163).
  const dayNames = [t('weekday.1'), t('weekday.2'), t('weekday.3'), t('weekday.4'), t('weekday.5'), t('weekday.6'), t('weekday.7')];
  const dayPicker = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div className="space-y-1">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="input" value={value} disabled={!editable || pending} onChange={(event) => set(event.target.value)} data-testid={id}>
        {dayNames.map((name, i) => (
          <option key={name} value={String(i + 1)}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <div className="space-y-2" data-testid="agent-work-time">
      <p className="text-sm font-semibold">{t('workTimeLabel')}</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="label" htmlFor="agent-work-start">
            {t('workStart')}
          </label>
          <input
            id="agent-work-start"
            type="time"
            className="input"
            value={start}
            disabled={!editable || pending}
            onChange={(event) => setStart(event.target.value)}
            data-testid="agent-work-start"
          />
        </div>
        <div className="space-y-1">
          <label className="label" htmlFor="agent-work-end">
            {t('workEnd')}
          </label>
          <input
            id="agent-work-end"
            type="time"
            className="input"
            value={end}
            disabled={!editable || pending}
            onChange={(event) => setEnd(event.target.value)}
            data-testid="agent-work-end"
          />
        </div>
        {dayPicker('agent-work-from', t('workDayFrom'), from, setFrom)}
        {dayPicker('agent-work-to', t('workDayTo'), to, setTo)}
      </div>
      <p className="text-xs text-ink-500">{t('workTimeHint')}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || !changed}
          onClick={() => run(() => agentWorkTimeAction({ hours: nextHours, days: nextDays }))}
          data-testid="agent-work-time-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** «a-b» → [a, b]; anything else → two empty halves (a box then shows empty and its save is refused in words). */
function splitRange(raw: string): [string, string] {
  const at = raw.indexOf('-');
  return at < 0 ? ['', ''] : [raw.slice(0, at), raw.slice(at + 1)];
}

/** «Bir javobda ko‘pi bilan nechta xabar» (stage 1b; his 3 a — three, 1 = always one message). */
export function TurnPartsForm({ current, editable, max }: { current: number; editable: boolean; max: number }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ max });
  const [value, setValue] = useState(String(current));
  const choices = Array.from({ length: max }, (_, i) => String(i + 1));
  return (
    <div className="space-y-1" data-testid="agent-turn-parts">
      <label className="label" htmlFor="agent-turn-parts-select">
        {t('turnPartsLabel')}
      </label>
      <select
        id="agent-turn-parts-select"
        className="input"
        value={value}
        disabled={!editable || pending}
        onChange={(event) => setValue(event.target.value)}
        data-testid="agent-turn-parts-select"
      >
        {choices.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <p className="text-xs text-ink-500">{t('turnPartsHint', { max })}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value === String(current)}
          onClick={() => run(() => agentTurnPartsAction(value))}
          data-testid="agent-turn-parts-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** The holding line on or off (stage 1b; his 2 a — §6.3's sentence, no time promised). */
export function HoldingForm({ on, editable }: { on: boolean; editable: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [value, setValue] = useState(on);
  return (
    <div className="space-y-1" data-testid="agent-holding">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={value}
          disabled={!editable || pending}
          onChange={(event) => setValue(event.target.checked)}
          data-testid="agent-holding-on"
        />
        {t('holdingLabel')}
      </label>
      <p className="text-xs text-ink-500">{t('holdingHint')}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || value === on}
          onClick={() => run(() => agentHoldingAction(value))}
          data-testid="agent-holding-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** «Aytilgan narx» (stage 4): what happens to a price once the AI has told it — one save for the four of them. */
export function QuoteRulesForm({
  current,
  editable,
  validDaysMax,
  keepUsdMax,
}: {
  current: { card: boolean; validDays: number; pdf: 'off' | 'calc'; keepUsd: number; discountButtons: string };
  editable: boolean;
  validDaysMax: number;
  keepUsdMax: number;
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ validDaysMax, keepUsdMax });
  const [card, setCard] = useState(current.card);
  const [days, setDays] = useState(String(current.validDays));
  const [pdf, setPdf] = useState(current.pdf === 'calc');
  const [keep, setKeep] = useState(String(current.keepUsd));
  const [cuts, setCuts] = useState(current.discountButtons);
  const same =
    card === current.card && days === String(current.validDays) && pdf === (current.pdf === 'calc') && keep === String(current.keepUsd) && cuts === current.discountButtons;
  const off = !editable || pending;
  return (
    <div className="space-y-2" data-testid="agent-quote-rules">
      <p className="label">{t('quoteRulesTitle')}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={card} disabled={off} onChange={(e) => setCard(e.target.checked)} data-testid="agent-quote-card-on" />
        {t('quoteCardLabel')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={pdf} disabled={off} onChange={(e) => setPdf(e.target.checked)} data-testid="agent-quote-pdf-on" />
        {t('quotePdfLabel')}
      </label>
      <label className="block text-sm">
        {t('quoteDaysLabel')}
        <input className="input" inputMode="numeric" value={days} disabled={off} onChange={(e) => setDays(e.target.value)} data-testid="agent-quote-days" />
      </label>
      <label className="block text-sm">
        {t('quoteKeepLabel')}
        <input className="input" inputMode="numeric" value={keep} disabled={off} onChange={(e) => setKeep(e.target.value)} data-testid="agent-quote-keep" />
      </label>
      <label className="block text-sm">
        {t('discountButtonsLabel')}
        <input className="input" inputMode="decimal" value={cuts} disabled={off} onChange={(e) => setCuts(e.target.value)} data-testid="agent-discount-buttons" />
      </label>
      <p className="text-xs text-ink-500">{t('quoteRulesHint')}</p>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || same}
          onClick={() => run(() => agentQuoteRulesAction({ card, validDays: days, pdf: pdf ? 'calc' : 'off', keepUsd: keep, discountButtons: cuts }))}
          data-testid="agent-quote-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** «Mijozga kod ochish» (stage 5): one save for the four rules; the watch restarts by its own button. */
export function CodeRulesForm({
  current,
  watchFrom,
  editable,
  bounds,
}: {
  current: { perDay: number; watchDays: number; idleDays: number; expectedArrival: boolean };
  watchFrom: string | null;
  editable: boolean;
  bounds: { perDayMax: number; watchDaysMax: number; idleDaysMax: number };
}) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction({ ...bounds });
  const [perDay, setPerDay] = useState(String(current.perDay));
  const [watch, setWatch] = useState(String(current.watchDays));
  const [idle, setIdle] = useState(String(current.idleDays));
  const [arrival, setArrival] = useState(current.expectedArrival);
  const same =
    perDay === String(current.perDay) &&
    watch === String(current.watchDays) &&
    idle === String(current.idleDays) &&
    arrival === current.expectedArrival;
  const off = !editable || pending;
  return (
    <div className="space-y-2" data-testid="agent-code-rules">
      <p className="label">{t('codeRulesTitle')}</p>
      <label className="block text-sm">
        {t('codePerDayLabel')}
        <input className="input" inputMode="numeric" value={perDay} disabled={off} onChange={(e) => setPerDay(e.target.value)} data-testid="agent-code-per-day" />
      </label>
      <label className="block text-sm">
        {t('codeWatchDaysLabel')}
        <input className="input" inputMode="numeric" value={watch} disabled={off} onChange={(e) => setWatch(e.target.value)} data-testid="agent-code-watch" />
      </label>
      <label className="block text-sm">
        {t('codeIdleLabel')}
        <input className="input" inputMode="numeric" value={idle} disabled={off} onChange={(e) => setIdle(e.target.value)} data-testid="agent-code-idle" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={arrival} disabled={off} onChange={(e) => setArrival(e.target.checked)} data-testid="agent-code-arrival" />
        {t('codeArrivalLabel')}
      </label>
      <p className="text-xs text-ink-500">
        {t('codeRulesHint')}
        {watchFrom ? ` ${t('codeWatchFrom', { day: watchFrom })}` : ''}
      </p>
      {editable && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary"
            disabled={pending || same}
            onClick={() => run(() => agentCodeRulesAction({ perDay, watchDays: watch, idleDays: idle, expectedArrival: arrival }))}
            data-testid="agent-code-save"
          >
            {t('save')}
          </button>
          {watchFrom && (
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(() => agentCodeWatchAction())} data-testid="agent-code-watch-restart">
              {t('codeWatchRestart')}
            </button>
          )}
        </div>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

export interface ReadSettingsView {
  on: boolean;
  voice: boolean;
  minutes: string;
  day: string;
  heavy: string;
  chat: string;
  tier: string;
}

/** «Mijoz yuborgan fayllarni o‘qisin» and its daily limits (stage 2a) — one save. */
export function ReadSettingsForm({ current, editable }: { current: ReadSettingsView; editable: boolean }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  const [value, setValue] = useState(current);
  const unchanged = (Object.keys(current) as (keyof ReadSettingsView)[]).every((key) => value[key] === current[key]);
  const limits = [
    { key: 'day', label: t('readDayLabel') },
    { key: 'heavy', label: t('readHeavyLabel') },
    { key: 'chat', label: t('readChatLabel') },
    { key: 'minutes', label: t('readMinutesLabel') },
  ] as const;
  return (
    <div className="space-y-2" data-testid="agent-read-form">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={value.on}
          disabled={!editable || pending}
          onChange={(event) => setValue({ ...value, on: event.target.checked })}
          data-testid="agent-read-on"
        />
        {t('readOnLabel')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={value.voice}
          disabled={!editable || pending}
          onChange={(event) => setValue({ ...value, voice: event.target.checked })}
          data-testid="agent-read-voice"
        />
        {t('readVoiceLabel')}
      </label>
      {limits.map(({ key, label }) => (
        <div key={key} className="space-y-1">
          <label className="label" htmlFor={`agent-read-${key}`}>
            {label}
          </label>
          <input
            id={`agent-read-${key}`}
            className="input"
            inputMode="numeric"
            value={value[key]}
            disabled={!editable || pending}
            onChange={(event) => setValue({ ...value, [key]: event.target.value })}
            data-testid={`agent-read-${key}`}
          />
        </div>
      ))}
      <div className="space-y-1">
        <label className="label" htmlFor="agent-read-tier">
          {t('readTierLabel')}
        </label>
        <select
          id="agent-read-tier"
          className="input"
          value={value.tier}
          disabled={!editable || pending}
          onChange={(event) => setValue({ ...value, tier: event.target.value })}
          data-testid="agent-read-tier"
        >
          <option value="fast">{t('readTierFast')}</option>
          <option value="heavy">{t('readTierHeavy')}</option>
        </select>
      </div>
      {editable && (
        <button
          type="button"
          className="btn-secondary"
          disabled={pending || unchanged}
          onClick={() => run(() => agentReadSettingsAction(value))}
          data-testid="agent-read-save"
        >
          {t('save')}
        </button>
      )}
      <Feedback error={error} note={null} />
    </div>
  );
}

/** 👍 / 👎 on one sampled reply. */
export function SampleMarkButtons({ day, draftId }: { day: string; draftId: string }) {
  const t = useTranslations('agentAi');
  const { pending, error, run } = useAction();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        onClick={() => run(() => agentSampleMarkAction(day, draftId, 'good'))}
        data-testid="agent-sample-good"
      >
        👍 {t('sampleGood')}
      </button>
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        onClick={() => {
          // The card's own 👎 and its confirm (the P4 review's 3): a second 👎 in seven days switches «o‘zi yuborish»
          // off, and the confirm is where he is told so.
          if (!window.confirm(t('autoBadConfirm'))) return;
          run(() => agentSampleMarkAction(day, draftId, 'bad'));
        }}
        data-testid="agent-sample-bad"
      >
        👎 {t('sampleBad')}
      </button>
      <Feedback error={error} note={null} />
    </div>
  );
}
