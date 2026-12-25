import { describe, expect, it } from 'vitest';
import { codeQuestion, phoneIsTheirs, saysYes } from '../../src/modules/wms/agent/code-proof';
import { AGENT_LOCALES } from '../../src/modules/wms/agent/locale';
import { phoneFingerprint } from '../../src/modules/wms/crm/peer-index';

/** Stage 5 P1: what the machine may take for the customer's «Ha», and whose number the chat's is. */
const say = (...bodies: string[]) => saysYes(bodies.map((body) => ({ body, media: false })));

describe('saysYes', () => {
  it.each(['Ha', 'ha.', 'XA', 'Ҳа', 'ха', 'Да', 'да, открывайте', 'Yes', 'yes please', 'ha, oching', 'Albatta', 'بله', '是的', '好', 'ha rahmat', 'Ha ✅'])(
    '«%s» is a yes',
    (t) => expect(say(t)).toBe(true),
  );

  it.each([
    'ha?', 'ha, lekin narxi?', 'ha lekin narxi', "yo'q", 'ha emas', 'нет', 'да нет', 'не надо', 'hozir emas', 'keyin', 'ok', 'kod', '',
    'ha keyin', 'no', 'yes but', 'ha ha ha ha', 'ha, kodni oching iltimos bugun', '不是', '不好', '好吗', 'ha 200 kg', 'بله؟', '👍',
  ])('«%s» is not', (t) => expect(say(t)).toBe(false));

  it('reads the whole burst, and no file is a yes', () => {
    expect(say('ha', 'oching')).toBe(true);
    expect(say('ha', 'narxi qancha')).toBe(false);
    expect(saysYes([{ body: 'ha', media: true }])).toBe(false);
    expect(saysYes([])).toBe(false);
  });

  it('is what the question itself asks him to type, in every language', () => {
    for (const l of AGENT_LOCALES) {
      const word = /[«“]([^»”]+)[»”][^«“]*$/u.exec(codeQuestion(l))?.[1];
      expect(word, l).toBeTruthy();
      expect(say(word!), l).toBe(true);
    }
  });
});

describe('phoneIsTheirs', () => {
  it('takes the number Telegram gave, however it is written, and never a typed one', () => {
    expect(phoneIsTheirs('+998 90 123-45-67', '998901234567', null)).toBe(true);
    expect(phoneIsTheirs('+998901234567', null, phoneFingerprint('901234567'))).toBe(true);
    expect(phoneIsTheirs('+998901234567', null, null)).toBe(false);
    expect(phoneIsTheirs('+998901234567', '998907654321', null)).toBe(false);
    expect(phoneIsTheirs(null, null, null)).toBe(false);
  });
});
