/**
 * Home without JavaScript: the server's HTML has the photograph, the menu, the title and both links, but only a script
 * opens the cover over the photograph and shows the rest, so this does both. The slideshow's buttons couldn't work, so
 * they aren't shown, but keep their row, which the title stands on. app/page.tsx renders it inside <noscript>, after the stylesheets, on Home alone.
 */
export const NO_SCRIPT_HOME_STYLE =
  '[data-home-opening]{display:none}' +
  'main [data-chrome-region=sequence]{visibility:hidden}' +
  'main :is([data-home-chrome],[data-home-vignette]){--chrome-shown:1;opacity:1}' +
  'main [data-home-chrome]{pointer-events:auto}';
