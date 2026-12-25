import { and, eq, inArray, isNull } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { db } from '../../platform/db/client';
import { agentBlockTexts, agentTurnBlocks, kbFacts } from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { getSetting, readyTextSettings, setSetting, SETTINGS_AUDIT_ID } from '../../platform/settings/service';
import { backUz, md5, templateMd5, templateText } from './block-texts';
import { isTemplateKind, TEMPLATE_KINDS, type TemplateKind } from './blocks';
import { agentReadyTextsReady, mayGovernAgent } from './config';
import { AGENT_LOCALES, type AgentLocale } from './locale';

/**
 * «Tayyor matnlar»: who vouched for which sentence. The words are the code's (block-texts.ts); a row here says a person
 * read THAT wording in THAT language — so a template changed by a deploy reads as not approved until it is read again
 * (`source_md5`). ONE writer of `agent_block_texts`, the director's door (`mayGovernAgent`), one audit row a press.
 */
export class ReadyTextError extends Error {
  constructor(public readonly code: 'forbidden' | 'not_ready' | 'unknown_text' | 'text_changed') {
    super(code);
  }
}

type Actor = { id: string; roles: readonly string[] };

export interface ReadyTextRow {
  kind: TemplateKind;
  locale: AgentLocale;
  body: string;
  md5: string;
  /** What a fa / zh text says, in Uzbek. */
  back: string | null;
  approved: { by: string | null; at: Date } | null;
  /** It was approved once and a deploy has changed the words since. */
  changed: boolean;
}

const textKey = (kind: string, locale: string): string => `${kind}:${locale}`;

const liveRows = () =>
  db
    .select()
    .from(agentBlockTexts)
    .where(and(isNull(agentBlockTexts.retiredAt), isNull(agentBlockTexts.factId)));

/** The approved texts whose words are still the code's: `kind:locale` → the row's id (the manifest's `text_id`). */
export async function approvedTexts(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const r of await liveRows()) {
    if (!r.approvedAt || !isTemplateKind(r.kind) || r.sourceMd5 !== templateMd5(r.kind, r.locale as AgentLocale)) continue;
    out.set(textKey(r.kind, r.locale), r.id);
  }
  return out;
}

export const approvedText = (texts: ReadonlyMap<string, string>, kind: string, locale: string): string | null => texts.get(textKey(kind, locale)) ?? null;

/**
 * Is a text of this reply no longer what a person vouched for? Asked at the machine's press: between the writing and the
 * press somebody may have withdrawn the wording, or edited the address it quotes. The reply then waits for a person.
 */
export async function textsWithdrawn(draftId: string): Promise<boolean> {
  if (!(await agentReadyTextsReady())) return false;
  const rows = await db
    .select({ kind: agentTurnBlocks.kind, locale: agentTurnBlocks.locale, factId: agentTurnBlocks.sourceId, factRev: agentTurnBlocks.sourceRev, table: agentTurnBlocks.sourceTable })
    .from(agentTurnBlocks)
    .where(eq(agentTurnBlocks.draftId, draftId));
  if (rows.length === 0) return false;
  const texts = await approvedTexts();
  if (rows.some((r) => isTemplateKind(r.kind) && !approvedText(texts, r.kind, r.locale))) return true;
  const quoted = rows.filter((r) => r.table === 'kb_facts' && r.factId !== null);
  if (quoted.length === 0) return false;
  const facts = await db
    .select({ id: kbFacts.id, answer: kbFacts.answer })
    .from(kbFacts)
    .where(and(inArray(kbFacts.id, quoted.map((q) => q.factId!)), isNull(kbFacts.retiredAt)));
  const now = new Map(facts.map((f) => [f.id, md5(f.answer)]));
  return quoted.some((q) => now.get(q.factId!) !== q.factRev);
}

/** Every text, every language, as the page lists them. */
export async function readyTextRows(): Promise<ReadyTextRow[]> {
  const rows = new Map((await liveRows()).map((r) => [textKey(r.kind, r.locale), r]));
  return TEMPLATE_KINDS.flatMap((kind) =>
    AGENT_LOCALES.map((locale) => {
      const body = templateText(kind, locale);
      const row = rows.get(textKey(kind, locale));
      const same = row?.sourceMd5 === md5(body);
      return {
        kind,
        locale,
        body,
        md5: md5(body),
        back: backUz(kind, locale),
        approved: same && row?.approvedAt ? { by: row.approvedBy, at: row.approvedAt } : null,
        changed: Boolean(row?.approvedAt) && !same,
      };
    }),
  );
}

/**
 * Approve or withdraw one text. `seen` is the md5 of the words the page drew: a deploy between the page and the press
 * must not have him vouch for a sentence he never read.
 */
export async function setTextApproval(actor: Actor, input: { kind: string; locale: string; seen: string; approve: boolean }, ctx: AuditContext): Promise<boolean> {
  if (!mayGovernAgent(actor)) throw new ReadyTextError('forbidden');
  if (!(await agentReadyTextsReady())) throw new ReadyTextError('not_ready');
  const locale = AGENT_LOCALES.find((l) => l === input.locale);
  if (!isTemplateKind(input.kind) || !locale) throw new ReadyTextError('unknown_text');
  const kind = input.kind;
  const body = templateText(kind, locale);
  if (input.approve && md5(body) !== input.seen) throw new ReadyTextError('text_changed');
  return db.transaction(async (tx) => {
    const live = and(eq(agentBlockTexts.kind, kind), eq(agentBlockTexts.locale, locale), isNull(agentBlockTexts.factId), isNull(agentBlockTexts.retiredAt));
    const [row] = await tx.select().from(agentBlockTexts).where(live).for('update');
    const stands = Boolean(row?.approvedAt) && row?.sourceMd5 === md5(body);
    if (stands === input.approve || (!input.approve && !row)) return false;
    const now = new Date();
    if (row) await tx.update(agentBlockTexts).set({ retiredAt: now }).where(eq(agentBlockTexts.id, row.id));
    const id = input.approve ? uuidv7() : row!.id;
    if (input.approve) {
      await tx.insert(agentBlockTexts).values({
        id,
        kind,
        locale,
        body,
        bodyMd5: md5(body),
        sourceMd5: md5(body),
        backUz: backUz(kind, locale),
        madeBy: 'code',
        approvedBy: actor.id,
        approvedAt: now,
      });
    }
    await writeAudit(tx, ctx, {
      entityType: 'agent_block_texts',
      entityId: id,
      action: 'update',
      before: { text: textKey(kind, locale), approved: stands },
      after: { text: textKey(kind, locale), approved: input.approve },
    });
    return true;
  });
}

/** The switch: replies are put together from the ready texts. Off is the AI as it was. */
export async function setReadyTextsOn(actor: Actor, on: boolean, ctx: AuditContext): Promise<boolean> {
  if (!mayGovernAgent(actor)) throw new ReadyTextError('forbidden');
  if (on && !(await agentReadyTextsReady())) throw new ReadyTextError('not_ready');
  const was = await getSetting('agent_ready_texts');
  if (was === on) return false;
  await setSetting('agent_ready_texts', on, actor.id);
  await writeAudit(db, ctx, { entityType: 'settings', entityId: SETTINGS_AUDIT_ID, action: 'update', before: { agent_ready_texts: was }, after: { agent_ready_texts: on } });
  return true;
}

/** What a run asks once, at its start: are the ready texts on — and how long the chat's road stands. Null = as it was. */
export async function readyTextsFor(): Promise<{ roadTtlDays: number } | null> {
  const s = await readyTextSettings();
  return s.on && (await agentReadyTextsReady()) ? { roadTtlDays: s.roadTtlDays } : null;
}
