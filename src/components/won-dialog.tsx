'use client';

import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { SmsLine } from '@/components/sms-line';
import { Overlay } from './ui/overlay';
import { addressWordOf, type AddressWord } from '@/app/(protected)/admin/clients/address-flash';
import {
  resolveClientCodeAction,
  winLeadAction,
  winPrefillAction,
  type WinLeadState,
} from '@/app/(protected)/crm/actions';

/**
 * «Yutdi» is a ceremony, not a drag (round 107, owner: «kod ochish majburiy
 * bo'lsin yokida eski klient kodga biriktirib bitimga o'tish kerak»). Every
 * won door opens this dialog: mint a client code (name prefilled from the
 * lead) or attach to an existing client by the CODE the seller types — the
 * typed code is echoed back as a NAME before anything is written, because a
 * typo'd but existing code would re-key the lead's calls and chat onto the
 * wrong customer, and there is no undo.
 *
 * A lead already carrying a client (born from the Telegram tray, or won once
 * and revived) skips the choice and confirms only — the sentence says a NEW
 * deal opens, so a re-win is a decision and never an accident.
 *
 * On success the dialog becomes the item-1 banner: the code big and
 * copyable, the deal's number beside it. Kept MOUNTED and toggled — the
 * LostReasonDialog's Overlay close-on-mount trap (round 98).
 *
 * Each OPENING carries a token (judge conc-6): the deals `winLead` opens are
 * named from it, so a double press or a retry after a blink lands on the
 * deals the first press wrote, while a re-win on a later opening is a new
 * job. A lead ABOUT a colleague's client (0136) opens on that client — it is
 * the only code such a lead may be won onto — and every echo names the
 * client's seller, because an attach onto a colleague's customer has no undo.
 */
export interface WonDialogLead {
  id: string;
  /** Prefill for the mint mode's client name. */
  defaultName: string;
  /** Set when the lead already carries a client — confirm-only mode. */
  clientCode: string | null;
  /** The won stage that was pressed (a funnel may hold several). */
  stageId?: string;
}

export function WonDialog({
  open,
  lead,
  onClose,
  onWon,
}: {
  open: boolean;
  lead: WonDialogLead | null;
  onClose: () => void;
  /** Called when the person closes the success banner — refresh lives here. */
  onWon: () => void;
}) {
  const t = useTranslations('crm');
  const tq = useTranslations('quick');
  const [mode, setMode] = useState<'mint' | 'attach'>('mint');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [attachCode, setAttachCode] = useState('');
  // Round 112 (his «mijozlarni orasidan tanlab bitim ochmayabti»): the
  // attach mode used to be a box for an EXACT code, which a seller on the
  // phone rarely has — they know a name or a number. The hits come from the
  // same search the receive wizard uses and name the MANAGER, because a
  // colleague's client attached by mistake is an attach with no undo.
  const [hits, setHits] = useState<
    { id: string; clientCode: string; name: string; managerName: string | null }[]
  >([]);
  // A later, shorter query can answer before an earlier one: only the newest
  // request may write (the ⌘K palette's guard, round 58).
  const searchSeq = useRef(0);
  const router = useRouter();
  const [checked, setChecked] = useState<{ code: string; name: string; seller: string | null } | null>(null);
  const [about, setAbout] = useState<{ clientCode: string; clientName: string; sellerName: string | null } | null>(
    null,
  );
  const [token, setToken] = useState('');
  // A new token per OPENING, not per lead: closing and reopening the dialog
  // on a revived lead is a second job and must not converge on the first.
  const [openSeen, setOpenSeen] = useState(false);
  if (open !== openSeen) {
    setOpenSeen(open);
    if (open) setToken(newToken());
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<NonNullable<WinLeadState['result']> | null>(null);
  const [copied, setCopied] = useState(false);
  // Literal map — the i18n fence cannot see a key built at runtime (#163).
  const addressWords: Record<AddressWord, string> = {
    addressPresser: tq('addressPresser'),
    addressMuted: tq('addressMuted'),
    addressMutedUnlinked: tq('addressMutedUnlinked'),
    addressNobody: tq('addressNobody'),
    addressNobodyUnlinked: tq('addressNobodyUnlinked'),
    addressFailed: tq('addressFailed'),
    addressSelfMuted: tq('addressSelfMuted'),
    addressSelfNobody: tq('addressSelfNobody'),
  };
  const addressWord = result ? addressWordOf(result.addressCard, result.addressCardSelf === true) : null;
  // The lead the fields were typed for: a dialog opened on card A must not
  // hand card B the leftovers.
  const [forLead, setForLead] = useState<string | null>(null);
  if (lead && forLead !== lead.id) {
    setForLead(lead.id);
    setMode('mint');
    setName(lead.defaultName);
    setCode('');
    setAttachCode('');
    setChecked(null);
    setAbout(null);
    setError('');
    setResult(null);
  }

  // The colleague's-client question is asked once per opening, before the
  // person types: such a lead has one possible client and the dialog says so.
  const leadId = lead?.id ?? null;
  const needsClient = !!lead && !lead.clientCode;
  useEffect(() => {
    if (!open || !leadId || !needsClient) return;
    let live = true;
    winPrefillAction(leadId)
      .then((res) => {
        if (!live || !res.about) return;
        setAbout(res.about);
        setMode('attach');
        setAttachCode(res.about.clientCode);
        setChecked({ code: res.about.clientCode, name: res.about.clientName, seller: res.about.sellerName });
      })
      .catch(() => {
        /* no prefill is the dialog as it always was; the service still refuses a wrong code */
      });
    return () => {
      live = false;
    };
  }, [open, leadId, needsClient]);

  // A literal map, the useMoveErrors rule: the i18n tripwire cannot see a key
  // built at runtime.
  const errors: Record<string, string> = {
    client_not_found: t('won.errors.clientNotFound'),
    client_inactive: t('won.errors.clientInactive'),
    client_has_lead: t('won.errors.clientHasLead'),
    lead_about_client: t('won.errors.leadAboutClient'),
    server_behind: t('won.errors.serverBehind'),
    changed: t('won.errors.changed'),
    code_exists: t('won.errors.codeExists'),
    code_format: t('won.errors.codeFormat'),
    stage_not_found: t('won.errors.stageGone'),
    forbidden: t('won.errors.forbidden'),
    validation: t('won.errors.failed'),
    failed: t('won.errors.failed'),
  };

  async function search(q: string) {
    const seq = ++searchSeq.current;
    const needle = q.trim();
    if (needle.length < 2) {
      setHits([]);
      return;
    }
    try {
      const res = await fetch(`/api/clients/search?q=${encodeURIComponent(needle)}`);
      if (!res.ok) return;
      const body = (await res.json()) as { results?: typeof hits };
      if (seq !== searchSeq.current) return;
      setHits(body.results ?? []);
    } catch {
      /* a dropped search is not an error the dialog needs to show */
    }
  }

  // Both awaits sit in try/finally: an action that THROWS (a fault `run()`
  // does not translate) used to leave `busy` true for ever — a greyed button
  // and no sentence, which is how the round-112 screenshot found the
  // one-lead-per-client refusal. A thrown action reads as «Saqlab bo'lmadi».
  async function checkCode(code: string) {
    setBusy(true);
    setError('');
    setChecked(null);
    let res: Awaited<ReturnType<typeof resolveClientCodeAction>>;
    try {
      res = await resolveClientCodeAction(code);
    } catch {
      res = { error: 'failed' };
    } finally {
      setBusy(false);
    }
    if (!res.ok) {
      setChecked(null);
      setError(errors[res.error ?? 'failed'] ?? res.error ?? '');
      return;
    }
    setChecked({ code: res.clientCode!, name: res.name!, seller: res.sellerName ?? null });
  }

  async function confirm() {
    if (!lead) return;
    setBusy(true);
    setError('');
    let res: WinLeadState;
    try {
      res = await winLeadAction(lead.id, {
        stageId: lead.stageId,
        token,
        ...(lead.clientCode
          ? {}
          : mode === 'attach'
            ? { attachCode: checked?.code ?? attachCode.trim().toUpperCase() }
            : { clientCode: code, name }),
      });
    } catch {
      res = { error: 'failed' };
    } finally {
      setBusy(false);
    }
    if (!res.ok || !res.result) {
      setError(errors[res.error ?? 'failed'] ?? res.error ?? '');
      return;
    }
    setResult(res.result);
  }

  async function copyCode() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.clientCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard permission — the code is on screen, selectable.
    }
  }

  return (
    <Overlay
      open={open}
      onClose={() => {
        if (result) {
          setResult(null);
          onWon();
        } else {
          onClose();
        }
      }}
      closeLabel={t('cancelMove')}
      testId="won-dialog"
      className="absolute inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto rounded-t-2xl bg-surface-raised p-4 pb-safe shadow-xl sm:inset-x-auto sm:left-1/2 sm:top-1/2 sm:bottom-auto sm:w-[26rem] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
    >
      {result ? (
        <div className="space-y-3" data-testid="won-made">
          <p className="text-sm font-bold">{result.minted ? tq('codeTitle') : t('won.existing')}</p>
          <div className="rounded-2xl border-2 border-good bg-good/10 p-4 text-center">
            <p
              className="font-mono text-3xl font-bold tracking-widest text-good"
              data-testid="won-client-code"
            >
              {result.clientCode}
            </p>
            <p className="mt-1 font-mono text-sm font-semibold" data-testid="won-deal-code">
              {t('won.deal')}: {result.dealCode}
            </p>
          </div>
          {/* 0152: the new code's address card, when it did not go to its
              seller — said TO the presser, the full form's words, one
              vocabulary (`addressWordOf`): to HIM when he is the code's
              seller (a seller winning his own lead, review W-1), about the
              seller otherwise. */}
          {addressWord && (
            <p
              className={`text-sm ${addressWord === 'addressPresser' ? 'text-ink-700' : 'text-warn'}`}
              data-testid="won-address-card"
            >
              {addressWord === 'addressPresser' ? '📨' : '⚠'} {addressWords[addressWord]}
            </p>
          )}
          <SmsLine outcome={result.sms} />
          {/* The lead's other calculations each opened a deal of their own
              (his Q5 a): named here, so nobody hunts for them on the board. */}
          {result.otherDeals.length > 0 && (
            <p className="text-sm" data-testid="won-other-deals">
              {t('won.otherDeals', { count: result.otherDeals.length })}{' '}
              {result.otherDeals.map((deal, i) => (
                <span key={deal.id}>
                  {i > 0 ? ', ' : ''}
                  <Link href={`/bitimlar/${deal.id}`} className="font-mono font-semibold underline">
                    {deal.code}
                  </Link>
                </span>
              ))}
            </p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="won-copy-code"
              onClick={() => void copyCode()}
              className="btn-secondary !min-h-10 flex-1"
            >
              {copied ? tq('copied') : tq('copy')}
            </button>
            <Link
              href={`/admin/clients/${result.clientId}`}
              data-testid="won-to-card"
              className="btn-ghost !min-h-10 text-xs"
            >
              {tq('toCard')}
            </Link>
          </div>
          {/* «karta sdelkaga o'tib ketishi kerak edi» (round 112): the deal
              this ceremony just opened is the PRIMARY way out. «Готово» stays
              as the secondary for the seller who only wanted the code and is
              in the middle of a board — a teleport they did not ask for is
              the round-60 interruption in a new place. Rendered in the
              confirm-only (re-win) mode too, since that opens a deal as well. */}
          <button
            type="button"
            data-testid="won-to-deal"
            onClick={() => {
              const dealId = result.dealId;
              setResult(null);
              onWon();
              router.push(`/bitimlar/${dealId}`);
            }}
            className="btn-primary w-full"
          >
            {t('won.toDeal')}
          </button>
          <button
            type="button"
            data-testid="won-done"
            onClick={() => {
              setResult(null);
              onWon();
            }}
            className="btn-secondary w-full"
          >
            {tq('done')}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-bold">{t('won.title')}</p>

          {lead?.clientCode ? (
            // Already a client: the choice was made once; what this press adds
            // is a NEW deal, and the sentence says so.
            <p className="rounded-xl bg-surface-sunken p-3 text-sm">
              {t('won.existing')}:{' '}
              <span className="font-mono font-bold">{lead.clientCode}</span>
              <br />
              <span className="text-ink-500">{t('won.confirmExisting')}</span>
            </p>
          ) : about ? (
            // A lead about a colleague's client has exactly one client: it is
            // won onto it, and the sentence names whose client that is.
            <p className="rounded-xl bg-surface-sunken p-3 text-sm" data-testid="won-about">
              <span className="font-mono font-bold">{about.clientCode}</span> — {about.clientName}
              <br />
              <span className="text-ink-500">
                {about.sellerName ? t('won.sellerOf', { name: about.sellerName }) : t('won.noSeller')} ·{' '}
                {t('won.aboutColleague')}
              </span>
            </p>
          ) : (
            <>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  data-testid="won-mode-mint"
                  onClick={() => {
                    setMode('mint');
                    setError('');
                  }}
                  className={mode === 'mint' ? 'btn-primary flex-1' : 'btn-secondary flex-1'}
                >
                  {t('won.mint')}
                </button>
                <button
                  type="button"
                  data-testid="won-mode-attach"
                  onClick={() => {
                    setMode('attach');
                    setError('');
                  }}
                  className={mode === 'attach' ? 'btn-primary flex-1' : 'btn-secondary flex-1'}
                >
                  {t('won.attach')}
                </button>
              </div>

              {mode === 'mint' ? (
                <div className="space-y-2">
                  <input
                    className="input"
                    value={name}
                    data-testid="won-name"
                    aria-label={t('won.name')}
                    placeholder={t('won.name')}
                    onChange={(event) => setName(event.target.value)}
                  />
                  <input
                    className="input font-mono"
                    value={code}
                    data-testid="won-code"
                    aria-label={t('won.codeOptional')}
                    placeholder={t('won.codeOptional')}
                    onChange={(event) => setCode(event.target.value.toUpperCase())}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      className="input flex-1"
                      value={attachCode}
                      data-testid="won-attach-code"
                      aria-label={t('won.search')}
                      placeholder={t('won.search')}
                      onChange={(event) => {
                        setAttachCode(event.target.value);
                        setChecked(null);
                        void search(event.target.value);
                      }}
                    />
                    <button
                      type="button"
                      data-testid="won-check"
                      disabled={busy || attachCode.trim().length < 2}
                      onClick={() => void checkCode(attachCode)}
                      className="btn-secondary shrink-0"
                    >
                      {t('won.check')}
                    </button>
                  </div>
                  {hits.length > 0 && !checked ? (
                    <ul className="max-h-48 space-y-1 overflow-y-auto" data-testid="won-hits">
                      {hits.map((hit) => (
                        <li key={hit.id}>
                          <button
                            type="button"
                            data-testid="won-hit"
                            className="btn-secondary w-full !justify-start gap-2 text-left"
                            onClick={() => {
                              // The tap is the ECHO round 107 demanded before an
                              // attach with no undo: the code goes through the SAME
                              // check the typed code does, which names the client's
                              // seller; «Confirm» wakes up only on the echo.
                              setAttachCode(hit.clientCode);
                              setHits([]);
                              void checkCode(hit.clientCode);
                            }}
                          >
                            <span className="font-mono font-semibold">{hit.clientCode}</span>
                            <span className="truncate">{hit.name}</span>
                            {hit.managerName ? (
                              <span className="ml-auto shrink-0 text-xs text-ink-500">
                                {hit.managerName}
                              </span>
                            ) : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {/* The echo: who this code IS, read before anything is
                      written — the attach has no undo. */}
                  {checked && (
                    <p className="rounded-xl bg-good/10 p-2 text-sm" data-testid="won-checked">
                      <span className="font-mono font-bold">{checked.code}</span> — {checked.name}
                      <br />
                      <span className="text-xs text-ink-500" data-testid="won-checked-seller">
                        {checked.seller ? t('won.sellerOf', { name: checked.seller }) : t('won.noSeller')}
                      </span>
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          {error && (
            <p className="text-sm font-semibold text-bad" data-testid="won-error">
              {error}
            </p>
          )}

          <button
            type="button"
            data-testid="won-confirm"
            disabled={
              busy ||
              (!lead?.clientCode &&
                (mode === 'attach' ? !checked : name.trim().length < 2))
            }
            onClick={() => void confirm()}
            className="btn-primary w-full"
          >
            {t('won.confirm')}
          </button>
          <button type="button" data-testid="won-cancel" className="btn-ghost w-full" onClick={onClose}>
            {t('cancelMove')}
          </button>
        </div>
      )}
    </Overlay>
  );
}

/** One per opening; empty where the browser has no `randomUUID` (the server then draws its own). */
function newToken(): string {
  try {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : '';
  } catch {
    return '';
  }
}
