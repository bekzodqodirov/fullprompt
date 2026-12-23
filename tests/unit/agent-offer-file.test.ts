import { describe, expect, it } from 'vitest';
import { AGENT_LOCALES } from '@/modules/wms/agent/locale';
import { OFFER_FILE_CAPTIONS, offerFileCaption } from '@/modules/wms/agent/offer-file';

/** The words under the offer's PDF are the system's own (stage 4, P3): they go to a customer unread by any person. */
describe('the caption of the offer’s PDF', () => {
  it('exists in every language the agent speaks, and states no figure', () => {
    expect(Object.keys(OFFER_FILE_CAPTIONS).sort()).toEqual([...AGENT_LOCALES].sort());
    for (const caption of Object.values(OFFER_FILE_CAPTIONS)) {
      expect(caption.trim()).not.toBe('');
      expect(caption).not.toMatch(/[\p{N}$%]/u);
    }
  });

  it('follows the reply’s language, Uzbek when none was recorded', () => {
    expect(offerFileCaption('ru')).toBe('Коммерческое предложение');
    expect(offerFileCaption('zh')).toBe('报价单');
    expect(offerFileCaption(null)).toBe('Narx taklifi');
    expect(offerFileCaption('de')).toBe('Narx taklifi');
  });
});
