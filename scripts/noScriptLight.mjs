#!/usr/bin/env node
/**
 * Light for a visitor without scripts. The server sends every page painting Dark, and only the inline script turns it
 * Light on a light device. So `npm run build` ends here: this reads the stylesheets the build just wrote and gathers
 * what they say about Light into public/no-script-light.css, which the root layout links inside <noscript> for a light
 * device alone. Light's colours stay in one place, the stylesheets themselves, and no page's first load carries a byte
 * of it: a browser with scripts never asks for the file.
 *
 * Each theme is chosen by an attribute, [data-theme=light]. Here that becomes [data-theme], which the server's page has
 * and which weighs the same, so Light's rules win where they always do: over Dark's by coming last. What Dark alone
 * sets is first put back to what it is without a theme.
 *
 *   node scripts/noScriptLight.mjs   (after next build)
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import postcss from 'postcss';

const PREDICATE = /:(is|not)\(((?:\[data-theme=['"]?\w+['"]?\],?\s*)+)\)|\[data-theme(?:=['"]?(\w+)['"]?)?\]/g;

/** Whether `selector`, as far as it asks for a theme, holds in `theme`. */
export function holdsIn(selector, theme) {
  for (const [, pseudo, list, only] of selector.matchAll(PREDICATE)) {
    if (pseudo) {
      const listed = [...list.matchAll(/=['"]?(\w+)/g)].some(([, name]) => name === theme);
      if (listed === (pseudo === 'not')) return false;
    } else if (only && only !== theme) return false;
  }
  return true;
}

/** A selector the build folded, `:is(html[data-theme=light] .a,html[data-theme=bright] .a)`, as the ones it stands for. */
const alternatives = (selector) => {
  const folded = /^:is\((.*)\)$/.exec(selector);
  return folded ? postcss.list.comma(folded[1]) : [selector];
};
const themed = (selector) => selector.search(PREDICATE) >= 0;
const inAnyTheme = (selector) => selector.replace(PREDICATE, '[data-theme]');
/** The at-rules a rule stands in, outermost first. */
const conditions = (rule) => {
  const found = [];
  for (let at = rule.parent; at && at.type === 'atrule'; at = at.parent) found.unshift(`@${at.name} ${at.params}`);
  return found;
};
const wrap = (rule, around) => around.reduceRight((css, condition) => `${condition}{${css}}`, rule);

/** The light sheet for `sheets`, the text of every stylesheet of a build. */
export function lightSheet(sheets) {
  const rules = [];
  for (const css of sheets) postcss.parse(css).walkRules((rule) => void rules.push({ rule, around: conditions(rule) }));

  /** What the element's rules with no theme in them give `prop`, each with the conditions it stands in. */
  const plain = (selector, prop) => {
    const own = selector.split(/[\s>+~]+(?![^([]*[)\]])/).at(-1).replace(PREDICATE, '');
    const subjects = [own, own.replace(/:has\(.*\)$/, '')];
    const found = [];
    for (const { rule, around } of rules) {
      if (subjects.some((subject) => rule.selectors.includes(subject))) rule.walkDecls(prop, (decl) => void found.push({ value: decl.value, around }));
    }
    return found;
  };

  const undone = new Set();
  const light = new Set();
  for (const { rule, around } of rules) {
    // The theme control's own words: without scripts it isn't shown.
    const own = rule.selectors.flatMap(alternatives).filter((selector) => themed(selector) && !/data-now|data-name-for/.test(selector));
    const lit = own.filter((selector) => holdsIn(selector, 'light'));
    if (lit.length) light.add(wrap(`${lit.map(inAnyTheme).join()}{${rule.nodes.join(';')}}`, around));
    for (const selector of own.filter((one) => holdsIn(one, 'dark') && !holdsIn(one, 'light'))) {
      for (const node of rule.nodes) {
        if (node.type !== 'decl') continue;
        const back = (value, inside = []) => undone.add(wrap(`${inAnyTheme(selector)}{${node.prop}:${value}}`, [...around, ...inside]));
        back('unset');
        for (const { value, around: inside } of plain(selector, node.prop)) back(value, inside);
      }
    }
  }
  return [...undone, ...light].join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(import.meta.dirname, '..');
  const chunks = path.join(root, '.next', 'static', 'chunks');
  const sheets = fs.readdirSync(chunks, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css')).sort().map((file) => fs.readFileSync(path.join(chunks, file), 'utf8'));
  // About's themes ride in its HTML, not in a stylesheet.
  const { ABOUT_THEMES_CSS } = await import('../app/about/aboutThemes.ts');
  const css = lightSheet([...sheets, ABOUT_THEMES_CSS]);
  if (!css.includes('color-scheme:light')) throw new Error('The build has no Light to give a visitor without scripts.');
  fs.writeFileSync(path.join(root, 'public', 'no-script-light.css'), css);
  console.log(`public/no-script-light.css: ${css.length} bytes`);
}
