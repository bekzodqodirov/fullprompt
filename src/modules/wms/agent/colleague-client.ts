import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { clients, dealStages, deals, leads, users } from '../../platform/db/schema';
import { readAgentSellerPriceDays } from '../../platform/settings/service';
import { machineHands } from '../../platform/settings/agent-seat';
import type { ChatIdentity } from './context';
import type { AgentLocale } from './locale';
import { machineMayTouch } from './machine-owner';

/**
 * «Whose customer is this?» (stage 3a P4) — a customer of one of our own sellers who writes to the AI's number is
 * served as anybody else, but his money, his discount and the price he was already given are that seller's to speak of.
 *
 * `colleagueOf` answers with `machineMayTouch` itself, so the two can never disagree about a card: where the machine may
 * touch every card of the chat there is no colleague, and where it may not, the person it names is the one the card names.
 */

/** The cards a chat stands on, as `machineMayTouch` reads them — newest open deal first. */
export interface ColleagueCards {
  client: { sellerId: string | null } | null;
  deals: readonly { ownerId: string | null; clientSellerId: string | null }[];
  lead: { ownerId: string | null } | null;
}

/** The colleague these cards belong to, or null — pure. The client's own seller speaks for him before a deal's owner does. */
export function colleagueOfCards(cards: ColleagueCards, hands: readonly string[]): string | null {
  const other = (id: string | null) => (id !== null && !hands.includes(id) ? id : null);
  if (cards.client) {
    if (!machineMayTouch({ kind: 'client', sellerId: cards.client.sellerId }, hands)) return other(cards.client.sellerId);
    for (const d of cards.deals) {
      if (!machineMayTouch({ kind: 'deal', ownerId: d.ownerId, clientSellerId: d.clientSellerId }, hands)) {
        return other(d.clientSellerId) ?? other(d.ownerId);
      }
    }
    return null;
  }
  return cards.lead && !machineMayTouch({ kind: 'lead', ownerId: cards.lead.ownerId }, hands) ? other(cards.lead.ownerId) : null;
}

type Who = Pick<ChatIdentity, 'clientId' | 'leadId' | 'codes' | 'cargoAllowed'>;

const clientIdsOf = (who: Who): string[] => (who.clientId ? [...new Set([who.clientId, ...who.codes.map((c) => c.id)])] : []);

/**
 * The seller of the chat's customer, when it is neither nobody nor the machine's holder. A CLIENT the chat never proved
 * (`cargoAllowed`) has no colleague (judged L15): his seller would be shown a stranger's question as his customer's, and
 * the stranger told whose customer he is. A lead's own chat is that lead by construction.
 */
export async function colleagueOf(who: Who, holderId: string): Promise<string | null> {
  if (who.clientId) {
    if (!who.cargoAllowed) return null;
    const [[client], open] = await Promise.all([
      db.select({ sellerId: clients.salesManagerId }).from(clients).where(eq(clients.id, who.clientId)),
      db
        .select({ ownerId: deals.ownerId, clientSellerId: clients.salesManagerId })
        .from(deals)
        .innerJoin(dealStages, eq(dealStages.id, deals.stageId))
        .innerJoin(clients, eq(clients.id, deals.clientId))
        .where(and(inArray(deals.clientId, clientIdsOf(who)), eq(dealStages.kind, 'open')))
        .orderBy(desc(deals.createdAt), asc(deals.id)),
    ]);
    return colleagueOfCards({ client: client ?? { sellerId: null }, deals: open, lead: null }, await machineHands(holderId));
  }
  if (!who.leadId) return null;
  const [lead] = await db.select({ ownerId: leads.ownerId }).from(leads).where(eq(leads.id, who.leadId));
  return colleagueOfCards({ client: null, deals: [], lead: lead ?? null }, await machineHands(holderId));
}

/** One price a card shows, and when it was given. */
export interface SellerPrice {
  amount: number | null;
  /** When it was written; null = nobody can say, and an undated figure on an open card is still his. */
  at: Date | null;
  /** The machine's own figure (an `agent_offers` mark) — not a seller's price. */
  ai: boolean;
}

/**
 * Has his seller priced this customer lately? Pure. Then the machine states no table price beside it: two figures of one
 * company in one week, and the second one said by a machine, is how a sale is lost (his answer to question 5).
 */
export function sellerPriceStands(prices: readonly SellerPrice[], days: number, now: Date): boolean {
  if (!(days > 0)) return false;
  const since = now.getTime() - days * 86_400_000;
  return prices.some((p) => !p.ai && p.amount !== null && p.amount > 0 && (p.at === null || p.at.getTime() >= since));
}

/**
 * The prices standing on the customer's open cards. A deal dates its own quote; a lead does not (`leads` has no such
 * column), so its quote is dated by the History row that wrote it — a card touched yesterday for its phone number is not
 * a price given yesterday — and by the lead's birth when it was born with one.
 */
async function sellerPricesOn(who: Who): Promise<SellerPrice[]> {
  const { agentFullP2Ready } = await import('./config');
  const ai = (await agentFullP2Ready()) ? sql`EXISTS (SELECT 1 FROM agent_offers a WHERE a.offer_id = o.id)` : sql`false`;
  const ids = clientIdsOf(who);
  const cards =
    ids.length > 0
      ? sql`SELECT 'deal'::text AS entity, d.id, d.quoted_amount AS amount, coalesce(d.quoted_at, d.created_at) AS at
              FROM deals d JOIN deal_stages s ON s.id = d.stage_id AND s.kind = 'open'
             WHERE d.client_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`
      : sql`SELECT 'lead'::text AS entity, l.id, l.quoted_amount AS amount,
                   coalesce((SELECT max(h.created_at) FROM audit_log h
                              WHERE h.entity_type = 'lead' AND h.entity_id = l.id AND h.after ? 'quotedAmount'), l.created_at) AS at
              FROM leads l JOIN lead_stages s ON s.id = l.stage_id AND s.kind = 'open'
             WHERE l.id = ${who.leadId}::uuid`;
  const rows = (await db.execute(sql`
    WITH card AS (${cards})
    SELECT c.amount::text AS amount, c.at::text AS at, o.price::text AS offer, o.at::text AS offer_at, coalesce(o.ai, false) AS ai
      FROM card c
      LEFT JOIN LATERAL (
        SELECT o.client_price_usd AS price, coalesce(o.approved_at, o.offered_at) AS at, ${ai} AS ai
          FROM calc_offers o
         WHERE o.entity_type = c.entity AND o.entity_id = c.id AND (NOT o.below_floor OR o.approved_at IS NOT NULL)
         ORDER BY coalesce(o.approved_at, o.offered_at) DESC, o.id DESC
         LIMIT 1
      ) o ON true
  `)) as unknown as { amount: string | null; at: string | null; offer: string | null; offer_at: string | null; ai: boolean }[];
  const day = (v: string | null) => (v === null ? null : new Date(v));
  return [...rows].flatMap((r) => [
    // The card's figure is the newest offer's own when that offer is the machine's: one figure, one author.
    { amount: r.amount === null ? null : Number(r.amount), at: day(r.at), ai: r.ai && r.offer !== null && Number(r.offer) === Number(r.amount) },
    ...(r.offer === null ? [] : [{ amount: Number(r.offer), at: day(r.offer_at), ai: r.ai }]),
  ]);
}

/** The seller of this chat's customer as a run needs him: who, his name, and whether his price stands. */
export interface ChatColleague {
  userId: string;
  name: string;
  priced: boolean;
}

export async function chatColleague(who: Who, holderId: string, now: Date): Promise<ChatColleague | null> {
  const userId = await colleagueOf(who, holderId);
  if (!userId) return null;
  const [[user], days, prices] = await Promise.all([
    db.select({ name: users.fullName }).from(users).where(eq(users.id, userId)),
    readAgentSellerPriceDays(),
    sellerPricesOn(who),
  ]);
  return { userId, name: user?.name ?? '—', priced: sellerPriceStands(prices, days, now) };
}

/** What ends a turn that told a colleague's customer the table's price. Persian and Chinese wait for his approval (§6.3). */
const SELLER_TERMS: Readonly<Partial<Record<AgentLocale, (name: string) => string>>> = {
  uz: (name) => `Aniq shartlarni menejeringiz ${name} aytadi.`,
  uz_cyrl: (name) => `Аниқ шартларни менежерингиз ${name} айтади.`,
  ru: (name) => `Точные условия скажет ваш менеджер ${name}.`,
  en: (name) => `Your manager ${name} will tell you the exact terms.`,
};

/**
 * The sentence in its place — pure. A turn that ends by ASKING keeps its question last: a «ha» is an answer to our last
 * line (`ourLineAsks`), and a statement after the question would make that «ha» a closing nobody replies to.
 */
export function withSellerTerms(text: string, locale: AgentLocale, name: string): string {
  const line = SELLER_TERMS[locale]?.(name);
  if (!line || text.trim() === '' || text.includes(line)) return text;
  const asked = /[^.!?؟？…\n]*[?؟？][^\p{L}\p{N}]*$/u.exec(text);
  if (!asked) return `${text.trimEnd()}\n${line}`;
  const before = text.slice(0, asked.index).trimEnd();
  return `${before}${before === '' ? '' : '\n'}${line}\n${asked[0].trim()}`;
}
