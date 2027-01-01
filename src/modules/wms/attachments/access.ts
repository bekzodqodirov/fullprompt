import { eq, inArray } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import {
  callLogs,
  batches,
  boxes,
  crates,
  calcRequests,
  crmActivities,
  customFieldValues,
  handovers,
  partnerTransactions,
  pickups,
  pickupStops,
  receiptLots,
  receipts,
  staffNotes,
  tasks,
  tgMessages,
  agentOutbox,
  tgOutbox,
} from '../../platform/db/schema';
import { canActOnTask } from '../../platform/tasks/service';
import { resolveEntity } from '../../platform/entities/service';
import { inScope, type ScopedActor } from '../../platform/rbac/scope';
import { cargoNearActor } from '../inventory/near';
import { handoverActRefusal } from '../issue/act-door';
import { seesAllTg } from '../crm/conversations';
import { calcCardExists, isCalcCardClient } from '../calc/card-door';
import { mayOpenBatchLenta, mayOpenBatchVed } from '../batches/card-door';
import { mayReadClaims } from '../finance/claims-door';
import { claimClientOf } from '../finance/payment-claims';
import { ownsLedger, seesAllMoney } from '../finance/scope';
import { mayReadPickup } from '../pickups/service';
import { prixodsOnInvoice } from '../receipts/client-invoice-refs';
import { mayOpenPickupLenta } from '../pickups/lenta-door';
import { isStaffPartner, maySeeStaffMoney } from '../partners/staff';

/**
 * Per-record read authorization for GET /api/attachments/[id].
 *
 * The route authenticated but never authorized: any staff session could fetch
 * ANY attachment by uuid — including Telegram chat photos and CRM note files,
 * both private client conversations. Each branch here mirrors the gate of the
 * screen that renders that panel, so the decision never takes away a file the
 * UI legitimately shows. The uploader always reads their own file, matching
 * the existing delete rule (files/service.ts).
 *
 * Lives in wms, not platform/files: it queries receipts, crates, handovers,
 * crm_activities and tg_messages, and platform must never import wms.
 */
export type AttachmentAccessDecision = {
  allow: boolean;
  rule: string;
  /**
   * When set on a deny, the route refuses the bytes instead of only logging.
   * Since round 30 (owner's go-ahead, 2026-07-30) EVERY coded deny enforces —
   * the wrapper below stamps it — with ONE exception: `unmapped`, the legacy
   * free-form entity types from before the upload allowlist. Those are old
   * real files whose branch simply is not written, not private chats, and
   * 404ing them would break history for no security gain; the warn line
   * stays their inventory (#369).
   */
  enforce?: boolean;
};

type ReadActor = ScopedActor & {
  id: string;
  permissions: Set<string>;
  /** Present when the route passes a full Actor; absent in older callers. */
  roles?: readonly string[];
};

/** The owner's supervision view — THE shared rule (`seesAllTg`): super_admin,
 * admin, and VED-grant holders since round 33. A photo URL must widen exactly
 * as far as the screens do, and no further. */
const seesAllTgChats = (actor: ReadActor) => seesAllTg(actor);

type AttachmentRow = { id: string; entityType: string; entityId: string; uploadedBy: string };

export async function decideAttachmentRead(
  actor: ReadActor,
  attachment: AttachmentRow,
): Promise<AttachmentAccessDecision> {
  const decision = await decide(actor, attachment);
  // The round-13 log-only period ended in round 30: months of [attachment-
  // authz] lines and the whole e2e suite exercising the serve path stand
  // behind every coded branch, so a deny is now a refusal, not a diary entry.
  if (!decision.allow && decision.rule !== 'unmapped') {
    return { ...decision, enforce: true };
  }
  return decision;
}

async function decide(
  actor: ReadActor,
  attachment: AttachmentRow,
): Promise<AttachmentAccessDecision> {
  if (attachment.uploadedBy === actor.id) return { allow: true, rule: 'uploader' };
  const has = (...codes: string[]) => codes.some((code) => actor.permissions.has(code));

  switch (attachment.entityType) {
    // Receipt cards add NO permission beyond login (receipts/[id]/page.tsx) —
    // ved_manager reads lot photos through the TNVED editor and the stock
    // screen — so the only line here is the warehouse scope.
    // The client's own invoice hangs on the PRIXOD too (0155): whoever reads the
    // cargo reads it — both ends of the truck it rides included.
    // …and one invoice covers several prixods (0172): it is read by whoever
    // reads any prixod tied to it, wherever the one holding the file stands.
    // …and so does a file the client sent as his invoice, before anybody has taken it (0183).
    case 'client_invoice':
    case 'client_invoice_offer':
    case 'receipt': {
      const tied = attachment.entityType === 'client_invoice' ? await prixodsOnInvoice(attachment.entityId) : [];
      const covered = [attachment.entityId, ...tied];
      const rows = await db
        .select({ id: receipts.id, warehouseId: receipts.warehouseId })
        .from(receipts)
        .where(inArray(receipts.id, covered));
      if (!rows.some((row) => row.id === attachment.entityId)) return { allow: false, rule: 'orphan' };
      if (rows.some((row) => inScope(actor, row.warehouseId))) return { allow: true, rule: 'receipt-in-scope' };
      // …or the cargo itself is here now. See `cargoNearActor`.
      const near = await cargoNearActor(
        actor,
        inArray(
          boxes.lotId,
          db
            .select({ id: receiptLots.id })
            .from(receiptLots)
            .where(inArray(receiptLots.receiptId, covered)),
        ),
      );
      return near
        ? { allow: true, rule: 'cargo-here' }
        : { allow: false, rule: 'out-of-scope' };
    }
    // A tarkib good's picture (0175) is the lot's cargo, read by whoever reads the lot's photos.
    case 'lot_good':
    case 'receipt_lot': {
      const [row] = await db
        .select({ warehouseId: receipts.warehouseId })
        .from(receiptLots)
        .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
        .where(eq(receiptLots.id, attachment.entityId));
      if (!row) return { allow: false, rule: 'orphan' };
      if (inScope(actor, row.warehouseId)) return { allow: true, rule: 'receipt-in-scope' };
      const near = await cargoNearActor(actor, eq(boxes.lotId, attachment.entityId));
      return near
        ? { allow: true, rule: 'cargo-here' }
        : { allow: false, rule: 'out-of-scope' };
    }
    case 'crate': {
      const row = await db.query.crates.findFirst({
        where: eq(crates.id, attachment.entityId),
        columns: { warehouseId: true },
      });
      if (!row) return { allow: false, rule: 'orphan' };
      if (!has('crates.manage')) return { allow: false, rule: 'crate-no-permission' };
      return inScope(actor, row.warehouseId)
        ? { allow: true, rule: 'crate-in-scope' }
        : { allow: false, rule: 'out-of-scope' };
    }
    case 'handover': {
      const row = await db.query.handovers.findFirst({
        where: eq(handovers.id, attachment.entityId),
        columns: { warehouseId: true },
      });
      if (!row) return { allow: false, rule: 'orphan' };
      // The act's own door (`issue/act-door.ts`) — the act and
      // the files hanging off it must not disagree about who may read them.
      const refusal = handoverActRefusal(actor, row.warehouseId);
      if (refusal === 'no-permission') return { allow: false, rule: 'handover-no-permission' };
      return refusal === null
        ? { allow: true, rule: 'handover-in-scope' }
        : { allow: false, rule: 'out-of-scope' };
    }
    // Lenta note files. The deal card is deliberately open to ved.docs
    // (#299-301), so a note on a deal admits the customs manager too.
    //
    // A note on a LEAD does not — a seller's prospect correspondence is not
    // the customs manager's business. The one exception is the note a
    // calculation request POINTS AT: the seller deliberately handed those
    // materials to the VED queue, and «everything the seller submitted is
    // shown to the VED as-is» is the owner's own line (docs/VED.md, law 11).
    // Without this the whole bot half of the queue would 404 on its files,
    // because a stranger's request lands on a lead by construction.
    case 'crm_activity': {
      const row = await db.query.crmActivities.findFirst({
        where: eq(crmActivities.id, attachment.entityId),
        columns: { entityType: true, entityId: true },
      });
      if (!row) return { allow: false, rule: 'orphan' };
      // E10 a — prixod and truck threads are TEXT (0129): a file pre-bound to
      // one of their notes would open for every seller below and stay shut for
      // the warehouse operator who wrote it. Refused (enforced, a coded deny)
      // until the photo round asks `mayReadThread` here; the uploader rule
      // above still opens a person's own upload.
      if (row.entityType === 'receipt' || row.entityType === 'batch') {
        return { allow: false, rule: 'cargo-thread-no-files' };
      }
      if (row.entityType === 'deal') {
        return has('crm.leads', 'clients.manage', 'ved.docs')
          ? { allow: true, rule: 'crm-activity' }
          : { allow: false, rule: 'crm-no-permission' };
      }
      if (has('crm.leads', 'clients.manage')) {
        return { allow: true, rule: 'crm-activity' };
      }
      if (has('ved.docs')) {
        const submitted = await db.query.calcRequests.findFirst({
          where: eq(calcRequests.noteId, attachment.entityId),
          columns: { id: true },
        });
        if (submitted) return { allow: true, rule: 'crm-activity-calc' };
        // The lenta of a calc card (docs/VED-TARIX.md §10, «Lenta files»):
        // the seller's photos on a note open for the VED reading that note —
        // a lead carrying a calculation (the card door itself), or the stored
        // client of one, whose notes the two calc lentas draw.
        if (
          (row.entityType === 'lead' &&
            (await calcCardExists({ entityType: 'lead', entityId: row.entityId }))) ||
          (row.entityType === 'client' && (await isCalcCardClient(row.entityId)))
        ) {
          return { allow: true, rule: 'crm-activity-calc-card' };
        }
      }
      return { allow: false, rule: 'crm-no-permission' };
    }
    // A call recording — the Telegram thread's rule, for the same reason: a
    // call is its taker's record, and an audio URL must not out-read the
    // panel it came from. Enforced from birth (this type never had a
    // log-only era to inherit).
    case 'call_log': {
      const row = await db.query.callLogs.findFirst({
        where: eq(callLogs.attachmentId, attachment.id),
        columns: { userId: true },
      });
      if (!row) return { allow: false, rule: 'orphan', enforce: true };
      return row.userId === actor.id || seesAllTgChats(actor)
        ? { allow: true, rule: 'call-own' }
        : { allow: false, rule: 'call-not-own', enforce: true };
    }
    // A photo QUEUED to go out — the audience is the account it leaves from.
    // A pre-bound upload not yet queued has no row and falls to the uploader
    // rule above; once sent, the sender re-binds it to 'tg_message'.
    case 'tg_outbox': {
      const row = await db.query.tgOutbox.findFirst({
        where: eq(tgOutbox.id, attachment.entityId),
        columns: { managerUserId: true, queuedBy: true },
      });
      if (!row) return { allow: false, rule: 'orphan', enforce: true };
      // The supervision view holds neither CRM grant (a vedchi's whole point
      // is reading the calc chat without owning the funnel) — it passes here
      // and is checked as the account line below, same as the screens.
      if (!has('crm.leads', 'clients.manage') && !seesAllTgChats(actor))
        return { allow: false, rule: 'tg-no-permission', enforce: true };
      return row.managerUserId === actor.id || row.queuedBy === actor.id || seesAllTgChats(actor)
        ? { allow: true, rule: 'tg-own-outbox' }
        : { allow: false, rule: 'tg-not-own-account', enforce: true };
    }
    // The offer PDF the AI sends (stage 4, P3): the same line as a person's queued file — the account it goes from.
    case 'agent_outbox': {
      const row = await db.query.agentOutbox.findFirst({
        where: eq(agentOutbox.id, attachment.entityId),
        columns: { managerUserId: true },
      });
      if (!row) return { allow: false, rule: 'orphan', enforce: true };
      if (!has('crm.leads', 'clients.manage') && !seesAllTgChats(actor))
        return { allow: false, rule: 'tg-no-permission', enforce: true };
      return row.managerUserId === actor.id || seesAllTgChats(actor)
        ? { allow: true, rule: 'tg-own-outbox' }
        : { allow: false, rule: 'tg-not-own-account', enforce: true };
    }
    // Telegram chat photos — the thread's own rule (owner, 2026-07-29): a
    // conversation lives on ONE manager's personal account, and only that
    // manager reads it. Permission alone stopped being enough the day the
    // screens were scoped — a photo URL must not out-read the screen it came
    // from. These two branches ENFORCE (the rest of the file stays log-only
    // until the owner flips it, #369).
    case 'tg_message': {
      const row = await db.query.tgMessages.findFirst({
        where: eq(tgMessages.id, attachment.entityId),
        columns: { managerUserId: true },
      });
      if (!row) return { allow: false, rule: 'orphan', enforce: true };
      // A cheque a customer sent with «to'ladim» (stage 6 P4): the accountant reads it where he settles it, and nothing
      // else of the chat.
      if (mayReadClaims(actor)) {
        const claimed = await claimClientOf(attachment.id);
        if (claimed && ownsLedger(actor, claimed)) return { allow: true, rule: 'tg-payment-claim' };
      }
      if (!has('crm.leads', 'clients.manage') && !seesAllTgChats(actor))
        return { allow: false, rule: 'tg-no-permission', enforce: true };
      return row.managerUserId === actor.id || seesAllTgChats(actor)
        ? { allow: true, rule: 'tg-own-thread' }
        : { allow: false, rule: 'tg-not-own-account', enforce: true };
    }
    // A letter's file (0179): whoever answers the AI's mail.
    case 'mail_message': {
      const { mayReadMail } = await import('../agent-mail/config');
      return (await mayReadMail({ id: actor.id, roles: actor.roles ?? [] })) ? { allow: true, rule: 'mail' } : { allow: false, rule: 'mail-no-permission', enforce: true };
    }
    // entity_id is a file-GROUP uuid stored in custom_field_values.value_ref
    // (#180); the record it hangs on decides who may read it. A group with no
    // value row yet is a pre-save upload — only its uploader has any claim.
    case 'custom_field': {
      const [row] = await db
        .select({ entityType: customFieldValues.entityType })
        .from(customFieldValues)
        .where(eq(customFieldValues.valueRef, attachment.entityId))
        .limit(1);
      if (!row) return { allow: false, rule: 'custom_field-unbound' };
      const spec = await resolveEntity(row.entityType);
      if (!spec) return { allow: false, rule: 'custom_field-unknown-entity' };
      // The READ list (17a split it from the write list on a deal: the VED
      // reads the card's files and may not fill in its fields). An owner-born
      // object with an "everyone" list reads for everyone too — the file is
      // part of a record any staff may edit.
      return spec.readPermissions.length === 0 || has(...spec.readPermissions)
        ? { allow: true, rule: 'custom-field' }
        : { allow: false, rule: 'custom_field-no-permission' };
    }
    // The papers that ride with a truck: the warehouse fence, and the door of
    // a tab that LISTS them — «Lenta» or «Bojxona» (docs/PARTIYA-LENTA.md).
    // The card itself is open to sellers since 0150, and his 1.1 a keeps the
    // truck's files to the office and the truck's own two warehouses.
    case 'batch': {
      const row = await db.query.batches.findFirst({
        where: eq(batches.id, attachment.entityId),
        columns: { originWarehouseId: true, destWarehouseId: true },
      });
      if (!row) return { allow: false, rule: 'orphan' };
      // Both ends, like the bot lookup (#411): a truck between two countries
      // belongs to nobody's floor and both ends legitimately care.
      if (!inScope(actor, row.originWarehouseId) && !inScope(actor, row.destWarehouseId)) {
        return { allow: false, rule: 'batch-out-of-scope' };
      }
      return mayOpenBatchLenta(actor) || mayOpenBatchVed(actor.permissions)
        ? { allow: true, rule: 'batch-scope' }
        : { allow: false, rule: 'batch-no-permission' };
    }
    // The proof behind a three-cornered settlement: a bank receipt naming a
    // client and a sum. Money eyes only — and an entry not yet saved has no
    // row, so only its uploader (matched above) has any claim on it.
    //
    // The predicate is the MANAGEMENT one, not `finance.view`: round 91 made
    // that grant a seller's own-book view, and a partner receipt belongs to
    // no seller's book. It must match the screen it backs (round 91's own
    // lesson: a scoped screen beside an open file is not scoping) — the
    // partner pages ask `seesAllMoney` too.
    //
    // A STAFF account's file (0101) asks the staff card's own narrower door,
    // `finance.expenses` (owner M3a) — the VED and the logist pass
    // `seesAllMoney` and must not read a colleague's payroll paper by uuid.
    case 'partner_transaction': {
      if (!seesAllMoney(actor)) return { allow: false, rule: 'partner-tx-no-permission' };
      const [row] = await db
        .select({ partnerId: partnerTransactions.partnerId })
        .from(partnerTransactions)
        .where(eq(partnerTransactions.id, attachment.entityId))
        .limit(1);
      if (row && !maySeeStaffMoney(actor.permissions) && (await isStaffPartner(row.partnerId))) {
        return { allow: false, rule: 'partner-tx-staff' };
      }
      return { allow: true, rule: 'partner-tx-finance' };
    }
    // The chek behind a rasxod xabari (round 107). The screen it backs is
    // /accounting/expenses, gated `finance.expenses` alone — NOT
    // finance.manage, which the customs manager holds without being able to
    // open that screen (the round-91 rule about matching the door). The
    // uploader's own claim is the global rule above; a not-yet-saved request
    // has no row, so only its uploader can see the photo until it lands.
    case 'expense_request': {
      return actor.permissions.has('finance.expenses')
        ? { allow: true, rule: 'expense-request-finance' }
        : { allow: false, rule: 'expense-request-no-permission' };
    }
    // A part of a zametka. The rule is the note's own visibility, restated
    // here because a photo URL must widen exactly as far as the screen does
    // and no further: the COMPANY's notes are offered to every staff member
    // and forwarded to customers all day, a PERSONAL one is its author's
    // alone. A not-yet-saved note has no row and only its uploader sees the
    // file, which is the pre-binding window and the global rule above.
    //
    // Without this branch the type falls to `unmapped` — the ONE deny the
    // wrapper does not stamp `enforce` (#369) — so the route would log
    // «WOULD DENY» and SERVE the bytes to anyone with a login. Measured
    // behaviour, not a worry.
    case 'staff_note': {
      const note = await db.query.staffNotes.findFirst({
        where: eq(staffNotes.id, attachment.entityId),
      });
      if (!note) return { allow: false, rule: 'staff-note-unsaved' };
      if (note.userId === null) return { allow: true, rule: 'staff-note-company' };
      return note.userId === actor.id
        ? { allow: true, rule: 'staff-note-own' }
        : { allow: false, rule: 'staff-note-not-yours' };
    }
    // A trip's own papers, listed in its «Lenta» alone (0158): that tab's door.
    case 'pickup': {
      const [row] = await db.select({ dest: pickups.destWarehouseId }).from(pickups).where(eq(pickups.id, attachment.entityId));
      if (!row) return { allow: false, rule: 'orphan' };
      return mayOpenPickupLenta(actor, row.dest)
        ? { allow: true, rule: 'pickup-lenta' }
        : { allow: false, rule: 'pickup-lenta-no-door' };
    }
    // The stamp at a factory (0100) — the driver's photo of the signed
    // loading paper. It asks the TRIP's own door: whoever may open the
    // pickup card, and a receiver standing at the truck's destination.
    case 'pickup_stop': {
      const [row] = await db
        .select({ dest: pickups.destWarehouseId })
        .from(pickupStops)
        .innerJoin(pickups, eq(pickupStops.pickupId, pickups.id))
        .where(eq(pickupStops.id, attachment.entityId));
      if (!row) return { allow: false, rule: 'orphan' };
      return mayReadPickup(actor, row.dest)
        ? { allow: true, rule: 'pickup-door' }
        : { allow: false, rule: 'pickup-no-door' };
    }
    // A task's file — what the staff bot was given the task WITH (the
    // topshiriq round, his 3a): a voice note, a photo, a forwarded document.
    // Read by the people the task is between and by whoever may act on
    // colleagues' tasks (`canActOnTask`, the /kalendar audience). That
    // audience includes the viewer, the accountant, every VED and the logist,
    // so forwarded CUSTOMER media in a task reaches people the chat screens
    // keep out — stated to him, not narrowed (review access-money-13).
    //
    // `task` is NOT in the upload route's ATTACHABLE (any task id would be a
    // bare-login upload target), so the allowlist fence cannot see it; its
    // own fence reads every type the bot and the jobs write.
    case 'task': {
      const task = await db.query.tasks.findFirst({
        where: eq(tasks.id, attachment.entityId),
        columns: { assigneeId: true, createdBy: true },
      });
      if (!task) return { allow: false, rule: 'orphan' };
      return canActOnTask(task, actor)
        ? { allow: true, rule: 'task-people' }
        : { allow: false, rule: 'task-not-yours' };
    }
    // A file the office sent (or is about to send) to its clients through the
    // bot (0109). Its reader is the one who may broadcast — the super admin;
    // the clients receive the bytes from Telegram, never from this URL.
    case 'broadcast': {
      return (actor.roles ?? []).includes('super_admin')
        ? { allow: true, rule: 'broadcast-super-admin' }
        : { allow: false, rule: 'broadcast-not-super-admin' };
    }
    // The staff group's GIFs and photos (0134): the panel's, and the panel is
    // the settings admin's. The group SEES them through Telegram, never here.
    case 'staff_group_media': {
      return actor.permissions.has('admin.settings.manage')
        ? { allow: true, rule: 'staff-group-settings-admin' }
        : { allow: false, rule: 'staff-group-not-settings-admin' };
    }
    // entityType was free-form before the upload allowlist, so production may
    // hold strings no code writes today — in log-only mode this branch IS the
    // inventory of them.
    default:
      return { allow: false, rule: 'unmapped' };
  }
}
