/// <reference lib="webworker" />
import { defaultCache } from '@serwist/next/worker';
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { NetworkOnly, Serwist } from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope & WorkerGlobalScope;

// App-shell caching (spec §3 Offline). The scan/receipt outbox arrives in
// M1/M3 — this worker only precaches static assets and applies sane runtime
// caching defaults.
const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      /**
       * The requests that must never be cached.
       *
       * `/api/version` reports the SERVER's build so an installed app can tell
       * it is showing yesterday's screen. Serwist's defaults put every
       * `/api/*` GET behind NetworkFirst, which caches the answer — and a
       * cached answer here is the stale build being asked "are you stale?"
       * and replying "no". Then the banner never appears and the operator
       * keeps tapping a button that was fixed an hour ago.
       *
       * `/api/chat/pulse` (round 108) is the chat surfaces' change token —
       * a cached token is the pulse being asked «did anything change?» and
       * answering with yesterday, which silences the refresh it exists for.
       *
       * `/api/cabinet/*` (round C) is a CUSTOMER's cargo and debt. The cache
       * key is the URL and the identity is a header, so NetworkFirst would
       * key every chat's payload on one address — and on a slow network, ten
       * seconds in, answer the ↻ button with whatever the phone saw last
       * (and a shared phone with somebody else's cabinet), whatever the
       * route's own `no-store` says.
       *
       * `/api/calc/rev/*` (the phone calculation round) is a request's change
       * clock — the sheet asks it «did somebody write under me?». A cached
       * clock answers «nothing changed» for ever, which is the chat pulse's
       * failure on a price: a colleague's baza overwritten with no warning.
       *
       * `/api/receive/pickups` (0133) is the receive door's «did this come
       * off a factory truck?» — a cached answer asks again about a line
       * another phone just received, which is the double receive the round
       * exists to stop.
       *
       * `/api/issue/*` is the counter (docs/YUK-BERISH.md): how many cartons
       * of a lot stand here and what this person was already handed today. A
       * cached answer offers the 450 a colleague gave out ten minutes ago —
       * the server would refuse the press, in front of the customer.
       *
       * `/api/dl/*` is a download link: one person's file under an address
       * that dies in minutes. Cached, it is the whole file kept in the
       * phone's storage under a key nobody will ask for again.
       *
       * `/api/batches/<id>/invoice` and its `/groups` (the tarkib round): the
       * invoice is rebuilt from the codes saved a minute ago and its groups
       * are what the «qo'shaymi?» dialog asks — a cached list would ask about
       * yesterday's names, and a merge is signed against the names it lists.
       */
      matcher: ({ url: { pathname }, sameOrigin }) =>
        sameOrigin &&
        (pathname === '/api/version' ||
          pathname === '/api/chat/pulse' ||
          pathname.startsWith('/api/cabinet/') ||
          pathname.startsWith('/api/calc/rev/') ||
          pathname === '/api/receive/pickups' ||
          pathname.startsWith('/api/issue/') ||
          pathname.startsWith('/api/dl/') ||
          /^\/api\/batches\/[^/]+\/invoice(\/(groups|refs|laws))?$/.test(pathname)),
      handler: new NetworkOnly(),
    },
    ...defaultCache,
  ],
});

serwist.addEventListeners();
