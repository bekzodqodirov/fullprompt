import type { Bot } from 'grammy';
import { bugunReply } from '../tasks/digest';
import { logger } from '../logger';
import { openCalcCapFor } from '../settings/calc-cap';
import { keyboardOf, staffTextHtml } from '../notifications/staff-html';
import { sendStaffMessage } from '../notifications/service';
import { offerStaffCommands } from './commands';
import { editMarkup, editText, sendText, sendTextBriefRetry, sendTyping } from './send';
import { answerPress } from './press';
import { agentTextSlot, handleAgentPress, handleInboxPress } from './agent-bot';
import { isBacklog } from './lifecycle';
import { HANDLED_SENTENCE, tellBacklogOnce } from './backlog';
import { claimOnce, handledAlready, markOnce, messageKey, pressKey, type OnceKey } from './once';
import { flushWaitWrites } from './waits';
import { db } from '../db/client';
import { clientAnswerKeyboard } from './map-link';
import {
  AI_RASTAMOJKA,
  BUGUN,
  CALC_ENTRY_LABELS,
  botActorFor,
  HISOBLATISH,
  HOLAT,
  MEN_BERGAN,
  TOPSHIRIQ,
  TASK_ANSWERS,
  aiQutiFromBot,
  holatFor,
  ownerSummaryFromBot,
  ZAMETKALAR,
  assistantFromBot,
  closeBigCustomerMessage,
  closeMailMessage,
  closeLeadMessage,
  closeTaskMessage,
  completeTaskFromBot,
  dayButtons,
  isCabinetText,
  landCollectedIntake,
  landingLinkFor,
  linkStaffChat,
  lookupFromBot,
  noteStaffEntry,
  noteTaskPending,
  parseCallback,
  escapesIntake,
  NO_APPROVAL_NEEDED,
  settleRetiredApproval,
  settleLinkAskRow,
  staffByPhone,
  staffForChat,
  takeStaffEntry,
  takeTaskPending,
  noteReplyPending,
  pressRefusalText,
  refusalFor,
  taskPressCheck,
  type CalcStep,
  CALC_STEP_REPEAT,
  type NoteStep,
  isZoneStep,
  zonePressAnswer,
} from './staff-bot';
import { aiConfigured } from '../ai/model';
import { codeCandidates } from '../ai/route-text';
import { clientLabels } from './client-labels';
import { mayCollect, type IntakeState } from './calc-intake';
import {
  activeIntake,
  endIntake,
  flushIntakeWrites,
  holdingIntake,
  intakeHolds,
  intakeIsEmpty,
  intakeMomentOf,
  intakeTakes,
  noteOwnMessage,
  nothingNewToRead,
  ownsPress,
  startIntake,
  updateIntake,
  type IntakeMessage,
} from './calc-store';
import {
  isFileRefusal,
  permanentRefusal,
  readIntakeFile,
  refusalOf,
  saveBotFile,
  saveIntakeFile,
  type BotFileRefusal,
} from './calc-files';
import {
  aiDoorFirst,
  clearRestartAsked,
  drawPromptSoon,
  editTableSoon,
  landingRetryWords,
  NOT_FOUND_HINT,
  readingOf,
  refuseWhileRestartAsked,
  orphanAnswerSentence,
  landingReplyText,
  pressCancel,
  pressCertificate,
  pressPick,
  pressSkip,
  pressUndo,
  QUEUE_REFUSAL,
  queueRefusal,
  routeCollectorText,
  zoneQuestionText,
  clientQuestionText,
  type CalcPressCtx,
} from './calc-dialog';
import {
  doneKeyboard,
  pricedZonesNow,
  restartKeyboard,
  zoneKeyboard,
} from './calc-keyboards';
import { pressAnalyse } from './calc-read';
import { landedAlreadyReply, otherCollectorLive, pressResume } from './calc-intake-sweep';
import {
  foreignAddReply,
  landedReplyMarkup,
  pressAdd,
  pressResumeTake,
  saveAmendment,
} from './calc-amend';
import { burstDoor } from './burst';
import { aliasBurst, burstCounts, endBurst, waitingBurst } from './burst-wait';
import { phoneKeyboard } from './client-cabinet';
import { replyKeyboardFor } from './keyboards';
import {
  activeCapture,
  captureIsEmpty,
  captureKeyboard,
  endCapture,
  refuseWhileCapturing,
  startCapture,
  updateCapture,
  type CaptureState,
} from './note-capture';
import { sendNote } from './note-send';
import { buttonLabel, splitMessage } from './limits';
import { activeDraft, lingerFor } from './task-draft';
import { closeReceiptFiles } from './receipt-files';
import { askPress, askTyped } from './receipt-ask-door';
import {
  cancelReceiptFilesPress,
  doneReceiptFilesPress,
  openReceiptFilesPress,
  receiptFileArrives,
  receiptFileRepliedElsewhere,
  receiptFilesRefuseOther,
  receiptFilesTextAnswer,
} from './receipt-files-door';
import {
  BUSY_INTAKE,
  REPLY_SENTENCES,
  refuseMediaReply,
  replyVerdictFor,
  threadReplyFromBot,
  verdictSentence,
} from './reply-door';
import {
  answerGiven,
  answerPendingText,
  BUSY_DRAFT,
  draftLive,
  draftMedia,
  draftText,
  handleDraftCallback,
  handleForwardCallback,
  handleTaskPress,
  offerForwardTask,
  pickAssignee,
  startTaskDraft,
} from './task-handlers';

/**
 * The grammy shell of the staff bot — thin on purpose: every decision lives
 * in staff-bot.ts where the tests can reach it. Registered BEFORE the client
 * cabinet, and every handler that is not for this chat calls next(), so a
 * customer's contact or text falls through to the cabinet untouched.
 *
 * Staff texts are Uzbek, like every staff notification the system already
 * sends — the team writes Uzbek, and a bot that answers each person in the
 * office's four locales would be four times the words for the same button.
 */

/** The single thing the calc conversation needs from grammy's context. */
type CalcReplyCtx = { reply: (text: string, extra?: Record<string, unknown>) => Promise<unknown> };

/**
 * The labels and the escape predicate live in staff-bot.ts, where a test can
 * reach them: «🤖 AI rastamojka» is a SECOND door onto the same collector (it
 * fixes the section to rastamojka, asks the follow-up questions a declaration
 * needs and promises a figure in this chat), and «📌 Zametkalar» opens the
 * library the office re-sends from.
 */
export { CALC_ENTRY_LABELS };

/**
 * The collector's own halves moved into calc-*.ts (docs/SAKKIZ-R3.md K3-K8):
 * the store, the files, the dialogue, the keyboards and the reading. What a
 * test imports from here is re-exported, so no importer moved; this file is
 * the dispatcher.
 */
export { zoneKeyboard } from './calc-keyboards';
export {
  readIntakeFile,
  receiveGoodsSheet,
  receivePdf,
  receiveSheetText,
  type FileAnswer,
  type SheetFit,
} from './calc-files';
export {
  aiStepsText,
  BARE_FIGURE_NOT_FOUND,
  clientAnswer,
  landedWords,
  lineOfferKeyboard,
  readCustomerText,
  TARIFF_FOLLOWS,
  type CustomerTextRead,
} from './calc-dialog';
export { settleAnalysis } from './calc-read';

/**
 * The keyboard's options, REQUIRED: whether «📊 Holat» is this person's is a
 * question about the person (`holatFor`), and an optional flag would let a
 * caller forget to ask it and quietly draw the button for everybody — or for
 * nobody, including the owner it exists for.
 */
export interface StaffKeyboardOptions {
  holat: boolean;
}

/**
 * The staff rows — one list for both keyboards, so they cannot drift. The
 * topshiriq round's two labels join the top (spec §6); positions move,
 * labels never — a label is a router.
 */
function staffRows(opts: StaffKeyboardOptions) {
  return [
    [{ text: BUGUN }, { text: TOPSHIRIQ }],
    [{ text: MEN_BERGAN }, { text: HISOBLATISH }],
    [{ text: AI_RASTAMOJKA }, { text: ZAMETKALAR }],
    ...(opts.holat ? [[{ text: HOLAT }]] : []),
  ];
}

export function staffKeyboard(opts: StaffKeyboardOptions) {
  return {
    keyboard: staffRows(opts),
    resize_keyboard: true,
    is_persistent: true,
  };
}

/**
 * The merged keyboard for a chat that is BOTH staff and client (round 100,
 * 13A). Telegram reply keyboards are exclusive — sending the staff one
 * physically removes the cabinet's buttons from the phone — so a both-chat
 * gets ONE keyboard carrying the staff row above the cabinet rows. The
 * cabinet labels come from the same dictionary its own keyboard and its
 * router read.
 */
export function bothKeyboard(locale: string | null | undefined, opts: StaffKeyboardOptions) {
  const t = clientLabels(locale);
  return {
    keyboard: [
      ...staffRows(opts),
      [{ text: t.btnCargo }, { text: t.btnBalance }],
      [{ text: t.btnHistory }, { text: t.btnLanguage }],
      [{ text: t.btnManager }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

/** The three sections, as buttons (owner: yo'lkira / rastamojka / podklyuch). */
function sectionKeyboard() {
  return {
    inline_keyboard: [
      [{ text: '🚚 Yo‘lkira', callback_data: 'c:yolkira' }],
      [{ text: '🛃 Rastamojka', callback_data: 'c:rastamojka' }],
      [{ text: '🔑 Podklyuch', callback_data: 'c:podklyuch' }],
    ],
  };
}

/**
 * The AI door's first question (item 13, the owner: «managerdan sorasin nima
 * podklyuch yokida rastamojka deb»). Rastamojka is the customs alone;
 * podklyuch adds the road at the tariff's list price.
 */
function aiSectionKeyboard() {
  return {
    inline_keyboard: [
      [{ text: '🛃 Faqat rastamojka', callback_data: 'c:ai' }],
      [{ text: '🔑 Podklyuch (rastamojka + yo‘lkira)', callback_data: 'c:aipk' }],
    ],
  };
}

/**
 * A message a PARKED collection takes only because it replies to one of the
 * collection's own messages (`intakeTakes` rule 3), while another collector
 * or a one-text wait is live beside it (`otherCollectorLive`): refused in
 * words and written nowhere (review REG-2) — taking it would make the
 * collection hold the chat again. Judged at the message's own date, as the
 * verdict is.
 */
function refusesBesideParked(chatId: bigint, state: IntakeState, dateSec: number): boolean {
  return !intakeHolds(state, dateSec * 1000) && otherCollectorLive(chatId) !== null;
}

/**
 * What `intakeTakes` reads of an incoming message: its date, its id, and the
 * bot message it replies to — only a reply to THIS bot names one of a
 * collection's own messages.
 */
function intakeMessageOf(ctx: {
  message: { date: number; message_id: number; reply_to_message?: { message_id: number; from?: { id: number } } };
  me: { id: number };
}): IntakeMessage {
  const replied = ctx.message.reply_to_message;
  return {
    date: ctx.message.date,
    messageId: ctx.message.message_id,
    replyTo: replied && replied.from?.id === ctx.me.id ? replied.message_id : null,
  };
}

export function registerStaffBot(bot: Bot): void {
  bot.on('callback_query:data', async (ctx, next) => {
    const parsed = parseCallback(ctx.callbackQuery.data);
    if (!parsed) return next();
    const chatId = BigInt(ctx.chat?.id ?? ctx.callbackQuery.from.id);

    if (parsed.kind === 'entry') {
      await answerPress(ctx);
      if (parsed.who === 'client') {
        // The client door is the existing cabinet — nothing more (owner's
        // answer 4). Same phone-verified entry as always, in the phone's
        // language NORMALISED (a raw «en-GB» fell back to Russian).
        const { localeFromTelegram } = await import('./client-labels');
        const locale = localeFromTelegram(ctx.from?.language_code);
        const t = clientLabels(locale);
        await ctx.reply(`${t.notLinked}\n\n${t.linkByPhone}`, {
          reply_markup: phoneKeyboard(locale),
        });
        return;
      }
      // Staff door: ask for the Telegram-verified own number, and remember
      // WHY we asked — the contact handler must not staff-link a customer
      // who simply shared a phone.
      await askStaffPhone(ctx, chatId);
      return;
    }

    if (parsed.kind === 'calc') {
      await answerPress(ctx);
      // The restart's claim (docs/SAKKIZ-R3.md K11) is minted HERE, on
      // grammy's own ctx — `pressKey` reads `callbackQuery.from`, which the
      // collector's narrow ctx does not carry — for every step the vocabulary
      // classes 'keyed', and handed down for the handler to spend.
      const restartKey = CALC_STEP_REPEAT[parsed.step] === 'keyed' ? await pressKey(ctx, 'restart') : null;
      await handleCalcCallback(ctx as unknown as CalcPressCtx, chatId, parsed.step, restartKey);
      return;
    }

    // «➕ Shu so‘rovga qo‘shish» and the echo's «↩️» (K11, his 1.9 a). NOT
    // pre-answered: each answers its own press in words through `answerPress`.
    // BEFORE the approval guard below, which returns on every kind it does not
    // name (#939).
    if (parsed.kind === 'calc_add') {
      const restartKey = parsed.mode === 'restart' ? await pressKey(ctx, 'restart') : null;
      await pressAdd(ctx, chatId, parsed.requestId, parsed.mode, restartKey);
      return;
    }
    if (parsed.kind === 'calc_undo') {
      await pressUndo(ctx, chatId, parsed.tag);
      return;
    }

    // The AI sotuvchi's cards (0138) — every op answered by its own shell.
    if (parsed.kind === 'agent') {
      await handleAgentPress(ctx, chatId, parsed);
      return;
    }
    // «AI qutisi»'s (0165) — BEFORE the approval guard below, which returns on every kind it does not name (#939).
    if (parsed.kind === 'agent_inbox') {
      await handleInboxPress(ctx, chatId, parsed);
      return;
    }

    if (parsed.kind === 'task_done') {
      const staff = await staffForChat(chatId);
      if (!staff) {
        await answerPress(ctx, 'Ulanmagan');
        return;
      }
      // A draft is live: its text must never become this task's result.
      if (activeDraft(chatId)) {
        await answerPress(ctx, BUSY_DRAFT);
        await ctx.reply(BUSY_DRAFT);
        return;
      }
      // The task is LOADED before anything waits for typing, and refused at
      // once in words (the review's blocker, telegram-mechanics-1): an old
      // ✅ on a calc job used to ask for a result, and the person typed one
      // into silence. Closed, not theirs, or an open calc job (with its link).
      const check = await taskPressCheck(chatId, parsed.taskId, 'act');
      if (!check.ok) {
        await answerPress(ctx, TASK_ANSWERS[check.result]);
        await ctx.reply(pressRefusalText(check));
        return;
      }
      // The pressed message is REMEMBERED and left exactly as it is (round
      // C): nothing is closed until the result is typed, so a message that
      // changed now would be announcing a close that may never happen. The
      // close rewrites it — a task's own message whole, a list by one row.
      const pressed = ctx.callbackQuery.message;
      const pressedText = pressed && 'text' in pressed ? pressed.text : undefined;
      await answerPress(ctx);
      // On a LIST the prompt names the task — «which one did I just press?»
      // is not a question the person should have to scroll back to answer.
      const label = parsed.list ? pressedButtonText(pressed, ctx.callbackQuery.data) : null;
      // «✅ Natijasiz» so nobody has to type a dash (spec §4); the dash still works.
      const prompt = await ctx.reply(
        (label ? `${label}\n` : '') + 'Natijani yozib yuboring (natijasiz yopish uchun «-» yuboring):',
        { reply_markup: { inline_keyboard: [[{ text: '✅ Natijasiz', callback_data: `tn:${parsed.taskId}` }]] } },
      );
      // Armed AFTER the prompt, at the prompt's own date (Q5 a): a wait exists
      // only once its question is on the screen, and a backlog text written
      // before it cannot be its answer.
      noteTaskPending(
        chatId,
        parsed.taskId,
        pressed && pressedText
          ? {
              messageId: pressed.message_id,
              text: pressedText,
              markup: 'reply_markup' in pressed ? pressed.reply_markup : undefined,
              kind: parsed.list ? 'list' : 'single',
            }
          : null,
        'result',
        { promptMessageId: prompt.message_id, armedAt: prompt.date },
      );
      return;
    }

    if (parsed.kind === 'note') {
      await handleNoteCallback(ctx, chatId, parsed.step, parsed.noteId, parsed.page);
      return;
    }

    // The topshiriq round's buttons (docs/TELEGRAM-TOPSHIRIQ.md §3-6). ABOVE
    // the approval guard below, which returns on every kind it does not name —
    // a button nobody answers spins for fifteen seconds (#939).
    if (
      parsed.kind === 'task_accept' ||
      parsed.kind === 'task_wait' ||
      parsed.kind === 'task_postpone' ||
      parsed.kind === 'task_question' ||
      parsed.kind === 'task_reply' ||
      parsed.kind === 'task_noresult' ||
      parsed.kind === 'task_remind' ||
      parsed.kind === 'task_cancel' ||
      parsed.kind === 'task_sources'
    ) {
      await handleTaskPress(ctx, chatId, parsed);
      return;
    }
    if (parsed.kind === 'draft') {
      await handleDraftCallback(ctx, chatId, parsed.step);
      return;
    }
    if (parsed.kind === 'draft_pick') {
      await answerPress(ctx);
      await pickAssignee(ctx, chatId, parsed.userId);
      return;
    }
    if (parsed.kind === 'forward') {
      const staff = await staffForChat(chatId);
      if (!staff) {
        await answerPress(ctx, 'Ulanmagan');
        return;
      }
      // A press is an explicit intent and keeps its search; keyed by the
      // «📌 Topshiriq qilamizmi?» offer (Q5 a): two taps, one model call.
      const searchKey = parsed.step === 'search' ? await pressKey(ctx, 'search') : null;
      await handleForwardCallback(ctx, chatId, parsed.step, (text) =>
        answerStaffText(ctx as unknown as StaffTailCtx, chatId, staff.id, text, {
          backlog: false,
          messageId: null,
          once: searchKey,
          waitDeclined: false,
        }),
      );
      return;
    }

    // «📞 Bog'landim» under an advert lead (0113). BEFORE the approval guard
    // below, which returns on every kind it does not name (#939). The decision
    // lives in wms — reached the established way, by dynamic import.
    if (parsed.kind === 'lead_contacted') {
      const { markContactedFromBot } = await import('../../wms/crm/inbound-notify');
      const { outcome, by } = await markContactedFromBot(chatId, parsed.leadId);
      const answers: Record<typeof outcome, string> = {
        recorded: '✅ Qayd etildi',
        already: 'Allaqachon qayd etilgan',
        not_linked: 'Ulanmagan',
        forbidden: 'Bu sizning huquqingizda emas',
        not_yours: 'Bu lid sizniki emas',
        not_found: 'Lid topilmadi',
      };
      await answerPress(ctx, answers[outcome]);
      const pressed = ctx.callbackQuery.message;
      if (
        (outcome === 'recorded' || outcome === 'already') &&
        pressed &&
        'text' in pressed &&
        pressed.text
      ) {
        // Off the poller, on the sender's short deadline (#706).
        void closeLeadMessage(
          chatId,
          {
            messageId: pressed.message_id,
            text: pressed.text,
            markup: 'reply_markup' in pressed ? pressed.reply_markup : undefined,
          },
          parsed.leadId,
          outcome === 'already'
            ? '📞 Allaqachon bog‘lanilgan'
            : by
              ? `📞 Bog‘lanildi — ${by}`
              : '📞 Bog‘lanildi',
        ).catch((err: unknown) => logger.warn({ err }, 'lead press not settled'));
      }
      return;
    }

    // «Katta mijoz» (stage 5 P5): pass the AI's client to a person, or leave him. BEFORE the approval guard (#939).
    if (parsed.kind === 'big_customer') {
      const { answerBigCustomer } = await import('../../wms/agent/big-customer');
      const { toast, line } = await answerBigCustomer(chatId, parsed.signalId, parsed.pass);
      await answerPress(ctx, toast);
      const pressed = ctx.callbackQuery.message;
      if (line && pressed && 'text' in pressed && pressed.text) {
        void closeBigCustomerMessage(
          chatId,
          {
            messageId: pressed.message_id,
            text: pressed.text,
            markup: 'reply_markup' in pressed ? pressed.reply_markup : undefined,
          },
          parsed.signalId,
          line,
        ).catch((err: unknown) => logger.warn({ err }, 'big-customer press not settled'));
      }
      return;
    }

    // A letter's ✅ / ❌ (0179). Off the poller: the mail server may take a minute to answer. BEFORE the approval guard (#939).
    if (parsed.kind === 'mail') {
      await answerPress(ctx, parsed.send ? 'Yuborilmoqda…' : 'Yopilmoqda…');
      const pressed = ctx.callbackQuery.message;
      void (async () => {
        const { mailPress } = await import('../../wms/agent-mail/bot');
        const { line, settled } = await mailPress(chatId, parsed.draftId, parsed.send);
        if (pressed && 'text' in pressed && pressed.text) {
          const markup = 'reply_markup' in pressed ? pressed.reply_markup : undefined;
          await closeMailMessage(chatId, { messageId: pressed.message_id, text: pressed.text, markup }, parsed.draftId, line, settled);
        }
      })().catch((err: unknown) => logger.warn({ err }, 'mail press not settled'));
      return;
    }

    // «📎 Fayl qo‘shish» under a prixod's message, and the collection's own
    // «✅ Bo‘ldi» (0146, docs/PRIXOD-XABARI.md §C.5). BEFORE the approval guard
    // (#939); the door is wms's, asked by dynamic import inside.
    if (parsed.kind === 'receipt_files') {
      await openReceiptFilesPress(ctx, chatId, parsed.receiptId);
      return;
    }
    // The four questions of a prixod (0182). BEFORE the approval guard (#939).
    if (parsed.kind === 'receipt_ask') {
      await askPress(ctx, chatId, parsed.op, parsed.receiptId);
      return;
    }
    if (parsed.kind === 'receipt_files_done') {
      await doneReceiptFilesPress(ctx, chatId, parsed.receiptId);
      return;
    }
    if (parsed.kind === 'receipt_files_cancel') {
      await cancelReceiptFilesPress(ctx, chatId, parsed.receiptId);
      return;
    }

    // ✅/❌ on a calc↔prixod guess (0119). BEFORE the approval guard (#939),
    // the decision in wms by dynamic import, the settle off the poller (#706).
    if (parsed.kind === 'calc_link') {
      const { decideLinkFromBot } = await import('../../wms/calc/link-bot');
      const outcome = await decideLinkFromBot(chatId, parsed.receiptId, parsed.requestTag, parsed.verdict);
      // Record<union>: an outcome nobody wrote words for is a compile error,
      // not an empty spinner on the phone.
      const answers: Record<typeof outcome, string> = {
        confirmed: '✅ Tasdiqlandi',
        dropped: '❌ Olib tashlandi',
        already: 'Allaqachon hal qilingan',
        changed: 'Bu prixod o‘zgargan — Hisob nazoratini oching',
        not_mine: 'Bu hisob sizniki emas',
        request_foreign: 'Boshqa mijozning hisobi',
        not_linked: 'Ulanmagan',
        forbidden: 'Huquqingiz yo‘q',
      };
      await answerPress(ctx, answers[outcome]);
      const pressed = ctx.callbackQuery.message;
      if (
        (outcome === 'confirmed' || outcome === 'dropped' || outcome === 'already' || outcome === 'changed') &&
        pressed &&
        'text' in pressed &&
        pressed.text
      ) {
        void settleLinkAskRow(
          chatId,
          {
            messageId: pressed.message_id,
            text: pressed.text,
            markup: 'reply_markup' in pressed ? pressed.reply_markup : undefined,
          },
          ctx.callbackQuery.data,
          answers[outcome],
        ).catch((err: unknown) => logger.warn({ err }, 'calc link press not settled'));
      }
      return;
    }

    // «💬 Javob yozish» / «❓ Sotuvchidan so‘rash» (0127). BEFORE the approval
    // guard below, which returns on every kind it does not name (#939) — and
    // every path answers the press.
    if (parsed.kind === 'thread_reply') {
      await handleThreadReplyPress(ctx, chatId);
      return;
    }

    // approval. Guarded now rather than reached by falling through: the union
    // grew a fifth member and an unguarded tail would have read `approvalId`
    // off a notes callback.
    if (parsed.kind !== 'approval') return;
    // The counter's ban is gone (docs/YUK-BERISH.md §6): a request still
    // sitting in somebody's chat is answered in words, whoever presses it.
    await answerPress(ctx, NO_APPROVAL_NEEDED);
    const pressed = ctx.callbackQuery.message;
    if (pressed && 'text' in pressed && pressed.text) {
      void settleRetiredApproval(chatId, { messageId: pressed.message_id, text: pressed.text }).catch((err: unknown) =>
        logger.warn({ err }, 'retired approval not settled'),
      );
    }
  });

  // Staff phone-linking: ONLY after the «Hodim» button asked for it, so a
  // customer's shared contact falls through to the cabinet flow untouched.
  bot.on('message:contact', async (ctx, next) => {
    const chatId = BigInt(ctx.chat.id);
    if (!takeStaffEntry(chatId, ctx.message.date)) {
      // A crash redelivery of the contact that already linked a colleague
      // (Q5 a, judge Q5H-5): the first run consumed the intent, so this one
      // would reach the cabinet's contact door — which links CLIENT codes on
      // that phone into the staff chat, or answers «raqam topilmadi» with the
      // keyboard taken away. Keyed on THIS message, never guessed.
      if ((await handledAlready(chatId, ctx.message.message_id)) === 'staff_link') {
        const here = await staffForChat(chatId);
        if (here) {
          await ctx.reply(`✅ Ulandi: ${here.fullName}. Xabarnomalar shu yerga keladi.`, {
            reply_markup: await replyKeyboardFor(chatId),
          });
          return;
        }
      }
      // A contact card in a STAFF chat is «call this person» — the obvious
      // task. The draft or Door B takes it BEFORE the cabinet, whose contact
      // handler answers «send your OWN number» with a one-time keyboard that
      // takes the staff keyboard off the phone (telegram-mechanics-19). The
      // sender's own number still falls through to the cabinet's linking.
      if (!holdingIntake(chatId) && !activeCapture(chatId) && (await draftMedia(ctx, chatId))) return;
      return next();
    }
    // The intent's DELETE reaches the table before anything is linked (Q5 a).
    await flushWaitWrites();
    const contact = ctx.message.contact;
    // The cabinet's spoof-proof rule: only the sender's OWN number counts.
    // Every refusal below RESTORES the keyboard. The contact request is a
    // one-time reply keyboard, so asking for a phone has already wiped
    // whatever the person had — and a customer who tries «/hodim» out of
    // curiosity would otherwise be left with no buttons at all and two
    // sentences telling them why.
    const restore = async (text: string) => {
      await ctx.reply(text, { reply_markup: await replyKeyboardFor(chatId) });
    };
    if (contact.user_id !== ctx.from?.id) {
      await restore('Faqat o‘zingizning raqamingizni yuboring.');
      return;
    }
    const staff = await staffByPhone(contact.phone_number);
    if (!staff) {
      await restore(
        'Bu raqam xodimlar ro‘yxatida topilmadi. Sistemaga kirib Profil → Telegram ulash orqali urinib ko‘ring, yoki adminga ayting.',
      );
      return;
    }
    const result = await linkStaffChat(staff.id, chatId);
    // A switch, never an `if`: a third outcome must not fall into success.
    switch (result.outcome) {
      case 'chat_taken':
        await restore('Bu Telegram boshqa xodimga ulangan. Adminga ayting.');
        return;
      case 'not_colleague':
        // Only reachable in a race — `staffByPhone` already asks canLogIn (B8).
        await restore('Bu hodim akkaunti faol emas — Telegram ulanmadi. Adminga ayting.');
        return;
      case 'linked':
        break;
    }
    // What this contact did, so a crash redelivery of it can say so (Q5 a).
    await markOnce(await messageKey(ctx, 'staff_link'));
    if (result.previousChatId !== null) {
      await ctx.api
        .sendMessage(
          Number(result.previousChatId),
          'ℹ️ Sizning hodim akkountingiz boshqa Telegramga ko‘chirildi. Xabarnomalar endi bu yerga kelmaydi.',
        )
        .catch(() => {});
    }
    await ctx.reply(`✅ Ulandi: ${staff.fullName}. Xabarnomalar shu yerga keladi.`, {
      // A client who just became staff keeps their cabinet rows (13A).
      reply_markup: await replyKeyboardFor(chatId),
    });
    // The command menu too — until round C only `/start <code>` and /hodim
    // offered it, so a person linked by sharing their number never had one.
    offerStaffCommands(ctx, ctx.chat.id);
  });

  // Photos and documents during a collection: stored at once, pre-bound to
  // the note the confirm step will write (#180's pattern). Outside a
  // collection they are somebody else's business — next().
  bot.on(['message:photo', 'message:document'], async (ctx, next) => {
    const chatId = BigInt(ctx.chat.id);
    // No collector opened by THIS process takes a backlog file (Q5 a): every
    // one of them was opened after boot, and the file was sent before it.
    const late = isBacklog(ctx.message.date);
    const state = activeIntake(chatId, intakeMomentOf(ctx.message.date));
    // Whether the live collection takes THIS file is one verdict for every
    // collector door (`intakeTakes`, K3): 'seen' = applied before, dropped in
    // silence; 'pass' = not this collection's, the rest of the ladder asks.
    const takes = state ? intakeTakes(state, intakeMessageOf(ctx)) : 'pass';
    if (takes === 'seen') return;
    if (!state || takes === 'pass') {
      // A zametka being written from the phone takes its parts here. The calc
      // intake is asked FIRST and wins — one collector at a time, and that one
      // is minutes of a seller's forwarding.
      const capture = activeCapture(chatId);
      if (!capture || late) {
        // A prixod's file collection («📎 Fayl qo‘shish», docs/PRIXOD-XABARI.md
        // §C.5) takes it — the LOWEST collector: a live task draft (or the
        // album a just-made task is still receiving) keeps its part, and so
        // did the calc collection and the zametka above. Asked BEFORE
        // `draftMedia`, whose Door B would offer «📌 Topshiriq qilamizmi?» for
        // every forward — and «forward qiling» is half of what the prompt
        // asks for. A backlog file IS taken, unlike every collector above:
        // updates are handled in order, so a file handled after the press was
        // sent after it, and nothing here is unsaved work — it lands on the
        // prixod and is said, with «↩️ Bekor qilish» under it.
        const draftTakes = !late && (activeDraft(chatId) !== null || lingerFor(chatId, ctx.message.media_group_id) !== null);
        if (!draftTakes && (await receiptFileArrives(ctx, chatId))) return;
        // Third: a task draft takes it, or Door B offers to make one of a
        // forward (docs/TELEGRAM-TOPSHIRIQ.md §3); anything else is the
        // cabinet's.
        if (await draftMedia(ctx, chatId)) return;
        // A photo or file sent as a REPLY to a thread or task ping — only
        // after every collector declined it (E10 a, text first).
        if (await refuseMediaReply(ctx, chatId)) return;
        // …and a replied file that none of them took, while a prixod's
        // collection is open: it replied to ANOTHER message, so it was not
        // stored on this prixod — said, never dropped in silence.
        if (await receiptFileRepliedElsewhere(ctx, chatId)) return;
        // A staff file into nothing, from the backlog: the cabinet answers a
        // staff chat with nothing at all, so it is told once instead.
        if (late && (await staffForChat(chatId))) {
          await tellBacklogOnce(ctx, chatId);
          return;
        }
        // The restart question over a PARKED collection holds too (docs/FAYL-
        // OQISH.md §2.4, door-break-1) — the usual case behind it, since the
        // question is a quiet patch and a quiet collection goes on parking
        // under it. Here, below every other collector (a draft or a zametka
        // still takes its part), the burst would draw the pause line, and its
        // «▶️ Davom etamiz» files the part into the collection «🔄 Ha» wipes.
        if (state && (await refuseWhileRestartAsked(ctx, chatId, state, ctx.message.message_id))) return;
        // A plain file with nothing to take it joins the chat's burst
        // (docs/IKKI-ESHIK.md §4.1, his 6a): files sent in a row get ONE
        // message, kept last — the add door's offer when the sender has a
        // request it could join (P4), or, beside a PARKED collection that took
        // no file (§0 1.8 c), its pause line (§4.2). An offer answers it;
        // otherwise on to the cabinet as before (a both-chat's photo still
        // reaches its manager; a staff chat's hears nothing more).
        if ((await burstDoor(ctx, chatId)) === 'offer') return;
        return next();
      }
      const owner = await staffForChat(chatId);
      if (!owner) return next();
      await capturePart(ctx, chatId, capture, owner.id);
      return;
    }
    // FIRST, before anything reads or stores the file: while the restart
    // question stands the file is refused in words and filed nowhere
    // (docs/FAYL-OQISH.md §2.4) — «🔄 Ha» would have wiped it with the old
    // collection, and «▶️ Yo‘q» read it under yesterday's customer.
    if (await refuseWhileRestartAsked(ctx, chatId, state, ctx.message.message_id)) return;
    // An add collection frozen while its save runs (P4) takes nothing more —
    // the text ladder's own guard, for a file (§9.6): filed after the press,
    // it would join a collection the job ends without reading it.
    // Each refusal here joins the collection's own messages (as-built review
    // CHAT-7): the prompt then knows it is no longer last, and the next draw
    // moves it below.
    if (state.saving) {
      noteOwnMessage(chatId, (await ctx.reply('⏳ Qo‘shimcha yozilmoqda — natija kelgach yozing.')).message_id);
      return;
    }
    // A file replying to a PARKED collection's own message beside another
    // collector: the text ladder's guard, for a file (review REG-2).
    if (refusesBesideParked(chatId, state, ctx.message.date)) {
      noteOwnMessage(chatId, (await ctx.reply(otherCollectorLive(chatId)!)).message_id);
      return;
    }
    const staff = await staffForChat(chatId);
    if (!staff) return next();
    const saved = await saveIntakeFile(ctx, state.noteId, staff.id).catch((err: unknown): BotFileRefusal => {
      logger.warn({ err }, 'intake file save failed');
      return { refused: 'download_failed' };
    });
    const caption = ctx.message.caption?.trim();
    const fileName = ctx.message.document?.file_name ?? '';
    // A file sent BEFORE the customer is named — or before the podklyuch
    // door's «qayerdan?» — is material like any other (his 1.7 b). It used to
    // be refused before the client was named, and in the zone stage it
    // skipped both questions. The question stays open.
    const waiting = state.stage === 'client' || state.stage === 'section';
    if (isFileRefusal(saved)) {
      // A save failure is a refusal of its own (§1.4), and the ONE prompt is
      // drawn below it, kept last — it stood above the failed file. A file no
      // re-send will store (past Telegram's 20 MB, a type storage refuses) is
      // said in its own words and named on the table, never counted as
      // received — and its CAPTION is read (docs/FAYL-OQISH.md §3.4): goods
      // typed under it were lost with the file. A failed download takes
      // nothing: the same message re-sent brings both (`permanentRefusal`).
      const permanent = permanentRefusal(state, saved.refused, {
        name: fileName,
        isPhoto: Boolean(ctx.message.photo),
        mime: ctx.message.document?.mime_type ?? null,
      });
      if (permanent) {
        updateIntake(chatId, {
          ...permanent.patch,
          ...(caption ? { material: [...state.material, caption], stage: waiting ? state.stage : 'material' } : {}),
        });
      }
      noteOwnMessage(chatId, (await ctx.reply(permanent?.say ?? 'Faylni saqlab bo‘lmadi — matn bilan yozib yuboring.')).message_id);
      if (permanent && caption && !waiting) editTableSoon(ctx, chatId);
      drawPromptSoon(ctx, chatId);
      return;
    }
    const read = await readIntakeFile(saved, fileName, ctx.message.document?.mime_type ?? null, state);
    updateIntake(chatId, {
      ...read.patch,
      stage: waiting ? state.stage : 'material',
      fileCount: state.fileCount + 1,
      material: caption ? [...state.material, caption] : state.material,
    });
    // A file gets a message of its own only when it is REFUSED (docs/IKKI-
    // ESHIK.md §1.4): what the bot read of it is a line of the ONE prompt
    // below — «📄 … N ta tovar o‘qildi», «AI o‘qiydi» — never a message per
    // file. The refusal joins the collection's own, so the prompt knows it is
    // no longer the last message.
    const refusal = refusalOf(read);
    if (refusal) noteOwnMessage(chatId, (await ctx.reply(refusal)).message_id);
    // A summary or table this file arrived below points down to the new
    // prompt and loses its buttons (§1.4); the open question — or the prompt
    // — is redrawn ONCE, below everything, an album moving it once (§1.5,
    // §1.6).
    if (!waiting) editTableSoon(ctx, chatId);
    drawPromptSoon(ctx, chatId);
  });

  // Voice, audio, video, a round video, a place, a sticker — the kinds the
  // staff bot never took before this round (telegram-mechanics-19). Inside
  // `registerStaffBot`, which bot.ts registers BEFORE the cabinet: the draft
  // first, then Door B, otherwise next() — so a customer's voice note still
  // reaches the cabinet's forward to their manager untouched. A live calc
  // intake or zametka capture keeps today's behaviour for these.
  bot.on(
    ['message:voice', 'message:audio', 'message:video', 'message:video_note', 'message:location', 'message:sticker'],
    async (ctx, next) => {
      const chatId = BigInt(ctx.chat.id);
      const late = isBacklog(ctx.message.date);
      // A live calc collection answers these in WORDS (his 1.12 a): a voice
      // note into a collection used to reach the cabinet, which answers a
      // staff chat with nothing — the seller believed it was part of the job.
      // Only the collection that TAKES the message (`intakeTakes`, K3).
      const intake = activeIntake(chatId, intakeMomentOf(ctx.message.date));
      const takes = intake ? intakeTakes(intake, intakeMessageOf(ctx)) : 'pass';
      if (takes === 'seen') return;
      if (takes === 'take') {
        const m = ctx.message;
        const said = m.voice || m.audio || m.video_note
          ? '🎤 Ovozli xabar o‘qilmaydi — yozib yuboring.'
          : m.video
            ? '🎬 Video o‘qilmaydi — rasm yoki matn yuboring.'
            : m.location
              ? '📍 Joylashuv hisoblashda o‘qilmaydi — shahar nomini yozing.'
              : null;
        if (said) await ctx.reply(said);
        return;
      }
      if (!late && activeCapture(chatId)) return next();
      // A prixod's file collection keeps photos and files only
      // (docs/PRIXOD-XABARI.md §C.5): said in words, BEFORE Door B offers to
      // make a task of a forwarded video — or the cabinet answers a staff
      // chat with nothing.
      if (await receiptFilesRefuseOther(ctx, chatId)) return;
      if (await draftMedia(ctx, chatId)) return;
      // A voice note as a REPLY to a thread or task ping (E10 a, text first) —
      // after the draft declined it, so a live draft's part still joins it.
      if (await refuseMediaReply(ctx, chatId)) return;
      if (late && (await staffForChat(chatId))) {
        await tellBacklogOnce(ctx, chatId);
        return;
      }
      return next();
    },
  );

  bot.on('message:text', async (ctx, next) => {
    const chatId = BigInt(ctx.chat.id);
    // A backlog text (Q5 a): written while the bot was down, so no collector
    // THIS process opened can have been what it was written for — every one
    // of them opened after boot. It still reaches the reply door (a swipe-
    // reply names its own target), the wait (which judges it by its date) and
    // the free lookups; everything else gets one sentence.
    const late = isBacklog(ctx.message.date);

    // A live collection swallows text: this is the customer's name, or the
    // material itself.
    //
    // The exemptions are `escapesIntake`, a NAMED predicate rather than two
    // inline conditions: the entry labels, so pressing «🧮 Hisoblatish» or
    // «🤖 AI rastamojka» mid-collection reaches the restart question instead
    // of being filed as material, plus every other button on the keyboard the
    // seller is looking at — answering one of those with silence reads as a
    // broken bot. A new button joins the predicate, in one edit, or it is
    // eaten by this branch.
    //
    // Whether the collection takes THIS text is one verdict, `intakeTakes`
    // (K3), shared with the file and voice doors: 'seen' = it applied this
    // message before, dropped in silence; 'pass' = the ladder goes on.
    const intake = activeIntake(chatId, intakeMomentOf(ctx.message.date));
    const incoming = intakeMessageOf(ctx);
    const takes = intake && !escapesIntake(ctx.message.text) ? intakeTakes(intake, incoming) : 'pass';
    if (takes === 'seen') return;
    if (intake && takes === 'take') {
      // The restart question stands (docs/FAYL-OQISH.md §2.4): a typed or
      // forwarded text is refused in words and filed nowhere, as a file is.
      if (await refuseWhileRestartAsked(ctx, chatId, intake, ctx.message.message_id)) return;
      // An add collection frozen while its save runs (P4) takes nothing more.
      if (intake.saving) {
        await ctx.reply('⏳ Qo‘shimcha yozilmoqda — natija kelgach yozing.');
        return;
      }
      // A reply to a PARKED collection's own table while another collector or
      // a one-text wait is live (review REG-2): taking it would make the
      // collection hold again, and the other's next text would be filed here.
      if (refusesBesideParked(chatId, intake, ctx.message.date)) {
        await ctx.reply(otherCollectorLive(chatId)!);
        return;
      }
      // A text replying to ANOTHER request's ➕-bearing message: words naming
      // both, nothing written (P4). A reply to THIS add collection's own
      // request's answer is the table's, addressed by its row (PF-1).
      const addReply = await foreignAddReply(ctx, chatId, intake, incoming.replyTo);
      if (addReply === 'handled') return;
      await routeCollectorText(ctx, chatId, intake, ctx.message.text, {
        date: ctx.message.date,
        messageId: ctx.message.message_id,
        forwarded: Boolean(ctx.message.forward_origin),
        replyTo: addReply === 'own' ? null : incoming.replyTo,
      });
      return;
    }

    if (ctx.message.text === HISOBLATISH || ctx.message.text === '/hisoblatish') {
      if (!(await mayCollect(chatId))) return next();
      if (await refuseWhileCapturing(ctx, chatId)) return;
      if (await refuseWhileDrafting(ctx, chatId)) return;
      await ctx.reply('Nimani hisoblatamiz?', { reply_markup: sectionKeyboard() });
      return;
    }

    // The owner's own door: rastamojka, and the machine answers in this chat.
    if (ctx.message.text === AI_RASTAMOJKA || ctx.message.text === '/ai') {
      if (!(await mayCollect(chatId))) return next();
      if (await refuseWhileCapturing(ctx, chatId)) return;
      if (await refuseWhileDrafting(ctx, chatId)) return;
      await ctx.reply('🤖 Nimani hisoblaymiz?', { reply_markup: aiSectionKeyboard() });
      return;
    }

    // A cabinet button belongs to the CABINET, whoever else this chat is
    // (round 100, 13A): before this line a staff+client chat pressing
    // «📦 Yuklarim» reached the lookup below and heard «Topilmadi». Checked
    // BEFORE the task-result capture too, so pressing a cabinet button while
    // a «Bajarildi» answer is awaited serves the cabinet and leaves the
    // capture armed instead of eating the button as the result.
    if (isCabinetText(ctx.message.text)) return next();

    // Zametkalar, in the ONE slot that works.
    //
    // Not earlier: a cabinet label must still reach the cabinet, which is the
    // regression round 100's 13A exists for. Not later: `takeTaskPending`
    // below DELETES ON READ, so a note press while a «Bajarildi» answer is
    // awaited would both be swallowed as the task's result and destroy the
    // capture — and further down still, an unrecognised label reaches the paid
    // model and costs a question out of the daily cap.
    if (ctx.message.text === ZAMETKALAR || ctx.message.text === '/zametka') {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      await showNotesList(ctx, chatId, staff.id, 1);
      return;
    }

    // «📊 Holat» in the same slot as «📋 Bugun» and for the same reasons:
    // below the cabinet pass-through, ABOVE both captures — `takeTaskPending`
    // deletes on read and would close a task with «📊 Holat» as its result —
    // and far above the paid model, which a refused press must never reach.
    if (ctx.message.text === HOLAT || ctx.message.text === '/holat') {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      await answerHolat(ctx as unknown as CalcReplyCtx, chatId);
      return;
    }

    // «/aiquti» (stage 3a) in the same slot for the same reasons: a typed command must reach neither a capture nor the
    // paid model. Off the poller like «📊 Holat» — it names every waiting chat, which is a read per chat.
    if (ctx.message.text === '/aiquti') {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      answerAiQuti(chatId);
      return;
    }

    // «/reyting» (0134): this week's podium and the person's own place, in
    // the same slot as «📊 Holat» for the same reasons — below the cabinet
    // pass-through, above both captures and far above the paid model.
    if (ctx.message.text === '/reyting') {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      answerRating(chatId, staff.id);
      return;
    }

    // «📋 Bugun» ABOVE both captures (round C): pressed while a «Bajarildi»
    // result was awaited it used to reach `takeTaskPending` first — which
    // DELETES ON READ — and close the task with «📋 Bugun» as its result;
    // pressed while a note was being written it was filed into the note.
    if (ctx.message.text === BUGUN || ctx.message.text === '/bugun') {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      const day = await bugunReply(staff.id).catch((err) => {
        logger.warn({ err }, 'bugun compose failed');
        return null;
      });
      if (!day) {
        await ctx.reply('Vazifalarni o‘qib bo‘lmadi — birozdan keyin urinib ko‘ring.');
        return;
      }
      // The same words and the same «✅» rows as the 08:00 digest, so a task
      // is closed from the list it is read on — and «+ N ta muddatsiz» when
      // the rest of the person's work has no date (spec §7).
      const sent = await sendTextBriefRetry({
        chatId,
        html: staffTextHtml(day.text, 'TasksDue'),
        replyMarkup: keyboardOf(dayButtons(day.tasks)),
      });
      if (!sent.ok) logger.warn({ description: sent.description }, 'bugun reply not sent');
      return;
    }

    // «➕ Topshiriq» and «📤 Men bergan» (docs/TELEGRAM-TOPSHIRIQ.md §3, §6)
    // in the labels' slot, for the labels' reasons: ABOVE the note capture —
    // a «Men bergan» filed into a zametka being written is a lost press — and
    // above the one-text wait, which deletes on read (telegram-mechanics-24).
    if (ctx.message.text === TOPSHIRIQ || ctx.message.text === '/topshiriq') {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      await startTaskDraft(ctx, chatId);
      return;
    }
    if (ctx.message.text === MEN_BERGAN || ctx.message.text === '/berganlarim') {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      await answerGiven(ctx, chatId);
      return;
    }

    // A note being written from the phone swallows what follows — its name
    // first, then everything else — and it sits in the same slot for the same
    // reasons.
    const capture = activeCapture(chatId);
    if (capture && !late) {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      await captureText(ctx, chatId, capture, ctx.message.text);
      return;
    }

    // A task draft swallows what follows, the same way: a name while it asks
    // «Kimga?», a date after «📅 Sana yozish», otherwise a line of the task.
    // BELOW the capture (one collector at a time — they refuse each other at
    // the door) and ABOVE the one-text wait, so a draft's line is never
    // anybody's result.
    const draft = activeDraft(chatId);
    if (draft && !late) {
      const staff = await staffForChat(chatId);
      if (!staff) return next();
      await draftText(ctx, chatId, draft);
      return;
    }

    // The goods of a prixod, typed after «✍️ Ichida nima borini yozish» (0182): below every live collector, above the
    // reply door — the prompt asks for a reply, and that reply is this answer. Never a forward.
    if (!ctx.message.forward_origin && !escapesIntake(ctx.message.text)) {
      const target = ctx.message.reply_to_message;
      if (await askTyped(ctx, chatId, { text: ctx.message.text, date: ctx.message.date, replyTo: target?.message_id ?? null })) return;
    }

    // The AI sotuvchi's ONE text slot (0138, regression-6): his edited reply,
    // his price, a stranger's code, his answer to its question (0148) — BELOW every live collector (one
    // collector at a time) and ABOVE the reply door and `takeTaskPending`
    // (which deletes on read). A swipe-reply names its own target, a newer
    // task wait wins over an older agent wait, and a forward is Door B's
    // (review I2) — all decided inside the slot.
    if (
      !escapesIntake(ctx.message.text) &&
      (await agentTextSlot(ctx, chatId, {
        text: ctx.message.text,
        dateSec: ctx.message.date,
        replyToMessageId:
          ctx.message.reply_to_message && ctx.message.reply_to_message.from?.id === ctx.me.id
            ? ctx.message.reply_to_message.message_id
            : null,
        forwarded: Boolean(ctx.message.forward_origin),
      }))
    ) {
      return;
    }

    // A REPLY to one of the bot's own messages (the owner's E answers): a
    // swipe-reply to a thread ping lands on the card, to the VED's «Hisoblash:
    // …» task copy under that calculation, to a task copy as a question to its
    // giver. BELOW the labels and every live collector (one collector at a
    // time — a reply typed while a zametka, a draft or a calc intake is live
    // is filed by THAT collector); ABOVE Door B (a reply is not a forward) and
    // ABOVE `takeTaskPending`, which deletes on read — a reply names its own
    // target and must never be eaten as the result of ANOTHER task, while the
    // door hands a reply to the very message a wait was armed from back to
    // that wait (`threadReplyFromBot` step 2). Null = not handled: falls through.
    const replied = ctx.message.reply_to_message;
    if (replied && replied.from?.id === ctx.me.id && !escapesIntake(ctx.message.text)) {
      const out = await threadReplyFromBot(chatId, {
        replyToMessageId: replied.message_id,
        replyToForwarded: 'forward_origin' in replied && Boolean(replied.forward_origin),
        text: ctx.message.text,
        incomingMessageId: ctx.message.message_id,
        messageDate: ctx.message.date,
      });
      // Non-null = HANDLED; it carries words only when it has them
      // (regression-2: the add door answers by chat id itself).
      if (out) {
        if (out.text !== null) await ctx.reply(out.text);
        return;
      }
    }

    // Door B: a forwarded TEXT with no collector live is offered as a task
    // («📌 Topshiriq qilamizmi?») — with «🔍 Qidirish» beside it for what a
    // forward did until today. ABOVE the one-text wait: a forward is never
    // the answer somebody was asked to type (spec §3). Its own staff check,
    // because it sits above the staff fence.
    if (ctx.message.forward_origin) {
      const staff = await staffForChat(chatId);
      if (staff) {
        // A backlog forward is the sentence, once — never one «📌» offer per
        // message: fifteen forwarded customer messages that were a lost
        // intake's material are one sentence and no offers (judge W4).
        if (late) {
          await tellBacklogOnce(ctx, chatId);
          return;
        }
        // Beside a PARKED collection the question stands over, the burst's
        // pause line would file the forward into it (§2.4, door-break-1):
        // refused in words, as the file door refuses a file.
        if (intake && (await refuseWhileRestartAsked(ctx, chatId, intake, ctx.message.message_id))) return;
        // Into the chat's burst (docs/IKKI-ESHIK.md §4.1): forwards in a row
        // are ONE «📌 N ta xabar …» offer, kept last. Door B's single offer
        // answers whatever the burst would not take.
        if ((await burstDoor(ctx, chatId)) === 'none') await offerForwardTask(ctx, chatId, null);
        return;
      }
    }

    // Step 2 of «Bajarildi»: this text IS the result — unless it is one of the
    // keyboard's own buttons, which is never anybody's result (every branch
    // above answers them; this is the fence for the next button to join).
    let waitDeclined = false;
    if (!escapesIntake(ctx.message.text)) {
      const pendingTask = takeTaskPending(chatId, ctx.message.date);
      // Judged by the MESSAGE's date (Q5 a): a backlog text written before the
      // wait's prompt is not its answer, and the wait stays for the real one.
      // The take's DELETE reaches the table BEFORE the effect: a kill after it
      // leaves no wait to answer twice, a kill before it is a kill before the
      // effect.
      if (pendingTask) await flushWaitWrites();
      if (pendingTask && pendingTask.kind !== 'result') {
        // A question, an answer, or a typed date after ⏰ — the same one wait.
        // A «date» that is not one is not consumed: it falls to the tail.
        if (await answerPendingText(ctx, chatId, pendingTask, ctx.message.text)) {
          await markOnce(await messageKey(ctx, 'wait'));
          return;
        }
        // Not taken — and already answered by the wait itself («Bu sana
        // emas»): the tail must not add a lost-collection sentence to it.
        waitDeclined = true;
      } else if (pendingTask) {
        const result = ctx.message.text.trim() === '-' ? '' : ctx.message.text.trim();
        const outcome = await completeTaskFromBot(chatId, pendingTask.taskId, result, pendingTask.pressed);
        // Every code the service can refuse with has its words (a Record over
        // the closed union) — a refusal is a sentence, never a throw into
        // bot.catch after the person typed their result.
        // …and an open calc job's refusal carries the job's page (review bot-12).
        await ctx.reply(outcome === 'done' ? '✅ Vazifa yopildi.' : await refusalFor(pendingTask.taskId, outcome));
        // The «✅ Natijasiz» on the prompt is spent either way.
        if (pendingTask.promptMessageId) {
          void editMarkup({ chatId, messageId: pendingTask.promptMessageId }).catch(() => {});
        }
        // The message the «✅» sat on becomes the record of the close (or, on
        // a list, loses that one row). Off the poller: an edit is a network
        // call and the answer above is what the person is waiting for.
        if (outcome === 'done' || outcome === 'already_closed') {
          void closeTaskMessage(chatId, pendingTask, outcome === 'done' ? result : '', outcome).catch(
            (err: unknown) => logger.warn({ err }, 'task message not closed'),
          );
        }
        // What this text did, so a crash redelivery of it hears «answered»
        // and never «send it again» (judge Q5H-2 a).
        await markOnce(await messageKey(ctx, 'wait'));
        return;
      }
    }

    // Anything else a MEMBER OF STAFF types is a lookup: a client code, a box
    // label, a crate or a truck (owner's item 2). A customer's text still
    // falls through — the cabinet answers those, and it must be the LAST
    // fence before the AI: a stranger's words never reach the model or the
    // question ledger.
    const staff = await staffForChat(chatId);
    if (!staff) return next();
    await answerStaffText(ctx as unknown as StaffTailCtx, chatId, staff.id, ctx.message.text, {
      backlog: late,
      messageId: ctx.message.message_id,
      once: null,
      waitDeclined,
    });
  });
}

/**
 * The orphan sentence for a typed text, beside whatever collection is parked
 * — knowing whether a burst's pause line waits beside it, which then is the
 * way back: the line invites no reply to the table, and its buttons are the
 * burst's (docs/IKKI-ESHIK.md §4.2). `burstId`: the burst the sent line must
 * speak for (`aliasBurst`), so its «▶️» takes the parts.
 */
async function orphanPauseAware(
  text: string,
  chatId: bigint,
  parked: IntakeState | null,
): Promise<(NonNullable<Awaited<ReturnType<typeof orphanAnswerSentence>>> & { burstId: number | null }) | null> {
  const burst = parked !== null ? waitingBurst(chatId, parked.noteId) : null;
  const said = await orphanAnswerSentence(text, parked, burst ? { forwards: burstCounts(burst.parts).forwards > 0 } : null);
  return said ? { ...said, burstId: burst?.id ?? null } : null;
}

/** What the staff tail needs from grammy's context. */
type StaffTailCtx = {
  reply: (text: string, extra?: Record<string, unknown>) => Promise<{ message_id: number }>;
  api: import('grammy').Api;
};

/**
 * The staff tail — what a member of staff's words become when nothing above
 * claimed them: the free lookup, then any code-shaped word inside them, then
 * a typed zametka name, then (paid, last) the AI. ONE function, asked by the
 * ladder and by Door B's «🔍 Qidirish», so a forwarded text replays exactly
 * what it did before the topshiriq round. Exported for the test that proves
 * an orphaned totals answer never reaches the paid assistant.
 */
export async function answerStaffText(
  ctx: StaffTailCtx,
  chatId: bigint,
  staffId: string,
  text: string,
  // REQUIRED (Q5 a): whether this is a backlog text, the incoming message
  // (null for Door B's «🔍», which replays a forward), and Door B's key —
  // and whether a one-text wait was offered the text first and declined it.
  opts: { backlog: boolean; messageId: number | null; once: OnceKey | null; waitDeclined: boolean },
): Promise<void> {
  // A crash redelivery of a text whose wait was already consumed: no wait is
  // left, so it lands here — and is told it was answered, never «send it
  // again», which would mint the duplicate (judge Q5H-2 a).
  if (opts.backlog && opts.messageId !== null && (await handledAlready(chatId, opts.messageId))) {
    await ctx.reply(HANDLED_SENTENCE);
    return;
  }
  const freeLookup = async (query: string) =>
    lookupFromBot(chatId, query).catch((err) => {
      logger.warn({ err }, 'bot lookup failed');
      return null;
    });
  // Free first, and free again: the whole text as a code (today's exact
  // behaviour), then any code-shaped word inside a sentence — «GS777
  // qayerda» is answered for nothing before the paid model is considered.
  let answer = await freeLookup(text);
  if (!answer) {
    for (const candidate of codeCandidates(text)) {
      answer = await freeLookup(candidate);
      if (answer) break;
    }
  }
  if (answer) {
    const buttons = clientAnswerKeyboard(process.env.APP_URL, answer);
    await ctx.reply(answer.text, buttons ? { reply_markup: buttons } : undefined);
    return;
  }
  // «ushani soraganda berishi kerak» — his own word. Somebody typing the
  // note's name gets the note, for one indexed query, instead of falling
  // into the paid model, which cannot see this table and would answer
  // «topilmadi» having spent one of the day's forty questions.
  if (await answerFromNotes(ctx, chatId, staffId, text)) return;
  // A backlog text the free lookups could not answer (Q5 a): its words may be
  // a lost collector's material — never the AI's question, and never
  // «Topilmadi», which is the same lie in a cheaper voice. Once per chat.
  if (opts.backlog) {
    await tellBacklogOnce(ctx, chatId);
    return;
  }
  // A totals answer with no collection to answer (judge concurrency-5): the
  // collection lives in memory until round 3, and a restart or the TTL
  // between the brutto question and «3500» loses it — the answer is said
  // lost, in words, and never handed to the paid assistant, which can make
  // nothing of a bare figure. A live collection never reaches this tail.
  //
  // Only a text the person TYPED here and nothing else claimed (review
  // P3-R1): Door B's «🔍» (no message of its own) replays a forwarded
  // customer message — «12 kub 3500 kg» is a customer's words there, never
  // an answer to the bot — and a «date» the ⏰ wait declined has been
  // answered by that wait already.
  //
  // Only a WORDED figure («3500 kg») says a collection was lost (review
  // REG-3): a bare «777» has the lookup's own answer and the clause.
  //
  // «No collection» is one that does not HOLD the chat (`holdingIntake`, K3);
  // a parked one is handed to the sentence, which may answer it by its own
  // buttons (P3's pause line — the notice then joins the collection's own).
  const orphan =
    opts.messageId !== null && !opts.waitDeclined && !holdingIntake(chatId)
      ? await orphanPauseAware(text, chatId, activeIntake(chatId))
      : null;
  if (orphan) {
    if (orphan.keyboard) {
      const sent = await ctx.reply(orphan.text, { reply_markup: orphan.keyboard });
      noteOwnMessage(chatId, sent.message_id);
      if (orphan.burstId !== null) aliasBurst(chatId, orphan.burstId, sent.message_id);
    } else {
      await ctx.reply(orphan.text);
    }
    return;
  }
  // A prixod's file collection is live and no free lookup answered: the text
  // is told it is not kept — never handed to the paid assistant as a question
  // it would answer about something else (docs/PRIXOD-XABARI.md §C.5). Door
  // B's «🔍» is an asked-for search and goes on.
  const filesSay = opts.once ? null : receiptFilesTextAnswer(chatId);
  if (filesSay) {
    await ctx.reply(filesSay);
    return;
  }
  // Door B's «🔍 Qidirish» runs once per offer message: two taps, one model call.
  if (opts.once) {
    if (!(await claimOnce(db, opts.once))) {
      await ctx.reply('Bu qidiruv allaqachon bajarilgan.');
      return;
    }
  }
  if (!aiConfigured()) {
    // No key = exactly the day before the AI shipped.
    await ctx.reply(NOT_FOUND_HINT);
    return;
  }
  const thinking = await ctx.reply('🤖 O‘ylayapman…');
  // NOT awaited, and that is the whole point: grammy's built-in poller is
  // SEQUENTIAL — it handles one update at a time — so awaiting a model
  // loop here would hold the CUSTOMER bot for as long as the answer takes.
  // One admin asking «bu oy qancha pul kirdi» would freeze every cabinet
  // tap, every /start and every arrival flow for tens of seconds, and the
  // owner's own words are that 95 % of customer contact is this channel.
  // The answer is delivered by chat id when it lands, exactly as the
  // notification path already sends unsolicited messages.
  void answerWithAssistant(chatId, text, thinking.message_id);
}

/**
 * One collector at a time, the third one (spec §3): a calc collection or a
 * zametka is refused IN WORDS while a task draft is live, as the draft is
 * refused while they are.
 */
async function refuseWhileDrafting(ctx: NoteReplyCtx, chatId: bigint): Promise<boolean> {
  if (!draftLive(chatId)) return false;
  await ctx.reply(`Hozir topshiriq yozilyapti. ${BUSY_DRAFT}`);
  return true;
}

/**
 * «/reyting» — this week's podium and the person's own place (0134). Off the
 * sequential poller (#706): the read is the KPI's carton aggregate, and a
 * busy Saturday must not hold every customer's cabinet behind it.
 */
function answerRating(chatId: bigint, userId: string): void {
  void (async () => {
    try {
      const { ratingReplyFor } = await import('../../wms/staff/rating');
      await sendText({ chatId, text: await ratingReplyFor(userId) });
    } catch (err) {
      logger.warn({ err }, 'rating reply failed');
      await sendText({ chatId, text: 'Reytingni hisoblab bo‘lmadi — keyinroq urinib ko‘ring.' }).catch(() => {});
    }
  })();
}

/** Chats whose «/aiquti» is being read right now: a second tap gets the same answer, not a second read. */
const aiQutiInFlight = new Set<string>();

function answerAiQuti(chatId: bigint): void {
  const key = String(chatId);
  if (aiQutiInFlight.has(key)) return;
  aiQutiInFlight.add(key);
  void (async () => {
    try {
      const text = await aiQutiFromBot(chatId);
      if (text === null) return;
      const sent = await sendStaffMessage(chatId, 'AgentInbox', { text });
      if (!sent.ok) logger.warn({ description: sent.description }, 'aiquti reply not sent');
    } catch (err) {
      logger.warn({ err }, 'aiquti read failed');
      await sendText({ chatId, text: 'AI qutisini hozir o‘qib bo‘lmadi — birozdan keyin qayta urinib ko‘ring.' }).catch(() => {});
    } finally {
      aiQutiInFlight.delete(key);
    }
  })();
}

/** Chats whose «📊 Holat» is being computed right now. */
const holatInFlight = new Set<string>();

/** The pull's «not now» — a failed read is never told «not yours» (#475). */
const HOLAT_FAILED = 'Holatni hisoblab bo‘lmadi — keyinroq urinib ko‘ring.';

/**
 * «📊 Holat» — the evening summary on demand, in the push's own words.
 *
 * The door is asked on EVERY press (the keyboard on a phone outlives the grant
 * it was drawn for), and a refused person hears so in a sentence. The compose
 * reads what a dashboard render reads — seconds on a busy database, measured
 * 6.6 s on the shaped copy — so it runs OFF the sequential poller (#706) after
 * an immediate «⏳», and a chat already waiting is told to wait rather than
 * starting a second computation on the one Node process (round 108).
 */
async function answerHolat(ctx: CalcReplyCtx, chatId: bigint): Promise<void> {
  const key = String(chatId);
  if (holatInFlight.has(key)) {
    await ctx.reply('⏳ Hali hisoblanmoqda — biroz kuting.');
    return;
  }
  // A door that THREW is not a door that said no: during a database blip the
  // owner himself would be told the button is not his. The keyboard and the
  // command menu may read a throw as «no» (losing the button for one reply is
  // their stated trade); a press is a question asked, and gets «try again».
  let admitted: boolean;
  try {
    admitted = await holatFor(chatId);
  } catch (err) {
    logger.warn({ err }, 'holat door failed');
    await ctx.reply(HOLAT_FAILED);
    return;
  }
  if (!admitted) {
    await ctx.reply('📊 Holat faqat egasi uchun.');
    return;
  }
  holatInFlight.add(key);
  await ctx.reply('⏳ Hisoblanmoqda…');
  void (async () => {
    try {
      const outcome = await ownerSummaryFromBot(chatId);
      if (outcome.status !== 'ok') {
        await sendText({ chatId, text: '📊 Holat faqat egasi uchun.' });
        return;
      }
      // The drain's own dressing AND delivery (`sendStaffMessage`): the bold
      // title, the dashboard link lifted into «↗️ Ochish», and — when Telegram
      // refuses that button — the link put back into the text, exactly as the
      // 20:00 push does. A plain `sendText` would drop the refused keyboard and
      // with it the only copy of the link.
      const sent = await sendStaffMessage(chatId, 'OwnerSummary', { text: outcome.text });
      if (!sent.ok) logger.warn({ description: sent.description }, 'holat reply not sent');
    } catch (err) {
      logger.warn({ err }, 'holat compose failed');
      await sendText({ chatId, text: HOLAT_FAILED }).catch(() => {});
    } finally {
      holatInFlight.delete(key);
    }
  })();
}

/** The words on the button a callback came from — its own message's keyboard. */
function pressedButtonText(message: unknown, data: string): string | null {
  const rows =
    (message as { reply_markup?: { inline_keyboard?: { text?: string; callback_data?: string }[][] } })
      ?.reply_markup?.inline_keyboard ?? [];
  for (const row of rows) {
    for (const button of row) if (button.callback_data === data && button.text) return button.text;
  }
  return null;
}

/**
 * Ask the assistant OFF the middleware chain and deliver the answer when it
 * arrives (see the call site: the poller is sequential, so this must not be
 * awaited). Everything is caught — a rejection here would be an unhandled
 * promise, which is the one way a background answer could take the process
 * down rather than merely fail.
 */
async function answerWithAssistant(
  chatId: bigint,
  text: string,
  thinkingMessageId: number | null,
): Promise<void> {
  const replies: Record<string, string> = {
    not_configured: NOT_FOUND_HINT,
    limit: 'Bugungi AI savollar chegarasi tugadi — ertaga yana so‘rang.',
    error: 'AI javob berolmadi. Keyinroq urinib ko‘ring.',
  };
  // «Typing…» at the top of the chat for as long as the model works — the
  // answer takes tens of seconds and a silent chat reads as a dead bot.
  // Telegram shows the action for about five seconds, hence four.
  const typing = setInterval(() => void sendTyping(chatId).catch(() => {}), 4_000);
  void sendTyping(chatId).catch(() => {});
  let answer: string;
  try {
    const outcome = await assistantFromBot(chatId, text);
    if (!outcome) return;
    answer =
      outcome.status === 'ok'
        ? outcome.answer
        : outcome.status === 'gave_up'
          ? (outcome.answer ?? 'Oxirigacha yetolmadim — savolni soddaroq berib ko‘ring.')
          : (replies[outcome.status] ?? replies.error!);
  } catch (err) {
    logger.warn({ err }, 'bot assistant failed');
    answer = replies.error!;
  } finally {
    clearInterval(typing);
  }
  // NEW message(s) (round C), never the placeholder edited into the answer:
  // an edit makes no sound, so the person who asked and put the phone down
  // would never learn the answer came. Plain text (a model writes `<` and
  // `*` freely), and split rather than refused — the model may write more
  // than one message holds.
  for (const part of splitMessage(answer)) {
    const sent = await sendTextBriefRetry({ chatId, text: part });
    if (!sent.ok) {
      logger.warn({ description: sent.description }, 'bot assistant reply failed');
      break;
    }
  }
  // The placeholder points DOWN to where the answer is — best-effort.
  if (thinkingMessageId !== null) {
    void editText({ chatId, messageId: thinkingMessageId, html: '🤖 Javob pastda ⬇️' }).catch(() => {});
  }
}

/**
 * The message a door sent as the collection's live question or control: its
 * id is the prompt's (§1.4-§1.6), so the next file edits or moves IT, and
 * never adds a second. Quiet: bookkeeping.
 */
function notePrompt(chatId: bigint, sent: unknown): void {
  const id = (sent as { message_id?: unknown } | null)?.message_id;
  if (typeof id !== 'number') return;
  updateIntake(chatId, { promptMessageId: id }, { quiet: true });
  noteOwnMessage(chatId, id);
}

/** What a retired file question's button says (docs/IKKI-ESHIK.md §1.3). */
export const RETIRED_FILE_STEP = 'Bu tugma eskirgan — fayllar o‘zi solishtirildi.';

/** The buttons of the file questions his 1a retired: the second Excel, «boshqa zavodmi?», a conflict. */
export function isRetiredFileStep(step: CalcStep): boolean {
  return step === 'inv_add' || step === 'inv_replace' || step === 'other_add' || step === 'other_same' || step.startsWith('conf_');
}

/**
 * The «Hisoblatish» conversation, one press at a time.
 *
 * Section → who the customer is → send everything → analyse → confirm. Each
 * step reads the live collection rather than trusting the button: a stale
 * keyboard from yesterday's message must not resurrect a finished intake.
 *
 * Every press the vocabulary classes 'own' (`CALC_STEP_REPEAT`) acts only on
 * the collection whose message carries it (`ownsPress`): the bot keeps the
 * backlog, so a «✖️» or «Tasdiqlash» of an older collection can arrive after
 * a newer one opened. `restartKey`: the dispatcher's claim for a 'keyed' step
 * (a `go_*`), spent here before the restart wipes anything; null in a test
 * and on a server one migration behind.
 */
export async function handleCalcCallback(
  ctx: CalcPressCtx,
  chatId: bigint,
  step: CalcStep,
  restartKey: OnceKey | null = null,
): Promise<void> {
  const pressed = ctx.callbackQuery?.message?.message_id ?? null;

  if (step === 'cancel' || step === 'cancel_y') {
    // A cancel with NO live collection still says «Bekor qilindi.», as it
    // always has; one pressed under another collection's message ends nothing.
    const live = activeIntake(chatId);
    if (live && !ownsPress(live, pressed)) {
      await ctx.reply('Bu tugma eskirgan.');
      return;
    }
    // A restart question over this collection is over too (§2.4).
    if (live) clearRestartAsked(chatId, live);
    await pressCancel(ctx, chatId, live, step === 'cancel_y');
    return;
  }

  // «▶️ Yo‘q, davom etaman»: the live stage asked again, exactly where it
  // stands (it was `more`, which threw a reviewed collection back to
  // material, product-fit-8).
  if (step === 'resume') {
    // «▶️ Yo‘q, davom etaman» answers the restart question (docs/FAYL-OQISH.md
    // §2.4): it stops holding the material, and its buttons go. Under the
    // cancel question or the reminder there is none to clear.
    clearRestartAsked(chatId);
    await pressResume(ctx, chatId);
    return;
  }

  // «▶️ Davom etamiz» under a burst's pause line (docs/IKKI-ESHIK.md §4.2):
  // the one ▶️ that TAKES — the parts the pressed line spoke for, through the
  // take's per-part fence. Its own collection and REG-2 checks.
  if (step === 'resume_take') {
    await pressResumeTake(ctx, chatId);
    return;
  }

  // The legacy toggle: an old message's «📄 Sertifikat» still parses (#939 —
  // an unparsed press spins), but a flip is not an answer a redelivery can
  // repeat safely, so it is retired in words.
  if (step === 'cert') {
    await ctx.reply('Bu tugma eskirgan.');
    return;
  }

  // The four opening presses, and their `go_` twins — the same four after the
  // person has answered «yes, start over» to the restart question below.
  const opening = step.startsWith('go_') ? step.slice(3) : step;
  if (
    opening === 'yolkira' ||
    opening === 'rastamojka' ||
    opening === 'podklyuch' ||
    opening === 'ai' ||
    opening === 'aipk'
  ) {
    // Who collects is resolved here, once (the same read `mayCollect` makes):
    // the collection carries its staff member from birth (K3).
    const staff = await staffForChat(chatId);
    if (!staff) {
      await ctx.reply('Ulanmagan.');
      return;
    }
    // The message whose press opened it: a restart pressed from it again
    // resumes rather than wipes.
    const openedBy = pressed;
    if (step.startsWith('go_')) {
      // A «🔄 Ha» that would open the collection already live — the same
      // message pressed twice, or its redelivery after the seller has sent
      // half the material — re-prompts it instead of emptying it (durability-2).
      const live = activeIntake(chatId);
      if (live && pressed !== null && live.openedBy === pressed) {
        await pressResume(ctx, chatId);
        return;
      }
    }
    // One collector at a time: a task draft is somebody's half-written task.
    if (draftLive(chatId)) {
      await ctx.reply(`Hozir topshiriq yozilyapti. ${BUSY_DRAFT}`);
      return;
    }
    // A live collection is minutes of somebody's attention. Replacing it in
    // silence is what this used to do; now it asks — unless the answer has
    // already arrived (`go_`), or there is nothing in it to lose (review
    // PF-11: with a 24-hour life, «Yuborilgan hamma narsa o‘chadi» about an
    // empty one was asked for a day). A frozen add collection always asks.
    const live = activeIntake(chatId);
    if (!step.startsWith('go_') && live && (live.saving || !intakeIsEmpty(live))) {
      const asked = await ctx.reply(
        'Sizda tugallanmagan yig‘ish bor. Boshqatdan boshlaymizmi? Yuborilgan hamma narsa o‘chadi.',
        { reply_markup: restartKeyboard(opening) },
      );
      // The question STANDS (docs/FAYL-OQISH.md §2.4): until it is answered,
      // the doors refuse material in words rather than file it into the
      // collection «🔄 Ha» would wipe. Quiet — the question is no work on
      // this collection, so its clock does not slide.
      const id = (asked as { message_id?: unknown } | null)?.message_id;
      updateIntake(chatId, { restartAsked: { messageId: typeof id === 'number' ? id : null, at: Date.now() } }, { quiet: true });
      return;
    }
    // One «🔄 Ha» restarts once: its claim already held means this press
    // already wiped and reopened, and whatever is live now is that
    // collection or a newer one — resumed, never wiped again.
    if (restartKey && !(await claimOnce(db, restartKey))) {
      await pressResume(ctx, chatId);
      return;
    }
    // «🔄 Ha»: the question the old collection stood under is answered, and
    // its buttons go with it (§2.4).
    if (live?.restartAsked) clearRestartAsked(chatId, live);
    if (opening === 'aipk') {
      // The road needs its zone before anything else: it is the one answer
      // on this door that no material can be trusted to carry.
      const opened = startIntake(chatId, 'podklyuch', { ai: true, staffId: staff.id, openedBy });
      updateIntake(chatId, { stage: 'section' });
      // The question is asked ONCE (§1.6): this message is the one a file
      // sent before the answer edits to count, kept last.
      notePrompt(chatId, await ctx.reply(zoneQuestionText(opened), { reply_markup: zoneKeyboard(await pricedZonesNow()) }));
      return;
    }
    const opened = startIntake(chatId, opening === 'ai' ? 'rastamojka' : opening, {
      ai: opening === 'ai',
      staffId: staff.id,
      openedBy,
    });
    // The customer question, asked ONCE (§1.5): the one message every later
    // file or text before the answer redraws, counting, below them.
    notePrompt(chatId, await ctx.reply(clientQuestionText(opened), { parse_mode: 'Markdown' }));
    return;
  }

  // The file questions his 1a retired (docs/IKKI-ESHIK.md §1.1, §1.3): «a
  // second Excel arrived», «boshqa zavodmi?» and a stored row's conflict. Their
  // buttons stay PARSED — an unparsed press spins for ~15 s (#939) — and say
  // why they do nothing, under any collection or none: the bot now compares
  // the files itself.
  if (isRetiredFileStep(step)) {
    await ctx.reply(RETIRED_FILE_STEP);
    return;
  }

  let state = activeIntake(chatId);
  if (!state) {
    // A «Saqlash» redelivered after a restart lands here too: never «type it
    // by hand» about a job that may already be on its card (judge conc-13).
    await ctx.reply('Bu so‘rov yopilgan — saqlangan bo‘lsa, kartada turibdi. Yangisini «🧮 Hisoblatish» tugmasidan boshlang.');
    return;
  }

  if (isZoneStep(step)) {
    // Only the question it answers: a stale zone button from yesterday's
    // message must not rewrite a live collection's road.
    if (state.stage !== 'section' || state.section !== 'podklyuch') {
      await ctx.reply('Bu tugma eskirgan.');
      return;
    }
    // …nor land a zone whose price has gone since the button was drawn.
    const answer = zonePressAnswer(step, await pricedZonesNow());
    if (!answer.ok) {
      await ctx.reply(answer.text);
      return;
    }
    // The zone's write is a non-quiet patch too (fix review FR-2): the
    // REG-2 guard below asks only 'own' steps, and a zone is a 'prompt' one,
    // so a parked podklyuch at «qayerdan?» held the chat again beside a task
    // draft and took the draft's next line as its customer.
    if (!holdingIntake(chatId)) {
      const busy = otherCollectorLive(chatId);
      if (busy) {
        await ctx.reply(busy);
        return;
      }
    }
    const { route } = answer;
    updateIntake(chatId, { route, stage: 'client' });
    // The zone question BECOMES the customer question (§1.5, §1.6): edited
    // in place while it is the last message, else redrawn below.
    drawPromptSoon(ctx as CalcPressCtx & { api?: import('./calc-dialog').EditApi }, chatId);
    return;
  }

  if (CALC_STEP_REPEAT[step] === 'own' && !ownsPress(state, pressed)) {
    await ctx.reply('Bu tugma eskirgan.');
    return;
  }

  // A PARKED collection's own button while a task draft, a zametka or a
  // one-text wait is live beside it (review REG-2, COMP-5): every one of these
  // presses writes a non-quiet patch, so the collection would hold the chat
  // again and file the other's next text as its material. «▶️ Davom etamiz»'s
  // own refusal, nothing written. «✖️ Bekor qilish» was answered above: it
  // ends the collection, which takes nothing from the other.
  if (CALC_STEP_REPEAT[step] === 'own' && !holdingIntake(chatId)) {
    const busy = otherCollectorLive(chatId);
    if (busy) {
      await ctx.reply(busy);
      return;
    }
  }

  if (step === 'cert_y' || step === 'cert_n') {
    // SET from the button, never flipped (durability-2): a press delivered
    // twice is the same answer twice — and shown where it was pressed
    // (P3, product-fit-20).
    await pressCertificate(ctx, chatId, step === 'cert_y');
    return;
  }

  if (step === 'skip') {
    await pressSkip(ctx, chatId, state);
    return;
  }

  if (step.startsWith('pick_')) {
    await pressPick(ctx, chatId, state, Number(step.slice('pick_'.length)));
    return;
  }


  if (step === 'more') {
    updateIntake(chatId, { stage: 'material' });
    // The live «Bo‘ldi» control until something is sent (§1.4): the first
    // material moves it below itself, as the prompt.
    notePrompt(
      chatId,
      await ctx.reply('Yana ma’lumot yuboring, tugagach «Bo‘ldi» ni bosing.', { reply_markup: doneKeyboard }),
    );
    return;
  }

  if (step === 'done' || step === 'reread') {
    await pressAnalyse(ctx, chatId, state);
    return;
  }

  // «👤 VED hisoblasin» (docs/FAYL-OQISH.md §1.2) is the AI door's first or
  // seeded collection's alone: under any other collection it was never drawn,
  // and an old message's press lands nothing.
  if (step === 'to_ved' && !aiDoorFirst(state)) {
    await ctx.reply('Bu tugma eskirgan.');
    return;
  }

  // save — only what the seller was SHOWN. An old «Tasdiqlash» pressed
  // after «➕ Yana ma'lumot», or while the analysis runs, used to land facts
  // that never included the newest material.
  if (state.analysing) {
    await ctx.reply('⏳ Tahlil davom etmoqda — natijani kuting.');
    return;
  }
  // A reading the seller was shown is the table ('review'); anything else
  // holds material nobody has read yet — unless nothing was sent after «➕
  // Yana ma’lumot» on a collection that carries rows of its own (fix review
  // W-11): there is nothing to read, and the table pressed is the one he saw.
  if (state.stage === 'material' && nothingNewToRead(state)) {
    state = updateIntake(chatId, { stage: 'review' }) ?? { ...state, stage: 'review' };
  }
  if (state.stage !== 'review') {
    await ctx.reply('Yangi ma’lumot hali o‘qilmagan — avval «Bo‘ldi» ni bosing.', { reply_markup: doneKeyboard });
    return;
  }
  // An add collection's save is already on its way (P4).
  if (state.saving) {
    await ctx.reply('⏳ Qo‘shimcha yozilmoqda — natijani kuting.');
    return;
  }
  if (state.amend) {
    // The restart question over an addition is over too (§2.4): its «🔄 Ha»
    // left live after the save would wipe whatever collection stands when it
    // is pressed — `c:go_*` asks nothing (door-spec-amend-save-keeps-restart-question).
    clearRestartAsked(chatId, state);
    await saveAmendment(ctx, chatId, state);
    return;
  }
  // After the cheap guards, so a press they refuse costs no database read: a
  // landing the sweep is resuming right now answers through the sweep's ✅.
  if (await landedAlreadyReply(ctx, chatId, state)) return;
  const staff = await staffForChat(chatId);
  if (!staff) {
    await ctx.reply('Ulanmagan.');
    return;
  }
  // What the press chose, written durably BEFORE the landing (docs/FAYL-OQISH.md
  // §1.3 a, door-aipass-home) — the sweep resumes a cut-off landing from this
  // state, with no press to ask. «👤» is the VED's; a «✅» over a reading that
  // is not whole is too: an old table drawn before the deploy, a redelivered
  // press. Only the AI door's first or seeded collection has the choice.
  if (aiDoorFirst(state)) {
    const landAs = step === 'to_ved' || !readingOf(state).whole ? 'ved' : 'ai';
    state = updateIntake(chatId, { landAs }) ?? { ...state, landAs };
    // In the ROW before the note can commit, not a debounce later
    // (door-spec-landas-not-durable): a process killed within the quiet
    // second after the note left the sweep a state with no choice, and it
    // re-derived the landing from the reading — a «👤» pressed on a table a
    // «🔄» had made whole landed as the AI door. As `saveAmendment` flushes
    // its `saving` mark.
    await flushIntakeWrites(chatId);
  }
  // The restart question over it is over: it is being saved (§2.4).
  clearRestartAsked(chatId, state);
  // A coded client's card is refused BEFORE it is minted when the queue
  // would refuse the job (`calcOpenRefusal`): the code travels back so the
  // person reads WHY, and nothing was written.
  let refused: string | null = null;
  const target = await landCollectedIntake(chatId, staff.id, staff.fullName).catch(
    (err: unknown) => {
      const code = (err as { code?: unknown } | null)?.code;
      if (typeof code === 'string' && code in QUEUE_REFUSAL) {
        refused = code;
        return null;
      }
      logger.error({ err }, 'calc intake landing failed');
      return null;
    },
  );
  if (!target) {
    if (refused) {
      // A job too big for the queue never fits; twenty open requests clear
      // when the VED answers, so that collection waits for the next press.
      if (refused === 'too_many_items' || refused === 'note_taken') endIntake(chatId);
      const cap = refused === 'too_many_open' ? await openCalcCapFor(staff.id).catch(() => null) : null;
      await ctx.reply(`⚠️ Saqlanmadi: ${queueRefusal(refused, cap)}`, { reply_markup: await replyKeyboardFor(chatId) });
      return;
    }
    // The card and its note are one commit and a retry finds them through the
    // note, so pressing again finishes the SAME card (judge conc-1) — the
    // press that was made, by name (door-closing-drawers).
    await ctx.reply(landingRetryWords(activeIntake(chatId) ?? state));
    return;
  }
  endIntake(chatId);
  // The AI VED hodimi picks the job up — off the poller (grammy's poller is
  // sequential and the same bot serves every customer, so awaiting a grouping
  // call plus a baza pick here would freeze every cabinet tap, #706) and OUT
  // OF THIS PROCESS. A `void` promise here lived in the container the owner
  // restarts on every deploy: a restart mid-pass left committed AI groups,
  // no bazas, no retry, no row saying a pass was owed, and a seller who was
  // promised an answer and got silence. pg-boss owns it now, exactly as the
  // customs parse in this same sub-round is owned; the answer comes back
  // through the notification drain rather than a `ctx` that is gone by then.
  // The link is the SENDER's — a card they can open, the calculation's own
  // screen for the VED, or no line at all (`landingLinkFor`): one literal for
  // everyone handed the VED a CRM card that bounces him.
  const link = await landingLinkFor(staff.id, target);
  // A section with no customs half is answered from the tariff table on its
  // own fast queue (judge concurrency-8): that reply can land ABOVE this
  // message, so the sentence says it comes separately — true in either order
  // — rather than «VED javob beradi» under a figure already in the chat.
  const { sectionParts } = await import('../../wms/calc/pricing');
  const tariffFollows = target.replyQueued === true && !sectionParts(state.section).customs;
  // The landed request's door says what the ✅ promises (docs/IKKI-ESHIK.md
  // §2.3, §3.5): the plain door the VED, the AI door its figure while the pass
  // has a model. Read off the ROW the landing wrote, as the sweep's resume
  // reads it (as-built review DOORS-2, DOORS-3): the collection's own door
  // was said even where the row — and so the pass — had none.
  const openCap = target.queued ? null : await openCalcCapFor(staff.id).catch(() => null);
  await ctx.reply(landingReplyText(target, { link, tariffFollows, door: target.door, aiAvailable: target.aiAvailable, openCap }), {
    // Re-derived, not named (round 100, 13A): naming staffKeyboard() here
    // took the cabinet buttons off a both-chat's phone.
    reply_markup: landedReplyMarkup(target) ?? (await replyKeyboardFor(chatId)),
  });
}

/**
 * «Hodim sifatida ulanish» — ONE door, asked by the inline «👨‍💼 Hodim» button
 * and by the /hodim command.
 *
 * Extracted so the two cannot drift: the intent that the contact handler reads
 * (`noteStaffEntry`, one-shot, ten minutes) and the sentence the person sees
 * are one thing in one place (#513). The keyboard it sends is a ONE-TIME
 * contact request, which replaces whatever was on the phone — every refusal in
 * the contact handler restores it.
 */
export async function askStaffPhone(
  ctx: { reply: (text: string, extra?: Record<string, unknown>) => Promise<{ date: number }> },
  chatId: bigint,
): Promise<void> {
  const asked = await ctx.reply('Hodim sifatida ulanish uchun telefon raqamingizni yuboring 👇', {
    reply_markup: phoneKeyboard('uz'),
  });
  // Armed AFTER the prompt, at its own date (Q5 a) — and durable, so a deploy
  // between «send your phone» and the contact no longer drops the intent.
  noteStaffEntry(chatId, asked.date);
}

/**
 * The two doors an unknown chat is offered (owner: «hodim yoki mijoz alohida
 * kirish»), in the language of the person who has not linked yet (round C) —
 * a Russian speaker used to be asked «Кто вы?» and then offered two Uzbek
 * buttons. Only the WORDS follow the language; the callback data is the
 * router and stays.
 */
export function entryKeyboard(locale?: string | null) {
  const t = clientLabels(locale);
  return {
    inline_keyboard: [
      [
        { text: t.entryStaff, callback_data: 'e:s' },
        { text: t.entryClient, callback_data: 'e:c' },
      ],
    ],
  };
}

// ---------------------------------------------------------------------------
// Zametkalar — the library the office re-sends from (owner, 2026-09-05:
// «har doim ishlatadgan rasim file text locationlarni tanlaganda bot qayta
// jonatb berishi kerak»).
//
// Everything DECIDED lives elsewhere: what a note is visible to whom is
// `notes/service.ts`, what one tap sends is the pure `notes/plan.ts`, and the
// delivery is `note-send.ts`. What is here is the conversation.
// ---------------------------------------------------------------------------

/** How many notes fit on one page of buttons before the message is a scroll. */
const NOTES_PER_PAGE = 12;

type NoteReplyCtx = {
  reply: (text: string, extra?: Record<string, unknown>) => Promise<unknown>;
};

/**
 * «💬 Javob yozish» / «❓ Sotuvchidan so‘rash» pressed (0127). The button
 * carries no id: the press resolves its OWN pressed message through the reply
 * door — the same resolver a swipe-reply uses — and only then arms the one
 * text wait. Every path answers the callback (an unanswered press spins for
 * fifteen seconds with no error anywhere, #939).
 *
 * Refused while ANY collector is live: a collector sits above the one-text
 * wait in the ladder and would eat the next text, leaving the armed wait to
 * catch a LATER unrelated text (a «GS777») as a reply. No ForceReply — whether
 * it hides the persistent staff keyboard on a phone is unverified, and
 * «💬 Savol» already works with a plain wait.
 */
async function handleThreadReplyPress(
  ctx: {
    answerCallbackQuery: (opts?: { text?: string }) => Promise<unknown>;
    reply: (text: string, extra?: Record<string, unknown>) => Promise<{ message_id: number; date: number }>;
    callbackQuery: { message?: { message_id: number } };
  },
  chatId: bigint,
): Promise<void> {
  const staff = await staffForChat(chatId);
  if (!staff) {
    await answerPress(ctx, 'Ulanmagan');
    return;
  }
  if (holdingIntake(chatId)) {
    await answerPress(ctx, BUSY_INTAKE);
    await ctx.reply(BUSY_INTAKE);
    return;
  }
  if (activeCapture(chatId)) {
    await answerPress(ctx, 'Avval zametkani saqlang');
    await refuseWhileCapturing(ctx, chatId);
    return;
  }
  if (activeDraft(chatId)) {
    await answerPress(ctx, BUSY_DRAFT);
    await ctx.reply(BUSY_DRAFT);
    return;
  }
  const messageId = ctx.callbackQuery.message?.message_id;
  const verdict = messageId
    ? await replyVerdictFor(chatId, messageId, staff.id).catch((err: unknown) => {
        logger.warn({ err }, '[thread] press verdict failed');
        return null;
      })
    : null;
  const refused = verdict ? verdictSentence(verdict) : REPLY_SENTENCES.not_replyable;
  if (refused || !messageId) {
    const text = refused ?? REPLY_SENTENCES.not_replyable;
    await answerPress(ctx, text);
    await ctx.reply(text);
    return;
  }
  await answerPress(ctx);
  // Armed AFTER the prompt, at its own date (Q5 a).
  const asked = await ctx.reply(REPLY_SENTENCES.pressPrompt);
  noteReplyPending(chatId, messageId, { armedAt: asked.date });
}

function notesKeyboard(
  rows: { id: string; title: string; shared: boolean }[],
  page: number,
  pages: number,
) {
  const keyboard = rows.map((row) => [
    {
      // 🏢 in front of the company's, because a seller may have written their
      // own note with the same name — the two scopes are policed separately
      // on purpose, and this is what tells them apart at a glance.
      text: buttonLabel(`${row.shared ? '🏢 ' : ''}${row.title}`, 'Zametka'),
      callback_data: `n:${row.id}`,
    },
  ]);
  const nav: { text: string; callback_data: string }[] = [];
  if (page > 1) nav.push({ text: '⬅️', callback_data: `n:p${page - 1}` });
  if (page < pages) nav.push({ text: '➡️', callback_data: `n:p${page + 1}` });
  if (nav.length) keyboard.push(nav);
  keyboard.push([{ text: '➕ Yangi zametka', callback_data: 'n:new' }]);
  return { inline_keyboard: keyboard };
}

async function notesPage(staffId: string, page: number) {
  const { listNotes } = await import('../notes/service');
  const all = await listNotes(staffId);
  const pages = Math.max(1, Math.ceil(all.length / NOTES_PER_PAGE));
  const safe = Math.min(Math.max(1, page), pages);
  return {
    all,
    pages,
    page: safe,
    rows: all.slice((safe - 1) * NOTES_PER_PAGE, safe * NOTES_PER_PAGE),
  };
}

async function showNotesList(
  ctx: NoteReplyCtx,
  chatId: bigint,
  staffId: string,
  page: number,
): Promise<void> {
  void chatId;
  const { all, rows, pages, page: safe } = await notesPage(staffId, page);
  if (all.length === 0) {
    await ctx.reply(
      '📌 Hozircha zametka yo‘q.\n«➕ Yangi zametka» ni bosing yoki saytdagi «Zametkalar» bo‘limida qo‘shing.',
      { reply_markup: { inline_keyboard: [[{ text: '➕ Yangi zametka', callback_data: 'n:new' }]] } },
    );
    return;
  }
  const header =
    pages > 1
      ? `📌 Zametkalar (${safe}/${pages}) — bosing, bot qayta yuboradi:`
      : '📌 Zametkalar — bosing, bot qayta yuboradi:';
  await ctx.reply(header, { reply_markup: notesKeyboard(rows, safe, pages) });
}

/**
 * Every `n:` press answers, on every path.
 *
 * An inline keyboard is permanent chat history: a button tapped a week later
 * can name a note that has been deleted or has moved out of this person's
 * sight, and «nothing happens» is the silence rounds 89 and 97 were spent
 * removing.
 */
async function handleNoteCallback(
  ctx: {
    answerCallbackQuery: (arg?: { text?: string }) => Promise<unknown>;
    reply: (text: string, extra?: Record<string, unknown>) => Promise<unknown>;
    api: import('grammy').Api;
  },
  chatId: bigint,
  step: NoteStep,
  noteId?: string,
  page?: number,
): Promise<void> {
  const staff = await staffForChat(chatId);
  if (!staff) {
    await answerPress(ctx, 'Ulanmagan');
    return;
  }

  if (step === 'page') {
    await answerPress(ctx);
    await showNotesList(ctx, chatId, staff.id, page ?? 1);
    return;
  }

  if (step === 'new') {
    await answerPress(ctx);
    if (holdingIntake(chatId)) {
      await ctx.reply(
        'Hozir hisoblatish davom etyapti. Avval uni tugating yoki bekor qiling.',
      );
      return;
    }
    if (activeCapture(chatId)) {
      await ctx.reply('Yangi zametka allaqachon yozilyapti — nomini yuboring.');
      return;
    }
    if (draftLive(chatId)) {
      await ctx.reply(`Hozir topshiriq yozilyapti. ${BUSY_DRAFT}`);
      return;
    }
    const { v4: uuidv4 } = await import('uuid');
    // A capture opening ends the chat's burst (docs/IKKI-ESHIK.md §4.1) — and
    // a prixod's file collection (docs/PRIXOD-XABARI.md §C.5).
    endBurst(chatId);
    closeReceiptFiles(chatId);
    startCapture(chatId, uuidv4());
    await ctx.reply('Zametkaga nom bering (masalan: «Xitoy sklad manzili»):');
    return;
  }

  if (step === 'cancel') {
    await answerPress(ctx);
    endCapture(chatId);
    await ctx.reply('Bekor qilindi.');
    return;
  }

  if (step === 'share') {
    await answerPress(ctx);
    const capture = activeCapture(chatId);
    if (!capture) {
      await ctx.reply('Yozilayotgan zametka yo‘q.');
      return;
    }
    const actor = await botActorFor(chatId);
    if (!actor || !canShareFromBot(actor.permissions)) {
      await ctx.reply('Umumiy zametka qo‘shish huquqi sizda yo‘q.');
      return;
    }
    const updated = updateCapture(chatId, { shared: !capture.shared });
    await ctx.reply(
      updated?.shared ? '🏢 Hammaga ko‘rinadi.' : '👤 Faqat sizda ko‘rinadi.',
      { reply_markup: captureKeyboard(updated ?? capture) },
    );
    return;
  }

  if (step === 'save') {
    await answerPress(ctx);
    await saveCapturedNote(ctx, chatId, staff.id);
    return;
  }

  // send
  if (!noteId) {
    await answerPress(ctx);
    return;
  }
  // Answered BEFORE anything slow: the callback's own progress bar is what the
  // person is looking at, and it costs no message in the chat — so it leaves
  // no second artefact beside the note they are about to forward.
  await answerPress(ctx, '📤 Yuborilmoqda…', { say: false });
  void deliverNote(ctx, chatId, noteId, staff.id);
}

async function deliverNote(
  ctx: { reply: (text: string, extra?: Record<string, unknown>) => Promise<unknown>; api: import('grammy').Api },
  chatId: bigint,
  noteId: string,
  staffId: string,
): Promise<void> {
  // NOT awaited by the caller, and that is the whole point: grammy's poller is
  // sequential, so several megabytes of upload inside the handler would hold
  // every customer's cabinet tap with it (#706).
  try {
    const outcome = await sendNote(ctx.api, chatId, noteId, staffId);
    if (outcome.status === 'not_found') {
      await ctx.reply('Bu zametka o‘chirilgan yoki sizga ochiq emas.').catch(() => {});
      return;
    }
    if (outcome.status === 'empty') {
      await ctx.reply('Bu zametkada yuboriladigan narsa yo‘q.').catch(() => {});
      return;
    }
    if (outcome.status === 'busy') {
      await ctx.reply('Yuborilmoqda — biroz kuting.').catch(() => {});
      return;
    }
    if (outcome.status === 'partial') {
      // Telegram has no transaction: what already arrived stays in the chat.
      // So the sentence NAMES the split, or a person forwards half a note
      // believing the apology meant nothing was sent.
      await ctx
        .reply(
          `⚠️ ${outcome.sent} ta qism yuborildi, ${outcome.failed} tasi yuborilmadi. Zametkani qaytadan bosing.`,
        )
        .catch(() => {});
      return;
    }
    if (outcome.messages > 1) {
      await ctx
        .reply(`⬆️ ${outcome.messages} ta xabar — hammasini belgilab, mijozga yuboring.`)
        .catch(() => {});
    }
  } catch (err) {
    logger.error({ err, noteId }, 'note send failed');
    await ctx.reply('Yuborib bo‘lmadi. Qaytadan urinib ko‘ring.').catch(() => {});
  }
}

async function captureText(
  ctx: NoteReplyCtx,
  chatId: bigint,
  state: CaptureState,
  text: string,
): Promise<void> {
  if (state.stage === 'title') {
    const title = text.trim().slice(0, 64);
    if (title === '') {
      await ctx.reply('Nom bo‘sh bo‘lmasin. Zametkaga nom bering:');
      return;
    }
    // Checked NOW, not after the photos are already in the object store: the
    // name is asked first and the row is written last, so a taken name would
    // otherwise surface as a refusal on «Saqlash» with the bytes already up.
    const { listNotes } = await import('../notes/service');
    const staff = await staffForChat(chatId);
    if (staff) {
      const taken = (await listNotes(staff.id)).some(
        (row) => row.title.trim().toLowerCase() === title.toLowerCase(),
      );
      if (taken) {
        await ctx.reply('Bu nom band. Boshqa nom bering:');
        return;
      }
    }
    const updated = updateCapture(chatId, { title, stage: 'parts' });
    await ctx.reply(
      `«${title}».\nEndi yuboring: matn, rasm yoki fayl.\n` +
        'Manzil varaqasini FAYL (📎) qilib yuborsangiz yozuvlari aniq qoladi — rasm qilib yuborilsa Telegram siqadi.\n' +
        'Tugagach «✅ Saqlash» ni bosing.',
      { reply_markup: captureKeyboard(updated ?? state) },
    );
    return;
  }
  const updated = updateCapture(chatId, { body: [...state.body, text.trim()], stage: 'parts' });
  await ctx.reply('Qabul qilindi.', { reply_markup: captureKeyboard(updated ?? state) });
}

async function capturePart(
  ctx: Parameters<typeof saveBotFile>[0] & NoteReplyCtx,
  chatId: bigint,
  state: CaptureState,
  uploadedBy: string,
): Promise<void> {
  if (state.stage === 'title') {
    await ctx.reply('Avval nom bering.');
    return;
  }
  const { MAX_NOTE_PARTS, NOTE_ENTITY_TYPE } = await import('../notes/service');
  if (state.fileCount >= MAX_NOTE_PARTS) {
    await ctx.reply(`Bitta zametkaga eng ko‘pi ${MAX_NOTE_PARTS} ta fayl sig‘adi.`);
    return;
  }
  const saved = await saveBotFile(ctx, {
    entityType: NOTE_ENTITY_TYPE,
    entityId: state.noteId,
    uploadedBy,
    namePrefix: 'zametka',
  }).catch((err: unknown) => {
    logger.warn({ err }, 'note capture file save failed');
    return null;
  });
  // The zametka door keeps its own words for every refusal (docs/FAYL-OQISH.md §3.4).
  if (!saved || isFileRefusal(saved)) {
    await ctx.reply('Faylni saqlab bo‘lmadi. Qaytadan yuboring.');
    return;
  }
  const updated = updateCapture(chatId, { fileCount: state.fileCount + 1 });
  await ctx.reply(`Qabul qilindi (${updated?.fileCount ?? state.fileCount + 1} ta fayl).`, {
    reply_markup: captureKeyboard(updated ?? state),
  });
}

async function saveCapturedNote(
  ctx: NoteReplyCtx,
  chatId: bigint,
  staffId: string,
): Promise<void> {
  const state = activeCapture(chatId);
  if (!state) {
    await ctx.reply('Yozilayotgan zametka yo‘q.');
    return;
  }
  if (state.stage === 'title') {
    await ctx.reply('Avval nom bering.');
    return;
  }
  if (captureIsEmpty(state)) {
    await ctx.reply('Zametka bo‘sh. Matn, rasm yoki fayl yuboring.');
    return;
  }
  const { NoteError, saveNote } = await import('../notes/service');
  const actor = await botActorFor(chatId);
  try {
    await saveNote(
      {
        id: state.noteId,
        title: state.title,
        body: state.body.join('\n\n'),
        shared: state.shared,
      },
      {
        actorId: staffId,
        canShare: Boolean(actor && canShareFromBot(actor.permissions)),
      },
    );
  } catch (err) {
    const word = err instanceof NoteError ? noteRefusals[err.code] : null;
    await ctx.reply(word ?? 'Saqlab bo‘lmadi. Qaytadan urinib ko‘ring.');
    if (!(err instanceof NoteError)) logger.error({ err }, 'note save from bot failed');
    return;
  }
  endCapture(chatId);
  await ctx.reply(
    `✅ «${state.title}» saqlandi.${state.shared ? ' Hamma xodim ko‘radi.' : ''}\n` +
      '📌 Zametkalar ro‘yxatidan bosib yuborishingiz mumkin.',
  );
}

/** Literal map: a refusal must be a sentence, never a code (#163's discipline). */
const noteRefusals: Record<string, string> = {
  unauthenticated: 'Ulanmagan.',
  validation: 'Ma’lumot to‘g‘ri emas.',
  forbidden: 'Bunga huquqingiz yo‘q.',
  not_found: 'Zametka topilmadi.',
  note_empty: 'Zametka bo‘sh — matn yoki fayl kerak.',
  title_taken: 'Bu nom band.',
  too_many_parts: 'Fayllar soni chegaradan oshdi.',
};

function canShareFromBot(permissions: Set<string>): boolean {
  // The same code the screen asks, reached without importing the whole
  // service into the union of every bot type.
  return permissions.has('admin.settings.manage');
}

/**
 * A typed note name, answered for free.
 *
 * One hit sends it — the exact path the button takes. Several offer buttons.
 * None leaves the caller's own behaviour untouched, so the model still gets
 * everything this cannot answer.
 */
async function answerFromNotes(
  ctx: {
    reply: (text: string, extra?: Record<string, unknown>) => Promise<unknown>;
    api: import('grammy').Api;
  },
  chatId: bigint,
  staffId: string,
  text: string,
): Promise<boolean> {
  const { notesByTitle } = await import('../notes/service');
  const hits = await notesByTitle(staffId, text).catch(() => []);
  if (hits.length === 0) return false;
  if (hits.length === 1) {
    await ctx.reply(`📌 ${hits[0]!.title}`);
    void deliverNote(ctx, chatId, hits[0]!.id, staffId);
    return true;
  }
  await ctx.reply('📌 Shu nomdagi zametkalar:', {
    reply_markup: notesKeyboard(
      hits.map((h) => ({ id: h.id, title: h.title, shared: h.shared })),
      1,
      1,
    ),
  });
  return true;
}
