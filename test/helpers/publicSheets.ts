import fs from 'node:fs';
import postcss, { type AtRule } from 'postcss';

/** Every module a visitor's pages wear, for the style tests that hold the pages to one another. */
export const PUBLIC_SHEETS = {
  about: 'app/about/about.module.css',
  links: 'components/ExternalLinks.module.css',
  home: 'components/home/CatalogHome.module.css',
  controls: 'components/home/HomeSequenceControls.module.css',
  series: 'components/series/SeriesPage.module.css',
  nav: 'components/site/SiteNav.module.css',
  status: 'components/site/StatusPage.module.css',
  viewer: 'components/viewer/StoryViewer.module.css',
  work: 'components/work/SeriesCatalog.module.css',
} as const;

/** What `selector` ends up with for `prop` in one sheet: the last one written at the top level, or inside `media`. */
export function value(file: string, selector: string, prop: string, media?: string): string | undefined {
  let found: string | undefined;
  postcss.parse(fs.readFileSync(file, 'utf8')).walkRules((rule) => {
    if ((rule.parent as AtRule).params !== media || !rule.selectors.includes(selector)) return;
    rule.walkDecls(prop, (decl) => void (found = decl.value));
  });
  return found;
}
