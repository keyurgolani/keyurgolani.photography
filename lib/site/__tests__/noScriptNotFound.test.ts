// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { noScriptNotFound } from '../noScriptNotFound';

describe('the not-found page without scripts', () => {
  it('has the page’s words, the menu, and a way to Work, and brings no script', () => {
    const html = noScriptNotFound();
    expect(html).toContain('<h1>Page not found</h1>');
    for (const href of ['/', '/work', '/about']) expect(html).toContain(`<a href="${href}">`);
    expect(html).toContain('<a href="/work">All bodies of work</a>');
    expect(html).not.toContain('Go to');
    expect(html).not.toContain('<script');
  });

  it('offers the series first, and nothing in its title can end the element or start another', () => {
    const html = noScriptNotFound({ href: '/work/tide', title: '</noscript><script>alert("1")</script> & Co' });
    expect(html.indexOf('/work/tide')).toBeLessThan(html.indexOf('All bodies of work'));
    expect(html).not.toContain('</noscript>');
    expect(html).not.toContain('<script');
    expect(html).toContain('&#60;/noscript&#62;');
  });

  it('says it is in English, which the error shell around it does not', () => {
    expect(noScriptNotFound()).toMatch(/<div lang="en"><nav .*<\/main><\/div>$/);
  });

  it("paints Dark's own colours", () => {
    const tokens = fs.readFileSync(path.resolve(import.meta.dirname, '../../../styles/tokens.css'), 'utf8');
    const token = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(tokens)?.[1].replaceAll(' ', '');
    const html = noScriptNotFound();
    expect(html).toContain(`background:${token('--gah-ground')};color:${token('--gah-ink')}`);
    expect(html).toContain(`1px solid ${token('--gah-rule')}`);
  });
});
