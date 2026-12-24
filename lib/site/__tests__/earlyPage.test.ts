// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { ERROR_HEADING, errorCopy } from '@/components/site/errorWords';
import { THEME_INIT_SCRIPT } from '@/components/site/themeScript';
import { earlyError, earlyNotFound } from '../earlyPage';

const read = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, '../../..', file), 'utf8');

describe('the page sent ahead of the scripts', () => {
  it('has the page’s words, the menu, and a way to Work, and no script but the theme’s', () => {
    const html = earlyNotFound();
    expect(html).toContain('<h1>Page not found</h1>');
    for (const [href, label] of [['/', 'Home'], ['/work', 'Work'], ['/about', 'About']]) expect(html).toContain(`<a href="${href}">${label}</a>`);
    expect(html).toContain('<a href="/work">All bodies of work</a>');
    expect(html).not.toContain('Go to');
    expect(html.match(/<script>.*?<\/script>/g)).toEqual([`<script>${THEME_INIT_SCRIPT}</script>`]);
  });

  it('offers the series first, and nothing in its title can end the element or start another', () => {
    const html = earlyNotFound({ href: '/work/tide', title: '</a><script>alert("1")</script> & Co' });
    expect(html.indexOf('/work/tide')).toBeLessThan(html.indexOf('All bodies of work'));
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('Go to &#60;/a&#62;&#60;script&#62;');
  });

  it("says what app/not-found.tsx says", () => {
    const real = read('app/not-found.tsx');
    for (const words of ['Page not found', 'All bodies of work', 'This link may be out of date, or the work it pointed to is no longer published.']) {
      expect(real).toContain(words);
      expect(earlyNotFound()).toContain(words);
    }
  });

  it('gives a page that failed its words, and Try again as a load of its own address', () => {
    const html = earlyError();
    expect(html).toContain(`<h1>${ERROR_HEADING}</h1><p>${errorCopy(true)}</p>`);
    expect(html).toContain('<div class="actions"><a href="">Try again</a></div>');
  });

  it('breaks its sentence where the real page does', () => {
    const sentence = /\n\.text \{([^}]*)\}/.exec(read('components/site/StatusPage.module.css'))![1];
    expect(sentence).toContain('text-wrap: balance');
    expect(earlyNotFound()).toContain('text-wrap:balance');
  });

  it("paints each theme's own colours", () => {
    const own: Record<string, Record<string, string>> = {};
    const blocks = (css: string, into: Record<string, Record<string, string>>) =>
      postcss.parse(css).each((rule) => {
        if (rule.type !== 'rule') return;
        const block = (into[rule.selector.replaceAll("'", '').replace(':root', 'html')] ??= {});
        rule.walkDecls(/^(--gah-|color-scheme)/, (decl) => void (block[decl.prop] = decl.value.replaceAll(' ', '')));
      });
    blocks(read('styles/tokens.css'), own);
    blocks(read('styles/themes.css'), own);
    const sent: typeof own = {};
    blocks(/<style>(.*?)<\/style>/.exec(earlyNotFound())![1], sent);
    // Without a script <html> carries no theme, and the page is Dark, or on a light device Light, from the same rules.
    const light = /html\[data-theme=light\]\{([^}]*)\}/.exec(earlyNotFound())![1];
    expect(earlyNotFound()).toContain(`@media (prefers-color-scheme:light){html:not([data-theme]){${light}}}`);
    own.html['color-scheme'] = 'dark';
    own['html[data-theme=black]']['color-scheme'] = 'dark';
    for (const theme of ['html', 'html[data-theme=black]', 'html[data-theme=light]', 'html[data-theme=bright]']) {
      expect(Object.keys(sent[theme]).length, theme).toBeGreaterThan(8);
      for (const [name, value] of Object.entries(sent[theme])) expect(value, `${theme} ${name}`).toBe(own[theme][name]);
    }
    for (const theme of ['black', 'light', 'bright'].map((name) => `html[data-theme=${name}]`)) {
      const missing = Object.keys(sent.html).filter((name) => name in own[theme] && !(name in sent[theme]));
      expect(missing.filter((name) => name !== 'color-scheme'), theme).toEqual([]);
    }
  });
});
