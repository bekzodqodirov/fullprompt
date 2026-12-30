/** A letter as this system reads it — pure: who may be answered, and which part of the text is new. */

export interface LetterFacts {
  messageId: string;
  /** In-Reply-To and References, nearest first. */
  refs: string[];
  from: string;
  name: string;
  subject: string;
  text: string;
  sentAt: Date;
  /** Header names, lower case, to their values. */
  headers: ReadonlyMap<string, string>;
}

export const SKIP_REASONS = ['own', 'robot', 'bulk', 'no_sender'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

const ROBOT_NAME = /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|bounces?|notifications?|alerts?|auto[-_.]?(?:mated|reply|responder))(?:[-_.+\d].*)?$/u;

/**
 * Why the AI leaves a letter alone, or null for a person's. Two machines answering each other is a loop nobody sees
 * until the mailbox is blocked, so every sign a robot gives is believed.
 */
export function skipReason(l: Pick<LetterFacts, 'from' | 'headers'>, own: string): SkipReason | null {
  if (!/^[^\s@]+@[^\s@]+$/u.test(l.from)) return 'no_sender';
  if (l.from === own) return 'own';
  const h = (name: string) => (l.headers.get(name) ?? '').trim().toLowerCase();
  const auto = h('auto-submitted');
  if (auto !== '' && !auto.startsWith('no')) return 'robot';
  if (h('return-path') === '<>' || h('x-autoreply') || h('x-autorespond') || h('x-auto-response-suppress').includes('all')) return 'robot';
  if (ROBOT_NAME.test(l.from.split('@')[0]!)) return 'robot';
  if (/^(?:bulk|junk|list|auto_reply)$/u.test(h('precedence'))) return 'bulk';
  if (l.headers.has('list-id') || l.headers.has('list-unsubscribe')) return 'bulk';
  return null;
}

/** Where a mail program puts the letter being answered. */
const QUOTE_STARTS: readonly RegExp[] = [
  /^-{2,}\s*(?:original message|исходное сообщение|пересылаемое сообщение|asl xabar|原始邮件|邮件原件)\s*-{2,}\s*$/iu,
  /^_{10,}\s*$/u,
  /^(?:on|в|am|le)\s.{4,200}(?:wrote|писал\S*|написал\S*|schrieb|a écrit)\s*:?\s*$/iu,
  /^.{4,200}(?:wrote|пишет|писал\S*|написал\S*|yozdi)\s*:\s*$/iu,
  /^\S.{0,120}<[^\s<>]+@[^\s<>]+>\s*:\s*$/u,
  /^在.{4,120}写道[：:]\s*$/u,
];

/**
 * The new part of an ANSWER in a conversation we hold: what stands above the quoted letter. Never asked of a first
 * letter — a forwarded request has its whole matter below such a line. A letter that is all quote is kept whole.
 */
export function newPart(text: string): string {
  const lines = text.split('\n');
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    // The «… wrote:» line is often folded in two.
    const folded = `${line} ${(lines[i + 1] ?? '').trim()}`.trim();
    if (QUOTE_STARTS.some((re) => re.test(line)) || /^(?:on|в|am|le)\s.{4,200}(?:wrote|писал\S*|написал\S*)\s*:\s*$/iu.test(folded) || (line.startsWith('>') && lines.slice(i).every((l) => l.trim() === '' || l.trim().startsWith('>')))) {
      end = i;
      break;
    }
  }
  const kept = lines
    .slice(0, end)
    .filter((l) => !l.trim().startsWith('>'))
    .join('\n')
    .trim();
  return kept === '' ? text.trim() : kept;
}

/** «Re: » once, whatever the customer's program calls it. */
export function replySubject(subject: string): string {
  const bare = subject.replace(/^(?:\s*(?:re|fwd?|aw|отв|ha|回复|答复|转发)\s*(?:\[\d+\])?\s*[:：])+\s*/iu, '').trim();
  return `Re: ${bare || 'GSR LOGISTICS'}`;
}

/** The customer's own letter under our answer, as every mail program does — the newest part, cut. */
export function quoted(l: { body: string; name: string | null; from: string }): string {
  const lines = l.body.split('\n').slice(0, 40).map((x) => `> ${x}`);
  return [`${l.name ? `${l.name} ` : ''}<${l.from}>:`, ...lines].join('\n').slice(0, 4000);
}
