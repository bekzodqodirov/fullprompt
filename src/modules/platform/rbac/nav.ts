import type { IconName } from '@/components/ui/icon';

export interface NavItemSpec {
  href: string;
  /** Key inside the given translation namespace. */
  labelKey: string;
  namespace: string;
  icon: IconName;
  /** Any one of these permissions is enough; empty = everyone. */
  permissions?: string[];
  roles?: string[];
  /** Shown in the phone's bottom bar (first four the actor can see). */
  primary?: number;
  /**
   * A short name for the tab bar. "Управленческий учёт" under a 60 px icon
   * pushed the ••• button off the screen; the sidebar and the home tiles keep
   * the full name, where there is room for it.
   */
  shortKey?: string;
}

export interface NavGroupSpec {
  titleKey: string;
  items: NavItemSpec[];
}

/**
 * One navigation model for the whole app.
 *
 * The home tiles, the desktop sidebar and the phone's tab bar all read from
 * this list, so a screen can never appear in one place and be missing from
 * another — which is how the app ended up feeling like a pile of pages.
 *
 * `primary` is the tab-bar priority: each role gets the four lowest numbers
 * it is allowed to see, so a warehouse operator's thumb lands on receiving
 * while the owner's lands on the money.
 */
export const NAV: NavGroupSpec[] = [
  {
    titleKey: 'sectionOperations',
    items: [
      { href: '/', labelKey: 'homeTile', namespace: 'nav', icon: 'home', primary: 0, shortKey: 'home' },
      {
        // Everyone's morning screen: what is late, what is due today. No
        // permission — every employee has work assigned to them.
        href: '/bugun',
        // NOT 'today': that short label is the CRM call list's ("Звонки"), and
        // reusing it put the wrong word under this tab.
        shortKey: 'myDay',
        labelKey: 'today',
        namespace: 'tasks',
        icon: 'check',
      },
      {
        href: '/kalendar',
        labelKey: 'calendar',
        namespace: 'tasks',
        icon: 'calendar',
      },
      {
        href: '/receive',
        shortKey: 'receive',
        labelKey: 'receiving',
        namespace: 'home',
        icon: 'inbox',
        permissions: ['receipts.create'],
        primary: 1,
      },
      {
        href: '/batches',
        shortKey: 'batches',
        labelKey: 'loading',
        namespace: 'home',
        icon: 'truck',
        // `ved.docs` belongs here: the customs papers live on the batch card,
        // and gating the tile on scan.load alone left the VED manager with no
        // way in but a pasted URL. The page's door is the trucks door
        // (wms/batches/read-door.ts), spelled out here because platform must
        // not import wms — it lacked `batches.depart_close` until 2026-11-18,
        // when `batches.view` (the sellers' read-only door) joined it and the
        // fence started pinning this list too.
        permissions: ['scan.load', 'scan.unload', 'ved.docs', 'plans.manage', 'batches.depart_close', 'batches.view'],
        primary: 2,
      },
      {
        // «Sotuvchi ulushi» (docs/VED.md law 4). Two audiences and NOT the
        // VED: `finance.reports` is the owner and the accountant, `crm.leads`
        // is the seller reading their own pay. `ved.docs` is deliberately
        // absent — the person who computed the floor must not read the
        // margin off it (`upsaleScopeFor` is the same rule, in code).
        href: '/upsale',
        labelKey: 'title',
        namespace: 'upsale',
        icon: 'wallet',
        permissions: ['finance.reports', 'crm.leads'],
      },
      {
        // Sotuvchi samaradorligi (owner, 2026-08-25: «ha qur … tannarx
        // korinmasin sotuvchiga»). The same two audiences as /upsale and the
        // same absentee: `finance.reports` reads every seller WITH profit,
        // `reports.own_clients` reads their own volume and revenue — and
        // never a cost-derived figure (`sellerReportScopeFor` is the rule in
        // code; the own return TYPE cannot carry profit at all). NOT
        // `crm.leads`, which the logist also holds and which would offer
        // them a permanently empty row.
        href: '/reports/sotuvchilar',
        labelKey: 'title',
        namespace: 'sellerReport',
        icon: 'report',
        permissions: ['finance.reports', 'reports.own_clients'],
      },
      {
        // The VED queue (docs/VED.md, phase A). `ved.docs` alone: it is that
        // grant's own screen, and a wider list would pull the route into the
        // warehouse menus whose lengths the nav tripwire pins.
        href: '/hisoblash',
        // The VED's phone bar carries it (answer 6).
        shortKey: 'calc',
        labelKey: 'title',
        namespace: 'calc',
        icon: 'report',
        permissions: ['ved.docs'],
      },
      {
        // The registry of SEALED calculations (the owner's «hisoblangan
        // narsalarning tarixi»). `finance.reports` is what lets the
        // ACCOUNTANT in — one of the two people law 4 names — who until this
        // entry could reach no calc screen at all: /hisoblash redirects them
        // out, and /hisoblash/narxlar hung off a card panel they cannot open.
        href: '/hisoblash/tarix',
        labelKey: 'registryNav',
        namespace: 'calc',
        icon: 'report',
        permissions: ['finance.reports', 'ved.docs'],
      },
      {
        // A client's promise that cargo is coming, plus our own trucks on the
        // road. Sales writes the promises and sales chases them; the WAREHOUSE
        // roles were taken off this menu in round 47 (owner: «sklad ekranidan
        // yo'qolsin») — a packer cannot act on a promise, only on a truck, and
        // the truck is on /batches. The permission list is unchanged on
        // purpose: the page still answers by URL and to the roles the owner
        // may invent, because closing a route is a different decision from
        // taking it off a menu.
        href: '/arrivals',
        shortKey: 'arrivals',
        labelKey: 'title',
        namespace: 'arrivals',
        icon: 'clock',
        permissions: ['receipts.create', 'scan.unload', 'crm.leads'],
      },
      {
        href: '/plans',
        shortKey: 'plans',
        labelKey: 'title',
        namespace: 'plans',
        icon: 'clipboard',
        permissions: ['plans.manage'],
        primary: 6,
      },
      {
        href: '/issue',
        shortKey: 'issue',
        labelKey: 'handover',
        namespace: 'home',
        icon: 'handshake',
        permissions: ['scan.issue'],
        primary: 5,
      },
      {
        href: '/crates',
        labelKey: 'title',
        namespace: 'crates',
        icon: 'crate',
        permissions: ['crates.manage'],
      },
      {
        // Back on the menu (owner, 2026-08-25: «ha qaytar») — it had been
        // hidden waiting for RFID readers, and then the screen grew the job
        // that IS done by hand: accepting ONE box found standing here while
        // the record says a truck or another warehouse. The full stocktake
        // rides behind the same door for whoever wants it.
        href: '/inventory',
        labelKey: 'title',
        namespace: 'inventory',
        icon: 'clipboard',
        permissions: ['scan.load'],
      },
    ],
  },
  {
    titleKey: 'sectionInfo',
    items: [
      {
        // The library the staff bot re-sends from: the warehouse address
        // sheet, the price list, the bank details. No permission — every
        // staff member keeps their own, exactly as everyone keeps their own
        // canned replies; publishing to the COMPANY is checked in the
        // service. It is deliberately NOT on the warehouse menus: a packer
        // READS notes in the bot and has no reason to build a library on a
        // web page (nav.ts's own sentence about their job, and the owner has
        // ordered a door off a menu three times). They reach it from
        // /profile, and the route gates itself, so a link always works.
        href: '/zametkalar',
        labelKey: 'title',
        namespace: 'notes',
        icon: 'clipboard',
      },
      { href: '/stock', labelKey: 'title', namespace: 'stock', icon: 'boxes', primary: 3, shortKey: 'stock' },
      { href: '/receipts', labelKey: 'title', namespace: 'receipts', icon: 'doc' },
      {
        // «Prixod savollari» (0180, docs/PRIXOD-TARTIBI.md): whose turn each prixod still in China is. The door is
        // `mayOpenQuestions` (wms/receipts/questions.ts), spelled out here because platform must not import wms.
        href: '/savollar',
        shortKey: 'savollar',
        labelKey: 'title',
        namespace: 'savollar',
        icon: 'clipboard',
        permissions: ['receipts.ask', 'ved.docs', 'plans.manage', 'crm.leads'],
      },
      { href: '/unclaimed', labelKey: 'unclaimedTitle', namespace: 'receipts', icon: 'alert' },
      {
        href: '/trucks',
        shortKey: 'trucks',
        labelKey: 'title',
        namespace: 'trucks',
        icon: 'truck',
        // The trucks door (wms/batches/read-door.ts) — spelled out here
        // because platform must not import wms; the unit fence pins the two
        // lists against each other. Without it an owner-invented role got a
        // menu entry that bounced to the home screen.
        permissions: ['scan.load', 'scan.unload', 'ved.docs', 'plans.manage', 'batches.depart_close', 'batches.view'],
      },
      {
        // «Zavod reysi» (0100): the trucks WE hire to collect from factories.
        // The door is `mayReadPickups` in wms/pickups/service.ts, spelled out
        // here because platform must not import wms; a unit fence pins the
        // two lists. The warehouse meets these trucks on /receive instead.
        href: '/zavod',
        labelKey: 'title',
        namespace: 'pickups',
        icon: 'truck',
        permissions: ['plans.manage', 'costs.enter_batch', 'finance.reports'],
      },
      {
        href: '/map',
        labelKey: 'title',
        namespace: 'map',
        icon: 'map',
        permissions: ['scan.load', 'scan.unload', 'ved.docs', 'plans.manage', 'batches.depart_close', 'batches.view'],
      },
      {
        // The AI assistant (owner: «sistemamizga AI ulay olamizmi»). No
        // permission — every member of staff may ASK, and what the assistant
        // may answer is decided per actor inside the service (the analyst
        // tier is the super_admin/admin role). The two NAV consumers also
        // hide this entry entirely while no server key is configured: a menu
        // door to a «not configured» sentence is clutter, and deploy morning
        // is exactly when it would be everyone's first tap.
        href: '/ai',
        labelKey: 'ai',
        namespace: 'nav',
        icon: 'sparkle',
      },
      // Phase 8's «Свои списки» is deliberately NOT here. The owner looked at
      // it and said «kerak emas, olib tashla» — nobody was keeping a list in
      // it. The screens and the two tables stay (a table with rows is not
      // dropped in the release that stops showing it, and he may want the
      // idea back), but no menu offers them.
      {
        href: '/dashboard',
        labelKey: 'title',
        namespace: 'dashboard',
        icon: 'chart',
        permissions: ['reports.all_warehouses', 'reports.own_warehouse'],
      },
      {
        href: '/reports',
        shortKey: 'reports',
        labelKey: 'title',
        namespace: 'reports',
        icon: 'report',
        permissions: ['reports.all_warehouses', 'reports.own_warehouse'],
      },
    ],
  },
  {
    titleKey: 'sectionSales',
    items: [
      /**
       * Bitimlar and CRM lead this group, and they lead it as a PAIR (owner,
       * round 75: "sotuv main ekranda bitim bn crmni ketma ket qoy").
       *
       * They were already consecutive in this list and still rendered
       * DIAGONALLY on his phone: the home tiles are `grid-cols-2
       * sm:grid-cols-3`, so at index 1 and 2 the row broke between them —
       * «Mijozlar | Bitimlar» over «CRM | Suhbatlar». Consecutive in this
       * list is not the same as adjacent on the screen.
       *
       * Index 0 is what fixes it, and the reason is not arithmetic about
       * column counts: it is the only position the per-viewer filter cannot
       * move. The home screen drops items this person may not open (and the
       * ones their workflow rows already draw), so every later index shifts
       * from role to role — an invented crm.leads-only role loses the client
       * book below and everything after it slides up one. A pair anchored at
       * 0 starts a row at both breakpoints for everybody.
       *
       * It is invariant to filtering, NOT to insertion: put a new item above
       * these two and the pair breaks again on a phone. tests/unit/
       * home-tiles.test.ts is the tripwire that says so.
       */
      {
        // The deal board, above the funnel on purpose: a lead is worked once,
        // a deal is an existing client's job and repeats, and "which of my
        // jobs is stuck" is the question the sales side opens the app to
        // answer (docs/DEALS.md, "The board").
        href: '/bitimlar',
        shortKey: 'deals',
        labelKey: 'title',
        namespace: 'deals',
        icon: 'handshake',
        // Both sides work a deal — sales quoted it, VED recalculated it.
        permissions: ['crm.leads', 'ved.docs', 'clients.manage'],
      },
      {
        href: '/crm',
        shortKey: 'crm',
        labelKey: 'title',
        namespace: 'crm',
        icon: 'target',
        permissions: ['crm.leads'],
        primary: 2,
      },
      {
        /**
         * The client book, moved out of Management (owner: "clientlarni
         * ro'yxatiga glavniy ekrandan kira olinsa yaxshi bo'lardi").
         *
         * It sat in the LAST group, below the truck presets and the field
         * editor — settings screens opened twice a year — so on the home
         * screen the list of every client the company has was the last tile
         * on the page. It belongs in Sales, with the funnel and the deals
         * that are about those same clients; it sits third rather than first
         * only because the pair above has to start the group to stay
         * side-by-side on a phone.
         */
        href: '/admin/clients',
        shortKey: 'clients',
        labelKey: 'title',
        namespace: 'clients',
        icon: 'users',
        permissions: ['clients.manage'],
      },
      {
        // What clients are actually saying to us. Beside the funnel because
        // it is the same job: the funnel is where a deal stands, this is what
        // was said about it.
        href: '/suhbatlar',
        shortKey: 'conversations',
        labelKey: 'conversations',
        namespace: 'crm',
        icon: 'chat',
        // ved.docs joined in round 33 — the vedchi's supervision view.
        permissions: ['crm.leads', 'clients.manage', 'ved.docs'],
      },
      // «Bugun qo'ng'iroq» has no entry here (owner, round 75: "bugun
      // qongiroq kerak emas"). It is a menu decision and not an access one:
      // /crm/today still answers, it is still a door on the funnel's ⋯ menu
      // and in the CRM section's own links, and — this is the part the owner
      // does not see, because his own home is the tile grid — a sales
      // manager still gets it as the COUNTED first row of their workflow
      // home. That row is the only place in the app that says how many calls
      // are waiting, and a tile carries no number, so deleting the tile
      // removes a door while deleting the row would hide the work.
      {
        href: '/my-clients',
        shortKey: 'myClients',
        labelKey: 'myClients',
        namespace: 'cargo',
        icon: 'user',
        permissions: ['crm.leads', 'clients.manage'],
      },
      {
        href: '/finance',
        shortKey: 'finance',
        labelKey: 'title',
        namespace: 'finance',
        icon: 'wallet',
        permissions: ['finance.view', 'finance.manage'],
        primary: 4,
      },
      {
        // The other side of the money (round 39): who WE owe. Next to the
        // client ledger because the two are read together — a client's debt
        // can be settled into a supplier's account, and then both move.
        href: '/kontragentlar',
        labelKey: 'title',
        namespace: 'partners',
        icon: 'briefcase',
        // The page's own door, `seesAllMoney` (round 91) — NOT `finance.view`,
        // which is the seller's grant: a role the owner invents with it was
        // offered this entry and bounced home (found by the workspaces fence,
        // 2026-09-26). No shipped role's menu changes.
        permissions: ['finance.manage', 'clients.manage'],
      },
      {
        // Beside the client money rather than among the admin screens
        // (owner, 2026-07-28: "upravlenskiy schet prodajada turgani yaxshi")
        // — the P&L is read in the same sitting as the receivables.
        href: '/accounting',
        shortKey: 'accounting',
        labelKey: 'title',
        namespace: 'accounting',
        icon: 'briefcase',
        permissions: ['finance.reports', 'finance.expenses'],
        primary: 3,
      },
      {
        // Its own door beside the accounts (owner, 2026-09-26: «boshqaruv
        // hisobi ichidagi harajatlarni glavniy ekranga chiqaz u kop
        // ishlatiladi boshqaruv hisobi yoniga») — typing an expense is the
        // accountant's most frequent job and it sat one screen deep.
        href: '/accounting/expenses',
        labelKey: 'expenses',
        namespace: 'accounting',
        icon: 'wallet',
        permissions: ['finance.expenses'],
      },
      {
        href: '/pipeline',
        labelKey: 'title',
        namespace: 'pipeline',
        icon: 'report',
        roles: ['sales_manager'],
      },
    ],
  },
  {
    titleKey: 'sectionManagement',
    items: [
      {
        // ONE door to administration (owner, 2026-07-28: "administrativniyda
        // turgan buttonlar glavniy ekranda bo'lishi shart emas"). The hub at
        // /admin is a page of big buttons, one per section the viewer may
        // open. The permission list is the union of the hub's tiles, so
        // everyone with SOME admin job gets the door — and nobody whose only
        // admin page LEFT the hub for a workspace's ⚙ (2026-09-26: the FX
        // rates, the truck presets) is offered a door that redirects home.
        // `admin-hub.test.ts` derives the union and compares.
        href: '/admin',
        labelKey: 'adminPanel',
        namespace: 'home',
        icon: 'settings',
        permissions: [
          'admin.warehouses.manage',
          'platform.roles.manage',
          'admin.dictionaries.manage',
          'admin.settings.manage',
          'admin.audit.browse',
        ],
      },
    ],
  },
];

export interface Viewer {
  permissions: Set<string> | { has(code: string): boolean };
  roles: string[];
  /**
   * Pages a SERVER fact opens for this person — neither a permission nor a
   * role, so this pure module cannot know it (the AI sotuvchi's page opens for
   * whoever the configured owner is, `wms/agent/web-door.ts`). Only a tab
   * marked `door` reads it, and absent means «none»: a caller that forgot to
   * ask draws less, never more.
   */
  doors?: ReadonlySet<string>;
}

/**
 * The four tabs each kind of person actually wants under their thumb
 * (owner: "skladchilar prixod/yuklash/qabul, sotuvchilar CRM, buxgalterlar
 * pul bilan bog'liq joyni ishlatadi").
 *
 * A generic priority order cannot serve all three: the same list that puts
 * receiving first for a warehouse operator would put it first for the
 * accountant too, who never opens it. Anything a role may not see is skipped
 * and the next entry moves up, so a short list still fills the bar.
 */
const PRIMARY_BY_ROLE: Record<string, string[]> = {
  // The owner's answer 6 (2026-09-26), per job: «bosh menu, qabul qilish,
  // sklad va o'zing 1 ini tavsiya qil». The fourth is the truck list —
  // loading in China and unloading in Uzbekistan both start there — and
  // hand-over is the spare, because only a customs or distribution warehouse
  // issues to clients at all.
  warehouse_operator: ['/', '/receive', '/stock', '/batches', '/issue'],
  warehouse_manager: ['/', '/receive', '/stock', '/batches', '/receipts'],
  // «Bosh ekran, sklad, mashinalar ro'yxati» + the plan queue, which is his
  // home's first row and the one with a live count. /bugun is the header's
  // dock, one tap from anywhere.
  logist: ['/', '/stock', '/trucks', '/plans', '/batches'],
  // /crm/today is gone from the bar, not from the app: /bugun shows those same
  // follow-ups alongside the tasks, so keeping both would be two doors to one
  // list.
  sales_manager: ['/', '/bugun', '/crm', '/my-clients', '/finance'],
  accountant: ['/', '/bugun', '/accounting', '/finance', '/reports'],
  // «Bosh ekran, hisobga tashlanganlar ro'yxati» + the two rows of the VED's
  // own home: the customs papers hang off the truck, the TNVED-less lines off
  // the deal. The chats are the header's 💬 on every page.
  ved_manager: ['/', '/hisoblash', '/batches', '/bitimlar', '/suhbatlar'],
  info_clerk: ['/', '/savollar', '/receipts', '/stock'],
  // A read-only viewer had a TWO-icon bar: only `/` and `/stock` carry a
  // `primary` number among the ten screens they may open, and the generic
  // fallback can only pick from those. Naming their four makes half the phone
  // screen useful again.
  viewer: ['/', '/stock', '/receipts', '/dashboard', '/reports'],
  // The owner watches the money and the funnel; the operational screens are
  // one tap away behind •••.
  super_admin: ['/', '/bugun', '/accounting', '/crm', '/stock'],
  admin: ['/', '/bugun', '/accounting', '/crm', '/stock'],
};

/**
 * The warehouse bar at a warehouse that ISSUES to clients (Tashkent, Andijan
 * — `warehouses.issues_to_clients`). There the day is unloading and handing
 * over, and «Topshirish» takes the fourth place; in China it would be a door
 * to a screen that refuses every carton, so it stays the spare there.
 */
const PRIMARY_ISSUING: Record<string, string[]> = {
  warehouse_operator: ['/', '/receive', '/stock', '/issue', '/batches'],
  warehouse_manager: ['/', '/receive', '/stock', '/issue', '/batches'],
};

/**
 * What each job actually needs in its MENU (owner: "skladchiga mening kunim
 * kalendarlar korinishi shart emas — ularga faqat sklad boyicha ishlar").
 *
 * This is a different question from what a person may DO. `canSee` answers
 * "are they allowed"; this answers "is it any use to them". Eight of the
 * entries above require no permission at all — `canSee` returns true when
 * `permissions` is absent — so the menu's default was "show everyone", and a
 * packer in Yiwu was offered the map, the truck board and the calendar.
 *
 * Three rules, and the third is the one that matters:
 *  - a role listed here sees only what it lists (intersected with what it is
 *    ALLOWED to open, so this can never widen access);
 *  - several roles union, because permissions union (DECISIONS #166) and
 *    somebody who is both accountant and warehouse manager does both jobs;
 *  - a role that is NOT listed here sees everything it may open. That is the
 *    safe default for the roles an admin invents on /admin/roles: a new role
 *    gets a full menu rather than an empty one, and the owner narrows it here
 *    only if it is worth narrowing.
 *
 * Hiding a screen from the menu does NOT close the route. A task assigned to
 * a warehouse operator still reaches them — it surfaces on the home screen and
 * `/bugun` still answers — because a menu decision must never be able to make
 * assigned work disappear.
 *
 * Exported for its tripwire only (`tests/unit/nav-relevance.test.ts`): a
 * curated href that NAV does not have matches nothing and fails silently, so
 * the test needs the lists themselves, not just their effect.
 */
export const MENU_BY_ROLE: Record<string, string[]> = {
  // Receive, load, unload, hand over. Nothing else is their job.
  // /inventory came back in the corrections round (owner, 2026-08-25: «ha
  // qaytar») — accepting one found box is a scanner's everyday job, and the
  // full stocktake rides behind the same door.
  warehouse_operator: [
    '/', '/receive', '/batches', '/issue', '/crates', '/stock', '/receipts', '/inventory',
  ],
  // The same, plus the two screens a manager answers questions from.
  warehouse_manager: [
    '/', '/receive', '/batches', '/issue', '/crates', '/stock', '/receipts', '/inventory',
    '/unclaimed', '/dashboard', '/reports',
  ],
  // Neither this list nor the accountant's carries '/admin' any more: their
  // only hub doors (the truck presets, the FX rates) became the ⚙ of «Yo'l»
  // and «Pul» (2026-09-26), and the hub itself would redirect them home.
  // Plans and trucks — and, since the owner's Q9 b (2026-09-27), the prixod
  // the warehouse could not type: a logist enters it FROM THE OFFICE off the
  // floor's photos, naming who physically received it and the real day, so
  // «Qabul» is in his menu (and therefore in «+ Yangi»). Only that screen: the
  // crate list stays out (a pallet is made from the prixod card or the stock
  // row, both doors he already has), and the phone bar is unchanged. He also
  // holds `clients.manage`: he creates client cards and mints their cabinet
  // links, so the client book belongs in his menu. Leaving it out was a
  // curation mistake, caught by the e2e that opens the page as him.
  logist: [
    '/', '/bugun', '/kalendar', '/bitimlar', '/plans', '/batches', '/arrivals', '/trucks', '/receive',
    '/zavod', '/map', '/stock', '/receipts', '/savollar', '/admin/clients', '/dashboard', '/reports',
    '/suhbatlar', '/ai', '/zametkalar',
  ],
  // Customs papers hang off the batch; the rest is reference. The deal board
  // is here because recalculating a job the client was mis-quoted for is a VED
  // manager's work as much as a salesperson's (DEALS.md answer 2). Suhbatlar
  // joined in round 33: the calc files and photos arrive in the client's chat
  // with WHICHEVER manager, and the vedchi reads them all (owner's widening).
  ved_manager: [
    '/', '/bugun', '/kalendar', '/hisoblash', '/hisoblash/tarix', '/bitimlar', '/batches',
    '/stock', '/receipts', '/savollar', '/reports',
    // Kontragentlar joined in round 39, his instruction: the VED manager
    // arranges the customs firms and knows what each one is owed.
    '/finance', '/kontragentlar', '/suhbatlar', '/ai', '/zametkalar',
    // The factory truck's cost is entered on its card (0100).
    '/zavod',
  ],
  // Clients, their jobs, the funnel, and what they owe — never the company's
  // margin.
  // The AI door is in the office menus and deliberately NOT in the warehouse
  // or viewer ones: a packer's questions are codes, which the free bot lookup
  // and /stock already answer faster than a model would.
  sales_manager: [
    '/', '/bugun', '/kalendar', '/bitimlar', '/crm', '/suhbatlar', '/my-clients',
    '/finance', '/pipeline', '/arrivals', '/ai',
    // What they earned. It is the one screen on this list that is about them
    // rather than about a customer.
    '/upsale',
    // And what they brought in — their own volume and revenue, never a cost.
    '/reports/sotuvchilar',
    // The things they send customers all day, kept once.
    '/zametkalar',
    // Where the cargo is (2026-11-18, his «sotuvchilarga ham skladdagi
    // yuklarni … furalarga va skladlarni korishga ruxsat», answers «hammasi
    // sening taklifing»): Ostatka with its warehouse picker, the board, the
    // trucks list and the map with its warehouse pins — every client's cargo
    // (1a), read-only, no money on any of them. /stock was always open to a
    // login and simply not drawn; the three truck screens open through
    // `batches.view`. «Yo'lda» (/transit) is a tab hung off /trucks.
    '/stock', '/batches', '/trucks', '/map',
    // Their clients' prixods with a question still open (0180).
    '/savollar',
  ],
  // The malumotchi (0180): asks the clients nobody else asks. The questions, and the prixods they are about.
  info_clerk: ['/', '/savollar', '/receipts', '/stock', '/bugun'],
  accountant: [
    '/', '/bugun', '/kalendar', '/accounting', '/accounting/expenses', '/finance', '/kontragentlar', '/reports',
    '/dashboard', '/receipts', '/stock', '/ai',
    // They pay the factory truck, on its card (0100).
    '/zavod',
    // They are the one who pays it (law 4).
    '/upsale',
    '/reports/sotuvchilar',
    // And the one who types the customs bill the seal is measured against —
    // the registry is their first door into the calc module (menus are an
    // EXACT-match list, so the nav entry alone would have shown nobody).
    '/hisoblash/tarix',
    '/zametkalar',
  ],
  viewer: ['/', '/stock', '/receipts', '/dashboard', '/reports'],
  // super_admin and admin are deliberately absent: the owner looks at
  // everything, and a curated list for him would be a list to maintain.
};

/** Is this screen worth showing to this viewer at all? */
export function isRelevant(href: string, roles: string[]): boolean {
  const curated = roles.filter((role) => MENU_BY_ROLE[role]);
  // An uncurated role — super_admin, or one the owner invented — carries the
  // whole menu, so nobody is ever left with an empty app.
  if (curated.length === 0 || curated.length < roles.length) return true;
  return curated.some((role) => MENU_BY_ROLE[role]!.includes(href));
}

export function canSee(item: NavItemSpec, viewer: Viewer): boolean {
  if (item.roles && !item.roles.some((role) => viewer.roles.includes(role))) return false;
  if (!item.permissions) return true;
  return item.permissions.some((code) => viewer.permissions.has(code));
}

/**
 * The menu this viewer gets: allowed AND useful.
 *
 * Both conditions, in that order — the relevance list can only ever remove,
 * never add, so it cannot become a way of granting anything.
 */
export function menuItems(item: NavItemSpec, viewer: Viewer): boolean {
  return canSee(item, viewer) && isRelevant(item.href, viewer.roles);
}

/**
 * The tab-bar destinations this viewer gets, in the order they want them.
 * `issuesToClients` = one of the viewer's warehouses hands cargo to clients.
 */
export function primaryItems(
  viewer: Viewer,
  limit = 4,
  opts: { issuesToClients?: boolean } = {},
): NavItemSpec[] {
  const all = NAV.flatMap((group) => group.items);
  const visible = (href: string) => {
    const item = all.find((candidate) => candidate.href === href);
    // menuItems, not canSee: a screen hidden from the menu must not come back
    // as a thumb tab.
    return item && menuItems(item, viewer) ? item : null;
  };

  // The most specific role the viewer holds wins; PRIMARY_BY_ROLE is ordered
  // from the narrowest job to the broadest.
  for (const role of Object.keys(PRIMARY_BY_ROLE)) {
    if (!viewer.roles.includes(role)) continue;
    const list = (opts.issuesToClients && PRIMARY_ISSUING[role]) || PRIMARY_BY_ROLE[role]!;
    const picked = list.map(visible).filter(Boolean) as NavItemSpec[];
    if (picked.length > 0) return picked.slice(0, limit);
  }

  return all
    .filter((item) => item.primary !== undefined && menuItems(item, viewer))
    .sort((a, b) => a.primary! - b.primary!)
    .slice(0, limit);
}
