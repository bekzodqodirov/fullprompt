import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Two questions that must not become one (stage 3a P5, ruling R5). `replyAccountFor` = «is this my own Telegram?», asked
 * by the ⋯ menu and by the action that stops taking a chat and DELETES it. `replyDoorFor` / `replyDoorOn` = «from which
 * number may I write?», where the pair also get the AI's. A purge asking the second one would hand the deputy the AI's
 * conversations to delete, and every screen would go on working — so it is held here.
 */
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/u.test(e.name) ? [join(dir, e.name)] : [],
  );
const code = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');

describe('the AI’s number is for writing, never for deleting', () => {
  it('the reply door is asked by the reply surfaces alone', () => {
    const askers = files('src').filter((f) => /\breplyDoor(For|On)\b/u.test(code(f))).sort();
    expect(askers).toEqual([
      'src/app/api/dock/thread/route.ts',
      'src/components/telegram-reply.tsx',
      'src/modules/wms/crm/outbox.ts',
      'src/modules/wms/crm/reply-actions.ts',
      'src/modules/wms/crm/reply-door.ts',
    ]);
  });

  it('the exclude action asks for the person’s own account and for nothing wider', () => {
    const src = code('src/modules/wms/crm/reply-actions.ts');
    const at = src.indexOf('export async function excludeChatAction');
    expect(at, 're-anchor').toBeGreaterThan(-1);
    const next = src.indexOf('export async function', at + 10);
    const body = src.slice(at, next === -1 ? undefined : next);
    expect(body).toContain('await replyAccountFor(');
    expect(body).not.toMatch(/replyDoor|mayWithdrawReply|maySpeakForSeat/u);
    expect(code('src/components/chat-menu.tsx')).not.toMatch(/replyDoor|maySpeakForSeat/u);
  });

  it('the box posts the account it drew (L17)', () => {
    expect(code('src/components/telegram-reply-box.tsx')).toMatch(/set\('account'|name="account"/u);
    expect(code('src/components/dock.tsx')).toMatch(/set\('account'|name="account"/u);
  });
});
