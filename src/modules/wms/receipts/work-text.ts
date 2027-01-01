import type { Owner, Step } from './question-rules';
import type { DayReport } from './work-ledger';

/** The steps in Uzbek, as the staff bot says them. */
export const STEP_WORDS: Record<Step, string> = {
  goods: 'ichida nima bor',
  customs: 'rastamojka',
  tax: 'tax refund javobi',
  special: 'batareya/suyuqlik/brend',
  fix: 'VED qaytardi',
  invoice: 'mijozning invoysi',
  tarkib: 'tarkib',
  code: 'TNVED kodi',
  papers: 'hujjatlar',
  refund: 'tax refund hujjati',
  objection: 'mijoz «xato» dedi, qayta tortish',
};
const SIDE: Record<Owner, string> = { ask: 'mijozdan so‘rash', ved: 'tarkib va hujjat', logist: 'tax refund, qayta tortish' };
const NOBODY: Record<Owner, string> = { ask: 'Malumotchi', ved: 'VED biriktirilmagan', logist: 'Logist' };
const LINES = 15;

/** «Bugun kim nima qildi» — pure. A person with nothing to say has no line. */
export function dayText(report: DayReport, link: string): string {
  const [, month, date] = report.day.split('-');
  const lines = [`📋 Bugungi ish, ${date}.${month} (prixodlar soni)`];
  for (const owner of ['ask', 'ved', 'logist'] as const) {
    const people = report.people.filter((one) => one.owner === owner);
    if (people.length === 0) continue;
    lines.push('', `${SIDE[owner]}:`);
    for (const one of people) {
      const parts = [
        `berildi ${one.given}`,
        `qildi ${one.done}`,
        `qoldi ${one.left}`,
        ...(one.late > 0 ? [`❗️ kechikdi ${one.late}`] : []),
        ...(one.waiting > 0 ? [`${owner === 'ask' ? 'mijozni' : 'hujjatni'} kutyapti ${one.waiting}`] : []),
      ];
      lines.push(`• ${one.name ?? NOBODY[owner]}: ${parts.join(' · ')}`);
    }
  }
  if (report.unfinished.length > 0) {
    lines.push('', `⚠️ Xitoydan chala jo‘nadi: ${report.unfinished.length} ta`);
    for (const one of report.unfinished.slice(0, LINES)) {
      lines.push(`• ${one.code} · ${one.number ?? ''} — ${one.steps.map((step) => STEP_WORDS[step]).join(', ')}`);
    }
    if (report.unfinished.length > LINES) lines.push(`… yana ${report.unfinished.length - LINES} ta`);
  }
  lines.push('', link);
  return lines.join('\n');
}
