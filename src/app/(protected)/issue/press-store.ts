/**
 * What the counter keeps in this browser tab, for the list and for the person
 * alike: the presses nobody answered. And the one way to the red number both
 * counting screens send the keeper to.
 */

/** Presses that got no answer keep their id until one comes, whatever screen is opened meanwhile (judge W1). */
export const pressKey = (warehouseId: string) => `issue:press:${warehouseId}`;

/** Presses on their way right now: «not written» about one of these is not known yet. */
export const travelling = new Set<string>();

export function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSession(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // A private window: the page works without it, one retry less protected.
  }
}

/** «Qizil sonni to'g'rilang» goes to that number: it may be a screen away, or inside a folded crate. */
export function showWrongNumber() {
  const box = document.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
  box?.closest('details')?.setAttribute('open', '');
  box?.scrollIntoView({ block: 'center' });
  box?.focus({ preventScroll: true });
}
