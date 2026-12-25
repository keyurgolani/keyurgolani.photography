# Releasing and deploying

Production runs one release tag for both containers. `main` tags an image `sha-<commit>` only after CI passes and that exact image passes the smoke test, and a release copies that digest. Releases never rebuild.

## What CI checks

Every pull request runs `.github/workflows/ci.yml`, whether it targets `main` or `next`:

| Job | What it does |
|---|---|
| `Lint, unit tests, build` | Checks that `.nvmrc` holds a bare Node major and the `Dockerfile` base image matches it, then runs `npm ci`, `npm run lint`, `npm test -- --run`, a check that `scripts/host/legacy-move-aside.sh` refuses a library on a read-only bind mount, `npm run test:prod`, `ci/check-standalone.sh`, `npm run check:prerender`, the [JavaScript budget](#the-javascript-budget), and `npm run smoke:media`. `npm run test:prod` runs `npm run build`, serves a copy of `.next/standalone` on a temp data root, publishes twice and rolls back once, and checks that `/api/ready`, #6's Home records endpoint (`/api/catalog/home/series/<seriesId>/photos/<photoId>`), and `/media` follow each activation without a restart, and that the endpoint's ETag gets 304 only while the same revision and build are served, through a restart, and not after a new build ID. Before the first publish, it checks that the site serves nothing: `/api/ready` and the endpoint answer 503 with `not-published`, Home and Work answer 500, `/api/photos` and v1.4.0's Home records route, `/api/catalog/home/photos/<photoId>`, 404, `/gallery` 308 to `/work`, and a photo's seven legacy derivatives, planted on disk as a v1.6 watcher left them, 404 directly and 400 through `/_next/image`, as they do throughout. It also checks that no public JSON response or page names a legacy derivative or an original source path, that `/media` sets are `immutable`, and that `/api/image`, `/api/photos` and v1.4.0's Home records route are 404. A second server then keeps serving the revision it loaded, as `degraded` and with the same ETag, once its active pointer is damaged and then removed. A third, whose only request after its publish is `/api/ready`, reports that revision as `degraded`, never `not-published`, once `catalog/` is moved out of its data root. A fourth serves #17's replacement: a published photo gets other pixels, the curator confirms them, and a publish serves the new set while the old URLs answer 404; a rollback to the first revision then serves the old URLs again, with the same bytes, and the new ones answer 404, with no restart. Two more files serve copies of their own and read the raw HTML as a browser and as Twitterbot: `test/prod/pageFreshness.test.ts` checks that Home's and Work's revision markers and the series page's `catalog-revision` meta tag and `main` marker follow publishes, a rollback from the test process, a restart, and a `photos rollback`, with `/api/ready`, and that all four pages, the Viewer by its `catalog-revision` meta tag, still show that rollback after another restart; that on a copy of the data root, served by its own server, the Viewer's meta tag follows a caption publish and a rollback while the original root stays byte-identical; that the series and Viewer heads stay inside `<head>`, and the Viewer's raw HTML holds its heading, counter, caption, alt and AVIF and WebP sources; that the series and Viewer pages' 200, 308 and 404 answers and their `Cache-Control` match for both agents; and that the series and Viewer pages answer `/work`'s bare 500 error shell, naming no revision, before the launch and with a damaged pointer, and `test/prod/publishBurst.test.ts` fetches a series page 50 times during 20 publishes and checks that each answer is one whole revision the fetch could have met. Plain `npm test` skips them unless `RUN_PROD_TESTS=1`, and the checks after it run on its build. `ci/check-standalone.sh` fails if the build copied project sources, the default data root, or the library into `.next/standalone`. `npm run check:prerender` fails if the build prerendered a route that reads the data root per request, `/`, `/api/ready`, or another path `ci/check-prerender.mjs` lists. `npm run smoke:media` publishes a small test catalog into a temp data root with `ci/publish-fixture.ts`, and checks that the build's `/media` route serves a set the active revision holds, 404s one whose files exist but which no revision holds, and that `/api/ready` names the revision. |
| `Browser tests` | Runs `npm run test:e2e`, which builds and serves the site against an empty temp photo library and runs `e2e/` in Chromium on a desktop and a Pixel 7 project, and `e2e/home-immersive.spec.ts` in WebKit on an iPhone 13 project, `mobile-webkit`. A second server serves a published Home fixture from the same build, for Home and the pages that need a catalog. A failed run uploads `playwright-report/` and `test-results/`. |
| `Image smoke test` | Runs `ci/check-compose.sh`, builds the image, checks that it runs the Node major in `.nvmrc`, and runs `ci/smoke-image.sh` against it. Then it runs `ci/smoke-watcher-once.sh`, which checks that the image ships the bundled scripts and no dev dependencies or tsx, has the image's node generate a fixture library from the checkout's `test/fixtures`, migrates a data root, runs the image's watcher with `--once` with the library read-only at `/data/library`, checks that it builds a set and `manifest.json` for each photo, writes nothing in the library, deletes nothing after a photo is removed, says `legacyDerivatives: false`, exits 1 on a missing library and on an unset `PHOTOGRAPHY_LIBRARY_DIR`, and 2 on `--force`, and checks the web server on an empty data root and with no data root at all: `/api/ready` and a #6 endpoint answer 503 with `not-published`, `/api/photos` and the other removed endpoints 404, `/gallery` 308s to `/work`, and the legacy derivatives and originals, planted under its `public/` folder as a v1.6 host's library holds them, 404, and 400 through `/_next/image`. Then it runs `ci/smoke-ingest.sh`, which takes a migrated fixture library through the launch publish, the inbox's `new` item, and a replacement of `landscape.jpg` and then its removal, checking the sets, the pointer and `photos status --check`. Last, it runs `npm ci` and `ci/smoke-catalog.sh`, which checks the catalog routes in the image on a migrated fixture library and on a published test catalog, then `photos verify`, `photos history` and `photos rollback --to 1` in the image, then `photos purge` and a dry-run `photos gc`. |
| `Themes, CSS budget and Black parity` | Builds the head and the parity base (`PARITY_BASE`, `next` with the fourth round of polish, #310, in) and runs `e2e/themes/parity.config.ts`: `e2e/themes/dark-parity.spec.ts` compares Dark's computed style, page by page and at each size, against the base, with any allowance it names. A change that moves Dark on purpose across whole pages moves the base instead, in a pull request of its own. Then `ci/themes-budget.mjs` checks each visitor route's first-load CSS against the base, at most +2,500 B gzipped. It also fails when any visitor route's first-load CSS carries a stylesheet from `app/curation/`, naming the route and the module (`ci/curator-css.mjs`). A failed run uploads `test-results/parity/`. |
| `Production audit` | Runs `ci/audit-gate.mjs`, which runs `npm audit --omit=dev` and fails on a high or critical advisory that `.github/audit-allowlist.json` doesn't list. It reads only the lockfile, so it skips `npm ci`. |
| `CI result` | Fails unless all five jobs above succeeded. |

`CI result` is the only required check. A new push to a PR cancels its running CI.

`Production audit` can also turn CI red with no code change. That happens when the npm advisory service is unreachable, when a new high or critical advisory lands on a production dependency, or when an allowlist entry expires. Each of these also fails the `ci` job of a `main` publish, so nothing publishes and no release can be cut until it's fixed. [When the audit blocks `main`](#when-the-audit-blocks-main) covers the recovery.

`ci/check-compose.sh` checks that every image line in `docker-compose.prod.yml` is exactly `ghcr.io/keyurgolani/keyurgolani.photography:${PHOTOGRAPHY_IMAGE_TAG:?...}`, that Compose resolves every service to that one tag and refuses the file when the variable is unset, that the file has no `:latest`, that the services Compose starts by default are exactly the ones in `ci/smoke-services`, the list `ci/smoke-image.sh` starts, that every published port is on the host's 127.0.0.1 whatever `PHOTOGRAPHY_PORT` says and no service uses `network_mode: host`, that `web` mounts the data root once, read-only, and points `PHOTOGRAPHY_DATA_DIR` at it, that every bind of the data root or the library has `create_host_path: false`, and that no service mounts `/app/.next/cache` or `./.next-images-cache`, the `/_next/image` cache bind v1.6.0 removed. A PR that adds a service lists it in `ci/smoke-services` and extends the smoke test to check it.

`ci/smoke-image.sh` starts `web` and `image-watcher` from `docker-compose.prod.yml` on the image under test, with the two photos in `ci/fixtures/library/` as the library and an empty data root. It checks that `/` returns #21's error page as HTML, `/api/health` answers, `/api/ready` answers 503 with `not-published`, `/api/photos` 404, and `/gallery` 308 to `/work`, and that the watcher passes its healthcheck and never restarts. The library starts with a v1.6 host's legacy derivatives in it, none of which serves (404 directly, 400 through `/_next/image`). `image-watcher` mounts it read-only at `/data/library` and can't write it, though the host folder lets anyone, `web` and `curator` have no `/data/library`, and a listing of every file's size, mtime, mode, owner, ctime and SHA-256 must come out the same at each step, so nothing in the stack writes the library. Then it runs the migration runbook in [data-root.md](data-root.md) as uid 1001, checks that `/api/ready` still answers `not-published`, waits for the watcher to build every `/media` set and reads each set's `manifest.json`, for the photos it starts with and for one added while it runs, checks that the heartbeat says `legacyDerivatives: false`, checks that `/media` serves none of them before the first activation, that #6's Home records endpoint answers 503 with `not-published` for each photo, and an original 404s, and that recreating the containers keeps every photo ID, `/media` URL, and set. Last, it runs the watcher with `PHOTOGRAPHY_DATA_DIR` unset and checks that it exits 1 and writes nothing, and runs the watcher and `photos.mjs` with `PHOTOGRAPHY_LIBRARY_DIR` unset and the library at its old path, as on v1.6's compose file, and checks that both exit 1, name the variable, and write nothing. Its only change to the Compose file is an override that binds `web` to 127.0.0.1. CI runs it on the image the PR built, and `Publish to GHCR` runs it again on the exact digest it pushed. To run it locally you need Docker with Compose 2.24.4 or later, for the override's `!override` tag, and a free port, 3000 unless you set `SMOKE_IMAGE_PORT`:

```bash
docker build -t ghcr.io/keyurgolani/keyurgolani.photography:ci-smoke .
ci/check-compose.sh
npm run smoke:image
```

`ci/smoke-catalog.sh` runs the image with `docker run` on two throwaway data roots. On the first, the image generates a fixture library from `test/fixtures`, `photos migrate` gives each photo its ID, and the watcher's `--once` run builds every derivative. With nothing published, `web` must answer 503 with `not-published` at `/api/ready` and at #6's Home records endpoint, 404 `/api/photos` and v1.4.0's Home records route, 308 `/gallery` to `/work`, 404 each legacy WebP the watcher wrote and answer 400 for it through `/_next/image`, and answer the same after a restart. On the second, `ci/publish-fixture.ts` publishes a small test catalog, and `web`, with the first root's library still mounted, must name its revision at `/api/ready` and at the Home records endpoint, answer 409 there for another revision, still 404 `/api/photos` and each legacy WebP, serve a set the revision holds from `/media` with `immutable`, its ETag, and a 304 to that ETag, and 404 a set no revision holds. After a restart on that root, `/api/ready` must answer exactly as before it, naming the same revision, and the set must still serve. `ci/publish-fixture.ts` publishes twice, the second revision only retitling a series, so `web` names revision 2. Then `photos verify` runs in the image, passes, fails on a byte flipped in a served set and passes once it's back, `photos history --json --revisions` must list revision 2 live and revision 1 as one a rollback can return to, and `photos rollback --to 1 --yes --expect-active <revision 2>` must roll back: the running `web` names revision 1 at `/api/ready` with no restart, the same after one, and still serves the set, and #6's Home records endpoint serves revision 1 and answers 409 for revision 2, before the restart and after it. Last, on the same root, handed to uid 1001 as `docs/data-root.md`'s setup does, and with every command but the root check run as uid 1001, the uid `web` runs as, `photos purge` takes down the fixture's photo that no series lists and no revision holds: its dry run must print the "Takes down" line and write nothing, `--yes` as root must exit 1 with `WRONG_OWNER` and write nothing, not even a lock, `--yes` as uid 1001 must write only its tombstone, the running `web` must answer 410 `no-store` for the set with no restart, which it can only if it reads the `0600` tombstone, `gc --set-aside` of that folder and `gc`'s dry run as root must exit 1 with `WRONG_OWNER` and take no lock, and `photos gc`, run only as a dry run, must keep the photo's asset-revision folder as taken down less than 7 days ago and change nothing, `locks/` included. No mode is widened, and the smoke never runs `gc --apply`. `ci/publish-fixture.ts` runs on the machine, not in the image, so run `npm ci` first. `web` publishes a random port on 127.0.0.1:

```bash
npm run smoke:catalog
```

`ci/smoke-ingest.sh` runs only the image's own commands, with `docker run --network none`, on a throwaway library and data root, so it publishes no port and shows the bundled CLI and watcher need no network. The image generates the fixture library, `photos migrate` gives each photo its ID, the watcher's `--once` run builds every set with the library read-only at `/data/library`, and the owner's commands, `draft:init`, `edit`, `sequence`, `series`, `describe` and `publish --confirm-launch --expect`, publish the launch revision. One photo added to the library then gets exactly one `new` inbox item from the next `--once` run, which `curation show` reads and `curation defer` defers, and a second run records nothing. Then `landscape.jpg` gets other pixels in place: `--once` must build their set beside the published one, keep every other set, open a replacement item and write nothing under `catalog/`, so the pointer still names the launch revision, and `photos status --check` must pass. Last, `landscape.jpg` is moved out of the temp library, into the smoke's temp root beside it, as deleting it would leave the library: `--once` must mark the photo missing and keep both its sets and every other, still writing nothing under `catalog/`, `photos status --check` must exit 1 with `missing-open` alone, naming that photo, and `photos verify` must still pass the launch revision. It needs only jq on the machine:

```bash
npm run smoke:ingest
```

A PR runs its own copy of `ci.yml` and `ci/`, so a PR that edits `.github/workflows/`, `ci/`, or `.github/audit-allowlist.json` can weaken the check that gates it. Read those diffs by hand.

## The JavaScript budget

Each visitor route's first-load JavaScript, gzipped, has a ceiling ([#276](https://github.com/keyurgolani/keyurgolani.photography/issues/276)). `node ci/perf/first-load-js.mjs` reads a build's figures from its manifests and fails when a route is over its ceiling, naming the route, its figure, its ceiling and the overage, or when a route is missing from the build. It runs in two places, on the same function and the same ceilings: `Lint, unit tests, build`, on every pull request, and the `Perf A/B` workflow, on the head it measures for a release, where its table also shows the base.

The rule used to be v1.2.0's figure plus 3,000 B, written down in #132 and checked by nothing, and Home had grown 1,434 B past it before its animation library went (#276). So the ceilings start from what each route weighed when the check was added, plus 1,000 B. The figures have no run-to-run noise, so the 1,000 B is only room for small changes.

| Route | v1.2.0 + 3,000 B | When the check was added | Ceiling |
|---|---|---|---|
| Home | 207,230 B | 171,277 B | 172,277 B |
| A series | 168,202 B | 161,617 B | 162,617 B |
| The Viewer, cold | 164,598 B | 158,992 B | 159,992 B |
| Work | 155,604 B | 154,733 B | 155,733 B |
| About | 155,746 B | 149,642 B | 150,642 B |
| Not found | 148,625 B | 147,256 B | 148,256 B |

The preview's Home is the curator's alone, so it's in the table the check prints and never fails it.

The ceilings are `JS_MEASURED` plus `JS_MARGIN` in `ci/perf/stats.mjs`. A route that needs more raises its own `JS_MEASURED` figure in the pull request that needs it, which says what the bytes buy. One that gets lighter by more than the margin lowers it, so the room doesn't fill up unseen.

## The audit allowlist

`.github/audit-allowlist.json` is a JSON array, empty by default. Each entry lets one advisory through until it expires:

```json
[
  {
    "id": "GHSA-xxxx-xxxx-xxxx",
    "package": "next",
    "reason": "Why the advisory doesn't reach this site.",
    "expires": "YYYY-MM-DD"
  }
]
```

All four fields are required. `id` is the advisory's GHSA ID, or `npm:<number>` for an advisory without one, and `package` is the vulnerable package as `npm audit` names it. The entry covers that advisory through its `expires` date in UTC, which can be at most 90 days out, and the audit fails from the next day. Add one only when no release of the package, or of the parent that pins it, fixes the advisory, and try an npm `overrides` pin first. An entry that matches nothing only warns, so the PR that fixes the advisory stays green. Delete the entry in that PR or the next one.

## Dependency updates

Dependabot opens grouped weekly version updates against `next`, as `.github/dependabot.yml` sets up, and they go through the same CI and promotion as any other PR. Security updates, once they're turned on in Code security settings, always open against `main`, and the groups and ignores in `dependabot.yml` don't apply to them. Since `main` only moves by promotion, land a security PR's change through a PR into `next` and close it, and if one does get merged on `main`, merge `main` back into `next` before the next promotion.

### The 404 before JavaScript on each Next.js bump

A series or Viewer address that doesn't resolve answers 404 with the not-found title and `noindex`, and a plain copy of the not-found page, which shows until the browser's JavaScript has drawn the real one, and for good with JavaScript off ([#177](https://github.com/keyurgolani/keyurgolani.photography/issues/177)). The page throws `notFound()`, which Next catches only in a client error boundary, and React's server renderer never runs error boundaries. So Next sends its fixed error shell, `<html id="__next_error__">` with an empty `<body>`, and the not-found page arrives only in its payload, for the browser's JavaScript to draw. An address no route matches, such as `/no-such-page`, renders in full, since nothing throws. Next 16.4.2, which `v2.0.0` ships, 16.4.5 and 16.5.0-canary.44 all still do this. What a client component gives `useServerInsertedHTML` before the throw still goes out with the shell, so the two pages send the plain copy that way (`components/site/Missing.tsx`, `lib/site/earlyPage.ts`), and React clears it from the body as it draws the page, and `e2e/missing-page.spec.ts` fails if a Next upgrade stops it. `proxy.ts` can't work around it: it reads nothing from the data root, so it can't tell which addresses exist, and Next hides the RSC headers from it, so it can't tell a page load from a soft navigation.

Recheck it on every PR that bumps `next`, which Dependabot opens in its `next-react` group. On the PR's branch, after `npm ci`:

```bash
grep -c getDerivedStateFromError node_modules/next/dist/compiled/react-dom/cjs/react-dom-server.node.production.js
grep -n -A8 "id: '__next_error__'" node_modules/next/dist/server/app-render/app-render.js
```

On Next 16.4.2 this prints the lines below. The line numbers move from one release to the next; what counts is the `0` and the empty `body`.

```text
0
1322:        id: '__next_error__'
1323-    }, createElement('head', null), createElement('body', null, process.env.__NEXT_DEV_SERVER && err ? createElement('template', {
1324-        'data-next-error-message': err.message,
1325-        'data-next-error-digest': 'digest' in err ? err.digest : '',
1326-        'data-next-error-stack': err.stack
1327-    }) : null));
1328-    const partialPrefetching = Boolean(ctx.renderOpts.partialPrefetching) || await (0, _instantconfig.anySegmentHasPartialPrefetchingEnabled)(tree);
1329-    const initialTree = await (0, _createtransporttreefromloadertree.createFullTransportTreeFromLoaderTree)(tree, errorHints, errorPrefetchInliningEnabled, ctx.missingPrefetchHintPolicy, partialPrefetching, getDynamicParamFromSegment, ctx.renderOpts.notFoundParams);
1330-    // Attach the error shell as the root's render output. Vary params are not
```

`0` from the first means React's server renderer still runs no error boundary. The second shows the shell: a `body` that holds nothing but a development-only error `template` is still empty. With both unchanged, the limit stands, and the bump goes through like any other. To check a Next release before any PR names it, read the same two files from Next's repository at its tag, with nothing installed. Set `V` to the version:

```bash
V=16.4.5
gh api -H 'Accept: application/vnd.github.raw' "repos/vercel/next.js/contents/packages/next/src/compiled/react-dom/cjs/react-dom-server.node.production.js?ref=v${V}" | grep -c getDerivedStateFromError
gh api -H 'Accept: application/vnd.github.raw' "repos/vercel/next.js/contents/packages/next/src/server/app-render/app-render.tsx?ref=v${V}" | grep -n -A13 "id: '__next_error__'"
```

With `V=16.4.2`, the version `v2.0.0` ships, this prints:

```text
0
2302:      id: '__next_error__',
2303-    },
2304-    createElement('head', null),
2305-    createElement(
2306-      'body',
2307-      null,
2308-      process.env.__NEXT_DEV_SERVER && err
2309-        ? createElement('template', {
2310-            'data-next-error-message': err.message,
2311-            'data-next-error-digest': 'digest' in err ? err.digest : '',
2312-            'data-next-error-stack': err.stack,
2313-          })
2314-        : null
2315-    )
```

If either answer changes, Next may now render the not-found page on the server. Then the bump goes in a PR of its own, through the full gate, and that PR shows the fix. On a server for `e2e/series.spec.ts`'s catalog, whose `sentinel-draft` series is a draft, this prints `0` today, since the plain copy's `<main>` has no class, and `1` once it's fixed:

```bash
curl -s http://127.0.0.1:<port>/work/sentinel-draft | grep -c '<main class'
```

In the same PR, `e2e/series.spec.ts`'s "every not-found case answers the same status, title, and page" and `e2e/viewer.spec.ts`'s "a former series slug answers 308 to the canonical URL…", which today check only the title in the raw HTML, switch to asserting the not-found page there: its `<main>`, its heading and its "All bodies of work" link. `Missing` goes back to a plain `notFound()`, and the known limit comes out of the release notes.

## Rulesets

These live under Settings > Rules > Rulesets. `CI result` only shows up in the status check suggestions after it has run once.

Branch ruleset `main`:

1. Enforcement Active, targeting the default branch, with an empty bypass list.
2. Restrict deletions and Block force pushes.
3. Require a pull request before merging, with 0 required approvals, since GitHub doesn't let an author approve their own PR.
4. Require status checks to pass, with `CI result` from GitHub Actions. Leave "Require branches to be up to date before merging" off. `main` runs CI again after every merge, and that run gates publishing.
5. Under the pull request rule, set Allowed merge methods to Merge only, so every promotion is a merge commit and `next` and `main` keep one history.

Tag ruleset `release tags`:

1. Target tags matching `v*`, with Repository admin on the bypass list.
2. Restrict creations, Restrict updates, and Restrict deletions, so only the owner can cut, move, or delete a release tag.

With no bypass on `main`, the owner's changes go through PRs too. In an emergency, set the ruleset to Disabled, push, and set it back to Active.

## What `main` publishes

Every push to `main` runs `Publish image` (`.github/workflows/publish.yml`):

1. `ci` runs the same jobs as a PR.
2. `Publish to GHCR` runs only after CI passes. It pushes the image by digest, pulls that digest back, and runs `ci/smoke-image.sh` against it. Only then does it tag it `ghcr.io/keyurgolani/keyurgolani.photography:sha-<first 7 characters of the commit>`, so a `sha-` tag only ever exists for an image that passed the smoke test. A run that finds this commit's `sha-` tag already there reuses it instead of building again. The job summary has the digest and the `PHOTOGRAPHY_IMAGE_TAG=sha-...` line.
3. `Mirror to Docker Hub` copies that digest to `keyurgolani/keyurgolani.photography:sha-...` on Docker Hub.

`main` never writes `latest` or a version tag. Publishes run one at a time, in push order, and waiting runs queue instead of being dropped. To retry a failed one, use Re-run failed jobs.

The mirror needs the `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` secrets. Without them it warns and succeeds. A Docker Hub failure fails only the mirror job, never the GHCR publish or a release.

### When the audit blocks `main`

When `Production audit` fails in a `main` publish, that commit never gets a `sha-` tag, so it can't be released. Re-run failed jobs only helps when the advisory service was unreachable. For a new advisory or an expired allowlist entry:

1. Land a fix, or a dated allowlist entry, through a PR into `next`.
2. Promote `next` to `main` again, and wait for that merge's `Publish to GHCR` job to succeed.
3. If a release tag was already pushed on the blocked commit, delete it with the admin bypass on the tag ruleset, since every `vX.Y.Z` tag counts when deciding `latest`:

   ```bash
   git push origin --delete vX.Y.Z
   ```

4. Tag the new `main` commit.

## Cutting a release

Releases come from `main` only. Tag a `main` commit whose `Publish to GHCR` job succeeded, never a commit that is only on `next`.

1. Bump the version with `npm version X.Y.Z --no-git-tag-version` in a PR into `next` that changes nothing else. It sets `version` in `package.json` and both copies in `package-lock.json`. Plain `npm version` also commits and puts a local `vX.Y.Z` tag on that commit. Pushed, that tag isn't on `main`, so its release fails; kept, it blocks tagging the real `main` commit later.
2. Promote `next` to `main` through a PR, merged with a merge commit, and wait for that merge's `Publish to GHCR` job to succeed. A red Docker Hub mirror doesn't block a release. To retry a failed publish, use Re-run failed jobs. The publish job reuses the `sha-` image if it already exists.
3. Tag that `main` commit and push that one tag:

   ```bash
   git tag vX.Y.Z <main commit>
   git push origin vX.Y.Z
   ```

Never `git push --tags`. Never tag a commit from before this process existed, because its own `deploy.yml` still publishes `latest` the old way. If a release fails because the tag doesn't match `package.json`, delete that tag, because every `vX.Y.Z` tag counts when deciding `latest`.

The tag starts `Release` (`.github/workflows/release.yml`). Its `Promote release` job:

1. Runs `ci/release-plan.mjs`, which fails unless the tag is `vX.Y.Z` and matches `version` in `package.json` at the tagged commit. Pre-release tags such as `v1.2.0-rc.1` fail too. To try a build on the host before releasing it, pin its `sha-` tag.
2. Fails at once if the tagged commit isn't on `main`.
3. Waits up to 40 minutes for that commit's `Publish to GHCR` job to succeed. If the job failed or was skipped, the release fails without publishing anything. It also fails if no `Publish image` run for the commit shows up within about 5 minutes. A commit that reached `main` inside a merge never gets its own run, so tag the merge commit.
4. Looks up the digest of `sha-<commit>` and checks that its `org.opencontainers.image.revision` label is the tagged commit, since seven characters can collide.
5. Fails if GHCR already has `vX.Y.Z` with a different digest. The same digest means a re-run, which succeeds and changes nothing.
6. Reads the release tags on GitHub again and fails if the tag no longer names this commit, so deleting or moving a tag stops a release that is still waiting and it publishes nothing. Then it copies `sha-<commit>` to `vX.Y.Z`, and to `latest` when `vX.Y.Z` is the highest `vX.Y.Z` tag there, and checks that every new tag has the same digest. Versions compare as numbers, so `v0.10.0` beats `v0.9.0`, and pushing an old tag again never moves `latest` back.
7. Mirrors the same tags to Docker Hub by digest. Docker Hub `latest` only moves when GHCR `latest` has the same digest, so re-running an old release's mirror never moves it back.

Releases run one at a time, and waiting ones queue. The job summary shows the version, the digest, whether `latest` moved, and the `PHOTOGRAPHY_IMAGE_TAG=` line for the host.

## Deploying

Start from the tag the host runs now. It's the `PHOTOGRAPHY_IMAGE_TAG` line in the `.env` next to `docker-compose.prod.yml`, and `docker inspect --format '{{.Config.Image}}' <web container>` shows the image `web` really runs. Note it, since [Rollback](#rollback) goes back to it.

A release's notes describe what changed since the release before it, so a host that skipped a release also takes every step the skipped ones listed. When any release between the running one and the new one changed a setting in `docker-compose.prod.yml`, install the new file first, the way the slice C block of #10 below does: fetch it, check it with your override, keep the old copy as `docker-compose.prod.yml.before-vX.Y.Z`, then move it in. A release whose file changes only a comment, such as `v2.0.0`, runs on the older file, and its section says so. `v1.2.1` changed a setting, giving `curator` the read-only `./site-config` mount, so a host on `v1.2.0` installs the new file on the way to any later release.

When the host has an override, as the override rules further down this section describe, every command here names both files, `-f docker-compose.prod.yml -f <override>`, or runs as plain `docker compose` with the symlink layout below. `-f docker-compose.prod.yml` alone leaves the override out, so its photos path, networks, and services, a tunnel or proxy included, drop out of the project. The commands below write the two-file form.

Back up before you deploy. Stop `image-watcher`, and `curator` if it runs, so neither writes while you copy. `web` keeps serving. Copy `./portfolio-data` and `./site-config` to a dated folder, as [Backing up](data-root.md#backing-up) describes, then start them again. On a small data root this takes seconds:

```bash
docker compose -f docker-compose.prod.yml -f <override> stop image-watcher
# only if curator runs:
docker compose -f docker-compose.prod.yml -f <override> stop curator
# copy ./portfolio-data and ./site-config, as data-root.md's Backing up describes
docker compose -f docker-compose.prod.yml -f <override> start image-watcher
```

Start `curator` again only if it was running, with `--profile curator start curator`, since it sits behind that profile. Then set the new tag in `.env`. Compose reads that file on its own.

```bash
PHOTOGRAPHY_IMAGE_TAG=vX.Y.Z
```

To pin the exact image too, add the digest from the release's job summary: `PHOTOGRAPHY_IMAGE_TAG=vX.Y.Z@sha256:<digest>`. Compose then pulls that digest whatever the tag names later.

Then pull and restart the site's own services, by name:

```bash
docker compose -f docker-compose.prod.yml -f <override> pull web image-watcher
docker compose -f docker-compose.prod.yml -f <override> up -d --no-deps web image-watcher
```

Without an override, leave out `-f <override>`. Add `curator` to both lines when it runs, since it starts only by name. Naming the services keeps `pull` and `up -d` off everything else in the project, such as a tunnel or proxy in the override, which an unscoped `pull` would update and an unscoped `up -d` would recreate. `--no-deps` also starts nothing those services depend on, so it won't start a service a release adds. A release that adds one names it in its notes, and the version check above catches it on the way.

Both services switch together. Every `docker compose -f docker-compose.prod.yml` command needs `PHOTOGRAPHY_IMAGE_TAG`, not just `up`, so `pull`, `ps`, `logs`, and `down` refuse to run without it too. A `PHOTOGRAPHY_IMAGE_TAG` exported in your shell overrides `.env`. Nothing pulls `:latest` anymore, so every release needs this `.env` edit.

The first release with #16's review stamps (#16's 16-1) needs one step after `up -d`, before any hand edit of `authored/`: run a dry run once, so the one-time review backfill records what the records hold now. Until a command writes it, a hand edit still counts as made before the upgrade. A dry run publishes nothing. Besides the marker, `authored/review-backfill.json`, it writes only the candidate and its diagnostics:

```bash
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs publish --dry-run --actor <name>
```

Take the usual data-root backup before this upgrade: an image rollback past it needs that copy of `authored/` to edit or publish again, as [Rollback](#rollback) says.

`v1.1.0`, the first release with Phase 0 of [replacement and missing files (#17)](https://github.com/keyurgolani/keyurgolani.photography/issues/17), needs two one-time steps, and only with the new image running them. Before it, derivative URLs were marked `immutable` for a year, so `./.next-images-cache` holds `/_next/image` copies made under that header, and an older image refills it and has no `images:cleanup`. Deploy `v1.1.0` this way instead of the plain `pull` and `up -d`. The cache files belong to the container's uid 1001, and a host user's `rm` can fail on them, so the `rm` runs inside the new `web` image:

```bash
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml stop web
docker compose -f docker-compose.prod.yml run --rm --no-deps web sh -c 'rm -rf /app/.next/cache/images/*'
docker compose -f docker-compose.prod.yml up -d
```

Then run `images:cleanup` once, while the host still runs `v1.1.0` and its compose file, before upgrading. No later release has it: the first release with slice C of #10, whose image has no tsx, also has slice C of #13, which removes the script, so no image ships a bundled copy. Its dry run lists what the old pipeline left behind, including every `cache/dynamic` file from the removed `/api/image` route, and the second command deletes exactly that list:

```bash
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher npx tsx scripts/imageCleanup.ts
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher npx tsx scripts/imageCleanup.ts --apply --plan <hash>
```

The first release with slice A of [stable photo identity (#10)](https://github.com/keyurgolani/keyurgolani.photography/issues/10) needs a step too. The Gallery grid and lightbox now show the derivatives instead of the original files, and derivatives written before it ignored the EXIF orientation, so a photo whose file carries an orientation tag shows turned or mirrored until its derivatives are rebuilt. The watcher rebuilds them by itself. The first time it starts on a library, it rebuilds the set of every photo with an orientation tag, and of every photo it can't read to tell, which it logs as unreadable. Once each of them is written or has failed, it records that in `cache/upright-rebuild.json` in the library, so later starts skip it. A photo that failed is listed there, and each start tries it again until it builds. If the watcher stops first, or a photo changes while it is rebuilt, the next start rebuilds them all again. The watcher has to be able to write `cache/`; it logs at start when it can't. The old derivatives keep serving until each photo's new set is written.

On a host that already ran a release with slice A, the watcher has already rebuilt them, so skip the rest of this step.

To see which photos it rebuilds, run the migration dry run the way the [migration runbook](data-root.md#migration-runbook) does, with `run --rm --no-deps` while the watcher is stopped, before the new watcher first starts. The deploy blocks for the first release with slice C, below, do that after their `pull`, before the migration and the `up -d` that follow them, with `node dist/scripts/photos.mjs migrate --dry-run`, since that image has no tsx. It changes nothing in the library, adds only a plan and a report under `identity/migration/` in the data root, and prints the report's path. Read the report once the block is done:

```bash
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher cat <report path>
```

Its "Orientation-tagged files" section lists them, except any the library reaches through a symlink, since the dry run reads no file through one. If it says "None." and no photo in the library's top folder is a symlink, skip the rest. Otherwise wait for the watcher to log that it rebuilt them:

```bash
docker compose -f docker-compose.prod.yml logs image-watcher | grep -E 'orientation-tagged|unreadable'
```

Once it logs that it rebuilt the sets of the orientation-tagged photos, and of any unreadable ones, clear `./.next-images-cache` the same way as above, so `/_next/image` drops the copies it made from the old derivatives. If it also names photos that failed to rebuild, fix or remove those files, and clear the cache again once it logs that it rebuilt them. If this is also the first release with Phase 0, this one clear, after the rebuild, covers both.

The first release with slice C of [stable photo identity (#10)](https://github.com/keyurgolani/keyurgolani.photography/issues/10) needs the new `docker-compose.prod.yml` on the host, and the data root, `./portfolio-data`, and `./.next-images-cache` created and owned by uid 1001 before the first `up`. (`v1.6.0`'s file no longer mounts `./.next-images-cache`, so a host going straight to it may leave that folder out of the blocks below.) The old compose file runs the watcher with tsx, which the image no longer has, and the new one never creates a missing data root or image cache, so the containers don't start without them. A `./.next-images-cache` that Docker created for the old file belongs to root, and the `chown` in the blocks below hands it to uid 1001. The new file also publishes `web` on the host's 127.0.0.1 only, port `PHOTOGRAPHY_PORT` or 3000, so whatever serves the site to the internet has to reach it there, such as a reverse proxy or a tunnel running directly on the host. A proxy or tunnel that runs in a container can't: the host's 127.0.0.1 isn't its 127.0.0.1. Run it as a service in the override below instead, so it joins this project's network, and point it at `http://web:3000`. That service may publish 80 and 443 itself.

On that network, the proxy or tunnel reaches `web` by its service name or by a network alias. If its configured origin names another host, such as the service name an older compose file used, give `web` that name as an alias in the override, rather than changing the proxy's own configuration:

```yaml
services:
  web:
    networks:
      default:
        aliases:
          - <origin name>
```

`web` stays on the same `default` network, and the alias only adds a name for it there. A proxy that stays in a Compose project of its own has to join this project's `default` network as an external network before either name resolves.

Keep the host's current file, and find what this host changed in it. Compare it with the repository's file for the release the host runs now, `v<current>`, the tag you noted before changing `.env`, not with the new one, which also has the repository's own changes. Then fetch the new file beside it. The `[ -e ... ] ||` keeps the first copy if you run these again:

```bash
[ -e docker-compose.prod.yml.before-vX.Y.Z ] || cp -p docker-compose.prod.yml docker-compose.prod.yml.before-vX.Y.Z
curl -fsSL -o docker-compose.prod.yml.current https://raw.githubusercontent.com/keyurgolani/keyurgolani.photography/v<current>/docker-compose.prod.yml
diff -u docker-compose.prod.yml.current docker-compose.prod.yml.before-vX.Y.Z
curl -fsSL -o docker-compose.prod.yml.new https://raw.githubusercontent.com/keyurgolani/keyurgolani.photography/vX.Y.Z/docker-compose.prod.yml
```

If the diff shows changes made on this host, don't copy them into the new file:

- A different host port goes in `.env` as `PHOTOGRAPHY_PORT=<port>`, never in an override.
- Anything else, such as another service or photos path, goes in an override file that isn't in the repository, added to every command as `-f docker-compose.prod.yml -f <override>`, so the next release's file replaces cleanly. Compose adds an override's `ports:` to the file's instead of replacing them, so a `ports:` entry for `web` there has to start with `127.0.0.1:` and its list has to be tagged `!override` (Compose 2.24.4 or later), and `web` never takes `network_mode: host`. Otherwise `web` is published on every interface again. These rules are for `web` only. A reverse proxy service in the override may publish 80 and 443, or run with `network_mode: host` and point at `http://127.0.0.1:3000`.

A host whose boot service runs a plain `docker compose up`, with no `-f`, loads `docker-compose.yml`, and `docker-compose.override.yml` beside it whenever that exists. Keep that service and every command here on the same project: install the repository's file as `docker-compose.prod.yml`, as above, point `docker-compose.yml` at it with a symlink in the same folder, and name the override `docker-compose.override.yml`, which Compose loads on its own. This layout is for a deploy folder that isn't a git checkout of the repository. In a checkout, `docker-compose.yml` is the repository's dev stack, and a later `git pull`, `checkout`, or `reset` puts it back in place of the symlink, so the next boot starts the dev stack, as root, on the production library and data root.

If the host's file is a real `docker-compose.yml` today, rename it to `docker-compose.prod.yml` before the steps above, so the saved copy and the diff use it. The `-n` leaves a `docker-compose.prod.yml` that's already there alone, and the `ln` below then refuses too, so check which of the two is the host's file before going on:

```bash
mv -n docker-compose.yml docker-compose.prod.yml
```

Leave no `compose.yaml` or `compose.yml` in that folder, since Compose prefers them, and no `compose.override.yml` or `compose.override.yaml`, since Compose loads that one instead of `docker-compose.override.yml` when both exist. The `ln` refuses to replace a file that's there:

```bash
[ -L docker-compose.yml ] || ln -s docker-compose.prod.yml docker-compose.yml
```

The block's `mv` replaces the file the link points at, so the link keeps working. With this layout, use the override block below with `docker-compose.override.yml` as `<override>`, and run every other command in this guide either as plain `docker compose` or with both files, `-f docker-compose.prod.yml -f docker-compose.override.yml`. `-f docker-compose.prod.yml` alone leaves the override out, so its services don't start. Once the new file is in place, check that the plain command loads the override. This has to list `web`, `image-watcher`, and every service in the override, and `docker compose config` shows each one's settings:

```bash
docker compose config --services
```

If the host's file named a service differently from the repository's, for example, a name from a hand-written compose file, such as `<old-service>` where the repository's file has `web`, that service's container outlives the switch. Compose manages only the services its files name, so `up -d` leaves the old container running, still holding the port it published, and a new `web` on the same port fails to start. Before the block below, list this project's containers with their service names, and the services the new files name. Add `-f <override>` to the second command when you use one:

```bash
docker ps -a --filter "label=com.docker.compose.project=$(docker compose -f docker-compose.prod.yml.new config --format json | jq -r .name)" \
  --format '{{.ID}}\t{{.Label "com.docker.compose.service"}}\t{{.Names}}\t{{.Status}}'
docker compose -f docker-compose.prod.yml.new config --services
```

A container whose service the second list doesn't name is left from an old service name. Remove a watcher left from an old service name by its ID before the block. Removing an old `web` takes the site down until step 4's `up -d` below, after the dry run, the backup and the apply, so leave an old `web` running and add `--remove-orphans` to step 4's `up -d` instead. Removing a container leaves the photos, the data root, and the image cache alone, since they're folders on the host:

```bash
docker rm -f <ID>
```

`--remove-orphans` on step 4's `up -d` removes every container of this project whose service the files don't name, including one an earlier override started that this override no longer has. That `up -d` runs only after the migration, though, so remove a watcher left from an old service name with `docker rm -f` before the block either way. The block's `stop image-watcher` doesn't reach it, and it would keep writing the library while the dry run reads it.

Then install the new file, set up the data root and the image cache, stop the old watcher, and run the slice A dry run above, which is also the migration's dry run. The block stops there, before `up -d`, and the steps after it apply the migration and then deploy. Do it this way instead of the plain `pull` and `up -d`, and only after the `.env` edit. Each half of the switch needs the other: the plain commands would start the old file on the new image, whose watcher command needs tsx, and this block run on the old tag would start the new file on the old image, which has no `dist/scripts`. Either way the watcher crash-loops. So the block checks `.env` first, and stops before it changes anything when the tag isn't there yet. The check takes the tag alone or pinned to a digest, `vX.Y.Z@sha256:<digest>`, as one line with no quotes or spaces. In the `grep` pattern, put the version's digits in place of `X`, `Y`, and `Z` and keep the `\.` between them. The `exit` leaves only the block's subshell, not your shell. On a large library the dry run reads every photo and can take as long as a full identity pass, while the watcher is stopped and the old `web` keeps serving, so let it finish. If you stop it, run the block again: its `mv` reports that the `.new` file is gone, since the first run moved it in, and the rest runs as before:

```bash
(
  grep -Eqx 'PHOTOGRAPHY_IMAGE_TAG=vX\.Y\.Z(@sha256:[0-9a-f]{64})?' .env || { echo ".env doesn't set PHOTOGRAPHY_IMAGE_TAG=vX.Y.Z yet. Nothing was changed." >&2; exit 1; }
  mv docker-compose.prod.yml.new docker-compose.prod.yml
  mkdir -p portfolio-data .next-images-cache
  sudo chown -R 1001:1001 portfolio-data .next-images-cache
  sudo chmod 700 portfolio-data
  docker compose -f docker-compose.prod.yml pull
  docker compose -f docker-compose.prod.yml stop image-watcher
  docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs migrate --dry-run
)
```

With an override, use this block instead. It also checks the merged file, the new one with your override, before anything moves: `web` has to be published on 127.0.0.1 only and stay off the host's network. It needs `jq` on the host, and without it the check fails and stops the block too. The check reads the `.new` file, so when an earlier run already moved it in, as one stopped during the dry run did, the block says so and stops. Fetch the new file again with the `curl` line above and run the block again:

```bash
(
  grep -Eqx 'PHOTOGRAPHY_IMAGE_TAG=vX\.Y\.Z(@sha256:[0-9a-f]{64})?' .env || { echo ".env doesn't set PHOTOGRAPHY_IMAGE_TAG=vX.Y.Z yet. Nothing was changed." >&2; exit 1; }
  [ -e docker-compose.prod.yml.new ] || { echo "docker-compose.prod.yml.new is gone, so an earlier run already moved it in. Fetch it again and rerun this block. Nothing was changed." >&2; exit 1; }
  docker compose -f docker-compose.prod.yml.new -f <override> config --format json |
    jq -e '.services.web.network_mode == null and ([.services.web.ports[]?.host_ip] | unique) == ["127.0.0.1"]' >/dev/null ||
    { echo "With the override, web isn't published on 127.0.0.1 only. Fix the override. Nothing was changed." >&2; exit 1; }
  mv docker-compose.prod.yml.new docker-compose.prod.yml
  mkdir -p portfolio-data .next-images-cache
  sudo chown -R 1001:1001 portfolio-data .next-images-cache
  sudo chmod 700 portfolio-data
  docker compose -f docker-compose.prod.yml -f <override> pull
  docker compose -f docker-compose.prod.yml -f <override> stop image-watcher
  docker compose -f docker-compose.prod.yml -f <override> run --rm --no-deps image-watcher node dist/scripts/photos.mjs migrate --dry-run
)
```

The block leaves the old `web` serving and the watcher stopped. The first release with slice C of #10 is also the first with slice C of [#13](https://github.com/keyurgolani/keyurgolani.photography/issues/13), whose `web` lists photos only from the registry the migration writes, so apply the migration now, before `up -d`. Started first, the new `web` shows no photos on Home and Gallery until it applies. The old image can't run the migration, since it has no `dist/scripts/photos.mjs`, so these steps run the new image through the new compose file, as the block's dry run did, with the old watcher still stopped. With an override, add `-f <override>` after `-f docker-compose.prod.yml` in each command:

1. Back up both folders. This is the [Backing up](data-root.md#backing-up) block without its `stop` and `start` lines, the watcher's and the curator's, since the watcher is already stopped and its `start` would bring the old watcher back while step 3 applies the plan:

   ```bash
   (
     for d in public/assets/photos portfolio-data; do
       [ -d "$d" ] && [ ! -L "$d" ] || { echo "$d must be a real folder, not a symlink. Nothing was archived." >&2; exit 1; }
     done
     mkdir -m 700 -p ~/photography-backups
     (umask 077 && sudo tar -czf - public/assets/photos portfolio-data >~/photography-backups/photography-$(date -u +%Y%m%dT%H%M%SZ).tar.gz)
   )
   ```

2. Read the report the block's dry run printed, and check what step 3 of the runbook lists.
3. Apply the plan the dry run printed, as step 4 of the runbook does. If it refuses because the library changed since the dry run, run the block's dry run line again, read its new report as in step 2, and apply that plan:

   ```bash
   docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs migrate --apply --plan <plan path>
   ```

4. Start the new stack, in place of step 5 of the runbook:

   ```bash
   docker compose -f docker-compose.prod.yml up -d
   ```

5. Check the watcher's progress as step 6 of the runbook says.

Once it's up, check the site from the host, on `PHOTOGRAPHY_PORT` if you set one, and then through the public URL:

```bash
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS https://<public host>/api/health
```

If the first answers and the second doesn't, the proxy or tunnel can't reach `web`. One in a container needs the `http://web:3000` setup above.

[Setting it up](data-root.md#setting-it-up) in data-root.md is the same setup as the block, and the steps after the block are its [migration runbook](data-root.md#migration-runbook), in an order that keeps the old `web` serving until the registry is written.

The first release with slice C of the [atomic catalog publish (#13)](https://github.com/keyurgolani/keyurgolani.photography/issues/13) lists `/api/photos` from the data root's registry instead of reading the library. On a data root the migration hasn't initialized, `/api/photos` and `/api/ready` answer 503 with `registry-missing`, and Home and Gallery show no photos. That's why the steps after the deploy blocks above apply the migration before their `up -d`. Once it's up, check that the site is ready:

```bash
curl -s http://127.0.0.1:3000/api/ready
```

It should report `"mode":"legacy"` and `"state":"ok"`. Until a catalog revision is published, `/media` serves no set and the site keeps serving the legacy derivatives. From `v1.6.0` there is no legacy mode: a data root with nothing published answers 503 with `not-published` instead, and Home and Work show #21's error page, as [v1.6.0](#v160-the-cutover-cleanup) says.

`v1.3.1` changes the host's compose file too: `curator`'s publish reads `CURATOR_PUBLISH` and `CURATOR_HOST_PORT` from `.env`, for the opt-in [LAN mode](curator.md#from-your-home-network). With neither set it publishes on `127.0.0.1:3001` exactly as before, and `web` is the same.

### v1.6.0: the cutover cleanup

`v1.6.0` carries the first PR of slice E of [#13](https://github.com/keyurgolani/keyurgolani.photography/issues/13), which takes legacy mode off the visitor side. On a launched site nothing a visitor sees changes: Home, Work, the series pages and the Viewer read the active revision as before. Gone are `/api/photos`, which answers 404 now, the legacy Home and Gallery, and the lightbox. `/gallery` answers 308 to `/work` in every state. Every path under `/assets/photos` answers 404 and `/_next/image` refuses a url there with 400, as they have since the launch publish, now whatever the data root holds. A data root with nothing published, or no data root at all, no longer falls back to the library: `/api/ready` answers 503 with `"reason":"not-published"`, and Home and Work show #21's error page until the first publish. `/api/ready` keeps its fields; its `mode` is always `"catalog"`.

It also removes v1.4.0's Home records route, `/api/catalog/home/photos/<photoId>`, which `v1.5.0` kept one release for Home pages opened before its loop of featured series, and its mirror in the curator's Preview. Both answer 404 now. Home has asked `/api/catalog/home/series/<seriesId>/photos/<photoId>` since `v1.5.0`, so only a tab left open since `v1.4.x` still asks the old one. It keeps the photographs it has loaded, shows Retry and Skip on the next one, and a reload brings it up to date.

`photos status` changes too. Its `--json` output has no `catalog.mode` any more: `catalog.published` takes its place, `published`, `unpublished` or `unknown`, as the publish check finds the data root, and `unknown` when the data root is unset or unavailable, since `photos status` doesn't read it then. On a data root without its `data-root.json` it still reads the catalog, so the text output names the live revision there too. A script that read `catalog.mode` should read `catalog.published` from `v1.6.0`. Its text output drops the `catalog mode,` prefix from the `Catalog:` line, and with no revision to name, that line says whether nothing is published yet or a revision that published can't be read.

It changes `docker-compose.prod.yml`: `web` no longer mounts `./.next-images-cache` at `/app/.next/cache/images`, since nothing on the site goes through `/_next/image` any more. The host takes three steps, and an optional fourth.

1. **Install the new compose file** before the scoped `pull` and `up -d`, as for `v1.3.1`. Keep the old copy, check the new file with your override, and move it in. The diff should show the removed mount and its comment, and the reworded comment above `image-watcher`, whose `mkdir` and `chown` lines no longer name `./.next-images-cache` and which says `web` writes nothing on the host. Nothing else should differ but what this host changed, which stays in the override as above. With an override, add `-f <override>` after `-f docker-compose.prod.yml.new` and `-f docker-compose.prod.yml` in each command, and add `curator` to the `pull` and `up -d` lines when it runs:

   ```bash
   [ -e docker-compose.prod.yml.before-v1.6.0 ] || cp -p docker-compose.prod.yml docker-compose.prod.yml.before-v1.6.0
   curl -fsSL -o docker-compose.prod.yml.new https://raw.githubusercontent.com/keyurgolani/keyurgolani.photography/v1.6.0/docker-compose.prod.yml
   diff -u docker-compose.prod.yml.before-v1.6.0 docker-compose.prod.yml.new
   PHOTOGRAPHY_IMAGE_TAG=v1.6.0 docker compose -f docker-compose.prod.yml.new config --quiet
   mv docker-compose.prod.yml.new docker-compose.prod.yml
   # set PHOTOGRAPHY_IMAGE_TAG=v1.6.0 in .env
   docker compose -f docker-compose.prod.yml pull web image-watcher
   docker compose -f docker-compose.prod.yml up -d --no-deps web image-watcher
   ```

   `up -d` recreates `web`, since its mounts changed. Then check it from the host and through the public URL: `/api/ready` names the live revision with `"state":"ok"`, `/gallery` sends `/work`, and `/api/photos` is a 404:

   ```bash
   curl -s http://127.0.0.1:3000/api/ready
   curl -sI https://keyurgolani.photography/gallery | grep -i '^location'
   curl -s -o /dev/null -w '%{http_code}\n' https://keyurgolani.photography/api/photos
   ```

2. **Purge Cloudflare's copies of `/_next/image`.** Before the launch the legacy pages loaded the legacy derivatives through `/_next/image`, which sent each copy as `public, max-age=86400, must-revalidate`, and those URLs answer 404 and 400 at the origin now, as they have since the launch publish. Cloudflare's edge keeps a copy only as long as the origin's `max-age` says, a day, unless a cache rule overrides the edge TTL, such as Cache Everything with an Edge TTL of its own, so only such a rule can have kept one past a day after the launch. This repository doesn't hold the zone's cache rules, so check them, or purge anyway, which costs nothing: in the Cloudflare dashboard for `keyurgolani.photography`, Caching, Configuration, Purge Cache, Custom Purge, purge by prefix `keyurgolani.photography/_next/image`, which covers every `?url=…&w=…&q=…` copy, since Cloudflare takes a prefix without its `https://`. A list of URLs isn't the right tool: each copy's URL carries its own `url`, `w` and `q`, and nothing lists them. If the dashboard doesn't offer purge by prefix on the zone's plan, Purge Everything does the same, at the cost of a cold cache for a few minutes. The direct `/assets/photos` derivatives went out as `public, max-age=0`, which a cache that follows the origin never kept, so they need no purge. A browser that loaded a copy before the launch has long since let it go, after its day.

3. **Point anything outside this repository that checks the site at `/api/ready` or `/api/health`.** Nothing in this repository asks for `/api/photos` any more. An uptime monitor, a tunnel's health check, or a dashboard on the host that polls `/api/photos` now sees 404; poll `/api/ready` and look for `"state":"ok"`, or `/api/health`, which answers 200 whenever `web` is up.

4. **Optional: delete `./.next-images-cache`** once `v1.6.0` serves, since nothing mounts it. Its files belong to uid 1001, so a host user's `rm` can fail on them: run it as root, or leave the folder, which harms nothing. Keep it if you might roll back, since the older compose file needs it, as below:

   ```bash
   sudo rm -rf ./.next-images-cache
   ```

**Rolling back** goes to `v1.5.x` with its compose file, never below `v1.2.1` once the catalog has launched, as [Rollback](#rollback) says. The older compose file mounts `./.next-images-cache` and never creates it, so put it back first if step 4 deleted it. Then restore the copy step 1 saved, set the older tag, and run the scoped commands, with `-f <override>` and `curator` as above:

```bash
mkdir -p .next-images-cache && sudo chown 1001:1001 .next-images-cache
cp -p docker-compose.prod.yml.before-v1.6.0 docker-compose.prod.yml
# set PHOTOGRAPHY_IMAGE_TAG in .env back to the v1.5.x tag
docker compose -f docker-compose.prod.yml pull web image-watcher
docker compose -f docker-compose.prod.yml up -d --no-deps web image-watcher
```

`v1.5.x` serves the active revision the same way. On a launched data root it never shows the legacy pages, and its `/api/photos` lists the active revision again until you roll forward.

### v1.7.0: the library at /data/library

`v1.7.0` carries the second PR of slice E of [#13](https://github.com/keyurgolani/keyurgolani.photography/issues/13), which finishes the cutover in the library. Nothing a visitor sees changes: the site serves the active revision and its `/media` sets as before. What changes is who touches the library, the owner's originals: nothing writes it any more, and only the watcher reads it.

- **The watcher stops writing the legacy derivatives**, the seven `<name>.webp`, `.avif` and `.txt` copies of each photo in `thumbnails/`, `medium/`, `optimized/`, `thumbnails-avif/`, `medium-avif/`, `optimized-avif/` and `lqip/`, and `cache/` beside them, at the top of the library. Nothing has served them since the launch. The ones already there stay exactly as they are, and the identity scan keeps skipping those names. Its heartbeat, `status/watcher.json` in the data root, now says `"legacyDerivatives": false`, which step 4 below checks. `--force`, which rebuilt them, exits 2 now.
- **The library is mounted at `/data/library`, read-only, in `image-watcher` alone**, and so in every `run --rm --no-deps image-watcher` command, with `PHOTOGRAPHY_LIBRARY_DIR=/data/library`. `curator` and `web` no longer mount it, since neither reads a file there. `curator` still sets the variable, only to keep the path out of its messages. The host folder is the same `./public/assets/photos` as before: nothing moves on the host.
- **`PHOTOGRAPHY_LIBRARY_DIR` has no default, and must be absolute and outside the app's `public/` folder.** Before, an unset variable meant `public/assets/photos` under the working directory. Now the watcher and every command that reads the library exit 1 and name the variable when it's unset, relative, or at or inside `/app/public`, so a container never reads a folder nobody configured, or one Next would serve.
- **An empty library marks nothing missing.** A pass that finds no photo at all while the registry has photos present, as a network share not mounted yet at boot looks, writes nothing and applies no decision. The watcher logs it as an error, its healthcheck reads unhealthy, and it tries again every minute until the photos are back. `--once` exits 1 then.
- **The watcher exits 1 when it has nothing to do**: with no data root in production, and with `--once` on a data root the migration hasn't initialized. Before, it still wrote legacy derivatives there.

The legacy derivative folders stay in the library, left as they are. They take space and nothing else, and nothing reclaims them automatically: `photos gc` cleans the data root only. `photos carry-over` still reads them. No step of this release moves or deletes anything in the library. From `v2.0.0` a host step can move them out of it, beside the library on the same filesystem, as the README's [Moving the legacy derivatives aside](../README.md#moving-the-legacy-derivatives-aside) describes, along with the way back.

It changes `docker-compose.prod.yml`, so the host takes four steps. With an override, add `-f <override>` after each `-f docker-compose.prod.yml` and `-f docker-compose.prod.yml.new`, and add `curator` to the `pull` and `up -d` lines when it runs. A host that skipped `v1.6.0` takes its steps on the way.

1. **Note what the watcher sees now**, to compare after the switch. The photo count and the `missing` count come back the same if the new file mounts the same folder:

   ```bash
   docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs identity status
   ```

2. **Fetch the new compose file, and check it mounts the same library.** Compose merges an override's `volumes:` with the file's by target path. An override that binds the photos from somewhere else at `/app/public/assets/photos`, the old target, no longer replaces the file's bind: it adds a second mount nothing reads, and the file's own `./public/assets/photos` goes to `/data/library`. On a host where that folder is empty or stale, the watcher would read it. An empty one now marks nothing missing, but a stale one would. This block stops before anything changes unless the new file, with your override, binds exactly the host folder the old one did, at `/data/library`, read-only, in `image-watcher` alone, with `PHOTOGRAPHY_LIBRARY_DIR=/data/library` there and in `curator`, and mounts nothing at `/app/public/assets/photos` any more. It needs `jq` on the host. An override bind for the photos has to move to `target: /data/library` with `read_only: true`, its source unchanged, and an override that sets `PHOTOGRAPHY_LIBRARY_DIR` has to set `/data/library`. The diff should show `web`'s and `curator`'s library mounts and their comments gone, and `image-watcher`'s bind at `/data/library` with `read_only: true`, and `PHOTOGRAPHY_LIBRARY_DIR=/data/library` on `image-watcher` and `curator`, under reworded comments. Nothing else should differ but what this host changed, which stays in the override:

   ```bash
   [ -e docker-compose.prod.yml.before-v1.7.0 ] || cp -p docker-compose.prod.yml docker-compose.prod.yml.before-v1.7.0
   curl -fsSL -o docker-compose.prod.yml.new https://raw.githubusercontent.com/keyurgolani/keyurgolani.photography/v1.7.0/docker-compose.prod.yml
   diff -u docker-compose.prod.yml.before-v1.7.0 docker-compose.prod.yml.new
   PHOTOGRAPHY_IMAGE_TAG=v1.7.0 docker compose -f docker-compose.prod.yml.new config --quiet
   (
     old=$(docker compose -f docker-compose.prod.yml config --format json |
       jq -er '[.services["image-watcher"].volumes[] | select(.target == "/app/public/assets/photos")] | if length == 1 then .[0].source else error("not one bind") end') ||
       { echo "The running file doesn't bind one library at /app/public/assets/photos. Nothing was changed." >&2; exit 1; }
     new=$(PHOTOGRAPHY_IMAGE_TAG=v1.7.0 docker compose -f docker-compose.prod.yml.new --profile curator config --format json |
       jq -er '[.services[] | (.volumes // [])[] | select(.target | startswith("/app/public/assets/photos"))] as $stray
         | [.services | to_entries[] | select(.key != "image-watcher") | .value.volumes[]? | select(.target == "/data/library")] as $others
         | (.services["image-watcher"].environment.PHOTOGRAPHY_LIBRARY_DIR == "/data/library" and .services.curator.environment.PHOTOGRAPHY_LIBRARY_DIR == "/data/library") as $env
         | [.services["image-watcher"].volumes[] | select(.target == "/data/library" and .read_only == true)]
         | if length == 1 and ($stray | length) == 0 and ($others | length) == 0 and $env then .[0].source else error("not one read-only bind") end') ||
       { echo "The new file doesn't bind one library, read-only, at /data/library in image-watcher alone with PHOTOGRAPHY_LIBRARY_DIR=/data/library, or something still mounts /app/public/assets/photos. Fix the override. Nothing was changed." >&2; exit 1; }
     [ "$old" = "$new" ] || { echo "The new file binds $new as the library, but the running one binds $old. Fix the override. Nothing was changed." >&2; exit 1; }
     echo "The library stays $new, read-only at /data/library."
   )
   ```

3. **Install it, and switch both services.** `up -d` recreates `web`, `image-watcher` and, when it runs, `curator`, since their mounts changed:

   ```bash
   mv docker-compose.prod.yml.new docker-compose.prod.yml
   # set PHOTOGRAPHY_IMAGE_TAG=v1.7.0 in .env
   docker compose -f docker-compose.prod.yml pull web image-watcher
   docker compose -f docker-compose.prod.yml up -d --no-deps web image-watcher
   ```

4. **Check it.** `/api/ready` names the same revision with `"state":"ok"`. The watcher's heartbeat says `"legacyDerivatives":false`, its library is `/data/library`, and Docker has that mount read-only, `false` for writable. `identity status` shows the counts step 1 noted, once the watcher's first pass has run, and a heartbeat under two minutes old. None of these writes anything:

   ```bash
   curl -s http://127.0.0.1:3000/api/ready
   docker compose -f docker-compose.prod.yml exec image-watcher sh -c 'printenv PHOTOGRAPHY_LIBRARY_DIR; cat /data/portfolio/status/watcher.json; echo'
   docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data/library"}}{{.Source}} writable={{.RW}}{{end}}{{end}}' "$(docker compose -f docker-compose.prod.yml ps -q image-watcher)"
   docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs identity status
   ```

   If the watcher keeps restarting and its log says `PHOTOGRAPHY_LIBRARY_DIR is not set`, or that it must be absolute or outside the public folder, the old compose file, or an override, still names the old path: install the new file as in step 3, or fix the override as step 2 says. If its log says the library has no photos while the registry has some present, and `ps` shows it unhealthy, it sees an empty folder: it has marked nothing missing, so fix the mount or the override, and it picks up within a minute. If photos now show as `missing`, the watcher reads another folder that has some files: stop it with `stop image-watcher`, and fix the override as step 2 says, or roll back as below. Nothing was deleted either way.

**Rolling back** goes to `v1.6.x` with its compose file. Both halves go together. `v1.6.x`'s watcher on this file finds the library read-only and can't write its derivatives. This release's watcher on the older file has no `PHOTOGRAPHY_LIBRARY_DIR` and exits 1 at once, rather than read the library at its old path. `web` keeps serving either way. An override changed in step 2 goes back first, in the same block, before `up -d`: `v1.6.x`'s file binds `./public/assets/photos` at `/app/public/assets/photos` and its watcher reads that path, so an override still at `/data/library` would add a mount nothing reads and leave the older watcher on the file's own `./public/assets/photos`, which on that host is the wrong folder. Restore the override's copy from before step 2, or set its photos bind back to `target: /app/public/assets/photos`, with the source unchanged and no `read_only`, since `v1.6.x`'s watcher writes its derivatives there. Then restore the compose copy step 2 saved, set the older tag, and run the scoped commands, with `-f <override>` and `curator` as above:

```bash
# with an override: put its photos bind back to target /app/public/assets/photos first, from the copy you kept before step 2
docker compose -f docker-compose.prod.yml.before-v1.7.0 -f <override> config --format json |
  jq -er '.services["image-watcher"].volumes[] | select(.target == "/app/public/assets/photos") | .source'
cp -p docker-compose.prod.yml.before-v1.7.0 docker-compose.prod.yml
# set PHOTOGRAPHY_IMAGE_TAG in .env back to the v1.6.x tag
docker compose -f docker-compose.prod.yml pull web image-watcher
docker compose -f docker-compose.prod.yml up -d --no-deps web image-watcher
```

The `jq` line prints the folder the older file binds as the library, with the override: it has to be the one step 2 printed. If it prints nothing, or another folder, the override isn't back yet, so stop before `up -d`. Without an override, leave out the override line and `-f <override>`. `v1.6.x`'s watcher writes its legacy derivatives into the library again, filling in any a photo added under `v1.7.0` lacks. If you moved them aside, move them back before `up -d`, as [Moving the legacy derivatives aside](../README.md#moving-the-legacy-derivatives-aside) shows, or it writes every one of them again and the moved copy can't go back beside them.

The data root needs nothing: `v1.7.0` writes it as `v1.6.x` does, and `v1.6.x`'s heartbeat simply drops `legacyDerivatives`.

### v2.0.0: one owner for the data root

`v2.0.0` closes [#117](https://github.com/keyurgolani/keyurgolani.photography/issues/117) and the follow-ups in its milestone. Its [release notes](https://github.com/keyurgolani/keyurgolani.photography/releases/tag/v2.0.0) list what changes for a visitor, for the curator, and for a script or monitor that calls the CLI, including every command that now exits 1 where it didn't. This section is the host's part. `v2.0.0-rc.1` ran the same steps on the host before it.

- **One owner for the data root.** Every `photos` command that takes a lock or writes under the data root, a dry run that takes a lock included, runs only as the data root's owner. So do the watcher, at its start and with `--once`, and the curator. As any other uid, each refuses before its first lock, exits 1 with `WRONG_OWNER`, and writes nothing. In production the owner is uid 1001, the uid every container runs as: `image-watcher` and `curator` by their `user: "1001:1001"`, and `web` as the image's own user. Lock-free reads, such as `status`, `history` and `identity status`, still run as any uid. [Who owns the data root](data-root.md#who-owns-the-data-root) has the table. `v1.7.x` checked nothing, so a past run as root, or as your own user, may have left the data root or files in it owned by another uid. Step 2 finds them before the pull. If a `WRONG_OWNER` line names an owner other than uid 1001, the data root is what's wrong. Never change a `user:` line in `docker-compose.prod.yml`, or run the command as root, to match it. Take step 2's `chown` instead.
- **`docker-compose.prod.yml` changes by one comment**, above `image-watcher`, which states the rule. No setting changes, so the file the host runs works as it is.
- **No new environment variable.**
- **`photos verify` is new.** It checks every revision, every `/media` set's files against its manifest, and the activation chain, and records its result in `status/verify.json`. `photos rollback` reads that record, and refuses a revision it failed unless you add `--accept verify.failed`. Verify reads the data root only, never the library, and takes no catalog lock, only a short one of its own while it writes the record. It writes, so it runs only as the data root's owner, through `image-watcher`. Run it once after the deploy, in step 4, and again before any `photos rollback`. It reads every set, so it takes a while on a large library. The README's [Verify](../README.md#verify) has the details.

The host takes four steps. With an override, add `-f <override>` after each `-f docker-compose.prod.yml`, and add `curator` to the `pull` and `up -d` lines when it runs. A host on `v1.6.x` or older takes `v1.7.0`'s steps on the way.

1. **Note the running tag and revision, and back up the data root.** The `grep` prints the line [Rolling back](#rolling-back-from-v200) below returns to, `docker inspect` checks that `web` runs it, as [Deploying](#deploying) says, and `/api/ready`, on `PHOTOGRAPHY_PORT` if you set one, names the revision step 4 compares. On a host that runs a `v2.0.0` release candidate, `v2.0.0-rc.1` or `v2.0.0-rc.2`, the `grep` prints the candidate's `sha-` line instead. That's no `v1.7.x` line: [Rolling back](#rolling-back-from-v200) goes to the line the candidate replaced, `PHOTOGRAPHY_IMAGE_TAG=v1.7.0@sha256:77f5cfcdc713828e280419d459741e7e139c18e2b5a50f3aa9fcf278aed6c40d`. Keep the `sha-` line too: the release notes give rc.2's as the way to back out only what changed since rc.2 and stay on `v2`, and since rc.2 reads everything `v2.0.0` writes, the data root needs nothing for it. Then back up with the block in [Backing up](data-root.md#backing-up), whose archive is the one [Restoring](data-root.md#restoring) takes. Keep the last backup made on `v1.7.x`, which on that host is the one from before the candidate: it's the last data root `v1.7.x` reads in full.

   ```bash
   grep '^PHOTOGRAPHY_IMAGE_TAG=' .env
   docker inspect --format '{{.Config.Image}}' "$(docker compose -f docker-compose.prod.yml ps -q web)"
   curl -s http://127.0.0.1:3000/api/ready
   ```

2. **Check who owns the data root, before the pull.** Stop the watcher, and the curator if it runs, so nothing writes while you look. `web` keeps serving:

   ```bash
   docker compose -f docker-compose.prod.yml stop image-watcher
   # only if curator runs:
   docker compose -f docker-compose.prod.yml stop curator
   sudo stat -L -c '%u:%g %a' portfolio-data
   sudo find portfolio-data/ ! -uid 1001 -print
   ```

   The `stat` line should print `1001:1001 700`, and `find` nothing. On macOS, use `stat -L -f '%u:%g %Lp'`. The `-L` and the trailing `/` follow a symlinked data root to its folder, as the check does. If `stat` names another owner, or `find` lists files, a run as root or as your own user left them. Hand them back to uid 1001. `v1.7.x` runs as uid 1001 too, so a rollback needs nothing undone:

   ```bash
   sudo chown -R 1001:1001 portfolio-data/
   ```

   Don't widen the modes instead. If `stat` prints a mode other than `700`, `sudo chmod 700 portfolio-data/` puts it back, as [Setting it up](data-root.md#setting-it-up) has it. If you stop here, start them again with `docker compose -f docker-compose.prod.yml start image-watcher`, and `--profile curator start curator` if it ran. `web` never stopped, and the `chown` needs nothing undone.

3. **Switch the image.** `up -d` recreates `web` and starts the watcher again, on the new image. Add `curator` to both lines if it ran before step 2. If the pull fails, put the old line back in `.env` and start them as step 2 says:

   ```bash
   # set PHOTOGRAPHY_IMAGE_TAG=v2.0.0@sha256:<digest> in .env, the digest from the release's job summary
   docker compose -f docker-compose.prod.yml pull web image-watcher
   docker compose -f docker-compose.prod.yml up -d --no-deps web image-watcher
   ```

   A data root folder that step 2 left with another owner shows here, since the check reads that folder's own owner and nothing below it. The watcher logs `[ImageWatcher] WRONG_OWNER: the image watcher runs as uid 1001, the user the image runs every service as, but uid <owner> owns the data root. It took no lock. Nothing was written. On the host, in the folder that holds docker-compose.prod.yml, give the data root (the folder mounted at /data/portfolio) back to uid 1001: sudo chown -R 1001:1001 portfolio-data/. Don't widen its permissions instead.` and exits 1, and `restart: always` keeps starting it again. The curator logs `WRONG_OWNER: the curator runs as uid 1001, the user the image runs every service as, but uid <owner> owns the data root. It took no lock. Nothing was written. On the host, in the folder that holds docker-compose.prod.yml, give the data root (the folder mounted at /data/portfolio) back to uid 1001: sudo chown -R 1001:1001 portfolio-data/. Don't widen its permissions instead. Stopping.` and stays stopped. Each refuses before its first lock and writes nothing. Keep both `user:` lines at "1001:1001" and run nothing as root. Hand the data root back to uid 1001, as the line says, and start them again:

   ```bash
   docker compose -f docker-compose.prod.yml logs image-watcher | grep WRONG_OWNER
   sudo chown -R 1001:1001 portfolio-data/
   docker compose -f docker-compose.prod.yml restart image-watcher
   # only if curator runs:
   docker compose -f docker-compose.prod.yml --profile curator start curator
   ```

   A file or folder inside the data root that step 2 missed passes this check. It shows later, as a permission error (`EACCES`) in the watcher's log or as an unhealthy watcher. Run step 2's `find` again: the same `chown` fixes what it lists.

4. **Check it, then run `photos verify` once.** The first line prints the commit `web` was built from, its `org.opencontainers.image.revision` label, which is the commit the release tags, as [What's running](#whats-running) says. `/api/ready` names the catalog revision, not the code, and a deploy doesn't change it: it names the same revision as step 1, with `"state":"ok"`, on `PHOTOGRAPHY_PORT` if you set one. `status --check` ends `Check: passed.`, or lists each problem and exits 1. `verify` exits 0 when the live revision and the activation chain pass, even if an older revision fails, and 1 when either fails, and names what to put back, such as a set folder from your archive. Only `verify` writes, its record in `status/verify.json`. None of them touches the library:

   ```bash
   docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$(docker compose -f docker-compose.prod.yml ps -q web)"
   curl -s http://127.0.0.1:3000/api/ready
   docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs status --check
   docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs verify
   ```

   Run every `photos` command this way, through `image-watcher`, as the docs always have. As root on the host, or as your own user, a command that locks or writes now stops with a line starting `[photos] WRONG_OWNER: photos <command> runs as uid <uid>, but uid 1001 owns the data root, and web runs as that owner.`, says what its files would have broken, and names the `image-watcher` command to run instead. Before, it went through and left files uid 1001 can't read.

#### Rolling back from v2.0.0

Rolling back goes to `v1.7.x` with the same compose file, since its only change is a comment. Set the `v1.7.x` line from step 1: the one it printed, or on a host that ran a `v2.0.0` release candidate, the `v1.7.0` line it gives, not the candidate's `sha-` line, which stays on `v2`. Then run the scoped commands, with `-f <override>` and `curator` as above:

```bash
# set PHOTOGRAPHY_IMAGE_TAG in .env back to the v1.7.x line from step 1
docker compose -f docker-compose.prod.yml pull web image-watcher
docker compose -f docker-compose.prod.yml up -d --no-deps web image-watcher
```

The site keeps serving, and the library isn't touched. Step 2's `chown` needs nothing undone, and legacy derivative folders need nothing, moved aside or not. Until `v2.0.0` is back, this is what `v1.7.x` makes of what `v2.0.0` wrote:

- **Inbox items stamped 2 read as unreadable.** An item is stamped 2 when it holds anything `v1.7.x` can't read: a resolution, a `resolve` or `confirm-missing`, a restore, a before-and-after, and also the `library-unavailable` item, each `io-error` item, and each item whose build failed with `io-error`, `decode-error`, `unsupported-format`, `too-large` or `retries-exhausted`. `curation list` exits 4 while one is there, `curation show` on one exits 4, and the watcher skips its facts. A field review that settled one goes stale, so a publish refuses that field. A `restore` decision still waiting is rejected; once `v2.0.0` is back, its item opens again and says why. A `missing` item, held or not, and every item stamped 1 read as before. They read again once `v2.0.0` is back. A restore doesn't make them readable, it drops them. Restoring the last backup made on `v1.7.x`, which step 1 names, with the data-root-only block in [Restoring](data-root.md#restoring), "If only the data root was lost", keeps the library as it is and gives `v1.7.x` a data root it reads in full, but loses everything written since. That block stops `web` while it runs. On `v1.7.x` its `verify` line fails with a usage error, so the message after it means nothing there.
- **Takedowns stop being enforced.** `v1.7.x` doesn't read `catalog/tombstones/`, so nothing stops a `photos rollback` or a publish that shows a set `photos purge` took down, and `/media` then serves it. The live revision shows none, so nothing changes at once. On `v1.7.x`, don't roll back to or publish a revision that shows a taken-down photograph. A set `photos gc --apply` already deleted stays gone, and only a backup of the data root brings it back. `v1.7.x` leaves `catalog/tombstones/`, `trash/` and any `.gc-` folder as they are.
- **The new checks are off.** `v1.7.x` has no `photos verify` and doesn't read `status/verify.json`, so `photos rollback` doesn't refuse a revision verify failed. Nothing stops a publish that drops a series' live address. No command checks who runs it, so a run as root writes root-owned files again: take step 2 again before rolling forward. Activations that recorded `v2.0.0`'s accepts stay readable, since `v1.7.x`'s `acceptedRules` takes any non-empty string.
- **The watcher.** `v1.7.x` ignores the registry's `retries`, `retryAt` and `requeuedFor`, and its first start puts every failed build back to pending once and tries it. For up to 30 s after it starts, its healthcheck doesn't flag a `library-unavailable` heartbeat `v2.0.0` left.
- **The new commands are gone**: `verify`, `purge`, `gc --set-aside`, `status --check` and the rest the release notes list. A monitor that runs `photos status --check` gets exit 2, `v1.7.x`'s usage error.

Rolling forward again is steps 1 to 4: `v1.7.x` wrote the data root meanwhile, and a restore brings back the owners its backup had before step 2's `chown`.

### v2.2.0: the 2560 px files

`v2.2.0` is the fourth round of polish ([#310](https://github.com/keyurgolani/keyurgolani.photography/pull/310)). For the host, three things matter:

- **A fifth size.** The watcher builds each new photo wider than 1920 px at 2560 px too, for Home and the photograph page on a tablet, a laptop, or a larger screen. Phones, Work and the series pages keep the four widths. A photo published before keeps its files, and its address, until you move it (steps 5 and 7). Nothing has to be moved: a library with both kinds serves both.
- **No new setting.** `docker-compose.prod.yml` doesn't change at all since `v2.1.0`, and neither does `.env` but for the tag. A file from before `v2.0.0` differs by the comment [v2.0.0](#v200-one-owner-for-the-data-root) names, and runs as it is.
- **The way back needs steps first**, once a publish holds a 2560 px file or a cover that takes the wide place on Work. Changing the tag alone then takes the site down. Read [Rolling back to v2.1.0](#rolling-back-to-v210) before step 6.

Run these from the folder with `docker-compose.prod.yml`. With an override, add `-f <override>` after each `-f docker-compose.prod.yml`. `photos` below is this shell function:

```bash
photos() { docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs "$@"; }
```

1. **Note what runs now.** Keep all three answers: the tag, the exact image, and the live revision. If `.env` says `latest`, the tag alone won't bring `v2.1.0` back once `latest` moves, so also keep the digest the second line prints, as `PHOTOGRAPHY_IMAGE_TAG=v2.1.0@sha256:<digest>`:

   ```bash
   grep '^PHOTOGRAPHY_IMAGE_TAG=' .env
   docker image inspect --format '{{index .RepoDigests 0}}' "$(docker inspect --format '{{.Image}}' "$(docker compose -f docker-compose.prod.yml ps -q web)")"
   photos status --check
   ```

2. **Back up the data root and `./site-config`**, with the watcher stopped, and the curator if it runs. `web` keeps serving. This release writes nothing in the library, so the library's own backup is enough for it. The block in [Backing up](data-root.md#backing-up) archives the library too, and stops at its first check on a host whose override mounts the library from somewhere other than `./public/assets/photos`. This one runs on both:

   ```bash
   (
     mkdir -m 700 -p ~/photography-backups
     curator="$(docker compose -f docker-compose.prod.yml --profile curator ps -q --status running curator)"
     docker compose -f docker-compose.prod.yml --profile curator stop image-watcher curator
     (umask 077 && sudo tar -czf - portfolio-data site-config >~/photography-backups/photography-before-v2.2.0-$(date -u +%Y%m%dT%H%M%SZ).tar.gz) || echo "tar failed: delete that archive and run this again" >&2
     docker compose -f docker-compose.prod.yml start image-watcher
     [ -z "$curator" ] || docker compose -f docker-compose.prod.yml --profile curator start curator
   )
   ```

3. **Change the image.** Set `PHOTOGRAPHY_IMAGE_TAG=v2.2.0@sha256:<digest>` in `.env`, with the digest from the release's job summary. A host that keeps `latest` there leaves the line alone, and after the pull checks that the image's revision label, as [What's running](#whats-running) says, is the commit the release tags. Then pull, and only once that worked, restart. Visitors get no answer for about 3 seconds while `web` is replaced:

   ```bash
   docker compose -f docker-compose.prod.yml pull web image-watcher
   docker compose -f docker-compose.prod.yml up -d --no-deps web image-watcher
   ```

   Add `curator` to both lines, and `--profile curator` before `pull` and `up`, if it runs. If it's off, don't start its old container with `docker start` later: that one still holds the old version, which can't read what this one writes. Start it with `--profile curator up -d --no-deps curator`, which makes a new one.

4. **Check it.** Both containers are healthy, `/api/ready` names the revision from step 1 with `"state":"ok"`, and `status --check` ends `Check: passed.` The site shows the same photographs as before. Going back from here needs only the old tag:

   ```bash
   docker compose -f docker-compose.prod.yml ps
   curl -s http://127.0.0.1:3000/api/ready
   photos status --check
   ```

5. **Have the 2560 px files built.** The watcher builds them one at a time, in 5 to 20 seconds each, and the site serves the old files meanwhile. The old sets stay beside the new, so the data root grows: 295 photographs took half an hour and 330 MB, 115 of them wide enough for the new size. Nothing changes for visitors yet, and going back still needs only the old tag:

   ```bash
   photos identity reprofile --all --reason "2560 px files"
   photos identity status
   ```

   Run `photos identity status` until `Pending jobs` is 0. Settle any failure with `photos identity retry <photoId>`.

6. **Make any changes to the draft**, such as covers and focal points, before the publish in step 7. A publish writes a new version of the records it publishes, so a script that checks each record's version has to run before it.

7. **Read the changes, then publish.** `photos diff` lists the draft's changes, but not the move to the new files: only `publish --reprofile` makes that, and without the flag every photo stays on its old files. The dry run needs `--actor` too. This publishes whatever else the draft holds:

   ```bash
   photos diff
   photos publish --reprofile --dry-run --actor <name>
   photos publish --reprofile --actor <name> --reason "2560 px files"
   ```

   It names any photo it kept as it was, one whose original the watcher can't find. No restart is needed, and no page stops answering. A page left open from before asks for a file or two that are gone, and fetches the new ones itself.

8. **Check it again** as in step 4, `/api/ready` now with the new revision, and run `photos verify`, which reads every file. To undo the publish and stay on `v2.2.0`, `photos rollback --to <revisionId> --reason <text> --actor <name>` goes back to the revision noted in step 1.

#### Rolling back to v2.1.0

`v2.1.0` and older can't read four things `v2.2.0` writes. Everything else, `curation/series-made/` included, they read or never look at.

- **A published revision with a 2560 px file, or with a cover that takes the wide place on Work.** If it's the live one, every page of the site that reads the catalog fails.
- **A series in the draft with Take the wide place on Work ticked.** The site stays up, but the series reads as invalid and nothing can be published.
- **An Inbox item with a title saved on it, or with words saved over ones the photograph already had, not yet approved.** The Inbox lists it as one that can't be read, by a newer build. Nothing on it is lost.
- **A photograph's files with a 2560 px one among them.** `/media` refuses the whole set. Once the live revision holds none, only photographs approved and not yet published are left with one, and they can't be published there.

So clear the first two while this release still runs, before you change the tag:

1. **Note the running tag and the live revision, and back up the data root.** `grep PHOTOGRAPHY_IMAGE_TAG .env` prints the first, and `photos status` names the second, with `photos` as above. The line to go back to is the one [v2.2.0](#v220-the-2560-px-files)'s step 1 had you keep, with its digest, not `latest`, which is `v2.2.0` by now. Then [back up](data-root.md#backing-up).
2. **List what `v2.1.0` can't read**, from the folder with `docker-compose.prod.yml`. It only reads, and needs `sudo` because the data root is private to the app:

   ```bash
   sudo bash -c '
   cd portfolio-data || exit 1
   newest() { ls "$1" | grep -E "^v[0-9]+\.json$" | sort -V | tail -n 1; }
   echo "Revisions:"; grep -lE "\"w2560\"|\"wide\": ?true" catalog/revisions/*.json
   echo "Series in the draft:"; for d in authored/series/*/; do grep -lE "\"wide\": ?true" "$d$(newest "$d")"; done
   echo "Inbox items:"; for d in curation/events/*/; do grep -lE "\"schemaVersion\": ?3" "$d$(newest "$d")"; done
   echo "Photographs with a 2560 px file:"; grep -rl --include=manifest.json w2560 assets | cut -d/ -f2 | sort -u
   '
   ```

3. **Settle the Inbox items, or leave them.** Open each at `/curation/inbox?item=<eventId>`, with the folder's name for `<eventId>`, and approve it. Its words are then in the draft, which `v2.1.0` reads. One you leave opens again once you roll forward.
4. **Untick Take the wide place on Work** on the page of each series listed, and press **Set cover**. If step 5 rolls back, do step 5 first and run step 2 again: a rollback puts a published cover back as it was, so there may be nothing left to untick, and the curator isn't needed. This counts for a series that was never published too.
5. **Move the live revision, if it's listed.** When a wide cover is all it holds, and no photograph is listed, publish the draft, which takes nothing off the site. It publishes whatever else the draft holds, so read the dry run:

   ```bash
   photos publish --dry-run --actor <name>
   photos publish --actor <name> --reason "no wide covers, for v2.1.0"
   ```

   When it holds a 2560 px file, go back to the newest revision that step 2 didn't list. A photograph added since is off the site until you roll forward, and so is every other change published since, such as covers and focal points:

   ```bash
   photos history --revisions
   photos rollback --to <revisionId> --reason "back to v2.1.0" --actor <name>
   ```

6. **Run step 2 again.** The live revision `photos status` names must not be listed, and neither must any series. A rollback keeps draft edits never published, so a wide place can still be there: untick it as in step 4. Older revisions stay listed. The site is fine while none of them is live; don't roll back to one on `v2.1.0`. While one is listed, `v2.1.0`'s Inbox can't tell which photographs are placed, so it counts those placed without its approval, by a script at the launch say, as needing a decision, and says a revision can't be read. Leave those items alone: nothing in them changed, and they read as placed again once you roll forward. Editing and publishing work.
7. **Change the tag.** Set `PHOTOGRAPHY_IMAGE_TAG` in `.env` to the `v2.1.0` line, and run the scoped commands, with `-f <override>` as above. Leave `curator` out of both if it doesn't run:

   ```bash
   docker compose -f docker-compose.prod.yml --profile curator pull web image-watcher curator
   docker compose -f docker-compose.prod.yml --profile curator up -d --no-deps web image-watcher curator
   ```

   Check that `/api/ready` answers 200 and names the revision from step 5.
8. **To publish, on `v2.1.0`, a photograph that has a 2560 px file**, build its files again there first, for each ID step 2 listed that you need:

   ```bash
   photos identity reprofile <photoId> --reason "files v2.1.0 reads"
   photos identity status
   ```

If the tag was changed first and the site is failing, set this release's tag back, which reads everything again, and start at step 1.

Rolling forward needs only the tag. The Inbox items read again, and `photos rollback --to` the revision noted in step 1 brings back what step 5 took off, if you published nothing on `v2.1.0` meanwhile; otherwise publish from the draft. Tick the wide places again.

### v2.3.0: the fifth round of polish

`v2.3.0` changes the pages and the curator, and nothing on the host: no new setting, no new file size, no publish to make, and `docker-compose.prod.yml` doesn't change.

1. **Note what runs now**, and **back up the data root**, as steps 1 and 2 of [v2.2.0](#v220-the-2560-px-files) say, with `before-v2.3.0` in the archive's name.
2. **Change the image** as in step 3 there, with `v2.3.0`'s digest.
3. **Check it** as in step 4 there.

#### Rolling back to v2.2.0

Going back needs only the old tag, whatever was written or published meanwhile. `v2.2.0` reads everything `v2.3.0` writes but `curation/left-out/`, which it never looks at: the photographs left out of every series on purpose stand under **Approved, in no series** again, and the marks are back once you roll forward.

## About's portrait

About reads its portrait from the host. It's one file in `./site-config`, next to `docker-compose.prod.yml`, which `web` mounts read-only at `/config/site` (`PHOTOGRAPHY_SITE_CONFIG_DIR`). From `v1.2.1`, `curator` mounts it the same way, so the draft preview's About shows the same portrait ([curator.md](curator.md#preview-and-publish)):

```
site-config/
  about/
    portrait.jpg     # or portrait.jpeg, portrait.png, portrait.webp: exactly one
    portrait.json    # optional
```

Home shows the same file. On a first visit it's the portrait at the center of Home's loading screen, which glides into its place as the page opens and stays there as a small badge that shows with Home's navigation. Its place is above the bottom of the screen, or higher where that would sit behind the series title or the navigation. On a short phone it's smaller, and on a phone held sideways it sits beside the story. Where neither place keeps it clear of the series title and its copy, as on a very small phone with a long title, Home hides the badge once it lands. Nothing is lost: it's About's portrait, and the navigation links to About. Home asks for a small copy from the same `/about/portrait/` set, so it never reads the file a second time. Use an opaque photo: where a PNG is transparent, Home and About show a plain background behind it.

`portrait.json` takes two fields, both optional:

```json
{
  "alt": "Keyur Golani in aviator sunglasses and a dark knit turtleneck, smiling toward the camera",
  "focalPoint": { "x": 52, "y": 26 }
}
```

- `alt` is the photo's alt text, at most 1,000 characters. Without it, the alt is "Portrait of" and the artist's name.
- `focalPoint` is the point the crop keeps in view, in percent from the top left, each 0 to 100. Without it, the crop is centered.

The server reads the file itself and nothing a visitor sends names a path. It refuses a symlink at `about/` or at either file, bytes that aren't the JPEG, PNG, or WebP the name says, a file over 40 MB, a side over 12,000 px, or more than 50 megapixels. It builds AVIF and WebP copies at 400, 800, 1200, and 1920 px wide in memory with the same settings as the watcher's photos: turned upright from the EXIF orientation, with every bit of EXIF, GPS, XMP, IPTC, and the color profile dropped. Last, it makes the same 20 px blurred preview a photo gets, the same way, and once that's ready About and Home show it in the frame, cropped at the focal point, until the photo arrives. Nothing waits for it, so a page served before it's ready shows the plain frame. The file itself is never served. The copies are served at `/about/portrait/<hash>/<size>`, where the hash is of the file's bytes, so a new photo always gets new URLs and browsers can keep each one for a year. Only the current file's URLs answer: once it's swapped, removed, or refused, the old URLs are a 404 on the next request. A browser or a CDN that already fetched a copy can keep it until it expires, so to take a photo down everywhere, also purge `/about/portrait/` in the CDN.

To swap the photo, replace the file. Copy the new one in under another name and rename it over the old one, so `web` never reads a half-written file:

```bash
cp ~/new-portrait.jpg site-config/about/.portrait.jpg.new
mv site-config/about/.portrait.jpg.new site-config/about/portrait.jpg
```

In the same step, update `portrait.json`'s `alt` and `focalPoint` for the new photo, or remove it to get "Portrait of" and the artist's name and a centered crop. They describe one picture, so the old ones are wrong for the next. When `portrait.json` is older than the photo, `web` logs `[about] about/portrait.json is older than about/portrait.jpg, so its alt text and crop may describe the previous photo.`

About shows the new photo on the next page load, with no restart. A page loaded before the swap shows the name until it's reloaded. A restart works too. If you change the file's type, say from `.png` to `.jpg`, remove the old one: with two portraits About shows neither. `web` runs as uid 1001, so the folder and the files have to be readable by it, which `chmod -R a+rX site-config` makes sure of. Nothing in the stack writes the folder.

Without a usable file, About shows the artist's name and alias in the portrait's place, in the same frame, Home's loading screen plays without a portrait and shows no badge, and `web` logs one line saying why, naming only the relative path:

```bash
docker compose -f docker-compose.prod.yml logs web | grep '\[about\]'
```

`[about] About shows about/portrait.jpg, 3394 x 3620 px, sha256 <first 12 hex>.` means it's in use, and a swap logs the new file's line. A problem with `portrait.json` keeps the photo and logs why the alt text and crop fell back to their defaults.

The first release with this, `v1.2.0`, stops reading About's portrait from the image, so set the folder up before its `up -d`, or About shows the name until you do. Create `site-config/about/` and run `chmod -R a+rX site-config` before the first `up -d`, as below. When `./site-config` is missing, Compose creates it so `web` still starts, but under a rootful Docker daemon that folder is owned by root, and `mkdir -p site-config/about` then needs `sudo`. If that happened, give it back to the deploy user before you put the photo in: `sudo chown -R "$(id -u):$(id -g)" site-config`. To keep the photo `v1.1.0` shows, copy it out of the repository at that tag along with its alt text and focal point, which are the example above. It's the cut-out from `v1.1.0`'s two-layer portrait, so it shows on a plain background, without the blurred mountain `v1.1.0` put behind it:

```bash
mkdir -p site-config/about
curl -fsSL -o site-config/about/portrait.png https://raw.githubusercontent.com/keyurgolani/keyurgolani.photography/v1.1.0/public/assets/profile/front.png
printf '%s\n' '{ "alt": "Keyur Golani in aviator sunglasses and a dark knit turtleneck, smiling toward the camera", "focalPoint": { "x": 52, "y": 26 } }' >site-config/about/portrait.json
chmod -R a+rX site-config
```

Back up `./site-config` with the rest of the host's folders. It isn't in the repository, so the backup is the only other copy.

`v1.2.1` changes the host's compose file: `curator` gains the read-only `./site-config` mount and `PHOTOGRAPHY_SITE_CONFIG_DIR`. Install the new `docker-compose.prod.yml` the way [Deploying](#deploying) does, keeping this host's own changes out of it, then run the usual `pull` and `up -d`. `curator` starts only by name, so if it's running, recreate it on the new file with `docker compose -f docker-compose.prod.yml up -d curator`. With the old file, `curator` has no mount, and the preview's About shows the name instead of the portrait. Nothing else changes, and `web` is the same.

## Carrying today's photos over

This section is the runbook for the launch publish, which keyurgolani.photography ran on `v1.3.0`. Since `v1.6.0` no page shows the legacy Gallery any more. Below, "the Gallery" and "the site today" mean the legacy list `photos carry-over` and the launch count still read from the library, the list the legacy Gallery showed before the launch.

Before the launch publish, `photos carry-over` keeps every photo the site shows today. It puts each photo the legacy Gallery lists into one published series, `ser_gallery`, titled "Gallery", in the Gallery's order. That series is Home's featured series and the only entry in Work's order. Without it, the launch publish shows only the series you made, and every other photo leaves the site.

The photos keep the names the Gallery gives them today, "Photograph N of T", and they have no descriptions. Their records say they were carried over, with the owner's direction as the reason, so a publish doesn't wait for their descriptions. Describe any of them any time with `photos describe --import` or `photos edit`. A description then replaces the name, under the usual rules. Photos you add later get the usual rules from the start, in Gallery too. The series has no statement until you write one. Once you write the statement or the short statement, a publish asks for both, as for any series.

Run the dry run first. It writes nothing and prints the plan: the series, every photo with its position and name, the featured series and Work order, the Inbox items it closes, any photo it can't carry and why, and what `photos publish --dry-run` would then find, including `GONE_COUNT`, the number of photos that would leave the site:

```bash
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs carry-over
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs carry-over --apply --actor <name>
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs publish --dry-run --actor <name>
```

- **A photo it can't carry** is one on the site today that can't publish: its catalog set isn't built yet, its record pins another version, or its record holds a suggested description nobody reviewed. A photo whose legacy derivatives aren't all built is one too. The Gallery can't show it, but the launch count still has it on the site, as it counts by the registry, so a missing or empty library can't hide a photo that would leave. It's listed by name with why. Both the dry run and `--apply` exit 1 while one is listed. Fix it and run again, or accept it with `--allow-missing <photoId or path>,...`, which repeats the list in the output. A name there that matches nothing is refused. Only the photos accepted by name may leave the site: `GONE_COUNT` must equal their count, or it refuses.
- **Photos that aren't on the site today** aren't carried or counted as leaving. The dry run lists them as left alone, with why: a file the watcher can't read, one in a folder, or the second of two files that share a legacy set, where the Gallery shows only the first by path.
- **It refuses** a working layer that already holds your curation: any series, or a Work order or featured series it would replace. Nothing is written, and it says what's there.
- **The Inbox**: the items for these photos' arrival close the way any placement closes them, so the Inbox shows only photos you add later. An item whose photo changed since it opened is dismissed, with the owner's direction as the reason. Other items stay open.
- **Running it again** changes nothing, and says so. It refuses instead, and writes nothing, once Gallery has changed from what it made, saying what changed: what you changed, and what changed in the legacy Gallery since, such as a photo that arrived. It refuses too once you change Work's order or the featured series, even to empty them, and once the launch has run and anything would change. Gallery and the photos you add later are yours then.

It takes the curation lock and then the authored lock, so stop the curator first (`docker compose -f docker-compose.prod.yml stop curator`). Then publish with `--confirm-launch`, as the launch publish always needs.

A revision with carried-over photos names them by their place, which no release before `v1.2.1` can read. Once one is live, don't roll the image back past `v1.2.1`. An older `web` can't read the active revision, and after a restart it serves nothing until you roll forward again.

## Rollback

After the launch, an image older than v1.2.1 can't read the catalog. Take the site back to legacy mode first (Rollback C), then change the tag. Legacy mode comes back only from a data-root backup made before the launch publish, as [After the catalog launch](#after-the-catalog-launch) says. Rolling back past `v1.6.0` needs its compose file back too, and `./.next-images-cache` in place, as [v1.6.0](#v160-the-cutover-cleanup) says, and rolling back past `v1.7.0` needs its compose file back, as [v1.7.0](#v170-the-library-at-datalibrary) says. Rolling back from `v2.0.0` needs only the tag, as [v2.0.0](#rolling-back-from-v200) says.

Before changing `.env`, note the tag the host runs now, as Deploying says. To roll back, set `PHOTOGRAPHY_IMAGE_TAG` back to that tag and run the same scoped `pull` and `up -d --no-deps` as Deploying, with the same files. Once the catalog has launched, `v1.2.1` is the floor, as above. That swaps the code, not the photo library. A release before `v1.2.0` ignores `./site-config` and shows the portrait built into its image. Rolling back to a release before Phase 0 of #17 brings back the watcher's startup cleanup, which deletes the derivative sets this release keeps for removed photos. That older release also refills `./.next-images-cache` under its year-long headers and writes new `cache/dynamic` files, so roll forward again the way Deploying describes for `v1.1.0`.

Rolling back past the first release with slice C of #10 needs the compose file the host ran before it too, since that older image has no `dist/scripts` for this file's watcher command. Put back the copy that release's deploy step saved, `docker-compose.prod.yml.before-vX.Y.Z`, rather than the repository's older file, so the host's own changes come back with it. Leave out of the override whatever only moved there from that copy, since the copy already has it. Restore the file first, then set the older tag in `.env`, then run the two scoped commands below.

That copy publishes `web` the way the host did before, which for the repository's older file is `"3000:3000"`, every interface. The older image doesn't care which address it's published on, so if the proxy or tunnel reaches `web` on the host's loopback, keep it there: the `sed` line changes `"3000:3000"` to `"127.0.0.1:3000:3000"` before `up -d`, and the `grep` after it shows the line it left. Leave both lines out only when something reaches `web` from another machine:

```bash
cp -p docker-compose.prod.yml.before-vX.Y.Z docker-compose.prod.yml
sed -i 's/^\([[:space:]]*- "\)3000:3000"/\1127.0.0.1:3000:3000"/' docker-compose.prod.yml
grep -n '3000:3000' docker-compose.prod.yml
# set PHOTOGRAPHY_IMAGE_TAG in .env back to the older tag
docker compose -f docker-compose.prod.yml -f <override> pull web image-watcher
docker compose -f docker-compose.prod.yml -f <override> up -d --no-deps web image-watcher
```

Without an override, leave out `-f <override>`. Add `curator` to both lines when it runs.

Leave `./portfolio-data` where it is. Older releases never read it, and once you roll forward, the watcher's next pass catches up with what changed in the library meanwhile. A release that finds a data root written by a newer one, with a schema it doesn't know, treats it as unavailable: one before `v1.7.0` then runs only the legacy step, and `v1.7.0` and later process nothing until it's readable.

Rolling back past the first release with slice C of #13 lists `/api/photos` from the library again, and ignores any catalog revision published since. Rolling forward serves the active revision again.

An image older than the first release with slice A of #10 serves photos the way that release replaced, without its privacy protections. After the catalog launch, roll the image back that far only as a last resort, and prefer `photos rollback` or a data-root restore, as [After the catalog launch](#after-the-catalog-launch) describes.

Rolling the image back past the first release with #16's review stamps keeps the site serving, since the active revision and `/media` don't read the authored records, and `photos rollback` still works. The older image can't read an authored record this release has written, which is every record after its first publish or rollback. So its `validate`, `publish`, `edit`, `sequence`, `series`, `describe --import`, `curation` decisions, and `gc` refuse until you roll forward again. To edit or publish from the older image, restore `authored/` from the data-root backup taken before the upgrade. Edits made since are lost.

Rolling the image back to `v2.1.0` from a later release needs steps taken before the tag changes, or the public site can fail, as [Rolling back to v2.1.0](#rolling-back-to-v210) lists.

Rolling the image back from `v2.0.0` to `v1.7.x` keeps the site serving and the library untouched, and needs no compose file put back. `v1.7.x` reads some Inbox items `v2.0.0` wrote as unreadable, enforces no takedown, and checks neither `photos verify`'s record nor who runs a command, as [Rolling back from v2.0.0](#rolling-back-from-v200) lists.

Never roll back to `v1.0.0`. That image, on GHCR and on Docker Hub, is the initial commit and can't run under this compose file.

### After the catalog launch

`photos rollback` moves between published revisions only, to one that was live before. Right after the launch publish there is one revision, so it has no target. To get out of a bad launch revision, publish a corrected one. Once two revisions have gone live, a rollback can go back to the earlier one. No rollback brings back the legacy Home and Gallery.

The launch also closed the legacy URLs, and from `v1.6.0` they stay closed whatever the data root holds. Before the launch, the legacy pages loaded photos from `/assets/photos/<derivative folder>/<name>`, directly and through `/_next/image`. From the request after the launch publish, with no restart, every path under `/assets/photos` answered 404 and `/_next/image` refused a url there with 400, both `no-store`, so a photo the launch left out stopped being public at its old URLs. From `v1.6.0` that holds on every data root, an unpublished one and none at all included, since the proxy no longer reads the data root for it. `photos rollback` never opens them. Before the launch, a derivative went out as `public, max-age=0`, which a cache that follows the origin doesn't keep, but a `/_next/image` copy went out as `public, max-age=86400, must-revalidate`, which a shared cache may keep for a day, or longer under a cache rule: [v1.6.0](#v160-the-cutover-cleanup) says what to purge.

Since `v1.6.0` there is no legacy mode at all. A data root that has published nothing serves nothing, with `/api/ready` at 503 and `not-published`, so even a data root restored from a backup made before the launch publish shows #21's error page until it's published again, never the legacy pages. An image before `v1.6.0` switched to catalog mode as soon as `catalog/active/` held a pointer or a committed activation existed, and kept it in the running process, so it never went back to the legacy pages by itself either.

Only an image older than `v1.6.0` brings the legacy pages back, and only on a data root without the launch on it:

- Restoring the data root from a backup made before the launch publish, as [Restoring](data-root.md#restoring) describes, with `web` on `v1.5.x` or older. Its blocks stop and start `web`, and stop the curator, so it comes back reading the restored data root, which has no pointer and no committed activation, and `/api/ready` reports `"mode":"legacy"`, with `/assets/photos` serving the legacy derivatives again. That costs every authored change, publish, and rollback made after the backup, though the blocks keep the current data root aside. Photos added since the backup also get new IDs at the watcher's next pass, so their shared Viewer URLs stop resolving. On `v1.6.0` the same restore serves nothing until a publish. The older legacy site sends `/work` back to `/gallery` with a 307, but that can't loop against `v1.6.0`'s 308 from `/gallery` to `/work`: the 308 goes out `no-store`, so no browser or Cloudflare keeps it, and after the rollback `/gallery` is the older site's own page.
- Rolling the image back past the first release with slice C of #13, as above. Rolling forward serves the active revision again. An image older than the first release with slice A of #10 also goes without that release's privacy protections, as above, so roll back that far only as a last resort.

## What's running

The image a container runs:

```bash
docker inspect --format '{{.Config.Image}}' <container>
```

`docker compose -f docker-compose.prod.yml images` lists it too, but older Compose versions show the wrong tag there.

The commit a container was built from:

```bash
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' <container>
```

From the first `Publish image` build on, the `org.opencontainers.image.version` label is `v` plus the `package.json` version the image was built with, for example `v1.1.0`. Every `main` build carries it, released or not, so only a `vX.Y.Z` tag on GHCR shows that a digest is that release. Images from the old `deploy.yml` say `latest` there for `main` builds, including the one the host ran before `v1.1.0`, and the tag name for tag builds, such as `v0.4.2`.
