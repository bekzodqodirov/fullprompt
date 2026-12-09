import 'dotenv/config';
import { readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * «Yo'lkira tarifi qanday turibdi» — READ-ONLY, on the server after the 0154 deploy (docs/TARIF-ROYXAT.md §4):
 *
 *   docker compose run --rm migrate pnpm exec tsx scripts/tarif-royxat.ts
 *
 * Deliberately NOT a package.json script (#1228). It prints, per zone, every LIST 0154 made of his rows: the date,
 * how many bands, whether the column is whole, and which lists are dated AHEAD — a row typed ahead before 0154 is
 * now a whole list on its date, and a correction saved from today does not reach past it (judge MPC-1). Zones the
 * app does not know are listed too (judge MR-6 / OWN-6): his Horgos prices may stand under another spelling, and
 * the page offers «→ Ko‘chirish» for them. Read to him before he edits the column.
 *
 * Every session starts READ ONLY (`default_transaction_read_only`), so nothing here can write.
 */

function readOnlyUrl(url: string | undefined): string {
  const base = url ?? 'postgres://postgres@127.0.0.1:5432/gsr_dev';
  return `${base}${base.includes('?') ? '&' : '?'}default_transaction_read_only=on`;
}

function repoMigrations(): number | null {
  try {
    return readdirSync(path.join(process.cwd(), 'src', 'modules', 'platform', 'db', 'migrations')).filter((f) =>
      f.endsWith('.sql'),
    ).length;
  } catch {
    return null;
  }
}

async function main() {
  process.env.DATABASE_URL = readOnlyUrl(process.env.DATABASE_URL);
  const { pgClient, db } = await import('../src/modules/platform/db/client');
  const { sql } = await import('drizzle-orm');
  const { tashkentDay } = await import('../src/modules/platform/time/tashkent');
  const { tariffLists } = await import('../src/modules/wms/calc/tariff-list');
  const { listDateLabel } = await import('../src/modules/wms/calc/tariff-rule');
  try {
    const today = tashkentDay();
    console.log('YO‘LKIRA TARIFI — faqat o‘qish, hech narsa o‘zgarmaydi');
    const [ledger] = (await db.execute(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`)) as unknown as {
      n: number;
    }[];
    const repo = repoMigrations();
    console.log(`  bugun: ${listDateLabel(today)} · migratsiyalar: ${ledger?.n ?? '?'}${repo === null ? '' : ` (repoda ${repo})`}`);
    const { ready, zones } = await tariffLists(today);
    if (!ready) {
      console.log('  ⚠ 0154 hali qo‘llanmagan — avval `docker compose run --rm migrate`, keyin qayta yurgizing.');
    }
    const problem = (p: { kind: string; from?: number; to?: number | null; at?: number } | null) =>
      !p
        ? 'to‘liq'
        : p.kind === 'overlap'
          ? `⚠ ${p.at} kg/m³ ikki qatorda`
          : p.kind === 'gap'
            ? p.to === null
              ? `⚠ ${p.from} kg/m³ dan yuqori narxsiz`
              : `⚠ ${p.from}–${p.to} kg/m³ narxsiz`
            : '⚠ narx yo‘q';
    for (const z of zones) {
      const all = [...z.past.slice().reverse(), ...(z.current ? [z.current] : []), ...z.future];
      console.log(`\n${z.known ? '' : '⚠ RO‘YXATDA YO‘Q: '}${z.zone} — ${all.length} ta ro‘yxat`);
      if (!z.known && z.openJobs.length > 0) console.log(`  ochiq hisob-kitoblar shu yo‘nalishda: ${z.openJobs.length} ta`);
      for (const l of all) {
        const when = l.date > today ? 'KELAJAK' : z.current && l.date === z.current.date ? 'HOZIR AMALDA' : 'tarix';
        console.log(`  • ${listDateLabel(l.date)} dan · ${l.bands.length} qator · ${problem(l.problem)} · ${when}`);
      }
      if (z.future.length > 0) {
        console.log(
          `  Diqqat: bugundan saqlangan tuzatish ${listDateLabel(z.future[0]!.date)} dan ishlamaydi — o‘sha ro‘yxatni ham ✏️ bilan tuzating.`,
        );
      }
    }
    console.log('\nREAD ONLY — hech narsa o‘zgartirilmadi.');
  } finally {
    await pgClient.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
