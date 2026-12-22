import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ISSUABLE_STATUSES } from '@/modules/wms/issue/shelf';

/**
 * The counter's list and the press must agree about «issuable», and the
 * list's phone numbers must not be reachable by anyone who cannot hand cargo
 * over at that warehouse. Neither is visible in behaviour: a list built on a
 * wider predicate renders perfectly and opens onto cartons the server then
 * refuses, and an ungated route answers every logged-in browser with the same
 * JSON the screen shows.
 */
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const read = (path: string) => strip(readFileSync(path, 'utf8'));
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });

const SCREEN = 'src/app/(protected)/issue/issue-screen.tsx';

describe('the handover list', () => {
  it('and everything behind the counter read ONE definition of issuable', () => {
    // REWRITTEN with docs/YUK-BERISH.md §2: the box list's route restates
    // nothing any more — the list, the person's cargo and the press all read
    // `issue/shelf.ts` — so the fence walks everything the counter is made of
    // instead of naming one route.
    expect([...ISSUABLE_STATUSES]).toEqual(['ready_for_pickup', 'in_stock']);
    const counter = [
      ...walk('src/modules/wms/issue'),
      ...walk('src/app/(protected)/issue'),
      ...walk('src/app/api/issue'),
      // The counter's ⚠ about a compensated carton asks about the same shelf.
      'src/modules/wms/finance/compensation.ts',
    ];
    const pair = /'ready_for_pickup'\s*,\s*'in_stock'|'in_stock'\s*,\s*'ready_for_pickup'/;
    expect(counter.filter((file) => pair.test(read(file)))).toEqual(['src/modules/wms/issue/shelf.ts']);
    // …and the three readers of the shelf are the shelf's own function.
    for (const file of ['src/modules/wms/issue/parties.ts', 'src/modules/wms/issue/counter.ts']) {
      expect(read(file), file).toMatch(/issuableShelf\(db, warehouseId, /);
    }
    const lock = read('src/modules/wms/issue/service.ts');
    expect(lock.match(/b\.status IN \$\{ISSUABLE_SQL\}/g), 'the lock and the read after it').toHaveLength(2);
  });

  it('is gated on scan.issue AT the warehouse it names', () => {
    const route = read('src/app/api/issue/parties/route.ts');
    // The pair, not the permission alone: a uuid in the address bar must not
    // read another warehouse's customers and their phone numbers (#514).
    expect(route).toMatch(/authorize\('scan\.issue',\s*\{\s*warehouseId/);
    expect(route, 'a private list must not be cached').toContain('no-store');
  });

  it('never offers unclaimed cargo as somebody to hand over to', () => {
    // It is a LINK to the prixod. Opening it as a person would put the screen
    // into a state with no client to bill and nobody to sign.
    const screen = read(SCREEN);
    const at = screen.indexOf('data-testid="issue-unclaimed"');
    expect(at, 're-anchor: the unclaimed section').toBeGreaterThan(0);
    const end = screen.indexOf('</section>', at);
    expect(end).toBeGreaterThan(at);
    const section = screen.slice(at, end);
    expect(section).toContain('href={`/receipts/${row.receiptId}`}');
    expect(section, 'the unclaimed row must not be a button').not.toMatch(/<button|setOpen\(|onClick/);
  });

  it('asks ONE door whether a prixod may be read', () => {
    /**
     * The rule itself is proven behaviourally in
     * `tests/integration/receipt-door.integration.test.ts` — it had to be,
     * because this file's first version asserted the helper's NAME and stayed
     * green when the call was wrapped in `false &&` (#166, and #531: a rule
     * living inside a server component can only be grepped for). All that is
     * left here is that the page delegates and states nothing itself.
     */
    const page = read('src/app/(protected)/receipts/[id]/page.tsx');
    expect(page).toContain('mayReadReceipt(actor,');
    expect(page, 'the page must not restate the scope rule').not.toMatch(
      /inScope\(actor, receipt\.warehouseId\)|batches\.originWarehouseId/,
    );
  });

  it('clears the list when the warehouse changes, refuses a late answer, and names a failure', () => {
    /**
     * The operator reads a name off this list before handing cargo over, so
     * the PREVIOUS warehouse's customers, phone numbers and counts must never
     * stand under the new warehouse's heading — not while the new list is on
     * its way, not when it fails, and not when the old warehouse's slow answer
     * arrives last (#975).
     *
     * Source-shape because the subject is a client screen: a behavioural
     * oracle needs a browser with a failing network mid-switch, which is a
     * fixture, not a test (#531's trade). What it pins is mechanical — the
     * clears before the switch, the stale-answer counter, and that neither
     * failure is silent.
     */
    const screen = read(SCREEN);
    const between = (from: string, to: string) => {
      const start = screen.indexOf(from);
      expect(start, `re-anchor: ${from}`).toBeGreaterThan(-1);
      const end = screen.indexOf(to, start + from.length);
      expect(end, `re-anchor: ${to}`).toBeGreaterThan(start);
      return screen.slice(start, end);
    };
    const change = between('function switchWarehouse(', '\n  }');
    const moved = change.indexOf('setWarehouseId(id)');
    expect(moved).toBeGreaterThan(-1);
    for (const clear of ['setShelf(null)', 'setFailed(null)', 'setChip(null)', "setQuery('')", 'setOpen(null)']) {
      const at = change.indexOf(clear);
      expect(at, clear).toBeGreaterThan(-1);
      expect(at, `${clear} must run BEFORE the warehouse moves`).toBeLessThan(moved);
    }
    // The select reaches the state through that function alone.
    expect(screen).toContain('onChange={(e) => switchWarehouse(e.target.value)}');
    expect(screen.match(/setWarehouseId\(/g)).toHaveLength(1);

    // An answer about a lost press is not drawn under another warehouse either,
    // and a late one asks about the warehouse on the screen now.
    const settle = between('const settle = useCallback(', '}, []);');
    expect(settle).toContain('const elsewhere = () => gone.current || inside.current || here.current !== at;');
    expect(settle.indexOf('if (elsewhere()) return;', settle.indexOf('await res.json()'))).toBeLessThan(settle.indexOf('dropPending('));
    expect(change.indexOf('here.current = id;')).toBeGreaterThan(-1);
    expect(between('onLate={() => {', '}}')).toContain('void load(here.current);');
    expect(screen).toContain('.filter((row) => row.at === warehouseId)');

    const load = between('const load = useCallback(', '}, [settle]);');
    expect(load).toContain('const mine = ++asked.current;');
    // Every write of the answer stands behind «is this still the question»…
    expect(load.indexOf('if (mine !== asked.current) return;')).toBeGreaterThan(-1);
    expect(load.indexOf('if (mine !== asked.current) return;')).toBeLessThan(load.indexOf('setFailed('));
    expect(load.indexOf('if (mine !== asked.current) return;')).toBeLessThan(load.indexOf('setShelf('));
    // …and both ways it can fail reach the screen.
    expect(load, 'a refused response returned in silence').toContain('setFailed(data ? null : String(res.status))');
    expect(load, 'a thrown fetch was swallowed').toMatch(/catch \{\s*if \(mine === asked\.current\) setFailed\('offline'\);/);
    expect(screen).toContain("{failed === 'offline' ? t('listOffline') : t('listFailed', { code: failed })}");
    // The sentence exists in every bundle or the screen throws at render.
    for (const locale of ['uz', 'ru', 'en', 'zh-CN']) {
      const bundle = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as {
        issue: Record<string, string>;
      };
      expect(bundle.issue.listOffline, `${locale} has no listOffline`).toBeTruthy();
      expect(bundle.issue.listFailed, `${locale} has no listFailed`).toContain('{code}');
    }
  });

  it('one person open = that person alone on the screen, remounted per person and warehouse', () => {
    // The numbers typed for one customer must not survive into the next: the
    // list is not drawn beside an open person, and the person's component is
    // keyed on whose cargo it is and where.
    const screen = read(SCREEN);
    const opened = screen.indexOf('if (open) {');
    expect(opened).toBeGreaterThan(-1);
    const branch = screen.slice(opened, screen.indexOf('\n  }', opened));
    expect(branch).toMatch(/return \(\s*<CounterPerson/);
    expect(branch).toContain('key={`${warehouseId}|${open.key}`}');
    expect(screen.indexOf('data-testid="issue-party"')).toBeGreaterThan(opened + branch.length);
  });
});
