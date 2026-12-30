import { describe, expect, it } from 'vitest';
import { mailAccount } from '@/modules/platform/mail/transport';
import { buttonsFor, parseCallback } from '@/modules/platform/telegram/staff-bot';
import { mayGoAlone } from '@/modules/wms/agent-mail/decide';
import { newPart, quoted, replySubject, skipReason } from '@/modules/wms/agent-mail/letter';
import { openLetter } from '@/modules/wms/agent-mail/store';

const H = (o: Record<string, string> = {}) => new Map(Object.entries(o));

describe('who is answered', () => {
  const why = (from: string, headers: Record<string, string> = {}) => skipReason({ from, headers: H(headers) }, 'ai@gsr.uz');
  it('a person is; a robot, a mailing and our own address are not', () => {
    expect(why('ali@firma.uz')).toBeNull();
    expect(why('ali@firma.uz', { 'auto-submitted': 'no' })).toBeNull();
    expect(why('ai@gsr.uz')).toBe('own');
    expect(why('')).toBe('no_sender');
    for (const a of ['no-reply@x.com', 'noreply@x.com', 'mailer-daemon@x.com', 'postmaster@x.com', 'notifications+1@x.com', 'noreply2@x.com', 'autoreply@x.com', 'auto-reply@x.com', 'automated@x.com']) expect(why(a), a).toBe('robot');
    // A car-parts firm is a customer.
    for (const a of ['auto@x.com', 'auto2024@x.com', 'auto.parts@x.com', 'auto-detal@x.com']) expect(why(a), a).toBeNull();
    // «Norbek», «Alerton» — a name that only begins like a robot's is a person's.
    for (const a of ['norbek@x.com', 'alerton@x.com', 'autoparts@x.com']) expect(why(a), a).toBeNull();
    expect(why('ali@x.com', { 'auto-submitted': 'auto-replied' })).toBe('robot');
    expect(why('ali@x.com', { 'return-path': '<>' })).toBe('robot');
    expect(why('ali@x.com', { precedence: 'bulk' })).toBe('bulk');
    expect(why('ali@x.com', { 'list-unsubscribe': '<mailto:x>' })).toBe('bulk');
  });
});

describe('the new part of an answer', () => {
  it('ends where the quoted letter begins, in every program’s words', () => {
    for (const cut of [
      'On Wed, 30 Dec 2026 at 10:00, GSR <ai@gsr.uz> wrote:\n> old',
      'On Wed, 30 Dec 2026 at 10:00, GSR LOGISTICS\n<ai@gsr.uz> wrote:\n> old',
      'ср, 30 дек. 2026 г. в 10:00, GSR <ai@gsr.uz>:\n> old',
      '30.12.2026 10:00, GSR пишет:\n> old',
      '-----Original Message-----\nFrom: x\nold',
      '在 2026年12月30日 GSR 写道：\nold',
      '> old\n> older',
    ])
      expect(newPart(`5 kub, 800 kg\nRahmat\n\n${cut}`), cut).toBe('5 kub, 800 kg\nRahmat');
  });
  it('keeps a letter that quotes nothing, and one that is all quote', () => {
    expect(newPart('Hajmi: 5 kub\nOg‘irligi: 800 kg')).toBe('Hajmi: 5 kub\nOg‘irligi: 800 kg');
    expect(newPart('> 5 kub')).toBe('> 5 kub');
  });
});

it('the subject is answered once', () => {
  expect(replySubject('Narx')).toBe('Re: Narx');
  expect(replySubject('RE: Fwd: Отв: Narx')).toBe('Re: Narx');
  expect(replySubject('Re[2]: Narx')).toBe('Re: Narx');
  expect(replySubject('Rezina narxi')).toBe('Re: Rezina narxi');
  expect(replySubject('')).toBe('Re: GSR LOGISTICS');
  expect(quoted({ body: 'a\nb', name: 'Ali', from: 'a@b.c' })).toBe('Ali <a@b.c>:\n> a\n> b');
});

describe('the account', () => {
  it('knows the big three’s servers, asks the host of any other, and takes Google’s password as Google shows it', () => {
    expect(mailAccount({})).toBeNull();
    expect(mailAccount({ MAIL_USER: 'a@gmail.com' })).toBeNull();
    expect(mailAccount({ MAIL_USER: 'A@Gmail.com', MAIL_PASSWORD: 'abcd efgh' })).toMatchObject({
      user: 'a@gmail.com', password: 'abcdefgh', imap: { host: 'imap.gmail.com', port: 993, secure: true }, smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    });
    expect(mailAccount({ MAIL_USER: 'a@gsr.uz', MAIL_PASSWORD: 'a b' })).toBeNull();
    expect(mailAccount({ MAIL_USER: 'a@gsr.uz', MAIL_PASSWORD: 'a b', MAIL_IMAP_HOST: 'i', MAIL_SMTP_HOST: 's', MAIL_SMTP_PORT: '587' })).toMatchObject({
      password: 'a b', smtp: { port: 587, secure: false },
    });
  });
});

describe('a letter opened', () => {
  const pulled = (source: string) => ({ uid: 1, source: Buffer.from(source), envelope: { messageId: '', from: 'env@x.com', name: '', subject: '', date: null } });
  it('html only, a signature’s logo left out, the references nearest first', async () => {
    const l = await openLetter(
      pulled(
        [
          'From: Ali <ALI@x.com>', 'Subject: =?utf-8?B?0KbQtdC90LA=?=', 'Message-ID: <m1@x>', 'In-Reply-To: <b@x>', 'References: <a@x> <b@x>', 'MIME-Version: 1.0',
          'Content-Type: multipart/related; boundary=R', '', '--R', 'Content-Type: text/html; charset=utf-8', '', '<p>5 kub</p><p>800 kg</p><img src="cid:logo">',
          '--R', 'Content-Type: image/png; name=logo.png', 'Content-ID: <logo>', 'Content-Disposition: inline', 'Content-Transfer-Encoding: base64', '', 'iVBORw0KGgo=', '--R--', '',
        ].join('\r\n'),
      ),
    );
    expect(l).toMatchObject({ from: 'ali@x.com', name: 'Ali', subject: 'Цена', messageId: '<m1@x>', refs: ['<b@x>', '<a@x>'], files: [], unread: false });
    expect(l.text).toContain('5 kub');
    expect(l.text).toContain('800 kg');
  });
  it('one too large to download still says who wrote', async () => {
    expect(await openLetter({ uid: 7, source: null, envelope: { messageId: '<big@x>', from: 'a@x.com', name: 'A', subject: 'S', date: null } })).toMatchObject({ unread: true, messageId: '<big@x>', from: 'a@x.com' });
  });
});

it('by itself goes only an answer nothing speaks against', () => {
  const ok = { status: 'pending' as const, body: 'x', question: null, instruction: null, run: {} };
  expect(mayGoAlone(ok)).toBe(true);
  expect(mayGoAlone({ ...ok, body: '' })).toBe(false);
  expect(mayGoAlone({ ...ok, question: '?' })).toBe(false);
  expect(mayGoAlone({ ...ok, instruction: 'y' })).toBe(false);
  for (const run of [{ blocks: [{}] }, { warnings: [{}] }, { notes: ['n'] }, { category: 'complaint' }]) expect(mayGoAlone({ ...ok, run })).toBe(false);
});

it('the bot’s buttons are ones the bot reads; a copy that is not whole has none', () => {
  const id = '01A2C89D-de07-742e-b5d0-2407c1f308d3';
  const rows = buttonsFor('AgentMail', { mailDraftId: id, sendable: true })!;
  expect(rows[0]!.map((b) => parseCallback('callback_data' in b ? b.callback_data : ''))).toEqual([
    { kind: 'mail', draftId: id.toLowerCase(), send: true },
    { kind: 'mail', draftId: id.toLowerCase(), send: false },
  ]);
  expect(buttonsFor('AgentMail', { mailDraftId: id, sendable: false })).toBeNull();
});
