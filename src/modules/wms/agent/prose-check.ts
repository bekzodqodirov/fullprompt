import { hanNumeralRuns, holdsNumeral, namesCurrency, normalizeDigits } from './digits';
import { extractNumbers, phonesIn, urlsIn } from './numbers';
import { statesChinaAddress, SYSTEM_SHAPE_RES, type AddressAnchors } from './policy';

/**
 * The model's OWN sentences beside the ready ones (stage 3b, second part): with ready texts on, a fact in them is a
 * fact nobody wrote — so a figure, a currency, a phone, a link, a code or an address in prose waits for a person.
 * Broad on purpose: the cost of a wrong hit is one card, and the figure had a ready text to stand in. Pure.
 */
export type ProseFact = 'figure' | 'currency' | 'phone' | 'link' | 'code' | 'address';

/** «gsrwms.uz», «t.me/…» — a link Telegram makes one of by itself, with no «https». */
const BARE_DOMAIN = /(?<![\p{L}\p{N}])[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:uz|com|ru|cn|net|org|me|io|link)(?![\p{L}\p{N}])/iu;

/** `own` are this chat's client codes: a reply may greet «GS777 mijozimiz», and those digits are its name, not a figure. */
export function proseFacts(said: string, facts: { anchors: AddressAnchors; own?: readonly string[] }): ProseFact[] {
  const text = (facts.own ?? []).reduce((t, code) => (code === '' ? t : t.replaceAll(code, ' ')), said);
  const found = new Set<ProseFact>();
  const t = normalizeDigits(text);
  if (urlsIn(text).length > 0 || BARE_DOMAIN.test(text)) found.add('link');
  if (phonesIn(t).length > 0) found.add('phone');
  // The list markers of «1. … 2. …» are no figures: `extractNumbers` takes them out, and a digit left over is one.
  if (extractNumbers(text).length > 0 || holdsNumeral(text.replace(/^\s*\d{1,2}[.)]\s+/gmu, '')) || hanNumeralRuns(t).length > 0) found.add('figure');
  if (namesCurrency(t)) found.add('currency');
  if (SYSTEM_SHAPE_RES.some((re) => re.test(t))) found.add('code');
  if (statesChinaAddress(text, facts.anchors)) found.add('address');
  return [...found];
}
