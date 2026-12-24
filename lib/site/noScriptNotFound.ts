import { NAV_ITEMS } from '@/components/site/nav';

/**
 * The not-found page for a browser with scripts off (NoScriptHtml). The error shell links no stylesheet, so it brings
 * the language and the few rules it needs, with Dark's colours, which is what a visitor without scripts sees on every page
 * (app/layout.tsx). noScriptNotFound.test.ts holds them to styles/tokens.css.
 */
const STYLE = [
  'body{margin:0;background:#080a09;color:#f4f6f5;color-scheme:dark;font:1rem/1.5 system-ui,sans-serif}',
  'nav,main{padding:1rem clamp(1rem,3.3vw,3rem)}',
  'nav{display:flex;flex-wrap:wrap;gap:0 1.5rem;border-bottom:1px solid rgba(255,255,255,0.17)}',
  'a{display:inline-flex;align-items:center;min-height:44px;color:inherit}',
  'nav a{text-decoration:none}',
  'h1{margin:0;font:400 clamp(2.25rem,5vw,4rem)/1 Georgia,serif}',
  'main{padding-block:clamp(1.5rem,4.5vw,4rem)}',
  'main p{max-width:34rem}',
  'main a{margin-right:1.5rem}',
].join('');

const escape = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const link = (href: string, words: string) => `<a href="${escape(href)}">${escape(words)}</a>`;

/** The page, offering `series` first when a dead photograph link has one to go to (app/not-found.tsx). */
export function noScriptNotFound(series: { href: string; title: string } | null = null): string {
  const work = NAV_ITEMS.find((item) => item.section === 'work');
  return (
    `<style>${STYLE}</style>` +
    `<div lang="en"><nav aria-label="Primary">${link('/', 'Keyur Golani')}${NAV_ITEMS.map((item) => link(item.href, item.label)).join('')}</nav>` +
    '<main><h1>Page not found</h1><p>This link may be out of date, or the work it pointed to is no longer published.</p>' +
    `${series ? link(series.href, `Go to ${series.title}`) : ''}${link(work?.href ?? '/', 'All bodies of work')}</main></div>`
  );
}
