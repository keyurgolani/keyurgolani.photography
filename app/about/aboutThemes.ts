/**
 * About's Light Takes Shape tokens for each theme, over the paper in styles/surfaces/light-takes-shape.css.
 *   Dark    the shell's own dark, from its tokens,
 *           no mat, the caption on the ground under the print, and the name panel one step above it,
 *           so About is the same room as Home and Work:
 *           no paper.
 *   Light   Light's own paper and mat: toned paper, a matted portrait.
 *   Bright  the shade lit white:
 *           a white mat in a 2px black line, the caption on the mat under the print (P3-3), not a band over the frame's dark ground.
 *   Black   the screen's own black (OLED, the OLED spec's round 2): no paper,
 *           no mat, no room for one, or shadow round the portrait and no frame ground under it,
 *           neutral ink, the caption on the black under the print, and no box round a link: it lights on
 *           hover and focus (ExternalLinks.module.css reads --about-rule). With no
 *           box to sit in, the marks line up with the statement's own edge.
 *
 * About's alone, so it rides in About's own HTML as a hoisted stylesheet (AboutPage.tsx), not in the global
 * themes.css: the CSS chunking merges route modules into the chunk every visitor route loads, so a module would put
 * these bytes on every page (the first-load CSS budget). `--gah-about-ground` is the body's ground under the page.
 */
const DARK = [
  '--lts-paper:var(--gah-ground)',
  '--lts-ink:var(--gah-ink)',
  '--lts-ink-soft:var(--gah-ink-soft)',
  '--lts-rule-strong:var(--gah-rule-strong)',
  '--lts-frame-width:0px',
  '--lts-frame:var(--gah-surface)',
  '--lts-frame-ground:var(--gah-ground)',
  '--lts-shadow:none',
  '--lts-caption-bg:transparent',
  '--lts-caption-ink:var(--gah-ink)',
].join(';');
const LIGHT = [
  '--lts-paper:#ebe5d9',
  '--lts-ink:#29231d',
  '--lts-ink-soft:#4d443a',
  '--lts-rule-strong:#847767',
  '--lts-frame:#f8f5ee',
  '--lts-shadow:0 0 0 1px #29231d14,0 16px 28px -14px #3c2a146b',
  '--lts-caption-bg:#f8f5ee',
  '--lts-caption-ink:#3a3229',
].join(';');
const BRIGHT = [
  '--lts-paper:#fff',
  '--lts-ink:#0b0b0b',
  '--lts-ink-soft:#3d3d3d',
  '--lts-rule-strong:#767676',
  '--lts-frame:#fff',
  '--lts-shadow:0 0 0 2px #111',
  '--lts-frame-width:10px',
  '--lts-caption-bg:#fff',
  '--lts-caption-ink:#0b0b0b',
].join(';');
const BLACK = [
  '--lts-paper:#000',
  '--lts-frame-width:0px',
  '--lts-plate-inset:0',
  '--lts-ink:#f5f5f5',
  '--lts-ink-soft:#ffffffc2',
  '--lts-rule-strong:#fff6',
  '--lts-frame:#000',
  '--lts-frame-ground:#000',
  '--lts-shadow:none',
  '--lts-link-rule:transparent',
  '--lts-caption-bg:transparent',
  '--lts-caption-ink:#f5f5f5',
  '--lts-links-flush:1',
].join(';');
export const ABOUT_THEMES_CSS =
  // The body's ground under the page is each theme's own ground, which is its paper here.
  'html[data-theme=dark],html[data-theme=light],html[data-theme=bright],html[data-theme=black]{--gah-about-ground:var(--gah-ground)}' +
  `[data-theme=dark] [data-surface=about]{${DARK}}[data-theme=light] [data-surface=about]{${LIGHT}}[data-theme=bright] [data-surface=about]{${BRIGHT}}` +
  `[data-theme=black] [data-surface=about]{${BLACK}}` +
  // A phone takes the small mat, as Work's covers do (--gah-surround-sm, styles/themes.css).
  '@media (max-width:39.99rem){[data-theme=light] [data-surface=about]{--lts-frame-width:6px}' +
  '[data-theme=bright] [data-surface=about]{--lts-frame-width:5px;--lts-shadow:0 0 0 1px #111}}';
