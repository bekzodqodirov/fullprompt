import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import withSerwistInit from '@serwist/next';

const withNextIntl = createNextIntlPlugin('./src/modules/platform/i18n/request.ts');

const withSerwist = withSerwistInit({
  swSrc: 'src/app/sw.ts',
  swDest: 'public/sw.js',
  disable: process.env.NODE_ENV === 'development',
  // Serwist's default is `location.reload()` on every `online` event, and it
  // is wrong for this app (round 110). Warehouse wifi in Yiwu and Kashgar
  // flaps all day, so the scan screens were reloading themselves mid-pallet:
  // the camera restarts, the operator loses their place, and the phone
  // re-downloads the shell and the truck's snapshot over the slowest link the
  // company has. Nothing here needs it — the scan screens carry their own
  // offline banner, their own cached snapshot and an IndexedDB outbox, and
  // every other live screen re-reads on its own beat.
  reloadOnOnline: false,
  // Everything in public/ EXCEPT the customer's 3D map (public/sat, ~9 MB): the
  // worker downloads this list to every phone that opens the app, warehouses in
  // China included, and only the cabinet ever draws it.
  globPublicPatterns: ['icons/**/*', 'vendor/**/*', '*.*'],
});

// Native/node-only packages that must never enter a webpack bundle.
// `serverExternalPackages` covers most cases, but the dev-mode
// instrumentation compile ignores it, so they are ALSO added as explicit
// webpack externals for server bundles below.
const NODE_ONLY_PACKAGES = [
  'pg-boss',
  'sharp',
  'pino',
  '@node-rs/argon2',
  'postgres',
  'pg',
  'pg-native',
  'grammy',
  // MTProto client for the CRM chat import — a large node-only package that
  // must never be reachable from a browser bundle.
  'telegram',
  // The AI's mailbox (platform/mail): sockets and parsers, never a browser's.
  'imapflow',
  'mailparser',
  'nodemailer',
  // Loads a wasm binary (harfbuzz) — webpack must not try to parse it.
  'subset-font',
  'harfbuzzjs',
];

const nextConfig: NextConfig = {
  output: 'standalone',
  // Shown on /profile so "is the server on the new build?" is answerable at
  // a glance (inlined at build time).
  env: { NEXT_PUBLIC_BUILD_AT: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC' },
  // Pin the tracing root to THIS project. Without it, a stray lockfile in a
  // parent folder (seen on the owner's Windows PC: C:\Users\USER\package-lock.json)
  // makes Next treat the parent as the workspace root and emit the standalone
  // build into .next/standalone/<project>/ where start-standalone.mjs can't find it.
  outputFileTracingRoot: __dirname,
  serverExternalPackages: NODE_ONLY_PACKAGES,
  // The build type-checks the APP — src and Next's route types — and never
  // the tests (tsconfig.build.json). One program over the whole repo, 4,193
  // files with the tests in it, needed about 2 GB of heap and ran out of it on
  // the owner's server at the 0113-0116 deploy (DECISIONS #1223). The tests are
  // typed by `pnpm typecheck`, which CI runs before it builds.
  typescript: { tsconfigPath: 'tsconfig.build.json' },
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = [
        ...(Array.isArray(config.externals) ? config.externals : [config.externals]),
        ...NODE_ONLY_PACKAGES.map((pkg) => ({ [pkg]: `commonjs ${pkg}` })),
      ];
    }
    return config;
  },
  // Versioned by its folder (`/sat/v1/`), so a phone keeps it for good.
  headers: async () => [
    { source: '/sat/:path*', headers: [{ key: 'cache-control', value: 'public, max-age=31536000, immutable' }] },
  ],
  images: {
    // All images come from our own storage via signed URLs; no external hosts.
    remotePatterns: [],
  },
};

export default withSerwist(withNextIntl(nextConfig));
