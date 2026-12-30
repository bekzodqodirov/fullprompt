import { logger } from '../logger';

/**
 * The mailbox: IMAP to read, SMTP to answer — any provider that offers both. The address and its password are
 * `MAIL_USER` and `MAIL_PASSWORD` in the server's `.env`, typed there by the owner (for Gmail, Yandex and Mail.ru it is
 * an «app password», never the account's own); the hosts are known for those three and are `MAIL_IMAP_HOST` /
 * `MAIL_SMTP_HOST` for any other. Neither a password nor a letter is ever logged.
 */
const HOSTS: Record<string, { imap: string; smtp: string }> = {
  'gmail.com': { imap: 'imap.gmail.com', smtp: 'smtp.gmail.com' },
  'googlemail.com': { imap: 'imap.gmail.com', smtp: 'smtp.gmail.com' },
  'yandex.ru': { imap: 'imap.yandex.ru', smtp: 'smtp.yandex.ru' },
  'yandex.com': { imap: 'imap.yandex.com', smtp: 'smtp.yandex.com' },
  'ya.ru': { imap: 'imap.yandex.ru', smtp: 'smtp.yandex.ru' },
  'mail.ru': { imap: 'imap.mail.ru', smtp: 'smtp.mail.ru' },
  'bk.ru': { imap: 'imap.mail.ru', smtp: 'smtp.mail.ru' },
  'inbox.ru': { imap: 'imap.mail.ru', smtp: 'smtp.mail.ru' },
  'list.ru': { imap: 'imap.mail.ru', smtp: 'smtp.mail.ru' },
};

export interface MailAccount {
  user: string;
  password: string;
  imap: { host: string; port: number; secure: boolean };
  smtp: { host: string; port: number; secure: boolean };
}

/** Null until the address, the password and both hosts are known. */
export function mailAccount(env: Record<string, string | undefined> = process.env): MailAccount | null {
  const v = (name: string) => (env[name] ?? '').trim();
  const user = v('MAIL_USER').toLowerCase();
  const domain = user.split('@')[1] ?? '';
  const known = HOSTS[domain];
  // Google shows an app password in four groups with spaces between; it is typed as it is shown.
  const password = known?.imap === 'imap.gmail.com' ? v('MAIL_PASSWORD').replace(/\s+/gu, '') : v('MAIL_PASSWORD');
  const imap = v('MAIL_IMAP_HOST') || known?.imap || '';
  const smtp = v('MAIL_SMTP_HOST') || known?.smtp || '';
  if (!/^[^\s@]+@[^\s@]+$/u.test(user) || !password || !imap || !smtp) return null;
  const port = (raw: string, fallback: number) => (/^\d{2,5}$/u.test(raw) ? Number(raw) : fallback);
  const imapPort = port(v('MAIL_IMAP_PORT'), 993);
  const smtpPort = port(v('MAIL_SMTP_PORT'), 465);
  return {
    user,
    password,
    imap: { host: imap, port: imapPort, secure: imapPort === 993 },
    smtp: { host: smtp, port: smtpPort, secure: smtpPort === 465 },
  };
}

/** A test's or a drill's plain server on this machine: the one place a password may cross without encryption. */
const local = (host: string) => host === 'localhost' || host === '127.0.0.1';

export type MailFault = 'login' | 'connect' | 'broken';
export class MailError extends Error {
  constructor(public readonly fault: MailFault) {
    super(fault);
  }
}

export interface MailCursor {
  uidValidity: number;
  lastUid: number;
}

/** Bigger than this a letter is not downloaded; it is told to a person by its envelope. */
export const LETTER_MAX_BYTES = 30 * 1024 * 1024;
const LETTERS_PER_PULL = 20;
const IMAP_LEASH_MS = 120_000;

export interface PulledLetter {
  uid: number;
  /** The whole letter — null when it is over `LETTER_MAX_BYTES`. */
  source: Buffer | null;
  /** The envelope of one too large to download. */
  envelope: { messageId: string; from: string; name: string; subject: string; date: Date | null };
}

/**
 * The letters after `cursor`, oldest first, each handed to `take` and never marked read. With no cursor — the first
 * day, or a box that was rebuilt — nothing old is read: the answer is where to start from. The cursor moves after
 * every letter `take` accepted, so a letter it threw on comes again.
 */
export async function pullLetters(
  account: MailAccount,
  cursor: MailCursor | null,
  take: (letter: PulledLetter) => Promise<void>,
  moved: (cursor: MailCursor) => Promise<void>,
): Promise<number> {
  const { ImapFlow } = await import('imapflow');
  const client = new ImapFlow({
    host: account.imap.host,
    port: account.imap.port,
    secure: account.imap.secure,
    doSTARTTLS: account.imap.secure || local(account.imap.host) ? undefined : true,
    auth: { user: account.user, pass: account.password },
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
  // A socket that dies between two commands is an 'error' EVENT: unheard, it takes the whole app process down.
  client.on('error', (err: unknown) => logger.warn({ err }, '[mail] connection error'));
  const leash = setTimeout(() => client.close(), IMAP_LEASH_MS);
  try {
    try {
      await client.connect();
    } catch (err) {
      const refused = (err as { authenticationFailed?: boolean }).authenticationFailed === true;
      logger.warn({ code: (err as { code?: string }).code, refused }, '[mail] not connected');
      throw new MailError(refused ? 'login' : 'connect');
    }
    const box = await client.mailboxOpen('INBOX', { readOnly: true });
    const uidValidity = Number(box.uidValidity);
    if (!cursor || cursor.uidValidity !== uidValidity) {
      await moved({ uidValidity, lastUid: Math.max(0, box.uidNext - 1) });
      return 0;
    }
    if (box.uidNext <= cursor.lastUid + 1) return 0;
    // «n:*» always answers with the last letter, even one already read.
    const found = (await client.search({ uid: `${cursor.lastUid + 1}:*` }, { uid: true })) || [];
    const uids = found.filter((uid) => uid > cursor.lastUid).sort((a, b) => a - b).slice(0, LETTERS_PER_PULL);
    let n = 0;
    for (const uid of uids) {
      const head = await client.fetchOne(String(uid), { uid: true, envelope: true, size: true }, { uid: true });
      if (head) {
        const from = head.envelope?.from?.[0];
        const small = (head.size ?? 0) <= LETTER_MAX_BYTES;
        const full = small ? await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true }) : null;
        if (small && !(full && full.source)) throw new MailError('broken');
        await take({
          uid,
          source: full && full.source ? full.source : null,
          envelope: {
            messageId: head.envelope?.messageId ?? '',
            from: (from?.address ?? '').toLowerCase(),
            name: from?.name ?? '',
            subject: head.envelope?.subject ?? '',
            date: head.envelope?.date instanceof Date ? head.envelope.date : null,
          },
        });
        n += 1;
      }
      await moved({ uidValidity, lastUid: uid });
    }
    return n;
  } finally {
    clearTimeout(leash);
    await client.logout().catch(() => client.close());
  }
}

export interface OutLetter {
  to: string;
  fromName: string;
  subject: string;
  text: string;
  messageId: string;
  inReplyTo: string;
  references: string[];
}

/**
 * `later`   — the server was never handed the letter;
 * `login`   — it refused our address or password;
 * `refused` — it refused this letter or this address;
 * `unsure`  — the letter was on its way when the line broke: it may have gone, so nobody sends it again unasked.
 */
export type SendAnswer = { ok: true } | { ok: false; why: 'later' | 'login' | 'refused' | 'unsure' };

export async function sendLetter(account: MailAccount, letter: OutLetter): Promise<SendAnswer> {
  const { createTransport } = await import('nodemailer');
  const transport = createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    requireTLS: !account.smtp.secure && !local(account.smtp.host),
    auth: { user: account.user, pass: account.password },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  let handed = false;
  try {
    // Signed in once before the letter: whatever fails here, the letter never left. Nodemailer calls a line that broke
    // AFTER the letter «CONN» as well, so the error's own name cannot tell the two apart.
    await transport.verify();
    handed = true;
    await transport.sendMail({
      from: { name: letter.fromName, address: account.user },
      to: letter.to,
      subject: letter.subject,
      text: letter.text,
      messageId: letter.messageId,
      inReplyTo: letter.inReplyTo,
      references: letter.references,
    });
    return { ok: true };
  } catch (err) {
    const e = err as { code?: string; command?: string; responseCode?: number };
    logger.warn({ code: e.code, command: e.command, responseCode: e.responseCode }, '[mail] letter not sent');
    if (e.code === 'EAUTH') return { ok: false, why: 'login' };
    if (typeof e.responseCode === 'number') return { ok: false, why: e.responseCode >= 500 ? 'refused' : 'later' };
    if (!handed || e.code === 'EDNS') return { ok: false, why: 'later' };
    if (e.code === 'EENVELOPE') return { ok: false, why: 'refused' };
    return { ok: false, why: 'unsure' };
  } finally {
    transport.close();
  }
}
