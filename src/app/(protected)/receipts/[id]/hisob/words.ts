/**
 * Every refusal «🧮 Hisoblatishga yuborish» can say — the page's and the
 * press's — as ONE literal map onto the `hisoblatish.errors.*` keys, so a code
 * the action starts returning tomorrow without a sentence is a compile error
 * here and a red test (hisob-send.test.ts reads the map against all four
 * bundles; #163 — a key in no bundle throws at render). Plain data: the
 * server page and the client form both read it.
 */
export const HISOB_ERRORS = [
  'unauthenticated',
  'validation',
  'bad_section',
  'server_behind',
  'receipt_not_found',
  'voided',
  'receipt_not_confirmed',
  'no_client',
  'forbidden',
  'not_your_cargo',
  'note_taken',
  'note_foreign',
  'too_many_open',
  'too_many_items',
  'deal_not_open',
  'calc_elsewhere',
  'deal_has_calc',
  'already_in_calc',
  'deal_changed',
  'section_not_for_uz',
  'client_mismatch',
  'upsale_paid',
  'receipt_has_deal',
  'not_found',
  'lead_closed',
  'error',
] as const;
export type HisobError = (typeof HISOB_ERRORS)[number];

export const HISOB_ERROR_KEYS: Record<HisobError, `errors.${HisobError}`> = {
  unauthenticated: 'errors.unauthenticated',
  validation: 'errors.validation',
  bad_section: 'errors.bad_section',
  server_behind: 'errors.server_behind',
  receipt_not_found: 'errors.receipt_not_found',
  voided: 'errors.voided',
  receipt_not_confirmed: 'errors.receipt_not_confirmed',
  no_client: 'errors.no_client',
  forbidden: 'errors.forbidden',
  not_your_cargo: 'errors.not_your_cargo',
  note_taken: 'errors.note_taken',
  note_foreign: 'errors.note_foreign',
  too_many_open: 'errors.too_many_open',
  too_many_items: 'errors.too_many_items',
  deal_not_open: 'errors.deal_not_open',
  calc_elsewhere: 'errors.calc_elsewhere',
  deal_has_calc: 'errors.deal_has_calc',
  already_in_calc: 'errors.already_in_calc',
  deal_changed: 'errors.deal_changed',
  section_not_for_uz: 'errors.section_not_for_uz',
  client_mismatch: 'errors.client_mismatch',
  upsale_paid: 'errors.upsale_paid',
  receipt_has_deal: 'errors.receipt_has_deal',
  not_found: 'errors.not_found',
  lead_closed: 'errors.lead_closed',
  error: 'errors.error',
};

/** The key for any code a door returned — an unknown one says «xatolik», never the raw code. */
export function hisobErrorKey(code: string | null | undefined): `errors.${HisobError}` {
  return (HISOB_ERRORS as readonly string[]).includes(code ?? '')
    ? HISOB_ERROR_KEYS[code as HisobError]
    : HISOB_ERROR_KEYS.error;
}
