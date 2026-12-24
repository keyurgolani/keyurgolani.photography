# keyurgolani.photography

The source of my photography site: a home slideshow, series pages and a full-screen viewer. Photos are prepared as AVIF and WebP, and the site shows only a catalog I have published, which I can roll back.

**Status:** live at [keyurgolani.photography](https://keyurgolani.photography). It is built for my own site, so setting up your own takes some work.

<p align="center">
  <img src="docs/screenshots/work-dark.png" alt="Work, the bodies of work" width="49%" />
  <img src="docs/screenshots/about.png" alt="About page with portrait and artist statement" width="49%" />
</p>

[Screenshots](SHOWCASE.md) · [Data and backups](docs/data-root.md) · [Releasing](docs/releasing.md)

## Run it locally

You need Node.js 24 and npm.

```bash
git clone https://github.com/keyurgolani/keyurgolani.photography.git
cd keyurgolani.photography
npm ci
npm run dev
```

Open http://localhost:3000. Pages show an error until you add photos and publish a catalog. [Curating the catalog](#curating-the-catalog) has the steps.

I designed and built this project, directing AI agents to deliver my design. The code is MIT licensed. The photographs are not; all rights reserved.

## ✨ Features

### 🎨 Design
- **Five theme choices** - System, Light, Bright, Dark and Black. The browser remembers the choice
- **Glass where it floats** - The nav, the theme menu, and Home's and the Viewer's controls are frosted over the photograph, and solid when the visitor asks for less transparency or more contrast
- **Responsive Design** - Optimized for all screen sizes from mobile to desktop
- **Quiet motion** - Work's covers and a series' photographs grow slightly as they reach the middle of the screen, in CSS alone. Reduced motion turns it off
- **Auto-hiding UI** - Clean immersive viewing with context-aware UI visibility

### 🖼️ Series
- **Work and series pages** - The bodies of work in the order the owner sets, each with its cover, statement, and sequence
- **Story Viewer** - One photograph at a time, by keyboard, touch, or zoom
- **LQIP Placeholders** - Low Quality Image Placeholders for smooth loading

### ⚡ Performance
- **Multi-size Image Pipeline** - Pre-generated AVIF and WebP sets per photo, served from `/media` at the sizes each screen asks for
- **Published Catalog** - Every page reads one published revision, which a publish or a rollback replaces with no restart
- **Docker Ready** - Production-optimized containerized deployment

### 🔧 Technical
- **Sharp Image Processing** - High-quality image optimization with AVIF support
- **Background Image Watcher** - Automatic processing of new photos
- **EXIF Extraction** - Capture dates and camera facts from photo metadata
- **Environment Variables** - The public origin, the photo library, the data root, and the site config folder

## 🚀 Setting up your own copy

### Prerequisites
- Node.js 24 LTS (see `.nvmrc`)
- npm, which comes with Node.js (the lockfile is `package-lock.json`)
- Docker (optional, for containerized deployment)

### Development

```bash
# Clone the repository
git clone https://github.com/keyurgolani/keyurgolani.photography.git
cd keyurgolani.photography

# Install dependencies
npm ci

# The library has no default (v1.7.0): name it for the watcher and the CLI, as
# an absolute path outside the checkout's public/ folder, which is refused
export PHOTOGRAPHY_LIBRARY_DIR=$HOME/photography-library

# Give the library's photos their IDs, once. The dry run prints the plan to apply.
npm run photos:migrate -- --dry-run
npm run photos:migrate -- --apply --plan <plan path>

# Start development server
npm run dev

# In a second terminal, with PHOTOGRAPHY_LIBRARY_DIR set the same way, build the
# photos' /media sets, then keep watching for new ones
npm run images:watch
```

Open [http://localhost:3000](http://localhost:3000) to view the site. `npm run dev` and `npm start` listen on `127.0.0.1` only. The site shows only a published catalog revision in `./portfolio-data`, the data root the npm scripts use by default, so until one is published, Home and Work show the error page with Try again, and `/api/ready` answers 503 with `not-published`. There is no legacy photo list to fall back to (#13's slice E). The migration, the watcher, and a publish fill it: [Curating the catalog](#curating-the-catalog) below has the commands. `npm run dev` alone builds no `/media` sets; `npm run images:process` builds them once and exits. `npm run dev` reads nothing in the library, so it needs no `PHOTOGRAPHY_LIBRARY_DIR`. The watcher and the CLI exit 1 without it, naming it, rather than guess a folder, and refuse a relative path, or one inside the app's `public/` folder, where Next would serve the originals.

Outside production, `PHOTOGRAPHY_DATA_DIR` defaults to `./portfolio-data`, so the watcher here (and in the dev compose) runs with its identity watch on whether or not you set it. The identity pass itself waits until `photos:migrate --apply` initializes that folder.

### Development with Docker

`docker-compose.yml` runs `next dev` and the photo watcher against your checkout:

```bash
docker compose up
```

It listens on `127.0.0.1:3000` only. Open [http://localhost:3000](http://localhost:3000), since the dev server in the container accepts hot reload only from `localhost`. To open it from another machine, forward the port over SSH rather than publishing it wider:

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3000:127.0.0.1:3000 <host>
```

After a dependency change, rebuild with `docker compose up --build -V`. Without `-V`, the anonymous `node_modules` volume keeps the old install. Both containers use `./portfolio-data` in your checkout as the data root, the same folder the npm scripts use by default. On Linux, both containers run as root, so if Compose creates `./portfolio-data` or the watcher writes it, those files belong to root with mode 0600 and the npm scripts on the host can't read them. Create the folder yourself before the first `docker compose up`, and use either the containers or the npm scripts for one data root, or `sudo chown -R "$(id -u):$(id -g)" portfolio-data` when switching to the npm scripts. Docker Desktop on macOS maps the files to your user, so this doesn't come up there.

### Production with Docker

Every container runs one pinned release tag. Set it in a `.env` next to `docker-compose.prod.yml`:

```bash
PHOTOGRAPHY_IMAGE_TAG=vX.Y.Z
```

They all mount the private data root too, `./portfolio-data`. It has to exist and belong to uid 1001 before the first start, since Compose never creates it:

```bash
mkdir -p portfolio-data
sudo chown -R 1001:1001 portfolio-data
sudo chmod 700 portfolio-data
```

The photo library stays in `./public/assets/photos` on the host. `image-watcher` alone mounts it, read-only, at `/data/library`, with `PHOTOGRAPHY_LIBRARY_DIR` pointing there, and the commands run in it read it the same way. `curator` and `web` don't mount it at all, since they read no file there, so nothing in the stack can write your originals. uid 1001 only has to be able to read them, as [Who owns the photos](docs/data-root.md#who-owns-the-photos) describes, so a file sync tool running as another user can keep owning them. [docs/data-root.md](docs/data-root.md) also covers what the data root holds, backing it up with the library, restoring it, and the one-time migration that gives every photo its ID.

About reads its portrait from the host. Put it in `./site-config/about/portrait.jpg` (or `.jpeg`, `.png`, `.webp`), with an optional `./site-config/about/portrait.json` holding its `alt` text and `focalPoint`. `web` mounts the folder read-only and reads it per request, so replacing the file changes About on the next page load, with no rebuild or restart. Home's loading screen and its badge show the same file. Without one, About shows the name in its place, and Home plays its loading screen without a portrait. Set the folder up before the first `up -d`: when it's missing, Compose creates it owned by root under a rootful daemon, and `sudo chown -R "$(id -u):$(id -g)" site-config` gives it back. [About's portrait](docs/releasing.md#abouts-portrait) has the fields, the limits, and how to swap it, `portrait.json` included:

```bash
mkdir -p site-config/about
cp ~/portrait.jpg site-config/about/portrait.jpg
chmod -R a+rX site-config
```

Then pull and start:

```bash
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

The site listens on the host's 127.0.0.1 only, port 3000 unless `PHOTOGRAPHY_PORT` in `.env` says otherwise. A reverse proxy or tunnel on the same host serves it from there. One that runs in a container can't reach the host's 127.0.0.1, so it joins this project's network and uses `http://web:3000`, or a network alias for `web` when its origin names another host, as [docs/releasing.md](docs/releasing.md) describes for the first release with slice C of #10. The same section covers a host whose boot service runs a plain `docker compose up`, which links `docker-compose.yml` to `docker-compose.prod.yml` and names its override `docker-compose.override.yml`, and removing containers left from older service names.

Most commands in this README and in [docs/](docs/) name `-f docker-compose.prod.yml` alone, for a host with no override. On a host with one, give every command the same files the host's Compose loads: plain `docker compose` with the layout above, or `-f docker-compose.prod.yml -f <override>`. `-f docker-compose.prod.yml` alone leaves the override out, so a command run that way can mount another photos folder or data root than the site's.

[docs/releasing.md](docs/releasing.md) covers cutting a release, deploying, rollback, and telling what's running.

## 📁 Project Structure

```
├── app/                    # Next.js App Router pages
│   ├── api/               # API routes: the catalog's endpoints, health, and readiness
│   ├── work/              # Work, the series pages, and the Viewer
│   ├── about/             # About page
│   ├── curation/          # The private curator's pages, off unless enabled
│   └── page.tsx           # Home page
├── components/            # React components
│   ├── home/              # Home slideshow, its controls, and playback
│   ├── work/              # Work's entries
│   ├── series/            # A series page and its sequence
│   ├── viewer/            # The story Viewer
│   ├── motion/            # The reduced-motion hook and the motion values scripts use
│   └── ThemeMenu.tsx      # The theme menu: System, Light, Bright, Dark and Black
├── lib/                   # The catalog, curation, photo identity, media sets, and site settings
├── styles/                # Design tokens, the themes, and the scroll-grow effect
├── utils/                 # Utility functions
│   ├── imageOptimizer.ts  # Sharp-based image processing
│   └── watcherHandlers.ts # Watcher event handlers and job queue
├── scripts/               # Background scripts, bundled into dist/scripts for the image
│   ├── imageWatcher.ts    # File watcher for new photos
│   ├── photos.ts          # Photo ID, identity, and catalog commands
│   └── watcherHealth.ts   # The watcher container's healthcheck
├── public/                # Static assets
│   └── assets/photos/     # The photo library on a Docker host. Never served
├── docs/                  # The data root, releases, the curator, and accessibility
├── e2e/                   # Playwright tests
├── test/, ci/             # More tests, and the scripts CI runs
└── docker-compose.prod.yml # Production Docker configuration
```

## 🖼️ Adding Photos

1. **Drop photos** into the library: the folder `PHOTOGRAPHY_LIBRARY_DIR` names, or `public/assets/photos/` on the host with either compose file, which mounts it into the watcher.
2. **Image watcher** picks them up. It reads them, read-only, and writes only the data root: each photo's ID, and its `/media` set, WebP and AVIF from 400 px to 1920 px with an LQIP placeholder. Since v1.7.0 (#13's slice E) it writes nothing in the library, no legacy derivatives either.
3. **The curator's Inbox** shows the photo once the watcher has recorded it in the data root and built its `/media` set. It reaches the site only through a publish that places it in a series. Neither the original file nor any legacy derivative is ever served.

### Replacing and Removing Photos
- **Replace** a photo by saving over it under the same name. The watcher sees new bytes, and the curation Inbox opens a replacement item for its new `/media` set. The site serves no file from the library: `/assets/photos` answers 404, `/_next/image` refuses it, and visitors see photos only through the `/media` sets the active revision holds.
- **Delete** a photo's file and the site keeps showing it: the active catalog revision keeps listing the photo, and `/media` keeps serving it. Take it down as the next item describes.
- **The legacy derivatives** a watcher before v1.7.0 wrote, the seven folders `thumbnails`, `medium`, `optimized`, `thumbnails-avif`, `medium-avif`, `optimized-avif` and `lqip`, and `cache/`, at the top of the library, stay there until you move them. Nothing in the stack writes or serves them, and nothing reclaims them automatically: `photos gc` cleans the data root only. The identity scan skips those eight names at the top of the library only, so a photo inside them is never taken for one of yours while they stay there. Two things still read them: `photos carry-over`, which rebuilds the legacy Gallery's list from them, and a `v1.6.x` watcher after a rollback, which writes them again and fills in what's missing. They take space and nothing else, so leaving them is fine. To take them out of the library, [move them aside](#moving-the-legacy-derivatives-aside) on the host.
- **Take a photo down** from the site: archive, then publish. `/assets/photos` never serves, so its legacy derivatives are out of reach already. Deleting, moving, or renaming the file takes nothing down by itself. The active revision keeps listing the photo, `/media` keeps serving it, and the watcher opens a `missing` item in the curation inbox. Putting the same file back closes that item. Run each command below in `image-watcher`, as `docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs <command>`. To take the photo down:
  1. Move its file out of the library, or delete it, and find its `missing` item with `curation list`.
  2. Run `curation archive <eventId> --version <n> --base <revisionId>`, with the version and base `curation show` prints. It takes the photo out of every series in the draft with `sequence remove` and archives it. Nothing is public yet. A publish then needs these too. Archive prints the cover, opening photograph, and chapter ones that apply, and `validate` names the rest:
     - A published series needs a cover. If the photo was the cover, the remove clears it, so pick another with `sequence cover <seriesId> <otherPhotoId>`.
     - If it was the opening photograph, the remove clears that too, and the series then has no opening photograph. Pick another with `sequence opening <seriesId> <otherPhotoId>` if you want one. A hand edit has to change or drop `openingPhotoId` itself.
     - A chapter that starts on it moves to the next photograph. If it's the chapter's only one, the remove refuses and archive writes nothing, so remove the chapter first with `sequence chapter remove <seriesId> <chapterId>`.
     - A published series needs a photograph. If it was the series' only one, hide the series: set its `visibility` to `"hidden"` with `edit <seriesId> --file <path> --expect-version <N>`, on a host copy as "Curating the catalog" below shows.
     - A hidden series can't stay featured, and at least one featured series has to stay published. If you hid a featured series, list the ones left with `series featured <seriesId>...`.
  3. Run `validate`, which names each record and field a publish would stop on, then `publish --dry-run --actor <name>`, which lists the photo under `Removed`. Then publish without `--dry-run`.
  4. Check that `GET /api/ready` answers `"state":"ok"` with the `revisionId` that publish printed. `degraded` means `web` couldn't read the new revision and still serves the one before, the photo included.
  5. Purge the photo's `/media` URLs from any CDN in front of the site. `/media` sends `max-age=31536000, immutable`, so copies already served can stay in browsers and caches for up to a year.

  6. To keep it down through a rollback too, run `purge <photoId> --reason <text>` once the publish is live, then again with `--yes` ([Takedowns that survive a rollback](#takedowns-that-survive-a-rollback)). From the next request `/media` answers 410 for its sets, and no rollback can bring back a revision that shows it.

  Archive deletes nothing: the photo's sets stay in the data root's `assets/`, and without step 6 a rollback to an earlier revision shows it again. If the publish stops on errors in other records, the photo stays public until they're fixed. `validate` lists them. `purge` refuses a photo the live revision still shows, so it can't take one down first. [docs/data-root.md](docs/data-root.md#curation-inbox) describes the other ways to settle a `missing` item, including `curation bind`, for giving a missing photo other bytes.
- **`--force`**, which rebuilt every legacy derivative, is gone with them: the watcher exits 2 on it from v1.7.0. A `/media` set is built once per photo version and never rebuilt in place.
- **An empty or unreadable library**, such as a network share not mounted yet at start-up, marks nothing missing: a pass that finds no photo at all while the registry has photos present, or can't read the library folder, writes nothing, logs why once, turns the watcher unhealthy, and looks again a minute later, then less often, up to every 10 minutes. Since v2.0.0 it also opens one `library-unavailable` item in the curation inbox, which `photos status --check` fails on, and which closes once a pass reads the library again. A pass that marks at least 20 photographs and over 10% of them missing opens the same item and holds their `missing` items until the library is back. `--once` exits 1 then. [docs/data-root.md](docs/data-root.md#curation-inbox) has the details. Fix the mount or its permissions; nothing in the library needs to change. A share remounted on the host is picked up when the watcher restarts, which it does by itself after about 30 minutes, exiting with code 75 for `restart: always`, or at once with `docker compose -f docker-compose.prod.yml restart image-watcher`.
- **Restore the library folder** if it was deleted. The watcher exits 1 when its folder disappears, and since Compose never creates a missing photos folder, `image-watcher` can't start until it's back. Stop the stack, copy the folder back into place rather than moving it with `mv`, then start the stack.
- **Preview stable photo IDs** with `npm run photos:migrate -- --dry-run`. It proposes an ID for every photo and writes only a plan and a report, to `identity/migration/` in the data root or to `--out <dir>`. Applying the plan with `-- --apply --plan <file>` initializes the data root, and from then on the watcher keeps the IDs current, nested folders included, and builds each photo's `/media` set. The site serves only a published catalog revision, and a publish needs the IDs, so until the plan is applied and a revision is published, `/api/ready` answers 503 with `not-published`, and Home and Work show the error page. In production, follow the runbook in [docs/data-root.md](docs/data-root.md), which backs up the library and the data root first and runs the same steps in the watcher container.
- **Check and publish the catalog** with `npm run photos -- validate`, which compiles the authored records in the data root and prints every problem without taking a lock or writing anything, so it also runs on a read-only data root, and `npm run photos -- publish --actor <name>`, which validates them again under a lock and makes the result the active revision. Add `--dry-run` to stop after validation. The first publish also needs `--confirm-launch`. From then on, the site serves the active revision, and `/media` serves only the sets it holds. "Curating the catalog" below has the rest of the commands.

### Moving the legacy derivatives aside

This takes the eight legacy folders out of the library, into a dated folder beside it on the same filesystem. A folder's name is never enough to move it, since on a case-insensitive disk `medium` is also an album named `Medium`. So it moves only the folders the app vouches for, in three steps, all as yourself. A host with a checkout of this repository can run `scripts/host/legacy-move-aside.sh` from it. Otherwise fetch it from the release the host runs, `v2.0.0` or later, and read it first. It needs `bash` and `perl`, which most hosts have:

```bash
curl -fsSL -o legacy-move-aside.sh https://raw.githubusercontent.com/keyurgolani/keyurgolani.photography/vX.Y.Z/scripts/host/legacy-move-aside.sh
```

1. **Let the app judge the folders, and save the manifest it prints.** This runs in the watcher's container, as every `photos` command does, and only reads the library. `--stdout` prints the manifest, and `-T` keeps Compose from adding a terminal's line endings to it, so the redirect saves it byte for byte in your home folder. That copy is the one the script takes. Each legacy folder it found by its exact name, and whether it moves or stays, and why, goes to the terminal on stderr:

   ```bash
   docker compose -f docker-compose.prod.yml run --rm --no-deps -T image-watcher node dist/scripts/photos.mjs legacy-derivatives --stdout > ~/legacy-derivatives.json
   ```

2. **Run the dry run, as yourself.** Give it that copy and the folder the host binds at `/data/library`, which is `public/assets/photos` unless an override binds another:

   ```bash
   bash legacy-move-aside.sh --manifest ~/legacy-derivatives.json public/assets/photos
   ```

3. **Move them**, once the dry run lists what you expect. The dry run says first when the moves need `--rename-as-root`, and why: on Linux, moving a folder to a new parent needs write permission on the folder itself, for its `..` entry, and on the library's top folder, and the v1.x watcher wrote these folders as uid 1001. Then `--apply` without the flag refuses before it writes anything, so add `--rename-as-root` to the same command. Only the rename helper then runs through `sudo`, once a folder, by absolute path in a clean environment, and it checks everything again itself:

   ```bash
   bash legacy-move-aside.sh --manifest ~/legacy-derivatives.json --apply public/assets/photos
   ```

- **What step 1 vouches for:** a folder named exactly `thumbnails`, `medium`, `optimized`, `thumbnails-avif`, `medium-avif`, `optimized-avif` or `lqip` at the top of the library, only when every file in it is that folder's derivative of an original at the top of the library, such as `thumbnails/beach.webp` for `beach.jpg`, a real WebP or AVIF no wider than the folder's 400, 800 or 1920 px, or an LQIP data URL. `cache/` moves only when it holds nothing but the old image route's files in `cache/dynamic/`, named `<original>-<width>-<quality>.webp` or `.avif` for a root original, the v1.x pipeline's records in `cache/set-sources/`, `<original>.json` holding that original's `source`, and its one `cache/upright-rebuild.json`, in exactly the shape v1.6 wrote. Anything else and the folder stays, with the reason: an original's extension, any other file name or a dot-file, a subfolder, a symlink, an empty folder, a file whose header or width isn't the pipeline's, or a name that matches an original only in another Unicode form. A folder whose files belong to originals in series folders stays too: "stays: its originals are nested, so nothing vouches for it". Move those by hand if you want them gone from the library. A folder by another name or case, and everything else in the library, is never in it.
- **The dry run** lists each folder that moves, with its file count and its first few files, and each one that stays, with why. Then each move as an `mv` line with its size, the total, and the `move-back.sh` it would write. It moves nothing. It refuses, exits 1 and moves nothing unless the manifest is the one step 1 printed, unedited, under 24 hours old and not yet used, and it names this library by device and inode. It also checks again, itself, that every file the manifest vouches for has the name the pipeline gave it for an original at the top of the library, so even an edited and resealed manifest can't move an original. On a Linux host with a bind mount, the container and the host see the same device and inode. Under Docker Desktop they don't, and the script refuses rather than guess. Each folder it would move must also list exactly the files the manifest holds, at the same sizes and times. Run step 1 again after any change in the library, as the refusal says.
- **`--apply`** prints the same. Before the first move, it writes `move-back.sh` in the dated folder and records the manifest as used in `~/.local/state/photos/legacy-derivatives.used`, or under `$XDG_STATE_HOME`. A manifest, and any copy of it, is good for one `--apply`. Each move is one rename, by a helper that rereads the manifest and the library itself and checks, from a fresh listing, that the folder is still the one the manifest describes, by its exact name, its files, its device and inode, and that the aside folder is yours and this run's. So a folder swapped in since stays where it is, even across a wait for a `sudo` password, and nothing is ever copied or put inside a folder that's already there. Nothing else runs as root, and the script refuses to run under `sudo` itself.
- **Where it moves them:** to `<library name>.legacy-derivatives-<YYYY-MM-DD>/` beside the library, which on a host laid out as above is `public/assets/photos.legacy-derivatives-<YYYY-MM-DD>/`, or to the folder `--to <dir>` names. It refuses, exits 1 and moves nothing when that folder:
  - is the library or inside it, which it checks by the folders' device and inode, so a different letter case, a symlink or a second mount of the library can't hide it. Inside the library, the scan would take every WebP in them for a new photo, since it skips the eight names at the top only;
  - is inside a checkout of this repository, under a folder holding a `package.json` or `next.config.*`, which an image build copies. On a checkout, the default folder is there, so pass `--to` a folder outside the checkout on the same filesystem;
  - is inside the data root, under a folder holding `data-root.json`;
  - sits under a folder another user owns (root's and yours are fine), or one others can write, or one a group can write unless that group is your own private one (your primary group, with no other member, and no one else's primary group), sticky or not, where the aside folder could be swapped. That takes the full account list: on Linux, only when `/etc/nsswitch.conf` lists `passwd` and `group` once each, from `files` and `systemd` alone. macOS can't list its accounts in full, so there group write is always refused, and so is it on Linux when the account list can't be read in full; the refusal says which. The folders above the library must pass the same rule. One refusal lists every folder at fault, above the library and above the destination alike, with the one `chmod g-w,o-w '<folder>'...` line that fixes the write bits, each folder quoted so you can paste it. On macOS, a folder whose ACL allows others to change it is refused too;
  - already holds any of the eight names, a `move-back.sh` or a used record from an earlier run. Pass a different `--to`;
  - is on another filesystem or mount than the library, where a move would have to copy them. If the library is a disk of its own, there's nowhere it can go, so leave the folders in place;
  - has a newline in its path, or the library or the manifest does;
  - is an existing folder that isn't yours, that you can't write, or that its group or others can write, whatever the group. The dry run refuses it too, before it says `--apply` would work.

  The dated folder is made 0700, whatever your umask, and checked before the manifest is spent. On Linux, a library on a read-only mount is refused up front, from `/proc/self/mountinfo`. That check doesn't run on macOS, which has no mountinfo.
- **What it costs:** a rename frees no disk space, since the folders stay on the same filesystem. The watcher keeps running meanwhile, since it never looked inside them. Once they're moved, `photos carry-over` and a `v1.6.x` rollback can't find them, and a backup of `public/assets/photos` no longer holds them, so keep the dated folder with your backups if you want them back after a restore.

Move them back first before any of these:
- restoring a data-root backup made before the catalog launch with `web` on `v1.5.x` or older, as [After the catalog launch](docs/releasing.md#after-the-catalog-launch) describes;
- rolling back to `v1.6.x`, whose watcher otherwise writes every one of them again;
- rerunning `photos carry-over`, which reads them.

To move them back, run the `move-back.sh` the script wrote in the dated folder, with `sh`, adding `--rename-as-root` if the moves needed it. Each folder goes back through the same checked rename, only while it's still the folder that moved and the library doesn't hold that name again, as it may after restoring an older backup. It's safe to run after a move that stopped partway, or twice. Compare the two folders first if it says one exists:

```bash
sh public/assets/photos.legacy-derivatives-<YYYY-MM-DD>/move-back.sh
```

`move-back.sh` goes by the device and inode each folder had, so it refuses, moving nothing for that folder, when those changed: after the library was restored from a backup, which gives every folder new ones, or after the dated folder itself was moved. Then the way back is your own manual step, a folder at a time, from the folder `docker-compose.prod.yml` is in. Set the three names: `aside` is the folder you passed to `--to`, or the dated folder beside the library. Then run the one line. It moves the folder only when the library holds no entry by that name in any letter case, and never into a folder that's there. It says "Not moved" rather than nest one folder inside another:

```bash
aside=public/assets/photos.legacy-derivatives-<YYYY-MM-DD>; library=public/assets/photos; name=thumbnails
[ ! -e "$library/$name" ] && ! ls -a "$library" | grep -Fixq -- "$name" && mv -n "$aside/$name" "$library/$name" || echo "Not moved: $name is taken or the check failed"
```

`[ ! -e ]` already matches a name in another case on macOS's disks, and `grep -Fix` catches it on Linux's. On a Linux host, GNU `mv -nT` is a second guard against nesting, for the same line:

```bash
[ ! -e "$library/$name" ] && ! ls -a "$library" | grep -Fixq -- "$name" && mv -nT "$aside/$name" "$library/$name" || echo "Not moved: $name is taken or the check failed"
```

Put `sudo` in front of `mv` only if the folder belongs to uid 1001 and `mv` says permission denied.

### Curating the catalog

The series, their order, and each photograph's description, title, and caption live in authored records under `authored/` in the data root. The `photos` commands below edit them, `validate` checks them, and `publish` makes them public as one catalog revision. Visitors see nothing until a publish. Locally, run a command as `npm run photos -- <command>`. In production, until the image has a service of its own for these commands, run them in `image-watcher`'s container, which mounts the data root read-write, as the data-root runbook does:

```bash
photos() { docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs "$@"; }
photos status
```

With an override, change `docker compose -f docker-compose.prod.yml` in the function, and in the other commands here, to the files the host's Compose loads, as [Production with Docker](#production-with-docker) says.

The commands:

- `status [--json] [--check]`: the data root, the revision the site serves and whether its publish finished, the last publish, the registry's counts, the records, how many photos no series lists or have no reviewed description, the curation inbox's counts (what needs review, and the open missing, failed and ambiguous items and stale approvals, each listed, a missing source with how long it's been missing), and the watcher's heartbeat. `--check` is for a monitor: it exits 1 on an open missing, failed or ambiguous item, an inbox item it can't read, a failed last watcher pass, a watcher that has got no pass through for over 30 minutes, or a heartbeat over 5 minutes old, and prints why, and 0 otherwise. With `--json` it adds a `check` object with a code for each problem.
- `list [--unassigned] [--json]`: each photo with its library path, capture date, series, description state, and the 400 px set it would publish on. `--unassigned` keeps the photos no series lists.
- `draft:init`: a record for every photo that has none, with no description and the asset revision its file is bound to, and `site.json` if it's missing. It never overwrites a record, so run it again after adding photos.
- `carry-over [--apply --actor <name>] [--allow-missing <photoId or path>,...]`: the one-time step before the launch publish, only on a library the legacy site served (a fresh library skips it), which keeps today's photos on the site in one series, Gallery, in the legacy Gallery's order, named "Photograph N of T" as the legacy Gallery named them, with no descriptions until you write them. Without `--apply` it only prints the plan. [docs/releasing.md](docs/releasing.md#carrying-todays-photos-over) has the rest.
- `describe --import <file> [--dry-run]`: descriptions, decorative flags, titles, and captions for many photos from one file, below. `--dry-run` says what would change, takes no lock, and writes nothing.
- `sequence show | set | insert | move | remove | cover | opening | chapter add | chapter move | chapter remove`: a series' photographs, cover and its focal point, opening photograph, and chapters. `photos` with no command prints each form.
- `series order <seriesId>...` sets the Work order, and `series featured <seriesId>...` the featured series, which Home plays once it reads the catalog (#4): each load starts on one of them at random and plays through all of them, in the order given. `series featured --clear` features none, and a publish then stops on `refs.non-empty` until a published series is featured again.
- `edit <record>`: any other change to a record, below.
- `curation list | show | edit | approve | defer | dismiss | retry | reopen | confirm | bind | archive | resolve | confirm-missing`: the draft inbox the watcher fills as photographs arrive, change, or go missing. `approve` places a new photograph in the draft, and nothing publishes until `publish`. `confirm` takes a replacement's new bytes, `bind` gives a missing photograph a file, or answers an ambiguous item with `--to`, `archive` takes a missing photograph down, `resolve` answers an ambiguous item, or makes a replaced file its own photograph, and `confirm-missing` records that a file is gone on purpose. Approving a new photograph whose bytes are an archived one's brings that one back under its old ID. A new photograph you place with `sequence set` or `insert`, or one already published, needs no judgment while a series' sequence or the live revision holds it, until its file changes: `list` counts it as already placed and leaves it out unless you pass `--all` or `--status`. `photos` with no command prints each form, and [docs/data-root.md](docs/data-root.md#curation-inbox) has the suggestion rules.
- `validate`, then `publish --actor <name>`, as above. Both refuse a change visitors would see that nobody reviewed or whose review went stale, such as a field edited by hand, or a description reviewed for bytes a replacement since changed. [docs/data-root.md](docs/data-root.md#review-state) says what makes a review stale and how to clear it.
- `diff [--json]` and `review <changeId>...`: what the next publish changes for visitors, and marking a change reviewed once you've checked it, or putting back what is live with `--use-published`, without the curator. Below.
- `history`, `rollback` and `verify`, below.

`diff` and `review` exit as below. `status` to `series`, and `edit` below, exit 0 when they worked, 1 when they refused or the data root isn't ready or isn't set, 2 on a usage error, 3 while another command holds the authored records or when a record changed underneath it, and 4 on an I/O error. `validate` and `publish` keep slice B's codes: 0 when valid or published, 1 on validation errors, 2 on a usage error, 4 when a catalog file is damaged or an I/O error stops them, and 3 on any other stop, such as a data root that isn't ready or isn't set, a busy lock, or the first publish's launch stop. A flag given twice is refused, and an argument that starts with `-`, such as a chapter title, goes after `--`: `photos sequence chapter add <seriesId> --start <photoId> -- "-30 at dawn"`. Every `sequence` and `series` change takes `--expect-version <N>`, the version `sequence show` or the last change printed, so it stops if someone else changed the record in between.

The import file is CSV with a header row, or a JSON array of objects, with the columns `photoId` (required), `alt`, `decorative` (`true` or `false`), `title`, and `caption`. An empty cell leaves its field as it is, and an imported description counts as reviewed, so check it first. `decorative` `true` marks a photo decorative, and `false` with an empty `alt` takes the flag off, so the photo has no description and blocks a publish until it gets one. Any row the import can't apply, such as an unknown photo ID, stops the whole import before it writes anything, and a run that fails part way says how many records it wrote: running the same file again finishes it. The file has to be:

- UTF-8. In Excel, save as "CSV UTF-8": plain "CSV" and "CSV (Macintosh)" write another encoding, and the import names the first line it can't read.
- A regular file of at most 5 MiB.
- Plain text: no control characters, no invisible format characters (bidi controls, zero-width spaces, soft hyphens, tag characters, and the rest of Unicode's Cf), no private-use or unassigned code points, and no replacement characters. The import names the code point and the character's position. ZWJ and ZWNJ, the left-to-right and right-to-left marks, and emoji flags written with tags, such as England's, are fine. Chapter titles from `sequence chapter add` follow the same rules, with `title`'s 200-character limit.
- At most 1,000 characters of `alt`, 200 of `title`, and 2,000 of `caption`. Only `caption` takes a line break. The description rules still warn about alt text past 250 characters.

In JSON, a key given twice in one object keeps its last value. In production the command reads a path inside the container, so mount the file there, readable by the containers' user, for example:

```bash
docker compose -f docker-compose.prod.yml run --rm --no-deps -v "$PWD/descriptions.csv:/tmp/descriptions.csv:ro" image-watcher node dist/scripts/photos.mjs describe --import /tmp/descriptions.csv --dry-run
```

`edit (<photoId> | <seriesId> | site) [--file <path> --expect-version <N>]` covers what the commands above don't: creating a series, its slug, title, statements, and visibility, and a photo's focal point, crop, credit, and location. It opens the record's newest version in `$VISUAL` or `$EDITOR`, without the fields the commands manage (`schemaVersion`, `version`, `baseRevisionId`, `review`, and the site's `baseSeriesOrder`), checks your edit against the record's schema and its text against the import's rules and limits (statements take up to 2,000 characters and a short statement 500), and saves it as the next version. A series with no record opens as a draft, so `photos edit ser_<name>` is how a new series starts. To change a published series' slug, keep the old one in `slugAliases` in the same edit, or the publish stops ([docs/curator.md](docs/curator.md#changing-a-slug)). Its ID is `ser_` and then a lowercase letter or digit and 1 to 62 more lowercase letters, digits, `-`, or `_`. A published series also needs a title, a statement, a short statement, a photograph, and a cover before a publish takes it. The curator's **Series** screen does the same for a series' title, statements and visibility, with the same rules and the same version check ([docs/curator.md](docs/curator.md#series)). If the record changed while the editor was open, or the edit can't be saved, the command keeps your edit in `edits/` in the data root and prints the command that saves it once fixed, `edit <id> --file <path> --expect-version <N>`, where N is the version the edit started from. If the record has moved past N, that command exits 3 and names the newer version: merge your edit into it and run it again with that number. Run `photos validate` afterwards.

Opening an editor is for local use. In production, edit a host copy and save it with `--file`:

```bash
# As root, keeping the data root's owner, as docs/data-root.md's hand edits do. Say the newest version is v4.json.
root=portfolio-data
owner="$(sudo stat -c %u:%g "$root")"   # stat -f %u:%g on macOS
sudo test -e "$root/edits" || sudo install -d -o "${owner%:*}" -g "${owner#*:}" -m 700 "$root/edits"
sudo cp -n -p "$root/authored/series/<seriesId>/v4.json" "$root/edits/<seriesId>.json"
sudoedit "$root/edits/<seriesId>.json"
photos edit <seriesId> --file /data/portfolio/edits/<seriesId>.json --expect-version 4
```

The copy can keep its `stamp` and managed fields: `edit` ignores them. `--file` needs `--expect-version` whenever the record exists, so a copy can't replace a version written after it was made.

Each record is a folder of versions under `authored/`: `site/`, `series/<seriesId>/`, and `photos/<photoId>/`, each holding `v1.json`, `v2.json`, and so on, where the highest number is the record. Edit a record only through `photos edit`, or by copying its newest version to the next number and editing the copy, as [docs/data-root.md](docs/data-root.md) describes. `validate` and `publish` refuse a field visitors would see that a hand copy changed, since nothing reviewed it, so make a change you mean to publish with `photos edit`. For a hand copy:

- Only while no `photos` command runs and the curator is stopped (`docker compose -f docker-compose.prod.yml stop curator`). The commands and the curator's Inbox and Publish screen hold a lock while they write, and an editor doesn't take it.
- Never edit a version in place. A command that reads an edited newest version refuses it and names the copy that keeps the edit.
- Never copy or edit the active pointer, `catalog/active/`. Only `photos publish` and `photos rollback` move it.
- Copy and edit as root, keeping the owner: `sudo cp -n -p` keeps the owner and mode of the version it copies, and `sudoedit` writes back into the same file. A copy root owns can't be read by the app. If one already is, give it the owner of the version it came from with `chown --reference`, or `chown -R 1001:1001 ./portfolio-data/authored`, the uid `docker-compose.prod.yml` runs the app as.

The first publish is the launch, so it stops and prints how many photographs it puts on the site, with a checklist, until it's run with `--confirm-launch`. Run it again with the `--confirm-launch --expect <candidateId>` it prints, so it publishes exactly the candidate you checked. Before that:

- `photos carry-over` has run, if the site should keep the photos the legacy Gallery listed. Without it, every one of them that no series of yours holds is left out of the launch.
- A preview looks right. Copy the data root and the library, publish the copy with `PHOTOGRAPHY_DATA_DIR` pointing at it, and serve it on another port bound to `127.0.0.1`. It's the copy's first publish, so it needs `--confirm-launch` too: check that the command names the copy before you type it.
  - On a source checkout, run `npm run build`, copy `public` into `.next/standalone/public` and `.next/static` into `.next/standalone/.next/static` as the Dockerfile does, and start `node .next/standalone/server.js` with `HOSTNAME=127.0.0.1`, `PORT=3001`, and `PHOTOGRAPHY_DATA_DIR` and `PHOTOGRAPHY_LIBRARY_DIR` set to the copies' absolute paths, since `server.js` changes to its own folder. Not `npx next start`.
  - On a host that runs only the image, which has no npx or tsx, use a separate container, never the compose services. `image-watcher` mounts the real data root, so a `publish --confirm-launch` there launches production. Mount the data root copy at `/data/preview` with `-e PHOTOGRAPHY_DATA_DIR=/data/preview`, mount the library copy read-only at `/data/library` with `-e PHOTOGRAPHY_LIBRARY_DIR=/data/library`, and publish only `127.0.0.1:3001:3000`. Publish the copy in that same kind of container, with `node dist/scripts/photos.mjs publish`.

#### Reviewing what a publish changes

`photos diff` prints what publishing the draft would change for visitors, against the live revision: the Publish screen's ledger, in its groups (Authored, Derived, Source health), one row per change. Each row has its change ID, its kind, its review state and one line about it. An authored or route row shows its value before and after, with text over 200 characters cut and its full length given. A row that waits on a review says why under it, and either the `photos review` command that clears it or what clears it instead. The first lines give the candidate ID and the live revision. It takes no lock and writes nothing.

`--json` prints the same rows as one object, `{ schemaVersion: 1, candidateId, activeRevisionId, activeRevisionNumber, empty, rows }`. Each row has `id`, `group` (`authored`, `derived` or `health`), `record` (`kind` and `id`), `field`, `category`, `before`, `after`, `fields` and `causedBy` where they apply, `visible`, `surfaces`, `provenance`, `review` (its `state`, and each field it rests on with its `record`, `field`, `state`, `reason` and `detail`), `stale`, `summary`, `reviewable` (whether `photos review` can mark it), `reason` (why not, or null), `sharedWith` (the rows marked with it), and `usePublished` (whether `photos review --use-published` can put the live value back). A series' derived row carries `positions` too, when a move shifts other photographs: `{ shifted, by }`, with `by` null when they shift by different amounts. A chapter change is its own row, with `field` `chapters[<chapterId>]`. v2.0.0 ships the first stable shape, so it starts at `schemaVersion` 1 with every field above. A new field keeps `schemaVersion` at 1; one that goes or changes meaning moves it on.

`photos review <changeId>... --expect <candidateId> --expect-active <revisionId | none> --actor <name>` marks rows reviewed once you've checked them, as the Publish screen's **Mark reviewed** and **Still right, mark reviewed** do, through the same code. Use it for a review that went stale (a rollback published the field differently, or the photograph got new bytes) or a change made by hand, when the value is still right:

```bash
photos diff
photos review ac623795a52b1646 --expect rev_<candidate> --expect-active rev_<live> --actor <name>
photos diff
```

- `--expect` and `--expect-active` are the candidate and the live revision `photos diff` printed. If the draft or the live revision changed since, it writes nothing and exits 3: run `photos diff` again and check what changed.
- It stamps each field a row waits on with the value the draft holds, against the live revision. It writes no value and publishes nothing, and the candidate stays the same, so `publish --expect` still takes it.
- It refuses a suggested description (write the one you want with `photos edit`), a row whose Inbox item needs a decision again (decide it with `curation`), and a field a restore left in conflict (settle it with `photos edit`). If any row named can't be marked, it writes nothing and exits 1.
- Name each row. There is no `--all`, so a publish never goes out on rows nobody looked at. Rows that rest on one stamp are marked together: two moves in one series share its order's stamp, and so does a new photograph placed in it. `photos review` refuses one of them until every one is named, and lists the IDs it also needs. `photos diff` puts them all in the row's command.
- It checks every record under one hold on the authored lock before it writes any, so a refusal, a record that moved since `photos diff`, or a busy lock writes nothing. Only an I/O error part way through the writes can leave some records marked. It then names the records it was writing, and `photos diff` shows which got marked.
- When the live value is the right one, `photos review --use-published <changeId> --expect <candidateId> --expect-active <revisionId | none> --actor <name>` puts it back into the draft for that row, as the Publish screen's **Use the published value** does, through the same code. It takes one change ID, and only a row whose review went stale because the live revision changed the field, or a field a restore left in conflict. It refuses while the field's Inbox item needs a decision, and for a series' address, Work order, visibility, a photograph's bytes or its capture date, which `photos edit`, `photos sequence` and the Inbox settle. An order comes back only when the draft holds the same photographs. Unlike a review, it writes the value, so the candidate changes: run `photos diff` again before `publish --expect`. `photos diff` prints the command under each row it takes.
- It exits 0 when it marked the rows or there was nothing left to mark, 1 when a row can't be marked here, 2 on a usage error, 3 when the draft, the live revision or a record moved, the authored lock stays busy, or the data root isn't ready, and 4 for I/O. `diff` exits 0 once it reads the catalog, 3 when the data root isn't ready, and 4 when a catalog file is damaged.

#### History and rollback

Every publish and rollback adds an activation record under `catalog/activations/`. Nothing rewrites a revision file, and a record changes only once, from pending to committed or set aside. `photos history` lists them, oldest first, by their sequence number rather than their time, since the containers' clocks can disagree. Each row has the revision number and ID, publish or rollback, who ran it and why, when, the validation result, and what that revision changed against the one it was compiled on. The live one says `LIVE`. One that never moved the active pointer, because a command crashed or lost its lock, says interrupted, and the next publish or rollback sets it aside. It takes no lock and writes nothing.

`--limit <n>` shows the newest n activations, still oldest first. `--revisions` adds each revision that has been live, newest first, with whether a rollback can return to it and why not, planned as `rollback` would plan it, so it reads every rule on each one. `--json` prints the rows, and with `--revisions` the eligibility, as one object with a `schemaVersion`.

`photos rollback --to <number | revisionId> --reason <text>` makes a revision that was live before live again, without rebuilding any image:

```bash
photos history --revisions --limit 10
photos rollback --to 3 --reason "revert the caption change" --actor <name>
```

- The target is a revision number or ID from `history`, and only one that was live before. The rollback is a new activation that keeps the target's number, so `history` shows revision 3 live again from a later row. No rollback goes back to the legacy Home and Gallery, and right after the launch there is no earlier revision to go to, so [docs/releasing.md](docs/releasing.md#after-the-catalog-launch) says how to go back then.
- It runs every rule on the stored revision first. An integrity error stops it, such as a derivative that is missing or has the wrong size, or a privacy rule: a rollback never brings back a path, a source file's name, or GPS, serial, or owner fields. An editorial error, today the accent color's format (`accent.format`) or contrast (`accent.contrast`), or an address change across a slug rename (`route.slug-change`, `route.alias-reassigned`, [docs/curator.md](docs/curator.md#changing-a-slug)), comes back only when you accept it: add `--accept <ruleId>` once for each rule the plan flags, such as `--accept accent.contrast`. The plan marks each one accepted or not, and without an accept for every one the rollback stops before it asks, exits 1, and changes nothing. The activation records exactly the rules it accepted, and `history` prints them. An `--accept` for a rule that isn't flagged gets a note and changes nothing; one that isn't an editorial rule's ID or `verify.failed` is a usage error. `--accept` is the one flag you can give more than once.
- It reads the last [`photos verify`](#verify) record too. A target whose recorded verify failed, or any target while `status/verify.json` can't be read, stops with `VERIFY_FAILED`, exits 1, and changes nothing, and the message names the fix: put back what verify names, then `photos verify --revision <revisionId>`, whose pass clears the record. To roll back anyway, add `--accept verify.failed`. The activation records it after any editorial accepts, and `history` prints it. Only the command line takes this accept: the Publish screen's History shows no Restore for that revision and says to run `photos verify`.
- It prints what the target brings back, removes, and changes against the live revision, by series and photo. A rollback can bring back a photo a later publish took out on purpose, so read the list. If the live revision's file is damaged or missing, it says so and lists everything the target publishes instead, since moving off a broken revision is what a rollback is for. The working layer can't be compared with a revision that can't be read, so after such a rollback every field that differs from the target becomes a conflict to settle before the next publish, even one you never touched. The rollback says how many it raised and lists them. Then it asks you to type `yes`. Where there is no terminal to ask in, run it again with `--yes --expect-active <revisionId>`, the live revision the list was made against, as it prints. `--yes` works only with `--expect-active`, and either way the rollback stops, changing nothing, if another revision went live in between.
- The actor is `--actor` or `PHOTOS_ACTOR`, and one is required: the container's user is always `nextjs`.
- It waits up to 30 seconds for a publish or another rollback that holds the catalog lock, then names the holder and when its lease runs out. It takes over a lease only once that lease has expired, and records the takeover on the activation. No flag breaks a live lock.
- Afterwards it moves the working layer onto the target, as a publish does. After `photos rollback`, the draft matches the target, apart from edits never published, which stay. A field the rolled-away revision published goes back to the target's value, and a series only it published goes hidden and keeps its text and photos. A field changed on both sides becomes a conflict to settle before the next publish. An inbox item approved into a series whose photo list goes back to the target's still reads `approved`, and its photo stays in the draft, unassigned. `curation list` shows the item as approved but no longer placed, without `--all`, and `curation show` prints the `curation reopen` and `curation approve --series` commands that put the photo back into its series, at the end. If the working layer is busy, or the command stops after the pointer moved, running the same rollback again finishes the job, and so does the next publish. A rollback to the revision that is already live changes nothing visitors see, so it asks nothing, and only records an interrupted activation and rebases the working layer if a crash left either undone.

`history` exits 0, 2 on a usage error, 3 when the data root isn't ready or isn't set, and 4 when a catalog file is damaged or can't be read. With `--limit`, only the shown rows count toward that 4. With `--revisions`, so does a revision that can't be planned. With `--json`, the usage and data-root stops print JSON too, with their `exitCode`. `rollback` exits 0 when rolled back or when the target is already live, 1 when the target was never live, a rule stops it, an editorial error isn't accepted, or its recorded verify failed without `--accept verify.failed`, 2 on a usage error, 4 when a catalog file is damaged or an I/O error stops it, and 3 on any other stop: no confirmation, another revision live first, a busy lock, or a data root that isn't ready.

In production both run in `image-watcher`'s container like the other commands. `docker compose run` gives the command a terminal, so the `photos` function above can answer the confirmation. In a script, add `-T` and confirm with `--yes --expect-active`, plus an `--accept` for each editorial rule the plan flags:

```bash
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs history
docker compose -f docker-compose.prod.yml run --rm --no-deps -T -e PHOTOS_ACTOR=<name> image-watcher node dist/scripts/photos.mjs rollback --to 3 --reason "revert the caption change" --yes --expect-active <revisionId> --accept <ruleId>
```

#### Verify

`photos verify` checks the catalog the way a restore needs it. For every revision file, and every revision an activation names, it checks that the file parses and hashes to its name, and that every rule passes on it: an integrity error fails the revision, and an editorial one, which a rollback can accept, only warns. The two route rules a rename trips depend on which revision is live, so verify doesn't run them. Then it checks every `/media` set the revision publishes: each file its manifest lists is there, at its size, with its SHA-256. A set that several revisions share is hashed once. Last it checks the chain: the active pointer names an activation record for its revision, every earlier activation a record names exists, and committed activations have a pointer. It prints one line per revision, oldest first, says whether a rollback can return to it, and names the fix for anything that fails, such as the set folder to put back from your archive. It reads the data root only, never the library, takes no catalog lock, only a short one of its own while it writes the record, and runs only when you run it: nothing runs it on a schedule or after a publish.

```bash
photos verify
photos verify --revision <revisionId>   # one revision; a pass clears its recorded failure
photos verify --json
```

A full run records its result in `status/verify.json`, which the curator's Publish screen reads for its rollback-ready line ([docs/curator.md](docs/curator.md)). `--revision` checks one revision without the chain. It never records a failure. When it passes a revision the record fails, it replaces that one entry, with its own time, so a rollback the record refused can go ahead. It does that only if it started after the recorded run finished; if a full run finished meanwhile, it says so, and you run it again. Otherwise it writes nothing. A full run that finds a record from a run that started after it leaves that record.

If `status/verify.json` can't be read, every rollback and Restore stops and says why. With "this process can't open it (EACCES)", the record belongs to another user: it should belong to the data root's owner, with mode 0600, and verify should run as that user, as below. Check it with `ls -ln` on the data root's `status/` folder and fix the owner with `chown`, not by changing the mode for everyone. With no `status/verify.json` at all, nothing is refused, since nothing runs verify until you do. If the data root can't be written, it says so, and the exit code stays what the checks say. It exits 0 when the live revision and the chain pass, even if an older revision fails, 1 when either fails, 2 on a usage error, 3 when the data root isn't ready, and 4 when the registry or an activation record can't be read, or an I/O error stops it. Run it after a restore ([docs/data-root.md](docs/data-root.md#restoring)) and after upgrading, in the watcher's container as below, not as root on the host: there it runs as uid 1001, the data root's owner, so the curator can read the record. As root, it refuses with `WRONG_OWNER` and writes nothing. It refuses a set folder or a file in one that is a symlink, as `/media` does, without reading through it. It reads every set, so it takes a while on a large library:

```bash
docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs verify
```

#### Takedowns that survive a rollback

Archive and publish take a photo off the site, but its sets stay, and a rollback to a revision from before brings it back. `photos purge` makes the takedown stick. It writes a tombstone, `catalog/tombstones/<tombstoneId>.json`, and changes nothing else:

```bash
photos purge <photoId> --reason "model release withdrawn" --actor <name>         # a dry run: what it takes down
photos purge <photoId> --reason "model release withdrawn" --actor <name> --yes   # writes the tombstone
photos purge --revoke <tombstoneId> --reason "released after all" --actor <name> --yes
```

- It's a dry run unless you add `--yes`, and writes nothing then. First it prints one plain line, such as "Takes down ph_…: 2 asset revisions, 14 sets, 38.2 MB. They answer 410 at once. GC can delete the bytes from 2026-12-09 10:00 UTC." Then it lists each asset revision and set, and each revision that was live before and can't be rolled back to while the tombstone stands. `--yes` prints the same, then writes.
- From the next request, `/media` answers 410 with `no-store` for every set it lists, and keeps doing so after GC deletes the files. A publish or rollback of a revision that shows one of them stops on `assets.tombstoned`, `photos verify` fails such a revision, and History says it was taken down with `photos purge`.
- Without `--asset-revision`, it takes down every asset revision the registry holds for the photo when you run it. A replacement you add later isn't covered. `--asset-revision <assetRevision>` takes down that one only, such as an earlier version you replaced.
- It refuses, exits 1 and writes nothing, for an asset the live revision shows, or a photo a draft series lists at an asset revision it would take down. Publish without the photo first, or take it out with `sequence remove <seriesId> <photoId>`. A photo whose record pins a newer asset revision can lose an older one with `--asset-revision`, and stays in its series.
- `--reason` is required, and so is an actor, `--actor` or `PHOTOS_ACTOR`. Purge runs under the catalog and authored locks, waiting up to 30 seconds for each.
- Run it as uid 1001, the uid `web` runs as and that owns the data root, as `docker compose -f docker-compose.prod.yml run --rm --no-deps image-watcher node dist/scripts/photos.mjs purge …` does. The tombstone is written `0600`, so one written as another uid is a file `web` can't read: `/media` would pass it over and serve the set as the live revision says, and every publish would stop on `assets.tombstoned`. The same holds for every command that writes the data root, so each of them, `purge --yes`, `purge --revoke --yes`, `gc --apply` and `gc --set-aside` among them, every dry run that takes a lock to read, such as `purge` without `--yes` or `gc` alone, the watcher and the curator, refuses with `WRONG_OWNER`, exits 1 and writes nothing, not even a lock file, as any effective uid but the data root's owner, and says which uid to use and what it would have broken, or, when the data root isn't uid 1001's, the `chown` that gives it back. Each asks before it takes any lock, so a writing run as root that's killed leaves no root-owned `locks/` behind (as the owner, a dry run still takes its locks to read). Only the commands that take no lock still run as any uid. [docs/data-root.md](docs/data-root.md#who-owns-the-data-root) has the rule and the table of which commands write. On Windows, which has no uids, there is no such check.
- Purge deletes nothing. A tombstoned folder's bytes go only on `photos gc --apply`: your own `photos gc --apply <planDigest>`, run more than 7 days later, never a timer, start-up, or another command. `photos gc` without `--apply` only lists them.
- `--revoke <tombstoneId>`, also a dry run without `--yes`, writes `<tombstoneId>.revoked.json`, and the sets answer as the live revision says again. Revoke works until `photos gc --apply` deletes a folder the tombstone lists, and exits 1 after that. Once `photos gc --apply` has deleted a folder a tombstone lists, that takedown is permanent: the revisions that show it can never be rolled back to, and only a backup of the data root brings it back. A folder a stopped run set aside whole isn't deleted, and revoke, `photos gc` and `photos status --check` give the same steps for it. If something is in the folder's place, set it aside with `photos gc --set-aside assets/<photoId>/<assetRevision>`. Then rename the `.gc-` folder back with `docker compose -f docker-compose.prod.yml run --rm --no-deps -w /data/portfolio image-watcher sh -c '[ ! -e assets/<photoId>/<assetRevision> ] && mv -n assets/<photoId>/.gc-… assets/<photoId>/<assetRevision> || echo "Not moved: something is at assets/<photoId>/<assetRevision> already, or assets/<photoId>/.gc-… is not there."'`, which moves it only if nothing is in its place, never overwrites, and says when it moved nothing; then revoke, or rerun `photos gc`. Revoke answers `SET_ASIDE` while any run's folder set aside holds what it recorded and no other folder of the tombstone was reached; if one was, it exits 1 as permanent and names each whole one to rename back, then rerun `photos gc`. `photos gc` plans nothing over that asset revision until it's settled. Neither command reads or writes the photo library.

`purge` exits 0 when it planned, wrote, or found the work done already, 1 when it refuses, 2 on a usage error, 3 when a lock stays busy or the data root isn't ready, and 4 when a tombstone or catalog file is damaged or an I/O error stops it. A downgrade to v1.7.x doesn't read tombstones, so nothing stops a rollback or publish that shows those sets, and `/media` then serves them, until v2.0.0 is back.

#### Cleanup

`photos gc` plans the cleanup the data root's [retention rules](docs/data-root.md#retention-and-cleanup) allow: staging folders a killed derivative build left, and candidates that never became a revision, once each has gone unchanged for more than 7 days, and the asset folders a tombstone took down more than 7 days ago that nothing always protected still names. It lists each path with its class, the rule that allows it, and its size, reports the sets nothing references without deleting them, prints byte totals and what keeps the rest, prints a plan digest, and deletes nothing. `photos gc --apply <planDigest>` deletes exactly that plan, after one plain line such as "Deletes 3 asset folders, 112.4 MB, from 2 tombstones.", and stops without deleting anything if the plan changed since, or exits 4 if something came to protect a planned folder. It deletes a tombstoned folder only when its manifests account for every file in it, so a file of yours in one keeps the whole folder. It never deletes any other asset, a revision, an activation, a record, a tombstone, anything in `edits/`, or anything in the photo library. `photos gc --set-aside <path>` moves a taken-down asset folder, or a `.gc-` folder beside one, into the data root's own `trash/` instead of deleting it, and `photos status` names what is there. It takes the asset's own lock first, without waiting, then the catalog, curation and authored locks, holds them while it moves, and puts the folder back if anything holds it after the rename. Emptying `trash/` is your own step. If a delete fails partway, it says "partly deleted", and what is left stays in a `.gc-` folder beside it, which every plan and `photos status --check` report and GC never deletes. If it can't put a folder it set aside back, it exits 4 and names where the folder is, whole.

### Supported Formats
- JPEG (.jpg, .jpeg)
- PNG (.png)
- WebP (.webp)

## ⚙️ Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `SITE_URL` | The site's public origin, like `https://keyurgolani.photography`, for share links and the share image URL. Read on every request, never at build time. Unset or invalid, share links point at `http://localhost:3000`, and a production server logs one warning at startup that names the reason, never the value. `/api/ready` carries the same line in `warnings` for as long as it's wrong, with its status and `state` unchanged. | none |
| `PHOTOGRAPHY_LIBRARY_DIR` | The photo library, the originals, for the watcher and the CLI, which only ever read it. No default since v1.7.0 (#13's slice E): unset, relative, or at or inside the app's `public/` folder, the watcher and every command that reads the library exit 1 and name it, rather than read some other folder. Both compose files mount `./public/assets/photos` read-only at `/data/library` in `image-watcher` and set it there. `curator` sets it too, only to keep the path out of its messages, and mounts nothing there. `web` reads nothing in the library, so it mounts none and needs none. | none |
| `PHOTOGRAPHY_SITE_CONFIG_DIR` | The site config folder, which holds About's portrait as `about/portrait.jpg` (or `.jpeg`, `.png`, `.webp`) and its optional `about/portrait.json`. Read per request, never at build time, and never written. It must sit outside `public/` and the library. `docker-compose.prod.yml` mounts `./site-config` read-only at `/config/site` and sets it there. See [About's portrait](docs/releasing.md#abouts-portrait). | `site-config` |
| `PHOTOGRAPHY_DATA_DIR` | Private data root for photo identity state and the `/media` sets. It must sit outside `public/` and the library, on a filesystem that supports hard links (not exFAT or FAT), since each version of its documents is written with `link()`. The watcher's identity step runs only once `photos:migrate --apply` has initialized it, and until then the watcher logs why once. Outside production it defaults to `./portfolio-data`, so `npm run images:watch` and the dev compose watch with identity on (every depth, polled) even when it's unset. In production the watcher exits 1 until it's set, since it writes nothing else. Both compose files set it to `/data/portfolio` and mount `./portfolio-data` there. To edit a document there by hand, copy its newest version to the next number without changing its owner or mode: from a shell in the watcher's image when it runs in the containers, or as root with `sudo cp -n -p` otherwise. Edit the copy, and do it only while no command runs and the curator is stopped. Never edit a version in place. [`docs/data-root.md`](docs/data-root.md) has the steps. | `portfolio-data`, none in production |

The Home slideshow interval isn't configurable. It's `HOME_AUTO_ADVANCE_MS` (12000 ms) in `components/home/homePlayback.ts`.

Neither is how long Home's chrome stays up after the last activity. It's `HOME_CHROME_IDLE_MS` (4000 ms) in `components/home/homeChromeConfig.ts`.

### Docker Configuration

The production setup starts two containers. Both mount the data root, `./portfolio-data`, only `image-watcher` mounts the photo library, read-only, and Compose never creates either folder:
- **web** - Next.js application server. Its healthcheck calls `/api/health`, which answers 200 with the data root's state. `/api/ready` says whether the photos can be served, and from which catalog revision, and answers 503 when they can't, with `not-published` until the first publish.
- **image-watcher** - Background photo processor, run from the bundled `dist/scripts/imageWatcher.mjs`. Its healthcheck passes while the heartbeat it writes to the data root every 30 s is under 120 s old, and fails while the last pass found the library missing, empty or unreadable. A `/media` set that fails to build for a passing reason, such as a full disk, is tried again after 30 s, 2 min and 10 min.

A third, **curator**, is off unless you start it by name. It serves the private curation pages on the host's `127.0.0.1:3001` only, and from another machine you reach it through an SSH tunnel, `ssh -L 3001:127.0.0.1:3001 <host>`, then sign in with the passphrase you set when you deployed it. [docs/curator.md](docs/curator.md) covers who can reach it, making and rotating the login credential, turning it on and off, and its settings.

| Variable | Description | Default |
|----------|-------------|---------|
| `PHOTOGRAPHY_IMAGE_TAG` | Release tag every container runs, such as `vX.Y.Z`. Set it in the `.env` next to `docker-compose.prod.yml`. | None. Compose refuses to start without it. |

See `docker-compose.prod.yml` for full configuration.

## 🎨 Customization

### Theme Colors
`styles/tokens.css` holds the tokens every page paints from, which are Dark's look, and `styles/themes.css` holds what each theme changes:
```css
/* styles/themes.css */
html[data-theme='light'] {
  --gah-ground: #ebe5d9;
  /* ... */
}
```

The same `tokens.css` has the motion and glass tokens, and `styles/scroll-grow.css` has the scroll effect with its own. The `--background-color` family in `app/globals.css` is what's left of an older two-theme look.

## 📦 Tech Stack

- **Framework:** Next.js 16 (App Router)
- **Language:** TypeScript
- **Styling:** Tailwind CSS
- **Animations:** CSS, and Framer Motion for the opening portrait
- **Images:** Sharp
- **Icons:** Lucide React
- **Container:** Docker

## 📄 License

This project is open source and available under the [MIT License](LICENSE).

## 🙏 Acknowledgments

- [Next.js](https://nextjs.org/) - The React Framework
- [Sharp](https://sharp.pixelplumbing.com/) - High performance image processing
- [Framer Motion](https://www.framer.com/motion/) - Production-ready animations
- [Tailwind CSS](https://tailwindcss.com/) - Utility-first CSS framework

---

Made with ❤️ by [Keyur Golani](https://github.com/keyurgolani)