import { Fragment, type ReactNode } from 'react';

/**
 * Several trucks already PRINTED — `truckName` / `arrivalLabel` strings,
 * «KAS-012 [01A123BC]», «ZR-00012 [02B456CC] · Yiwu toys» — drawn as a list of
 * `whitespace-nowrap` units with «, » BETWEEN them, outside every unit: the
 * space after the comma is the one place a line may break, so the comma ends
 * the line and the next truck starts the next one whole. (Inside the unit, as
 * #624's flex-row idiom has it, the list became ONE unbreakable run in an
 * ordinary line — no break is allowed before a comma — and a six-truck line
 * widened the page past 360 px, the review's SCR-1.) A list joined into one string and dropped into a
 * wrapping line breaks between «KAS-012» and «[01A123BC], YW-013 …» and pairs
 * the first truck's plate with the NEXT truck's code — the misreading the
 * brackets exist to prevent (the owner's 2026-12-10 ask, design R9).
 *
 * Labels and not {code, plate}: a factory trip's label carries its factory
 * after the plate (`arrivalLabel`), and spelling that composition again here
 * would be a second home for it. Plain markup with no hook, so a server page
 * and a client screen both draw it.
 */
export function TruckLabels({ labels, empty = null }: { labels: readonly string[]; empty?: ReactNode }) {
  if (labels.length === 0) return <>{empty}</>;
  return (
    <>
      {labels.map((label, i) => (
        <Fragment key={`${i}-${label}`}>
          {i > 0 && ', '}
          <span className="whitespace-nowrap">{label}</span>
        </Fragment>
      ))}
    </>
  );
}

/**
 * The slot a translated sentence is asked with when its `{trucks}` value is
 * drawn as `TruckLabels` (a message value is a string, never a node): a
 * private-use character no label, lot code or bundle sentence carries.
 */
export const TRUCKS_SLOT = '';

/**
 * A sentence asked with `TRUCKS_SLOT` in its truck list's place, drawn with
 * the list as nowrap units where the slot stands — so the bundles keep their
 * one sentence and no word order is assumed («Ждём из пути: … ({trucks})»).
 */
export function WithTruckLabels({ text, labels, empty }: { text: string; labels: readonly string[]; empty?: ReactNode }) {
  const at = text.indexOf(TRUCKS_SLOT);
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <TruckLabels labels={labels} empty={empty} />
      {text.slice(at + TRUCKS_SLOT.length)}
    </>
  );
}

/**
 * An arrival list as the plan editor's snapshot carries it: an array of
 * labels since 2026-12-10, a pre-joined string in a snapshot the service
 * worker cached before it (`.map` on that string would throw on the screen).
 */
export function labelList(value: readonly string[] | string | null | undefined): readonly string[] {
  if (Array.isArray(value)) return value;
  return typeof value === 'string' && value !== '' ? [value] : [];
}
