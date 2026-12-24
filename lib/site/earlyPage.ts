import { NAV_ITEMS } from '@/components/site/nav';
import { ERROR_HEADING, errorCopy } from '@/components/site/errorWords';
import { THEME_INIT_SCRIPT } from '@/components/site/themeScript';

/** Light's rules here, for its choice and for a light device with scripts off. */
const LIGHT =
  '--gah-ground:#ebe5d9;--gah-glass:rgba(235,229,217,0.9);--gah-ink:#29231d;--gah-ink-soft:#4d443a;--gah-rule:rgba(41,35,29,0.14);--gah-rule-strong:#847767;--gah-action:#2a4a72;--gah-action-ink:#f8f5ee;--gah-radius:2px;color-scheme:light';
/**
 * The page a dead link, or a page that can't be read, shows from the first byte until its scripts have drawn the real one, and for good where scripts are
 * off (EarlyHtml). Next's error shell links no stylesheet and has none of the layout's scripts, so this brings the
 * language, the theme script and the few rules it needs, under the tokens' own names (earlyPage.test.ts holds them to
 * styles/tokens.css and styles/themes.css). The menu and the words stand where StaticSiteNav and StatusPage put them, in
 * the fonts' fallback faces, with the sizes next/font gives them, so nothing moves when the real page takes its place. It goes with the shell's body.
 */
const STYLE = [
  '@font-face{font-family:s;src:local("Arial");ascent-override:89.79%;descent-override:22.36%;line-gap-override:0%;size-adjust:107.89%}',
  '@font-face{font-family:n;src:local("Times New Roman");ascent-override:70.13%;descent-override:25.29%;line-gap-override:0%;size-adjust:104.8%}',
  'html{--gah-ground:#080a09;--gah-glass:rgba(5,7,6,0.88);--gah-ink:#f4f6f5;--gah-ink-soft:rgba(244,246,245,0.76);--gah-rule:rgba(255,255,255,0.17);--gah-rule-strong:rgba(255,255,255,0.38);--gah-action:#eff4f1;--gah-action-ink:#101412;--gah-radius:3px;color-scheme:dark}',
  'html[data-theme=black]{--gah-ground:#000000;--gah-glass:rgba(0,0,0,0.94);--gah-ink:#f5f5f5;--gah-ink-soft:rgba(255,255,255,0.76);--gah-rule:transparent;--gah-rule-strong:rgba(255,255,255,0.4);--gah-action:transparent;--gah-action-ink:#f5f5f5;--gah-action-rule:#f5f5f5;--gah-mark-rule:#ffffff;--gah-mark-fill:#ffffff;--gah-mark-ink:#000000}',
  `html[data-theme=light]{${LIGHT}}`,
  // Where scripts are off nothing names the theme, and a light device gets Light.
  `@media (prefers-color-scheme:light){html:not([data-theme]){${LIGHT}}}`,
  'html[data-theme=bright]{--gah-ground:#ffffff;--gah-glass:#ffffff;--gah-ink:#0b0b0b;--gah-ink-soft:#333333;--gah-rule:rgba(0,0,0,0.12);--gah-rule-strong:#767676;--gah-action:#0b0b0b;--gah-action-ink:#ffffff;--gah-radius:0px;color-scheme:light}',
  '*{box-sizing:border-box}',
  'body{--gutter:max(clamp(1rem,3.3vw,3rem),env(safe-area-inset-left,0px),env(safe-area-inset-right,0px));margin:0;background:var(--gah-ground);color:var(--gah-ink);font:1rem/1.6 s,Arial,sans-serif;-webkit-font-smoothing:antialiased}',
  'a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;color:inherit;font-size:0.875rem;font-weight:500;text-decoration:none}',
  'nav{display:flex;flex-wrap:wrap;align-items:center;gap:0 0.5rem;min-height:3.5rem;padding:0.375rem var(--gutter);background:var(--gah-glass);box-shadow:inset 0 -1px 0 var(--gah-rule)}',
  '.end{display:flex;flex:1 1 0}',
  '.end a{gap:0.625rem;justify-content:start;font-size:0.75rem;letter-spacing:0.045em;white-space:nowrap}',
  '.mark{display:grid;place-items:center;width:2rem;height:2rem;border:1px solid var(--gah-mark-rule,var(--gah-rule-strong));border-radius:50%;background:var(--gah-mark-fill,none);color:var(--gah-mark-ink,currentcolor);font:400 0.75rem/1 n,"Times New Roman",serif}',
  '@media (max-width:39.99rem){.name{display:none}}',
  // The theme menu's room, so the row wraps where it will.
  '.end span:only-child{width:44px;height:44px;margin-left:auto}',
  'ul{display:flex;flex-wrap:wrap;justify-content:center;margin:0;padding:0;list-style:none}',
  'li a{padding-inline:clamp(4px,5.2vw - 0.5rem,0.75rem);color:var(--gah-ink-soft)}',
  'main{padding:clamp(1.5rem,4.5vw,4rem) var(--gutter) 3rem}',
  'h1{margin:0;font:400 min(clamp(2.375rem,1.5rem + 3.5vw,4.75rem),18vw)/0.9 n,"Times New Roman",serif;letter-spacing:-0.04em}',
  'p{max-width:30rem;text-wrap:balance;margin:1.25rem 0 0;color:var(--gah-ink-soft);line-height:1.5}',
  '.actions{display:flex;flex-wrap:wrap;gap:0.75rem;margin-top:2rem}',
  '.actions a{padding:0 1rem;border:1px solid var(--gah-rule-strong);border-radius:var(--gah-radius)}',
  '.actions a:first-child{border-color:var(--gah-action-rule,var(--gah-action));background:var(--gah-action);color:var(--gah-action-ink)}',
].join('');

const escape = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const link = (href: string, words: string) => `<a href="${escape(href)}">${escape(words)}</a>`;

const NAV =
  '<nav aria-label="Primary"><div class="end"><a href="/" aria-label="KG, Keyur Golani"><span class="mark">KG</span> <span class="name">Keyur Golani</span></a></div>' +
  `<ul role="list">${NAV_ITEMS.map((item) => `<li>${link(item.href, item.label)}</li>`).join('')}</ul><div class="end"><span></span></div></nav>`;

const page = (heading: string, text: string, actions: string) =>
  `<style>${STYLE}</style><script>${THEME_INIT_SCRIPT}</script>${NAV}<main><h1>${escape(heading)}</h1><p>${escape(text)}</p><div class="actions">${actions}</div></main>`;

/** The not-found page, offering `series` first when a dead photograph link has one to go to (app/not-found.tsx). */
export function earlyNotFound(series: { href: string; title: string } | null = null): string {
  const work = NAV_ITEMS.find((item) => item.section === 'work');
  return page(
    'Page not found',
    'This link may be out of date, or the work it pointed to is no longer published.',
    `${series ? link(series.href, `Go to ${series.title}`) : ''}${link(work?.href ?? '/', 'All bodies of work')}`,
  );
}

/** The error page (app/error.tsx). Try again is a link to the page's own address: a load of it, which needs no script. */
export function earlyError(): string {
  return page(ERROR_HEADING, errorCopy(true), link('', 'Try again'));
}
