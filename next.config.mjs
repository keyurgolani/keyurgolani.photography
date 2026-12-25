// #14's curator paths. proxy.ts 404s them unless CURATION_ENABLED is true.
const CURATOR_SOURCES = ['/curation/:path*', '/api/curation/:path*'];
// #16's preview site subtree, the one curator path a same-origin frame may embed.
const PREVIEW_SITE_SOURCES = ['/curation/preview/:draftId/site', '/curation/preview/:draftId/site/:path*'];

// Every response. No HSTS here: Cloudflare terminates TLS for the site, so it's set at the edge.
const SITE_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

// The tab and home-screen icons. Every page links them with their own content's hash in the query, so a changed icon is
// a new address and arrives at once, and a day's cache only spares the visitor asking again.
const ICON_SOURCE = '/:icon(favicon\\.ico|icon\\.svg|apple-icon\\.png)';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  poweredByHeader: false,
  // Every visitor's page has its title, description and share tags in its head. Next streams them after the body
  // when they take a moment, and moves them by script, so About, which reads the portrait's file for its share picture,
  // now and then had none for a reader without scripts, or for a crawler Next doesn't know.
  htmlLimitedBots: /.*/,
  // Every curator response: never cached, indexed, framed, or sent as a
  // referrer. The framing policy is its own entry, so #16's preview can
  // override it for its own path. lib/curation/auth/policy.ts holds the same
  // values, and proxy.ts sends them on the responses it refuses.
  async headers() {
    return [
      // First, so every entry below overrides it for a key the two share.
      // Nothing frames a visitor page: the owner's other site sends frame-src 'none'.
      { source: '/:path*', headers: SITE_HEADERS },
      // No policy here sends script-src, so the root layout's two inline scripts run unhashed. A future script-src must
      // allow the submit gate (components/site/submitGateScript.ts) by the same nonce or hash as THEME_INIT_SCRIPT, or
      // the Inbox's early presses post again (__tests__/curatorBoundary.test.ts checks both hashes).
      { source: '/:path*', headers: [{ key: 'Content-Security-Policy', value: "frame-ancestors 'self'" }] },
      { source: ICON_SOURCE, headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] },
      ...CURATOR_SOURCES.map((source) => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      })),
      ...CURATOR_SOURCES.map((source) => ({
        source,
        headers: [{ key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }],
      })),
      // #16's preview: only the draft's visitor site may be framed, by the
      // curator frame on the same origin. Later entries win for the same
      // header, so each response still carries one CSP.
      ...PREVIEW_SITE_SOURCES.map((source) => ({
        source,
        headers: [{ key: 'Content-Security-Policy', value: "frame-ancestors 'self'" }],
      })),
    ];
  },
  // lib/storage/config.ts and lib/siteConfig/dir.ts keep their run-time paths
  // out of the trace. These excludes keep out the default data root, whose
  // registry holds curator-only metadata, the library's original photos, and
  // the default site config folder, whose portrait is read from the host and
  // never ships in the image, should anything else reach them.
  outputFileTracingExcludes: {
    '*': ['./portfolio-data/**/*', './public/assets/photos/**/*', './site-config/**/*'],
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 86400, // 1 day
    deviceSizes: [400, 800, 1200, 1920],
    imageSizes: [400, 800],
    // A response over this limit hangs /_next/image instead of failing, so it stays high.
    maximumResponseBody: 500_000_000,
    // /_next/image optimizes nothing of the site's own. Since #13's slice E no
    // page uses next/image: photos are /media sets ResponsivePhoto draws from
    // their own variants, and About's portrait, which Home's intro shows too,
    // comes from the site config folder at /about/portrait/. No public file
    // is a static import, so nothing needs /assets/profile/** either. Next
    // adds /_next/static/media/** itself at load, for a statically imported
    // image, and refuses every other url with a 400. proxy.ts refuses a url
    // under /assets/photos there too, before the optimizer's cache can answer,
    // and 404s one that encodes its way out of /_next/static.
    localPatterns: [],
  },
};

export default nextConfig;
