import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * docs/TARIF-ROYXAT.md — the halves no behaviour test can reach on its own: a race closed by ORDER (the vouch waits
 * for an in-flight save, the save stamps its rows last), a read that must be the one frozen, the retired writer
 * staying retired, and the two lists of zones. Comments are stripped first (#725).
 */
const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
const read = (rel: string) => strip(readFileSync(rel, 'utf8'));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.tsx?$/.test(path)) out.push(path);
  }
  return out;
}

function body(src: string, head: string): string {
  const at = src.indexOf(head);
  expect(at, head).toBeGreaterThan(-1);
  const next = src.indexOf('\nexport ', at + head.length);
  return src.slice(at, next === -1 ? undefined : next);
}

describe('«✅ Tarif to‘g‘ri» never vouches for a column it could not have seen (judge MR-8)', () => {
  it('the vouch waits on the China column’s list lock BEFORE it takes its read moment', () => {
    const watch = body(read('src/modules/wms/agent/tariff-watch.ts'), 'export async function confirmTariff(');
    const wait = watch.indexOf('pg_advisory_xact_lock_shared(hashtext(${tariffColumnLockKey(TRUCK_ZONE)}))');
    const readAt = watch.indexOf('const readAt = new Date();');
    expect(wait).toBeGreaterThan(-1);
    expect(readAt).toBeGreaterThan(wait);
  });

  it('the save holds the same key and writes its rows LAST, stamped with the statement’s own clock', () => {
    const save = body(read('src/modules/wms/calc/tariff-list.ts'), 'export async function saveTariffList(');
    expect(save).toContain('pg_advisory_xact_lock(hashtext(${tariffListLockKey(zone)}))');
    const insertRows = save.lastIndexOf('INSERT INTO calc_freight_tariffs');
    expect(insertRows).toBeGreaterThan(save.indexOf('INSERT INTO calc_tariff_lists'));
    expect(insertRows).toBeGreaterThan(save.indexOf('writeAudit('));
    expect(save.slice(insertRows)).toContain('clock_timestamp()');
  });
});

describe('the copy a truck bill freezes is the copy the person saw (judge MPC-9)', () => {
  it('addCostEntry compares ITS read with the posted digest; the form’s action passes it', () => {
    const service = body(read('src/modules/wms/costing/service.ts'), 'export async function addCostEntry(');
    expect(service).toMatch(/const freightDraft = await prepareFreightCopy\(input\);\s*if \(freightDraft && opts\.freightSeen && copyDigest\(freightDraft\) !== opts\.freightSeen\)/);
    expect(read('src/app/(protected)/costs/actions.ts')).toContain('freightSeen: seen ?? undefined');
  });
});

describe('one writer of the tariff (D4)', () => {
  it('the retired one-band writer, its form and its list reader are gone from src/', () => {
    const files = walk('src');
    expect(files.filter((f) => /saveTariffBand|saveTariffAction|TariffForm\b|listTariff\b|tariff-form/.test(read(f)))).toEqual([]);
  });

  it('only the list module writes the tariff tables — the rows AND the list records (judge T7)', () => {
    const writes =
      /(insert|update|delete)\((calcFreightTariffs|calcTariffLists)\)|(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+calc_(freight_tariffs|tariff_lists)/i;
    const writers = walk('src').filter((f) => !f.includes('/db/schema/') && writes.test(read(f)));
    expect(writers.sort()).toEqual(['src/modules/wms/calc/tariff-list.ts']);
    // The record table is read by the probe and the page's reader, nothing else.
    const records = walk('src').filter((f) => !f.includes('/db/schema/') && /calcTariffLists|calc_tariff_lists/.test(read(f)));
    expect(records.sort()).toEqual(['src/modules/wms/calc/tariff-list.ts', 'src/modules/wms/calc/tariff-read.ts']);
  });
});

describe('every reader of the rows makes the one lists-or-convert choice (D3, judge T7)', () => {
  it('the readers are named: two that branch on the probe, the AI watch that reads raw times by design', () => {
    const readers = walk('src')
      .filter((f) => !f.includes('/db/schema/'))
      .filter((f) => /calcFreightTariffs|calc_freight_tariffs/.test(read(f)));
    expect(readers.sort()).toEqual([
      'src/modules/wms/agent/tariff-watch.ts',
      'src/modules/wms/calc/tariff-list.ts',
      'src/modules/wms/calc/tariff-read.ts',
    ]);
    for (const f of ['src/modules/wms/calc/tariff-read.ts', 'src/modules/wms/calc/tariff-list.ts']) {
      expect(read(f), f).toContain('tariffListsReady()');
    }
    // The pricing readers read the follow (§9); the page's views read each zone's OWN lists — a follower's card never
    // shows another zone's rows under its name.
    const reader = read('src/modules/wms/calc/tariff-read.ts');
    expect(reader.match(/asLists\(history, ready\)/g)?.length).toBe(2);
    expect(body(read('src/modules/wms/calc/tariff-list.ts'), 'export async function tariffLists(')).toMatch(/ownLists\(history, ready\)/);
  });
});

describe('the zone lists (D6, judge MR-6)', () => {
  it('the choices ask the known names; a request’s own stray zone stays drawn on its select', () => {
    expect(body(read('src/modules/wms/calc/dictionaries.ts'), 'export async function tariffZones(')).toContain('.filter(isKnownTariffZone)');
    expect(read('src/modules/wms/calc/workspace.ts')).toContain(
      'zones: request.freightZone && !zones.includes(request.freightZone) ? [...zones, request.freightZone] : zones,',
    );
    expect(read('src/app/(protected)/hisoblash/[id]/calc-workspace.tsx')).toContain("t('zoneStray')");
  });
});

describe('the editor asks the save’s own questions (#513)', () => {
  it('its live check and its three warnings are the pure rule’s, and the base it builds on is posted', () => {
    const editor = read('src/app/(protected)/admin/tarif/tariff-editor.tsx');
    for (const call of ['listRefusal(', 'columnProblem(', 'laterListsHoldingReplaced(', 'unitChanges(', 'siteDiffersIn(', 'defaultUnitAt(']) {
      expect(editor, call).toContain(call);
    }
    expect(editor).toContain("baseDate: base?.date ?? ''");
    // 16 px on a phone, or iOS zooms the page when a box is tapped (#1306, judge OWN-1).
    expect(editor).toContain('max-md:!text-base');
  });
});

describe('the as-built review’s order and reach fixes (docs/TARIF-ROYXAT.md §5)', () => {
  it('the page reads every zone’s stamp BEFORE the rows — a save between the two reads is refused, not hidden (MONEY-1)', () => {
    const reader = body(read('src/modules/wms/calc/tariff-list.ts'), 'export async function tariffLists(');
    const stamps = reader.indexOf('const stamps = await allZoneStamps();');
    const rows = reader.indexOf('const raw = (await db.execute(');
    expect(stamps).toBeGreaterThan(-1);
    expect(rows).toBeGreaterThan(stamps);
    expect(reader).not.toContain('await zoneStamp(');
    // One stamp expression for the page's one read and the writers' per-zone read.
    const list = read('src/modules/wms/calc/tariff-list.ts');
    expect(list.match(/string_agg\(/g)).toHaveLength(1);
  });

  it('a move takes EVERY calculation on the old name; a correction reads its zone off the LOCKED parent (MONEY-2, MW-1)', () => {
    const rename = body(read('src/modules/wms/calc/tariff-list.ts'), 'export async function renameTariffZone(');
    const update = rename.slice(rename.indexOf('UPDATE calc_requests'));
    expect(update.slice(0, update.indexOf('RETURNING'))).not.toContain('openRequestSql');
    const recalc = body(read('src/modules/wms/calc/workspace.ts'), 'export async function recalcFromSealed(');
    expect(recalc).toContain('const parentZone = locked.freight_zone;');
    expect(recalc).toContain('freightZone: keptZone,');
    expect(recalc).not.toContain('freightZone: old.freightZone');
  });

  it('the stray card counts what the nazorat reads — sealed freight jobs, one sentence for the page and the 🗑 (MW-3)', () => {
    const list = read('src/modules/wms/calc/tariff-list.ts');
    expect(list).toContain("r.section <> 'rastamojka'");
    expect(list).toContain('EXISTS (SELECT 1 FROM calc_versions v WHERE v.request_id = r.id)');
    // …and the nazorat's own «not superseded by a sealed correction», under the alias that clause reads (MW3-COUNT).
    expect(list).toContain('AND ${measurableRequestSql()}`;');
    expect(body(list, 'export async function deleteTariffZone(')).toContain('sealedFreightJobsSql(input.zone)');
  });

  it('the nazorat reads the column of the seal’s TASHKENT day (MONEY-3)', () => {
    const actuals = read('src/modules/wms/calc/actuals.ts');
    expect(actuals).toContain('tariff: bandsAsOf(tariff, tashkentDay(new Date(String(row.sealed_at)))),');
    expect(actuals).not.toMatch(/sealed_at\)\.slice\(0, 10\)/);
  });

  it('«✏️ O‘zgartirish» on a later list edits it at its own date; the editor never re-fills on a refused date (SCREEN-1/-2)', () => {
    const page = read('src/app/(protected)/admin/tarif/page.tsx');
    const edit = page.slice(page.indexOf("openLabel={t('tariffEditList')}") - 400, page.indexOf("openLabel={t('tariffEditList')}"));
    expect(edit).toContain('startDate={f.date}');
    expect(edit).toContain('lockDate');
    const editor = read('src/app/(protected)/admin/tarif/tariff-editor.tsx');
    expect(editor).toContain('readOnly={props.lockDate}');
    expect(editor).toContain('listDateRefusal(at, props.today) === null &&');
    // The date's own words lead the live check.
    const check = editor.slice(editor.indexOf('const check = useMemo('));
    expect(check.indexOf('if (dateBad)')).toBeLessThan(check.indexOf("'badRow' in read"));
    // The rows' base is compared by content too, not only by date (SCREEN-3).
    expect(editor).toContain('listContentKey(due.bands) !== listContentKey(base.bands)');
    // An unchanged list (`tariff_same`) is known before the press — against the list in force ON THE DATE and never
    // beside the rebase panel — and Save waits for a change (SCREEN-8, fixes' SCR-R3).
    expect(editor).toContain('const same = check === null && !baseMoved && due !== null && listContentKey(bands) === listContentKey(due.bands);');
    // A refused date draws nothing about later lists or the website's rows (SCR-R4); the when-line asks it first.
    expect(editor).toContain('const later = dateBad ? [] : props.lists.filter((l) => l.date > date);');
    const when = editor.slice(editor.indexOf('const whenLine = (): string | null => {'));
    expect(when.indexOf('if (dateBad) return null;')).toBeLessThan(when.indexOf('if (replaces)'));
    // The undo's line only while the rows are still its prefill, on today (SCR-R1); the undo editor is locked to today.
    expect(editor).toContain("props.prefill && origin === 'prefill' && date === props.today && !dateBad");
    const undo = page.slice(page.indexOf('prefill={z.undo}') - 200, page.indexOf('prefill={z.undo}'));
    expect(undo).toContain('lockDate');
    expect(editor).toContain('disabled={pending || check !== null || same || baseMoved');
  });
});

describe('the fixes’ own review — sentences that say only what is true (TARIF-ROYXAT §7)', () => {
  const page = read('src/app/(protected)/admin/tarif/page.tsx');
  const del = read('src/app/(protected)/admin/tarif/tariff-delete.tsx');
  const editor = read('src/app/(protected)/admin/tarif/tariff-editor.tsx');

  it('«→ Ko‘chirish» is named only where it is drawn (SCR-R2)', () => {
    // With the follow's review (§9.7) a third arm sits between: a move blocked only by a follower's unread lists.
    expect(page).toMatch(
      /free\.length > 0\s*\? t\('tariffStraySealed', \{ n: z\.sealedJobs \}\)\s*: unblock\s*\? t\('tariffStraySealedUnblock', \{[^}]*\}\)\s*: t\('tariffStraySealedNoMove', \{ n: z\.sealedJobs \}\)/,
    );
    expect(page).toContain('canMove={free.length > 0}');
    expect(del).toContain("props.canMove\n          ? t('tariffStrayConfirmSealed', { zone: props.zone, n: props.sealedJobs })\n          : t('tariffStrayConfirmSealedNoMove'");
  });

  it('the when-line names every list before the date, and «no prices» where none is in force (SCR-R5, WL-1, WL-2)', () => {
    const when = editor.slice(editor.indexOf('const whenLine = (): string | null => {'));
    expect(when).toContain("const between = props.lists.filter((l) => l.date > props.today && l.date < date);");
    expect(when).toContain("const dates = between.map((l) => listDateLabel(l.date)).join(', ');");
    expect(when).toContain(": t('tariffFromTodayNone', { date: listDateLabel(date) });");
    expect(when).toContain(": t('tariffFutureNoteNone', { date: listDateLabel(date) });");
  });

  it('«✅ Saqlandi» only while the very list it saved stands; only a stray NAME breaks anywhere (SCR-R7/-R8, SAVED-1, WRAP-1)', () => {
    expect(editor).toContain('props.lists.some((l) => l.date === saved.date && listContentKey(l.bands) === saved.key)');
    expect(editor).toContain('setSaved({ date, key: listContentKey(read.bands) });');
    const ved = read('src/app/(protected)/hisoblash/lugatlar/page.tsx');
    expect(ved).toContain('<span className="break-all">{z.zone}</span>');
    expect(ved).not.toContain('break-all text-sm');
  });

  it('the section hint names the move only where it is drawn (MOVE-1) — and, onto a follower, what it really does (§9)', () => {
    expect(page).toMatch(
      /\{followWords\s*\? t\('tariffStrayHintFollows', \{[^}]*\}\)\s*: free\.length > 0\s*\? t\('tariffStrayHint'\)\s*: unblock\s*\? t\('tariffStrayHintUnblock', \{[^}]*\}\)\s*: t\('tariffStrayHintNoMove'\)\}/,
    );
  });

  it('the 🗑 and the move wait for a correction in flight before they count or move (MW1-RACE)', () => {
    const list = read('src/modules/wms/calc/tariff-list.ts');
    expect(list).toContain('SELECT 1 FROM calc_requests WHERE freight_zone = ${zone} FOR UPDATE');
    const del = body(list, 'export async function deleteTariffZone(');
    expect(del.indexOf('await holdJobsOn(tx, input.zone);')).toBeGreaterThan(-1);
    expect(del.indexOf('await holdJobsOn(tx, input.zone);')).toBeLessThan(del.indexOf('const open = '));
    const mv = body(list, 'export async function renameTariffZone(');
    expect(mv.indexOf('await holdJobsOn(tx, input.from);')).toBeGreaterThan(-1);
    expect(mv.indexOf('await holdJobsOn(tx, input.from);')).toBeLessThan(mv.indexOf('UPDATE calc_requests'));
    // The zone check a correction makes takes a TRANSACTION only — a pooled call there has no fence (MW1-FENCE).
    expect(read('src/modules/wms/calc/tariff-read.ts')).toContain('export async function zoneHasRows(runner: Tx, zone: string)');
    expect(read('src/modules/wms/calc/workspace.ts')).toContain('(await zoneHasRows(tx, parentZone))');
  });
});


describe('Horgos reads Kashgar’s column — the halves only source can show (docs/TARIF-ROYXAT.md §9)', () => {
  it('the follow is applied in the ONE place every pricing reader goes through, and named nowhere else', () => {
    const rule = read('src/modules/wms/calc/tariff-rule.ts');
    expect(body(rule, 'export function asLists(')).toContain('return withFollowers(ownLists(history, ready));');
    const files = walk('src');
    expect(files.filter((f) => /\bwithFollowers\(/.test(read(f)))).toEqual(['src/modules/wms/calc/tariff-rule.ts']);
    expect(files.filter((f) => /\bTARIFF_ZONE_FOLLOWS\b/.test(read(f))).sort()).toEqual([
      'src/modules/wms/calc/tariff-rule.ts',
      'src/modules/wms/calc/tariff-seed.ts',
    ]);
  });

  it('a move target is a known name with no row at all — the move’s own `tariff_zone_taken` question', () => {
    expect(read('src/app/(protected)/admin/tarif/page.tsx')).toContain('const free = known.filter((z) => !z.ownRows);');
  });

  it('the one-press copy (b) is gone: no prop, no origin, no button, no words', () => {
    for (const f of ['src/app/(protected)/admin/tarif/page.tsx', 'src/app/(protected)/admin/tarif/tariff-editor.tsx']) {
      expect(read(f), f).not.toContain('copyFrom');
    }
    expect(read('src/app/(protected)/admin/tarif/tariff-editor.tsx')).not.toContain("'copy'");
    expect(walk('src').filter((f) => read(f).includes('tariff-edit-copy'))).toEqual([]);
    for (const loc of ['ru', 'uz', 'zh-CN', 'en']) {
      const calc = JSON.parse(readFileSync(`messages/${loc}.json`, 'utf8')).calc as Record<string, unknown>;
      expect(Object.keys(calc).filter((k) => k.startsWith('tariffCopy')), loc).toEqual([]);
    }
  });

  it('the bot’s zone buttons, when the tariff cannot be read, still offer the followers of the seeded columns', () => {
    const kb = body(read('src/modules/platform/telegram/calc-keyboards.ts'), 'export async function pricedZonesNow(');
    expect(kb).toContain("await import('../../wms/calc/tariff-rule')");
    expect(kb).toContain('...OWNER_TARIFF_ZONES.flatMap(followersOf)');
  });

  it('a follower’s unread list may be removed whatever its date — never any other list of the past', () => {
    const del = body(read('src/modules/wms/calc/tariff-list.ts'), 'export async function deleteTariffList(');
    expect(del).toContain('const unread = follows !== null && date >= follows.from;');
    expect(del).toContain("if (date <= today && !unread) throw new CalcError('tariff_past');");
  });
});

describe('the review of the follow as built (docs/TARIF-ROYXAT.md §9.7)', () => {
  const page = read('src/app/(protected)/admin/tarif/page.tsx');

  it('the move is blocked by a follower’s unread lists only when they are ALL it holds — said with its cure (MH-R1 / SCR-2)', () => {
    expect(page).toContain('free.length === 0 ? (known.find((z) => z.follows && z.ownRows && z.past.length === 0) ?? null) : null;');
    expect(page).toMatch(/unblock\s*\? t\('tariffStraySealedUnblock', \{ n: z\.sealedJobs, to: zoneLabel\(unblock\.zone\) \}\)/);
  });

  it('«delete them» is said only where the 🗑 is drawn (W-STALE-SERVER-UNREAD-WORDS)', () => {
    expect(page).toContain("{ready ? <> {t('tariffFollowsUnreadDelete')}</> : null}");
  });

  it('the follow sentence comes AFTER the job links its colon introduces (SCR-5)', () => {
    const jobs = page.slice(page.indexOf('data-testid={`tariff-stray-jobs-${z.zone}`}'));
    expect(jobs.indexOf('z.openJobs.map(')).toBeGreaterThan(-1);
    expect(jobs.indexOf("t('tariffStrayJobsFollows'")).toBeGreaterThan(jobs.indexOf('z.openJobs.map('));
  });

  it('the page, the move’s confirm and the read-out ask ONE judgement each (#513, T-1 / T-2)', () => {
    expect(page).toContain('moveOntoFollower([], z.sealedDays, followTarget.follows.from).sealedFrom');
    expect(read('src/app/(protected)/admin/tarif/tariff-delete.tsx')).toContain('moveOntoFollower(props.listDates, props.sealedDays, f.from)');
    const script = readFileSync('scripts/tarif-royxat.ts', 'utf8');
    expect(script).toContain('sealOnColumn(');
    expect(script).toContain('moveOntoFollower(');
    expect(script).not.toContain('bandsAsOf(');
  });

  it('no comment still says Horgos waits on his own rows (MH-R3)', () => {
    for (const f of ['src/modules/wms/calc/zone-guess.ts', 'src/modules/platform/telegram/staff-bot.ts']) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toContain('priceable only once he types its rows');
      expect(text, f).not.toContain('which HE prices on /admin/tarif');
      expect(text, f).not.toContain('drawn only once he has');
    }
  });
});
