# Showcase

A tour of the site at v2.3.0. The photographs hang as bodies of work: sixteen series, a little over 280 photographs. Each series has its own page with a statement and a sequence, and any photograph in it opens in the story Viewer. Home plays the featured series, starting on one of them at random, Work lists them all, and About says who took them.

---

## Themes

The theme menu, top right on every page, has five choices:

- **System** follows the device, Light or Dark.
- **Light**: soft paper, with the prints matted.
- **Bright**: a white wall, with the prints framed.
- **Dark**: a dark wall, with the prints unframed.
- **Black**: pure black, only the print.

The browser keeps the choice, and every page paints in it from the first frame, so there's no flash on load. Without JavaScript the site is Light on a light device and Dark on a dark one, and the menu is hidden, since nothing in it could work.

**Work in Light, Bright, Dark and Black**

![Work in Light, Bright, Dark and Black](docs/screenshots/work-themes.png)

**A series page in Light, Bright, Dark and Black**

![The Palouse series page in Light, Bright, Dark and Black](docs/screenshots/series-themes.png)

**About in Light, Bright, Dark and Black**

![About in Light, Bright, Dark and Black](docs/screenshots/about-themes.png)

---

## Home

Home starts on one of the featured series at random, plays it in its own order from its opening photograph, then goes on into the next. On a phone held upright the photograph is shown whole. The controls show once, a moment after Home opens: the menu and the theme control at the top, the title and short statement of the series on screen with Enter the series and All bodies of work, and Previous, the position, Next and Pause at the bottom. They go away after four seconds without activity, so only the photograph is left, and come back when you move the pointer, press a key, or tap. They stay while a control has keyboard focus. The arrow keys and a swipe move through the photographs, Space pauses and plays, and the position opens the photograph on screen. The slideshow moves on every 12 seconds, and holds still under reduced motion.

**At rest, Dark**

![Home at rest, Dark](docs/screenshots/home-dark.png)

**With the chrome, Dark**

![Home with its chrome revealed, Dark](docs/screenshots/home-dark-chrome.png)

**At rest, Light**

![Home at rest, Light](docs/screenshots/home-light.png)

**With the chrome, Light**

![Home with its chrome revealed, Light](docs/screenshots/home-light-chrome.png)

---

## Work

Work is the list of bodies of work, in the order I set. Each series is one link with its cover, its title, a short statement and how many photographs it holds, all there without hovering. On a computer the covers hang in pairs, one wide and one narrow, and opening a series carries its cover to its place on the series page, as the browser's Back carries it home. The old Gallery address, `/gallery`, now redirects here.

**Dark**

![Work, Dark](docs/screenshots/work-dark.png)

**Light**

![Work, Light](docs/screenshots/work-light.png)

---

## Series pages

A series page opens on its whole cover, with its title and my statement for it: beside it on a computer, over and under it on a phone. Then comes the sequence in order, split into its chapters, in even rows that fill the page, each photograph with its number, its title and a line about it. A series of more than 100 photographs shows the first 100, and Show more photographs adds the rest. After the photographs are the facts taken from the published photographs: the years they were captured, and where, when the records say. They stand under a heading of their own, In this series, so none of it reads as something I wrote, and a fact only some of the photographs carry says how many do. At the end is the next series, by its cover, and links back to the top, to all bodies of work, Home and About.

**The Palouse, Dark**

![The Palouse series page, Dark](docs/screenshots/series-dark.png)

**The Palouse, Light**

![The Palouse series page, Light](docs/screenshots/series-light.png)

**Its sequence, Dark**

![The Palouse's sequence, first chapter, Dark](docs/screenshots/series-sequence-dark.png)

---

## The story Viewer

Any photograph in a sequence opens in the story Viewer, over the series page and at its own address, so it can be shared. It shows the photograph with its title and its words, and the camera details read from the file, when there are any, behind Camera details. The arrow keys, a swipe and the side buttons move through the series in order, Home and End go to its first and last photograph, and it stops at either end instead of wrapping. The last photograph shows the way on to the next series. Zoom, a double tap, a pinch or the + key zooms in. On a phone, one tap clears everything but the photograph, and pulling it down closes it. Close puts you back on the photograph's place in the sequence.

![The story Viewer on a photograph from The Palouse, Dark](docs/screenshots/viewer-dark.png)

---

## About

About shows the portrait and the name, a short note, and links to my photography profiles and the site's source, which open in a new tab. Each link lights up in its brand's color on hover or keyboard focus.

![About, Dark](docs/screenshots/about.png)

---

## At a glance

| | |
|---|---|
| **Framework** | Next.js 16 (App Router) and React 19, in TypeScript |
| **Catalog** | Series published as one revision at a time; `/api/ready` reports the mode and the revision being served |
| **Themes** | System, Light, Bright, Dark and Black, kept per browser and painted before the first frame |
| **Images** | Sharp derivatives at 400, 800, 1200, 1920 and 2560 px in AVIF and WebP, with camera details read from the file |
| **Accessibility** | Keyboard, screen reader and touch on every page, to the rules in [docs/accessibility-contract.md](docs/accessibility-contract.md) |
| **Deployment** | Docker, with a background watcher that builds new photographs as they land in the library |

---

_The screenshots are from production on 2026-12-24, serving v2.2.0 in catalog mode, revision 5, in Chromium at 1200 px wide with reduced motion, which is why Home's slideshow shows Play. The series shown is The Palouse. About and Home's portrait badge show my own portrait. See the [README](README.md) for setup and configuration._
