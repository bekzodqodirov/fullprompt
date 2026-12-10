import 'dotenv/config';

/**
 * «01.01.2027 repetitsiyasi» — READ-ONLY, on the server, any day before the website's truck table ends
 * (stage 4 «Sana», docs/ai-toliq/qurish/STAGE-4-6.md P6; DECISIONS #1880):
 *
 *   docker compose run --rm migrate pnpm exec tsx scripts/agent-tariff-rehearsal.ts
 *
 * Deliberately NOT a package.json script (#1228). It prices twenty sample loads twice with the AI's own arithmetic
 * (`truckEstimate`, the tool and the re-price's one function): on the website's LAST day (31.12.2026) and on the
 * FIRST day after it, when /admin/tarif's China column alone is the price. Per load: the figure, the unit, the days
 * or the refusal, and whether it moved. Then the one question the morning turns on: will the first priced reply of
 * 01.01 wait for his ✅ (`tariffUnconfirmed` judged at 10:00 Tashkent that day), and if so, what lifts it — a list
 * dated 01.01 pre-vouched on «Suhbatlar → AI sotuvchi», or no change at all. Read to him before the date.
 *
 * Every session starts READ ONLY (`default_transaction_read_only`), so nothing here can write.
 */

function readOnlyUrl(url: string | undefined): string {
  const base = url ?? 'postgres://postgres@127.0.0.1:5432/gsr_dev';
  return `${base}${base.includes('?') ? '&' : '?'}default_transaction_read_only=on`;
}

const dmy = (day: string) => day.split('-').reverse().join('.');

async function main() {
  process.env.DATABASE_URL = readOnlyUrl(process.env.DATABASE_URL);
  const { pgClient } = await import('../src/modules/platform/db/client');
  const { tariffFor } = await import('../src/modules/wms/calc/tariff-read');
  const { belowTruckMinimumFacts } = await import('../src/modules/wms/agent/tools');
  const { rehearse, rehearsalDays, answerWords } = await import('../src/modules/wms/agent/tariff-rehearsal');
  const { tariffUnconfirmed, nextTariffPrevouch, tariffFingerprintFor } = await import(
    '../src/modules/wms/agent/tariff-watch'
  );
  const { readSendCaps } = await import('../src/modules/wms/agent/send-caps');
  const { readAutoConfig, priceActArmedOf } = await import('../src/modules/wms/agent/auto-send');
  try {
    const { last, first } = rehearsalDays();
    console.log(`YO‘LKIRA REPETITSIYASI — ${dmy(last)} va ${dmy(first)} · faqat o‘qish, hech narsa o‘zgarmaydi`);
    const lastBands = await tariffFor(last);
    const firstBands = await tariffFor(first);
    const cn = (b: typeof lastBands) => b.filter((x) => x.zone === 'cn').length;
    console.log(`  Xitoy ustuni: ${dmy(last)} da ${cn(lastBands)} qator · ${dmy(first)} da ${cn(firstBands)} qator`);
    const same = (await tariffFingerprintFor(last)) === (await tariffFingerprintFor(first));
    console.log(`  ${same ? 'Ustun ikki kunda bir xil.' : `⚠ ${dmy(first)} dan Xitoy ustuni BOSHQA (yangi ro‘yxat kuchga kiradi).`}`);

    const rows = rehearse({
      lastBands,
      firstBands,
      belowMinimum: (l) => belowTruckMinimumFacts({ weightKg: l.kg, volumeM3: l.m3 }),
    });
    const mark: Record<(typeof rows)[number]['verdict'], string> = {
      same: '=',
      moved: '≠ O‘ZGARDI',
      lost: '⚠ 01.01 dan NARX YO‘Q',
      gained: '+ 01.01 dan narx bor',
      refused: 'ikki kunda ham rad',
      minimum: 'minimal',
    };
    console.log('');
    rows.forEach((r, i) => {
      console.log(`${String(i + 1).padStart(2)}. ${r.kg} kg · ${r.m3} kub · ${Math.round(r.kg / r.m3)} kg/m³ — ${mark[r.verdict]}`);
      console.log(`    ${dmy(last)}: ${answerWords(r.last)}`);
      console.log(`    ${dmy(first)}: ${answerWords(r.first)}`);
    });
    const count = (v: string) => rows.filter((r) => r.verdict === v).length;
    console.log(
      `\nJAMI: bir xil ${count('same')} · o‘zgargan ${count('moved')} · 01.01 dan narxsiz ${count('lost')} · ` +
        `01.01 dan narxli ${count('gained')} · rad ${count('refused')} · minimal ${count('minimum')}`,
    );

    // The morning's one question: does the first priced reply of 01.01 wait for him?
    const morning = new Date(`${first}T05:00:00Z`); // 10:00 Tashkent
    const caps = await readSendCaps();
    const auto = await readAutoConfig();
    const holds = await tariffUnconfirmed(morning);
    const ahead = await nextTariffPrevouch(new Date());
    console.log('');
    console.log(`«Narx» o‘zi ketishi: ${priceActArmedOf(auto) ? 'YOQILGAN' : 'o‘chiq (narxli javoblar baribir ✅ ni kutadi)'}`);
    console.log(
      `Oxirgi «✅ Tarif to‘g‘ri»: ${caps.tariffConfirmedAt ? caps.tariffConfirmedAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'hech qachon'}`,
    );
    if (holds) {
      console.log(`⚠ ${dmy(first)} ertalab birinchi narxli javob KUTADI — sizning ✅ ingizni.`);
      if (ahead && ahead.day <= first && !ahead.vouched) {
        console.log(
          `  Yechim: «Suhbatlar → AI sotuvchi» sahifasida «✅ ${dmy(ahead.day)} dagi tarif to‘g‘ri» ni hozir bosing.`,
        );
      } else {
        console.log('  Yechim: «/admin/tarif» Xitoy ustunini tekshirib, «✅ Tarif to‘g‘ri» ni bosing.');
      }
    } else {
      console.log(`✓ ${dmy(first)} ertalab narxli javoblar ✅ kutmaydi (ustun tasdiqlangan yoki oldindan tasdiqlangan).`);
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
