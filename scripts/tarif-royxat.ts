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
 * A zone that FOLLOWS another (docs/TARIF-ROYXAT.md §9 — Horgos reads Kashgar's column from 09.12.2026) is printed as
 * such: whose column it reads, its own lists that still price the days before the follow, the ones the follow
 * outranks (never read), and how many of its seals since the follow's date were NOT made from the column it reads now
 * (a seal the old code made from its own prices) — the nazorat re-reads those against the source. A count of seals is
 * a count of current versions of jobs no sealed correction superseded (the nazorat's own set), compared with the
 * column on each seal's Tashkent day — never a bare count of rows (review MH-2 / W3).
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
  const { listDateLabel, moveOntoFollower, sealOnColumn } = await import('../src/modules/wms/calc/tariff-rule');
  const { tariffHistory } = await import('../src/modules/wms/calc/tariff-read');
  const { currentVersionSql, measurableRequestSql } = await import('../src/modules/wms/calc/version-set');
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
    const history = await tariffHistory();
    // The seals on a zone from a day on whose stored band is not a band of the column that zone reads on its seal day,
    // as the tariff stands NOW (`sealOnColumn` — review MH-R4 / T-2: one pure, tested judgement).
    const sealedOffColumn = async (zone: string, from: string): Promise<{ all: number; off: number }> => {
      const rows = (await db.execute(sql`
        SELECT ((v.sealed_at AT TIME ZONE 'Asia/Tashkent')::date)::text AS day,
               v.freight_band_min::float8 AS min, v.freight_rate::float8 AS rate, v.freight_per_kg AS per_kg
          FROM calc_requests r JOIN calc_versions v ON v.request_id = r.id
         WHERE r.freight_zone = ${zone} AND r.section <> 'rastamojka' AND ${currentVersionSql()}
           AND ${measurableRequestSql()}
           AND (v.sealed_at AT TIME ZONE 'Asia/Tashkent')::date >= ${from}::date`)) as unknown as {
        day: string;
        min: number | null;
        rate: number | null;
        per_kg: boolean | null;
      }[];
      const off = rows.filter((v) => !sealOnColumn({ day: v.day, min: v.min, rate: v.rate, perKg: v.per_kg }, history, zone)).length;
      return { all: rows.length, off };
    };
    const free = zones.filter((z) => z.known && !z.ownRows);
    const followTarget = free.length === 1 ? free[0]!.follows : null;
    // The page's own «unblock» state (review MH-R1): no move target, and a follower holds only lists the follow outranks.
    const unblock = free.length === 0 ? (zones.find((z) => z.known && z.follows && z.ownRows && z.past.length === 0) ?? null) : null;
    for (const z of zones) {
      if (z.follows) {
        const from = listDateLabel(z.follows.from);
        console.log(`\n${z.zone} — «${z.follows.zone}» ustunidan o‘qiydi, ${from} dan («${z.follows.zone}» narxi o‘zgarsa, bu ham o‘zgaradi)`);
        for (const l of z.past.slice().reverse()) {
          console.log(`  • ${listDateLabel(l.date)} dan · ${l.bands.length} qator · o‘z narxi · faqat ${from} gacha bo‘lgan kunlar uchun (tarix)`);
        }
        for (const l of z.unread) {
          console.log(`  • ${listDateLabel(l.date)} dan · ${l.bands.length} qator · O‘QILMAYDI (${from} dan «${z.follows.zone}» narxi) — sahifada 🗑`);
        }
        const seals = await sealedOffColumn(z.zone, z.follows.from);
        // What is measured, said as such (review MH-R4 / W-READOUT-OFF-WORDS): the stored band is not in the column as it
        // reads that day NOW — a seal the old code made from Horgos's own prices, or one whose day's column was re-saved.
        console.log(
          `  ${from} dan boshlab muhrlangan yo‘lkira hisob-kitoblari: ${seals.all} ta; ulardan bandi hozirgi «${z.follows.zone}» ustunida (o‘sha kun uchun) yo‘qlari: ${seals.off} ta${seals.off > 0 ? ' — eski kod Horgosning o‘z narxi bilan muhrlagan yoki o‘sha kuni narx keyin qayta saqlangan; ularning nazorat tekshiruvi hozirgi ustun bilan o‘qiladi' : ''}`,
        );
        if (unblock && unblock.zone === z.zone) {
          console.log(`  Diqqat: shu ishlatilmaydigan ro‘yxatlar xato yozilgan yo‘nalishni «→ Ko‘chirish»ni to‘sib turibdi — sahifada 🗑 bilan o‘chirsangiz (narx o‘zgarmaydi), ko‘chirish chiqadi.`);
        }
        continue;
      }
      const all = [...z.past.slice().reverse(), ...(z.current ? [z.current] : []), ...z.future];
      console.log(`\n${z.known ? '' : '⚠ RO‘YXATDA YO‘Q: '}${z.zone} — ${all.length} ta ro‘yxat`);
      if (!z.known && z.openJobs.length > 0) console.log(`  ochiq hisob-kitoblar shu yo‘nalishda: ${z.openJobs.length} ta`);
      if (z.followedBy.length > 0) console.log(`  shu narx bilan yana hisoblanadi: ${z.followedBy.join(', ')}`);
      if (!z.known && followTarget) {
        const move = moveOntoFollower(all.map((l) => l.date), z.sealedDays, followTarget.from);
        console.log(
          `  ko‘chirilsa: ${move.kept.length} ta ro‘yxat ${listDateLabel(followTarget.from)} gacha bo‘lgan kunlar uchun qoladi, ${move.unread.length} tasi ishlatilmaydi; ${move.sealedFrom} ta muhrlangan hisobning nazorat tekshiruvi «${followTarget.zone}» narxi bilan o‘qiladi`,
        );
      }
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
