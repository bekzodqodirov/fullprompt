import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The counter's rules that no behaviour can see (docs/YUK-BERISH.md): that
 * cargo leaves a warehouse through ONE function, that the gates his 1b/2b
 * took out are gone and not merely unreachable, that a phone never counts
 * from a cached shelf, and that every refusal of a service has a sentence on
 * the screen that receives it — a code outside a map of eight WAS the bug
 * («Xatolik», 2026-12-22).
 *
 * Read with TypeScript's own parser wherever a shape is asked about: the
 * comments of these files talk about every name below.
 */

const ROOT = process.cwd();
const ISSUE_SERVICE = 'src/modules/wms/issue/service.ts';
const PERSON = 'src/app/(protected)/issue/counter-person.tsx';
const RETURN_FORM = 'src/app/(protected)/issue/berilgan/return-form.tsx';
const TRUCK_COUNT = 'src/app/(protected)/issue/mashina/[id]/truck-count.tsx';
const TRUCK_PAGE = 'src/app/(protected)/issue/mashina/[id]/page.tsx';
const ACTIONS = 'src/app/(protected)/issue/actions.ts';

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const files: string[] = (function walk(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walk(path);
    return /\.tsx?$/.test(entry.name) ? [relative(ROOT, join(ROOT, path))] : [];
  });
})('src');

const parsed = new Map<string, ts.SourceFile>();
function parse(path: string): ts.SourceFile {
  const known = parsed.get(path);
  if (known) return known;
  const source = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  parsed.set(path, source);
  return source;
}
function each(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => each(child, visit));
}
function find<T extends ts.Node>(node: ts.Node, is: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  each(node, (at) => {
    if (is(at)) found.push(at);
  });
  return found;
}
/** The code without its comments: what the compiler sees, printed back. */
const codeOf = (path: string) => ts.createPrinter({ removeComments: true }).printFile(parse(path));

/** The function a node stands in — «where is this written», by name. */
function functionAround(node: ts.Node): string | null {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name) return at.name.text;
  }
  return null;
}
function functionNamed(path: string, name: string): ts.FunctionDeclaration {
  const found = find(parse(path), ts.isFunctionDeclaration).find((fn) => fn.name?.text === name);
  if (!found) throw new Error(`${path} has no function ${name}`);
  return found;
}
/** Every `<name>: '<value>'` an object literal says, anywhere under src. */
function saying(name: string, value: string): { file: string; fn: string | null }[] {
  return files.flatMap((file) =>
    read(file).includes(value)
      ? find(parse(file), ts.isPropertyAssignment)
          .filter((p) => p.name.getText() === name && ts.isStringLiteralLike(p.initializer) && p.initializer.text === value)
          .map((p) => ({ file, fn: functionAround(p) }))
      : [],
  );
}
/** The members of `type X = 'a' | 'b' | Other` — literals only, in their own file. */
function unionOf(path: string, name: string): string[] {
  const alias = find(parse(path), ts.isTypeAliasDeclaration).find((type) => type.name.text === name);
  if (!alias) throw new Error(`${path} has no type ${name}`);
  return find(alias.type, ts.isLiteralTypeNode).flatMap((type) => (ts.isStringLiteral(type.literal) ? [type.literal.text] : []));
}

describe('cargo leaves a warehouse through one function', () => {
  it('only issueCargo writes a handover to a client, and an «issued» movement', () => {
    expect(files.length, 'the walk found no source').toBeGreaterThan(500);
    const writer = [{ file: ISSUE_SERVICE, fn: 'handOver' }];
    expect(saying('kind', 'issued_to_client')).toEqual(writer);
    // …and the books' own correction: a carton a COUNT wrote out is standing in
    // a loader's hands, so another of its lot is written out in its place, under
    // the handover that already exists. It moves no number and mints no handover.
    const swap = { file: 'src/modules/wms/issue/counted-out-swap.ts', fn: 'takeBackCountedOut' };
    expect(saying('cause', 'issued')).toEqual([swap, ...writer]);
    expect(saying('statusReason', 'issued_to_client')).toEqual([swap, ...writer]);
  });

  it('the correction is the loading phone’s alone', () => {
    const callers = files.filter((file) => read(file).includes('takeBackCountedOut(') && find(parse(file), ts.isCallExpression).some((c) => c.expression.getText() === 'takeBackCountedOut'));
    expect(callers).toEqual(['src/modules/wms/scanning/service.ts']);
  });

  it('…and the part that writes them is called from issueCargo alone', () => {
    // Exported, or called from a second place, it would be a door beside the
    // lock, the press id and the «changed» check.
    const part = functionNamed(ISSUE_SERVICE, 'handOver');
    expect(part.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false).toBe(false);
    const callers = find(parse(ISSUE_SERVICE), ts.isCallExpression)
      .filter((call) => call.expression.getText() === 'handOver')
      .map(functionAround);
    expect(callers).toEqual(['issueCargo']);
  });

  it('the handover table has two writers: this one, and a parcel going back to its sender', () => {
    const inserts = files.filter((file) => /\.insert\(\s*handovers\s*\)/.test(read(file)) && /\.insert\(\s*handovers\s*\)/.test(codeOf(file)));
    expect(inserts.sort()).toEqual([ISSUE_SERVICE, 'src/modules/wms/unclaimed/return.ts']);
    // …and no raw statement hands cargo over, where the walk above is blind.
    // (The road plan writes `plan_approved` movements that way, and nothing else.)
    const raw = files.flatMap((file) =>
      /INSERT\s+INTO\s+(handovers|box_movements)\b/i.test(read(file))
        ? find(parse(file), ts.isTaggedTemplateExpression)
            .map((sql) => sql.getText())
            .filter((text) => /INSERT\s+INTO\s+(handovers|box_movements)\b/i.test(text))
            .map((text) => ({ file, issues: /handovers|'issued'|issued_to_client/.test(text) }))
        : [],
    );
    expect(raw.length, 'the raw statements were not found').toBeGreaterThan(0);
    expect(raw.filter((statement) => statement.issues)).toEqual([]);
  });

  it('the screen hands cargo over through that function, and the action adds no rule of its own', () => {
    const called = (path: string, name: string) =>
      read(path).includes(`${name}(`)
        ? find(parse(path), ts.isCallExpression).filter((call) => call.expression.getText() === name).length
        : 0;
    expect(called(ACTIONS, 'issueCargo')).toBe(1);
    expect(files.filter((file) => file !== ISSUE_SERVICE && called(file, 'issueCargo') > 0)).toEqual([ACTIONS]);
  });
});

describe('the retired gates (his 1b, 2b)', () => {
  const RETIRED = /\b(issueBoxes|requestIssueApproval|decideIssueApproval|counterDebtRelease|mayOverridePrice|debt_note_required)\b/g;
  const named = (text: string) => [...new Set(text.match(RETIRED) ?? [])];

  it('no code under src still knows them', () => {
    const left = files.flatMap((file) =>
      named(read(file)).length > 0 ? named(codeOf(file)).map((name) => `${file}: ${name}`) : [],
    );
    expect(left).toEqual([]);
  });

  it('and no comment sends its reader to one', () => {
    // «The gate inside `issueBoxes`» is a sentence about a gate that does not
    // exist: the next person looks for the rule, and writes it again.
    expect(files.flatMap((file) => named(read(file)).map((name) => `${file}: ${name}`))).toEqual([]);
  });
});

describe('the counter never reads from the phone’s cache', () => {
  const sw = parse('src/app/sw.ts');
  const rules = find(sw, ts.isObjectLiteralExpression).filter((rule) =>
    rule.properties.some((p) => p.name?.getText() === 'matcher'),
  );
  const property = (rule: ts.ObjectLiteralExpression, name: string) =>
    (rule.properties.find((p) => p.name?.getText() === name) as ts.PropertyAssignment).initializer;

  /** The worker’s own matcher, RUN: a prefix that merely stands in a comment matches nothing. */
  const neverCached = (pathname: string, sameOrigin = true): boolean =>
    rules
      .filter((rule) => /^new NetworkOnly\(/.test(property(rule, 'handler').getText()))
      .some((rule) => {
        const matcher = new Function(`return (${property(rule, 'matcher').getText()});`)() as (at: unknown) => unknown;
        return !!matcher({ url: { pathname }, sameOrigin });
      });

  it('«/api/issue/» answers from the network, or not at all', () => {
    for (const path of ['/api/issue/parties', '/api/issue/list', '/api/version']) {
      expect([path, neverCached(path)]).toEqual([path, true]);
    }
    // The rule is about these addresses, not about everything: the rest keeps working offline.
    for (const path of ['/issue', '/api/issue', '/api/batches/x/planned', '/api/stock']) {
      expect([path, neverCached(path)]).toEqual([path, false]);
    }
    expect(neverCached('/api/issue/list', false)).toBe(false);
  });

  it('and stands before the defaults, which would cache it first', () => {
    const list = find(sw, ts.isPropertyAssignment).find((p) => p.name.getText() === 'runtimeCaching')!.initializer;
    const order = (list as ts.ArrayLiteralExpression).elements.map((el) => (ts.isSpreadElement(el) ? '...defaults' : 'rule'));
    expect(order.indexOf('rule')).toBe(0);
    expect(order.at(-1)).toBe('...defaults');
  });

  it('both routes say no-store themselves, for every cache that is not ours', () => {
    for (const path of ['src/app/api/issue/parties/route.ts', 'src/app/api/issue/list/route.ts']) {
      const code = codeOf(path);
      expect(code, path).toContain("'Cache-Control': 'private, no-store'");
      expect(code, `${path} reads a warehouse without asking whose it is`).toMatch(/authorize\('scan\.issue', \{ warehouseId \}\)/);
    }
  });
});

describe('an answer the phone never got', () => {
  it('the count page writes a press down BEFORE it sends it, and refreshes only after an answer', () => {
    /**
     * Offline, Next answers `router.refresh()` with a whole-page load, and the
     * keeper is left on the browser's own error page (review KEEP-8). And a press
     * remembered only after its answer is a press forgotten with it (KEEP-1).
     */
    const job = find(parse(TRUCK_COUNT), ts.isVariableDeclaration).find((v) => v.name.getText() === 'lotJob')!.getText();
    expect(job.indexOf('update(')).toBeGreaterThan(-1);
    expect(job.indexOf('update(')).toBeLessThan(job.indexOf('acceptTruckLotAction('));
    const refreshes = find(parse(TRUCK_COUNT), ts.isCallExpression).filter((c) => c.expression.getText() === 'router.refresh');
    expect(refreshes.map(functionAround)).toEqual(['finish']);
    const finish = functionNamed(TRUCK_COUNT, 'finish');
    const block = find(finish, ts.isTryStatement)[0]!.tryBlock.getText();
    expect(block.indexOf('await finishTruckCountAction(')).toBeGreaterThan(-1);
    expect(block.indexOf('await finishTruckCountAction(')).toBeLessThan(block.indexOf('router.refresh()'));
    const run = functionNamed(TRUCK_COUNT, 'run').getText();
    expect(run).toMatch(/if \(offline\) \{[\s\S]*?return;\s*\}\s*await finish\(/);
  });

  it('what a run answers is written over the draft as it is NOW, not as the run began', () => {
    // Sixty lines are answered one by one while the keeper types the next pallet (KEEP-3).
    const code = codeOf(TRUCK_COUNT);
    expect(code).toContain('const next = step(latest.current)');
    expect(code.match(/setDraft\(/g)).toHaveLength(2);
  });
});

describe('every refusal has a sentence', () => {
  const COMMON = unionOf(ACTIONS, 'Common');
  /** The `case`s of the screen's own `refusal` function. */
  const answered = (path: string) =>
    find(functionNamed(path, 'refusal'), ts.isCaseClause).flatMap((c) => (ts.isStringLiteral(c.expression) ? [c.expression.text] : []));

  const screens = [
    { screen: PERSON, service: ISSUE_SERVICE, union: 'IssueRefusal', some: ['changed', 'too_many', 'press_mismatch'] },
    { screen: RETURN_FORM, service: 'src/modules/wms/issue/returns.ts', union: 'ReturnRefusal', some: ['reason_required', 'changed'] },
    { screen: TRUCK_COUNT, service: 'src/modules/wms/scanning/count-accept.ts', union: 'CountAcceptRefusal', some: ['count_stale', 'batch_rerouted'] },
  ];

  it.each(screens)('$union → $screen', ({ screen, service, union, some }) => {
    const codes = unionOf(service, union);
    // The unions were found, and are the real ones (#163: an empty list agrees with anything).
    expect(codes).toEqual(expect.arrayContaining(some));
    expect(COMMON.sort()).toEqual(['forbidden', 'server_behind', 'unauthenticated', 'validation']);
    const said = [...new Set(answered(screen))];
    expect([...codes, ...COMMON].filter((code) => !said.includes(code)), 'a code the screen has no words for').toEqual([]);
    expect(said.filter((code) => ![...codes, ...COMMON].includes(code)), 'words for a code nobody sends').toEqual([]);
    // A fallback is where the next new code would go to be nameless again.
    expect(find(functionNamed(screen, 'refusal'), ts.isDefaultClause)).toHaveLength(0);
  });

  it('the refusal reaches the screen as the service said it', () => {
    const code = codeOf(ACTIONS);
    expect(code).toMatch(/err instanceof IssueError\)\s*return \{ ok: false, error: err\.code, detail: err\.detail \}/);
    expect(code).toMatch(/err instanceof ReturnIssuedError\)\s*return \{ ok: false, error: err\.code \}/);
    expect(code).toMatch(/err instanceof CountError\)\s*return \{ ok: false, error: err\.code, detail: err\.detail \}/);
  });

  it('a press nobody answered is said too, on all three screens', () => {
    // No network throws out of the action: with no `catch` the button did nothing at all.
    const said = { [PERSON]: "t('err.offline')", [RETURN_FORM]: "t('err.offline')", [TRUCK_COUNT]: "ta('unanswered')" };
    for (const [screen, words] of Object.entries(said)) {
      const caught = find(parse(screen), ts.isCatchClause).some((c) => c.block.getText().includes(words));
      expect([screen, caught]).toEqual([screen, true]);
    }
  });

  describe('in all four languages', () => {
    const LOCALES = ['uz', 'ru', 'en', 'zh-CN'] as const;
    const words = Object.fromEntries(
      LOCALES.map((locale) => [locale, (JSON.parse(read(`messages/${locale}.json`)) as { issue: { err: Record<string, string> } }).issue.err]),
    );
    /** `issue.err.<key>` → the values each screen hands it, read off the calls themselves. */
    const asked = new Map<string, string[][]>();
    for (const screen of files.filter((file) => file.startsWith('src/app/(protected)/issue/'))) {
      for (const call of find(parse(screen), ts.isCallExpression)) {
        const [key, values] = call.arguments;
        if (call.expression.getText() !== 't' || !key || !ts.isStringLiteral(key) || !key.text.startsWith('err.')) continue;
        const given = values && ts.isObjectLiteralExpression(values) ? values.properties.map((p) => p.name!.getText()) : [];
        asked.set(key.text.slice(4), [...(asked.get(key.text.slice(4)) ?? []), given]);
      }
    }
    const placeholders = (text: string) => [...new Set([...text.matchAll(/\{(\w+)/g)].map((m) => m[1]!))].sort();

    it('the screens ask for these keys', () => {
      // Written out: anchored on the bundles, a key missing from all four would pass (#163).
      expect([...asked.keys()].sort()).toEqual([
        'box_not_available',
        'busy_retry',
        'changed',
        'changedBy',
        'forbidden',
        'offline',
        'press_undone',
        'server_behind',
        'too_many',
        'unauthenticated',
        'validation',
        'wrong_client',
      ]);
    });

    it.each(LOCALES)('%s has every one of them, and no other', (locale) => {
      expect(Object.keys(words[locale]!).sort()).toEqual([...asked.keys()].sort());
      for (const [key, text] of Object.entries(words[locale]!)) expect(text.trim().length, `${locale}.${key}`).toBeGreaterThan(5);
    });

    it.each(LOCALES)('%s names no value the screen does not give — it would throw at the counter', (locale) => {
      for (const [key, calls] of asked) {
        const wanted = placeholders(words[locale]![key]!);
        for (const given of calls) expect(wanted.filter((name) => !given.includes(name)), `${locale}.${key}`).toEqual([]);
        // …and says no less than the others do.
        expect(wanted, `${locale}.${key}`).toEqual(placeholders(words.uz![key]!));
      }
    });
  });
});

describe('the keeper’s own door for counting a truck in (his 6a)', () => {
  const COUNT_DOOR = 'src/modules/wms/scanning/count-door.ts';
  const calls = (node: ts.Node, name: string) => find(node, ts.isCallExpression).filter((call) => call.expression.getText() === name);

  it('the page asks the keeper’s door and never the office’s', () => {
    const page = parse(TRUCK_PAGE);
    // `mayCountAccept` is `countAcceptDoorFor`’s own boolean (below): the page
    // draws, the press mints.
    expect(calls(page, 'mayCountAccept').map((call) => call.arguments.map((a) => a.getText()))).toEqual([['actor', 'dest']]);
    expect(find(page, ts.isIdentifier).map((id) => id.text).filter((name) => ['countDoorFor', 'mayCountMove'].includes(name))).toEqual([]);
    expect(calls(functionNamed(COUNT_DOOR, 'countAcceptDoorFor'), 'mayCountAccept')).toHaveLength(1);
  });

  it('every press on it mints that door for the destination; the office’s stands only for the origin', () => {
    const door = functionNamed(ACTIONS, 'acceptDoor');
    expect(calls(door, 'countAcceptDoorFor')).toHaveLength(1);
    expect(calls(parse(ACTIONS), 'countDoorFor').map((call) => call.arguments.map((a) => a.getText()))).toEqual([
      ['actor', 'batch.originWarehouseId'],
    ]);
    for (const action of ['acceptTruckLotAction', 'acceptTruckCrateAction', 'finishTruckCountAction']) {
      expect([action, calls(functionNamed(ACTIONS, action), 'acceptDoor').length]).toEqual([action, 1]);
    }
    // A door asked and not obeyed is no door.
    for (const action of ['acceptTruckLotAction', 'acceptTruckCrateAction', 'finishTruckCountAction']) {
      expect(functionNamed(ACTIONS, action).getText()).toMatch(/if \(!door\.ok\) return door;/);
    }
  });

  it('the count page posts a number and what it was typed over — no reason for cartons beyond the truck', () => {
    // Beyond the truck is the office’s to write (his 0112 Q3): a keeper’s
    // page that sent `overReason` would be asking for it in his name.
    const posted = calls(parse(TRUCK_COUNT), 'acceptTruckLotAction').map((call) =>
      (call.arguments[0] as ts.ObjectLiteralExpression).properties.map((p) => p.name!.getText()).sort(),
    );
    expect(posted).toEqual([
      ['batchId', 'confirmArrival', 'lotId', 'pressId', 'seenArrived', 'seenDestWarehouseId', 'target'],
    ]);
  });
});
