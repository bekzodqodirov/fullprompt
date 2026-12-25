/**
 * The deal doors — who may open a deal card, who may work its terms, which
 * board a person gets and whose work it draws. ONE pure module with no imports
 * at all, so a client component, a pure module (`calc/upsale-scope.ts`) and a
 * test with no database can all ask the same question.
 *
 * The owner's 17a (2026-10-07) split the deal card in two. The VED reads the
 * card and writes a text note on the lenta, and its POSITIONS (the TNVED codes)
 * and its PRIXOD links stay his — that is his daily work. The TERMS — opening a
 * deal, its stage, its owner, its quote, its discount — are the seller's: «what
 * the lead karta gives him» on the deal card too.
 *
 * Defined by permission CODES and never by role name (#170): the owner edits
 * roles with checkboxes on /admin/roles, so a both-hats person (seller +
 * `ved.docs`, the logist, an admin) keeps everything by construction, and the
 * day he ticks `crm.leads` for the VED the VED becomes a seller here too.
 */

/** May open a deal card and work its positions and prixods (17a). */
export const DEAL_WRITE_PERMISSIONS = ['crm.leads', 'ved.docs', 'clients.manage'] as const;

export function canWriteDeal(permissions: { has(code: string): boolean }): boolean {
  return DEAL_WRITE_PERMISSIONS.some((code) => permissions.has(code));
}

/**
 * The commercial half of a deal — its terms, its stage, its owner, its
 * discount, its birth. The deal-write list minus `ved.docs` (17a), and also
 * the people who may quote a customer at all (`upsale-scope.ts` asks this).
 */
export const DEAL_TERMS_PERMISSIONS = ['crm.leads', 'clients.manage'] as const;

export function mayEditDealTerms(permissions: { has(code: string): boolean }): boolean {
  return DEAL_TERMS_PERMISSIONS.some((code) => permissions.has(code));
}

/**
 * Which board this person gets: the full funnel, the VED's read-only slice
 * (G3 a — deals that carry a calc request and open deals with a position that
 * has no TNVED code), or none.
 */
export type DealBoardShape = 'full' | 'ved' | 'none';

export function dealBoardShape(permissions: { has(code: string): boolean }): DealBoardShape {
  if (!canWriteDeal(permissions)) return 'none';
  return mayEditDealTerms(permissions) ? 'full' : 'ved';
}

/**
 * Whose work the board draws, out of the URL's `scope` and `hodim` — the ONE
 * answer the query, the filter panel's whose-work block and the chips all
 * read, so a chip can never name a filter the query dropped.
 *
 * `crm.leads.view_all` widens the FUNNEL only. The VED's board is his work set
 * (G3 a) and has no «whose» at all: a person holding the VED hat and
 * `view_all` without a seller's grant (two roles, or one checkbox on
 * /admin/roles) was drawn the Meniki/Hammasi radios, a colleague picker and a
 * «👤 X» chip over a slice that ignores all three. And `scope=all` from
 * somebody who may not see everybody — a published view, a pasted link — is
 * ignored like `hodim` always was (#514), so no «👥 Hammasi» chip sits over
 * his own deals.
 *
 * `hodim` is format-checked, not just permission-checked: it lands in
 * `eq(deals.ownerId, …)`, and a hand-typed non-uuid was a 22P02 500 for a
 * view_all holder rather than a dropped filter. The STRICT shape (`UUID`
 * below, `calc/card-door.ts`'s): the loose «8 hex, a dash, 27 of hex-or-dash»
 * the page used admits `aaaaaaaa-aaaaaaaaaaaaaaaaaaaaaaaaaaa`, which postgres
 * refuses with exactly that 22P02.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DealBoardWhose {
  /** May pick whose work — the radios and the colleague picker are drawn. */
  seesAll: boolean;
  /** «Hammasi» is on, and honoured. */
  all: boolean;
  /** The picked colleague's id, or '' when none is honoured. */
  hodim: string;
}

export function dealBoardWhose(
  permissions: { has(code: string): boolean },
  asked: { scope?: string; hodim?: string },
): DealBoardWhose {
  const seesAll = dealBoardShape(permissions) === 'full' && permissions.has('crm.leads.view_all');
  return {
    seesAll,
    all: seesAll && asked.scope === 'all',
    hodim: seesAll && UUID.test(asked.hodim ?? '') ? asked.hodim! : '',
  };
}

/**
 * Who may move a prixod between deals — tie it to one, re-file it, take it
 * off, or open a new deal born with it (2026-11-18).
 *
 * The deal-write list alone answered this until the sellers were given every
 * client's cargo on Ostatka and the board (his «sotuvchilarga … skladdagi
 * yuklarni korishga ruxsat», 1a): from there every row opens its prixod card,
 * and the card's «Bitim» cell let any seller take a COLLEAGUE's prixod off the
 * colleague's deal (which zeroes that deal's unpaid upsale), file it on another
 * deal, or open a deal of his own born with it. Seeing a colleague's cargo is
 * what he asked for; moving it is not.
 *
 *  - The office decides for everybody: the VED (the prixod links are his work,
 *    17a / G1 a), whoever manages clients, whoever reads every funnel.
 *  - A seller (`crm.leads`) moves a prixod that is HIS: he is the client's
 *    sales manager, or the seller the prixod was stamped with, or the owner of
 *    the deal it stands on. Each of them alone — so a client handed over to
 *    him, a deal an admin opened, a colleague's won lead about his client: the
 *    client's seller can always put his client's cargo right, and so can the
 *    deal's owner. Letting the owner OUTRANK the client's seller was tried and
 *    taken back (#1805): it made a colleague's attach a one-way door for the
 *    client's own seller, and locked a new manager out of the old one's deals.
 *    The trade, stated: the client's seller can take cargo off a colleague's
 *    deal about his client, which zeroes that deal's UNPAID upsale — a paid
 *    one keeps its cargo (`upsale_paid`, the link's own refusal).
 *  - And one more: a prixod standing on NO deal, onto a deal HE owns — the deal
 *    card's own attach, for a won lead about a colleague's client (Uch band
 *    Q3 b), whose prixods are stamped with the colleague.
 *
 * «The deal it stands on» is the prixod client's OWN deal (`ownDealOf`,
 * finance/truck-deal.ts). A client correction leaves `deal_id` on the old
 * client's job; that job's owner is nobody's owner here — counted, he could
 * file a colleague's client's cargo on the colleague's deals and open a deal
 * of his own born with it (the as-built review, SEL-1/EE-2). Both readers
 * hand the door the OWN deal or none; the door cannot see a client id.
 *
 * `target`: `undefined` = the question with no particular deal (the card
 * drawing its cell, a new deal born with the prixod — a NEW deal is always the
 * presser's, so it must never count as «his deal»); `null` = taking it off;
 * `{ ownerId }` = an existing deal.
 */
export interface RefileFacts {
  /** The client's sales manager. */
  clientManagerId: string | null;
  /** The seller stamped on the prixod (0117). */
  stampedSellerId: string | null;
  /** The prixod client's OWN deal the prixod stands on (`ownDealOf`), and its owner. */
  standingDealId: string | null;
  standingDealOwnerId: string | null;
}

export function mayRefileReceipt(
  permissions: { has(code: string): boolean },
  /** The presser — or everybody they stand for (`standsFor`: the AI seat's pair moves the AI's clients' cargo). */
  actorIds: string | readonly string[],
  facts: RefileFacts,
  target?: { ownerId: string | null } | null,
): boolean {
  if (permissions.has('ved.docs') || permissions.has('clients.manage') || permissions.has('crm.leads.view_all')) {
    return true;
  }
  if (!permissions.has('crm.leads')) return false;
  const ids = typeof actorIds === 'string' ? [actorIds] : actorIds;
  if (ids.some((id) => isHisPrixod(id, facts))) return true;
  return facts.standingDealId === null && target != null && target.ownerId !== null && ids.includes(target.ownerId);
}

/**
 * «This prixod is HIS» — the seller's half of `mayRefileReceipt`, the one
 * spelling: he is the client's sales manager, or the seller the prixod was
 * stamped with, or the owner of the client's OWN deal it stands on. Exported
 * so the tax-refund door (his 2b: «sotuvchi o‘z prixodiga») asks the SAME
 * «his» without the office clause that lets every `crm.leads.view_all` holder
 * in (docs/TAX-REFUND-BITIMSIZ.md §J3, DOOR-5) — two copies of three clauses
 * drift (#1805 already showed it once).
 */
export function isHisPrixod(actorId: string, facts: RefileFacts): boolean {
  return (
    facts.clientManagerId === actorId ||
    facts.stampedSellerId === actorId ||
    (facts.standingDealId !== null && facts.standingDealOwnerId === actorId)
  );
}

/**
 * Who may press «🧮 Hisoblatishga yuborish» on a prixod (0153, §J9): the two
 * existing rules COMPOSED, no new office set (#513). The press may open a deal
 * — a deal's birth and terms are the seller's (17a), so `mayEditDealTerms` —
 * and it files the prixod onto that deal, so `mayRefileReceipt` with the
 * target the press will use (`undefined` for a new deal, the chosen deal for
 * an existing one). The VED passes the second and not the first: he RECEIVES
 * this job, and ticks tax refund instead. A warehouse-scoped person never.
 */
export function mayHisoblatish(
  actor: { id: string; permissions: { has(code: string): boolean }; warehouseScoped: boolean },
  facts: RefileFacts,
  target?: { ownerId: string | null } | null,
): boolean {
  return (
    !actor.warehouseScoped &&
    mayEditDealTerms(actor.permissions) &&
    mayRefileReceipt(actor.permissions, actor.id, facts, target)
  );
}

/**
 * Whose a deal born from «🧮 Hisoblatishga yuborish» is (§J9, DOOR-2/DOOR-5).
 * The press is the SELLER's work on HIS cargo: when he presses (he passed as
 * the prixod's own seller) the deal is his. When the OFFICE presses on a
 * seller's prixod — the logist clearing the morning list — the deal is the
 * client's seller's, so the board, «Hisob tayyor» and the hand-back reach the
 * man whose client it is; only a client nobody can hear (no seller, or one
 * who cannot sign in) gives it to the presser. Deliberately NOT
 * `calcDealOwnerFor` (the bot's rule — the presser whenever he holds terms) and
 * not UCH-BAND Q3 b (a colleague's request becomes a lead): no inquiry reached
 * the office here, and a lead cannot carry a prixod.
 *
 * `clientSeller` = the client's sales manager when he can sign in, else null.
 */
export function hisobDealOwner(input: {
  presserId: string;
  /** The presser passed the door as the prixod's own seller (`isHisPrixod`). */
  viaOwn: boolean;
  clientSeller: string | null;
}): string {
  if (input.viaOwn) return input.presserId;
  return input.clientSeller ?? input.presserId;
}
