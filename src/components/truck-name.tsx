import Link from 'next/link';
import { truckNameParts } from '@/modules/platform/text/truck-name';

/**
 * A truck named on a screen: its code — a link when the reader may open it —
 * and, muted beside it, «[plate]» (the owner, 2026-12-10: «partiya nomi
 * yonida mashina nomi ham korinsin»). The characters are `truckName`'s, so a
 * row copied off a screen reads exactly as the Excel cell does; only the
 * plate is dimmed.
 *
 * ONE `whitespace-nowrap` unit: a line that breaks between «TAS-012» and
 * «[01A123BC], YW-013 …» pairs the first truck's plate with the NEXT truck's
 * code — the misreading the brackets exist to prevent. In a list, `lead`
 * («, ») is printed just BEFORE the unit and outside it: the space after the
 * comma is where a line may break, so the comma closes the line and the next
 * truck starts the next one whole (inside the unit, no break is allowed
 * before a comma, and the whole list became one unbreakable run — SCR-1).
 *
 * Plain markup with no hook, so server and client screens both draw it.
 */
export function TruckName({
  code,
  plate,
  href,
  lead,
  className,
  linkClassName,
  testId,
  linkTestId,
}: {
  code: string;
  plate: string | null | undefined;
  href?: string | null;
  /** Text printed just before the unit, outside it — «, » in a list (the break falls after it). */
  lead?: string;
  className?: string;
  /** The code's own look where the screen styles it (a mono code, a bold one); a plain underlined link otherwise. */
  linkClassName?: string;
  testId?: string;
  linkTestId?: string;
}) {
  const parts = truckNameParts(code, plate);
  return (
    <>
      {lead}
      <span className={`whitespace-nowrap ${className ?? ''}`} data-testid={testId}>
        {href ? (
          <Link
            href={href}
            className={linkClassName ?? 'text-brand-700 underline'}
            data-testid={linkTestId}
          >
            {parts.code}
          </Link>
        ) : (
          parts.code
        )}
        {parts.plate !== null && (
          <span className="font-mono text-ink-500" data-testid="truck-plate">
            {' '}
            [{parts.plate}]
          </span>
        )}
      </span>
    </>
  );
}
