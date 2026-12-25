#!/usr/bin/env node
// @ts-check
/**
 * Each route's first-load JavaScript, read from a production build, and the check that none is over its ceiling
 * (stats.mjs JS_CEILINGS, #276). CI's verify job runs it on the build `npm run test:prod` made, and the A/B perf job
 * (ab.mjs) measures both its builds with the same firstLoadJs() and holds the head to the same ceilings, so the two
 * never disagree. It needs no server and has no run-to-run noise.
 *
 *   node ci/perf/first-load-js.mjs [<tree>]
 *
 * Exits 1 when a route is over its ceiling or missing from the build, naming each.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { jsCeilingFindings, jsCeilingTable } from './stats.mjs';

/** Each visitor route's server manifest, as ci/themes-budget.mjs reads them, the 404's, and the preview's Home. */
const JS_ROUTES = { Home: 'page', 'A series': 'work/[slug]/page', 'The Viewer, cold': 'work/[slug]/photo/[photoId]/page', Work: 'work/page', About: 'about/page', 'Not found': '_not-found/page', 'Preview Home': 'curation/preview/[draftId]/site/page' };

/**
 * Each route's first-load JS, gzipped at level 9: rootMainFiles plus the route's entryJSFiles, metadata left out. Null
 * figures where the build has no manifest for the route, or one that lists none of its files.
 * @param {string} tree @returns {import('./stats.mjs').RouteJs[]}
 */
export function firstLoadJs(tree) {
  const root = path.join(tree, '.next');
  const main = JSON.parse(fs.readFileSync(path.join(root, 'build-manifest.json'), 'utf8')).rootMainFiles;
  return Object.entries(JS_ROUTES).map(([name, route]) => {
    const none = { name, gzip: null, raw: null, files: null };
    const file = path.join(root, 'server', 'app', `${route}_client-reference-manifest.js`);
    if (!fs.existsSync(file)) return none;
    /** @type {{ __RSC_MANIFEST?: Record<string, { entryJSFiles: Record<string, string[]> }> }} */
    const scope = {};
    new Function('globalThis', fs.readFileSync(file, 'utf8'))(scope);
    const entries = Object.entries(Object.values(scope.__RSC_MANIFEST ?? {})[0]?.entryJSFiles ?? {}).filter(([entry]) => !entry.includes('metadata'));
    if (entries.length === 0) return none;
    const files = new Set(/** @type {string[]} */ (main));
    for (const [, list] of entries) for (const item of list) files.add(item);
    let gzip = 0;
    let raw = 0;
    for (const item of files) {
      const bytes = fs.readFileSync(path.join(root, item));
      raw += bytes.length;
      gzip += zlib.gzipSync(bytes, { level: 9 }).length;
    }
    return { name, gzip, raw, files: files.size };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const routes = firstLoadJs(path.resolve(process.argv[2] ?? '.'));
  const markdown = `## First-load JS\n\n${jsCeilingTable(routes).join('\n')}\n`;
  process.stdout.write(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  const findings = jsCeilingFindings(routes);
  for (const { message } of findings) console.error(`::error::${message}`);
  process.exitCode = findings.length > 0 ? 1 : 0;
}
