/**
 * Home without JavaScript: the server's HTML has the photograph, the menu, the title and both links, but only a script
 * opens the cover over the photograph and shows the rest, so this does both. The slideshow's buttons couldn't work, so
 * they aren't shown, but keep their row, which the title stands on. On an upright phone or tablet the ground behind the words stops
 * where a script measured the title, so here the title's own panel is that ground, or on the smallest phones the words lie
 * on the photograph. app/page.tsx renders it inside <noscript>, after the stylesheets, on Home alone.
 */
export const NO_SCRIPT_HOME_STYLE =
  '[data-home-opening]{display:none}' +
  'main [data-chrome-region=sequence]{visibility:hidden}' +
  'main :is([data-home-chrome],[data-home-vignette]){--chrome-shown:1;opacity:1}' +
  'main [data-home-chrome]{pointer-events:auto}' +
  '@media (max-width:68.75rem) and (orientation:portrait){main [data-chrome-panel]{display:block;position:absolute;z-index:-1;grid-row-start:1;inset:-.75rem 0 0;' +
  'background:var(--gah-ground);box-shadow:0 0 0 100vmax var(--gah-ground);clip-path:inset(0 -100vmax -100vmax)}}';
